import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createRooms } from '../server/rooms.ts';
import { createGame, setHosting } from '../server/store.ts';
import { startServers } from '../server/app.ts';
import { closeGameData } from '../server/game-data.ts';
import { launchChrome } from '../genie/browser.ts';
import { forgetRoom, parseRoomReceipt, readRoomReceipt, rememberRoom } from '../web/src/room-session.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const root = path.resolve(import.meta.dirname, '..');

/** A one-player draft room, spoken to the way the studio speaks to it. */
async function room(t: any, resumeTimeoutMs?: number) {
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-draft-reload-'));
  process.env.DATA_DIR = dir;
  const game = await createGame({ ownerId: 'owner', title: 'Draft reload', template: 'blank' });
  await setHosting(game.id, { maxPlayers: 1, access: 'open' });
  const rooms = createRooms({ allowedOrigins: new Set(['http://app.example']), checkDraftKey: () => true, mayPlay: async () => true, resumeTimeoutMs });
  const server = createServer();
  server.on('upgrade', rooms.upgrade); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const sockets: WebSocket[] = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    rooms.close(); server.close();
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  return async (token = '') => {
    const url = `ws://127.0.0.1:${(server.address() as any).port}/ws?g=${game.id}&v=draft&k=key${token ? '&r=' + token : ''}`;
    const ws = new WebSocket(url, ['genie.room.v1'], { headers: { Origin: 'http://app.example' } });
    sockets.push(ws);
    const answer = new Promise<any>(resolve => {
      ws.on('message', d => { const m = JSON.parse(String(d)); if (m.t === 'welcome') resolve(m); });
      ws.on('close', code => resolve({ closed: code }));
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name: 'owner' })));
    const welcome = await answer;
    return { ws, welcome };
  };
}
/** Closes from the page's side and waits until the server has let go of the socket. */
async function leave(ws: WebSocket, code: number) {
  const closed = once(ws, 'close'); ws.close(code); await closed; await pause(50);
}

test('a dropped draft socket gets the same place back with its token', { timeout: 10_000 }, async t => {
  const dial = await room(t);
  const first = await dial();
  await leave(first.ws, 1001);
  assert.equal((await dial()).welcome.closed, 4000, 'without the token the held place reads as full');
  const back = await dial(first.welcome.resume);
  assert.equal(back.welcome.id, first.welcome.id);
});

test('leaving on purpose frees the draft place at once', { timeout: 10_000 }, async t => {
  const dial = await room(t);
  const first = await dial();
  await leave(first.ws, 4003);
  const stranger = await dial();
  assert.ok(stranger.welcome.id);
  assert.notEqual(stranger.welcome.id, first.welcome.id);
});

test('an expired or unknown token joins a draft as a new player', { timeout: 10_000 }, async t => {
  const dial = await room(t, 100);
  const first = await dial();
  await leave(first.ws, 1001);
  await pause(200);
  const late = await dial(first.welcome.resume);
  assert.ok(late.welcome.id);
  assert.notEqual(late.welcome.id, first.welcome.id);
  await leave(late.ws, 4003);
  assert.ok((await dial('A'.repeat(24))).welcome.id);
});

function fakeStorage(t: any) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const items = new Map<string, string>();
  const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });
  t.after(() => { if (had) Object.defineProperty(globalThis, 'sessionStorage', had); else delete (globalThis as any).sessionStorage; });
  return items;
}
const token = (c: string) => c.repeat(24);
const studio = JSON.stringify(['draft', 'game', '', 0, 'me']);
const play = JSON.stringify(['game', 3, '', 0, 'me']);

test('a studio receipt and a play page receipt do not answer for or replace each other', t => {
  fakeStorage(t);
  rememberRoom(studio, token('a'));
  assert.equal(readRoomReceipt(play), null);
  rememberRoom(play, token('b'), { x: 1, y: 2, z: 3, yaw: 0 });
  assert.equal(readRoomReceipt(studio)?.token, token('a'));
  assert.equal(readRoomReceipt(play)?.token, token('b'));
  forgetRoom(play);
  assert.equal(readRoomReceipt(play), null);
  assert.equal(readRoomReceipt(studio)?.token, token('a'));
});

test('once a receipt is forgotten no later reader gets the token', t => {
  const items = fakeStorage(t);
  rememberRoom(studio, token('a'));
  assert.equal(readRoomReceipt(studio)?.token, token('a'));
  forgetRoom(studio); // the first tab was welcomed
  assert.equal(readRoomReceipt(studio), null);
  assert.equal(items.size, 0);
});

test('the old single receipt is still read, at most four are kept and expired ones are dropped', t => {
  const items = fakeStorage(t);
  const stored = () => JSON.parse([...items.values()][0]!) as { scope: string }[];
  items.set('genie.room.resume', JSON.stringify({ scope: play, token: token('o'), time: Date.now() }));
  assert.equal(readRoomReceipt(play)?.token, token('o'));
  rememberRoom(studio, token('a'));
  assert.equal(readRoomReceipt(play)?.token, token('o'));
  for (const n of [1, 2, 3, 4]) rememberRoom('other' + n, token('c'));
  assert.deepEqual(stored().map(r => r.scope), ['other1', 'other2', 'other3', 'other4']);
  items.set('genie.room.resume', JSON.stringify([{ scope: 'old', token: token('d'), time: Date.now() - 31_000 }]));
  rememberRoom(studio, token('a'));
  assert.deepEqual(stored().map(r => r.scope), [studio]);
  assert.equal(parseRoomReceipt('[null,5,"x"]', studio), null);
  assert.equal(parseRoomReceipt('not json', studio), null);
});

