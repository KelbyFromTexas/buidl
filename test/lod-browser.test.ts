// Things drawn with fewer triangles, and large meshes drawn piece by piece, must look as if nothing had been left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const GAME = `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); Object.assign(globalThis, { w, THREE, single: [] });
  w.kit.sky({ clouds: false }); const ground = new THREE.Mesh(new THREE.BoxGeometry(400, 1, 400), new THREE.MeshStandardMaterial({ color: 0x557744 })); ground.position.y = -.5; ground.receiveShadow = true; w.scene.add(ground);
  const shapes = [new THREE.TorusKnotGeometry(.6, .2, 200, 32), new THREE.SphereGeometry(.8, 96, 64), new THREE.TorusKnotGeometry(.6, .2, 160, 24).toNonIndexed(), new THREE.CapsuleGeometry(.5, .8, 24, 64)];
  for (let i = 0; i < 40; i++) { const o = new THREE.Mesh(shapes[i % 4], new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(i / 40, .7, .5), roughness: .4 })), row = Math.floor(i / 8);
    o.position.set((i % 8 - 3.5) * (2 + row * 1.5), 1, -(row ** 2) * 4); o.castShadow = o.receiveShadow = true; w.scene.add(o); single.push(o); }
  const d = new THREE.Object3D(), c = new THREE.Color(), many = globalThis.many = new THREE.InstancedMesh(new THREE.TorusKnotGeometry(.5, .17, 120, 20), new THREE.MeshStandardMaterial(), 900); many.name = 'many'; many.castShadow = true;
  for (let i = 0; i < 900; i++) { d.position.set(i % 30 * 3 + 40, 1, 40 - Math.floor(i / 30) * 4); d.rotation.set(i, i * 2, 0); d.scale.setScalar(.6 + i % 5 * .2); d.updateMatrix(); many.setMatrixAt(i, d.matrix); many.setColorAt(i, c.setHSL(i % 17 / 17, .7, .5)); }
  w.scene.add(many);
  const big = globalThis.big = new THREE.Mesh(new THREE.TorusKnotGeometry(6, 2, 900, 96), new THREE.MeshStandardMaterial({ color: 0xccaa88, roughness: .5 })); big.name = 'big'; big.position.set(-60, 9, -30); big.castShadow = big.receiveShadow = true; w.scene.add(big);
  globalThis.look = (x, y, z, a, b, e) => { w.camera.position.set(x, y, z); w.camera.lookAt(a, b, e); }; look(0, 3, 8, 0, 1, -20);
} };`;

test('fewer triangles look the same', { timeout: 400_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const { page, errors } = await openGame(browser, GAME, 'webgpu', { width: 640, height: 360 });
  if (await page.evaluate(() => (window as any).__genie.renderer) !== 'webgpu') return t.skip('needs a graphics card');
  const run = (code: string) => page.evaluate(code);
  const ready = (n: number) => page.waitForFunction((k) => { const l = (window as any).__genie.shaders.levels; return l.geometries >= k && l.waiting === 0; }, n, { timeout: 90_000 });
  const info = () => page.evaluate(async () => { const g = (window as any).__genie; return { triangles: g.triangles as number, late: g.shaders.late as number, ...g.shaders.levels as { drawn: number; saved: number }, chosen: await g.shaders.culling.control.drawn() as Record<string, any> }; });
  const same = async (what: string, mean = 0.35) => {
    await frames(page, 40); const n = await info(), a = await pixels(browser, page);
    await run('__genie.shaders.levels.control.off = true'); await frames(page, 40); const all = await info(), b = await pixels(browser, page); await run('__genie.shaders.levels.control.off = false'); await frames(page, 3);
    const d = difference(a, b); t.diagnostic(`${what}: single things save ${n.saved}, many ${JSON.stringify(n.chosen.many)}, big ${JSON.stringify(n.chosen.big)}, mean ${d.mean.toFixed(4)}, far ${d.far.toFixed(5)}`);
    assert.ok(d.mean < mean && d.far < 0.0012, `${what} ${JSON.stringify(d)}`); return { ...n, all: all.triangles };
  };
  await ready(6); await frames(page, 70);

  await t.test('single things, near and far', async () => { const n = await same('rows'); assert.ok(n.drawn > 20 && n.saved > 150_000); });
  await t.test('every instance has its own detail', async () => {
    await run('look(38, 4, 46, 80, 0, -20)'); const [drawn, , by] = (await same('many', 0.45)).chosen.many;
    assert.equal(by.reduce((a: number, b: number) => a + b), drawn); assert.ok(by[0] > 0 && by[0] < drawn / 2 && by.filter(Boolean).length >= 3, 'near ones in full, far ones not');
    await run('__genie.shaders.levels.control.off = true'); await frames(page, 5); const off = (await info()).chosen.many; assert.deepEqual(off[2].slice(1).filter(Boolean), []); assert.equal(off[0], drawn, 'none is lost or drawn twice'); await run('__genie.shaders.levels.control.off = false');
  });
  await t.test('a large mesh without a gap, from outside and from close by', async () => {
    const got = [];
    for (const v of ['-60, 12, 60, -60, 9, -30', '-60, 9, -12, -60, 9, -30', '-53, 12, -24, -62, 6, -34', '-60, 9, -30, -50, 9, -30']) { await run(`look(${v})`); got.push(await same(`big from ${v}`)); }
    assert.equal(got[0]!.chosen.big, null, 'far away: one level for all of it'); assert.ok(got[0]!.saved > 300_000);
    for (const near of got.slice(1)) assert.ok(near.chosen.big[0] > 0 && near.chosen.big[0] < near.chosen.big[1] * 0.7, 'only pieces in view, in the detail they need');
    // a wall in front of it
    await run("globalThis.wall = new THREE.Mesh(new THREE.BoxGeometry(60, 60, 1), new THREE.MeshStandardMaterial()); wall.position.set(-60, 9, -14); w.scene.add(wall); look(-60, 9, -6, -60, 9, -30)");
    const hidden = (await same('big behind a wall')).chosen.big; assert.ok(!hidden || hidden[0] < hidden[1] * 0.05); await run('wall.removeFromParent()');
  });
  assert.equal((await info()).late, 0, 'no shader was waited for'); // later on the test itself changes materials and quality
  await t.test('things that move, grow, change their shape or cannot have levels', async () => {
    await run('look(0, 3, 8, 0, 1, -20); single[12].scale.setScalar(4); single[20].position.z += 9; single[3].material.wireframe = true; single[9].material.transparent = true; single[9].material.opacity = .5; single[9].material.needsUpdate = true'); await same('moved');
    await run('{ const p = single[1].geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * (1 + .4 * Math.sin(p.getX(i) * 6))); p.needsUpdate = true; single[1].geometry.computeVertexNormals(); }'); await frames(page, 5);
    assert.notEqual(await page.evaluate(() => (window as any).__genie.shaders.levels.control.info((globalThis as any).single[1].geometry)?.state), undefined);
    await ready(6); await same('edited'); await run('big.rotation.y = 1; big.scale.set(1, .5, 1); look(-60, 9, -4, -60, 9, -30)'); await same('big turned and squeezed');
    await run('big.geometry.dispose(); single[0].geometry.dispose(); many.geometry.dispose()'); await frames(page, 5); await same('thrown away and used again');
  });
  await t.test('bodies with bones, bent', async () => {
    await run(`{ const g = new THREE.CapsuleGeometry(.4, 3, 40, 80, 40), p = g.attributes.position, si = [], sw = []; for (let i = 0; i < p.count; i++) { const u = Math.min(1, Math.max(0, p.getY(i) + .5)); si.push(0, 1, 0, 0); sw.push(1 - u, u, 0, 0); }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4)); globalThis.bodies = [];
      for (let i = 0; i < 5; i++) { const a = new THREE.Bone(), b = new THREE.Bone(); a.add(b); const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ color: 0x4488cc })); m.add(a); m.bind(new THREE.Skeleton([a, b])); m.castShadow = true; m.position.set(-8 + i * 4, 2, 60 - i * 9); b.rotation.z = 1.1; w.scene.add(m); bodies.push(m); }
      look(0, 3, 72, 0, 2, 30); }`);
    await page.waitForFunction(() => (window as any).__genie.shaders.levels.control.info((globalThis as any).bodies[0].geometry)?.state === 'ready', undefined, { timeout: 60_000 });
    const n = await same('bodies'); assert.ok(n.saved > 5_000, 'bodies are drawn with fewer triangles');
  });
  await t.test('with effects and at low quality, and the game still has its own objects', async () => {
    await run('look(0, 3, 8, 0, 1, -20); w.fx.post({ bloom: .3 })'); await page.waitForFunction(() => (window as any).__genie.graph?.passes.length > 5); await ready(4); await same('glow');
    await run("w.fx.post({ bloom: 0 }); w.graphics.configure({ quality: 'low' })"); await page.waitForTimeout(900); await same('low');
    assert.deepEqual(await run('[single[0].geometry.index.count, big.geometry.index.count, many.count, big.geometry.drawRange.count === Infinity]'), [200 * 32 * 6, 900 * 96 * 6, 900, true]);
  });
  assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []);
});
