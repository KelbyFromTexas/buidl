// The game keeps going when the first player looks away: the room hands the shared world to someone who is looking.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import type { Browser, Page, Route } from 'playwright-core';
import { createRooms } from '../server/rooms.ts';
import { createGame, publish, saveVersion } from '../server/store.ts';
import { startServers } from '../server/app.ts';
import { closeGameData } from '../server/game-data.ts';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';
import { pick } from './studio-menu.ts';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Client = {
  ws: WebSocket; inbox: any[]; id: string; welcome: any;
  send(m: unknown): void; next(t: string): Promise<any>; ping(): Promise<void>; hosts(): string[];
};

/** A connection to a room. `hello` false leaves it unintroduced. */
async function connect(url: string, sockets: WebSocket[], hello: boolean, protocols: string[] = [], origin = 'http://app.example'): Promise<Client> {
  const ws = new WebSocket(url, protocols, { headers: { Origin: origin } });
  sockets.push(ws);
  const inbox: any[] = [];
  ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
  await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const client: Client = {
    ws, inbox, id: '', welcome: undefined,
    send: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    async next(kind) {
      for (let i = 0; i < 200; i++) {
        const n = inbox.findIndex((m) => m.t === kind);
        if (n >= 0) return inbox.splice(n, 1)[0];
        await pause(5);
      }
      throw Error(`Missing ${kind} in ${JSON.stringify(inbox)}`);
    },
    // Messages are answered in order, so after a pong everything sent before it has been dealt with.
    async ping() { client.send({ t: 'ping', c: 1 }); await client.next('pong'); },
    /** The host changes seen since last asked. */
    hosts() {
      const found = inbox.filter((m) => m.t === 'host').map((m) => m.hostId);
      for (let i = inbox.length - 1; i >= 0; i--) if (inbox[i].t === 'host') inbox.splice(i, 1);
      return found;
    },
  };
  if (hello) {
    client.send({ t: 'hello', name: 'player' });
    client.welcome = await client.next('welcome');
    client.id = client.welcome.id;
  }
  return client;
}

