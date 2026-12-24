// Skeletons and movements in the studio: reaching, keys, copying to other bodies, and faults that are really there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { clipNames } from '../engine/forge.js';
import { editNode, fromRecipe, measure, moveAll, recentre, runMods, Store } from '../web/src/forge/doc.ts';
import * as M from '../web/src/forge/mesh.ts';
import * as A from '../web/src/forge/motion.ts';
import { SWORD, WOLF } from './forge-models.ts';

export const MAN = { name: 'Man', rig: 'humanoid', triangles: 6000, materials: { skin: { color: '#c58c66' } }, parts: [{ name: 'body', mat: 'skin', shapes: [
  { type: 'tube', points: [[0, 0.95, 0, 0.15], [0, 1.15, 0, 0.14], [0, 1.4, 0, 0.17]], blend: 0.05 }, { type: 'limb', a: [0, 1.45, 0], b: [0, 1.58, 0], r: 0.06, blend: 0.03 }, { type: 'ball', at: [0, 1.68, 0.01], size: [0.19, 0.25, 0.22], blend: 0.03 },
  { type: 'tube', mirror: true, points: [[0.17, 1.43, 0, 0.065], [0.39, 1.2, 0, 0.045], [0.56, 0.99, 0.01, 0.035], [0.63, 0.9, 0.03, 0.04]], blend: 0.04 },
  { type: 'tube', mirror: true, points: [[0.1, 0.92, 0, 0.095], [0.11, 0.5, 0.005, 0.06], [0.11, 0.09, -0.01, 0.045]], blend: 0.04 }, { type: 'limb', mirror: true, a: [0.11, 0.045, -0.03], b: [0.11, 0.035, 0.13], r: 0.045, r2: 0.03, blend: 0.03 }] }] };
const man = fromRecipe(MAN), wolf = fromRecipe(WOLF);

