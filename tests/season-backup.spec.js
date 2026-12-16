const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const path = require('node:path');

test.use({ serviceWorkers: 'block' });
const app = readFileSync(path.join(__dirname, '..', 'app.html'), 'utf8');
const origin = 'https://season-fixture.example.test';
const storage = readFileSync(path.join(__dirname, '..', 'account-storage.js'), 'utf8');
const game = (changes={}) => ({
  id: 1765642800000, team: 'River & Oak', opp: 'St. John’s', date: '2025-12-13', us: 24, them: 18,
  quarters: 4, qb: "D'Angelo", qbs: ["D'Angelo", 'Sam & Riley'],
  qbHistory: [{from:"D'Angelo",to:'Sam & Riley',q:3,ts:1765642500000}],
  mvp: "D'Angelo", absent: ['Absent Player'], penUs: 1, penThem: 2,
  playerStats: {"D'Angelo":{qbTDs:2,score:10}, 'Sam & Riley':{catches:2,tds:1,snapO:4,score:16}},
  ...changes,
});
const backupPath = '/api/backup-season';
async function open(page, setup={}) {
  const errors=[], requests=[];
  let reply=setup.reply || { success:true, found:true, backup_data:{ season:[game()], teamId:'default', team:'My Team (at backup)' }, updated_at:'2025-12-14T08:00:00Z' };
  page.on('pageerror', error=>errors.push(error.message));
  await page.route('**/*', async route => {
    const req=route.request(), url=new URL(req.url());
    if(url.origin===origin && url.pathname==='/account-storage.js')return route.fulfill({contentType:'application/javascript',body:storage});
    if(url.origin===origin && url.pathname==='/app.html')return route.fulfill({contentType:'text/html; charset=utf-8',body:app});
    if(url.origin==='https://api.cgmaxfftp.com' && url.pathname===backupPath){
      requests.push({method:req.method(),data:req.method()==='POST'?req.postDataJSON():null});
      const response=req.method()==='POST'?{success:true}:reply;
      return route.fulfill({status:200,headers:{'access-control-allow-origin':'*','content-type':'application/json'},body:JSON.stringify(response)});
    }
    return route.abort();
  });
  await page.addInitScript(()=>localStorage.setItem('fftp-v2:guest:ff_onboarded','1'));
  await page.goto(origin+'/app.html', {waitUntil:'load'});
  await page.evaluate(records=>{
    if(records)ffStore.setItem(LS_KEY,JSON.stringify(records));
    openSeason('setup');
    const welcome=document.getElementById('code-gate');
    if(welcome)welcome.style.display='none';
  }, setup.records || null);
  return {errors,requests,setReply:r=>reply=r};
}
async function importFile(page, value) {
  await page.locator('#import-file').setInputFiles({
    name:'season-fixture.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(value)),
  });
}
async function local(page){return page.evaluate(()=>JSON.parse(ffStore.getItem(LS_KEY)||'[]'));}
const summary=page=>page.locator('#sl-games .ghc-result');
async function pretendSignedIn(page){
  await page.evaluate(()=>{
    // Local fixture only, no actual credentials, OAuth or capability change.
    proGate=(_feature,fn)=>fn();
    getAuthToken=()=> 'synthetic-local-fixture';
  });
}

async function mockProSync(page){
  await pretendSignedIn(page);
  await page.evaluate(()=>{
    syncOwnerId=()=> 'synthetic-restore-owner';
    isPro=()=>true;
    window.fixtureQueued=[];
    SYNC_ENGINE.queueChange=(...args)=>fixtureQueued.push(args);
  });
}
const queuedSeasonChanges=page=>page.evaluate(()=>fixtureQueued.filter(args=>args[1]==='season'));

