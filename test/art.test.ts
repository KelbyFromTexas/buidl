// Looks: one choice sets sky, light, colours and finish; things made elsewhere can be brought near it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { LOOKS, ROLES, gradeFilter, lab } from '../engine/art.js';

const make = () => createWorld({ THREE, headless: true, player: { id: 'a', name: 'A' } }) as any;
const lights = (w: any) => { const out: any[] = []; w.scene.traverse((o: any) => { if (o.isLight) out.push(o); }); return out; };
const chroma = (c: THREE.Color) => { const [, a, b] = lab(c); return Math.hypot(a!, b!); };

test('every look can be used, one after the other, without piling up lights', () => {
  const w = make(); assert.throws(() => w.art.color('base'), /Choose a look/);
  for (const name of w.art.looks) {
    const l = w.art.use(name);
    assert.equal(w.art.current, l); assert.equal(lights(w).length, 2, name); assert.equal(w.graphics.get().exposure, l.exposure); assert.equal(w.graphics.preserveArt, true);
    const sun = lights(w).find((o) => o.isDirectionalLight); assert.ok(sun.castShadow && sun.position.y > 5); assert.equal(sun.intensity, l.light.power);
    for (const r of ROLES) assert.equal(w.art.material(r).color.getHex(), LOOKS[name as 'noir'].palette[r]);
    // goal and danger must not be mistaken for each other or for the ground
    const [ground, , , goal, danger] = ROLES.map((r) => lab(new THREE.Color(l.palette[r]))); const far = (a: any, b: any) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    assert.ok(far(goal, danger) > 0.2 && far(ground, goal) > 0.15 && far(ground, danger) > 0.15, `${name} ${[far(goal, danger), far(ground, goal), far(ground, danger)]}`);
  }
  w.art.use(null); assert.equal(w.art.current, null); assert.equal(gradeFilter(w.art.grade), 'none'); assert.equal(w.graphics.get().exposure, 1);
  assert.throws(() => w.art.use('nice'), /storybook/); assert.throws(() => { w.art.use('noir'); w.art.color('ground'); }, /accent/);
});

test('a look can be changed a little, within bounds, and the preset stays as it was', () => {
  const w = make(), l = w.art.use('golden', { palette: { accent: '#3366ff' }, light: { fill: 1.1 }, grade: { contrast: 99, saturation: -3, vignette: NaN }, exposure: 40 });
  assert.equal(l.palette.accent, 0x3366ff); assert.equal(l.light.fill, 1.1); assert.equal(l.light.power, LOOKS.golden.light.power); assert.equal(l.exposure, 4);
  assert.deepEqual([l.grade.contrast, l.grade.saturation, l.grade.vignette], [1.5, 0, LOOKS.golden.grade.vignette]);
  assert.notEqual(LOOKS.golden.palette.accent, 0x3366ff);
  assert.equal(gradeFilter({ contrast: 1.2, saturation: 0.5, brightness: 1, warmth: 0.1, vignette: 0.4 }), 'sepia(0.1) contrast(1.2) saturate(0.5)');
  assert.match(gradeFilter({ contrast: 1, saturation: 1, brightness: 1, warmth: -0.05, vignette: 0 }), /^hue-rotate\(2deg\)$/);
});

test('fitting moves colours toward the look, keeps what is readable, and can be done again', () => {
  const w = make(); w.art.use('overcast');
  const loud = new THREE.MeshStandardMaterial({ color: 0x00ff40, roughness: 0.1 }), glass = new THREE.MeshBasicMaterial({ color: 0xff00ff }), wavy = new THREE.MeshStandardMaterial({ color: 0xffffff, map: new THREE.Texture() });
  w.materials.effect(wavy, 'wind'); const root = new THREE.Group(), of = [loud, glass, wavy, w.art.material('danger')].map((m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(), m); root.add(o); return o; });
  assert.equal(w.art.check(root)[0].color, '#00ff40');
  const before = lab(loud.color); assert.equal(w.art.fit(root, { strength: 0.8 }), 2);
  const now = (of[0]!.material as THREE.MeshStandardMaterial), after = lab(now.color);
  assert.notEqual(now, loud); assert.equal(loud.color.getHex(), 0x00ff40, 'the shared material is not touched');
  assert.ok(chroma(now.color) < chroma(loud.color) * 0.5); assert.ok(Math.abs(after[0]! - before[0]!) < 0.05, 'as light as before'); assert.ok(now.roughness > 0.4);
  assert.equal(of[1]!.material, glass); assert.equal((of[3]!.material as any).color.getHex(), LOOKS.overcast.palette.danger, 'danger stays danger');
  const wind = of[2]!.material as any; assert.notEqual(wind, wavy); assert.equal(wind.gpu.effects[0].name, 'wind', 'a copy still moves in the wind');
  const once = now.color.getHex(); w.art.fit(root, { strength: 0.8 }); assert.equal((of[0]!.material as any).color.getHex(), once, 'fitting twice is fitting once');
  w.art.fit(root, { strength: 0 }); assert.equal((of[0]!.material as any).color.getHex(), 0x00ff40);
  assert.equal(w.art.check(root).length, 1);
});
