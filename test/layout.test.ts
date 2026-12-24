// The visual editor's data: what gets through, and that a world rebuilt from it is the same every time.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as THREE from 'three';
import { grantWish } from '../genie/index.ts';
import { cleanLayout, createStage, describeLayout, readLayout, writeLayout } from '../engine/layout.js';
// @ts-ignore plain JavaScript
import { createWorld, step } from '../engine/runtime.js';

const build = (extra?: (world: any) => void) => {
  const world: any = createWorld({ THREE, headless: true });
  world.kit.sky();
  world.kit.terrain({ size: 80 });
  world.kit.tree({ at: [5, 5] });
  world.kit.tree({ at: [-5, 5] });
  world.kit.barn({ at: [0, -14] });
  world.thing('ball', { make: () => world.kit.ball({ add: false }), state: { x: 2, z: 2 }, carry: {} });
  extra?.(world);
  return { world, stage: createStage(world) };
};
const key = (stage: any, label: string, n = 0) => stage.items().filter((i: any) => i.label === label)[n].key;
const picture = (world: any, stage: any) => JSON.stringify([
  stage.items().map((i: any) => [i.label, ...i.object.position.toArray(), i.object.rotation.y, i.object.scale.x].map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))),
  [...world.solids.values()].map((b: any) => [...b.min.toArray(), ...b.max.toArray()].map((v: number) => Math.round(v * 100) / 100)).sort(),
  [[3, 3], [10, -8], [0, -14]].map(([x, z]) => Math.round(world.groundAt(x, z) * 1000)),
]);

test('hostile layout data is cut down to known, bounded values, and the line survives a round trip', () => {
  const clean = cleanLayout({
    evil: 1, moved: [{ k: 'tree', f: [1, 2, NaN], x: 0 }, { k: 'tree', f: [1, 0, 2], x: 1e9, s: -4, r: 'x' }, null],
    added: [{ id: 'a1', what: 'constructor', x: 0, z: 0 }, { id: '../x', what: 'tree' }, { id: 'n0', what: 'tree' }, ...Array.from({ length: 900 }, (_, i) => ({ id: `n${i}`, what: 'sign', text: 'a\n*/ ;evil()', x: 1, z: 1 }))],
    land: [[1, 2, 3], [1, 2, 300, 99]], zones: [{ id: 'z', name: '', x: 1, z: 1, does: 'explode' }], spawn: { x: 'a', z: 1 },
  }) as any;
  assert.deepEqual(clean.moved, [{ k: 'tree', f: [1, 0, 2], x: 2000, z: 0, r: 0, s: 0.1 }]);
  assert.equal(clean.added.length, 297, 'cut at 300, then the two bad ones and the repeat go');
  assert.ok(!clean.added.some((a: any) => a.what === 'constructor') && !clean.added[0].text.includes('\n'));
  assert.deepEqual([clean.land, clean.zones[0].does, clean.spawn, clean.evil], [[[1, 2, 30, 4]], 'nothing', undefined, undefined]);
  const code = 'export default { title: "t" };\n';
  const saved = writeLayout(code, clean);
  assert.deepEqual(readLayout(saved), clean);
  assert.equal(writeLayout(saved, {}), code);
  assert.equal(saved.match(/export const layout/g)!.length, writeLayout(saved, clean).match(/export const layout/g)!.length);
  assert.match(describeLayout(clean), /297 sign/);
});

test('moving, deleting, adding and shaping the land: the same after a reload, and undone exactly', () => {
  const { world, stage } = build();
  const before = picture(world, stage);
  const solidsBefore = world.solids.size;
  let l = stage.changed(key(stage, 'tree'), { x: 9, z: 9, s: 2 });
  stage.load(l);
  l = stage.changed(key(stage, 'tree', 1), null);
  stage.load(l);
  l = stage.changed(key(stage, 'barn'), { x: 14, z: -10, r: 0.8 });
  stage.load(l);
  l = { ...stage.layout, added: [{ id: 'h1', what: 'house', x: -12, z: 0, r: 1, s: 1 }, { id: 'b1', what: 'block', x: 3, z: 8, r: 0, s: 1 }, { id: 'r1', what: 'ramp', x: 8, z: 0, r: 0, s: 1 }], land: [[3, 3, 5, 2], [10, -8, 4, 0]] };
  stage.load(l);
  l = stage.changed(key(stage, 'ball'), { x: 4, z: 1 });
  stage.load(l);
  assert.equal(stage.lost, 0);
  assert.equal(stage.items().filter((i: any) => i.label === 'tree').length, 1);
  const after = picture(world, stage);
  assert.notEqual(after, before);

  const again = build();
  again.stage.load(readLayout(writeLayout('', stage.layout)));
  assert.equal(picture(again.world, again.stage), after, 'a fresh load looks like the editor did');
  assert.deepEqual([again.world.things.get('ball').state.x, again.world.things.get('ball').state.z], [4, 1]);

  stage.load({});
  assert.equal(picture(world, stage), before, 'undo brings everything back');
  assert.equal(world.solids.size, solidsBefore, 'no collision is left behind');
});

