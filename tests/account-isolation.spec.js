'use strict';
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const origin = 'https://account-fixture.example.test';
const fixtureA = 'fixture-coach-a', fixtureB = 'fixture-coach-b';
const key = (owner, field) => 'fftp-v2:'+owner+':'+field;
const files = Object.fromEntries(['app.html','account-storage.js','playdesigner.html','tournament.html'].map(f=>[f,fs.readFileSync(path.join(__dirname,'..',f),'utf8')]));
const authScript = `
window.supabase={createClient:function(){
  var callbacks=[];
  function session(){
    var id=localStorage.getItem('fixture-session');
    return id?{access_token:'fixture-token:'+id,user:{id:id,email:id+'@example.test'}}:null;
  }
  function emit(event){callbacks.forEach(fn=>fn(event,session()));}
  return {
    auth:{
      onAuthStateChange(fn){callbacks.push(fn);setTimeout(()=>fn('INITIAL_SESSION',session()),0);return {data:{subscription:{unsubscribe(){}}}};},
      async getSession(){return {data:{session:session()},error:null};},
      async signOut(){localStorage.removeItem('fixture-session');emit('SIGNED_OUT');return {error:null};},
      async signInWithOAuth({provider}){
        localStorage.setItem('fixture-session',provider==='azure'?'fixture-coach-b':'fixture-coach-a');
        emit('SIGNED_IN');return {error:null};
      }
    },
    from(){return {
      select(){return this;},eq(){return this;},maybeSingle(){return Promise.resolve({data:null});},
      async upsert(){return {error:null};},update(){return this;}
    };}
  };
}};
`;
const exportGame={id:1766000000000,date:'2025-12-17',team:'Fixture Owls',opp:'Fixture Lions',us:24,them:12,playerStats:{},absent:[]};
function seed(owner,team,{pro=false,points=24}={}){
  return {
    [key(owner,'ff_teams_v1')]:JSON.stringify([{id:'default',name:team}]),
    [key(owner,'ff_active_team')]:'default',
    [key(owner,'ff_season_default')]:JSON.stringify([{...exportGame,team,us:points}]),
    [key(owner,'ff_onboarded')]:'1',
    [key(owner,'ff_access_v1')]:pro?'pro':'lite',
    [key(owner,'ff_tos_consent')]:JSON.stringify({version:'1.2'}),
    ...(pro?{[key(owner,'ff_pro_v1')]:'unlocked',[key(owner,'ff_pro_last_check')]:String(Date.now())}:{})
  };
}
async function setup(context, { initial=fixtureA, offline=false, withoutSdk=false, exactLegacy={}, noCloud=false }={}){
  const network=[], blockedUnallowed=[];
  await context.addInitScript(({initial,offline,seeded})=>{
    if(location.pathname==='/app.html'&&!sessionStorage.getItem('fixture-initialized')){
      sessionStorage.setItem('fixture-initialized','yes');
      if(initial)localStorage.setItem('fixture-session',initial);
      for(const k of Object.keys(seeded))localStorage.setItem(k,seeded[k]);
    }
    if(offline)Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
  },{initial,offline,seeded:{
    ...seed('user:'+fixtureA,'Fixture Owls',{pro:true,points:24}),
    ...seed('user:'+fixtureB,'Fixture Sparrows',{points:12}),
    ...seed('guest','Guest Team',{points:3}),
    ...exactLegacy
  }});
  await context.route('**/*', async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin&&files[u.pathname.slice(1)])return route.fulfill({body:files[u.pathname.slice(1)],contentType:u.pathname.endsWith('.js')?'application/javascript':'text/html; charset=utf-8'});
    if(u.hostname==='cdn.jsdelivr.net'&&u.pathname.includes('/supabase-js@')){
      return withoutSdk?route.abort():route.fulfill({body:authScript,contentType:'application/javascript'});
    }
    if(u.origin==='https://api.cgmaxfftp.com'){
      const token=req.headers().authorization||'';
      network.push({path:u.pathname,token,method:req.method(),body:req.method()==='POST'?req.postDataJSON():null});
      if(offline)return route.abort();
      const pro=token==='Bearer fixture-token:fixture-coach-a';
      let body={success:true};
      if(u.pathname.includes('check-license-link'))body={has_active_license:pro};
      if(u.pathname.includes('download-coach-data'))body={success:true,items:noCloud?[]:[]};
      if(u.pathname.includes('sync-coach-data'))body={success:true,server_version:2};
      return route.fulfill({status:200,body:JSON.stringify(body),headers:{'content-type':'application/json','access-control-allow-origin':'*'}});
    }
    blockedUnallowed.push(u.hostname);
    return route.abort();
  });
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/app.html',{waitUntil:'load'});
  await expect.poll(()=>page.evaluate(()=>({ready:ffBooted,paused:document.documentElement.classList.contains('ff-account-paused')}))).toEqual({ready:true,paused:false});
  return {page,errors,network,blockedUnallowed};
}
async function switchAndWait(page, action, scope){
  await Promise.all([
    page.waitForEvent('framenavigated',{predicate:frame=>frame===page.mainFrame()}),
    action().catch(e=>{if(!/Execution context was destroyed|navigation/i.test(String(e)))throw e;})
  ]);
  await page.waitForLoadState('load');
  await page.waitForFunction(target=>window.ffBooted&&window.ffScope===target&&!document.documentElement.classList.contains('ff-account-paused'),scope);
}
async function signOut(page){
  await switchAndWait(page,()=>page.evaluate(()=>{authSignOut();}),'guest');
}
async function signIn(page,provider,id){
  await switchAndWait(page,()=>page.evaluate(p=>{if(p==='azure')authSignInMicrosoft();else authSignInGoogle();},provider),'user:'+id);
}
async function state(page){
  return page.evaluate(()=>({owner:ffScope,pro:isPro(),team:getActiveTeamName(),scores:loadSeason().map(g=>g.us)}));
}
test('each signed-in owner gets their own team, saved game and Pro state',async({context})=>{
  const f=await setup(context),p=f.page;
  expect(await state(p)).toEqual({owner:'user:'+fixtureA,pro:true,team:'Fixture Owls',scores:[24]});
  await signOut(p);
  expect(await state(p)).toEqual({owner:'guest',pro:false,team:'Guest Team',scores:[3]});
  await signIn(p,'azure',fixtureB);
  expect(await state(p)).toEqual({owner:'user:'+fixtureB,pro:false,team:'Fixture Sparrows',scores:[12]});
  await signOut(p);
  await signIn(p,'google',fixtureA);
  expect(await state(p)).toEqual({owner:'user:'+fixtureA,pro:true,team:'Fixture Owls',scores:[24]});
  expect(f.errors).toEqual([]);
});

