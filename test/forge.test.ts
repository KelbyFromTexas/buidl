// Forge: closed surfaces near their budget, skeletons and movements that stand on the floor, and things that do something.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { buildModel, cleanRecipe, clipFromKeys, clipNames, defaultStates, fitRig, makeClip, readRule, readSkeleton, RIGS, sculpt, skinWeights, stateMachine } from '../engine/forge.js';
import { SWORD, WOLF } from './forge-models.ts';
// @ts-ignore plain JavaScript
import { createWorld, step } from '../engine/runtime.js';

/** Every edge of a closed surface is walked once each way. Returns the edges that are not, and the volume inside. */
function closed(p: { position: Float32Array; index: Uint32Array }) {
  const id = new Map<string, number>(), at = (i: number) => { const k = [0, 1, 2].map((q) => p.position[i * 3 + q]!.toFixed(6)).join(); if (!id.has(k)) id.set(k, id.size); return id.get(k)!; };
  const edges = new Map<string, number>();
  let volume = 0;
  for (let f = 0; f < p.index.length; f += 3) {
    const t = [0, 1, 2].map((q) => p.index[f + q]!), c = t.map(at);
    if (new Set(c).size < 3) continue;
    for (let q = 0; q < 3; q++) { const a = c[q]!, b = c[(q + 1) % 3]!; edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1); }
    const [a, b, d] = t.map((i) => new THREE.Vector3().fromArray(p.position, i * 3));
    volume += a!.dot(b!.clone().cross(d!)) / 6;
  }
  let open = 0;
  for (const [k, n] of edges) { const [a, b] = k.split('>'); if (edges.get(`${b}>${a}`) !== n) open++; }
  return { open, volume };
}

test('a recipe becomes closed, outward-facing parts within its budget, at every quality', () => {
  for (const [recipe, wants] of [[WOLF, [1500, 5000, 20000]], [SWORD, [1200, 6000]]] as const) for (const want of wants) {
    const made = sculpt(recipe, { triangles: want });
    assert.ok(Math.abs(made.triangles - want) < want * 0.25, `${recipe.name}: wanted ${want}, got ${made.triangles}`);
    for (const p of made.parts) {
      const c = closed(p);
      assert.equal(c.open, 0, `${recipe.name} ${p.name} at ${want} has open edges`);
      assert.ok(c.volume > 0, `${p.name} faces outward`);
      assert.ok(p.normal.every(Number.isFinite));
    }
  }
  const body = sculpt(WOLF).parts.find((p) => p.name === 'body')!;
  // legs, neck, ears and tail are one connected surface, not shapes pushed into each other
  const parent = new Map<string, string>(), find = (k: string): string => { let r = k; while (parent.get(r) !== r) r = parent.get(r)!; return r; };
  const key = (i: number) => [0, 1, 2].map((q) => body.position[i * 3 + q]!.toFixed(6)).join();
  for (const i of body.index) if (!parent.has(key(i))) parent.set(key(i), key(i));
  for (let f = 0; f < body.index.length; f += 3) for (const q of [1, 2]) parent.set(find(key(body.index[f + q]!)), find(key(body.index[f]!)));
  assert.equal(new Set([...parent.keys()].map(find)).size, 1);
});

test('hard edges stay hard: the faces of a box are flat and its corners are sharp', () => {
  const p = sculpt({ parts: [{ name: 'b', shapes: [{ type: 'box', size: [1, 1, 1], round: 0 }] }], triangles: 1200 }).parts[0]!;
  let off = 0;
  for (let i = 0; i < p.position.length; i += 3) { const m = Math.max(...[0, 1, 2].map((q) => Math.abs(p.position[i + q]!))); off = Math.max(off, Math.abs(m - 0.5)); }
  assert.ok(off < 0.01, `points lie on the box, worst ${off}`);
  assert.ok(Math.max(...p.position) > 0.495);
});

test('hostile recipes are cut down to bounded, known values', () => {
  const r = cleanRecipe({ name: '<script>', rig: 'constructor', triangles: 1e12, materials: { a: { color: 'url(x)', metal: 9 } }, parts: [{ name: 'x', mat: 'a', shapes: [{ type: 'ball', size: -1e99 }, { type: 'evil' }, { type: 'tube', points: [[1]] }] }, { shapes: [{ type: 'box', cut: true }] }, null] });
  assert.deepEqual([r.name, r.rig, r.triangles, r.parts.length, r.parts[0]!.shapes.length, r.materials.a!.color, r.materials.a!.metal], ['script', null, 200_000, 1, 1, '#b9b2a6', 1]);
  assert.throws(() => sculpt({ parts: [] }), /no shapes/);
});

