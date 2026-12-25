// The profiler on a real frame: which passes it finds, whom it blames for a long frame, and that it leaves nothing behind.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { frames, openGame } from './render-both.ts';

let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
before(async () => { try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; } });
after(async () => { await browser?.close(); });
const GAME = `export default { setup(w) { globalThis.w = w; w.graphics.configure({ quality: 'high' }); w.controller.mode = 'none'; w.kit.sky(); w.kit.terrain({ size: 100 });
  w.building.build({ style: 'cottage', at: [-7, -7], seed: 3 }); w.fx.post({ bloom: 0.4, occlusion: 0.5 }); w.camera.position.set(3, 3.4, 9); w.camera.lookAt(-0.5, 1.6, -4); globalThis.box = w.kit.box?.({ at: [0, 1, 0] }) ?? null; if (!box) { globalThis.box = new w.THREE.Mesh(new w.THREE.BoxGeometry(), new w.THREE.MeshStandardMaterial()); w.add(box); } box.castShadow = true; },
  update(w) { box.position.set(Math.sin(w.time * 3), 1, 0); const t = performance.now(); while (performance.now() - t < (globalThis.burn ?? 0)); globalThis.burn = 0; } };`;

test('where the time of a frame goes', { timeout: 120_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  await Promise.all((['webgl', 'webgpu'] as const).map(async (renderer) => {
    const { page, errors } = await openGame(browser!, GAME, renderer, { width: 640, height: 400 });
    const ask = (js: string) => page.evaluate(js) as Promise<any>;
    assert.equal(await ask('__genie.profiler.on || !!w.timing'), false, 'off until asked');
    await frames(page, 30); await ask('__genie.profiler.set(true)'); await frames(page, 40); await ask('globalThis.burn = 120'); await frames(page, 30);
    const r = await ask('__genie.profiler.report(w.scene)'); t.diagnostic(`${renderer} ${JSON.stringify({ gpu: r.gpu, total: r.gpuTotal, cpu: r.cpu })}`);
    assert.ok(r.long.some((l: any) => l.part === 'game code' && l.partMs >= 115), JSON.stringify(r.long)); assert.ok(r.cpu.drawing > 0 && r.frame.count > 40);
    if (r.gpu) { // a software card may not be timed
      for (const pass of ['scene', 'glow', 'finish', ...(renderer === 'webgpu' ? ['shadows', 'ambient'] : [])]) assert.ok(pass in r.gpu, `${pass} in ${Object.keys(r.gpu)}`);
      assert.ok(r.gpuTotal > 0 && r.gpuTotal <= Object.values(r.gpu as Record<string, number>).reduce((a, b) => a + b, 0) + 0.2);
    }
    assert.equal(r.memory.exact, renderer === 'webgpu'); assert.ok(r.memory.total > 1e6 && r.memory.largest.length === 6);
    await ask('__genie.profiler.set(false)'); await frames(page, 10);
    assert.equal(await ask('__genie.profiler.report()'), null); assert.equal(await ask("w.timing === null && !Object.hasOwn(w.renderer?.backend ?? {}, 'initTimestampQuery')"), true);
    assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []); await page.close();
  }));
});
