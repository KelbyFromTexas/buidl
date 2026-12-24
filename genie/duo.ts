// Two copies of a game in one page, with a few lines standing in for the room server, so the parts that
// only run with company get run: joining, shared state, events, and the player who is not the host.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { acquireTestSlot, APP, GAME, launch, serve, NO_POINTER_LOCK } from './test-game.ts';
import { isRemote, remote } from './remote.ts';
import type { Browser } from 'playwright-core';

export type DuoResult = { ok: boolean; errors: string[]; players: number; messages: Record<string, number> };

const PARENT = `<!doctype html><meta charset="utf-8"><body style="margin:0;display:flex">
<script>
const frames = [], room = { shared: {}, players: new Map() }, seen = { errors: [], messages: {}, turns: [0, 0] };
window.__duo = () => JSON.stringify({ players: room.players.size, errors: seen.errors, messages: seen.messages, turns: seen.turns });
const post = (i, m) => frames[i].contentWindow.postMessage({ genie: 1, ...m }, '*');
const net = (i, msg) => post(i, { type: 'net', msg });
const others = (i, msg) => room.players.forEach((_, j) => j !== i && net(j, msg));
addEventListener('message', (ev) => {
  const i = frames.findIndex((f) => f.contentWindow === ev.source);
  const m = ev.data;
  if (i < 0 || !m || m.genie !== 1) return;
  if (m.type === 'ready') return post(i, { type: 'init', player: { id: 'bot' + i, name: 'Bot ' + (i + 1) } });
  if (m.type === 'error') return void (seen.errors.length < 10 && seen.errors.push('Player ' + (i + 1) + ': ' + String(m.message).slice(0, 500)));
  if (m.type !== 'net' || !m.msg) return;
  const t = String(m.msg.t), me = room.players.get(i), host = () => 'p' + Math.min(...room.players.keys());
  seen.messages[t] = (seen.messages[t] || 0) + 1;
  if (t === 'hello' && !me) {
    const list = [...room.players.values()];
    room.players.set(i, { id: 'p' + i, name: 'Bot ' + (i + 1), state: null });
    net(i, { t: 'welcome', id: 'p' + i, hostId: host(), players: list, shared: room.shared });
    others(i, { t: 'join', player: room.players.get(i) });
    if (frames.length < 2) start();
  } else if (!me) return;
  else if (t === 'state') { seen.turns[i]++; me.state = m.msg.s; others(i, { t: 'state', id: me.id, s: m.msg.s }); }
  else if (t === 'shared' && me.id === host()) { room.shared = m.msg.s; others(i, { t: 'shared', s: m.msg.s }); }
  else if (t === 'event') {
    const out = { t: 'event', name: m.msg.name, data: m.msg.data, from: me.id };
    if (m.msg.to == null) others(i, out);
    else room.players.forEach((p, j) => p.id === m.msg.to && j !== i && net(j, out));
  }
});
// Player 2 starts only once player 1 has joined, so player 1 is always the host. Started together,
// either could say hello first and both would be told they are the host.
function start() {
  const f = document.createElement('iframe');
  f.sandbox = 'allow-scripts allow-pointer-lock';
  f.style.cssText = 'width:400px;height:300px;border:0';
  frames.push(f);
  document.body.append(f);
  f.src = '${GAME}/frame?g=testgame00&v=draft';
}
start();
</script>`;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function testDuo(code: string, seconds = 8, signal?: AbortSignal): Promise<DuoResult> {
  if (isRemote()) return remote<DuoResult>('duo', { code, seconds }, signal);
  const frameHtml = await readFile(path.join(import.meta.dirname, '..', 'engine', 'frame.html'), 'utf8');
  const release = await acquireTestSlot(signal);
  let browser: Browser | undefined;
  const stop = () => void browser?.close().catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  try {
    signal?.throwIfAborted();
    browser = await launch();
    signal?.throwIfAborted();
    const context = await browser.newContext({ viewport: { width: 800, height: 300 }, serviceWorkers: 'block', acceptDownloads: false });
    await context.addInitScript(NO_POINTER_LOCK);
    const errors: string[] = [];
    await context.route('**/*', (route) => {
      if (route.request().url() === `${APP}/duo`) return route.fulfill({ body: PARENT, contentType: 'text/html' });
      return serve(route, code, frameHtml, (url) => errors.push(`Blocked request: ${url}`)).catch(() => {});
    });
    await context.routeWebSocket(/.*/, (ws) => void ws.close());
    const page = await context.newPage();
    await page.goto(`${APP}/duo`, { waitUntil: 'commit' });
    const read = async () => JSON.parse(String(await page.evaluate('window.__duo ? window.__duo() : "{}"'))) as Partial<DuoResult> & { turns?: number[] };
    for (let i = 0; i < 100 && ((await read()).players ?? 0) < 2; i++) await sleep(150);
    // On a busy machine the clock runs out before the second player has really played: wait for both, up to a limit.
    // A player who stands still reports only once a second, so that is the rate to count on.
    const start = Date.now();
    const played = async () => {
      const now = await read();
      return !!now.errors?.length || (now.turns ?? []).every((n) => n >= seconds / 2);
    };
    for (let turn = 0; Date.now() - start < seconds * 1000 || (Date.now() - start < seconds * 5000 && !(await played())); turn++) {
      await page.mouse.click(200 + (turn % 2) * 400, 150);
      const key = ['KeyW', 'KeyD', 'KeyA', 'KeyS'][turn % 4]!;
      await page.keyboard.down(key);
      for (const press of ['Space', 'KeyE', 'KeyF']) await page.keyboard.press(press, { delay: 50 });
      await sleep(300);
      await page.keyboard.up(key);
    }
    const end = await read();
    errors.push(...(end.errors ?? []));
    if ((end.players ?? 0) < 2) errors.push('A second player could not join the game.');
    else if (!errors.length && !(await played())) errors.push('The two-player test was too slow to tell: try it again.');
    return { ok: !errors.length, errors: [...new Set(errors)].slice(0, 10), players: end.players ?? 0, messages: end.messages ?? {} };
  } finally {
    signal?.removeEventListener('abort', stop);
    try {
      await browser?.close().catch(() => {});
    } finally {
      release();
    }
  }
}
