const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const path = require('node:path');

test.use({ serviceWorkers: 'block' });

const pageSource = readFileSync(path.join(__dirname, '..', 'parent.html'), 'utf8');
const viewer = 'https://scoreboard.example.test/parent.html';
const fakeCode = 'DEMO01';

function game(extra = {}) {
  return {
    team: 'River & Oak', opp: 'Canyon', cq: 2, quarters: 2, ts: Date.now(), date: '2026-12-13',
    primary: '#123abc', secondary: '#abc', qb: "D'Angelo",
    scores: JSON.stringify({ us: [6, 8], them: [7, 0] }),
    roster: JSON.stringify(["D'Angelo", 'Sam & Riley', 'Absent Player']),
    absent: JSON.stringify(['Absent Player']),
    stats: JSON.stringify({
      "D'Angelo": { 1: { qbTDs: 1 }, 2: { qbTDs: 1, qbConvs: 1 } },
      'Sam & Riley': { 1: { catches: 3, tds: 1 }, 2: { flags: 1, conv1: 1 } },
      'Absent Player': { 1: { tds: 5 } },
    }),
    ...extra,
  };
}

async function open(page, { search = '?code=' + fakeCode, reply = { status: 200, found: true, game_data: game() } } = {}) {
  const requests = [], exceptions = [];
  let next = reply;
  page.on('pageerror', err => exceptions.push(err.message));
  // Fulfill the document and the fake feed locally. Nothing can reach a real site.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://scoreboard.example.test' && url.pathname === '/parent.html') {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: pageSource });
    }
    if (url.origin === 'https://api.cgmaxfftp.com' && url.pathname === '/api/live-game') {
      requests.push({ code: url.searchParams.get('code'), method: route.request().method() });
      return route.fulfill({
        status: next.status,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({ found: next.found, game_data: next.game_data }),
      });
    }
    return route.abort();
  });
  await page.goto(viewer + search);
  return { requests, exceptions, setReply: obj => { next = obj; } };
}

test('a regular parent link shows score, quarters, rank, stats and literal names', async ({ page }) => {
  const fixture = await open(page);
  await expect(page.locator('.score-name')).toHaveText(['River & Oak', 'Canyon']);
  await expect(page).toHaveTitle('River & Oak vs Canyon · Live · CGMax FFTP');
  await expect(page.locator('.score-num')).toHaveText(['14', '7']);
  await expect(page.locator('.q-us')).toHaveText(['6', '8']);
  await expect(page.locator('.q-them')).toHaveText(['7', '0']);
  await expect(page.locator('.q-label')).toHaveText('Q2');
  await expect(page.locator('.q-pip.current')).toHaveCount(1);
  await expect(page.locator('.stat-pname')).toHaveText(['Sam & Riley', "D'Angelo"]);
  await expect(page.locator('.pill-qbt')).toHaveText('2 TD');
  await expect(page.locator('.pill-c')).toHaveText('3 Rec');
  await expect(page.getByText('Absent Player')).toHaveCount(0);
  expect(fixture.requests[0]).toEqual({ code: fakeCode, method: 'GET' });
  expect(fixture.exceptions).toEqual([]);
});

test('legacy parent links and the refresh button still work', async ({ page }) => {
  const fixture = await open(page, { search: '?s=demo01' });
  await expect(page.locator('.score-num.us')).toHaveText('14');
  fixture.setReply({ status: 200, found: true, game_data: game({ scores: { us: [6, 15], them: [7, 0] } }) });
  await page.getByTitle('Refresh').click();
  await expect(page.locator('.score-num.us')).toHaveText('21');
  expect(fixture.requests.slice(0, 2)).toEqual([{ code: fakeCode, method: 'GET' }, { code: fakeCode, method: 'GET' }]);
  expect(fixture.exceptions).toEqual([]);
});

test('a four-quarter final keeps the final state and does not show a live indicator', async ({ page }) => {
  await open(page, { reply: { status: 200, found: true, game_data: game({
    cq: 5, quarters: 4, scores: { us: [6, 7, 0, 8], them: [0, 7, 0, 0] },
  }) } });
  await expect(page.locator('.score-num')).toHaveText(['21', '7']);
  await expect(page.locator('.q-pip.done')).toHaveCount(4);
  await expect(page.locator('.q-label')).toHaveText('FINAL');
  await expect(page.locator('#live-status-badge')).toHaveText('FINAL');
  await expect(page.locator('.live-dot')).toHaveCount(0);
});

