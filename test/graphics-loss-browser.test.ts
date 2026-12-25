// The graphics card goes away under a running game. Browser.crashGpuProcess really ends Chrome's graphics process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Browser } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const args = ['--enable-unsafe-swiftshader', '--mute-audio', '--disable-domain-blocking-for-3d-apis', '--disable-gpu-process-crash-limit'];
const crash = async (browser: Browser) => { const cdp = await browser.newBrowserCDPSession(); await cdp.send('Browser.crashGpuProcess').catch(() => {}); };
const GAME_CODE = `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); w.sky(); w.kit.terrain({ size: 50, hills: 0 }); w.kit.grass({ count: 60, area: 8 });
  const t = new THREE.DataTexture(new Uint8Array([200,60,60,255, 60,60,200,255, 60,200,60,255, 240,240,60,255]), 2, 2); t.needsUpdate = true;
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ map: t })); box.castShadow = true; box.position.set(0, 1.5, -2); w.scene.add(box);
  w.materials.effect(box.material, 'rim', { strength: .5 }); if (globalThis.GLOW) w.fx.post({ bloom: .4, threshold: .8 });
  w.camera.position.set(0, 3, 6); w.camera.lookAt(0, 1, 0); globalThis.score = 0; w.every(.1, () => { globalThis.score++; });
  globalThis.still = () => Object.defineProperty(w, 'time', { get: () => 2, set() {} });
} };`;

