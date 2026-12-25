import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { EFFECTS, createMaterials, describe } from '../engine/materials.js';
import { launch } from '../genie/test-game.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const shaderOf = () => ({
  uniforms: {} as any,
  vertexShader: '#include <beginnormal_vertex>\n#include <begin_vertex>',
  fragmentShader: '#include <color_fragment>\n#include <normal_fragment_begin>\n#include <emissivemap_fragment>',
});

test('every effect has a recipe for both renderers', async () => {
  (globalThis as any).self ??= globalThis;
  // @ts-ignore plain JavaScript
  const { RECIPES } = await import('../engine/webgpu.js');
  assert.deepEqual(Object.keys(RECIPES).sort(), Object.keys(EFFECTS).sort());
  for (const [name, e] of Object.entries<any>(EFFECTS)) assert.ok(e.whole || typeof e.glsl === 'function', name);
});

test('effects combine on one material, with bounded values that can change while playing', () => {
  const world: any = { THREE, time: 3, graphics: { reducedMotion: false }, scene: new THREE.Scene() };
  const m = createMaterials(world), material = new THREE.MeshStandardMaterial();
  const wave = m.effect(material, 'wave', { height: 99, length: 5, nonsense: 1 }), rim = m.effect(material, 'rim', { color: 0xff0000 });
  assert.equal(wave.get('height'), 10);
  rim.set({ strength: 2.5, power: NaN });
  assert.deepEqual([rim.get('strength'), rim.get('power')], [2.5, 3]);
  const shader = shaderOf();
  material.onBeforeCompile(shader as any, null as any);
  assert.match(shader.vertexShader, /transformed \+= normal \* pumpWave/);
  assert.match(shader.fragmentShader, /totalEmissiveRadiance \+= rimColor/);
  assert.equal(shader.uniforms.waveTime.value, 3);
  world.time = 9; world.graphics.reducedMotion = true;
  assert.equal(shader.uniforms.waveTime.value, 3, 'reduced motion holds the surface still');
  assert.notEqual(material.customProgramCacheKey(), new THREE.MeshStandardMaterial().customProgramCacheKey());
  assert.throws(() => m.effect(material, 'rim'), /already/);
  assert.throws(() => m.effect(new THREE.MeshBasicMaterial(), 'rim'), /lit material/);
  for (const bad of ['outline', '__proto__', 'nope']) assert.throws(() => m.effect(new THREE.MeshStandardMaterial(), bad), /Unknown effect/);
});

test('check() names what one renderer could not draw, and accepts what is described', () => {
  const world: any = { THREE, time: 0, scene: new THREE.Scene() }, m = createMaterials(world);
  const mesh = (material: THREE.Material, name: string) => { const o = new THREE.Mesh(new THREE.BoxGeometry(), material); o.name = name; world.scene.add(o); };
  mesh(new THREE.MeshStandardMaterial(), 'plain');
  mesh(m.effect(new THREE.MeshStandardMaterial(), 'dissolve').material, 'described');
  mesh(describe(new THREE.ShaderMaterial(), 'halo'), 'engine');
  assert.deepEqual(m.check(), []);
  mesh(new THREE.ShaderMaterial(), 'raw');
  const patched = new THREE.MeshStandardMaterial(); patched.onBeforeCompile = () => {};
  mesh(patched, 'patched');
  world.scene.add(new THREE.Points(new THREE.BoxGeometry()));
  assert.deepEqual(m.check().map((x: any) => x.where), ['raw', 'patched', 'Points']);
});