test('the height of a thing being dragged is the one it had, not where the pointer has it', () => {
  const { stage } = build();
  stage.load({ added: [{ id: 'h', what: 'house', x: 10, z: 10 }] });
  const { h } = stage.read('a:h');
  stage.object('a:h').position.y -= 3;
  assert.equal(stage.read('a:h').h, h);
});

test('a wish keeps what was arranged by hand', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'layout-'));
  const saved = { ...process.env };
  t.after(async () => { process.env = saved; await rm(dir, { recursive: true, force: true }); });
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE', 'HOST', 'APP_ORIGIN']) delete process.env[k];
  Object.assign(process.env, { GENIE_LOCAL_CLI: '1', GENIE_CLI_PATH: path.join(dir, 'no-model-here'), DATA_DIR: dir });
  const layout = { added: [{ id: 'a', what: 'house', x: 1, z: 2, r: 0, s: 1 }] };
  const code = writeLayout('export default { setup(world) { world.kit.sky(); } };\n', layout);
  const { code: after } = await grantWish({ gameId: 'g', code, wish: 'make it night', history: [], onEvent() {} });
  assert.match(after, /export const tweaks = .*night/);
  assert.deepEqual(readLayout(after), layout);
});

test('a deleted wall is solid again after undo', () => {
  const { world, stage } = build((w) => { const wall = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial()); wall.position.set(20, 1, 0); w.addSolid(wall); });
  const n = world.solids.size;
  stage.load(stage.changed(key(stage, 'box'), null));
  assert.equal(world.solids.size, n - 1);
  stage.load({});
  assert.equal(world.solids.size, n);
});

test('edits survive new code around them, and the ones that lost their target are counted', () => {
  const one = build();
  const layout = one.stage.changed(key(one.stage, 'tree'), { x: 9, z: 9 });
  const two = build((world) => { world.kit.rock({ at: [20, 20] }); world.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())); });
  assert.equal(two.stage.load(layout), 0);
  assert.equal(two.stage.object(key(two.stage, 'tree')).position.x, 9);
  assert.equal(two.stage.load({ moved: [{ k: 'tree', f: [77, 0, 77], x: 1, z: 1 }] }), 1);
});

test('a game whose code names a thing the owner deleted plays on, without the thing', () => {
  let acts = 0;
  const { world, stage } = build((w) => w.thing('crate', {
    make: () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()), state: { x: 4, z: 4, cool: 0 }, onAct: () => { acts++; },
  }));
  const at = world.things.get('crate').object;
  stage.load(['crate', 'ball'].reduce((l, id) => (stage.load(l), stage.changed(stage.originals.find((o: any) => o.thing?.id === id).key, null)), {}));
  stage.finish();
  const errors: string[] = [];
  const error = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  let seen = 0;
  const game = { update: (w: any) => { for (const id of ['crate', 'ball']) if (w.things.get(id).state.hidden) seen++; w.act('crate', 'grab'); w.act('ball', '#pickup'); w.thing('crate', { state: {} }); } };
  for (let i = 0; i < 3; i++) step(world, game, 1 / 60);
  console.error = error;
  assert.deepEqual([errors, seen, acts, world.holding], [[], 6, 0, null]);
  assert.deepEqual([world.things.has('crate'), [...world.things.keys()], at.parent], [false, [], null], 'gone from the room and every list');
  assert.equal(world.things.get('never made'), undefined);
  stage.load({});
  assert.deepEqual([world.things.has('crate'), world.things.get('crate').state.hidden, !!at.parent], [true, undefined, true], 'undo brings it back whole');
});

test('zones, the start point, prefabs and deleted things work in play', () => {
  const { world, stage } = build((w) => w.prefab('gem', () => ({ object: new THREE.Mesh(new THREE.OctahedronGeometry(1), new THREE.MeshBasicMaterial()) })));
  let l = stage.changed(key(stage, 'ball'), null);
  l = { ...l, spawn: { x: 6, z: -3, r: 1 }, added: [{ id: 'g', what: 'prefab:gem', x: 1, z: 1, r: 0, s: 3 }, { id: 'n', what: 'prefab:nope', x: 1, z: 1 }], zones: [{ id: 'a', name: 'goal', x: 10, z: 10, radius: 2, does: 'bounce' }] };
  const warn = console.warn;
  console.warn = () => {};
  stage.load(l);
  console.warn = warn;
  stage.finish();
  world.onFrame(stage.step);
  assert.equal(world.things.has('ball'), false);
  stage.load({});
  assert.ok(world.things.has('ball') && stage.items().some((i: any) => i.label === 'ball'), 'undo after play brings it back');
  console.warn = () => {};
  stage.load(l);
  console.warn = warn;
  stage.finish();
  assert.equal(stage.items().filter((i: any) => i.group === 'Added').length, 1);
  stage.toSpawn();
  assert.deepEqual([world.me.pos.x, world.me.pos.z, world.me.yaw], [6, -3, 1]);
  step(world, {}, 1 / 60);
  assert.equal(world.zones.get('goal').inside, false);
  world.me.pos.set(10, world.groundAt(10, 10), 10);
  step(world, {}, 1 / 60);
  assert.equal(world.zones.get('goal').inside, true);
  assert.ok(world.me.vel.y > 10, 'it bounces');
});