test('every movement of every skeleton is finite, loops shut and keeps its feet on the floor', () => {
  for (const rig of Object.keys(RIGS)) {
    const joints = fitRig(rig, { min: [-0.5, 0, -0.5], max: [0.5, 1.8, 0.5] });
    const sk = readSkeleton(THREE, joints.map((j) => ({ name: j.name, parent: joints.findIndex((k) => k.name === j.parent), position: j.at, quaternion: [0, 0, 0, 1] })));
    assert.ok(joints.every((j) => sk.by.has(j.name)), `${rig}: every joint has a role`);
    for (const name of clipNames(rig)) {
      const clip = makeClip(THREE, sk, rig, name);
      for (const t of clip.tracks) {
        assert.ok(t.values.every(Number.isFinite), `${rig} ${name} ${t.name}`);
        if (clip.userData.loop) { const n = t.getValueSize(), a = [...t.values.slice(0, n)], b = [...t.values.slice(-n)]; const same = (s: number) => a.every((v, i) => Math.abs(v - s * b[i]!) < 1e-3); assert.ok(same(1) || same(-1), `${rig} ${name} ${t.name} loops shut`); }
      }
    }
  }
  const joints = fitRig('humanoid', { min: [-0.65, 0, -0.18], max: [0.65, 1.8, 0.18] });
  const root = new THREE.Group(), bones = new Map(joints.map((j) => [j.name, Object.assign(new THREE.Bone(), { name: j.name })]));
  for (const j of joints) { const p = joints.find((k) => k.name === j.parent); bones.get(j.name)!.position.set(...(j.at.map((v, i) => v - (p?.at[i] ?? 0)) as [number, number, number])); (p ? bones.get(p.name)! : root).add(bones.get(j.name)!); }
  const sk = readSkeleton(THREE, joints.map((j) => ({ name: j.name, parent: joints.findIndex((k) => k.name === j.parent), position: j.at, quaternion: [0, 0, 0, 1] })));
  const mixer = new THREE.AnimationMixer(root), v = new THREE.Vector3();
  for (const name of ['idle', 'walk', 'attack', 'crouch', 'block']) {
    const clip = makeClip(THREE, sk, 'humanoid', name);
    mixer.stopAllAction(); mixer.clipAction(clip).play();
    for (let i = 0; i < 20; i++) {
      mixer.setTime(clip.duration * i / 20); root.updateMatrixWorld(true);
      const low = Math.min(...['footL', 'footR', 'toeL', 'toeR'].map((n) => bones.get(n)!.getWorldPosition(v).y - joints.find((j) => j.name === n)!.at[1]));
      assert.ok(Math.abs(low) < 0.03, `${name}: feet ${low.toFixed(3)} from the floor`);
    }
    if (name === 'idle') { mixer.setTime(0); root.updateMatrixWorld(true); assert.ok(bones.get('handL')!.getWorldPosition(v).y < 0.95, 'arms held out for skinning hang down when standing'); }
  }
  assert.ok(makeClip(THREE, sk, 'humanoid', 'walk').userData.speed > 0.8);
});

test('weights add up to one and a machine moves each point with one joint', () => {
  const made = sculpt(WOLF), p = made.parts[0]!, joints = fitRig('canine', made.box);
  for (const rigid of [false, true]) {
    const w = skinWeights(p.position, joints, { rigid, index: p.index });
    for (let i = 0; i < p.position.length / 3; i++) { const four = [...w.skinWeight.slice(i * 4, i * 4 + 4)]; assert.ok(Math.abs(four.reduce((a, b) => a + b) - 1) < 1e-4); if (rigid) assert.equal(four[0], 1); }
  }
});

test('a movement written as key poses is bounded and refuses joints that are not there', () => {
  const joints = fitRig('humanoid', { min: [-0.6, 0, -0.2], max: [0.6, 1.8, 0.2] });
  const sk = readSkeleton(THREE, joints.map((j) => ({ name: j.name, parent: joints.findIndex((k) => k.name === j.parent), position: j.at, quaternion: [0, 0, 0, 1] })));
  const clip = clipFromKeys(THREE, sk, { seconds: 2, keys: [{ at: 0, turns: { armR: [0, 0, 0] } }, { at: 0.5, turns: { armR: [-120, 0, 9e9], evil: [1, 1, 1] } }] }, 'wave');
  assert.equal(clip.duration, 2); assert.equal(clip.name, 'wave');
  assert.throws(() => clipFromKeys(THREE, sk, { keys: [{ at: 0, turns: { nothing: [1, 2, 3] } }] }, 'x'), /no joint/);
});

