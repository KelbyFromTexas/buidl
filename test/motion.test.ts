// Movement carried from body to body, feet on uneven ground, aims and leaps. The skeletons are made here, each the way another tool would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';
import { humanBones, wordsOf } from '../engine/motion.js';

const make = () => createWorld({ THREE, headless: true, player: { id: 'a', name: 'A' } }) as any;
const run = (w: any, s: number) => { for (let i = 0; i < Math.round(s * 60); i++) step(w, {}, 1 / 60); };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
type Names = Record<string, string>;
const MIXAMO: Names = { hips: 'mixamorigHips', spine: 'mixamorigSpine', chest: 'mixamorigSpine1', neck: 'mixamorigNeck', head: 'mixamorigHead', armL: 'mixamorigLeftArm', foreL: 'mixamorigLeftForeArm', handL: 'mixamorigLeftHand', armR: 'mixamorigRightArm', foreR: 'mixamorigRightForeArm', handR: 'mixamorigRightHand', thighL: 'mixamorigLeftUpLeg', shinL: 'mixamorigLeftLeg', footL: 'mixamorigLeftFoot', thighR: 'mixamorigRightUpLeg', shinR: 'mixamorigRightLeg', footR: 'mixamorigRightFoot' };
const UNREAL: Names = { hips: 'pelvis', spine: 'spine_01', chest: 'spine_02', neck: 'neck_01', head: 'head', armL: 'upperarm_l', foreL: 'lowerarm_l', handL: 'hand_l', armR: 'upperarm_r', foreR: 'lowerarm_r', handR: 'hand_r', thighL: 'thigh_l', shinL: 'calf_l', footL: 'foot_l', thighR: 'thigh_r', shinR: 'calf_r', footR: 'foot_r' };
const PARENT: Names = { spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', armL: 'chest', foreL: 'armL', handL: 'foreL', armR: 'chest', foreR: 'armR', handR: 'foreR', thighL: 'hips', shinL: 'thighL', footL: 'shinL', thighR: 'hips', shinR: 'thighR', footR: 'shinR' };

/** A body `tall` times the usual size. `held`: how far the arms are held out; `odd`: bones turned any way, as tools do; `yaw`: which way it looks. */
function body(names: Names, { tall = 1, held = 0, odd = false, yaw = 0, helpers = false } = {}) {
  const arm = (s: number, d: number): [number, number, number] => [s * (0.2 + d * Math.sin(held)), 1.4 - d * Math.cos(held), 0];
  const at: Record<string, [number, number, number]> = { hips: [0, 0.95, 0], spine: [0, 1.08, 0], chest: [0, 1.25, 0], neck: [0, 1.48, 0], head: [0, 1.58, 0] };
  for (const [n, s] of [['L', -1], ['R', 1]] as const) Object.assign(at, { ['arm' + n]: arm(s, 0), ['fore' + n]: arm(s, 0.27), ['hand' + n]: arm(s, 0.52), ['thigh' + n]: [s * 0.1, 0.9, 0], ['shin' + n]: [s * 0.1, 0.5, 0], ['foot' + n]: [s * 0.1, 0.09, 0] });
  const root = new THREE.Group(), bones: Record<string, THREE.Bone> = {}, about = V(0, 1, 0);
  let i = 0;
  for (const [k, p] of Object.entries(at)) {
    const b = bones[k] = new THREE.Bone(); b.name = names[k]!; i++;
    const world = new THREE.Matrix4().compose(V(...p).multiplyScalar(tall).applyAxisAngle(about, yaw), new THREE.Quaternion().setFromEuler(new THREE.Euler(odd ? i * 0.7 : 0, odd ? i * 1.3 : 0, odd ? i * 2.1 : 0)), V(1, 1, 1));
    let parent: THREE.Object3D = PARENT[k] ? bones[PARENT[k]!]! : root;
    if (helpers && PARENT[k]) { const h = new THREE.Group(); h.name = names[k] + '_scaleCompensation'; parent.add(h); parent = h; }
    parent.add(b); root.updateMatrixWorld(true); world.premultiply(parent.matrixWorld.clone().invert()).decompose(b.position, b.quaternion, b.scale);
  }
  root.updateMatrixWorld(true);
  return { root, bones };
}
const LIMBS = [['armL', 'foreL'], ['foreL', 'handL'], ['armR', 'foreR'], ['foreR', 'handR'], ['thighL', 'shinL'], ['shinL', 'footL'], ['thighR', 'shinR'], ['shinR', 'footR'], ['hips', 'head']] as const;
const spot = (b: THREE.Object3D) => b.getWorldPosition(V());
const ways = (b: { root: THREE.Object3D; bones: Record<string, THREE.Object3D> }, yaw = 0) => { b.root.updateMatrixWorld(true); return LIMBS.map(([a, c]) => spot(b.bones[c]!).sub(spot(b.bones[a]!)).normalize().applyAxisAngle(V(0, 1, 0), -yaw)); };

test('bones are known by the names and shapes of several tools', () => {
  assert.deepEqual(wordsOf('mixamorig:LeftForeArm_Armature'), ['left', 'fore', 'arm']);
  assert.deepEqual(wordsOf('UpperArmL_3'), ['upper', 'arm', 'left', '3']);
  for (const [names, o] of [[MIXAMO, {}], [UNREAL, { odd: true }], [UNREAL, { helpers: true }]] as const) {
    const w = make(), b = body(names, o), got = w.anim.bones(b.root);
    assert.ok(got);
    for (const k of ['hips', 'head', 'neck', 'armL', 'foreR', 'handL', 'thighR', 'shinL', 'footR']) assert.equal(got[k], b.bones[k], k);
    assert.deepEqual(got.spine, [b.bones.spine, b.bones.chest]);
  }
  const animal = new THREE.Bone(); animal.name = 'hips'; for (const n of ['frontToe.L', 'rearToe.R', 'head']) { const c = new THREE.Bone(); c.name = n; animal.add(c); }
  const all: THREE.Bone[] = []; animal.traverse((o) => { all.push(o as THREE.Bone); });
  assert.equal(humanBones(all), null, 'four legs are not a person');
});

test('a clip fits a body of another tool, size, resting pose and direction', () => {
  const w = make(), from = body(MIXAMO), clip = w.anim.clip('kick', { [MIXAMO.thighR!]: [[0, [0, 0, 0]], [1, [1.2, 0, 0.2]]], [MIXAMO.armL!]: [[0, [0, 0, 0]], [1, [0.4, 0.3, -1]]], [MIXAMO.foreL!]: [[0, [0, 0, 0]], [1, [1.1, 0, 0]]], [MIXAMO.spine!]: [[0, [0, 0, 0]], [1, [-0.2, 0.5, 0]]], [`${MIXAMO.hips}.position`]: [[0, [0, 0.95, 0]], [1, [0.3, 0.7, -1]]] });
  for (const o of [{ held: 0 }, { held: Math.PI / 2 }, { held: 0.8, odd: true, tall: 2 }, { odd: true, yaw: 2 }, { helpers: true, held: 1, tall: 0.5 }]) {
    const to = body(UNREAL, o), before = ways(to), made = w.anim.retarget(clip, { from: from.root, to: to.root });
    ways(to).forEach((d, i) => assert.ok(d.angleTo(before[i]!) < 1e-6, 'neither body is left in another pose'));
    const a = new THREE.AnimationMixer(from.root), b = new THREE.AnimationMixer(to.root); a.clipAction(clip).play(); b.clipAction(made).play();
    for (const t of [0.2, 0.5, 0.9]) {
      a.setTime(t); b.setTime(t); const want = ways(from), got = ways(to, o.yaw);
      want.forEach((d, i) => assert.ok(d.angleTo(got[i]!) < 0.03, `${JSON.stringify(o)} ${LIMBS[i]} at ${t}: ${d.angleTo(got[i]!)}`));
      const moved = spot(to.bones.hips!).applyAxisAngle(V(0, 1, 0), -(o.yaw ?? 0)), k = o.tall ?? 1; // the hips go as far as this body's legs are long
      assert.ok(moved.distanceTo(spot(from.bones.hips!).multiplyScalar(k)) < 0.02 * k, JSON.stringify(o));
    }
    a.stopAllAction();
  }
  assert.throws(() => w.anim.retarget(clip, { from: from.root, to: new THREE.Group() }), /no skeleton/);
});

test('feet stand on steps and slopes, and come back', () => {
  const w = make(), b = body(UNREAL); w.add(b.root);
  const stair = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.25, 0.6)); stair.position.set(0.17, 0.125, 0); w.add(stair); w.addSolid(stair);
  w.anim.feet(b.root); run(w, 1.5); b.root.updateMatrixWorld(true);
  assert.ok(Math.abs(spot(b.bones.footR!).y - 0.34) < 0.01, `the right foot is on the step: ${spot(b.bones.footR!).y}`);
  assert.ok(Math.abs(spot(b.bones.footL!).y - 0.09) < 0.01, 'the left one on the ground');
  assert.ok(spot(b.bones.shinR!).z < -0.05, 'the knee goes forward');
  w.anim.feet(b.root, false); b.root.updateMatrixWorld(true);
  assert.ok(Math.abs(spot(b.bones.footR!).y - 0.09) < 1e-6);
});

