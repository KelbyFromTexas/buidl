import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { bytesOf, createRenderGraph, planGraph } from '../engine/render-graph.js';
import { launch } from '../genie/test-game.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const pass = (name: string, reads: string[], writes: object, extra = {}) => ({ name, reads, writes, run() {}, ...extra });
const names = (p: any) => p.order.map((x: any) => x.name);

test('the plan orders passes by what they need and drops those nobody needs', () => {
  const plan = planGraph([pass('finish', ['light', 'scene'], { screen: {} }), pass('unused', ['scene'], { extra: {} }),
    pass('light', ['scene'], { light: {} }), pass('scene', [], { scene: {} })]);
  assert.deepEqual(names(plan), ['scene', 'light', 'finish']);
  assert.deepEqual(plan.dropped, ['unused']);
});

test('pictures share a texture only when they are the same kind and never needed together', () => {
  const plan = planGraph([pass('a', [], { a: {} }), pass('b', ['a'], { b: {} }), pass('c', ['b'], { c: {} }), pass('d', ['c'], { d: { scale: 0.5 } }), pass('e', ['d', 'c'], { screen: {} })]);
  assert.equal(plan.slotOf.get('c'), plan.slotOf.get('a'));
  assert.notEqual(plan.slotOf.get('b'), plan.slotOf.get('a'), 'b is drawn from a');
  assert.equal(plan.slots.length, 3);
  // whatever the graph, no pass may read or keep a texture that has been drawn over
  let s = 5; const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 200; n++) {
    const list: any[] = [];
    for (let i = 0; i < 12; i++) list.push(pass('p' + i, list.map((_, k) => 'x' + k).filter(() => rand() < 0.3), { ['x' + i]: { scale: rand() < 0.5 ? 1 : 0.5 } }, { every: rand() < 0.1 ? 3 : 1 }));
    list.push(pass('end', ['x11', 'x5@last', 'x3'], { screen: {} }));
    const p = planGraph(list), holds = new Map();
    for (const x of p.order) {
      for (const r of x.reads.filter((r: string) => !r.endsWith('@last'))) assert.equal(holds.get(p.slotOf.get(r)), r);
      for (const w of Object.keys(x.writes)) if (w !== 'screen') holds.set(p.slotOf.get(w), w);
    }
    for (const x of p.order) if (x.every > 1) assert.equal(p.slotOf.get(Object.keys(x.writes)[0]!).holds.length, 1);
    assert.equal(p.slotOf.get('x5').holds.length, 1);
  }
});

test('mistakes are named', () => {
  assert.throws(() => planGraph([pass('a', ['ghost'], { screen: {} })]), /reads "ghost"/);
  assert.throws(() => planGraph([pass('a', ['y'], { x: {} }), pass('b', ['x'], { y: {} }), pass('c', ['x'], { screen: {} })]), /wait for each other/);
  assert.throws(() => planGraph([pass('a', [], { x: {} }), pass('b', [], { x: {} }), pass('c', ['x'], { screen: {} })]), /written by both/);
  assert.throws(() => planGraph([]), /No pass writes/);
});

test('running: the frame before, slower passes, resizing and changed plans', () => {
  let size = [100, 50], bound: any = null; const log: string[] = [];
  const renderer: any = { autoClear: false, getDrawingBufferSize: (v: any) => v.set(...size), getRenderTarget: () => bound, setRenderTarget: (t: any) => { bound = t; } };
  const graph = createRenderGraph({ THREE: THREE as any, renderer });
  let drawn: any = null, seen: any = null;
  const passes = (more = false) => [
    { name: 'slow', reads: [], writes: { slow: { scale: 0.1 } }, every: 4, run: () => log.push('slow') },
    { name: 'now', reads: ['now@last', 'slow'], writes: { now: {} }, run: (f: any) => { seen = f.read('now@last'); drawn = f.target.texture; assert.notEqual(seen, drawn); } },
    ...(more ? [{ name: 'more', reads: ['now'], writes: { more: {} }, run() {} }] : []),
    { name: 'end', reads: [more ? 'more' : 'now'], writes: { screen: {} }, run: (f: any) => assert.equal(f.target, null) }];
  graph.set(passes()); graph.render();
  assert.equal(seen.image.width, 1, 'black before the first frame');
  const first = drawn; graph.render(); assert.equal(seen, first); assert.equal(drawn.image.width, 100);
  for (let i = 0; i < 7; i++) graph.render();
  assert.equal(log.length, 3, 'at once, then each fourth frame');
  assert.deepEqual([bound, renderer.autoClear], [null, false], 'the renderer is left as it was');
  const kept = new Set([seen, drawn]); graph.set(passes(true)); graph.render(); assert.ok(kept.has(drawn), 'textures outlive a change of plan');
  size = [40, 20]; graph.render(); assert.equal(drawn.image.width, 40); assert.equal(seen.image.width, 1);
  assert.equal(graph.stats().bytes, bytesOf({ scale: 1, type: 'half', samples: 0, count: 1 }, 40, 20) * 3 + 4 * 2 * 8);
  graph.dispose();
});

test('glow through the graph looks like glow in WebGL', { timeout: 120_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launch>>;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const code = `import * as THREE from 'three'; export default { setup(w) {
    w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); w.fx.post({ bloom: .6, threshold: .7 });
    w.sky(0x101828, 0x504058); w.camera.position.set(0, 3, 9); w.camera.lookAt(0, 1, 0);
    [0xff6220, 0x30a0ff, 0x60ff70].forEach((c, i) => { const o = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), new THREE.MeshStandardMaterial({ color: 0x222222, emissive: c, emissiveIntensity: 3 })); o.position.set(i * 3 - 3, 1, 0); o.rotation.y = i; w.scene.add(o); });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ color: 0x556677 })); floor.rotation.x = -Math.PI / 2; w.scene.add(floor);
  } };`;
  const shots = await Promise.all((['webgl', 'webgpu'] as const).map(async (r) => {
    const { page, errors } = await openGame(browser, code, r);
    await page.waitForFunction(() => (window as any).__genie.calls > 8, undefined, { timeout: 30_000 });
    await frames(page, 4);
    if (process.env.KEEP_SHOTS) await page.screenshot({ path: `${process.env.KEEP_SHOTS}/glow-${r}.png` });
    if (r === 'webgpu') {
      const g = await page.evaluate(() => (window as any).__genie.graph);
      t.diagnostic(JSON.stringify(g));
      assert.equal(g.passes[0], 'scene'); assert.equal(g.passes.at(-1), 'smooth edges'); assert.ok(g.bytes < g.apart);
      await page.evaluate(() => (window as any).__genie.world.graphics.configure({ quality: 'balanced' }));
      await page.waitForFunction(() => { const x = (window as any).__genie.graph; return x.passes.at(-1) === 'finish with glow'; });
      await page.evaluate(() => (window as any).__genie.world.graphics.configure({ quality: 'high' }));
      await page.setViewportSize({ width: 300, height: 200 }); await frames(page, 4);
      await page.setViewportSize({ width: 480, height: 270 }); await frames(page, 4);
    }
    const shot = await pixels(browser, page);
    assert.deepEqual([...errors, ...await page.evaluate(() => (window as any).__genie.errors)], []);
    return shot;
  }));
  const d = difference(shots[0]!, shots[1]!);
  t.diagnostic(JSON.stringify(d));
  assert.ok(d.mean < 2.5, `mean difference ${d.mean}`); assert.ok(d.far < 0.02, `${d.far}`);
});