test('a hand reaches a point within the limits of its joints, and only the arm moves', () => {
  const rig = man.rig!, goal: [number, number, number] = [0.35, 1.3, 0.35], pose = A.reach(rig, new Map(), 'handL', goal);
  assert.deepEqual([...pose.keys()].sort(), ['armL', 'foreL']);
  const at = A.placeJoints(rig, pose)[rig.joints.findIndex((j) => j.name === 'handL')]!.at;
  assert.ok(at.distanceTo(new THREE.Vector3(...goal)) < 0.03, `${at.toArray()}`);
  const j = rig.joints.find((x) => x.name === 'foreL')!; for (const d of [[-30, 10, 5], [10, 0, 0]] as const) A.degrees(rig, j, A.turnFrom(rig, j, [...d])).forEach((v, i) => assert.ok(Math.abs(v - d[i]!) < 1e-3));
});
test('the skeleton finds the hands and feet of a body that is not the usual shape', () => {
  const wide = M.transform(man.nodes[0]!.mesh, new THREE.Matrix4().makeScale(1.4, 0.9, 1)), rig = A.autoRig('humanoid', [wide]), at = (n: string) => rig.joints.find((j) => j.name === n)!.at;
  assert.ok(Math.abs(at('handL')[0] - 0.56 * 1.4) < 0.12, `${at('handL')}`); assert.ok(Math.abs(at('footL')[0] - 0.11 * 1.4) < 0.05); assert.ok(Math.abs(at('handL')[0] + at('handR')[0]) < 0.05);
});
test('ready-made movements are sound on their own body, and faults put in are found', () => {
  for (const d of [man, wolf]) for (const name of clipNames(d.rig!.kind)) { const c = A.preset(d.rig!, name), f = A.inspectClip(d, c).filter((x) => /start|jumps|into the ground/.test(x.what)); assert.deepEqual(f.map((x) => `${d.name} ${name}: ${x.where} ${x.what}`), []); }
  const walk = A.preset(man.rig!, 'walk');
  assert.ok(A.inspectClip(man, { ...walk, speed: walk.speed + 4 }).some((f) => /slides/.test(f.what)));
  assert.ok(A.inspectClip(man, A.setKey(walk, 'shinL', 'turn', 0.5, A.turnFrom(man.rig!, man.rig!.joints.find((j) => j.name === 'shinL')!, [-100, 0, 0]).toArray())).some((f) => /further than a body/.test(f.what)));
  const broken = { ...walk, tracks: walk.tracks.map((t) => (t.joint === 'thighL' ? A.moveKey({ ...walk, tracks: [t] }, 'thighL', 'turn', t.times.length - 1, null).tracks[0]! : t)) };
  assert.ok(A.inspectClip(man, broken).some((f) => /does not end/.test(f.what)));
});
test('wrong weights are found by bending, good ones pass', () => {
  assert.ok(!A.stressRig(man).some((f) => /loose/.test(f.what)), JSON.stringify(A.stressRig(man)));
  const m = man.nodes[0]!.mesh, foot = man.rig!.joints.findIndex((j) => j.name === 'armL'), at = [0.11, 0.3, 0] as [number, number, number];
  let bad = m; for (let i = 0; i < 5; i++) bad = A.paintWeights(bad, foot, at, 0.12, 1, 'add');
  assert.ok(A.stressRig(editNode(man, man.nodes[0]!.id, { mesh: bad })).some((f) => /loose|stretches/.test(f.what) && f.where === 'armL'));
  for (let i = 0; i < bad.skinWeight!.length; i += 4) assert.ok(Math.abs([...bad.skinWeight!.slice(i, i + 4)].reduce((a, b) => a + b) - 1) < 1e-4);
});
test('a movement goes to a body of another size, and keys, blending and travel work', () => {
  const walk = A.preset(man.rig!, 'walk'), giant = moveAll(man, new THREE.Matrix4().makeScale(2, 2, 2)), r = A.retarget(man.rig!, walk, giant.rig!);
  assert.ok(Math.abs(r.speed - walk.speed * 2) < 1e-6);
  const a = A.placeJoints(man.rig!, A.poseOf(walk, 0.3)), b = A.placeJoints(giant.rig!, A.poseOf(r, 0.3)); a.forEach((p, i) => assert.ok(p.at.clone().multiplyScalar(2).distanceTo(b[i]!.at) < 0.06, man.rig!.joints[i]!.name));
  const going = A.rootMotion(man.rig!, walk, true), root = going.tracks.find((t) => t.what === 'move')!; assert.ok(Math.abs(root.values.at(-1)! - root.values[2]! - walk.speed * walk.seconds) < 0.02);
  const back = A.rootMotion(man.rig!, going, false).tracks.find((t) => t.what === 'move')!; assert.ok(Math.abs(back.values.at(-1)! - back.values[2]!) < 1e-6);
  const mix = A.blend(man.rig!, walk, A.preset(man.rig!, 'idle')); assert.ok(!A.inspectClip(man, mix).some((f) => /jumps/.test(f.what)));
  const tail = A.followThrough(wolf.rig!, A.preset(wolf.rig!, 'run')); assert.ok(tail.joints.includes('tail1')); assert.ok(!A.inspectClip(wolf, tail.clip).some((f) => /start/.test(f.what)));
  const key = A.setKey(walk, 'head', 'turn', 0.5, [0, 0, 0, 1]); assert.deepEqual(key.tracks.filter((t) => t.joint !== 'head'), walk.tracks.filter((t) => t.joint !== 'head'), 'other joints are untouched');
});
test('changing one part of a recipe leaves the meshes, paint and movements of the rest as they were', () => {
  const sword = fromRecipe(SWORD), next = fromRecipe({ ...SWORD, parts: SWORD.parts.map((p, i) => (i === 2 ? { ...p, shapes: [{ type: 'cylinder', at: [0, 0.08, 0], r: 0.03, h: 0.2 }] } : p)) }, sword);
  assert.equal(next.nodes[0]!.mesh, sword.nodes[0]!.mesh); assert.equal(next.nodes[1]!.mesh, sword.nodes[1]!.mesh); assert.notEqual(next.nodes[2]!.mesh, sword.nodes[2]!.mesh); assert.equal(next.nodes[2]!.id, sword.nodes[2]!.id);
});
test('undo, modifiers that can be taken off, joints removed, and moving everything together', async () => {
  const s = new Store(man); s.set(recentre(man, [1, 0, 0])); s.undo(); assert.equal(s.doc, man); s.redo(); assert.ok(Math.abs(M.bounds(s.doc.nodes[0]!.mesh).min[0] + M.bounds(man.nodes[0]!.mesh).max[0] - 1) < 0.02);
  const n = await runMods({ ...man.nodes[0]!, mods: [{ id: 'x', kind: 'simplify', on: true, amount: 0.3 }] }); assert.ok(M.faceCount(n.shown!) < M.faceCount(n.mesh) * 0.45); assert.equal(n.mesh, man.nodes[0]!.mesh);
  assert.equal((await runMods({ ...n, mods: [] })).shown, undefined);
  const d = A.dropJoint(man, 'foreL'); assert.equal(d.rig!.joints.find((j) => j.name === 'handL')!.parent, 'armL'); assert.ok(Math.max(...d.nodes[0]!.mesh.skinIndex!) < d.rig!.joints.length);
  assert.ok(measure(man).triangles > 4000 && measure(man).bones === man.rig!.joints.length);
});