test('legacy array and wrapped JSON load with numeric totals, date and ordinary punctuation',async({page})=>{
  const f=await open(page);
  const second=game({id:'1765111111111',opp:'Canyon',us:'12',them:'6',playerStats:{'Sam & Riley':{catches:'3',score:'9'}}});
  await importFile(page,[game(),second]);
  await expect(page.locator('#sheet-title')).toHaveText('Import 2 games?');
  await page.locator('#sheet-ok').click();
  await expect(summary(page)).toHaveText(['W 24–18','W 12–6']);
  await expect(page.locator('#sl-record .pts .wl-num')).toHaveText('36');
  await expect(page.locator('.ghc-opp').first()).toContainText('St. John’s');
  const saved=await local(page);
  expect(saved[1].us).toBe(12);
  expect(saved[1].playerStats['Sam & Riley'].catches).toBe(3);
  expect(saved[0].qbHistory).toEqual(game().qbHistory);
  await importFile(page,{season:saved});
  await page.locator('#sheet-ok').click();
  expect(await local(page)).toEqual(saved);
  expect(f.errors).toEqual([]);
  expect(f.requests).toEqual([]);
});

test('cancelled import never replaces existing history',async({page})=>{
  await open(page,{records:[game()]});
  const original=await local(page);
  await importFile(page,{season:[game({opp:'Different opponent'})]});
  await page.locator('#app-sheet').getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(summary(page)).toHaveText('W 24–18');
  expect(await local(page)).toEqual(original);
});

test('malformed or duplicate input leaves the whole current season intact',async({page})=>{
  await open(page,{records:[game()]});
  const original=await local(page);
  for(const entries of [[game(),game({id:1765111111111,us:1.5})],[game(),game()],[game({playerStats:[]})],[game({date:'2025-02-30'})]]){
    const dialog=page.waitForEvent('dialog');
    const finish=dialog.then(async got=>{const message=got.message();await got.accept();return message;});
    await importFile(page,{season:entries});
    expect(await finish).toMatch(/^Import failed: Game \d+ has invalid or duplicate data\.$/);
    expect(await local(page)).toEqual(original);
  }
});

test('edit a saved game, render recap and player cards, and keep changes across reload',async({page})=>{
  const f=await open(page,{records:[game()]});
  await page.getByRole('button',{name:'Edit stats',exact:true}).click();
  await expect(page.locator('#egm-subtitle')).toContainText('St. John’s');
  await expect(page.locator("#egm-players .egm-player-card")).toHaveCount(3);
  await page.locator('#egm-opp-name').fill("Riley's Tigers");
  await page.locator('#egm-score-us').fill('30');
  const sam=page.locator('.egm-player-card').filter({hasText:'Sam'});
  await sam.locator('[data-stat="catches"]').fill('3');
  await page.getByRole('button',{name:'Save Changes'}).click();
  await expect(summary(page)).toHaveText('W 30–18');
  const saved=(await local(page))[0];
  expect(saved).toMatchObject({opp:"Riley's Tigers",us:30,them:18,absent:['Absent Player'],playerStats:{'Sam & Riley':{catches:3,snapO:4,score:19}}});
  expect(saved.updatedAt).toBeGreaterThan(saved.id);
  await page.getByRole('button',{name:'Share game recap',exact:true}).click();
  await expect(page.locator('#recap-modal')).toHaveClass(/open/);
  await page.evaluate(()=>document.getElementById('recap-modal').classList.remove('open'));
  await page.getByRole('button',{name:'Player stat cards',exact:true}).click();
  await expect(page.locator('#statcard-overlay')).toHaveClass(/show/);
  await expect(page.locator('.statcard-player-btn')).toHaveCount(2);
  await page.reload();
  await page.evaluate(()=>{document.getElementById('code-gate').style.display='none';openSeason('setup');});
  await expect(summary(page)).toHaveText('W 30–18');
  expect((await local(page))[0]).toEqual(saved);
  expect(f.errors).toEqual([]);
});

