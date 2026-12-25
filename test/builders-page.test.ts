// Two people in two browsers build one game. Multiplayer Agent is a stand-in here: a small script with the same calls
// and a room server of our own, so this runs without the internet.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { WebSocketServer, type WebSocket } from 'ws';
import { openMenu, pick } from './studio-menu.ts';
import { startServers } from '../server/app.ts';

// a real lock in an automated browser would hold the mouse of whoever sits at this machine
const NO_LOCK = 'Element.prototype.requestPointerLock = () => Promise.resolve(); Document.prototype.exitPointerLock = () => {};';
const SDK = `var MP = { join({ room, endpoint }) { return new Promise((ok, no) => {
  const ws = new WebSocket(endpoint + '/?room=' + encodeURIComponent(room)), on = {}, r = {
    sessionId: '', me: { set: (k, v) => ws.send(JSON.stringify({ set: [k, v] })) }, send: (t, d) => ws.send(JSON.stringify({ t, d })),
    on: (t, f) => { on[t] = f; }, onState: (f) => { on.state = f; }, onDisconnect: (f) => { on.gone = f; }, onReconnect() {}, leave: () => ws.close() };
  ws.onerror = no; ws.onclose = () => on.gone?.();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { r.sessionId = m.id; ok(r); } else if (m.players) on.state?.({ entities: { players: m.players } }); else on[m.t]?.(m.d); };
}); } };`;

