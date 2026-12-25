// Glow finishes the picture, and the genie is drawn over it: neither may cost the other.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { frames, openGame, pixels, type Pixels } from './render-both.ts';

const game = (glow: string) => `export default { setup(w) { globalThis.w = w; w.kit.sky(); w.kit.terrain({ hills: 0 });
  globalThis.box = new w.THREE.Mesh(new w.THREE.BoxGeometry(3, 3, 3), new w.THREE.MeshBasicMaterial({ color: '#f00' })); box.position.set(-5, 2, -8); w.scene.add(box); ${glow} } };`;
const average = (p: Pixels) => [0, 1, 2].map((c) => { let n = 0; for (let i = c; i < p.data.length; i += 3) n += p.data[i]!; return n / (p.data.length / 3); });
const apart = (a: Pixels, b: Pixels) => { const x = average(a), y = average(b); return Math.max(...x.map((v, i) => Math.abs(v - y[i]!))); };
const count = (p: Pixels, is: (r: number, g: number, b: number) => boolean) => { let n = 0; for (let i = 0; i < p.data.length; i += 3) if (is(p.data[i]!, p.data[i + 1]!, p.data[i + 2]!)) n++; return n; };
const changed = (a: Pixels, b: Pixels) => { let n = 0; for (let i = 0; i < a.data.length; i += 3) if (Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!) > 90) n++; return n; };

test('with glow the picture is right, keeps moving, and has the genie in it, on both renderers', { timeout: 120_000 }, async (t) => {
  const browser = await launchChrome({ args: ['--mute-audio', '--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const seen: Pixels[] = [];
  for (const renderer of ['webgl', 'webgpu'] as const) {
    const [glow, late] = await Promise.all(['w.fx.post({ bloom: 0.3 });', ''].map((g) => openGame(browser, game(g), renderer)));
    if (renderer === 'webgpu' && await glow!.page.evaluate('__genie.renderer') !== 'webgpu') return t.skip('no WebGPU here');
    await late!.page.evaluate('w.fx.post({ bloom: 0.3 })');
    await late!.page.waitForFunction((gpu) => !gpu || (window as any).__genie.graph?.passes.length > 5, renderer === 'webgpu');
    await Promise.all([glow!, late!].map((g) => frames(g.page, 90)));
    seen.push(await pixels(browser, glow!.page));
    assert.ok(apart(seen[0]!, seen.at(-1)!) < 5, `${renderer}: ${average(seen.at(-1)!)}, WebGL: ${average(seen[0]!)}`);
    for (const [name, g] of [['from the start', glow!], ['switched on later', late!]] as const) {
      await g.page.evaluate("box.material.color.set('#00f')"); await frames(g.page, 20);
      const blue = count(await pixels(browser, g.page), (r, green, bl) => bl > 200 && r < 90 && green < 90);
      assert.ok(blue > 100, `${renderer}, ${name}: the box turned blue (${blue} pixels)`);
      // the player breathes too, so what moves without her is measured first
      const most = async (first: Pixels) => { let n = 0; for (let i = 0; i < 5; i++) { await frames(g.page, 25); n = Math.max(n, changed(first, await pixels(browser, g.page))); } return n; };
      await g.page.evaluate('w.controller.genie = false'); await frames(g.page, 5); const gone = await pixels(browser, g.page), still = await most(gone);
      await g.page.evaluate('w.controller.genie = true'); const there = await most(gone);
      assert.ok(there > still * 1.5 + 150, `${renderer}, ${name}: the genie is there (${there} pixels, ${still} without her)`);
      assert.deepEqual(g.errors, []);
    }
    await Promise.all([glow!, late!].map((g) => g.page.close()));
  }
});
