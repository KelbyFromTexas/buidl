// WebGL draws equal things together too, and nobody can tell from the picture or from the game's own objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const GAME = `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); Object.assign(globalThis, { w, THREE, crates: [] });
  w.kit.sky({ clouds: false }); const ground = new THREE.Mesh(new THREE.BoxGeometry(200, 1, 200), new THREE.MeshStandardMaterial({ color: 0x557744 })); ground.position.y = -.5; ground.receiveShadow = true; w.scene.add(ground);
  for (let i = 0; i < 120; i++) { const o = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xbb7733 : 0x3377bb, roughness: .6 }));
    o.position.set(i % 10 * 2 - 9, .5 + (i % 3) * .3, -Math.floor(i / 10) * 2.5); o.rotation.set(i * .1, i * .7, 0); o.scale.set(1, 1 + i % 4 * .3, 1); o.castShadow = o.receiveShadow = true; w.scene.add(o); crates.push(o); }
  w.camera.position.set(0, 4, 9); w.camera.lookAt(0, 1, -8);
} };`;

test('equal things are drawn together on WebGL and look the same', { timeout: 120_000 }, async (t) => {
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); t.after(() => browser.close());
  const { page, errors } = await openGame(browser, GAME, 'webgl', { width: 640, height: 360 });
  const run = (code: string) => page.evaluate(code), calls = () => run('__genie.calls') as Promise<number>;
  const same = async (what: string, change?: string) => {
    if (change) await run(change);
    await frames(page, 40); const n = await calls(), a = await pixels(browser, page);
    await run('__genie.flocks.off = true'); await frames(page, 10); const single = await calls(), b = await pixels(browser, page); await run('__genie.flocks.off = false'); await frames(page, 3);
    const d = difference(a, b); t.diagnostic(`${what}: ${n} draws instead of ${single}, mean ${d.mean.toFixed(4)}, far ${d.far.toFixed(5)}`);
    assert.ok(d.mean < 0.05 && d.far < 0.0003, `${what}: ${JSON.stringify(d)}`); return single - n;
  };
  assert.ok(await same('at first') > 60);
  assert.ok(await same('one magenta', 'crates[4].material.color.set(0xff00ff)') > 60);
  await same('moved', 'crates.forEach((c, i) => { c.position.x += .3; c.rotation.y += i; })');
  await same('some gone, mirrored, slanted', "for (let i = 0; i < 40; i += 5) crates[i].removeFromParent(); crates[1].visible = false; crates[2].scale.x = -1; { const p = new THREE.Group(); p.scale.set(2, 1, .5); p.rotation.y = .4; w.scene.add(p); p.add(crates[3]); crates[3].position.set(-2, 1, 4); }");
  await same('see-through', 'for (let i = 41; i < 60; i++) { crates[i].material.transparent = true; crates[i].material.opacity = .5; crates[i].material.needsUpdate = true; }');
  await same('edited shapes', '{ const p = crates[6].geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * 2); p.needsUpdate = true; crates[6].geometry.computeBoundingSphere(); }');
  await same('thrown away', 'for (let i = 0; i < 20; i++) { crates[i].geometry.dispose(); crates[i].material.dispose(); }');
  await same('effects of the engine', "for (let i = 70; i < 90; i++) w.materials.effect(crates[i].material, 'rim', { strength: 1 })");
  await same('far from the middle', 'for (const o of w.scene.children) if (o.isMesh) o.position.x += 5000; w.camera.position.x += 5000; w.camera.updateMatrixWorld()');
  await same('glow', 'w.fx.post({ bloom: .3 })'); await same('low', "w.fx.post({ bloom: 0 }); w.graphics.configure({ quality: 'low' })");
  assert.deepEqual(await run(`(() => { const r = new THREE.Raycaster(); r.setFromCamera(crates[12].position.clone().project(w.camera), w.camera); return [w.scene.children.some((c) => c.name === 'Flocks'), r.intersectObject(crates[12]).length > 0, crates[12].layers.mask, crates[12].visible]; })()`), [false, true, 1, true]);
  assert.deepEqual(errors, []);
});