test('the saved-stat print view keeps names and scores without actual printing',async({page})=>{
  await open(page,{records:[game()]});
  await page.evaluate(()=>{
    window.open=()=>({document:{write:html=>window.fixturePrintHTML=html,close:()=>{}},focus:()=>{},print:()=>{}});
    const g=loadSeason()[0];
    document.getElementById('scm-subtitle').textContent=g.team+' vs '+g.opp+' '+g.us+'–'+g.them;
    document.getElementById('scm-cards').innerHTML=Object.keys(g.playerStats).map(name=>_buildStatCard(name,g)).join('');
    printStatCards();
  });
  const result=await page.evaluate(()=>{
    const doc=new DOMParser().parseFromString(window.fixturePrintHTML,'text/html');
    return {body:doc.body.textContent, headings:Array.from(doc.querySelectorAll('.sc-pname'),el=>el.textContent)};
  });
  expect(result.headings).toEqual(["D'Angelo",'Sam & Riley']);
  expect(result.body).toContain('24–18');
  expect(result.body).toContain('16 pts');
});

test('backup request preserves all current fake games, and verified restore replaces only after consent',async({page})=>{
  const f=await open(page,{records:[game({opp:'Old opponent'})]});
  await mockProSync(page);
  await page.locator('[onclick*="cloudBackup\x27,cloudBackup"]').click();
  await expect(page.locator('#toast')).toContainText('Season backed up to cloud');
  expect(f.requests[0]).toMatchObject({method:'POST',data:{backup_data:{season:[{opp:'Old opponent',us:24}]}}});
  await page.locator('[onclick*="cloudRestore\x27,cloudRestore"]').click();
  await expect(page.locator('#sheet-title')).toHaveText('Restore cloud backup?');
  await expect(page.locator('#sheet-body')).toContainText('Backup team: “My Team (at backup)”');
  await expect(page.locator('#sheet-body')).toContainText('Selected team: “My Team”');
  await expect(page.locator('#sheet-body')).toContainText('With Pro cloud sync, the restored history can also sync to your other devices signed in to this account.');
  expect((await local(page))[0].opp).toBe('Old opponent');
  expect(await queuedSeasonChanges(page)).toEqual([]);
  await page.locator('#app-sheet').getByRole('button',{name:'Cancel',exact:true}).click();
  expect((await local(page))[0].opp).toBe('Old opponent');
  expect(await queuedSeasonChanges(page)).toEqual([]);
  await page.locator('[onclick*="cloudRestore\x27,cloudRestore"]').click();
  await page.locator('#sheet-ok').click();
  await expect(page.locator('#toast')).toContainText('Restored 1 games');
  const restored=await local(page);
  expect(restored[0].opp).toBe('St. John’s');
  expect(await queuedSeasonChanges(page)).toEqual([['default','season',restored]]);
  expect(f.requests.map(r=>r.method)).toEqual(['POST','GET','GET']);
  expect(f.errors).toEqual([]);
});


test('cloud restore blocks a different team ID even with the same display name',async({page})=>{
  await open(page,{
    records:[game({opp:'Keep current game'})],
    reply:{success:true,found:true,backup_data:{season:[game()],teamId:'another-team',team:'My Team'}},
  });
  await mockProSync(page);
  const original=await local(page);
  await page.locator('[onclick*="cloudRestore\x27,cloudRestore"]').click();
  await expect(page.locator('#toast')).toContainText('Restore stopped');
  await expect(page.locator('#toast')).toContainText('does not match');
  await expect(page.locator('#app-sheet')).not.toHaveClass(/open/);
  expect(await local(page)).toEqual(original);
  expect(await queuedSeasonChanges(page)).toEqual([]);
});

test('unnamed legacy cloud backup requires explicit typed confirmation',async({page})=>{
  await open(page,{
    records:[game({opp:'Keep current game'})],
    reply:{success:true,found:true,backup_data:[game()]},
  });
  await pretendSignedIn(page);
  const original=await local(page);
  const button=page.locator('[onclick*="cloudRestore\x27,cloudRestore"]');
  await button.click();
  await expect(page.locator('#sheet-title')).toHaveText('Restore an older, unverified backup?');
  await expect(page.locator('#sheet-body')).toContainText('Backup team: unverified');
  await expect(page.locator('#sheet-body')).toContainText('Selected team: “My Team”');
  await page.locator('#app-sheet').getByRole('button',{name:'Cancel',exact:true}).click();
  expect(await local(page)).toEqual(original);
  await button.click();
  await page.locator('#app-sheet').getByRole('button',{name:'Restore',exact:true}).click();
  expect(await local(page)).toEqual(original);
  await button.click();
  await page.locator('#sheet-input').fill('RESTORE');
  await page.locator('#app-sheet').getByRole('button',{name:'Restore',exact:true}).click();
  await expect(page.locator('#toast')).toContainText('Restored 1 games');
  expect((await local(page))[0].opp).toBe('St. John’s');
});

