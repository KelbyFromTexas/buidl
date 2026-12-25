// A session that goes on: things come and go without end, pages come back, and the check for real devices.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { deviceCheck, type DeviceReport } from '../scripts/device-check.ts';
import { frames, openGame, pixels, difference } from './render-both.ts';

let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
before(async () => { try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio', '--js-flags=--expose-gc', '--enable-precise-memory-info'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; } });
after(async () => { await browser?.close(); });
const GAME = `import * as THREE from 'three'; const out = []; export default { setup(w) { globalThis.w = w; w.controller.mode = 'none'; w.controller.genie = false; w.kit.sky(); w.kit.terrain({ size: 60 }); w.camera.position.set(0, 4, 12); w.camera.lookAt(0, 1, 0);
  globalThis.sign = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshStandardMaterial({ color: 0xff3300 })); sign.position.y = 2; w.add(sign); },
  update(w) { if (!globalThis.rain) return; for (let i = 0; i < 6; i++) { const c = new OffscreenCanvas(16, 16); c.getContext('2d').fillRect(0, 0, 16, 16);
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.2), new THREE.MeshStandardMaterial({ map: i ? null : new THREE.CanvasTexture(c) })); m.position.set(i - 3, 1, 4); w.add(m); out.push(m); } while (out.length > 60) w.remove(out.shift()); } };`;

test('thousands of removed things leave neither the card nor the page full', { timeout: 120_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  await Promise.all((['webgl', 'webgpu'] as const).map(async (renderer) => {
    const { page, errors } = await openGame(browser!, GAME, renderer, { width: 320, height: 200 }), ask = (js: string) => page.evaluate(js) as Promise<any>;
    await frames(page, 20); const before = await pixels(browser!, page);
    const now = () => ask('(gc(), gc(), { shapes: w.renderer.info.memory.geometries, pictures: w.renderer.info.memory.textures, heap: performance.memory.usedJSHeapSize / 1048576, freed: __genie.tidy.freed })');
    await ask('sign.removeFromParent(); globalThis.rain = true'); await frames(page, 200); const early = await now(); await frames(page, 500); const late = await now();
    t.diagnostic(`${renderer} ${JSON.stringify([early, late])}`);
    assert.ok(late.freed - early.freed > 4000, 'some 3000 were made in between'); assert.ok(late.shapes < early.shapes + 150 && late.shapes < 600); assert.ok(late.pictures < early.pictures + 60); assert.ok(late.heap < early.heap + 12);
    // the first one was freed long ago; put back it is drawn as before
    await ask('globalThis.rain = false; for (const o of [...w.scene.children]) if (o.geometry?.type === "SphereGeometry" && o.geometry.parameters.radius === 0.2) w.remove(o); w.add(sign); 1'); await frames(page, 20);
    const d = difference(before, await pixels(browser!, page)); assert.ok(d.mean < 1.5, JSON.stringify(d));
    assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []); await page.close();
  }));
});

test('WebGL has its shaders before the first picture', { timeout: 60_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  const warnings: string[] = [], { page } = await openGame(browser, GAME.replace("w.kit.sky();", "w.kit.sky(); w.fx.post({ bloom: 0.3 });"), 'webgl', { width: 320, height: 200 }, (m) => warnings.push(m));
  const programs = () => page.evaluate('w.renderer.info.programs.map((p) => p.cacheKey)') as Promise<string[]>;
  await frames(page, 2); const first = await programs(); await frames(page, 40); const later = await programs();
  assert.ok(first.length > 3); assert.deepEqual(later.filter((k) => !first.includes(k)), [], 'and they are the right ones'); assert.deepEqual(warnings.filter((m) => /not prepared/.test(m)), []); await page.close();
});

test('the check for real devices plays its scenes and reports', { timeout: 120_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  const got: DeviceReport[] = []; let end = () => {}; const all = new Promise<void>((done) => { end = done; });
  const check = await deviceCheck({ port: 0, each: 2, last: 3, scenes: ['simple', 'underground', 'long play'], onReport: (r) => { got.push(r); if (got.length === 3) end(); } });
  try {
    const page = await browser.newPage(); const base = `http://localhost:${check.port}`; await page.goto(base); await all;
    assert.deepEqual(got.map((r) => [r.scene, r.ok, r.errors]), [['simple', true, []], ['underground', true, []], ['long play', true, []]]); assert.ok(got.every((r) => r.frames > 5 && r.middleMs > 0 && r.readyMs > 0));
    assert.notEqual(got[0]!.memory[0]!.geometries, got[1]!.memory[0]!.geometries, 'each its own scene');
    for (const p of ['/assets/' + '0'.repeat(32) + '.glb', '/engine/../package.json', '/engine/..%2fpackage.json', '/data/genie.sqlite', '/package.json']) assert.equal((await fetch(base + p)).status, 404, p);
    assert.equal((await fetch(base + '/assets/report', { method: 'POST', body: 'x'.repeat(50_000) })).status, 400); assert.equal(got.length, 3);
    await page.close();
  } finally { await check.close(); }
});
