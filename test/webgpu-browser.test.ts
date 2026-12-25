// The engine on Three's WebGPU renderer. On a machine with no usable adapter Three falls back to its own WebGL 2
// backend; the materials are the same either way, so both are worth running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GAME, serve, launch } from '../genie/test-game.ts';
import { webgpuPage } from '../server/webgpu.ts';

const GAME_CODE = `import * as THREE from 'three'; import { createForming } from '/engine/forming.js';
export default { setup(w) {
  w.graphics.configure({ quality: 'high' }); w.controller.genie = false;
  w.sky(0x203060, 0xe0a080); w.scene.fog = new THREE.Fog(0xe0a080, 20, 90);
  w.camera.far = 180; w.camera.updateProjectionMatrix(); // nearer than the sky dome
  w.kit.terrain({ size: 60 }); w.kit.grass({ count: 40 }); w.kit.flowers({ count: 20 });
  const cow = w.kit.animal('cow'); cow.position.set(-2, 0, -2); w.scene.add(cow);
  globalThis.fire = w.fx.emitter('fire', { at: [2, 1, -3] });
  const tower = new THREE.Mesh(new THREE.BoxGeometry(2, 6, 2), new THREE.MeshStandardMaterial({ color: 0x3366ff })); tower.position.set(5, 3, -5); tower.castShadow = true;
  w.scene.add(tower);
  globalThis.build = () => { const f = createForming({ THREE, world: w, renderer: w.renderer }); f.begin([tower]); f.update(0.4); return f; };
} };`;

test('the WebGPU renderer draws the kit, the sky, particles, glow and quality changes without an error', { timeout: 120_000 }, async (t) => {
  let browser;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || /Optional glow|not prepared|forming/.test(m.text())) errors.push(m.text()); });
  const html = webgpuPage(await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8'));
  await page.route('**/*', (r) => serve(r, GAME_CODE, html, (u) => errors.push(u)));
  await page.goto(GAME + '/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(() => (window as any).__genie?.ready, undefined, { timeout: 60_000 });
  const more = (n = 3) => page.evaluate((k) => new Promise<void>((done) => { const g = (window as any).__genie, at = g.frames + k; const look = () => (g.frames >= at ? done() : setTimeout(look, 20)); look(); }), n);
  await more();
  const first = await page.evaluate(() => { const g = (window as any).__genie, w = g.world; return { renderer: g.renderer, gpu: w.renderer.isWebGPURenderer, calls: g.calls, tier: g.graphics.tier, particles: (globalThis as any).fire.object.isMesh }; });
  t.diagnostic(JSON.stringify(first));
  assert.match(first.renderer, /^webgpu/); assert.equal(first.gpu, true); assert.equal(first.particles, true);
  assert.equal(first.tier, 'high'); assert.ok(first.calls > 5);

  // The sky is a gradient: its colour high up differs from the horizon, though the dome is beyond camera.far.
  const shot = (await page.screenshot({ clip: { x: 0, y: 0, width: 480, height: 270 } })).toString('base64');
  const sky = await (async () => {
    const other = await browser.newPage();
    const out = await other.evaluate(async (b64) => {
      const image = new Image(); image.src = 'data:image/png;base64,' + b64; await image.decode();
      const c = document.createElement('canvas'); c.width = image.width; c.height = image.height; const x = c.getContext('2d')!; x.drawImage(image, 0, 0);
      const rows = []; for (let y = 0; y < 270; y += 5) rows.push([...x.getImageData(3, y, 1, 1).data.slice(0, 3)]); return rows;
    }, shot);
    await other.close(); return out;
  })();
  assert.ok(Math.abs(sky[0]![0]! - 0xe0) > 8, `the top of the sky is not the flat horizon colour: ${sky[0]}`);

  for (const step of ['low', 'high']) { // releases the shadows, then builds them again
    await page.evaluate((q) => (window as any).__genie.world.graphics.configure({ quality: q }), step);
    await more();
    assert.equal(await page.evaluate(() => (window as any).__genie.graphics.tier), step);
  }
  const before = await page.evaluate(() => (window as any).__genie.calls);
  await page.evaluate(() => (window as any).__genie.world.fx.post({ bloom: 0.6, threshold: 0.7 }));
  await page.waitForFunction((n) => (window as any).__genie.calls > n + 5, before, { timeout: 30_000 }); // the glow's own passes
  await page.evaluate(() => (window as any).__genie.world.fx.post({ bloom: 0 }));
  await more();
  await page.evaluate(() => { (globalThis as any).f = (globalThis as any).build(); });
  await more();
  await page.evaluate(() => (globalThis as any).f.finish());
  await more();
  assert.deepEqual([...errors, ...await page.evaluate(() => (window as any).__genie.errors)], []);
});

