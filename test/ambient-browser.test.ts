// Light that does not come straight from a lamp: dark corners, colour from things near by, and baked light probes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels, type Pixels } from './render-both.ts';

const room = (more: string) => `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' });
  w.scene.background = new THREE.Color(0x3060a0);
  const box = (x, y, z, a, b, c, k) => { const o = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), new THREE.MeshStandardMaterial({ color: k, roughness: .9 })); o.position.set(x, y + b / 2, z); o.castShadow = o.receiveShadow = true; w.scene.add(o); return o; };
  box(0, -1, 0, 8, 1, 14, 0xcccccc); box(-4, 0, 0, .3, 4, 14, 0xcc2211); box(4, 0, 0, .3, 4, 14, 0x22aa33); box(0, 0, -5, 8, 4, .3, 0xdddddd);
  globalThis.w = w; w.camera.position.set(0, 2, 6.5); w.camera.lookAt(0, 1.6, -1); ${more} } };`;
const OPEN = room(`w.scene.add(new THREE.HemisphereLight(0xffffff, 0x888888, 2));`);
const CLOSED = room(`box(0, 4, 0, 8, .3, 14, 0xcccccc); globalThis.lamps = [-2, 2].map((x) => w.fx.light({ kind: 'spot', at: [x, 3.8, 0], target: [x * 1.7, 0, -.5], intensity: 90, range: 12 }));
  globalThis.probes = w.fx.probes({ at: [0, 2, 0], size: [8, 4, 10], spacing: 1 });`);
/** Mean colour of a small square; x and y from 0 to 1. */
const at = (p: Pixels, x: number, y: number) => {
  const sum = [0, 0, 0], cx = Math.round(x * p.width), cy = Math.round(y * p.height);
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) for (let c = 0; c < 3; c++) sum[c]! += p.data[((cy + dy) * p.width + cx + dx) * 3 + c]! / 49;
  return sum as [number, number, number];
};
type Game = NonNullable<Awaited<ReturnType<typeof openGame>>>;
const baked = (g: Game) => g.page.waitForFunction(() => { const p = (window as any).__genie.shaders.probes; return p?.points > 0 && p.done === p.points; }, undefined, { timeout: 30_000 });

test('indirect light on WebGPU', { timeout: 120_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const [open, closed, gl] = await Promise.all([openGame(browser, OPEN, 'webgpu'), openGame(browser, CLOSED, 'webgpu'), openGame(browser, CLOSED, 'webgl')]);
  if (await open!.page.evaluate(() => (window as any).__genie.renderer) !== 'webgpu') return t.skip('needs a graphics card');
  const post = async (g: Game, settings: object) => {
    await g.page.evaluate((s) => { (globalThis as any).w.fx.post(s); }, settings);
    // on a busy computer its shaders take longer than the wait below
    if (Object.entries(settings).some(([k, v]) => (k === 'occlusion' || k === 'bounce') && v > 0)) await g.page.waitForFunction(() => (window as any).__genie.graph?.passes.some((p: string) => p.startsWith('ambient')), undefined, { timeout: 20_000 });
    await g.page.waitForTimeout(700); await frames(g.page, 4); return pixels(browser, g.page);
  };

  await t.test('corners get darker, open places and the sky stay as they are', async () => {
    const plain = await pixels(browser, open!.page), dark = await post(open!, { bloom: 0, occlusion: 1 });
    const corner = at(plain, 0.5, 0.605)[0] - at(dark, 0.5, 0.605)[0], middle = at(plain, 0.5, 0.86)[0] - at(dark, 0.5, 0.86)[0];
    t.diagnostic(`corner ${corner.toFixed(1)} darker, open floor ${middle.toFixed(1)}`);
    assert.ok(corner > 5, `corner ${corner}`); assert.ok(Math.abs(middle) < 4, `floor ${middle}`);
    assert.ok(at(plain, 0.5, 0.05).every((c, i) => Math.abs(c - at(dark, 0.5, 0.05)[i]!) < 1.5), 'sky');
    for (let i = 0; i < dark.data.length; i += 3) if (plain.data[i]! + plain.data[i + 1]! + plain.data[i + 2]! > 90) assert.ok(dark.data[i]! + dark.data[i + 1]! + dark.data[i + 2]! > 12, `black pixel ${i / 3}`);
  });
  await t.test('the floor takes the colour of the wall beside it, and off is really off', async () => {
    const dark = await post(open!, { bloom: 0, occlusion: 0, bounce: 0 }), lent = await post(open!, { bloom: 0, bounce: 2 });
    const red = (p: Pixels) => { const [r, g] = at(p, 0.17, 0.86); return r - g; }, green = (p: Pixels) => { const [r, g] = at(p, 0.83, 0.86); return g - r; };
    t.diagnostic(`red ${(red(lent) - red(dark)).toFixed(1)}, green ${(green(lent) - green(dark)).toFixed(1)}`);
    assert.ok(red(lent) - red(dark) > 3); assert.ok(green(lent) - green(dark) > 3);
    const off = await post(open!, { bloom: 0 });
    assert.ok(difference(dark, off).mean < 0.05);
  });
  await t.test('probes light a closed room, follow its lamps, and stop no frame for a shader', async () => {
    await baked(closed!); await closed!.page.waitForTimeout(1500);
    const lit = await pixels(browser, closed!.page), without = await pixels(browser, gl!.page);
    const ceiling = at(lit, 0.5, 0.15), before = at(without, 0.5, 0.15);
    t.diagnostic(`ceiling ${before.map(Math.round)} -> ${ceiling.map(Math.round)}`);
    assert.ok(ceiling[0] > before[0] + 25);
    await closed!.page.evaluate(() => { const g = globalThis as any; for (const l of g.lamps) l.intensity = 0; g.probes.bake(); });
    await frames(closed!.page, 3); await baked(closed!); await frames(closed!.page, 3);
    const out = at(await pixels(browser, closed!.page), 0.5, 0.15);
    assert.ok(out[0] < 6, `lamps out: ${out}`);
    assert.equal(await closed!.page.evaluate(() => (window as any).__genie.shaders.late), 0);
  });
  await t.test('quality can change while effects and probes are on', async () => {
    await closed!.page.evaluate(() => { (globalThis as any).w.fx.post({ bloom: 0.3, occlusion: 1, bounce: 1 }); });
    for (const quality of ['balanced', 'low', 'high']) { await closed!.page.evaluate((q) => { (globalThis as any).w.graphics.configure({ quality: q }); }, quality); await closed!.page.waitForTimeout(500); }
    await frames(closed!.page, 5);
    assert.ok(((await closed!.page.evaluate(() => (window as any).__genie.graph.passes)) as string[]).includes('ambient: gather'));
  });
  await t.test('probes are baked again when the graphics card comes back', async () => {
    await closed!.page.evaluate(() => { const g = globalThis as any; for (const l of g.lamps) l.intensity = 90; });
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send('Browser.crashGpuProcess' as any).catch(() => {});
    await closed!.page.waitForFunction(() => (window as any).__genie.regained >= 1, undefined, { timeout: 20_000 });
    await baked(closed!); await closed!.page.waitForTimeout(1500);
    assert.ok(at(await pixels(browser, closed!.page), 0.5, 0.15)[0] > 25);
  });
  const known = /powerPreference|GPU|graphics|context|device/i; // the crash above is meant to be heard
  assert.deepEqual([open, closed, gl].flatMap((g) => g!.errors).filter((e) => !known.test(e)), []);
  assert.deepEqual([open, closed].flatMap((g) => g!.errors).filter((e) => /Validation/.test(e)), []);
});
