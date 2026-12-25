import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { Browser, Route } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { api } from '../web/src/api.ts';
import { auth } from '../web/src/auth.ts';
import { keeper } from '../web/src/keeper.ts';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test('save flushes serialize and a replacement keeper waits for the latest write', async (t) => {
  const before = auth.get();
  t.after(() => auth.set(before));
  auth.set({ user: { id: 'player-audit', name: 'Test' }, mode: 'guest' });
  let data: unknown = { progress: 0 };
  let reads = 0;
  const sends: { data: unknown; done: ReturnType<typeof deferred> }[] = [];
  t.mock.method(api, 'me', async () => ({ avatar: {} }));
  t.mock.method(api, 'save', async () => { reads++; return { data }; });
  t.mock.method(api, 'putSave', async (_id: string, value: unknown) => {
    const done = deferred();
    sends.push({ data: value, done });
    await done.promise;
    data = value;
    return new Response('{}');
  });
  const first = keeper('world-audit', 'player-audit');
  await first.load();
  first.save({ progress: 1 });
  first.flush();
  await tick();
  first.save({ progress: 2 });
  first.flush();
  const replacement = keeper('world-audit', 'player-audit').load();
  await tick();
  assert.equal(sends.length, 1, 'the second PUT must not overtake the first');
  assert.equal(reads, 1, 'a restarted game cannot read the previous state during a flush');
  sends[0]!.done.resolve();
  await tick();
  assert.equal(sends.length, 2);
  assert.deepEqual(sends[1]!.data, { progress: 2 });
  assert.equal(reads, 1);
  sends[1]!.done.resolve();
  assert.deepEqual((await replacement).save, { progress: 2 });
  assert.equal(reads, 2);
});

// The actual production entry point, with every network request intercepted.
// Regressions here never contact hosted services, wallets, or model providers.
const dist = path.resolve(import.meta.dirname, '../web/dist');
const origin = 'http://127.0.0.1:18112';
const gameId = 'abcdefghij';
const mockGame = { id: gameId, title: 'Audit World', ownerId: 'somebody', createdAt: 0, draft: 1, live: 1 };
const pack = (title: string) => ({ id: title, title, blurb: '', by: 'Tester', license: 'CC0-1.0', share: 0, version: 1, gets: 0, mine: false, assets: [], addons: [] });
const json = (r: Route, value: unknown) => r.fulfill({ json: value });

async function browserForTest(): Promise<Browser | undefined> {
  if (!existsSync(path.join(dist, 'index.html'))) return;
  try { return await launchChrome(); } catch {}
}

test('real web entry ignores stale marketplace queries and removes an old account pass immediately', { timeout: 60_000 }, async (t) => {
  const browser = await browserForTest();
  if (!browser) return t.skip('Build web and provide a local Chromium browser to run the UI regressions.');
  t.after(() => browser.close());
  const context = await browser.newContext();
  const oldSearch = deferred(), oldSearchStarted = deferred(), guestPass = deferred(), guestPassStarted = deferred();
  t.after(() => { oldSearch.resolve(); guestPass.resolve(); });
  await context.addInitScript(() => {
    if (top === self && !sessionStorage.getItem('seeded')) {
      localStorage.setItem('genie.session', JSON.stringify({ mode: 'guest', token: 'mock-old-account', user: { id: 'old-user', name: 'Old Player' } }));
      sessionStorage.setItem('seeded', 'yes');
    }
    if (top === self) {
      // A local stand-in socket: no WebSocket connection leaves the browser.
      const state = { opened: 0, closed: 0 };
      Object.assign(window, { auditSockets: state, WebSocket: class {
        static OPEN = 1;
        readyState = 1;
        onopen?: () => void;
        constructor() { state.opened++; queueMicrotask(() => this.onopen?.()); }
        send() {}
        close() { state.closed++; this.readyState = 3; }
      } });
    }
  });
  await context.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== origin) return r.abort();
    if (u.pathname === '/api/config') return json(r, { gameOrigin: origin, privyAppId: null, genie: 'off', networks: [] });
    if (u.pathname === '/api/genre-mods') return json(r, { genres: {}, mods: [], recipes: {} });
    if (u.pathname === '/api/packs') {
      const query = u.searchParams.get('q');
      if (query === 'old') {
        oldSearchStarted.resolve();
        await oldSearch.promise;
        return json(r, [pack('Old pack')]);
      }
      return json(r, query === 'new' ? [pack('New pack')] : []);
    }
    if (u.pathname === '/api/games') return json(r, []);
    if (u.pathname === `/api/games/${gameId}`) return json(r, mockGame);
    if (u.pathname === `/api/games/${gameId}/token/pass`) {
      if (r.request().headers().authorization) return json(r, { key: 'mock-old-pass' });
      guestPassStarted.resolve();
      await guestPass.promise;
      return json(r, { closed: 'Wallet required for this game' });
    }
    if (u.pathname.startsWith('/api/')) return json(r, {});
    if (u.pathname === '/frame') return r.fulfill({ contentType: 'text/html', body: `<html><body>Mock frame<script>setTimeout(() => parent.postMessage({genie:1,type:'net',msg:{t:'hello'}}, '*'), 50)</script></body></html>` });
    const file = path.resolve(dist, `.${u.pathname}`);
    if (file.startsWith(dist + path.sep) && existsSync(file) && path.extname(file)) return r.fulfill({ path: file });
    return r.fulfill({ path: path.join(dist, 'index.html') });
  });
  const page = await context.newPage();
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto(`${origin}/packs`);
  await page.getByLabel('Search packs').fill('old');
  await oldSearchStarted.promise;
  await page.getByLabel('Search packs').fill('new');
  await page.getByText('New pack', { exact: true }).waitFor();
  const oldResponse = page.waitForResponse((r) => r.url().includes('/api/packs?q=old'));
  oldSearch.resolve();
  await (await oldResponse).finished();
  await page.waitForTimeout(200);
  assert.equal(await page.getByText('Old pack', { exact: true }).count(), 0);
  assert.equal(await page.getByText('New pack', { exact: true }).count(), 1);

  await page.goto(`${origin}/p/${gameId}`);
  await page.locator('iframe[src*="mock-old-pass"]').waitFor();
  await page.waitForFunction(() => (window as any).auditSockets.opened === 1);
  // Simulate the embedded document navigating itself a second time. Its
  // socket must go away even though the host page remains open.
  await page.locator('.frame iframe').evaluate((frame: HTMLIFrameElement) => { frame.src += '&reload=1'; });
  await page.getByText('This game tried to leave its sandbox and was stopped.').waitFor();
  assert.equal(await page.evaluate(() => (window as any).auditSockets.closed), 1);
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.locator('iframe[src*="mock-old-pass"]').waitFor();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await guestPassStarted.promise;
  assert.equal(await page.locator('.frame iframe').count(), 0, 'old access pass cannot start a frame for a signed-out player');
  guestPass.resolve();
  await page.getByText('Wallet required for this game').waitFor();
  assert.equal(await page.locator('.frame iframe').count(), 0);
});