test('on the site a normal game gets WebGPU, one with its own WebGL shader keeps WebGL, and no graphics card still plays', { timeout: 150_000 }, async (t) => {
  const { existsSync } = await import('node:fs');
  if (!existsSync(new URL('../web/dist/index.html', import.meta.url))) return t.skip('needs the built site');
  const { mkdtemp, rm } = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path');
  const { launchChrome } = await import('../genie/browser.ts');
  const { NO_POINTER_LOCK } = await import('./no-pointer-lock.ts');
  const tmp = process.env.DATA_DIR = await mkdtemp(path.join(os.tmpdir(), 'webgpu-site-'));
  const { startServers } = await import('../server/app.ts');
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1' });
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
  t.after(async () => { await browser.close(); await s.close(); await rm(tmp, { recursive: true, force: true }); });

  const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
  await context.addInitScript(NO_POINTER_LOCK);
  const { token, user } = await (await fetch(`${s.appOrigin}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"Renderer"}' })).json() as any;
  await context.addInitScript(({ origin, session }) => { if (location.origin === origin) localStorage.setItem('genie.session', JSON.stringify(session)); }, { origin: s.appOrigin, session: { mode: 'guest', token, user } });
  const page = await context.newPage();
  await page.goto(s.appOrigin);
  // These fixture releases exercise renderer routing, not the independent
  // publish-quality gate (which now runs two additional real browser sessions).
  const { createGame, saveVersion, publish: publishVersion } = await import('../server/store.ts');
  const publish = async (extra: string) => {
    const g = await createGame({ ownerId: user.id, title: 'Renderer', template: 'blank' });
    const version = await saveVersion(g.id, `import * as THREE from 'three';\nexport default { title: 'Renderer', setup(world) { world.sky(); world.add(new THREE.Mesh(new THREE.BoxGeometry(), ${extra})); } };\n`, 'renderer fixture');
    await publishVersion(g.id, version);
    return g.id;
  };
  const [plain, shader] = [await publish('new THREE.MeshStandardMaterial()'), await publish('new THREE.ShaderMaterial()')];
  const open = async (id: string, query = '') => {
    const tab = await context.newPage();
    if (query === 'no-card' || query === 'slow-card') await tab.addInitScript((slow) => {
      const g = (navigator as any).gpu;
      if (g) Object.getPrototypeOf(g).requestAdapter = async () => {
        // A pending query must not be interpreted as a native adapter. When the
        // deadline expires the game must start in WebGL and remain there.
        if (slow) {
          await new Promise((r) => setTimeout(r, 1800));
          return { info: { isFallbackAdapter: false } };
        }
        return null;
      };
    }, query === 'slow-card');
    await tab.goto(`${s.appOrigin}/g/${id}${query && !['no-card', 'slow-card'].includes(query) ? '?renderer=' + query : ''}`);
    for (let i = 0; i < 300; i++) {
      const frame = tab.frames().find((f) => f.url().includes('/frame?'));
      const state = await frame?.evaluate(() => { const g = (window as any).__genie; return g?.ready || g?.errors.length ? { renderer: g.renderer, errors: g.errors } : null; }).catch(() => null);
      if (state) {
        if (query === 'slow-card') {
          await tab.waitForTimeout(2000); // after the late, apparently native adapter
          assert.equal(tab.frames().find((f) => f.url().includes('/frame?')), frame, 'late adapter must not replace the running frame');
          assert.equal(await frame!.evaluate(() => (window as any).__genie.renderer), 'webgl');
        }
        await tab.close(); return state;
      }
      await tab.waitForTimeout(100);
    }
    throw new Error('the game never started');
  };
  const card = await page.evaluate(async () => {
    const adapter: any = await Promise.race([
      Promise.resolve().then(() => (navigator as any).gpu?.requestAdapter()).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 1000)),
    ]);
    return !!adapter && !(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter);
  });
  t.diagnostic(`graphics adapter: ${card}`);
  assert.deepEqual(await open(plain), { renderer: card ? 'webgpu' : 'webgl', errors: [] });
  assert.deepEqual(await open(shader, 'webgpu'), { renderer: 'webgl', errors: [] });
  assert.deepEqual(await open(plain, 'webgl'), { renderer: 'webgl', errors: [] });
  const none = await open(plain, 'no-card');
  assert.deepEqual(none, { renderer: 'webgl', errors: [] });
  assert.deepEqual(await open(plain, 'slow-card'), { renderer: 'webgl', errors: [] });
});

test('new things and glow join a running WebGPU game without the game waiting for a shader', { timeout: 90_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launch>>;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const { openGame, frames } = await import('./render-both.ts');
  const { page, errors } = await openGame(browser, `import * as THREE from 'three'; export default { setup(w) {
    w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); w.sky(); w.kit.terrain({ size: 40 });
    globalThis.put = (material, x) => { const o = new THREE.Mesh(new THREE.SphereGeometry(.6), material); o.castShadow = true; o.position.set(x, 2, -3); w.scene.add(o); return o; };
    globalThis.more = () => { const t = new THREE.DataTexture(new Uint8Array(256).fill(180), 8, 8); t.needsUpdate = true;
      put(new THREE.MeshPhysicalMaterial({ clearcoat: 1, iridescence: .5 }), -2); put(new THREE.MeshStandardMaterial({ map: t, normalMap: t }), 0);
      put(w.materials.effect(new THREE.MeshStandardMaterial(), 'rim').material, 2); const cow = w.kit.animal('cow'); cow.position.set(0, 0, -5); w.scene.add(cow); };
  } };`, 'webgpu');
  await frames(page, 5);
  const shaders = () => page.evaluate(() => ({ ...(window as any).__genie.shaders, calls: (window as any).__genie.calls }));
  const before = await shaders();
  assert.equal(before.late, 0, 'the first picture was complete');
  await page.evaluate(() => (globalThis as any).more());
  await page.waitForFunction((n) => { const g = (window as any).__genie; return g.calls >= n + 5 && g.shaders.waiting === 0; }, before.calls); // they do appear
  const after = await shaders();
  assert.ok(after.background >= 4, JSON.stringify(after)); assert.equal(after.late, 0);
  await page.evaluate(() => (window as any).__genie.world.fx.post({ bloom: 0.5, threshold: 0.7 }));
  await page.waitForFunction(() => (window as any).__genie.graph?.passes.length > 5);
  await frames(page, 5);
  const glowing = await shaders();
  t.diagnostic(JSON.stringify(glowing));
  // software WebGL 2 has no such list of targets to prepare for, so only real WebGPU promises this
  if (await page.evaluate(() => (window as any).__genie.renderer === 'webgpu')) assert.equal(glowing.late, 0);
  assert.deepEqual([...errors, ...await page.evaluate(() => (window as any).__genie.errors)], []);
});
