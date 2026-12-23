import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import type { Browser, Page, Route } from 'playwright-core';

// Original, temporary fixture: a player, skateboard, ball and shared score.
// Movement/score changes occur on a physical key press, not a boot timer, so
// a fresh candidate cannot accidentally pass a state-preservation assertion.
const code = (label: string, fail = false) => `
import * as THREE from 'three';
let board, ball, tricks=0;
export default {
 title: 'Handoff local fixture',
 handoffClock: true,
 async setup(world) {
  ${fail ? 'throw new Error("Intentional candidate failure");' : ''}
  world.ground(() => 0);
  world.sky(0x121b2a, 0x8498ac);
  world.scene.add(new THREE.HemisphereLight(0xffffff, 0x303030, 2));
  const floor=new THREE.Mesh(new THREE.BoxGeometry(25,0.25,25),new THREE.MeshStandardMaterial({color:0x53647b}));floor.position.y=-0.125;world.add(floor);
  world.controller.mode='top';world.controller.speed=0;
  world.me.pos.set(0,0,0);world.me.data.score=0;
  board=world.thing('board',{make:()=>new THREE.Mesh(new THREE.BoxGeometry(1,0.2,2),new THREE.MeshStandardMaterial({color:0xffb000})),state:{x:2,y:0.2,z:0}});
  ball=world.thing('ball',{make:()=>new THREE.Mesh(new THREE.SphereGeometry(0.4,12,8),new THREE.MeshStandardMaterial({color:0xeeeeee})),state:{x:-2,y:0.4,z:0}});
  ${label === 'NEW' ? `world.save.set({handoffStageProbe:true}); world.award('handoff-stage-probe','Must not award during preparation'); world.send('handoff-stage-probe',{probe:true}); const wallet=await world.wallet.connect(); world.me.data.walletBlocked=wallet.ok===false && wallet.error==='Wallet unavailable during hot update';` : ''}
 },
 update(world) {
  if(world.isHost) world.shared.score ??= 0;
  if(world.input.pressed('KeyF') && world.isHost) { world.me.data.score=17;world.shared.score=29;world.me.pos.set(4,0,3);board.state.x=7;ball.state.z=-6;tricks=5; }
  const p=world.me.pos;
  world.hud.text('handoff-audit', ${JSON.stringify(label)}+' score='+world.me.data.score+' shared='+(world.shared.score??0)+' board='+board.state.x+' ball='+ball.state.z+' pos='+Math.round(p.x)+','+Math.round(p.z)+' tick='+world.frame+' player='+world.me.id+' wallet='+String(world.me.data.walletBlocked)+' tricks='+tricks+' gravity='+world.controller.gravity,'top-left');
 },
 captureHandoff(){return {version:1,tricks};},
 restoreHandoff(_world,state){if(state?.version===1&&Number.isSafeInteger(state.tricks)&&state.tricks>=0)tricks=state.tricks;}
};`;

const active = (version: number) => `iframe[data-game-frame="active"][data-revision="${version}"]`;
const candidate = (version: number) => `iframe[data-game-frame="candidate"][data-revision="${version}"]`;
const root = path.resolve(import.meta.dirname, '..');