test('pre-update local material remains undisturbed and is not silently attached',async({context})=>{
  const legacy={'ff_teams_v1':'[{"id":"archived","name":"Old device team"}]','ff_season_archived':JSON.stringify([exportGame]),'ff_pro_v1':'unlocked','ff_sync_owner':'fixture-unknown'};
  const {page}=await setup(context,{initial:fixtureB,exactLegacy:legacy});
  expect(await state(page)).toEqual({owner:'user:'+fixtureB,pro:false,team:'Fixture Sparrows',scores:[12]});
  const remaining=await page.evaluate(keys=>Object.fromEntries(keys.map(k=>[k,localStorage.getItem(k)])),Object.keys(legacy));
  expect(remaining).toEqual(legacy);
});

test('already verified owner can still work offline, without restoring another account',async({context})=>{
  const {page,network}=await setup(context,{initial:null,offline:true,withoutSdk:true,
    exactLegacy:{'fftp-account-view-v2':'user:'+fixtureA}});
  expect(await state(page)).toEqual({owner:'user:'+fixtureA,pro:true,team:'Fixture Owls',scores:[24]});
  expect(await page.evaluate(()=>getAuthToken())).toBe(null);
  expect(await page.evaluate(()=>syncOwnerId())).toBe(fixtureA);
  expect(network).toEqual([]);
});

test('sign-out keeps the first owner’s outbox private and available when they return',async({context})=>{
  const {page,network}=await setup(context);
  await page.evaluate(()=>{
    // Model an edit queued while connectivity is unavailable.
    SYNC_ENGINE.scheduleSync=()=>{};
    SYNC_ENGINE.queueChange('default','notes',{fixture:'own offline note'});
  });
  await signOut(page);
  await signIn(page,'azure',fixtureB);
  expect(await page.evaluate(()=>SYNC_ENGINE.queue)).toEqual([]);
  expect(network.filter(r=>r.path.endsWith('/sync-coach-data')&&r.token.includes(fixtureB))).toEqual([]);
  const saved=await page.evaluate((name)=>JSON.parse(localStorage.getItem(name)||'[]'),key('user:'+fixtureA,'ff_sync_queue_v1'));
  expect(saved[0].data).toEqual({fixture:'own offline note'});
  await signOut(page);
  await signIn(page,'google',fixtureA);
  await expect.poll(()=>network.some(r=>r.path.endsWith('/sync-coach-data')&&r.token.includes(fixtureA)&&r.body?.data?.fixture==='own offline note')).toBe(true);
});