test('switching teams while the cloud restore sheet is open preserves both seasons',async({page})=>{
  await open(page,{records:[game({opp:'First team original'})]});
  await pretendSignedIn(page);
  const original=await local(page);
  const second=game({id:1765144444000,opp:'Second team original'});
  await page.evaluate(g=>{
    saveTeams([{id:'default',name:'My Team'},{id:'alternate',name:'Alternate Team'}]);
    ffStore.setItem(getTeamSeasonKey('alternate'),JSON.stringify([g]));
  },second);
  await page.locator('[onclick*="cloudRestore\x27,cloudRestore"]').click();
  await expect(page.locator('#sheet-title')).toHaveText('Restore cloud backup?');
  await page.evaluate(()=>setActiveTeam('alternate'));
  await page.locator('#sheet-ok').click();
  await expect(page.locator('#toast')).toContainText('Active team changed');
  expect(await local(page)).toEqual([second]);
  await page.evaluate(()=>setActiveTeam('default'));
  expect(await local(page)).toEqual(original);
});

test('missing, empty and malformed backups never open a destructive confirmation',async({page})=>{
  const f=await open(page,{records:[game()]});
  await pretendSignedIn(page);
  const original=await local(page);
  for(const [fixture, text] of [
    [{success:true,found:false},'No cloud backup found'],
    [{success:true,found:true,backup_data:{season:[]}},'Backup is empty'],
    [{success:true,found:true,backup_data:{season:[game({us:null})]}},'Restore stopped'],
  ]){
    f.setReply(fixture);
    await page.locator('[onclick*="cloudRestore\x27,cloudRestore"]').click();
    await expect(page.locator('#toast')).toContainText(text);
    await expect(page.locator('#app-sheet')).not.toHaveClass(/open/);
    expect(await local(page)).toEqual(original);
  }
});

test('cloud apply and sync merge keep the newer edit and valid earlier games without touching real cloud state',async({page})=>{
  await open(page,{records:[game()]});
  const recent=game({us:27,updatedAt:1765650000000});
  const prior=game({id:1765111111111,opp:'Canyon',us:'15',them:'12'});
  await page.evaluate(({recent,prior})=>{
    const merged=mergeCloudRecord(ACTIVE_TEAM_ID,'season',loadSeason(),[recent,prior]);
    applyCloudData(ACTIVE_TEAM_ID,'season',merged);
    renderSeasonScreen();
  },{recent,prior});
  await expect(summary(page)).toHaveText(['W 27–18','W 15–12']);
  expect((await local(page))[0].updatedAt).toBe(recent.updatedAt);
  await page.reload();
  await page.evaluate(()=>{document.getElementById('code-gate').style.display='none';openSeason('setup');});
  await expect(summary(page)).toHaveText(['W 27–18','W 15–12']);
});

test('a storage failure does not display a success or finalize an edit',async({page})=>{
  await open(page,{records:[game()]});
  await page.getByRole('button',{name:'Edit stats',exact:true}).click();
  await page.locator('#egm-score-us').fill('30');
  await page.evaluate(()=>{
    syncOwnerId=()=> 'synthetic-local-fixture';
    isPro=()=>true;
    window.fixtureQueued=[];
    SYNC_ENGINE.queueChange=(...args)=>fixtureQueued.push(args);
    const old=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      if(k==='fftp-v2:guest:'+LS_KEY)throw new DOMException('fixture only','QuotaExceededError');
      return old.call(this,k,v);
    };
  });
  await page.getByRole('button',{name:'Save Changes'}).click();
  await expect(page.locator('#toast')).toContainText('Storage full');
  await expect(page.locator('#edit-game-modal')).toHaveClass(/open/);
  expect((await local(page))[0].us).toBe(24);
  expect(await page.evaluate(()=>fixtureQueued)).toEqual([]);
});