async function fixture(t: TestContext) {
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-awake-host-'));
  process.env.DATA_DIR = dir;
  const game = await createGame({ ownerId: 'owner', title: 'Awake host', template: 'blank' });
  await publish(game.id);
  const rooms = createRooms({ allowedOrigins: new Set(['http://app.example']), checkDraftKey: (_id, key) => key === 'draft-key', mayPlay: async () => true, socketsPerIp: 30, socketsPerIpPerRoom: 30 });
  const server = createServer((_req, res) => res.end('ok'));
  server.on('upgrade', (req, socket, head) => void rooms.upgrade(req, socket, head).catch(() => socket.destroy()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const sockets: WebSocket[] = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    rooms.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const base = `ws://127.0.0.1:${(server.address() as { port: number }).port}/ws?g=${game.id}`;
  const dial = (query = 'v=live', hello = true, protocols: string[] = []) => connect(`${base}&${query}`, sockets, hello, protocols);
  return { dial, rooms };
}

const away = (on: boolean) => ({ t: 'away', on });
/** Everything each client sent has been handled, and everything sent to them before that has arrived. */
const settle = async (...clients: Client[]) => { for (const c of clients) await c.ping(); for (const c of clients) await c.ping(); };

test('a host who looks away hands the room to a player who is looking, and does not take it back', { timeout: 15_000 }, async (t) => {
  const f = await fixture(t), a = await f.dial(), b = await f.dial(), watcher = await f.dial('v=live&watch=1');
  assert.equal(b.welcome.hostId, a.id);
  assert.equal(watcher.welcome.hostId, a.id);
  a.send(away(true));
  await settle(a, b, watcher);
  for (const c of [a, b, watcher]) assert.deepEqual(c.hosts(), [b.id]);
  assert.equal(b.inbox.some((m) => m.t === 'away'), false, 'nobody else is told who is away');

  a.send(away(false));
  await settle(a, b, watcher);
  for (const c of [a, b, watcher]) assert.deepEqual(c.hosts(), []);

  a.send({ t: 'shared', s: { from: 'old host' } });
  a.send({ t: 'keep', s: { from: 'old host' } });
  await settle(a, b);
  b.send({ t: 'shared', s: { from: 'new host' } });
  assert.deepEqual((await a.next('shared')).s, { from: 'new host' });
  await settle(b, watcher);
  assert.equal(b.inbox.some((m) => m.t === 'shared' || m.t === 'kept'), false, 'the old host is no longer passed on');
  const late = await f.dial();
  assert.equal(late.welcome.hostId, b.id);
  assert.deepEqual(late.welcome.shared, { from: 'new host' });
  assert.equal(late.welcome.kept, null);
});

test('two players swapping tabs, and everyone away', { timeout: 15_000 }, async (t) => {
  const f = await fixture(t), a = await f.dial(), b = await f.dial();
  // B first, then A: the last one away leaves the role where it is.
  b.send(away(true));
  await settle(b, a);
  assert.deepEqual(a.hosts(), []);
  a.send(away(true));
  await settle(a, b);
  assert.deepEqual([a.hosts(), b.hosts()], [[], []], 'with everyone away nothing changes');
  b.send(away(false));
  await settle(b, a);
  assert.deepEqual([a.hosts(), b.hosts()], [[b.id], [b.id]], 'the first to return takes over');
  for (let i = 0; i < 3; i++) { a.send(away(false)); a.send(away(true)); a.send(away(false)); }
  await settle(a, b);
  assert.deepEqual([a.hosts(), b.hosts()], [[], []]);
});

test('when the host leaves, the earliest player who is looking follows, or the earliest of all', { timeout: 15_000 }, async (t) => {
  const f = await fixture(t), a = await f.dial(), b = await f.dial(), c = await f.dial();
  b.send(away(true));
  await settle(b);
  a.ws.close(4003);
  await settle(b, c);
  assert.deepEqual(c.hosts(), [c.id]);
  c.send(away(true));
  await settle(c);
  const d = await f.dial();
  d.send(away(true));
  await settle(d);
  c.ws.close(4003);
  await settle(b, d);
  assert.deepEqual(d.hosts(), [b.id]);
});

test('a newcomer waits a moment before taking over from a host who is away', { timeout: 20_000 }, async (t) => {
  const f = await fixture(t), a = await f.dial();
  a.send(away(true));
  await settle(a);
  assert.deepEqual(a.hosts(), [], 'a lone host keeps the role');
  const c = await f.dial(), started = Date.now();
  assert.equal(c.welcome.hostId, a.id);
  await pause(2_500);
  await settle(a, c);
  assert.deepEqual(c.hosts(), []);
  const changed = await c.next('host').catch(async () => { await pause(600); return c.next('host'); });
  assert.equal(changed.hostId, c.id);
  assert.ok(Date.now() - started < 6_000);
  assert.deepEqual((await a.next('host')).hostId, c.id);
  // The old host's connection ending later is only a leave.
  a.ws.close(4003);
  await c.next('leave');
  await settle(c);
  assert.deepEqual(c.hosts(), []);
});

test('a host who returns within that moment stays, and one who leaves is followed at once', { timeout: 20_000 }, async (t) => {
  const f = await fixture(t);
  const a = await f.dial('v=live&room=back1');
  a.send(away(true));
  await settle(a);
  const c = await f.dial('v=live&room=back1');
  a.send(away(false));
  await settle(a, c);
  await pause(3_200);
  await settle(a, c);
  assert.deepEqual([a.hosts(), c.hosts()], [[], []]);

  const b = await f.dial('v=live&room=gone1');
  b.send(away(true));
  await settle(b);
  const d = await f.dial('v=live&room=gone1');
  b.ws.close(4003);
  assert.equal((await d.next('host')).hostId, d.id);
});

test('a resumed connection keeps its place and is no longer away', { timeout: 15_000 }, async (t) => {
  const f = await fixture(t), a = await f.dial(), b = await f.dial();
  b.send(away(true));
  a.send(away(true));
  await settle(b, a);
  assert.deepEqual(a.hosts(), [], 'everyone is away');
  // A second connection with A's token replaces the first, keeping the id and the host role.
  const again = await f.dial(`v=live&r=${a.welcome.resume}`);
  assert.equal(again.id, a.id);
  assert.equal(again.welcome.hostId, a.id);
  b.send(away(false));
  await settle(b, again);
  assert.deepEqual(again.hosts(), [], 'the resumed host started as not away, so it stays');
  // A non-host who resumes while the host is away is looking again, and takes over at once.
  again.send(away(true));
  b.send(away(true));
  await settle(again, b);
  assert.deepEqual(again.hosts(), [b.id]);
  const resumed = await f.dial(`v=live&r=${again.welcome.resume}`);
  assert.equal((await resumed.next('host')).hostId, resumed.id);
});

test('malformed, early and watcher messages are ignored', { timeout: 15_000 }, async (t) => {
  const f = await fixture(t);
  const early = await f.dial('v=live', false);
  early.send(away(true));
  early.send({ t: 'hello', name: 'early' });
  early.id = (await early.next('welcome')).id;
  const b = await f.dial(), watcher = await f.dial('v=live&watch=1');
  for (const bad of [{ t: 'away' }, { t: 'away', on: 1 }, { t: 'away', on: 'true' }, { t: 'away', on: true, id: b.id }, { t: 'away', hidden: true }]) early.send(bad);
  watcher.send(away(true));
  await settle(early, b, watcher);
  assert.deepEqual([early.hosts(), b.hosts(), watcher.hosts()], [[], [], []]);
});

test('draft rooms answer a resync with the current host, and watchers of an empty room hear of the first player', { timeout: 15_000 }, async (t) => {
  const f = await fixture(t), draft = 'v=draft&k=draft-key';
  const watcher = await f.dial(`${draft}&watch=1`);
  assert.equal(watcher.welcome.hostId, '');
  const a = await f.dial(draft);
  assert.equal((await watcher.next('host')).hostId, a.id);
  const b = await f.dial(draft);
  a.send(away(true));
  await settle(a, b, watcher);
  assert.deepEqual(watcher.hosts(), [b.id]);
  a.send({ t: 'resync', nonce: 'swap' });
  let welcome = await a.next('welcome');
  assert.equal(welcome.hostId, b.id);
  b.ws.close(4003);
  a.ws.close(4003);
  await watcher.next('leave');
  await watcher.next('leave');
  await watcher.ping();
  assert.equal(watcher.hosts().at(-1), '');
});

test('closing the server leaves no timer waiting for a newcomer', { timeout: 15_000 }, async (t) => {
  const f = await fixture(t), a = await f.dial();
  a.send(away(true));
  await settle(a);
  const running = new Set<object>();
  const set = globalThis.setTimeout, clear = globalThis.clearTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms: number) => {
    const timer = set(fn, ms);
    if (ms === 3_000) running.add(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', (timer: ReturnType<typeof set>) => { running.delete(timer); clear(timer); });
  await f.dial();
  assert.equal(running.size, 1);
  f.rooms.close();
  assert.equal(running.size, 0);
  t.mock.restoreAll();
});

// ---- the pages that send it, in a real browser ----

const code = (label: string) => `
export default {
 title: 'Counting fixture',
 setup(world) { world.ground(() => 0); world.sky(0x283047, 0x93a4c0); },
 update(world) {
   if (world.isHost) world.shared.count = (world.shared.count ?? 0) + 1;
   world.hud.text('awake', '${label} count=' + (world.shared.count ?? 0) + ' host=' + world.isHost, 'top-left');
 }
};`;
const root = path.resolve(import.meta.dirname, '..');
// A second working copy shares the main folder's node_modules.
const threeDir = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('three'))), '..');

