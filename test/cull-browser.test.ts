// Instances the graphics card leaves out must never be missed in the picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const GAME = `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); Object.assign(globalThis, { w, THREE });
  w.kit.sky({ clouds: false }); const d = new THREE.Object3D(), c = new THREE.Color();
  const many = (name, geometry, n, x0, z0, step) => {
    const m = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial(), n); m.name = name; m.castShadow = m.receiveShadow = true;
    for (let i = 0; i < n; i++) { d.position.set(x0 + i % 40 * step, .6, z0 - Math.floor(i / 40) * step); d.rotation.set(i, i * 2, 0); d.updateMatrix(); m.setMatrixAt(i, d.matrix); m.setColorAt(i, c.setHSL(i % 17 / 17, .7, .5)); }
    w.scene.add(m); return m;
  };
  globalThis.knots = many('knots', new THREE.TorusKnotGeometry(.4, .14, 48, 8), 1600, -40, 40, 2);
  const box = (x, y, z, a, b, e, more = {}) => { const o = new THREE.Mesh(new THREE.BoxGeometry(a, b, e), new THREE.MeshStandardMaterial({ color: 0x996655, ...more })); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; w.scene.add(o); return o; };
  box(0, -.5, 0, 200, 1, 200, { color: 0x557744 }); globalThis.wall = box(0, 4, -1, 40, 8, 1); box(-14, 3, 14, 6, 6, 6); box(16, 2, 20, 1, 4, 14);
  globalThis.glass = box(12, 3, 8, 10, 6, .2, { transparent: true, opacity: .4 }); globalThis.look = (x, y, z, a, b, e) => { w.camera.position.set(x, y, z); w.camera.lookAt(a, b, e); }; look(0, 2, 12, 0, 1.5, -10);
  // the kit's own swaying plants, with more triangles
  let green; const patch = w.kit.grass({ count: 20 }); patch.traverse((o) => { if (o.isMesh) green ??= o.material; }); w.scene.add(patch);
  const plants = many('plants', new THREE.SphereGeometry(.3, 24, 16).translate(0, .4, 0), 400, -15, 34, .8); plants.material = green;
} };`;
const VIEWS = [[0, 2, 12, 0, 1.5, -10], [0, 2, 1, 0, 1.5, -10], [21, 1.6, -.5, -10, 1.5, -6], [-14, 1, 10.5, -14, 2, 20], [30, 25, 30, 0, 0, 0], [0, 9, 3, 0, 7.5, -6], [0, 60, .1, 0, 0, 0], [12, 1.5, 12, 12, 1.5, 0], [-17.2, 1.2, 14, -10, 1, 14]];

test('the graphics card leaves out instances that cannot be seen', { timeout: 400_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const { page, errors } = await openGame(browser, GAME, 'webgpu', { width: 640, height: 360 });
  if (await page.evaluate(() => (window as any).__genie.renderer) !== 'webgpu') return t.skip('needs a graphics card');
  await page.evaluate(() => { const w = (globalThis as any).w; w.onFrame(() => { w.time = 5; }); }); // plants stand still
  const cull = (off: boolean) => page.evaluate((v) => { (window as any).__genie.shaders.culling.control.off = v; }, off);
  const run = (code: string) => page.evaluate(code);
  const drawn = async (name = 'knots') => (await page.evaluate(() => (window as any).__genie.shaders.culling.control.drawn()))[name] as [number, number] | null;
  /** The picture with and without, and how much differs. */
  const same = async (what: string) => {
    await cull(false); await frames(page, 4); const n = await drawn(), a = await pixels(browser, page);
    await cull(true); await frames(page, 4); const b = await pixels(browser, page); await cull(false); await frames(page, 2);
    const d = difference(a, b); t.diagnostic(`${what}: ${n ? n.join(' of ') : 'not in view'}, mean ${d.mean.toFixed(4)}, far ${d.far}`);
    assert.ok(d.far === 0 && d.mean < 0.02, what); return n;
  };
  await page.waitForTimeout(1200); await frames(page, 70);

  await t.test('every view looks the same as with all of them', async () => {
    const counts = [];
    for (const v of VIEWS) { await run(`look(${v.join()})`); await frames(page, 30); /* the far shadows follow a moment later */ counts.push((await same(`from ${v.slice(0, 3)}`))?.[0] ?? 0); }
    assert.ok(counts[0]! > 10 && counts[0]! < 400, 'the wall hides what is behind it'); assert.ok(counts[4]! > 800, 'from above nearly all are there');
    await run("look(0, 2, 22, 12, 1, 40)"); await frames(page, 30); const plants = (await same("plants") && await drawn("plants"))!; t.diagnostic(`plants ${plants}`); assert.ok(plants[0] > 0 && plants[0] < 400);
  });
  await t.test('and right in the first frame after a turn', async () => {
    // both pictures are of the very frame in which the camera has jumped
    const jump = async (off: boolean) => {
      await cull(off); await run('look(0, 2, 12, 0, 1.5, 40)'); await frames(page, 5);
      return page.evaluate(() => new Promise<number[]>((done) => {
        const { w, look } = globalThis as any; let n = 0; const stop = w.onFrame(() => { if (n++ === 0) look(0, 9, 3, 0, 7.5, -6); });
        requestAnimationFrame(function wait() { if (n < 1) requestAnimationFrame(wait); else { const c = document.querySelector('canvas')!, k = document.createElement('canvas'); k.width = c.width; k.height = c.height; const p = k.getContext('2d')!; p.drawImage(c, 0, 0); stop?.(); done(Array.from(p.getImageData(0, 0, k.width, k.height).data)); } });
      }));
    };
    // how far the shadows' rings have come by then depends on the load, with or without this
    await run('w.scene.traverse((o) => { if (o.isDirectionalLight) o.castShadow = false; })'); await page.waitForTimeout(500);
    const b = await jump(true), again = await jump(true), a = await jump(false), far = (p: number[], q: number[]) => p.filter((v, i) => Math.abs(v - q[i]!) > 24).length;
    t.diagnostic(`values that differ: ${far(a, b)}, without choosing twice: ${far(again, b)}, colours: ${new Set(a).size}`);
    assert.ok(new Set(a).size > 50); assert.ok(far(a, b) <= far(again, b) + 20);
  });
  await t.test('it follows a wall that moves or goes, and glass hides nothing', async () => {
    await run('look(0, 2, 12, 0, 1.5, -10)'); const before = (await same('wall'))![0];
    await run('wall.position.x = 30'); const aside = (await same('wall aside'))![0]; await run('wall.visible = false'); const gone = (await same('wall gone'))![0];
    assert.ok(aside > before * 1.5 && gone >= aside); await run('wall.visible = true; wall.position.x = 0'); await frames(page, 35); // large things are looked for every 30 frames
    await run('look(12, 2, 14, 12, 2, 0)'); const glass = (await same('glass'))![0]; await run('glass.visible = false'); await frames(page, 3); assert.equal((await same('no glass'))![0], glass);
  });
  await t.test('and instances that move, change colour, or are fewer', async () => {
    await run(`look(0, 2, 12, 0, 1.5, -10); { const m = new THREE.Matrix4().makeTranslation(0, 3, 6); for (let i = 1500; i < 1600; i++) { m.setPosition((i - 1550) * .2, 3, 5); knots.setMatrixAt(i, m); knots.setColorAt(i, new THREE.Color(1, 0, 0)); } knots.instanceMatrix.needsUpdate = knots.instanceColor.needsUpdate = true; }`);
    const more = (await same('moved'))![0]; await run('knots.count = 1500'); const fewer = (await same('fewer'))![0]; assert.ok(fewer < more);
    await run('knots.material = knots.material.clone(); knots.material.roughness = .2'); await page.waitForTimeout(300); await same('another material');
  });
  await t.test('with effects, at each quality, and gone when the mesh is', async () => {
    await run('w.fx.post({ bloom: .3 })'); await page.waitForTimeout(1200); await same('glow');
    for (const q of ['low', 'high']) { await run(`w.fx.post({ bloom: 0 }); w.graphics.configure({ quality: '${q}' })`); await page.waitForTimeout(700); await same(q); }
    await run('knots.removeFromParent(); knots.dispose()'); await frames(page, 4);
    assert.equal(await drawn(), undefined);
  });
  await t.test('instances that move in every frame are left to the ordinary way', async () => {
    await run(`{ const m = new THREE.InstancedMesh(new THREE.TorusKnotGeometry(.4, .14, 48, 8), new THREE.MeshStandardMaterial(), 240), a = new THREE.Matrix4(); m.name = 'busy'; w.scene.add(m); let t = 0;
      w.onFrame(() => { t += .02; for (let i = 0; i < 240; i++) { a.setPosition(i % 10 - 5, 1 + Math.sin(t + i), i / 10); m.setMatrixAt(i, a); } m.instanceMatrix.needsUpdate = true; }); }`);
    await frames(page, 90); assert.equal(await drawn('busy'), undefined);
  });
  assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []);
});