test('new game save still finalizes and queues exactly the saved season',async({page})=>{
  const f=await open(page,{records:[game()]});
  const qb=await page.evaluate(()=>{
    // Build a normal, local game record. Keep Pro recap and actual sync off.
    isPro=()=>false;
    G.team='River & Oak'; G.opp='New opponent'; G.date='2026-01-03'; G.quarters=4;
    G.qb=null; G.qbHistory=[];
    initState(); G.scores.us[0]=6;
    endAndSave();
    return G.qb;
  });
  await expect(page.locator('#sheet-title')).toHaveText('Save this game to Season History?');
  await page.locator('#sheet-ok').click();
  await expect.poll(async ()=>(await local(page)).length).toBe(2);
  expect((await local(page))[0]).toMatchObject({team:'River & Oak',opp:'New opponent',us:6,them:0,qbs:qb?[qb]:[]});
  expect(await page.evaluate(()=>G.finalized)).toBe(true);
  expect(f.requests).toEqual([]);
  await page.evaluate(()=>{
    syncOwnerId=()=> 'synthetic-local-fixture';
    isPro=()=>true;
    window.fixtureQueued=[];
    SYNC_ENGINE.queueChange=(...args)=>fixtureQueued.push(args);
  });
  const newGame=page.locator('.game-hist-card').filter({hasText:'New opponent'});
  await newGame.getByRole('button',{name:'Edit stats',exact:true}).click();
  await page.locator('#egm-score-us').fill('12');
  await page.getByRole('button',{name:'Save Changes'}).click();
  const queued=await page.evaluate(()=>fixtureQueued);
  expect(queued).toHaveLength(1);
  expect(queued[0][1]).toBe('season');
  expect(queued[0][2]).toEqual(await local(page));
});

test('an unreadable local season is preserved and cannot silently replace a cloud backup',async({page})=>{
  const f=await open(page,{records:[game(),game({id:1765111111111,us:null})]});
  await pretendSignedIn(page);
  const original=await local(page);
  await expect(summary(page)).toHaveText('W 24–18');
  await page.locator('[onclick*="cloudBackup\x27,cloudBackup"]').click();
  await expect(page.locator('#toast')).toContainText('Backup stopped');
  expect(f.requests).toEqual([]);
  expect(await local(page)).toEqual(original);
  await importFile(page,{season:[game({opp:'Verified replacement'})]});
  await page.locator('#sheet-ok').click();
  await expect(page.locator('.ghc-opp')).toContainText('Verified replacement');
  expect((await local(page)).length).toBe(1);
});

test('the JSON export round-trips into an isolated browser with no data loss',async({page})=>{
  await open(page,{records:[game()]});
  await pretendSignedIn(page);
  await page.evaluate(()=>{
    const create=URL.createObjectURL;
    URL.createObjectURL=function(value){if(value.type==='application/json')window.fixtureExport=value.text();return create.call(URL,value);};
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){if(this.download.startsWith('season-'))return;return click.call(this);};
  });
  await page.locator('.sact-export').click();
  await expect(page.locator('#toast')).toContainText('Season exported');
  const exported=await page.evaluate(async()=>JSON.parse(await fixtureExport));
  expect(exported.season).toHaveLength(1);
  expect(exported.season[0]).toMatchObject(game());
  await page.evaluate(()=>{ffStore.removeItem(LS_KEY);renderSeasonScreen();});
  await importFile(page,exported);
  await page.locator('#sheet-ok').click();
  await expect(summary(page)).toHaveText('W 24–18');
  expect(await local(page)).toEqual(exported.season);
});