/** What the page's `document.hidden` says, with the event a phone or tab switch would fire. */
const look = (page: Page, hidden: boolean) => page.evaluate((value) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

/** A game trying to say for itself that its page is away. */
async function gameSaysAway(page: Page): Promise<void> {
  const frame = page.frames().find((x) => new URL(x.url()).pathname === '/frame')!;
  await frame.evaluate(() => parent.postMessage({ genie: 1, type: 'net', msg: { t: 'away', on: true } }, '*'));
  await page.waitForTimeout(500);
}

async function studio(t: TestContext) {
  if (!existsSync(path.join(root, 'web', 'dist', 'index.html'))) { t.skip('web app not built (npm run build)'); return null; }
  let browser: Browser;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); }
  catch { t.skip('no Chrome-compatible browser here'); return null; }
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-awake-browser-'));
  process.env.DATA_DIR = dir;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  const sockets: WebSocket[] = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    await browser.close();
    await server?.close();
    closeGameData(dir);
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', threeDir, privyAppId: '', privyKey: '', loadGenie: async () => null });
  const context = async (session?: object) => {
    const c = await browser.newContext({ viewport: { width: 900, height: 640 } });
    await c.addInitScript(NO_POINTER_LOCK);
    if (session) await c.addInitScript(({ origin, value }) => { if (location.origin === origin) localStorage.setItem('genie.session', JSON.stringify(value)); }, { origin: s.appOrigin, value: session });
    await c.route('**/*', (route) => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    return c;
  };
  return { s, context, sockets };
}