async function standIn() {
  const heard: string[] = [];
  const rooms = new Map<string, Map<WebSocket, { id: string; f: Record<string, string> }>>();
  const http = createServer((_, res) => { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(SDK); });
  const wss = new WebSocketServer({ server: http });
  let n = 0;
  wss.on('connection', (ws, req) => {
    const name = new URL(req.url!, 'http://x').searchParams.get('room')!;
    const room = rooms.get(name) ?? new Map();
    rooms.set(name, room);
    const state = () => { for (const o of room.keys()) o.send(JSON.stringify({ players: Object.fromEntries([...room.values()].map((p) => [p.id, p.f])) })); };
    room.set(ws, { id: `s${++n}`, f: {} });
    ws.send(JSON.stringify({ id: `s${n}` }));
    ws.on('message', (raw) => {
      heard.push(String(raw));
      const m = JSON.parse(String(raw));
      if (m.set) { room.get(ws)!.f[m.set[0]] = m.set[1]; state(); } else for (const o of room.keys()) if (o !== ws) o.send(JSON.stringify(m));
    });
    ws.on('close', () => { room.delete(ws); state(); });
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  const at = `127.0.0.1:${(http.address() as AddressInfo).port}`;
  return { heard, live: { key: 'pk_test_12345678', sdk: `http://${at}/mp.js`, endpoint: `ws://${at}` }, stop() { for (const c of wss.clients) c.terminate(); wss.close(); http.closeAllConnections(); http.close(); } };
}

const root = path.resolve(import.meta.dirname, '..');
const ready = existsSync(path.join(root, 'web', 'dist', 'index.html'));
for (const withLive of [true, false]) test(`two people build one game${withLive ? '' : ', with the live service missing'}`, { skip: ready ? false : 'needs the built site', timeout: 120_000 }, async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  const tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'builders-page-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
  const mpa = await standIn();
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => ({ genieMode: () => 'api', grantWish: async ({ code, wish, purse }) => { purse?.spend(0.25); return { code: `${code}\n// ${wish}`, summary: 'A boss is here' }; } }), live: withLive ? mpa.live : null });
  const errors: string[] = [];
  const roomSockets=new Map<Page,number>();
  const shot = (page: Page, n: string) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) }) : null);
  const person = async (name: string) => {
    const page = await (await browser.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
    page.setDefaultTimeout(25_000);
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    roomSockets.set(page,0);page.on('websocket',ws=>{if(new URL(ws.url()).pathname==='/ws')roomSockets.set(page,(roomSockets.get(page)??0)+1);});
    page.on('dialog', (d) => void d.accept());
    await page.addInitScript(NO_LOCK);
    return page;
  };
  const signIn = async (page: Page, name: string) => {
    await page.getByLabel('Your name').fill(name);
    await page.getByRole('button', { name: 'Play as guest' }).click();
  };
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const toggleBuilders=async(page:Page)=>{const open=page.locator('.creator-inspector[aria-label=Builders]');if(await open.count())await open.getByRole('button',{name:'Close',exact:true}).click();else await pick(page,'Builders');};
  const trees = (page: Page, n: number) => page.waitForFunction((want) => [...document.querySelectorAll('.tree details')].filter(d=>d.querySelector('summary')?.textContent?.startsWith('Added')).reduce((total,d)=>total+d.querySelectorAll('li').length,0)===want, n);
  try {
    const [olive, sam] = await Promise.all([person('Olive'), person('Sam')]);
    await olive.goto(s.appOrigin);
    await button(olive, 'Sign in').click();
    await signIn(olive, 'Olive');
    const token = await olive.waitForFunction(() => JSON.parse(localStorage.getItem('genie.session') ?? '{}').token).then((h) => h.jsonValue() as Promise<string>);
    const g = await (await fetch(`${s.appOrigin}/api/games`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ title: 'Lamp town' }) })).json() as any;
    await olive.goto(`${s.appOrigin}/g/${g.id}`);
    await toggleBuilders(olive);
    await button(olive, 'Make an invite link').click();
    const link = await olive.getByLabel('Link for friends').inputValue();
    assert.match(link, new RegExp(`/join/${g.id}#[\\w-]{32}$`));

    await sam.goto(link);
    await button(sam, 'Sign in and join').click();
    await signIn(sam, 'Sam');
    const tools = await openMenu(sam);
    await tools.getByRole('button', { name: 'Edit world', exact: true }).waitFor();
    for (const hidden of ['Token', 'Budget', 'Details']) assert.equal(await button(sam,hidden).count(),0,hidden);
    assert.equal(await button(sam,'Publish').count(),0,'Publish');
    await sam.keyboard.press('Escape');
    await olive.locator('.team-panel li', { hasText: 'Sam' }).waitFor();
    if (withLive) {
      await (await openMenu(olive)).getByLabel('Building with you: Sam').waitFor();
      await olive.keyboard.press('Escape');
      await toggleBuilders(sam);
      await sam.getByLabel('Chat message').fill('hello <b>lamp</b>');
      await button(sam, 'Send').click();
      await olive.locator('.team-chat li', { hasText: 'Sam hello <b>lamp</b>' }).waitFor();
    } else assert.equal(await olive.getByLabel('Chat message').count(), 0);
    await shot(olive, `b1-${withLive}`);

    // both arrange at the same moment, and both end up with both trees, without a restart
    await Promise.all([olive, sam].map((p) => pick(p, 'Edit world')));
    await Promise.all([olive, sam].map((p) => button(p, 'tree').waitFor()));
    const socketsAtEdit = [roomSockets.get(olive),roomSockets.get(sam)];
    await Promise.all([button(olive, 'tree').click(), button(sam, 'rock').click()]);
    await Promise.all([trees(olive, 2), trees(sam, 2)]);
    await Promise.all([olive, sam].map((p) => p.getByText('All changes saved').waitFor()));
    for(const p of [olive,sam]) await p.locator('iframe[data-game-frame="active"]').waitFor();
    assert.deepEqual([roomSockets.get(olive),roomSockets.get(sam)],socketsAtEdit,'the game kept its room socket while the isolated editor and hot handoff switched renderers');
    // undo takes back only one's own
    await button(olive, 'Undo').click();
    await Promise.all([trees(olive, 1), trees(sam, 1)]);
    assert.equal(await sam.locator('.tree details', { hasText: 'Added' }).getByRole('button', { name: 'rock',exact:true }).count(), 1);
    await shot(sam, `b2-${withLive}`);

    // new code is offered, not forced
    await pick(sam, 'Play');
    const head = { Authorization: `Bearer ${token}` };
    const now = await (await fetch(`${s.appOrigin}/api/games/${g.id}/code`, { headers: head })).json() as any;
    await fetch(`${s.appOrigin}/api/games/${g.id}/code`, { method: 'PUT', headers: head, body: JSON.stringify({ code: `${now.code}\n// new`, base: now.version }) });
    await sam.getByText('Olive saved a newer version').waitFor();
    await shot(sam, `b3-${withLive}`);
    await button(sam, 'Show it').click();
    await sam.getByText('Olive saved a newer version').waitFor({ state: 'detached' });

    await sam.getByLabel('Your wish').fill('a boss');
    await button(sam, 'Suggest').click();
    await sam.getByText('Added to the wish board').waitFor();

    // the owner lets builders wish; Sam's own studio notices, and the owner sees what it cost
    const say = (p: string, method: string, body: unknown) => fetch(`${s.appOrigin}/api/games/${g.id}/${p}`, { method, headers: head, body: JSON.stringify(body) });
    await say('budget/credits', 'POST', { amount: '5', ref: 'credits-1' });
    await toggleBuilders(olive);
    await olive.getByLabel('Builders can make wishes, paid by this game').check();
    await olive.locator('.team-panel').getByRole('button', { name: 'Save' }).click();
    await olive.getByText('Builders cannot wish yet').waitFor();
    // Olive's studio hears of the new budget and of Sam's version in one answer: she must still be asked before her game changes
    let tellOlive = () => {};
    const later = new Promise<void>((done) => { tellOlive = done; });
    await olive.route('**/builders/news*', async (route) => { await later; await route.continue(); });
    await say('budget', 'PUT', { on: true, dayLimit: '5', jobLimit: '1' });
    await sam.getByPlaceholder('Tell Genie what to build…').waitFor();
    await sam.getByLabel('Your wish').fill('a boss');
    await button(sam, 'Wish').click();
    await sam.getByText('A boss is here').first().waitFor();
    tellOlive();
    await olive.getByText('Sam saved a newer version').waitFor();
    await olive.unroute('**/builders/news*');
    await toggleBuilders(olive);
    await toggleBuilders(olive);
    await olive.getByText('$0.5 of $1 used today').waitFor();
    assert.equal(await olive.getByText('Sam saved a newer version').isVisible(), true, 'the offer stays until she takes it');
    await shot(olive, `b4-${withLive}`);
    await toggleBuilders(sam);
    await sam.getByText('Used today: $0.5 of $1').waitFor();
    await shot(sam, `b5-${withLive}`);
    await toggleBuilders(olive);

    await toggleBuilders(olive);
    await olive.locator('.team-panel li', { hasText: 'Sam' }).getByRole('button', { name: 'Remove' }).click();
    await sam.getByText('No such game').waitFor();
    assert.deepEqual(errors, []);
    assert.equal(mpa.heard.length > 0, withLive);
    assert.ok(!/Olive|Sam|g_/.test(mpa.heard.join()), 'no names or account ids leave');
  } catch (e) {
    for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await shot(p, `fail-${withLive}-${i}`);
    throw e;
  } finally {
    await browser.close();
    await s.close();
    mpa.stop();
    await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});
