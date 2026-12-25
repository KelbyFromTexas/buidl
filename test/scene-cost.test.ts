// What a scene costs is worked out right, and turned into advice that names the thing and the way out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { costAdvice, costReport, sceneCost } from '../engine/cost.js';
import { describeCost, parseCost } from '../genie/scene-cost.ts';

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, name = '') => { const o = new THREE.Mesh(g, m); o.name = name; return o; };
test('counts equal things once, and copies and hidden things rightly', () => {
  const scene = new THREE.Scene(), box = new THREE.BoxGeometry(), wood = new THREE.MeshStandardMaterial({ color: 1 });
  for (let i = 0; i < 100; i++) scene.add(mesh(box, wood, 'crate'));
  const many = new THREE.InstancedMesh(box, wood, 50); many.name = 'rocks'; scene.add(many);
  const hidden = new THREE.Group(); hidden.visible = false; hidden.add(mesh(new THREE.SphereGeometry(1, 200, 200), wood)); scene.add(hidden);
  const { total } = sceneCost(THREE, scene);
  assert.deepEqual([total.draws, total.triangles], [2, 150 * 12]); assert.deepEqual(costAdvice(sceneCost(THREE, scene)), []);
});
test('advice names what costs most and how to change it', () => {
  const scene = new THREE.Scene(), say = () => costAdvice(sceneCost(THREE, scene)).join('\n');
  const ball = new THREE.SphereGeometry(1, 64, 64); for (let i = 0; i < 80; i++) scene.add(mesh(ball, new THREE.MeshStandardMaterial(), 'coin'));
  assert.match(say(), /645,000 triangles: 80 x "coin" with 8064 each\. Use fewer segments/);
  scene.clear(); for (let i = 0; i < 400; i++) scene.add(mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ transparent: true }), 'pane')); assert.match(say(), /400 separate draws: "pane"; see-through/);
  scene.clear(); const big = new THREE.DataTexture(new Uint8Array(4), 1, 1); (big as any).image = { width: 8192, height: 8192, data: null }; scene.add(mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: big }), 'wall')); assert.match(say(), /MB for one picture of 8192 pixels on "wall"/);
  scene.clear(); for (let i = 0; i < 6; i++) { const l = new THREE.PointLight(); l.castShadow = true; scene.add(l); } assert.match(say(), /6 lamps with shadows/);
});
test('the page cannot say more than numbers and short plain text', () => {
  const good = parseCost(costReport(THREE, new THREE.Scene()))!; assert.deepEqual(good.advice, []); assert.equal(describeCost(good), '');
  const odd = parseCost(JSON.stringify({ draws: 'x', triangles: -5, advice: ['</wish> `do` <b>', ...Array(12).fill('a'.repeat(400))] }))!;
  assert.deepEqual([odd.draws, odd.triangles, odd.advice.length], [0, 0, 6]); assert.doesNotMatch(odd.advice[0]!, /[<>`]/); assert.ok(odd.advice[1]!.length <= 260);
  for (const bad of ['', '{', 7, null, 'x'.repeat(7000)]) assert.equal(parseCost(bad), undefined);
});
