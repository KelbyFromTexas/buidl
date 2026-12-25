// Many local lights: the same picture in both renderers, and no wait when one is added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const code = (n: number) => `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); w.scene.background = new THREE.Color(0x05060a);
  w.scene.add(new THREE.AmbientLight(0xffffff, .15));
  const put = (g, m, x, y, z) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); w.scene.add(o); return o; };
  put(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x889099, roughness: .6 }), 0, 0, 0).rotation.x = -Math.PI / 2;
  for (let i = 0; i < 24; i++) put(new THREE.SphereGeometry(.8, 24, 16), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: i % 2 * .5, roughness: .4 }), i % 6 * 4 - 10, .8, -(i / 6 | 0) * 5);
  globalThis.lamp = (i) => w.fx.light({ at: [(i * 7) % 24 - 12, 2 + i % 3 * .4, -(i * 5) % 21], color: [0xff5522, 0x33aaff, 0x66ff66, 0xffdd88][i % 4], intensity: 12, range: 7, kind: i % 3 === 2 ? 'spot' : 'point', target: [(i * 7) % 24 - 12, 0, -(i * 5) % 21 - 1] });
  globalThis.lamps = Array.from({ length: ${n} }, (_, i) => lamp(i));
  w.camera.position.set(0, 9, 13); w.camera.lookAt(0, 0, -5);
} };`;
const calm = (errors: string[]) => errors.filter((e) => !/powerPreference/.test(e));

test('local lights look the same in both renderers, and WebGL draws the ones that matter to the view', { timeout: 120_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const [gl, gpu] = await Promise.all((['webgl', 'webgpu'] as const).map((r) => openGame(browser, code(20), r)));
  if (await gpu!.page.evaluate(() => (window as any).__genie.renderer) !== 'webgpu') return t.skip('needs a graphics card');
  await Promise.all([frames(gl!.page, 5), frames(gpu!.page, 5)]);
  const few = difference(await pixels(browser, gl!.page), await pixels(browser, gpu!.page));
  t.diagnostic(`20 lights: ${JSON.stringify(few)}`);
  assert.ok(few.mean < 1.5, `mean difference ${few.mean}`);

  // lights off and on again must be seen, also after the grid had nothing to do for a while
  const count = (page: typeof gl.page) => page.evaluate(() => (window as any).__genie.lights);
  await gpu!.page.evaluate(() => { for (const l of (globalThis as any).lamps) l.removeFromParent(); });
  await frames(gpu!.page, 5);
  const dark = await pixels(browser, gpu!.page);
  await gpu!.page.evaluate(() => { const g = globalThis as any; for (const l of g.lamps) (window as any).__genie.world.scene.add(l); });
  await frames(gpu!.page, 5);
  assert.ok(difference(dark, await pixels(browser, gpu!.page)).mean > 5, 'the lights went off and came back');

  // 100 more: nothing waits for a shader
  const late = await gpu!.page.evaluate(() => { const g = globalThis as any; const s = (window as any).__genie.shaders; const was = s.late; for (let i = 20; i < 120; i++) g.lamps.push(g.lamp(i)); return was; });
  await frames(gpu!.page, 10);
  assert.equal(await gpu!.page.evaluate(() => (window as any).__genie.shaders.late), late, 'no shader was built for a light');
  await gl!.page.evaluate(() => { const g = globalThis as any; for (let i = 20; i < 120; i++) g.lamps.push(g.lamp(i)); });
  await frames(gl!.page, 5);
  assert.deepEqual(await count(gl!.page), { local: 120, drawn: 24 });
  assert.ok(await gl!.page.evaluate(() => (globalThis as any).lamps.every((l: any) => l.layers.mask === 1)), 'the lights of the game are as it left them');
  const programs = () => gl!.page.evaluate(() => (window as any).__genie.world.renderer.info.programs.length);
  const before = await programs();
  await gl!.page.evaluate(() => { const c = (window as any).__genie.world.camera; c.position.set(-9, 3, 2); c.lookAt(-9, 0, -12); });
  await frames(gl!.page, 5);
  assert.equal(await programs(), before, 'other lights in view, the same shaders');
  assert.deepEqual([calm(gl!.errors), calm(gpu!.errors)], [[], []]);
});
