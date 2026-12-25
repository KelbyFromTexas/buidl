// The same look on a strong and a weak device and with both renderers; the words over the picture are left alone.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { gradeFilter } from '../engine/art.js';
import { warmthMatrix } from '../engine/grade.js';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
before(async () => { try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; } });
after(async () => { await browser?.close(); });
const GAME = `import * as THREE from 'three'; export default { setup(w) { globalThis.w = w; w.controller.mode = 'none'; w.controller.genie = false; w.art.use('golden');
  w.add(new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), w.art.material('base'))).receiveShadow = true;
  ['secondary', 'accent', 'goal', 'danger'].forEach((r, i) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), w.art.material(r)); m.position.set(i * 2.2 - 3.3, 0.7, 0); m.castShadow = m.receiveShadow = true; w.add(m); });
  w.camera.position.set(0, 3, 9); w.camera.lookAt(0, 0.8, 0); } };`;

test('a look is the same picture on every quality and renderer', { timeout: 120_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  const made = await Promise.all((['webgl', 'webgpu'] as const).map(async (renderer) => {
    const { page, errors } = await openGame(browser!, GAME, renderer), out: Record<string, any> = {};
    await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForFunction(() => (globalThis as any).w.graphics.reducedMotion);
    for (const look of ['golden', 'noir']) for (const q of ['high', 'low']) {
      await page.evaluate(`w.art.use('${look}'); w.graphics.configure({ quality: '${q}' }); 1`); await frames(page, 30); out[look + q] = await pixels(browser!, page);
      assert.equal(await page.evaluate('w.graphics.get().shadows'), true, 'shadows belong to the look');
    }
    assert.match(await page.evaluate("getComputedStyle(document.getElementById('view')).filter"), /^none$/, 'the card does it, see engine/grade.js');
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('hud')).filter"), 'none');
    assert.equal(await page.evaluate("!!(document.getElementById('vignette').compareDocumentPosition(document.getElementById('hud')) & 4)"), true, 'the dark edge is under the words');
    await page.evaluate('w.art.use(null); 1'); await frames(page, 5); assert.equal(await page.evaluate("getComputedStyle(document.getElementById('view')).filter"), 'none');
    assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []); await page.close(); return out;
  }));
  const strong = made[0]!;
  for (const look of ['golden', 'noir']) {
    for (const [name, other] of [['webgl low', made[0]![look + 'low']], ['webgpu high', made[1]![look + 'high']], ['webgpu low', made[1]![look + 'low']]] as const) {
      const d = difference(strong[look + 'high'], other); t.diagnostic(`${look} ${name} ${JSON.stringify(d)}`); assert.ok(d.mean < 3 && d.far < 0.03, `${look} ${name} ${JSON.stringify(d)}`);
    }
  }
  assert.ok(difference(strong.goldenhigh, strong.noirhigh).mean > 40, 'and two looks are two pictures');
});

test('the sums done on the card are those of the browser', { timeout: 60_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  const grades = [{ warmth: 0.08, brightness: 1, contrast: 1.06, saturation: 1.08 }, { warmth: 0, brightness: 1.2, contrast: 1.22, saturation: 0.35 }, { warmth: -0.8, brightness: 0.9, contrast: 0.8, saturation: 1.4 }];
  const colours = Array.from({ length: 27 }, (_, i) => [i % 3, Math.floor(i / 3) % 3, Math.floor(i / 9)].map((n) => n * 110 + 15)), page = await browser.newPage();
  const theirs = await page.evaluate(({ filters, colours }) => filters.map((filter) => colours.map((c) => {
    const x = Object.assign(document.createElement('canvas'), { width: 4, height: 4 }).getContext('2d')!; x.filter = filter; x.fillStyle = `rgb(${c})`; x.fillRect(0, 0, 4, 4); return [...x.getImageData(1, 1, 1, 1).data].slice(0, 3);
  })), { filters: grades.map((g) => gradeFilter(g)), colours });
  await page.close();
  const fit = (n: number) => Math.min(1, Math.max(0, n)); let most = 0;
  grades.forEach((g, i) => colours.forEach((colour, j) => {
    const m = warmthMatrix(g.warmth), from = colour.map((n) => n / 255);
    let c = [0, 3, 6].map((r) => fit(m[r]! * from[0]! + m[r + 1]! * from[1]! + m[r + 2]! * from[2]!)); c = c.map((n) => fit(n * g.brightness)); c = c.map((n) => fit((n - 0.5) * g.contrast + 0.5));
    const grey = 0.213 * c[0]! + 0.715 * c[1]! + 0.072 * c[2]!; c.forEach((n, k) => { most = Math.max(most, Math.abs(fit(grey + (n - grey) * g.saturation) * 255 - theirs[i]![j]![k]!)); });
  }));
  t.diagnostic(`largest difference ${most.toFixed(2)} of 255`); assert.ok(most <= 3);
});
