// Models: broken ones are refused with a reason, good ones are measured, and walls follow their shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { inspectFile } from '../server/assets.ts';
import { wishPrompt } from '../genie/prompt.ts';
// @ts-ignore plain JavaScript
import { boxesFor, trianglesOf } from '../engine/solid-shape.js';
import { glb } from './glb.ts';

const facts = (edit?: (j: any) => void) => inspectFile(glb(edit)) as any;

test('a model is measured where it really stands', () => {
  assert.deepEqual(facts().metres, [1, 2, 1]);
  assert.equal(facts().notes, undefined);
  assert.deepEqual(facts((j) => { j.nodes[0].scale = [3, 0.5, 2]; }).metres, [3, 1, 2]);
  assert.deepEqual(facts((j) => { j.nodes[0].rotation = [Math.SQRT1_2, 0, 0, Math.SQRT1_2]; }).metres, [1, 1, 2]);
  assert.deepEqual(facts((j) => { j.nodes = [{ children: [1], scale: [2, 2, 2] }, { mesh: 0, matrix: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }]; }).metres, [4, 4, 2]);
  assert.match(facts((j) => { j.nodes[0].scale = [100, 100, 100]; }).notes[0], /200 metres long.*centimetres/);
  assert.match(facts((j) => { j.nodes[0].scale = [0.01, 0.01, 0.01]; }).notes[0], /2 centimetres long/);
  assert.match(facts((j) => { j.nodes[0].translation = [50, 0, 0]; }).notes[0], /pivot is 50 metres/);
  assert.match(facts((j) => { delete j.meshes[0].primitives[0].attributes.TEXCOORD_0; }).notes[0], /no numbers to lay it on/);
  const moves = facts((j) => { delete j.nodes[0].mesh; });
  assert.deepEqual([moves.metres, moves.clips], [undefined, ['Hop']], 'a file of moves only is welcome');
});

test('what would break a game is refused, and says why', () => {
  const refused: [string, (j: any) => void, RegExp][] = [
    ['corner numbers past the end', (j) => { j.accessors[0].count = 4; }, /corner that is not there|too/],
    ['data past the end', (j) => { j.accessors[0].count = 9999; }, /cut off/],
    ['a view past the end', (j) => { j.bufferViews[0].byteLength = 9e6; j.accessors[0].count = 9e4; }, /cut off/],
    ['wrong kind of corners', (j) => { j.accessors[0].type = 'VEC2'; }, /unknown kind/],
    ['no corners', (j) => { delete j.meshes[0].primitives[0].attributes.POSITION; }, /damaged/],
    ['numbers that are none', (j) => { j.accessors[0].componentType = 5126; j.accessors[0].bufferView = 5; j.accessors[0].count = 3; }, /damaged/],
    ['a part inside itself', (j) => { j.nodes = [{ mesh: 0, children: [1] }, { children: [0] }]; }, /tangled/],
    ['a part with two parents', (j) => { j.nodes = [{ mesh: 0, children: [2] }, { children: [2] }, {}]; }, /tangled/],
    ['a missing part', (j) => { j.scenes[0].nodes = [7]; }, /missing a part/],
    ['a place that is none', (j) => { j.nodes[0].translation = [0, 'x', 0]; }, /proper place/],
    ['a move for nobody', (j) => { j.animations[0].channels[0].target.node = 9; }, /not there/],
    ['a missing bone', (j) => { j.skins = [{ joints: [5] }]; }, /missing a bone/],
    ['a missing skeleton', (j) => { j.nodes[0].skin = 0; }, /no skeleton/],
    ['no size', (j) => { j.nodes[0].scale = [0, 0, 0]; }, /no size/],
    ['nothing', (j) => { delete j.nodes[0].mesh; delete j.animations; }, /nothing in it/],
    ['strange json', (j) => { j.meshes[0].primitives = [null]; }, /damaged/],
  ];
  for (const [what, edit, why] of refused) assert.throws(() => inspectFile(glb(edit)), (e: any) => e.status === 400 && why.test(e.message), what);
});

test('a small file cannot fill the memory', () => {
  const began = performance.now();
  assert.throws(() => inspectFile(glb((j) => {
    const many = Array.from({ length: 4000 }, (_, i) => ({ ...j.accessors[0], name: String(i) }));
    j.accessors.push(...many);
    j.meshes[0].primitives = many.map((_, i) => ({ attributes: { POSITION: 5 + i } }));
  }, 90)), /unpacks to more|triangles/);
  facts((j) => { j.nodes = Array.from({ length: 20_000 }, () => ({ mesh: 0 })); j.scenes[0].nodes = j.nodes.map((_: any, i: number) => i); });
  assert.ok(performance.now() - began < 5000);
});