test('hands reach, the head looks, and what is behind is let go', () => {
  const w = make(), b = body(MIXAMO, { odd: true }); w.add(b.root);
  w.anim.reach(b.root, 'right', [0.3, 1.3, -0.35]); run(w, 1); b.root.updateMatrixWorld(true);
  assert.ok(spot(b.bones.handR!).distanceTo(V(0.3, 1.3, -0.35)) < 0.01);
  w.anim.reach(b.root, 'right', [9, 9, 9]); run(w, 1); b.root.updateMatrixWorld(true);
  assert.ok(Math.abs(spot(b.bones.handR!).distanceTo(spot(b.bones.armR!)) - 0.52) < 0.01, 'too far: a straight arm, not a torn one');
  const rest = b.bones.head!.getWorldQuaternion(new THREE.Quaternion()), turned = () => { b.root.updateMatrixWorld(true); return V(0, 0, -1).applyQuaternion(b.bones.head!.getWorldQuaternion(new THREE.Quaternion()).multiply(rest.clone().invert())); };
  w.anim.look(b.root, [-3, 1.58, -3]); run(w, 2);
  assert.ok(turned().angleTo(V(-1, 0, -1).normalize()) < 0.05, `looks at it: ${turned().toArray()}`);
  w.anim.look(b.root, [0, 1.58, 5]); run(w, 3);
  assert.ok(turned().angleTo(V(0, 0, -1)) < 0.05, 'nobody turns the head to the back');
  w.anim.look(b.root, null); w.anim.reach(b.root, 'right', null); run(w, 3); b.root.updateMatrixWorld(true);
  assert.ok(b.bones.head!.getWorldQuaternion(new THREE.Quaternion()).angleTo(rest) < 1e-3, 'all as it was');
});