test('states: priorities win, a move that plays once is finished, and rules are data and not code', () => {
  assert.equal(readRule('speed > 2; alert(1)'), null); assert.equal(readRule('constructor'), null);
  assert.equal(readRule('speed > 2 and near < 5')!({ speed: 3, near: 4 }), true);
  const said: string[] = [], m = stateMachine(defaultStates(['idle', 'walk', 'attack', 'death'], 'enemy'), (c) => said.push(c));
  m.update(0.1, { speed: 0 }); m.update(0.1, { speed: 2 }); m.update(0.1, { speed: 2, attack: 1 }); m.update(0.1, { speed: 2 }); m.update(0.7, { speed: 2 }); m.update(0.1, { speed: 2, dead: 1 });
  assert.deepEqual(said, ['idle', 'walk', 'attack', 'walk', 'death']);
});

test('in a game: a forged wolf hunts, is hurt and dies; coins are taken; platforms move; walls stop', async () => {
  const errors: unknown[] = [];
  const world: any = createWorld({ THREE, headless: true, onError: (e: unknown) => errors.push(e) } as any);
  const game = { setup(w: any) {
    w.forgeEntity({ id: 'wolf', kind: 'enemy', recipe: WOLF, at: [6, 0], health: 2, points: 5, respawn: 0 });
    w.forgeEntity({ id: 'coin', kind: 'collectible', recipe: SWORD, at: [0.5, 0] });
    w.forgeEntity({ id: 'lift', kind: 'platform', recipe: SWORD, at: [20, 0], path: [[0, 0, 0], [0, 4, 0]], boxes: [[0, 0.2, 0, 2, 0.4, 2]] });
    w.forgeEntity({ id: 'wall', kind: 'static', recipe: SWORD, at: [-10, 0], rot: Math.PI / 2, boxes: [[1, 0.5, 0, 2, 1, 0.5]] });
    w.forgeEntity({ id: 'crate', kind: 'destructible', recipe: SWORD, at: [0, 30], boxes: [[0, 0.5, 0, 1, 1, 1]] });
    w.forgeEntity({ id: 'pal', kind: 'npc', recipe: WOLF, at: [0, 40], says: 'hi' });
    w.forgeEntity({ id: 'blade', kind: 'weapon', recipe: SWORD, at: [0, 45] });
    w.forgeEntity({ id: 'cart', kind: 'vehicle', recipe: SWORD, at: [0, 50] });
    w.forgeEntity({ id: 'ball', kind: 'physics', recipe: SWORD, at: [0, 55] });
    w.forgeEntity({ id: 'door', kind: 'machine', recipe: SWORD, at: [0, 60] });
    w.forgeEntity({ id: 'deer', kind: 'wildlife', recipe: WOLF, at: [0, 70] });
    w.forgeEntity({ id: 'dog', kind: 'companion', recipe: WOLF, at: [0, 80] });
    w.forgeEntity({ id: 'me', kind: 'player', recipe: WOLF });
  }, update() {} };
  await game.setup(world);
  const wolf = (world.things as any).get('forge-wolf').state;
  for (let i = 0; i < 240; i++) step(world, game, 1 / 30);
  assert.deepEqual(errors, []);
  assert.ok(Math.hypot(wolf.x - world.me.pos.x, wolf.z - world.me.pos.z) < 3, `the wolf came: ${wolf.x}, ${wolf.z}`);
  assert.ok(wolf.a > 0, 'and bit');
  assert.equal(world.things.get('forge-coin').state.hidden, true); assert.ok(world.shared.score >= 1);
  assert.ok(world.things.get('forge-lift').state.y > 0);
  const boxes = [...world.solids.values()].filter((b: any) => b.max.x < -9 && b.min.x > -11);
  assert.ok(boxes.length === 1 && boxes[0].max.z - boxes[0].min.z > 1.9, 'the wall turned with its model');
  for (let i = 0; i < 2; i++) { world.me.pos.set(wolf.x, 0, wolf.z); world.act('forge-wolf', 'hurt', { n: 1 }); for (let k = 0; k < 10; k++) step(world, game, 1 / 30); }
  assert.equal(wolf.hp, 0);
  assert.deepEqual(errors, []);
});

test('a model from a recipe is skinned and carries its movements', () => {
  const m = buildModel(THREE, WOLF);
  assert.equal(m.clips.length, clipNames('canine').length);
  assert.ok(m.object.children.some((c) => (c as THREE.SkinnedMesh).isSkinnedMesh));
});

test('the example in the genie\'s guide is a model that works', async () => {
  const guide = await (await import('node:fs/promises')).readFile(new URL('../engine/API.md', import.meta.url), 'utf8'), part = guide.slice(guide.indexOf('## The Forge')), code = /```js\r?\n([\s\S]*?)```/.exec(part)![1]!;
  let asked: any; const recipe = new Function('world', `${code}; return wolf;`)({ forgeEntity: (o: any) => { asked = o; } }); assert.equal(asked.kind, 'wildlife');
  const made = sculpt(cleanRecipe(recipe)); assert.ok(made.triangles > 1000 && made.triangles <= 4000, String(made.triangles)); assert.equal(made.parts.length, 1);
});
