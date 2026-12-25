// Reflections of what is on the screen, and mist that shows light.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels, type Pixels } from './render-both.ts';

const scene = (more: string) => `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); globalThis.w = w; w.scene.background = new THREE.Color(0x05070a);
  const box = (x, y, z, a, b, c, k, r = .9, m = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), new THREE.MeshStandardMaterial({ color: k, roughness: r, metalness: m })); o.position.set(x, y + b / 2, z); o.castShadow = o.receiveShadow = true; w.scene.add(o); return o; }; ${more} } };`;
// left half of the floor is polished, right half dull; a bright red wall stands behind both
const FLOOR = scene(`w.scene.add(new THREE.HemisphereLight(0xffffff, 0xffffff, 1)); box(-5, -1, 0, 10, 1, 20, 0x444444, .05); box(5, -1, 0, 10, 1, 20, 0x444444, .95);
  const wall = box(0, 0, -6, 20, 3, .5, 0xff0000); wall.material.emissive.set(0xff0000); w.camera.position.set(0, 1.2, 7); w.camera.lookAt(0, .8, -6);`);
const WATER = scene(`w.scene.add(new THREE.HemisphereLight(0xffffff, 0xffffff, 1)); w.fx.water({ size: 40, wave: 0, realistic: true, ripples: 0, color: 0x223344 });
  const wall = box(0, 0, -6, 6, 3, .5, 0xff0000); wall.material.emissive.set(0xff0000); w.camera.position.set(0, 1.2, 7); w.camera.lookAt(0, .8, -6);`);
// two equal beams from above in front of a black sky; a plate hangs in the right one
const BEAMS = scene(`for (const x of [-3, 3]) { const l = w.fx.light({ kind: 'spot', at: [x, 7, -6], target: [x, 0, -6], intensity: 400, range: 14 }); l.castShadow = true; }
  box(3, 5, -6, 3.4, .1, 3.4, 0x000000); w.camera.position.set(0, 3, 7); w.camera.lookAt(0, 3, -6);`);
// the kit's sun comes from the right; a wall there keeps it off the air in the middle, seen against a black sky
const SHADE = scene(`w.kit.sky({ clouds: false }); w.scene.traverse((o) => { if (o.isHemisphereLight) o.intensity = 0; });
  if (w.skyMesh) w.skyMesh.visible = false; box(-7, 0, -2, 1, 1, 1, 0x888888); globalThis.wall = box(5, 0, 0, 1, 20, 60, 0x000000); w.camera.position.set(0, 2, 12); w.camera.lookAt(0, 4, 0);`);

const at = (p: Pixels, x: number, y: number) => {
  const sum = [0, 0, 0], cx = Math.round(x * p.width), cy = Math.round(y * p.height);
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) for (let c = 0; c < 3; c++) sum[c]! += p.data[((cy + dy) * p.width + cx + dx) * 3 + c]! / 49;
  return sum as [number, number, number];
};

test('reflections and light in the air on WebGPU', { timeout: 120_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const games = await Promise.all([openGame(browser, FLOOR, 'webgpu'), openGame(browser, WATER, 'webgpu'), openGame(browser, BEAMS, 'webgpu'), openGame(browser, SHADE, 'webgpu'), openGame(browser, FLOOR, 'webgl')]);
  const [floor, water, beams, shade, gl] = games as [typeof games[0], typeof games[0], typeof games[0], typeof games[0], typeof games[0]];
  if (await floor.page.evaluate(() => (window as any).__genie.renderer) !== 'webgpu') return t.skip('needs a graphics card');
  const post = async (g: typeof floor, settings: object) => {
    await g.page.evaluate((s) => { (globalThis as any).w.fx.post({ bloom: 0, ...s }); }, settings);
    await g.page.waitForTimeout(700); await frames(g.page, 4); return pixels(browser, g.page);
  };

  await t.test('a polished floor shows the wall behind it, a dull one does not', async () => {
    const plain = await pixels(browser, floor.page), mirrored = await post(floor, { reflect: 1 });
    const red = (x: number) => at(mirrored, x, 0.63)[0] - at(plain, x, 0.63)[0];
    t.diagnostic(`polished +${red(0.3).toFixed(1)}, dull +${red(0.7).toFixed(1)}`);
    assert.ok(red(0.3) > 15); assert.ok(Math.abs(red(0.7)) < 1.5);
    assert.ok(Math.abs(at(mirrored, 0.5, 0.4)[0] - at(plain, 0.5, 0.4)[0]) < 1.5, 'the wall itself stays');
    assert.ok(difference(plain, await post(floor, { reflect: 0 })).mean < 0.05, 'off is off');
  });
  await t.test('water shows what stands in it', async () => {
    const plain = await post(water, {}), mirrored = await post(water, { reflect: 1 }), more = at(mirrored, 0.5, 0.68)[0] - at(plain, 0.5, 0.68)[0];
    t.diagnostic(`water +${more.toFixed(1)}`); assert.ok(more > 15);
  });
  await t.test('a lamp draws a beam, and what hangs in it cuts it off', async () => {
    const plain = await pixels(browser, beams.page), misty = await post(beams, { haze: 0.8 });
    const more = (x: number, y: number) => at(misty, x, y)[0] - at(plain, x, y)[0];
    t.diagnostic(`open beam +${more(0.405, 0.6).toFixed(1)}, below the plate +${more(0.595, 0.6).toFixed(1)}`);
    assert.ok(more(0.405, 0.6) > 12); assert.ok(more(0.595, 0.6) < more(0.405, 0.6) * 0.4);
  });
  await t.test('the sun lights the air, but not in the shade of a wall', async () => {
    const misty = await post(shade, { haze: 0.5 }), dark = at(misty, 0.5, 0.75)[0];
    await shade.page.evaluate(() => { (globalThis as any).wall.visible = false; }); await frames(shade.page, 20);
    const bright = at(await pixels(browser, shade.page), 0.5, 0.75)[0];
    t.diagnostic(`shade ${dark.toFixed(1)}, sun ${bright.toFixed(1)}`); assert.ok(bright > dark + 10);
  });
  await t.test('everything together, at each quality, and nothing of it in WebGL', async () => {
    for (const quality of ['balanced', 'low', 'high']) for (const g of [floor, beams]) {
      await g.page.evaluate((q) => { const { w } = globalThis as any; w.graphics.configure({ quality: q }); w.fx.post({ occlusion: 1, bounce: 1, reflect: 1, haze: 0.5 }); }, quality); await g.page.waitForTimeout(400);
    }
    const passes = await floor.page.evaluate(() => (window as any).__genie.graph.passes as string[]);
    for (const p of ['ambient: gather', 'mirror: look', 'air: walk', 'glow: bright']) assert.ok(passes.includes(p), p);
    const plain = await pixels(browser, gl.page);
    assert.ok(difference(plain, await post(gl, { reflect: 1, haze: 1 })).mean < 0.05);
  });
  assert.deepEqual(games.flatMap((g) => g.errors).filter((e) => !/powerPreference/.test(e)), []);
});
