'use strict';

const { expect } = require('@playwright/test');

// Test the real screens with a simulated returning coach and a stubbed API.
// No checkout, auth provider, database, or outbound email is contacted.
async function openCoach(page, { pro = false, roster, season } = {}) {
  const context = page.context();
  const origin = new URL(await page.evaluate(() => location.href)).origin;
  // Playwright serves this suite on localhost. A misconfigured target fails closed.
  if (origin !== 'http://localhost:3333' && origin !== 'null') throw new Error('Coach fixture requires localhost');
  const local = 'http://localhost:3333';
  const uid = 'browser-fixture-coach';
  const token = 'browser-fixture-token';
  await context.addInitScript(({ local, uid, roster, season }) => {
    if (location.origin !== local || sessionStorage.getItem('browser-coach-ready')) return;
    sessionStorage.setItem('browser-coach-ready', '1');
    const prefix = 'fftp-v2:user:' + uid + ':';
    localStorage.setItem(prefix + 'ff_onboarded', '1');
    if (roster) localStorage.setItem(prefix + 'ff_roster_default', JSON.stringify(roster));
    if (season) localStorage.setItem(prefix + 'ff_season_default', JSON.stringify(season));
  }, { local, uid, roster, season });

  const sdk = `window.supabase={createClient(){
    const session={access_token:${JSON.stringify(token)},user:{id:${JSON.stringify(uid)},email:'coach@example.test'}};
    return {auth:{
      async getSession(){return {data:{session}};},
      onAuthStateChange(fn){setTimeout(()=>fn('INITIAL_SESSION',session),0);return {data:{subscription:{unsubscribe(){}}}};}
    },from(){return {select(){return this;},eq(){return this;},update(){return this;},
      async maybeSingle(){return {data:null};},async upsert(){return {};}};}};
  }};`;
  let licenseReads = 0;
  await context.route('**/*', async route => {
    const request = route.request();
    const u = new URL(request.url());
    if (u.origin === local) return route.continue();
    if (u.hostname === 'cdn.jsdelivr.net' && u.pathname.includes('/supabase-js@')) {
      return route.fulfill({ contentType: 'application/javascript', body: sdk });
    }
    if (u.origin !== 'https://api.cgmaxfftp.com') return route.abort();
    const headers = {
      'Access-Control-Allow-Origin': local,
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (request.headers().authorization !== 'Bearer ' + token) return route.fulfill({ status: 401, headers });
    if (u.pathname === '/api/check-license-link' && request.method() === 'GET') {
      licenseReads++;
      return route.fulfill({ headers, json: { has_active_license: pro } });
    }
    if (u.pathname === '/api/download-coach-data' && request.method() === 'GET') {
      return route.fulfill({ headers, json: { success: true, items: [] } });
    }
    if (u.pathname === '/api/upload-coach-data' && request.method() === 'POST') {
      return route.fulfill({ headers, json: { success: true, server_version: 1 } });
    }
    return route.fulfill({ status: 404, headers });
  });
  await page.goto(local + '/app.html');
  await expect.poll(() => licenseReads).toBeGreaterThan(0);
  if (!pro) {
    await page.getByRole('button', { name: /Continue as Lite/ }).click();
  }
  await expect(page.locator('#code-gate')).toBeHidden();
  await expect(page.locator('#screen-setup.active')).toBeVisible();
}

module.exports = { openCoach };
