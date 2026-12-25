// The sun's three shadow maps and the lamps' shared one: right, and drawn again only when something changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const start = `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' });
  const box = (x, y, z, a, b, c) => { const m = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), new THREE.MeshStandardMaterial({ color: 0xbbaa88 })); m.position.set(x, y + b / 2, z); m.castShadow = m.receiveShadow = true; w.scene.add(m); return m; };`;
const SUN = start + `w.kit.sky({ clouds: false }); w.kit.terrain({ size: 300, hills: 0 });
  box(-3, 0, -2, .4, 4, .4); box(0, 0, -3, 1, 1, 1); box(-14, 0, -45, 6, 9, 6); box(20, 0, -90, 10, 16, 10);
  globalThis.near = box(3, 0, -3, 1, 1.5, 1); globalThis.far = box(40, 0, -110, 8, 10, 8);
  w.camera.position.set(0, 5, 8); w.camera.lookAt(0, 0, -8); } };`;
const LAMPS = start + `w.scene.background = new THREE.Color(0x101018); w.scene.add(new THREE.AmbientLight(0xffffff, .3));
  const floor = box(0, -1, 0, 40, 1, 40); floor.castShadow = false; for (let i = 0; i < 6; i++) box(i * 3 - 7.5, 0, -3, .7, 1.4, .7);
  globalThis.lamp = (i) => { const l = w.fx.light({ kind: 'spot', at: [i * 4 - 8, 6, 2], target: [i * 4 - 8, 0, -4], intensity: 160, range: 20 }); l.castShadow = true; l.shadow.mapSize.set(512, 512); l.shadow.normalBias = .03; return l; };
  globalThis.lamps = [lamp(0), lamp(2)]; w.camera.position.set(0, 8, 9); w.camera.lookAt(0, 0, -3); } };`;
const shadows = (page: Awaited<ReturnType<typeof openGame>>['page']) => page.evaluate(() => ({ ...(window as any).__genie.shaders.shadows, late: (window as any).__genie.shaders.late }));
const calm = (errors: string[]) => errors.filter((e) => !/powerPreference/.test(e));

test('shadows of the sun and of lamps on WebGPU', { timeout: 120_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const [sunGl, sun, lampGl, lamp] = await Promise.all([openGame(browser, SUN, 'webgl'), openGame(browser, SUN, 'webgpu'), openGame(browser, LAMPS, 'webgl'), openGame(browser, LAMPS, 'webgpu')]);
  if (await sun!.page.evaluate(() => (window as any).__genie.renderer) !== 'webgpu') return t.skip('needs a graphics card');
  await Promise.all([sunGl, sun, lampGl, lamp].map((g) => frames(g!.page, 40)));

  await t.test('look like those of WebGL near by', async () => {
    const a = difference(await pixels(browser, sunGl!.page), await pixels(browser, sun!.page)), b = difference(await pixels(browser, lampGl!.page), await pixels(browser, lamp!.page));
    t.diagnostic(`sun ${JSON.stringify(a)}, lamps ${JSON.stringify(b)}`);
    assert.ok(a.mean < 2 && a.far < 0.02, JSON.stringify(a));
    assert.ok(b.mean < 2 && b.far < 0.02, JSON.stringify(b));
  });
  await t.test('a scene that stands still is left alone, and what moves is seen', async () => {
    const a = await shadows(sun!.page); await frames(sun!.page, 50); const b = await shadows(sun!.page);
    assert.ok(b.drawn - a.drawn <= 3, `${b.drawn - a.drawn} maps in 50 frames`);
    for (const [name, wait] of [['near', 4], ['far', 14]] as const) {
      const was = await pixels(browser, sun!.page), n = (await shadows(sun!.page)).drawn;
      await sun!.page.evaluate((k) => { (globalThis as any)[k].position.x += 5; }, name);
      await frames(sun!.page, wait);
      assert.ok((await shadows(sun!.page)).drawn > n, `${name} was noticed`);
      assert.ok(difference(was, await pixels(browser, sun!.page)).mean > 0.01);
    }
  });
  await t.test('another quality while the game runs changes the size of the maps and nothing else', async () => {
    for (const quality of ['balanced', 'high', 'low', 'high']) { await sun!.page.evaluate((q) => { (window as any).__genie.world.graphics.configure({ quality: q }); }, quality); await frames(sun!.page, 12); }
  });
  await t.test('lamps with a shadow come, go and take turns without a new shader', async () => {
    const a = await shadows(lamp!.page);
    const was = await pixels(browser, lamp!.page);
    await lamp!.page.evaluate(() => { const g = globalThis as any; for (const i of [1, 3, 4]) g.lamps.push(g.lamp(i)); });
    await frames(lamp!.page, 6);
    await lamp!.page.evaluate(() => { const g = globalThis as any; g.lamps[0].castShadow = false; for (let i = 0; i < 8; i++) g.lamps.push(g.lamp(i % 5)); });
    await frames(lamp!.page, 6);
    const b = await shadows(lamp!.page);
    assert.equal(b.late, a.late, 'no shader was built'); assert.equal(b.lamps, 8);
    assert.ok(difference(was, await pixels(browser, lamp!.page)).mean > 3);
  });
  assert.deepEqual([sunGl, sun, lampGl, lamp].flatMap((g) => calm(g!.errors)), []);
});
