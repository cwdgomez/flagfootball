// Run with: node --test test/linked-license.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');

const app = readFileSync(resolve(__dirname,'../app.html'),'utf8');
function jsBlock(start, end) {
  const at = app.indexOf(start);
  assert.ok(at >= 0, `missing block: ${start}`);
  const stop = app.indexOf(end, at + start.length);
  assert.ok(stop >= 0, `missing ending: ${end}`);
  return app.slice(at, stop);
}
const tested = [
  jsBlock('function readLinkedLicense(token){','function showLicensePanel(){'),
  jsBlock('function scheduleProRecheck(){','\n}\n') + '\n}\n',
  jsBlock('function checkAndLinkLicense(){','/* ═')
].join('\n');
const defer = () => new Promise(resolve => setImmediate(resolve));
const response = (status, value) => ({ ok: status >= 200 && status < 300, status, json: async () => value });
function setup({ known = true, gate = false, fetches = [] } = {}) {
  const state = new Map(known ? [['pro','unlocked'],['key','synthetic-fixture'],['last','0']] : []);
  let token = 'first-fixture'; const requests = [], toasts = [];
  const scope = {
    localStorage: {
      getItem: key => state.get(key) ?? null,
      setItem: (key, val) => state.set(key, String(val)),
      removeItem: key => state.delete(key)
    },
    fetch(url, options) {
      requests.push({ url, options }); assert.ok(fetches.length,'unexpected fetch');
      return Promise.resolve(fetches.shift());
    },
    getAuthToken: () => token, isPro: () => state.get('pro') === 'unlocked',
    GATE_ACTIVE: gate, SYNC_API_BASE:'https://example.invalid', LS_PRO:'pro', LS_LICENSE:'key', LS_GATE:'gate',
    LS_PRO_LAST_CHECK:'last', LS_PRO_FAIL_SINCE:'fail', LS_PRO_END:'end',
    PRO_RECHECK_INTERVAL: 3000, PRO_GRACE_PERIOD:604800000,
    updateProUI(){}, hideGate(){}, showToast(s){ toasts.push(s); }, showLicensePanel(){},
    console: { error(){} }
  };
  vm.runInNewContext(tested,scope);
  return { scope,state,requests,toasts,setToken: value => { token = value; } };
}

test('HTTP 503 is not a false entitlement and leaves known Pro in its existing grace', async () => {
  const q = setup({ fetches:[response(503,{has_active_license:false})] });
  q.scope.scheduleProRecheck(); await defer();
  assert.equal(q.state.get('pro'),'unlocked');
  assert.ok(Number(q.state.get('fail')) > 0);
  assert.equal(q.requests[0].options.cache,'no-store');
});
test('an explicit successful negative answer is still authoritative', async () => {
  const q = setup({ fetches:[response(200,{has_active_license:false})] });
  q.scope.scheduleProRecheck(); await defer();
  assert.equal(q.state.get('pro'),undefined);
});
test('malformed success leaves Pro intact and does not start an auto-link', async () => {
  const q = setup({ fetches:[response(200,{has_active_license:'true'})] });
  q.scope.checkAndLinkLicense(); await defer();
  assert.equal(q.state.get('pro'),'unlocked'); assert.equal(q.requests.length,1);
});
test('an unavailable lookup does not send a second link request with the saved key', async () => {
  const q = setup({ fetches:[response(503,{error:'try later'})] });
  q.scope.checkAndLinkLicense(); await defer();
  assert.equal(q.state.get('key'),'synthetic-fixture'); assert.equal(q.requests.length,1);
});
test('a successful linked Pro response restores a returning Lite browser', async () => {
  const q = setup({ known:false, fetches:[response(200,{has_active_license:true, license_key:'synthetic-fixture'})] });
  await q.scope.postAuthRoute();
  assert.equal(q.state.get('pro'),'unlocked');
  assert.equal(q.state.get('key'),'synthetic-fixture');
});
test('a stale previous-session negative response cannot downgrade a new session', async () => {
  let finish;
  const q = setup({ fetches:[new Promise(resolve => { finish = resolve; })] });
  q.scope.scheduleProRecheck(); q.setToken('new-fixture');
  finish(response(200,{has_active_license:false})); await defer();
  assert.equal(q.state.get('pro'),'unlocked');
});
test('a stale previous-session failed link response cannot clear a new session', async () => {
  let finish;
  const q = setup({ fetches:[new Promise(resolve => { finish = resolve; })] });
  q.scope.linkLocalLicenseToAccount('synthetic-fixture'); q.setToken('new-fixture');
  finish(response(403,{code:'email_mismatch'})); await defer();
  assert.equal(q.state.get('pro'),'unlocked');
  assert.equal(q.state.get('key'),'synthetic-fixture');
});
