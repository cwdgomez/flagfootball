'use strict';
const {test,expect}=require('@playwright/test');
const fs=require('node:fs');
const path=require('node:path');
const origin='https://account-fixture.example.test';
const api='https://api.cgmaxfftp.com';
const A='fixture-coach-a',B='fixture-coach-b';
const files=Object.fromEntries(['app.html','account-storage.js','terms.html','privacy.html'].map(f=>[f,fs.readFileSync(path.join(__dirname,'..',f),'utf8')]));
const sdk=`
window.supabase={createClient(){
 const callbacks=[];
 const session=()=>{const id=localStorage.getItem('fixture-user');return id?{access_token:'test-'+id,user:{id,email:id+'@example.test'}}:null};
 function emit(event){callbacks.forEach(f=>f(event,session()));}
 window.activateFixture=(id,event)=>{if(id)localStorage.setItem('fixture-user',id);else localStorage.removeItem('fixture-user');emit(event);};
 return {auth:{
 onAuthStateChange(fn){callbacks.push(fn);setTimeout(()=>emit('INITIAL_SESSION'),0);return {data:{subscription:{unsubscribe(){}}}};},
 async getSession(){return {data:{session:session()}};},
 async signOut(){window.activateFixture(null,'SIGNED_OUT');return {};},
 async signInWithOAuth({provider}){window.activateFixture(provider==='azure'?'fixture-coach-b':'fixture-coach-a','SIGNED_IN');return {};},
 async signInWithOtp(){return {};}
 },from(){return {select(){return this;},eq(){return this;},update(){return this;},async maybeSingle(){return {data:null};},async upsert(){return {};}};}};
}};
`;
async function setup(context,initial=A){
 const events=[], rows=new Map(); let failPost=false, commitBeforeFailure=false;
 await context.addInitScript(({initial,A,B})=>{
   if(sessionStorage.getItem('fixture-ready'))return;
   sessionStorage.setItem('fixture-ready','1');
   if(initial)localStorage.setItem('fixture-user',initial);
   for(const owner of ['user:'+A,'user:'+B,'guest']){
     const prefix='fftp-v2:'+owner+':';
     localStorage.setItem(prefix+'ff_onboarded','1');
     localStorage.setItem(prefix+'ff_access_v1','lite');
     localStorage.setItem(prefix+'ff_tos_consent',JSON.stringify({version:'1.2',timestamp:'2026-01-01T00:00:00.000Z'}));
   }
 },{initial,A,B});
 await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()), f=u.pathname.slice(1);
   if(u.origin===origin&&files[f])return route.fulfill({body:files[f],contentType:f.endsWith('.js')?'application/javascript':'text/html'});
   if(u.hostname==='cdn.jsdelivr.net'&&u.pathname.includes('/supabase-js@'))return route.fulfill({body:sdk,contentType:'application/javascript'});
   if(u.origin!==api)return route.abort();
   const note={method:req.method(),path:u.pathname,user:(req.headers().authorization||'').replace('Bearer test-',''),body:req.method()==='POST'?req.postDataJSON():null};
   const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
   if(note.method==='OPTIONS')return route.fulfill({status:204,headers});
   events.push(note);
   if(note.path==='/api/save-consent'){
     if(note.method==='POST'&&(!failPost||commitBeforeFailure)&&!rows.has(note.user)){
       rows.set(note.user,{consent_version:'1.2',accepted:true,accepted_at:note.body.accepted_at,received_at:new Date().toISOString()});
     }
     if(note.method==='POST'&&failPost)return route.fulfill({status:503,headers,json:{error:'fixture'}});
     return route.fulfill({status:200,headers,json:rows.get(note.user)||{consent_version:'1.2',accepted:false,accepted_at:null,received_at:null}});
   }
   const json=note.path.includes('check-license-link')?{has_active_license:note.user===A}:
     note.path.includes('download-coach-data')?{success:true,items:[]}:{success:true,server_version:2};
   return route.fulfill({status:200,headers,json});
 });
 const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/app.html');
 await page.waitForFunction(()=>ffBooted&&!document.documentElement.classList.contains('ff-account-paused'));
 return {page,events,rows,errors,setFailure(v,commit=false){failPost=v;commitBeforeFailure=commit;}};
}
const requests=f=>f.events.filter(e=>e.path==='/api/save-consent');
const writes=f=>requests(f).filter(e=>e.method==='POST');
async function review(p){
 await p.locator('#auth-signedin-strip').getByRole('button',{name:'Account',exact:true}).click();
 await p.getByRole('button',{name:'Review coach Terms'}).click();
}
async function submit(p){
 await p.getByRole('checkbox',{name:/I agree to the Terms/}).check();
 await p.getByRole('button',{name:'Accept',exact:true}).click();
}
async function change(p,id,event='SIGNED_IN'){
 await Promise.all([p.waitForEvent('framenavigated',{predicate:f=>f===p.mainFrame()}),
  p.evaluate(([id,event])=>window.activateFixture(id,event),[id,event]).catch(e=>{if(!/context was destroyed|navigation/i.test(String(e)))throw e;})]);
 await p.waitForFunction(id=>ffBooted&&ffScope===(id?'user:'+id:'guest'),id);
}
test('signed-in coach can review and close without creating evidence or interrupting Pro/sync',async({context})=>{
 const f=await setup(context),p=f.page;
 await expect.poll(()=>p.evaluate(()=>isPro())).toBe(true);
 await expect.poll(()=>f.events.some(x=>x.path==='/api/download-coach-data')).toBe(true);
 expect(requests(f)).toHaveLength(0);
 await review(p);
 await expect(p.locator('#coach-terms-status')).toHaveText(/No explicit acceptance/);
 await expect(p.getByRole('button',{name:'Accept',exact:true})).toBeDisabled();
 await expect(p.locator('#coach-terms-check')).not.toBeChecked();
 await p.locator('#coach-terms-close').click();
 expect(writes(f)).toHaveLength(0);
 expect(await p.evaluate(()=>isPro())).toBe(true);
 expect(f.errors).toEqual([]);
});
test('explicit choice saves only the signed-in coach once and survives reload',async({context})=>{
 const f=await setup(context),p=f.page;
 await review(p); await submit(p);
 await expect(p.locator('#coach-terms-status')).toHaveText(/Acceptance saved/);
 expect(writes(f)).toHaveLength(1);
 expect(writes(f)[0].user).toBe(A);
 expect(Object.keys(writes(f)[0].body).sort()).toEqual(['accepted_at','action','consent_version']);
 await p.reload();
 await p.waitForFunction(()=>ffBooted&&!document.documentElement.classList.contains('ff-account-paused'));
 await review(p);
 await expect(p.locator('#coach-terms-status')).toHaveText(/Acceptance saved/);
 expect(writes(f)).toHaveLength(1);
 expect(f.errors).toEqual([]);
});
test('failed save stays unconfirmed, only same coach can retry its original time',async({context})=>{
 const f=await setup(context),p=f.page;
 f.setFailure(true);
 await review(p); await submit(p);
 await expect(p.locator('#coach-terms-status')).toHaveText(/has not been confirmed/);
 await change(p,B);
 await review(p);
 await expect(p.locator('#coach-terms-status')).toHaveText(/No explicit acceptance/);
 await expect(p.getByRole('button',{name:'Retry saving'})).toBeHidden();
 expect(writes(f)).toHaveLength(1);
 await change(p,A);
 f.setFailure(false);
 await review(p);
 await p.getByRole('button',{name:'Retry saving'}).click();
 await expect(p.locator('#coach-terms-status')).toHaveText(/Acceptance saved/);
 expect(writes(f).map(x=>x.user)).toEqual([A,A]);
 expect(writes(f)[0].body).toEqual(writes(f)[1].body);
});
test('lost response is reconciled by the saved receipt, without a new write',async({context})=>{
 const f=await setup(context),p=f.page;
 f.setFailure(true,true);
 await review(p); await submit(p);
 await expect(p.locator('#coach-terms-status')).toHaveText(/has not been confirmed/);
 await p.locator('#coach-terms-close').click();await review(p);
 await expect(p.locator('#coach-terms-status')).toHaveText(/Acceptance saved/);
 expect(writes(f)).toHaveLength(1);
});
test('Google/Microsoft sign-in events, Lite entry and restored sessions never send acceptance',async({context})=>{
 const f=await setup(context,null),p=f.page;
 await p.evaluate(()=>enterFree());
 await change(p,A);
 await expect.poll(()=>p.evaluate(()=>isPro())).toBe(true);
 await change(p,null,'SIGNED_OUT');
 await change(p,B);
 await expect.poll(()=>p.evaluate(()=>isPro())).toBe(false);
 expect(requests(f)).toHaveLength(0);
 expect(f.errors).toEqual([]);
});
