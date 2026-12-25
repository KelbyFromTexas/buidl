// Equal things drawn together must look just as if each were drawn by itself, whatever the game does with them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const GAME = `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); Object.assign(globalThis, { w, THREE, crates: [], knots: [] });
  w.kit.sky({ clouds: false }); const ground = new THREE.Mesh(new THREE.BoxGeometry(200, 1, 200), new THREE.MeshStandardMaterial({ color: 0x557744 })); ground.position.y = -.5; ground.receiveShadow = true; w.scene.add(ground);
  // each crate with a geometry and a material of its own, as games often do
  for (let i = 0; i < 40; i++) { const o = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xbb7733 : 0x3377bb, roughness: .6 }));
    o.position.set(i % 10 * 2 - 9, .5 + (i % 3) * .3, -Math.floor(i / 10) * 2.5); o.rotation.set(i * .1, i * .7, 0); o.scale.set(1, 1 + i % 4 * .3, 1); o.castShadow = o.receiveShadow = true; w.scene.add(o); crates.push(o); }
  // many heavy ones that share theirs, behind a wall for the most part
  const g = new THREE.TorusKnotGeometry(.4, .14, 64, 12), m = new THREE.MeshStandardMaterial({ color: 0xdd4466 });
  for (let i = 0; i < 300; i++) { const o = new THREE.Mesh(g, m); o.position.set(i % 30 * 1.4 - 20, .7, -16 - Math.floor(i / 30) * 1.5); o.castShadow = true; w.scene.add(o); knots.push(o); }
  globalThis.wall = new THREE.Mesh(new THREE.BoxGeometry(60, 9, 1), new THREE.MeshStandardMaterial({ color: 0x998877 })); wall.position.set(18, 4, -13); w.scene.add(wall);
  for (let i = 0; i < 8; i++) { const t = w.kit.tree(); t.position.set(i * 3 - 11, 0, -10); w.scene.add(t); }
  w.camera.position.set(0, 4, 9); w.camera.lookAt(0, 1, -8);
} };`;

test('equal things are drawn together and look the same', { timeout: 150_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const { page, errors } = await openGame(browser, GAME, 'webgpu', { width: 640, height: 360 });
  if (await page.evaluate(() => (window as any).__genie.renderer) !== 'webgpu') return t.skip('needs a graphics card');
  // Like the GPU culling comparison, hold wind at one fixed phase. Comparing
  // different instants would measure tree motion, not batching or lamp flicker.
  await page.evaluate(() => { const w = (globalThis as any).w; w.onFrame(() => { w.time = 5; }); });
  const run = (code: string) => page.evaluate(code), apart = (v: boolean) => run(`__genie.shaders.flocks.control.off = ${v}`);
  const now = () => page.evaluate(() => { const g = (window as any).__genie; return { calls: g.calls as number, late: g.shaders.late as number, ...g.shaders.flocks as { groups: number; things: number } }; });
  const same = async (what: string, change?: string) => {
    if (change) await run(change);
    await frames(page, 30); const n = await now(), a = await pixels(browser, page);
    await apart(true); await frames(page, 30); const single = await now(), b = await pixels(browser, page); await apart(false); await frames(page, 3);
    const d = difference(a, b); t.diagnostic(`${what}: ${n.things} things in ${n.groups}, ${n.calls} draws instead of ${single.calls}, mean ${d.mean.toFixed(4)}, far ${d.far.toFixed(5)}`);
    assert.ok(d.mean < 0.03 && d.far < 0.0001, what); return { ...n, single: single.calls };
  };
  await page.waitForTimeout(1500);
  // heavy things that come long after the start are chosen from as well
  await run('for (const k of knots) k.visible = false'); await frames(page, 90); await run('for (const k of knots) k.visible = true');

  await t.test('crates made one by one, trees and heavy things', async () => {
    const n = await same('at first'); assert.ok(n.calls < n.single / 3); assert.ok(n.things >= 40 + 200, 'crates with a material each are among them');
    const ask = () => page.evaluate(async () => Object.values(await (window as any).__genie.shaders.culling.control.drawn())) as Promise<[number, number][]>;
    let drawn = await ask(); for (let i = 0; i < 20 && !drawn.some((d) => d && d[0] < d[1] / 2); i++) { await frames(page, 20); drawn = await ask(); }
    t.diagnostic(`heavy things: ${JSON.stringify(drawn)}`); assert.ok(drawn.some((d) => d && d[0] > 0 && d[0] < d[1] / 2), 'the wall hides most of them');
  });
  await t.test('one that changes its look at once leaves the others, without a gap', async () => {
    const seen = await page.evaluate(() => new Promise<boolean[]>((done) => {
      const { crates, w } = globalThis as any, got: boolean[] = []; crates[4].material.color.set(0xff00ff); crates[4].material.emissive.set(0xff00ff); let n = 0;
      requestAnimationFrame(function look() { const c = document.querySelector('canvas')!, k = document.createElement('canvas'); k.width = c.width; k.height = c.height; const p = k.getContext('2d')!; p.drawImage(c, 0, 0);
        const v = crates[4].position.clone().project(w.camera), x = Math.round((v.x / 2 + .5) * k.width), y = Math.round((.5 - v.y / 2) * k.height), [r, g, b] = p.getImageData(x, y, 1, 1).data; got.push(r! > 200 && b! > 200 && g! < 130); if (++n < 8) requestAnimationFrame(look); else done(got); });
    }));
    t.diagnostic(`magenta in the frames after: ${seen}`); assert.ok(seen.slice(2).every(Boolean));
    const one = await same('one crate magenta'); const all = await same('all of one colour', 'for (const c of crates) { c.material.color.set(0x44aa66); c.material.emissive.set(0); }'); assert.ok(one.things >= 265 && all.things >= 265);
  });
  await t.test('things that move, go, are mirrored, slanted or take another material', async () => {
    await same('moving', '{ const at = crates.map((c) => c.position.x); let n = 0; const stop = w.onFrame(() => { if (n++ < 20) crates.forEach((c, i) => { c.position.x = at[i] + n * .03; c.rotation.y += .05; }); }); }');
    await same('some gone', 'for (let i = 0; i < 40; i += 5) crates[i].removeFromParent(); crates[1].visible = false');
    await same('mirrored and slanted', 'crates[2].scale.x = -1; { const p = new THREE.Group(); p.scale.set(2, 1, .5); p.rotation.y = .4; w.scene.add(p); p.add(crates[3]); crates[3].position.set(-2, 1, 4); }');
    await same('another material', '{ const m = new THREE.MeshStandardMaterial({ color: 0xffcc00, metalness: .4 }); for (let i = 11; i < 20; i++) crates[i].material = m; }');
  });
  await t.test('shapes that are edited or thrown away', async () => {
    await same('one edited', '{ const p = crates[6].geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * 2); p.needsUpdate = true; crates[6].geometry.computeBoundingSphere(); }');
    // whichever of the equal ones the stand-ins borrowed is among them
    await same('all edited', 'for (const c of crates) if (c !== crates[6]) { const p = c.geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * .6); p.needsUpdate = true; }');
    await same('some thrown away', 'for (let i = 0; i < 20; i++) crates[i].geometry.dispose()');
    await same('materials thrown away', 'for (let i = 0; i < 20; i++) crates[i].material.dispose()');
  });
  await t.test('with lamps, effects and at low quality', async () => {
    await run("{ const l = w.fx.light({ kind: 'spot', at: [0, 6, 2], target: [0, 0, -4], intensity: 200, range: 20 }); l.castShadow = true; }"); await page.waitForTimeout(900); await same('a lamp with shadows');
    await run('w.fx.post({ bloom: .3 })'); await page.waitForFunction(() => (window as any).__genie.graph?.passes.length > 5); // it is prepared in the background
    await same('glow');
    await run("w.fx.post({ bloom: 0 }); w.graphics.configure({ quality: 'low' })"); await page.waitForTimeout(900); await same('low');
    assert.equal(await page.evaluate(() => { const { w, crates, THREE } = globalThis as any, r = new THREE.Raycaster(); r.setFromCamera(crates[12].position.clone().project(w.camera), w.camera); return r.intersectObject(crates[12]).length > 0; }), true, 'the game still finds its own things');
    await run("w.graphics.configure({ quality: 'high' })"); await page.waitForTimeout(600);
  });
  await t.test('the light of a lamp does not flicker when its map is drawn again', async () => {
    const light = await page.evaluate(() => new Promise<{ sums: number[]; drawn: number }>((done) => {
      const g = (window as any).__genie, { atlas } = g.shaders.shadows, c = document.querySelector('canvas')!, k = document.createElement('canvas'); k.width = 140; k.height = 90;
      const p = k.getContext('2d', { willReadFrequently: true })!, sums: number[] = [], draw = atlas.draw.bind(atlas); let drawn = 0, n = 0;
      atlas.draw = (...x: any[]) => { drawn++; draw(...x); };
      requestAnimationFrame(function look() {
        p.drawImage(c, 180, 136, 280, 180, 0, 0, 140, 90); const d = p.getImageData(0, 0, 140, 90).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]! + d[i + 1]! + d[i + 2]!; sums.push(s / 37800);
        if (++n % 8 === 0) for (const l of atlas.slots) if (l) atlas.known.delete(l); // draw it again
        if (n < 60) requestAnimationFrame(look); else { atlas.draw = draw; done({ sums: sums.slice(5), drawn }); }
      });
    }));
    const by = Math.max(...light.sums) - Math.min(...light.sums); t.diagnostic(`the map was drawn ${light.drawn} times, brightness changed by ${by.toFixed(3)}`);
    assert.ok(light.drawn >= 6); assert.ok(by < 0.05);
  });
  await t.test('many new things at once get their shadows as soon as they are ready', async () => {
    const slow = await page.context().newCDPSession(page); await slow.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const missed = await page.evaluate(() => new Promise<number[]>((done) => {
      const { w, THREE } = globalThis as any, g = (window as any).__genie, atlas = g.shaders.shadows.atlas, draw = atlas.draw.bind(atlas), out: number[] = [];
      atlas.draw = (...x: any[]) => { const n = g.shaders.shadows.missing(); draw(...x); out.push(g.shaders.shadows.missing() - n); };
      for (let i = 0; i < 25; i++) { const o = new THREE.Mesh(new THREE.ConeGeometry(.25, .7, 9), new THREE.MeshPhysicalMaterial({ color: 0xffffff, side: i % 3, flatShading: i % 2 === 0, clearcoat: i % 4 ? 0 : .5, sheen: i % 5 ? 0 : .5 })); o.castShadow = true; o.position.set(i % 5 * .8 - 2, 1.2, 1 - Math.floor(i / 5) * 1.2); w.scene.add(o); }
      let n = 0; requestAnimationFrame(function next() { if (++n < 45) requestAnimationFrame(next); else { atlas.draw = draw; done(out); } });
    }));
    await slow.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    t.diagnostic(`left out of the lamp's map each time it was drawn: ${missed}`); assert.equal(missed.at(-1), 0, 'all within 45 frames, without waiting for the map to grow old');
  });
  assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []);
});