for (const [renderer, glow] of [['webgpu', false], ['webgpu', true], ['webgl', false]] as const) {
  test(`${renderer}${glow ? ' with glow' : ''}: the same running game is drawn again after the graphics process dies`, { timeout: 90_000 }, async (t) => {
    let browser: Browser;
    try { browser = await launchChrome({ args }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
    t.after(() => browser.close());
    const { page, errors } = await openGame(browser, GAME_CODE.replace('globalThis.GLOW', String(glow)), renderer);
    const start = await page.evaluate(() => (window as any).__genie.renderer);
    if (renderer === 'webgpu' && start !== 'webgpu') return t.skip('needs a graphics card');
    await page.waitForFunction(() => (globalThis as any).score > 5);
    await page.evaluate(() => (globalThis as any).still());
    await frames(page, 5);
    const before = await pixels(browser, page), score = await page.evaluate(() => { (globalThis as any).same = (window as any).__genie.world.scene; return (globalThis as any).score; });
    const from = Date.now();
    await crash(browser);
    await page.waitForFunction(() => (window as any).__genie.lost === 1, undefined, { timeout: 20_000 });
    await page.waitForFunction(() => (window as any).__genie.regained === 1, undefined, { timeout: 20_000 });
    t.diagnostic(`drawing again ${Date.now() - from} ms after the crash was asked for`);
    if (glow) await page.waitForFunction(() => (window as any).__genie.calls > 14);
    await frames(page, 5);
    const d = difference(before, await pixels(browser, page));
    t.diagnostic(JSON.stringify(d));
    const after = await page.evaluate(() => { const g = (window as any).__genie; return { same: (globalThis as any).same === g.world.scene, status: g.status, errors: g.errors, score: (globalThis as any).score }; });
    assert.deepEqual({ ...after, score: 0 }, { same: true, status: 'running', errors: [], score: 0 });
    assert.ok(after.score >= score, 'the game kept what had happened');
    assert.deepEqual(errors.filter((e) => !/lost|CONTEXT_LOST|GPU|context/i.test(e)), []);
    assert.ok(d.mean < 1.5, `mean difference ${d.mean}`);
  });
}

for (const where of ['p', 'g'] as const) test(`${where === 'p' ? 'a published game' : 'a draft in the studio'}: a card that does not come back means the same seat and place, drawn with WebGL`, { timeout: 120_000 }, async (t) => {
  if (!existsSync(new URL('../web/dist/index.html', import.meta.url))) return t.skip('needs the built site');
  const tmp = process.env.DATA_DIR = await mkdtemp(path.join(os.tmpdir(), 'graphics-loss-'));
  const { startServers } = await import('../server/app.ts');
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1' }), browser = await launchChrome({ args });
  t.after(async () => { await browser.close(); await s.close(); await rm(tmp, { recursive: true, force: true }); });
  const { token, user } = await (await fetch(`${s.appOrigin}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"Loser"}' })).json() as any;
  const api = async (p: string, body?: object, method = body ? 'POST' : 'GET') => {
    const r = await fetch(`${s.appOrigin}/api/${p}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    assert.ok(r.ok, `${p} ${r.status}`); return r.json() as any;
  };
  const g = await api('games', { title: 'Loss' }), { version } = await api(`games/${g.id}/code`);
  await api(`games/${g.id}/code`, { base: version, code: `import * as THREE from 'three';\nexport default { title: 'Loss', setup(world) { world.sky(); world.kit.terrain({ size: 80, hills: 0 }); globalThis.W = world; } };\n` }, 'PUT');
  await api(`games/${g.id}/publish`, {});
  const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({ origin, session }) => { if (location.origin === origin) localStorage.setItem('genie.session', JSON.stringify(session)); }, { origin: s.appOrigin, session: { mode: 'guest', token, user } });
  const page = await context.newPage();
  await page.goto(s.appOrigin); await page.waitForTimeout(500);
  await page.goto(`${s.appOrigin}/${where}/${g.id}`);
  const running = async (want: string) => {
    for (let i = 0; i < 300; i++) {
      const frame = page.frames().find((f) => f.url().includes('/frame?'));
      const x = await frame?.evaluate(() => { const g = (window as any).__genie, w = (globalThis as any).W; return g?.ready && w?.hostId ? { renderer: g.renderer, id: w.me.id, x: w.me.pos.x, z: w.me.pos.z, errors: g.errors } : null; }).catch(() => null);
      if (x?.renderer.startsWith(want)) return { ...x, frame: frame! };
      await page.waitForTimeout(100);
    }
    throw new Error(`never ran with ${want}`);
  };
  const first = await running('web');
  if (first.renderer !== 'webgpu') return t.skip('needs a graphics card');
  await first.frame.evaluate(() => { (globalThis as any).W.me.pos.set(17, 0, -13); Object.getPrototypeOf((navigator as any).gpu).requestAdapter = async () => null; });
  await page.waitForTimeout(1500); // the game tells the page where you are once a second
  await crash(browser);
  const second = await running('webgl');
  t.diagnostic(JSON.stringify({ x: second.x, z: second.z, before: first.id, after: second.id }));
  assert.ok(Math.hypot(second.x - 17, second.z + 13) < 1, `at ${second.x}, ${second.z}`);
  assert.equal(await page.locator('iframe[data-game-frame]').count(), where === 'p' ? 0 : 1, 'this tested the frame it says');
  assert.equal(second.id, first.id, 'the same player');
  assert.deepEqual(second.errors, []);
  assert.equal(await page.locator('.frame-note.solid').count(), 0);
});

test('a card that keeps stopping is given up on, once, and the page is told', { timeout: 60_000 }, async (t) => {
  let browser: Browser;
  try { browser = await launchChrome({ args }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const { page } = await openGame(browser, GAME_CODE.replace('globalThis.GLOW', 'false'), 'webgpu');
  if (await page.evaluate(() => (window as any).__genie.renderer) !== 'webgpu') return t.skip('needs a graphics card');
  for (const n of [1, 2]) { await frames(page, 3); await crash(browser); await page.waitForFunction((k) => (window as any).__genie.regained === k, n, { timeout: 20_000 }); }
  await frames(page, 3); await crash(browser);
  await page.waitForFunction(() => (window as any).__genie.errors.length > 0, undefined, { timeout: 20_000 }); // no page around it here to ask for WebGL
  await page.waitForTimeout(800);
  assert.deepEqual(await page.evaluate(() => { const g = (window as any).__genie; return [g.lost, g.regained, g.errors.length]; }), [3, 2, 1]);
});