test('walks and runs keep a standing foot where it was put, on every kind of legs', () => {
  for (const [rig, half] of Object.entries({ humanoid: [0.36, 0.9, 0.1], canine: [0.2, 0.55, 1], dragon: [1.3, 0.6, 1.25], bird: [0.3, 0.4, 0.25] })) {
    const d = fromRecipe({ name: rig, rig, triangles: 500, materials: { a: { color: '#888888' } }, parts: [{ name: 'b', mat: 'a', shapes: [{ type: 'box', at: [0, half[1], 0], size: half.map((v) => v * 2), round: 0.02 }] }] });
    for (const name of ['walk', 'run']) {
      const c = A.preset(d.rig!, name), n = 60, foot = d.rig!.joints.findIndex((j) => j.name === 'footL'), rest = A.placeJoints(d.rig!, new Map())[foot]!.at.y; assert.ok(c.speed > 0.3, `${rig} ${name} travels`);
      const p = Array.from({ length: n + 1 }, (_, i) => A.placeJoints(d.rig!, A.poseOf(c, i / n * c.seconds))[foot]!.at), on = p.map((v) => Math.abs(v.y - rest) < 0.004); let stood = 0;
      for (let i = 2; i < n; i++) if (on[i - 2] && on[i - 1] && on[i] && on[i + 1]) { const v = (p[i - 1]!.z - p[i]!.z) / (c.seconds / n); assert.ok(Math.abs(v - c.speed) < c.speed * 0.3, `${rig} ${name}: the ground passes at ${c.speed.toFixed(2)}, the foot at ${v.toFixed(2)}`); stood++; }
      assert.ok(stood > 8, `${rig} ${name} stands long enough (${stood})`); assert.deepEqual(A.inspectClip(d, c).filter((f) => /slides/.test(f.what)), []);
    }
  }
});
test('a knee bent past a right angle is told as one bend, and stays within its limits', () => {
  const rig = fromRecipe(WOLF).rig!, j = rig.joints.find((x) => x.name === 'shinL')!, q = A.turnFrom(rig, j, [120, 0, 0]); assert.ok(Math.abs(A.degrees(rig, j, q)[0]! - 120) < 0.1); assert.ok(A.limited(rig, j, q).angleTo(q) < 1e-3);
});
test('feet pressed into the ground are lifted back by bending the leg', () => {
  const d = fromRecipe(WOLF), rig = d.rig!, hips = rig.joints.find((j) => !j.parent)!, c = A.preset(rig, 'idle'), deep = { ...c, tracks: c.tracks.filter((t) => t.what === 'turn').concat({ joint: hips.name, what: 'move', times: [0, c.seconds], values: [...hips.at, ...hips.at].map((v, i) => (i % 3 === 1 ? v - 0.06 : v)), curve: 'linear' }) };
  const foot = rig.joints.findIndex((j) => j.name === 'footL'), rest = A.placeJoints(rig, new Map())[foot]!.at.y, y = (k: typeof c) => A.placeJoints(rig, A.poseOf(k, 1))[foot]!.at.y; assert.ok(y(deep) < rest - 0.05); const { clip, fixed } = A.plantFeet(rig, deep); assert.ok(fixed > 0); assert.ok(y(clip) > rest - 0.012, `${y(clip)} ${rest}`);
});