/** A standing person of bones; `turn` about the upright axis, `lie` on the back. */
const person = (names: string[], turn = 0, lie = false) => facts((j) => {
  const at = [[0, 1, 0], [0, 0.7, 0], [0.2, 0.4, 0], [-0.2, 0.4, 0]], h = turn / 2;
  j.nodes.push({ rotation: lie ? [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] : [0, Math.sin(h), 0, Math.cos(h)], children: [2] }, { name: names[0], translation: at[0], children: [3, 4, 5] }, ...[1, 2, 3].map((i) => ({ name: names[i], translation: at[i] })));
  j.scenes[0].nodes.push(1); j.skins = [{ joints: [2, 3, 4, 5] }];
});
test('the skeleton says which way a body looks and whose moves fit', () => {
  const styles = [['mixamorig:Hips', 'mixamorig:Head', 'mixamorig:LeftArm', 'mixamorig:RightArm'], ['pelvis', 'head', 'upperarm_l', 'upperarm_r'], ['Bip01 Pelvis', 'Bip01 Head', 'Bip01 L UpperArm', 'Bip01 R UpperArm'], ['hips', 'head', 'shoulder.L', 'shoulder.R']];
  for (const names of styles) {
    const f = person(names);
    assert.deepEqual([f.bones, f.turn, f.lies], [4, undefined, undefined], names[0]);
    // the turn undoes how the body was turned
    assert.equal(person(names, Math.PI / 2).turn, -1.57, names[0]);
    assert.equal(person(names, -Math.PI / 2).turn, 1.57, names[0]);
    assert.equal(Math.abs(person(names, Math.PI).turn), 3.14, names[0]);
    assert.equal(person(names, 0, true).lies, true, names[0]);
    assert.equal(person(names, 1).skeleton, f.skeleton);
  }
  assert.notEqual(person(styles[0]!).skeleton, person(styles[1]!).skeleton);
  assert.equal(person(['bone1', 'bone2', 'bone3', 'bone4']).turn, undefined, 'nothing is guessed');
});

test('the genie is told what was measured, in our own words only', () => {
  const text = wishPrompt({ wish: 'x', code: 'export default {}', history: [], assets: [{ id: `${'a'.repeat(32)}.glb`, name: 'Robot', kind: 'model', metres: [1, 2, 1], skeleton: 'abc123', turn: 1.57, lies: true, notes: ['A note.'] }] } as any);
  assert.match(JSON.stringify(text), /size: 1 x 2 x 1 m; skeleton kind: abc123; needs turn: 1\.57; lies down: try up: 'z'; note: A note\./);
});

const solids = (...parts: THREE.Mesh[]) => { const g = new THREE.Group(); g.add(...parts); g.updateMatrixWorld(true); return boxesFor(trianglesOf(THREE, g, new THREE.Matrix4())) as number[][]; };
const block = (w: number, h: number, d: number, x: number, y: number, z: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d)); m.position.set(x, y, z); return m; };
const inside = (boxes: number[][], x: number, y: number, z: number) => boxes.some((b) => x >= b[0]! && x <= b[3]! && y >= b[1]! && y <= b[4]! && z >= b[2]! && z <= b[5]!);
test('walls follow the shape', () => {
  const one = solids(block(2, 1, 3, 0, 0.5, 0));
  assert.equal(one.length, 1, 'a crate stays one box');
  assert.ok(one[0]!.every((v, i) => Math.abs(v - [-1, 0, -1.5, 1, 1, 1.5][i]!) < 1e-4));
  const arch = solids(block(1, 4, 1, -2, 2, 0), block(1, 4, 1, 2, 2, 0), block(5, 1, 1, 0, 4.5, 0));
  assert.ok(!inside(arch, 0, 1, 0) && inside(arch, -2, 1, 0) && inside(arch, 2, 1, 0) && inside(arch, 0, 4.5, 0));
  const table = solids(block(2, 0.1, 1, 0, 1, 0), ...[[-0.9, -0.4], [0.9, -0.4], [-0.9, 0.4], [0.9, 0.4]].map(([x, z]) => block(0.1, 1, 0.1, x!, 0.5, z!)));
  assert.ok(!inside(table, 0, 0.5, 0) && inside(table, 0, 1, 0) && inside(table, 0.9, 0.3, 0.4));
  const ball = solids(new THREE.Mesh(new THREE.SphereGeometry(3, 48, 32)));
  assert.ok(ball.length <= 32 && inside(ball, 0, 0, 0), 'a closed body is full');
  assert.deepEqual(solids(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([], 3)))), []);
});
