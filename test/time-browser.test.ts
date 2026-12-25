// Frames added up for smooth edges, and small pictures enlarged with their help.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const size = { width: 960, height: 540 };
// a fence of thin posts, and a red box that can pass before it; `burn` is time that goes with the pixels, as on a slow card
const game = (quality: string, more = '') => `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: '${quality}' }); globalThis.w = w; w.scene.background = new THREE.Color(0x88aacc); w.scene.add(new THREE.HemisphereLight(0xffffff, 0x888888, 2));
  const box = (x, y, z, a, b, c, k) => { const o = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), new THREE.MeshStandardMaterial({ color: k })); o.position.set(x, y, z); w.scene.add(o); return o; };
  box(0, -.5, 0, 60, 1, 60, 0x446633); for (let i = 0; i < 40; i++) box(i * .35 - 7, 1, -4, .04, 2, .04, i % 2 ? 0xffffff : 0x222222).rotation.z = .06;
  const red = box(0, 1, 0, 1, 1, 1, 0xff0000); globalThis.go = false; globalThis.burn = 0; let t = 0;
  const bone = new THREE.Bone(), body = new THREE.SkinnedMesh(new THREE.BoxGeometry(.5, .5, .5), new THREE.MeshStandardMaterial()), n = body.geometry.attributes.position.count;
  body.geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4)); body.geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: n * 4 }, (_, i) => i % 4 ? 0 : 1), 4));
  body.add(bone); body.bind(new THREE.Skeleton([bone])); body.position.set(5, 1, 0); body.visible = false; w.scene.add(body); globalThis.body = body;
  w.onFrame((dt) => { if (go) { t += dt; red.position.x = Math.sin(t * 2) * 3; } });
  // while drawing, not in the game's own code, which auto quality would not answer with fewer pixels
  let drawn = -1; red.onBeforeRender = () => { if (drawn === w.frame) return; drawn = w.frame; const end = performance.now() + burn * (globalThis.__genie?.graphics?.resolutionScale ?? 1); while (performance.now() < end); };
  w.camera.position.set(0, 2.2, 6); w.camera.lookAt(0, 1.2, -4); ${more} } };`;

test('frames added up on WebGPU', { timeout: 150_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const twice = await browser.newContext({ viewport: size, deviceScaleFactor: 2 });
  const [plain, added, small, big] = await Promise.all([openGame(browser, game('high'), 'webgpu', size), openGame(browser, game('high', 'w.fx.post({ bloom: 0, bounce: 0.0001 });'), 'webgpu', size),
    openGame(browser, game('auto'), 'webgpu', size), openGame({ newPage: () => twice.newPage() } as any, game('high'), 'webgpu', size)]);
  if (await plain.page.evaluate(() => (window as any).__genie.renderer) !== 'webgpu') return t.skip('needs a graphics card');
  const graph = (g: typeof plain) => g.page.evaluate(() => { const s = (window as any).__genie, c = document.querySelector('canvas')!; return { ...s.graph, tier: s.graphics.tier, late: s.shaders.late, canvas: [c.width, c.height] }; });
  const shot = (await big.page.screenshot()).toString('base64'), view = await browser.newPage({ viewport: size });
  await view.setContent(`<body style="margin:0"><img style="width:${size.width}px" src="data:image/png;base64,${shot}">`); await view.waitForTimeout(300);
  const wanted = await pixels(browser, view), off = async (g: typeof plain) => difference(wanted, await pixels(browser, g.page)).mean;
  /** Columns with some red but not the box's full height. Its slanted sides give 3 to 7, a real trail 13 to 16. */
  const trail = async (g: typeof plain) => {
    const p = await pixels(browser, g.page), columns = Array.from({ length: p.width }, () => 0);
    for (let i = 0; i < p.width * p.height; i++) if (p.data[i * 3]! > p.data[i * 3 + 1]! + 40 && p.data[i * 3]! > p.data[i * 3 + 2]! + 40) columns[i % p.width]!++;
    const full = Math.max(...columns); return columns.filter((n) => n > 2 && n < full * 0.6).length;
  };

  await t.test('a still picture is as close to one of twice the size as four samples are', async () => {
    await frames(added.page, 40); const a = await off(plain), b = await off(added);
    t.diagnostic(`four samples ${a.toFixed(3)}, added up ${b.toFixed(3)}`); assert.ok(b < a * 1.25); // smoothing edges as before this: 0.32
    assert.equal((await graph(added)).scale, 1);
  });
  await t.test('a slow display gets fewer pixels before it gets a lower quality', async () => {
    await small.page.evaluate(() => { (globalThis as any).burn = 34; });
    await small.page.waitForFunction(() => (window as any).__genie.graph?.scale < 0.75, undefined, { timeout: 40_000 });
    await small.page.evaluate(() => { (globalThis as any).burn = 34; }); await frames(small.page, 40);
    const s = await graph(small), d = await off(small);
    t.diagnostic(`drawn at ${s.scale}: ${d.toFixed(3)}, late shaders ${s.late}`);
    assert.equal(s.tier, 'high'); assert.deepEqual(s.canvas, [size.width, size.height]); assert.ok(d < 2);
  });
  await t.test('what moves leaves no trail, and the camera is left as it was', async () => {
    for (const g of [added, small]) {
      assert.equal((await graph(g)).movers, 0);
      await g.page.evaluate(() => { (globalThis as any).go = true; }); await g.page.waitForTimeout(500);
      let most = 0; for (let i = 0; i < 4; i++) { await g.page.waitForTimeout(170); most = Math.max(most, await trail(g)); }
      t.diagnostic(`columns of trail: ${most}`); assert.ok(most <= 9); assert.equal((await graph(g)).movers, 1);
      assert.deepEqual(await g.page.evaluate(() => (globalThis as any).w.camera.projectionMatrix.elements.slice(8, 10).map(Math.abs)), [0, 0]);
    }
  });
  await t.test('a body that bends counts as moving where it stands', async () => {
    await added.page.evaluate(() => { const g = globalThis as any; g.go = false; g.body.visible = true; }); await frames(added.page, 6);
    assert.equal((await graph(added)).movers, 1);
  });
  await t.test('a game with glow goes over to it while it runs', async () => {
    await plain.page.evaluate(() => { const { w } = globalThis as any; w.graphics.configure({ quality: 'auto' }); w.fx.post({ bloom: 0.3 }); }); await plain.page.waitForTimeout(800);
    assert.equal((await graph(plain)).scale, 0);
    await plain.page.evaluate(() => { (globalThis as any).burn = 34; });
    await plain.page.waitForFunction(() => { const s = (window as any).__genie.graph?.scale; return s > 0 && s < 0.9; }, undefined, { timeout: 40_000 });
  });
  await t.test('the size comes back when there is time again', async () => {
    await small.page.evaluate(() => { (globalThis as any).burn = 0; (globalThis as any).go = false; });
    await small.page.waitForFunction(() => { const g = (window as any).__genie.graph; return !g || g.scale > 0.75; }, undefined, { timeout: 40_000 });
  });
  assert.deepEqual([plain, added, small, big].flatMap((g) => g.errors).filter((e) => !/powerPreference/.test(e)), []);
});
