import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Browser } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { opensRoom, SPOTS } from '../web/src/desk/spots.ts';

test('the room opens on a bare front page only, and never against the visitor\'s settings', () => {
  const can = { still: false, webgl: true };
  assert.equal(opensRoom({ search: '', hash: '' }, can), true);
  assert.equal(opensRoom({ search: '?genre=racing', hash: '' }, can), false);
  assert.equal(opensRoom({ search: '', hash: '#worlds' }, can), false);
  assert.equal(opensRoom({ search: '', hash: '' }, { ...can, still: true }), false);
  assert.equal(opensRoom({ search: '', hash: '' }, { ...can, webgl: false }), false);
  assert.equal(new Set(SPOTS.map((s) => s.id)).size, SPOTS.length);
  for (const s of SPOTS) assert.ok(!!s.href !== !!s.act, `${s.id} does exactly one thing`);
});

test('the room: every thing can be reached, sitting down opens the page, Back stands up', { timeout: 90_000 }, async (t) => {
  if (!existsSync(path.resolve(import.meta.dirname, '../web/dist/index.html'))) return t.skip('Run npm run build first.');
  let browser: Browser;
  try { browser = await launchChrome({ args: ['--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('A Chrome-compatible browser is required.'); }
  const old = Object.fromEntries(['DATA_DIR', 'APP_ORIGIN', 'GAME_ORIGIN', 'TEMPLATES_DIR'].map((k) => [k, process.env[k]]));
  const dir = await mkdtemp(path.join(tmpdir(), 'desk-room-'));
  for (const k of Object.keys(old)) delete process.env[k];
  process.env.DATA_DIR = dir;
  const s = await startServers({
    port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', live: null, proxySecret: '', trustProxy: false,
    gamesRepo: null, chain: { networks: [], sponsor: false }, maker: { meshyKey: undefined, tripoKey: undefined, elevenKey: undefined, blender: null, paidPerDay: 0, paidPerUser: 0 }, wishers: [],
    loadGenie: async () => ({ genieMode: () => 'off', async grantWish() { throw Error('No AI here'); } }),
  });
  t.after(async () => {
    try { await browser.close(); await s.close(); }
    finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } await rm(dir, { recursive: true, force: true }); }
  });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' })).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('buidl.tour.v1', '{"status":"off"}'));
  const ready = () => page.locator('.desk-stage[data-ready]').waitFor({ timeout: 30_000 });

  await page.goto(s.appOrigin); await ready();
  for (const spot of SPOTS) if (spot.href) assert.equal(await page.locator(`a[data-spot="${spot.id}"]`).getAttribute('href'), spot.href);
  assert.equal(await page.locator('h1:not([aria-hidden] h1)').count(), 1, 'one heading for screen readers');
  assert.equal(await page.locator('.desk-page .landing-hero').count(), 1, 'the monitor shows the real front page');

  await page.getByRole('button', { name: 'Sit down', exact: true }).click();
  await page.locator('main.landing #worlds').waitFor({ timeout: 30_000 });
  assert.equal(await page.locator('.desk-canvas').count(), 0, 'the room is gone once seated');
  await page.goBack(); await ready();
  await page.locator('a[data-spot="calendar"]').focus(); await page.keyboard.press('Enter');
  await page.waitForURL('**/events', { timeout: 30_000 });
  assert.deepEqual(errors, []);
});