test('the effects for games look the same in WebGL and WebGPU', { timeout: 120_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launch>>;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const code = `import * as THREE from 'three'; export default { setup(w) {
    w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' });
    w.scene.background = new THREE.Color(0x203040); w.camera.position.set(0, 3, 8); w.camera.lookAt(0, 0.6, 0);
    const put = (x, geometry, color, ...effects) => { const material = new THREE.MeshStandardMaterial({ color, roughness: .6 });
      for (const [name, o] of effects) w.materials.effect(material, name, o);
      const o = new THREE.Mesh(geometry, material); o.position.set(x, .8, 0); w.scene.add(o); return o; };
    const sea = put(0, new THREE.PlaneGeometry(16, 10, 160, 100), 0x3377aa, ['wave', { height: .25, length: 4, speed: 0 }]); sea.rotation.x = -Math.PI / 2; sea.position.y = -.6;
    put(-3, new THREE.SphereGeometry(.9, 48, 32), 0x884422, ['rim', { color: 0x66ccff, strength: 2 }]);
    put(-1, new THREE.IcosahedronGeometry(.9, 5), 0x55aa55, ['dissolve', { amount: .45, scale: 5 }]);
    put(1, new THREE.CylinderGeometry(.2, .3, 2, 16, 24), 0xccaa33, ['wind', { strength: .4, speed: 0 }]);
    put(3, new THREE.SphereGeometry(.9, 64, 48), 0xaa3355, ['wave', { height: .12, length: 1.2, speed: 0 }], ['rim', { color: 0xffffff, strength: 1 }], ['dissolve', { amount: .3 }]);
  } };`;
  const shots = await Promise.all((['webgl', 'webgpu'] as const).map(async (r) => {
    const { page, errors } = await openGame(browser, code, r);
    await frames(page);
    const shot = await pixels(browser, page);
    if (process.env.KEEP_SHOTS) await page.screenshot({ path: `${process.env.KEEP_SHOTS}/effects-${r}.png` });
    assert.deepEqual(errors, []);
    return shot;
  }));
  const d = difference(shots[0]!, shots[1]!);
  t.diagnostic(JSON.stringify(d));
  assert.ok(d.mean < 2, `mean difference ${d.mean}`); assert.ok(d.far < 0.01, `${d.far * 100}% of pixels differ clearly`);
});

const LAND = (fog: string) => `import * as THREE from 'three'; export default { setup(w) {
  w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' });
  w.kit.sky(); w.kit.terrain({ size: 60, hills: 1, woods: true }); w.scene.fog = ${fog};
  w.kit.grass({ count: 300, area: 9 }); w.kit.flowers({ count: 40, area: 8 }); w.kit.pond({ at: [-5, -4], radius: 3 });
  w.fx.water({ at: [7, .8, -8], size: 12, wave: .3 }); w.fx.water({ at: [-9, 1, -16], size: 14, wave: .2, realistic: true });
  const smoke = w.fx.emitter('smoke', { at: [2, 1, -3], rate: 40 }), before = w.camera;
  w.onFrame(() => { w.camera.position.set(0, 4.2, 9); w.camera.lookAt(0, .5, -4); });
  let held = false; globalThis.hold = () => { if (held) return; held = true; Object.defineProperty(w, 'time', { get: () => 2.5, set() {} }); };
} };`;

test('terrain, grass, flowers, water, particles and both kinds of fog match in WebGL and WebGPU', { timeout: 150_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launch>>;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  for (const [name, fog] of [['range', 'new THREE.Fog(0xb8c8d8, 6, 40)'], ['density', 'new THREE.FogExp2(0x9fb0a0, 0.035)']]) {
    const shots = await Promise.all((['webgl', 'webgpu'] as const).map(async (r) => {
      const { page, errors } = await openGame(browser, LAND(fog!), r);
      await page.waitForFunction(() => (window as any).__genie.world.time > 1.5);
      await page.evaluate(() => (globalThis as any).hold());
      await frames(page, 4);
      const shot = await pixels(browser, page);
      if (process.env.KEEP_SHOTS) await page.screenshot({ path: `${process.env.KEEP_SHOTS}/land-${name}-${r}.png` });
      await page.close();
      assert.deepEqual(errors, []);
      return shot;
    }));
    const d = difference(shots[0]!, shots[1]!);
    t.diagnostic(name + ' ' + JSON.stringify(d));
    assert.ok(d.mean < 2.5, `mean difference ${d.mean}`); assert.ok(d.far < 0.02, `${d.far * 100}% of pixels differ clearly`);
  }
});
