// What the card places itself: particles, grass and far land. It must stand where the game's own rules say, and stay there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { frames, openGame } from './render-both.ts';

const HEAD = `import * as THREE from 'three'; export default { setup(w) { w.controller.mode='none'; w.controller.genie=false; Object.assign(globalThis,{w,THREE}); w.graphics.configure({quality:'high'});`;
const MEADOW = `${HEAD} w.kit.sky(); w.kit.terrain({size:80,paths:[[[-20,8],[0,2],[18,10]]]}); w.kit.pond({at:[-9,-4],radius:4}); globalThis.house=w.kit.house({at:[9,-9]}); globalThis.m=w.kit.meadow({density:4,reach:30}); w.camera.position.set(0,3,13);w.camera.lookAt(0,1,-8); } };`;
const LAND = `${HEAD} w.scene.background=new THREE.Color(0xff00ff); w.scene.add(new THREE.HemisphereLight(0xffffff,0xffffff,3)); globalThis.land=w.largeWorld.build({areaSquareMiles:100,seed:7,horizon:4000}); const y=land.heightAt(0,0); w.me.pos.set(0,y,0); w.camera.position.set(0,y+60,0);w.camera.lookAt(900,y-120,-500); } };`;
const SPARKS = `${HEAD} w.scene.background=new THREE.Color(0); globalThis.e=w.fx.emitter('snow',{at:[0,3,0],spread:4,rate:4000,life:2,many:true}); w.camera.position.set(0,2,8);w.camera.lookAt(0,1,0); } };`;

/** Where the tufts stand that were drawn last, in the world. */
const TUFTS = `(async () => {
  const renderer = w.renderer, mesh = m.children.find((o) => o.name === 'Meadow'), n = (await __genie.shaders.meadows.control.drawn())[0];
  const a = new Float32Array(await renderer.getArrayBufferAsync(mesh.instanceMatrix)), X = mesh.matrix.elements[12], Z = mesh.matrix.elements[14], out = [];
  for (let i = 0; i < n; i++) out.push([a[i * 16 + 12] + X, a[i * 16 + 13], a[i * 16 + 14] + Z]);
  return out;
})()`;