test('blocked storage is not an error', t => {
  fakeStorage(t);
  const blocked = () => { throw new Error('denied'); };
  Object.assign((globalThis as any).sessionStorage, { getItem: blocked, setItem: blocked, removeItem: blocked });
  rememberRoom(studio, token('a'));
  forgetRoom(studio);
  assert.equal(readRoomReceipt(studio), null);
});

test('the studio of a one-player game survives reloads and leaving without a full room', { timeout: 150_000 }, async t => {
  if (!existsSync(path.join(root, 'web', 'dist', 'index.html'))) return t.skip('web app not built (npm run build)');
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); }
  catch { return t.skip('Chrome-compatible browser could not launch in this environment'); }
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-draft-reload-browser-'));
  process.env.DATA_DIR = dir;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  t.after(async () => {
    await browser.close(); await server?.close(); closeGameData(dir);
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  });
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', loadGenie: async () => null });
  const api = async (route: string, body: unknown, bearer?: string) => {
    const response = await fetch(s.appOrigin + route, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) }, body: JSON.stringify(body) });
    assert.ok(response.ok, route);
    return response.json() as any;
  };
  const guest = await api('/api/guest', { name: 'Owner' });
  const game = await api('/api/games', { title: 'Solo draft', template: 'blank' }, guest.token);
  await setHosting(game.id, { maxPlayers: 1, access: 'open' });
  const context = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({ origin, session }) => { if (location.origin === origin) localStorage.setItem('genie.session', JSON.stringify(session)); }, { origin: s.appOrigin, session: { mode: 'guest', token: guest.token, user: guest.user } });
  await context.addInitScript(() => {
    const w = window as any;
    if (top === self) {
      // remembers a full-room card even if it is gone again a moment later
      new MutationObserver(() => { if (document.querySelector('.room-full')) w.__sawFull = true; }).observe(document, { subtree: true, childList: true, attributes: true });
    } else addEventListener('message', e => { if (e.data?.type === 'net' && e.data.msg?.t === 'welcome') (w.__welcomes ??= []).push(Object.keys(e.data.msg)); });
  });
  await context.addInitScript(() => {
    if (top !== self) return;
    const message = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage')!;
    Object.defineProperty(WebSocket.prototype, 'onmessage', { ...message, set(this: WebSocket, heard: (e: MessageEvent) => void) {
      message.set!.call(this, (e: MessageEvent) => {
        if (sessionStorage.getItem('test.lose-welcome') && String(e.data).includes('"t":"welcome"')) (window as any).__lost = true;
        else heard(e);
      });
    } });
  });
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const page = await context.newPage();
  const resumed: boolean[] = [];
  page.on('websocket', ws => ws.on('framereceived', ({ payload }) => { const m = JSON.parse(String(payload)); if (m.t === 'welcome') resumed.push(m.resumed); }));
  const running = async (within: number) => {
    await page.getByText('1 here', { exact: true }).waitFor({ timeout: within });
    assert.equal(await page.evaluate(() => (window as any).__sawFull ?? false), false, 'the full-room card never appears');
  };
  await page.goto(s.appOrigin + '/g/' + game.id);
  await running(60_000);
  for (let i = 0; i < 3; i++) {
    await page.reload();
    await running(5_000);
  }
  assert.deepEqual(resumed, [false, true, true, true], 'each reload took the same place back');
  const frame = await (await page.locator('iframe[data-game-frame="active"]').elementHandle())!.contentFrame();
  const welcomes: string[][] = await frame!.evaluate(() => (window as any).__welcomes ?? []);
  assert.ok(welcomes.length, 'the game frame was given the welcome');
  assert.ok(welcomes.every(keys => !keys.includes('resume')), 'the resume token stays with the site');
  // a reload between the hello and the welcome: the server has let the page in, the page never hears of it
  await page.evaluate(() => sessionStorage.setItem('test.lose-welcome', '1'));
  await page.reload();
  await page.waitForFunction(() => (window as any).__lost, undefined, { timeout: 30_000 });
  await page.evaluate(() => sessionStorage.removeItem('test.lose-welcome'));
  await page.reload();
  await running(5_000);
  const go = (to: string) => page.evaluate(url => { history.pushState(null, '', url); dispatchEvent(new PopStateEvent('popstate')); }, to);
  await go('/games');
  await page.locator('iframe[data-game-frame]').waitFor({ state: 'detached' });
  await go('/g/' + game.id);
  await running(5_000);
  assert.equal(resumed.at(-1), false, 'leaving gave the place up, so this is a new join');
  // somebody else in the same one-player draft still waits
  const second = await context.newPage();
  await second.goto(s.appOrigin + '/g/' + game.id);
  await second.locator('.frame-badge.room-full').waitFor({ timeout: 30_000 });
});