test('a leap ends where it should, whatever the length of its clip', () => {
  const w = make(), b = body(UNREAL), h = UNREAL.hips!; w.add(b.root);
  const clips = [w.anim.clip('idle', { [h + '.position']: [[0, [0, 0.95, 0]], [1, [0, 0.95, 0]]] }), w.anim.clip('vault', { [h + '.position']: [[0, [0, 0.95, 0]], [0.5, [0, 1.6, -1]], [1, [0, 0.95, -2]]] })];
  const mixer = w.anim.mixer(b.root, clips); w.anim.motion.adopt(b.root, b.root, mixer); mixer.play('idle', 0);
  let done = 0, high = 0; w.anim.warp(b.root, { clip: 'vault', to: [0, 0.5, -3.4], seconds: 0.8, fade: 0, done: () => { done++; } });
  let last = spot(b.bones.hips!), jump = 0;
  for (let i = 0; i < 70; i++) { step(w, {}, 1 / 60); b.root.updateMatrixWorld(true); const now = spot(b.bones.hips!); jump = Math.max(jump, now.distanceTo(last)); high = Math.max(high, now.y); last = now; }
  assert.equal(done, 1); assert.deepEqual(b.root.position.toArray(), [0, 0.5, -3.4]);
  assert.ok(Math.abs(last.z + 3.4) < 0.01 && Math.abs(last.y - 1.45) < 0.01, `the body is where the object is: ${last.toArray()}`);
  assert.ok(high > 1.7, 'the rise of the clip is kept'); assert.ok(jump < 0.2, `no jump on the way: ${jump}`);
  const box = new THREE.Group(); w.add(box); w.anim.warp(box, { to: [2, 0, 0], seconds: 0.5, arc: 1, face: 1 }); run(w, 0.25); assert.ok(box.position.y > 0.9); run(w, 0.4);
  assert.deepEqual(box.position.toArray(), [2, 0, 0]); assert.ok(Math.abs(box.rotation.y - 1) < 1e-9);
  assert.throws(() => w.anim.warp(box, {}), /to:/);
});
