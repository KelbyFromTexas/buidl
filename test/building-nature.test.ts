// Materials for buildings and land, houses one can walk through, and plants that stay where they were.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { outdoorKinds, outdoorTile } from '../engine/outdoor-surfaces.js';
import { createWorld } from '../engine/runtime.js';

const make = () => createWorld({ THREE, headless: true, seed: 91 }) as any;
function walk(w: any, key: string, seconds: number) {
  w.input.keyDown(key); for (let i = 0; i < Math.round(seconds * 60); i++) w.step({}, 1 / 60);
  w.input.keyUp(key); for (let i = 0; i < 8; i++) w.step({}, 1 / 60);
}
const put = (w: any, x: number, y: number, z: number) => { w.me.pos.set(x, y, z); w.me.vel.set(0, 0, 0); w.me.onGround = true; };

test('tiles meet at their edges and hold sensible values', () => {
  const N = 256;
  for (const kind of outdoorKinds.slice(0, -4)) {
    const { albedo, normal, orm } = outdoorTile(kind, undefined) as Record<string, Uint8Array>;
    // the step over the edge is like the steps inside
    const jump = (a: number, b: number) => { let s = 0; for (let y = 0; y < N; y++) for (let c = 0; c < 3; c++) s += Math.abs(albedo[(y * N + a) * 4 + c]! - albedo[(y * N + b) * 4 + c]!); return s; };
    const rise = (a: number, b: number) => { let s = 0; for (let x = 0; x < N * 4; x++) s += Math.abs(albedo[a * N * 4 + x]! - albedo[b * N * 4 + x]!); return s; };
    const inside = (f: (a: number, b: number) => number) => Math.max(...Array.from({ length: N - 1 }, (_, i) => f(i, i + 1)));
    assert.ok(jump(N - 1, 0) <= inside(jump) * 1.05 + 1 && rise(N - 1, 0) <= inside(rise) * 1.05 + 1, kind);
    let mean = 0, up = 255; for (let i = 0; i < albedo.length; i += 4) { mean += (albedo[i]! + albedo[i + 1]! + albedo[i + 2]!) / 3; up = Math.min(up, normal[i + 2]!); assert.equal(orm![i + 2], 0); }
    mean /= N * N; assert.ok(mean > 35 && mean < 248 && up >= 128, `${kind} ${mean} ${up}`);
  }
});

test('materials share pictures, know metres and refuse nonsense', () => {
  const w = make(), a = w.surfaces.material('brick', { meters: [4, 3] }), b = w.surfaces.material('brick', { meters: [4, 3], color: 0xff0000 });
  assert.equal(a.map, b.map); assert.notEqual(a, b); assert.deepEqual(a.map.repeat.toArray(), [4, 3]);
  assert.deepEqual(w.surfaces.material('rock', { meters: 6 }).map.repeat.toArray(), [2, 2]);
  assert.equal(w.surfaces.material('gold').metalness, 1); assert.ok(w.surfaces.material('glass').transparent);
  assert.equal(new Set(w.surfaces.kinds).size, w.surfaces.kinds.length);
  for (const k of w.surfaces.kinds) assert.ok(w.surfaces.material(k, { detail: false }).isMeshStandardMaterial, k);
  assert.throws(() => w.surfaces.material('cheese'), /Unknown surface/);
});

test('every style builds, the same way each time, and cleans up after itself', () => {
  const w = make(), other = make();
  for (const style of w.building.styles) for (const turn of [0, 1, 2, 3]) {
    const once = w.building.build({ style, at: [40, -20], turn, seed: 9 });
    const picture = once.root.children.filter((m: any) => m.geometry && m.visible).map((m: any) => [m.name, ...m.geometry.attributes.position.array.slice(0, 90)].join());
    assert.equal(w.solids.size, once.stats.solids); assert.ok(once.stats.triangles < 30_000 && once.stats.draws <= 26, JSON.stringify([style, once.stats]));
    once.root.traverse((m: any) => { if (m.geometry && m.visible) for (const v of m.geometry.attributes.position.array) assert.ok(Number.isFinite(v)); });
    const f = once.footprint; assert.ok(once.contains(once.door.inside.x, once.door.inside.z) && !once.contains(once.door.outside.x, once.door.outside.z));
    for (const r of once.rooms) assert.ok(Math.abs(r.x - f.x) + r.w / 2 <= f.w / 2 && Math.abs(r.z - f.z) + r.d / 2 <= f.d / 2, style);
    w.remove(once.root); once.remove(); assert.equal(w.solids.size, 0);
    const again = w.building.build({ style, at: [40, -20], turn, seed: 9 });
    assert.deepEqual(again.root.children.filter((m: any) => m.geometry && m.visible).map((m: any) => [m.name, ...m.geometry.attributes.position.array.slice(0, 90)].join()), picture); again.remove();
  }
  assert.equal(w.rand(), other.rand(), 'the chance of the game is left alone');
  for (const bad of [{ style: 'castle' }, { size: [2, 2] }, { turn: 0.5 }, { floors: 2.5 }, { walls: 'cheese' }, { at: [NaN, 0] }]) assert.throws(() => w.building.build(bad), RangeError);
  assert.equal(w.solids.size, 0);
});