async function holdCandidate(page: Page, id: string, version: number) {
  let arrived!: () => void, unblock!: () => void;
  const request = new Promise<void>(resolve => { arrived = resolve; });
  const canContinue = new Promise<void>(resolve => { unblock = resolve; });
  const matches = (url: URL) => url.pathname === `/game/${id}/${version}/game.js`;
  const handler = async (route: Route) => { arrived(); await canContinue; await route.continue().catch(() => {}); };
  await page.route(matches, handler);
  return { async wait() { let timer: ReturnType<typeof setTimeout> | undefined; try { await Promise.race([request, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Candidate did not request its pinned game module')), 20_000); })]); } finally { clearTimeout(timer); } }, async release() { unblock(); await page.unroute(matches, handler); } };
}

test('actual studio browser preserves a player, skateboard, ball, time and socket across a hot draft revision, retaining old game on failed candidate', { timeout: 120_000 }, async t => {
  if (!existsSync(path.join(root, 'web', 'dist', 'index.html'))) { t.skip('web app not built (npm run build)'); return; }
  let browser: Browser;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); }
  catch { t.skip('Chrome-compatible browser could not launch in this environment'); return; }
  let dir: string | undefined;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  const oldDataDir = process.env.DATA_DIR, oldTemplates = process.env.TEMPLATES_DIR;
  t.after(async () => {
    try { await browser.close(); }
    finally {
      try { await server?.close(); }
      finally {
        if (oldDataDir === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = oldDataDir;
        if (oldTemplates === undefined) delete process.env.TEMPLATES_DIR; else process.env.TEMPLATES_DIR = oldTemplates;
        if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      }
    }
  });
  dir = await mkdtemp(path.join(tmpdir(), 'genie-handoff-browser-'));
  process.env.DATA_DIR = dir; delete process.env.TEMPLATES_DIR;
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', loadGenie: async () => ({ genieMode: () => 'off', async grantWish() { throw new Error('No live model allowed'); } }) });
  async function api(route: string, method = 'GET', body?: unknown, token?: string) {
    const response = await fetch(s.appOrigin + route, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json(); assert.ok(response.ok, JSON.stringify(data)); return data;
  }
  const guest = await api('/api/guest', 'POST', { name: 'Handoff tester' });
  const game = await api('/api/games', 'POST', { title: 'Handoff fixture', template: 'blank' }, guest.token);
  const seed = await api(`/api/games/${game.id}/code`, 'PUT', { code: code('OLD'), base: game.draft }, guest.token);
  const revision = Number(seed.version);
  const context = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({ origin, session }) => { if (location.origin === origin) localStorage.setItem('genie.session', JSON.stringify(session)); }, { origin: s.appOrigin, session: { mode: 'guest', token: guest.token, user: guest.user } });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  const sends: string[] = [], events: string[] = [], gameSockets: string[] = [];
  page.on('websocket', ws => {
    const url = new URL(ws.url());
    if (url.pathname !== '/ws' || url.searchParams.get('g') !== game.id) return;
    gameSockets.push(url.pathname);
    ws.on('framesent', ({ payload }) => { try { const m = JSON.parse(typeof payload === 'string' ? payload : payload.toString()); if (typeof m.t === 'string') sends.push(m.t); if (m.t === 'event' && typeof m.name === 'string') events.push(m.name); } catch { /* malformed transport is not a hello or resync */ } });
  });
  await page.goto(s.appOrigin + '/g/' + game.id);
  const first = page.locator(active(revision));
  await first.waitFor({ state: 'visible', timeout: 30_000 });
  const firstHandle = await first.elementHandle(); assert.ok(firstHandle);
  const firstFrame = await firstHandle.contentFrame(); assert.ok(firstFrame);
  const oldHud = firstFrame.getByText(/OLD score=0 shared=0 board=2 ball=0 pos=0,0 tick=/);
  await oldHud.waitFor({ timeout: 30_000 });
  await page.getByText('1 here').waitFor({ timeout: 30_000 });
  await firstFrame.locator('#view').click();
  await page.keyboard.press('KeyF');
  const progressed = firstFrame.getByText(/OLD score=17 shared=29 board=7 ball=-6 pos=4,3 tick=/);
  await progressed.waitFor({ timeout: 10_000 });
  const before = (await progressed.innerText()).match(/tick=(\d+) player=(\S+)/); assert.ok(before);
  assert.match(await progressed.innerText(), /tricks=5/);
  // Let the host send its state before the trusted parent requests resync.
  await page.waitForTimeout(350);
  await page.getByRole('button', { name: 'Code', exact: true }).click();
  const edit = page.getByLabel('Game code'); await edit.waitFor();
  await edit.fill(code('NEW'));
  const hold = await holdCandidate(page, game.id, revision + 1);
  try {
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await hold.wait();
    await page.locator(candidate(revision + 1)).waitFor({ state: 'attached' });
    assert.equal(await firstHandle.evaluate(el => el.isConnected && el.getAttribute('data-game-frame') === 'active'), true);
    await page.waitForTimeout(300);
    assert.ok(Number((await progressed.innerText()).match(/tick=(\d+)/)?.[1]) > Number(before[1]), 'old iframe must keep ticking while candidate module is delayed');
  } finally { await hold.release(); }
  const next = page.locator(active(revision + 1)); await next.waitFor({ state: 'visible', timeout: 30_000 });
  const nextHandle = await next.elementHandle(); assert.ok(nextHandle);
  assert.equal(await firstHandle.evaluate(el => el.isConnected), false);
  const nextFrame = await nextHandle.contentFrame(); assert.ok(nextFrame);
  const preserved = nextFrame.getByText(/NEW score=17 shared=29 board=7 ball=-6 pos=4,3 tick=/);
  await preserved.waitFor({ timeout: 15_000 });
  const after = (await preserved.innerText()).match(/tick=(\d+) player=(\S+)/); assert.ok(after);
  assert.ok(Number(after[1]) >= Number(before[1])); assert.equal(after[2], before[2]);
  assert.match(await preserved.innerText(), /wallet=true/);
  assert.match(await preserved.innerText(), /tricks=5/);
  assert.equal(gameSockets.length, 1); assert.equal(sends.filter(x => x === 'hello').length, 1);
  assert.equal(sends.filter(x => x === 'resync').length, 1);
  assert.equal(events.includes('handoff-stage-probe'), false);
  assert.equal((await api(`/api/games/${game.id}/save`, 'GET', undefined, guest.token)).data?.handoffStageProbe, undefined);
  assert.equal((await api('/api/me', 'GET', undefined, guest.token)).achievements?.[game.id]?.['handoff-stage-probe'], undefined);

  // The inspector's settings-only path uses a real saved revision and a
  // correlated tweak ACK, but must not replace the code iframe or room socket.
  await page.getByRole('button', { name: 'Inspect', exact: true }).click();
  const gravity = page.getByLabel(/^Gravity/); await gravity.waitFor();
  await gravity.focus(); await gravity.press('ArrowRight');
  await page.getByText(new RegExp(`^Playing v${revision + 2} \\(live edits on code v${revision + 1}\\)\\.$`)).waitFor({ timeout: 20_000 });
  assert.equal(await nextHandle.evaluate(el => el.isConnected && el.getAttribute('data-game-frame') === 'active'), true);
  await nextFrame.getByText(/NEW score=17 shared=29 board=7 ball=-6 pos=4,3 tick=.*gravity=22\.5/).waitFor({ timeout: 10_000 });
  assert.equal(gameSockets.length, 1);
  await page.getByRole('button', { name: 'Code', exact: true }).click(); await edit.waitFor();

  await edit.fill(code('BROKEN', true));
  const failing = await holdCandidate(page, game.id, revision + 3);
  try {
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await failing.wait();
    await page.locator(candidate(revision + 3)).waitFor({ state: 'attached' });
    assert.equal(await nextHandle.evaluate(el => el.isConnected), true);
  } finally { await failing.release(); }
  await page.locator(candidate(revision + 3)).waitFor({ state: 'detached', timeout: 30_000 });
  assert.equal(await nextHandle.evaluate(el => el.isConnected && el.getAttribute('data-game-frame') === 'active'), true);
  await preserved.waitFor({ timeout: 10_000 });
  assert.equal(await page.getByRole('button', { name: 'Publish', exact: true }).isEnabled(), false);
  assert.equal(gameSockets.length, 1); assert.equal(sends.filter(x => x === 'hello').length, 1);
  await context.close();
});