test('the companion tools follow the active profile without reading legacy browser data',async({context})=>{
  const {page}=await setup(context,{exactLegacy:{'ff_pro_v1':'unlocked','ff_teams_v1':'[{"id":"default","name":"Old device team"}]'}});
  for(const filename of ['tournament.html','playdesigner.html']){
    const companion=await context.newPage();
    await companion.goto(origin+'/'+filename,{waitUntil:'load'});
    expect(await companion.evaluate(()=>({storage:ffStore.scope,pro:ffStore.getItem('ff_pro_v1')}))).toEqual({storage:'user:'+fixtureA,pro:'unlocked'});
    await companion.close();
  }
  await signOut(page);
  await signIn(page,'azure',fixtureB);
  for(const filename of ['tournament.html','playdesigner.html']){
    const companion=await context.newPage();
    await companion.goto(origin+'/'+filename,{waitUntil:'load'});
    expect(await companion.evaluate(()=>({storage:ffStore.scope,pro:ffStore.getItem('ff_pro_v1'),teams:JSON.parse(ffStore.getItem('ff_teams_v1'))[0].name}))).toEqual({storage:'user:'+fixtureB,pro:null,teams:'Fixture Sparrows'});
    await companion.close();
  }
});

test('an open tab refreshes its account view when another tab signs out',async({context})=>{
  const {page}=await setup(context);
  const companion=await context.newPage();
  await companion.goto(origin+'/tournament.html',{waitUntil:'load'});
  expect(await companion.evaluate(()=>ffStore.scope)).toBe('user:'+fixtureA);
  await signOut(page);
  await companion.waitForFunction(()=>typeof ffStore!=='undefined'&&ffStore.scope==='guest');
  expect(await companion.evaluate(()=>ffStore.getItem('ff_pro_v1'))).toBe(null);
});

test('a current account’s server verification can remove an outdated Pro badge',async({context})=>{
  const {page}=await setup(context,{initial:fixtureB,exactLegacy:{[key('user:'+fixtureB,'ff_pro_v1')]:'unlocked'}});
  await expect.poll(()=>page.evaluate(()=>isPro())).toBe(false);
  await expect(page.locator('#pro-hdr-btn')).not.toHaveClass(/unlocked/);
  await expect(page.locator('#pro-hdr-btn')).toHaveAttribute('title','Activate Pro');
  expect((await state(page)).team).toBe('Fixture Sparrows');
});

test('a signed-out page cannot restore an old signed-in Pro profile offline',async({context})=>{
  const {page}=await setup(context,{initial:null,offline:true,withoutSdk:true,exactLegacy:{ff_pro_v1:'unlocked'}});
  expect(await state(page)).toEqual({owner:'guest',pro:false,team:'Guest Team',scores:[3]});
  expect(await page.evaluate(()=>syncOwnerId())).toBe(null);
});

test('device-only photo records stay in the same account’s IndexedDB store',async({context})=>{
  const {page}=await setup(context);
  const fixture={'Fixture Player':'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='};
  expect(await page.evaluate(data=>idbPutPhotos(data),fixture)).toBe(true);
  await signOut(page);
  await signIn(page,'azure',fixtureB);
  expect(await page.evaluate(()=>idbGetPhotos())).toBe(null);
  await signOut(page);
  await signIn(page,'google',fixtureA);
  expect(await page.evaluate(()=>idbGetPhotos())).toEqual(fixture);
});

test('only this profile’s Play Designer saves enter the sync queue',async({context})=>{
  const {page}=await setup(context);
  await page.evaluate(()=>{
    window.fixtureQueuedPlays=[];
    SYNC_ENGINE.queueChange=(team,kind,data)=>fixtureQueuedPlays.push({team,kind,data});
  });
  const tool=await context.newPage();
  await tool.goto(origin+'/playdesigner.html',{waitUntil:'load'});
  await tool.evaluate(()=>{
    FFTPAccountStorage.open('user:fixture-coach-b').setItem('ff_plays',JSON.stringify([{name:'Other profile play'}]));
    localStorage.setItem('ff_plays',JSON.stringify([{name:'Unassigned device play'}]));
    ffStore.setItem('ff_plays',JSON.stringify([{name:'This profile play'}]));
  });
  await expect.poll(()=>page.evaluate(()=>fixtureQueuedPlays)).toEqual([{team:'_global',kind:'plays',data:[{name:'This profile play'}]}]);
});