test('two pages in a room: the count keeps rising on the second when the first is hidden and frozen', { timeout: 120_000 }, async (t) => {
  const f = await studio(t);
  if (!f) return;
  const game = await createGame({ ownerId: 'owner', title: 'Counting', template: 'blank' });
  await publish(game.id, await saveVersion(game.id, code('COUNT'), 'fixture'));
  const open = async () => {
    const context = await f.context(), page = await context.newPage();
    await page.goto(`${f.s.appOrigin}/p/${game.id}`);
    return { context, page, hud: page.frameLocator('iframe[title="Game"]').getByText(/COUNT count=\d+/) };
  };
  const a = await open();
  await a.page.frameLocator('iframe[title="Game"]').getByText(/COUNT count=[1-9]\d* host=true/).waitFor({ timeout: 45_000 });
  const b = await open();
  await b.page.frameLocator('iframe[title="Game"]').getByText(/COUNT count=[1-9]\d* host=false/).waitFor({ timeout: 45_000 });
  const count = async () => Number((await b.hud.innerText()).match(/count=(\d+)/)![1]);
  await gameSaysAway(a.page);
  assert.match(await a.hud.innerText(), /host=true/, 'the game frame cannot say the page is away');

  await look(a.page, true);
  // A phone stops the page right after that event: nothing more runs on the first page.
  const cdp = await a.context.newCDPSession(a.page);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await b.page.frameLocator('iframe[title="Game"]').getByText(/host=true/).waitFor({ timeout: 10_000 });
  const before = await count();
  await b.page.waitForTimeout(1500);
  assert.ok(await count() > before + 5, 'the shared count keeps rising');

  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await look(a.page, false);
  await a.page.frameLocator('iframe[title="Game"]').getByText(/host=false/).waitFor({ timeout: 10_000 });
  await b.page.frameLocator('iframe[title="Game"]').getByText(/host=true/).waitFor();
});

test('a draft page that is hidden while its update is prepared still ends in a working draft', { timeout: 120_000 }, async (t) => {
  const f = await studio(t);
  if (!f) return;
  const api = async (route: string, method: string, body: unknown, token?: string) => {
    const response = await fetch(f.s.appOrigin + route, { method, headers: { 'content-type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const data = await response.json();
    assert.ok(response.ok, JSON.stringify(data));
    return data;
  };
  const guest = await api('/api/guest', 'POST', { name: 'Owner' });
  const game = await api('/api/games', 'POST', { title: 'Counting draft', template: 'blank' }, guest.token);
  const first = Number((await api(`/api/games/${game.id}/code`, 'PUT', { code: code('OLD'), base: game.draft }, guest.token)).version);
  const context = await f.context({ mode: 'guest', token: guest.token, user: guest.user });
  const page = await context.newPage();
  let wireUrl = '';
  page.on('websocket', (ws) => { if (new URL(ws.url()).pathname === '/ws') wireUrl = ws.url(); });
  await page.goto(`${f.s.appOrigin}/g/${game.id}`);
  const running = (revision: number) => page.frameLocator(`iframe[data-game-frame="active"][data-revision="${revision}"]`);
  await running(first).getByText(/OLD count=[1-9]\d* host=true/).waitFor({ timeout: 45_000 });
  const url = new URL(wireUrl);
  url.searchParams.delete('r');
  const friend = await connect(String(url), f.sockets, true, ['genie.room.v1'], f.s.appOrigin);
  await gameSaysAway(page);
  await friend.ping();
  assert.deepEqual(friend.hosts(), [], 'the game frame cannot say the page is away');

  // Hold the new code back so the host changes in the middle of the update.
  let arrived!: () => void, release!: () => void;
  const requested = new Promise<void>((resolve) => { arrived = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((u) => u.pathname === `/game/${game.id}/${first + 1}/game.js`, async (route: Route) => { arrived(); await held; await route.continue(); });
  await pick(page, 'Code');
  await page.getByLabel('Game code').fill(code('NEW'));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await requested;
  await look(page, true);
  assert.equal((await friend.next('host')).hostId, friend.id);
  release();
  await running(first + 1).getByText(/NEW count=\d+ host=false/).waitFor({ timeout: 30_000 });
  friend.send({ t: 'shared', s: { count: 123456 } });
  await running(first + 1).getByText(/NEW count=123456 host=false/).waitFor({ timeout: 10_000 });
  // Coming back does not take the role; when the friend leaves, the updated draft carries on counting.
  await look(page, false);
  friend.ws.close(4003);
  await running(first + 1).getByText(/NEW count=12\d{4,} host=true/).waitFor({ timeout: 10_000 });
});