test('one walks in by the door, not through walls, and up the stairs to the next floors', () => {
  const w = make(); w.controller.mode = 'top'; w.controller.speed = 3; w.ground(() => 0);
  const h = w.building.build({ style: 'townhouse', at: [0, 0], floors: 3, furnish: true }), { outside, inside } = h.door;
  put(w, outside.x, 0, outside.z + 1); walk(w, 'KeyW', 1.6);
  assert.ok(h.contains(w.me.pos.x, w.me.pos.z) && Math.abs(w.me.pos.y - inside.y) < 0.02, w.me.pos.toArray().join());
  put(w, outside.x + 2.4, 0, outside.z + 1); walk(w, 'KeyW', 3); assert.ok(w.me.pos.z > h.footprint.d / 2, 'a window is not a door');
  const hall = h.rooms[0], stair = hall.x - hall.w / 2 - 0.55;
  for (const floor of [1, 2]) {
    const from = h.rooms.find((r: any) => r.floor === floor - 1).y;
    put(w, stair, from, h.footprint.d / 2 - 0.75); walk(w, 'KeyW', 2.55);
    assert.ok(Math.abs(w.me.pos.y - (from + 3)) < 0.02, `floor ${floor}: ${w.me.pos.toArray()}`);
    walk(w, 'KeyD', 0.7); assert.ok(w.me.pos.x > stair + 1 && Math.abs(w.me.pos.y - (from + 3)) < 0.02, 'and off the stairs');
  }
  put(w, hall.x, h.rooms.at(-1).y, 0); walk(w, 'KeyA', 2); assert.ok(Math.abs(w.me.pos.y - h.rooms.at(-1).y) < 0.02, 'the rail keeps one from falling down the stairs');
});

test('every room can be reached from the front door', () => {
  const w = make();
  for (const o of [{ style: 'cottage' }, { style: 'cottage', size: [13, 9] }, { style: 'townhouse' }, { style: 'office' }, { style: 'warehouse' }, { style: 'townhouse', size: [14, 10], seed: 5 }]) {
    const h = w.building.build({ at: [0, 0], ...o }), boxes = [...w.solids.values()] as any[], step = 0.1, R = 0.4;
    for (const floor of new Set<number>(h.rooms.map((r: any) => r.floor))) {
      const rooms = h.rooms.filter((r: any) => r.floor === floor), y = rooms[0].y;
      const free = (x: number, z: number) => h.contains(x, z) && !boxes.some((b) => b.max.y > y + 0.45 && b.min.y < y + 1.8 && x + R > b.min.x && x - R < b.max.x && z + R > b.min.z && z - R < b.max.z);
      const seen = new Set<string>(), start = floor ? [rooms[0].x, rooms[0].z] : [h.door.inside.x, h.door.inside.z], todo = [[Math.round(start[0] / step), Math.round(start[1] / step)]];
      while (todo.length) { const [i, j] = todo.pop()!, id = i + ':' + j; if (seen.has(id) || !free(i! * step, j! * step)) continue; seen.add(id); todo.push([i! + 1, j!], [i! - 1, j!], [i!, j! + 1], [i!, j! - 1]); }
      for (const r of rooms) { let n = 0; for (const s of seen) { const [i, j] = s.split(':').map(Number); if (Math.abs(i! * step - r.x) < r.w / 2 && Math.abs(j! * step - r.z) < r.d / 2) n++; } assert.ok(n * step * step > 1, `${JSON.stringify(o)} ${r.kind} on floor ${floor}: ${(n * step * step).toFixed(1)} square metres`); }
    }
    h.remove();
  }
});

test('plants stand where the seed says, clear of houses, and only the near ones are full', () => {
  const w = make(), other = make(), h = w.building.build({ at: [0, 0] }), wish = { kinds: ['oak', 'pine', 'rock', 'fern'], area: { x: 0, z: 0, w: 80, d: 80 }, count: 260, seed: 3, avoid: [h] };
  const walls = w.solids.size, f = w.nature.scatter(wish), g = w.nature.scatter(wish);
  assert.deepEqual(f.spots, g.spots); g.remove();
  assert.ok(f.count > 200, String(f.count));
  for (const s of f.spots) assert.ok(Math.abs(s.x) > h.footprint.w / 2 || Math.abs(s.z) > h.footprint.d / 2);
  assert.equal(w.solids.size - walls, f.spots.filter((s: any) => s.kind !== 'fern').length);
  assert.ok(f.stats.light < f.stats.full / 5, JSON.stringify(f.stats));
  const count = (level: string) => f.root.children.filter((m: any) => m.name.includes(level) && (m.name.endsWith('wood') || m.name.includes('fern'))).reduce((n: number, m: any) => n + m.count, 0);
  for (const x of [0, 30, 400]) { const cam = new THREE.PerspectiveCamera(); cam.position.set(x, 2, 0); cam.updateMatrixWorld(); w.nature.update(cam); assert.equal(count('full') + count('light'), f.count, 'each is drawn once'); if (x === 400) assert.equal(count('full'), 0); else assert.ok(count('full') > 0); }
  f.remove(); assert.equal(w.solids.size, walls); assert.equal(w.rand(), other.rand());
  for (const bad of [{ kinds: 'cactus' }, { area: { x: 0, z: 0, r: 0 } }, { scale: -1 }, { scale: [2, 1] }]) assert.throws(() => w.nature.scatter(bad), RangeError);
  assert.equal(w.nature.scatter({ count: 0 }).count, 0);
});
