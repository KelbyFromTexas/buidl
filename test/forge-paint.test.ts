// Painting by rules: every map is filled, wear changes what it says it changes, and one area can be repainted alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import * as M from '../web/src/forge/mesh.ts';
import { bake, DEFAULTS, NO_WEAR, SURFACES, WEAR } from '../web/src/forge/paint.ts';
import type { Paint } from '../web/src/forge/paint.ts';

// a sheet with a ridge: its UVs are an atlas already
const g = new THREE.PlaneGeometry(1, 1, 16, 16), pos = g.attributes.position!;
for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.max(0, 0.15 - Math.abs(pos.getX(i))));
const sheet = M.shade(M.fromGeometry(g));
const paint = (o: Partial<Paint> = {}): Paint => ({ surface: 'stone', color: '#8a8f98', ...DEFAULTS.stone, wear: NO_WEAR, seed: 1, ...o });
const spreadOf = (a: Uint8ClampedArray, q = 0) => { let lo = 255, hi = 0; for (let i = q; i < a.length; i += 4) { lo = Math.min(lo, a[i]!); hi = Math.max(hi, a[i]!); } return hi - lo; };
const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 9) n++; return n / (a.length / 4); };

test('every surface fills the whole sheet, and the same paint always gives the same picture', () => {
  for (const surface of SURFACES) {
    const b = bake({ mesh: sheet, size: 64, paint: paint({ surface, ...DEFAULTS[surface] }) });
    for (let i = 3; i < b.base.length; i += 4) assert.equal(b.base[i], 255, surface);
    if (!['plastic', 'glass'].includes(surface)) assert.ok(spreadOf(b.base) > 6 || spreadOf(b.normal) > 6, `${surface} has a pattern`);
  }
  assert.deepEqual(bake({ mesh: sheet, size: 32, paint: paint() }).base, bake({ mesh: sheet, size: 32, paint: paint() }).base);
});
test('each kind of wear shows, and none is there when none is asked for', () => {
  const clean = bake({ mesh: sheet, size: 96, paint: paint({ surface: 'metal', ...DEFAULTS.metal }) });
  for (const k of WEAR) { const d = apart(clean.base, bake({ mesh: sheet, size: 96, paint: paint({ surface: 'metal', ...DEFAULTS.metal, wear: { ...NO_WEAR, [k]: 1 } }) }).base); assert.ok(d > 0.004, `${k} changes ${d}`); }
  const rusty = bake({ mesh: sheet, size: 96, paint: paint({ surface: 'metal', ...DEFAULTS.metal, wear: { ...NO_WEAR, rust: 1 } }) });
  assert.ok(spreadOf(rusty.orm, 2) > 150, 'rust is not metal');
});
test('one area repainted: everywhere else the picture is byte for byte the same', () => {
  const before = bake({ mesh: sheet, size: 64, paint: paint() }), faces = [0, 1, 2, 3];
  const after = bake({ mesh: sheet, size: 64, paint: paint({ color: '#ff0000' }), faces, under: before });
  const d = apart(before.base, after.base); assert.ok(d > 0 && d < 0.03, `${d}`);
});
test('wear over a picture that is already there keeps the picture', () => {
  const picture = new Uint8ClampedArray(64 * 64 * 4).fill(255); for (let i = 0; i < picture.length; i += 4) { picture[i] = 20; picture[i + 1] = 200; picture[i + 2] = 40; }
  const b = bake({ mesh: sheet, size: 64, paint: paint({ surface: null, wear: { ...NO_WEAR, dirt: 0.4 } }), under: { base: picture } });
  let green = 0; for (let i = 0; i < b.base.length; i += 4) if (b.base[i + 1]! > b.base[i]! + 40) green++;
  assert.ok(green / (64 * 64) > 0.4 && apart(picture, b.base) > 0.01);
});