test('mixed older and malformed score data degrade to numeric defaults', async ({ page }) => {
  const fixture = await open(page, { reply: { status: 200, found: true, game_data: game({
    team: {}, primary: 'unknown', date: 'unknown', quarters: 'pending', cq: false,
    scores: { us: ['6', 'pending'], them: [4, null] },
    roster: ['Sam & Riley', 'Sam & Riley', false, null],
    absent: {},
    stats: { 'Sam & Riley': { 1: { catches: '3', tds: 'pending', ints: -1, flags: 1.5 }, 2: { catches: 2 } } },
  }) } });
  await expect(page.locator('.score-name').first()).toHaveText('Us');
  await expect(page.locator('.score-num')).toHaveText(['6', '4']);
  await expect(page.locator('.q-us')).toHaveText(['6', '0']);
  await expect(page.locator('.q-label')).toHaveText('Q1');
  await expect(page.locator('.q-pip')).toHaveCount(2);
  await expect(page.locator('.stat-pname')).toHaveText(['Sam & Riley']);
  await expect(page.locator('.pill-c')).toHaveText('5 Rec');
  await expect(page.locator('.pill-td, .pill-int, .pill-f, .matchup-date')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--p'))).toBe('#AA0000');
  expect(fixture.exceptions).toEqual([]);
});

test('without a code the viewer does not request a game', async ({ page }) => {
  const fixture = await open(page, { search: '' });
  await expect(page.getByText('NEED GAME LINK', { exact: true })).toBeVisible();
  await expect(page.locator('#live-status-badge')).toHaveText('OFFLINE');
  expect(fixture.requests).toEqual([]);
});

test('waiting before kickoff and ended-after-update remain distinct', async ({ page }) => {
  const fixture = await open(page, { reply: { status: 404, found: false } });
  await expect.poll(() => fixture.requests.length).toBe(1);
  await expect(page.getByText('WAITING FOR KICKOFF', { exact: true })).toBeVisible();
  await expect(page.locator('#main-content strong')).toHaveText(fakeCode);
  fixture.setReply({ status: 200, found: true, game_data: game() });
  await page.getByTitle('Refresh').click();
  await expect(page.locator('.score-num.us')).toHaveText('14');
  fixture.setReply({ status: 404, found: false });
  await page.getByTitle('Refresh').click();
  await expect(page.locator('#error-banner')).toContainText('Game session ended or expired');
  await expect(page.locator('.score-num.us')).toHaveText('14');
});

test('a temporary connection error preserves the last score and recovers', async ({ page }) => {
  const fixture = await open(page);
  await expect(page.locator('.score-num.us')).toHaveText('14');
  fixture.setReply({ status: 503, found: false });
  for (let i = 0; i < 3; i++) {
    await page.getByTitle('Refresh').click();
    await expect.poll(() => fixture.requests.length).toBe(i + 2);
  }
  await expect(page.locator('#error-banner')).toContainText('Connection issue');
  await expect(page.locator('.score-num.us')).toHaveText('14');
  fixture.setReply({ status: 200, found: true, game_data: game({ scores: { us: [6, 16], them: [7, 0] } }) });
  await page.getByTitle('Refresh').click();
  await expect(page.locator('.score-num.us')).toHaveText('22');
  await expect(page.locator('#error-banner')).toBeHidden();
  expect(fixture.exceptions).toEqual([]);
});

test('the scoreboard picks up normal updates on its existing polling interval', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-13T16:00:00Z') });
  const fixture = await open(page, { reply: { status: 200, found: true, game_data: game({ ts: Date.parse('2026-12-13T16:00:00Z') }) } });
  await expect(page.locator('.score-num.us')).toHaveText('14');
  fixture.setReply({ status: 200, found: true, game_data: game({ scores: { us: [12, 8], them: [7, 0] }, ts: Date.parse('2026-12-13T16:00:00Z') }) });
  await page.clock.fastForward(10001);
  await expect(page.locator('.score-num.us')).toHaveText('20');
  expect(fixture.requests.length).toBeGreaterThanOrEqual(2);
});

test('rate-limit backoff does not erase the last successful scores', async ({ page }) => {
  await page.clock.install();
  const fixture = await open(page);
  await expect(page.locator('.score-num.us')).toHaveText('14');
  fixture.setReply({ status: 429, found: false });
  await page.getByTitle('Refresh').click();
  await expect.poll(() => fixture.requests.length).toBe(2);
  await expect(page.locator('.score-num.us')).toHaveText('14');
  await page.getByTitle('Refresh').click();
  await expect(page.locator('.score-num.us')).toHaveText('14');
  fixture.setReply({ status: 200, found: true, game_data: game({ scores: { us: [12, 8], them: [7, 0] } }) });
  await page.clock.fastForward(40001);
  await expect(page.locator('.score-num.us')).toHaveText('20');
  expect(fixture.exceptions).toEqual([]);
});