test('grass, particles and far land from the card', { timeout: 300_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const real = (errors: string[]) => errors.filter((e) => !/powerPreference/.test(e));

  await t.test('grass stands on the ground, off paths, water and houses, and stays where it is', async () => {
    const { page, errors } = await openGame(browser, MEADOW, 'webgpu', { width: 640, height: 360 });
    await frames(page, 20);
    const first = await page.evaluate(TUFTS) as number[][];
    assert.ok(first.length > 300, `${first.length} tufts`);
    const wrong = await page.evaluate(`(${JSON.stringify(first)}).filter(([x, y, z]) => Math.abs(y + .02 - w.groundAt(x, z)) > .15 || Number.isFinite(w.kit.waterAt(x, z)) || Math.hypot(x - 9, z + 9) < 2)`) as number[][];
    assert.deepEqual(wrong, []);
    assert.ok(first.every(([x, , z]) => Math.hypot(x! - 0, z! - 13) <= 30.1));

    await page.evaluate('w.camera.position.x += 1.5; w.camera.updateMatrixWorld()'); await frames(page, 10);
    const second = await page.evaluate(TUFTS) as number[][], key = ([x, , z]: number[]) => `${Math.round(x! * 50)}:${Math.round(z! * 50)}`, all = new Set(second.map(key));
    const near = first.filter(([x, , z]) => Math.hypot(x!, z! - 5) < 3), kept = near.filter((p) => all.has(key(p))).length;
    assert.ok(near.length > 20 && kept >= near.length * 0.9, `${kept} of ${near.length} stayed`);

    await page.evaluate("w.kit.rock({at:[0,5]}); w.kit.path([[-6,6],[6,6]])"); await frames(page, 90);
    const later = await page.evaluate(TUFTS) as number[][];
    assert.equal(later.filter(([x, , z]) => Math.abs(x!) < 5 && Math.abs(z! - 6) < 0.8).length, 0, 'a new path is bare');

    assert.equal(await page.evaluate('w.meadows.length'), 1);
    await page.evaluate('w.remove(m)'); await frames(page, 10);
    assert.deepEqual(await page.evaluate('[w.meadows.length, __genie.shaders.meadows.meadows]'), [0, 0]);
    assert.equal(await page.evaluate('__genie.shaders.late'), 0);
    assert.deepEqual(real(errors), []);
    await page.close();
  });

  await t.test('without WebGPU a meadow is ordinary grass', async () => {
    const { page, errors } = await openGame(browser, MEADOW, 'webgl', { width: 640, height: 360 });
    await frames(page, 10);
    assert.ok(await page.evaluate('m.children[0].isInstancedMesh && m.children[0].count > 500 && w.meadows.length === 0'));
    assert.deepEqual(real(errors), []);
    await page.close();
  });

  await t.test('far hills are the hills of the world, and no gap shows', async () => {
    const { page, errors } = await openGame(browser, LAND, 'webgpu', { width: 640, height: 360 });
    await page.waitForFunction(() => (globalThis as any).land.stats().pending === 0, undefined, { timeout: 60_000 }); await frames(page, 20);
    const worst = await page.evaluate(`(async () => { let worst = 0; const H = __genie.shaders.horizon;
      for (let k = 0; k < H.rings; k++) { const r = await H.control.read(k); for (let i = 0; i < r.positions.length; i += 4) worst = Math.max(worst, Math.abs(land.heightAt(r.x + r.positions[i], r.z + r.positions[i + 2]) - r.positions[i + 1])); }
      return worst; })()`) as number;
    assert.ok(worst < 0.01, `${worst} m`);
    // looking down: only land, none of the background
    const shot = (await page.screenshot()).toString('base64');
    const holes = await page.evaluate(async (data) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))])), c = new OffscreenCanvas(image.width, image.height), g = c.getContext('2d')!;
      g.drawImage(image, 0, 0); const d = g.getImageData(0, Math.floor(image.height * 0.45), image.width, Math.floor(image.height * 0.3)).data;
      let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i]! > 200 && d[i + 1]! < 60 && d[i + 2]! > 200) n++; return n;
    }, shot);
    assert.equal(holes, 0);
    const far = await page.evaluate('w.camera.far') as number;
    assert.ok(far >= 6000);
    await page.evaluate('land.dispose()'); await frames(page, 10);
    assert.deepEqual(await page.evaluate('[w.horizon, __genie.shaders.horizon.rings, w.camera.far < 6000]'), [null, 0, true]);
    assert.deepEqual(real(errors), []);
    await page.close();
  });

  await t.test('particles fly by themselves and end', async () => {
    const { page, errors } = await openGame(browser, SPARKS, 'webgpu', { width: 640, height: 360 });
    const lit = async () => { const data = (await page.screenshot()).toString('base64'); return page.evaluate(async (d) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))])), c = new OffscreenCanvas(image.width, image.height), g = c.getContext('2d')!;
      g.drawImage(image, 0, 0); const p = g.getImageData(0, 0, image.width, image.height).data; let n = 0; for (let i = 0; i < p.length; i += 4) if (p[i]! > 60) n++; return n;
    }, data); };
    await page.waitForFunction(() => (globalThis as any).w.time > 2.5);
    assert.ok(await page.evaluate('e.object.geometry.instanceCount') as number > 4000);
    const during = await lit();
    await page.evaluate('e.stop()'); await frames(page, 5);
    const after = await lit();
    assert.ok(during > after + 1000, `${during} lit while it snows, ${after} after`);
    assert.equal(await page.evaluate('__genie.shaders.late'), 0);
    assert.deepEqual(real(errors), []);
    await page.close();
  });
});
