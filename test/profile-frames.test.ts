// The frame profiler: parts of the thread's time, overlapping passes, long frames and what fills the memory.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { contents, covered, createProfiler, passName, textureBytes } from '../engine/profile.js';
import { parseFrameMessage } from '../web/src/protocol.ts';

test('passes that overlap are not counted twice', () => {
  assert.equal(covered([[0, 4], [2, 5], [7, 8]]), 6); assert.equal(covered([[0, 10], [2, 3]]), 10); assert.equal(covered([]), 0);
});

test('passes are named by what they are for', () => {
  const names = (x: object, now = '') => passName(x as any, now);
  assert.equal(names([{ name: 'Meadow: begin' }]), 'grass'); assert.equal(names({ isComputeNode: true, name: 'Clustered Lighting / Update' }), 'lamps'); assert.equal(names([{ name: '' }]), 'other computing');
  assert.equal(names({ textures: [], depthTexture: { name: 'Shadow / Depth' } }, 'scene'), 'shadows'); assert.equal(names({ textures: null, depthTexture: { name: 'Lamp shadows' } }), 'lamp shadows');
  assert.equal(names({ textures: [{ name: 'x' }] }, 'glow: down 3'), 'glow'); assert.equal(names({ textures: [{ name: 'x' }] }, 'finish with glow and air'), 'finish'); assert.equal(names({}), 'scene');
});

test('memory: shared parts count once, the largest come first', () => {
  const t = new THREE.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64), scene = new THREE.Scene(), g = new THREE.BoxGeometry(); t.name = 'bricks';
  assert.equal(textureBytes(THREE, t), 64 * 64 * 4); t.generateMipmaps = true; assert.equal(textureBytes(THREE, t), Math.round(64 * 64 * 4 * 4 / 3));
  const again = t.clone(); for (const map of [t, again]) scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map })));
  const all = contents(THREE, scene); assert.deepEqual(all.map((x) => [x.kind, x.name]), [['texture', 'bricks'], ['shape', 'BoxGeometry']]);
  assert.equal(all[1]!.bytes, 24 * (12 + 12 + 8) + 72);
});

test('the time of a frame goes to its parts, and a long one says why', () => {
  let t = 0; const renderer: any = { info: { programs: [1, 2], memory: { textures: 3 } }, shadowMap: { render() {} }, getContext: () => ({ getExtension: () => null }) }, world: any = {};
  const p = createProfiler({ THREE, world, renderer: () => renderer, now: () => t } as any) as any;
  p.lap('game code'); assert.equal(p.report(), null); assert.equal(world.timing, undefined);
  p.set(true); assert.equal(world.timing, p);
  const frame = (interval: number, game: number, draw: number) => { p.begin(interval); p.lap('game code'); t += game; p.lap('drawing'); t += draw; p.end(game + draw); };
  for (let i = 0; i < 80; i++) frame(16, 2, 3);
  p.begin(16); p.lap('game code'); t += 70; p.lap('drawing'); t += 2; renderer.info.programs.push(3); p.end(72);
  p.begin(80); p.end(1); p.begin(90); p.end(1);
  const r = p.report();
  assert.deepEqual(r.long.map((l: any) => [l.ms, l.part, l.partMs, l.shaders]), [[80, 'game code', 70, 1], [90, 'waiting', 0, 0]]);
  assert.equal(r.frame.middle, 16); assert.equal(r.frame.worst, 90); assert.equal(r.gpu, null); assert.ok(r.cpu['game code'] > 2 && r.cpu.drawing > 2);
  p.set(false); assert.equal(world.timing, null); assert.equal(p.report(), null);
});

test('the studio takes only plain, bounded numbers from a game', () => {
  const send = (profile: unknown) => { const m = parseFrameMessage({ genie: 1, type: 'inspect', lines: [], things: [], stats: {}, profile }); assert.ok(m?.type === 'inspect'); return m.data.profile; };
  for (const bad of [undefined, null, 5, {}, { frame: {}, memory: 3 }]) assert.equal(send(bad), null);
  const p = send({ frame: { middle: 'x' }, cpu: { ['a'.repeat(99)]: Infinity, ...Object.fromEntries(Array.from({ length: 99 }, (_, i) => ['k' + i, 1])) }, gpu: null, long: Array(99).fill({ part: {}, ms: 5 }), memory: { largest: Array(99).fill({ name: 'n'.repeat(999), bytes: -1 }) } })!;
  assert.equal(p.cpu.length, 24); assert.deepEqual(p.cpu[0], ['a'.repeat(40), 0]); assert.equal(p.gpu, null); assert.equal(p.long.length, 8); assert.equal(p.long[0]!.part, ''); assert.equal(p.memory.largest.length, 6); assert.equal(p.memory.largest[0]!.name.length, 60);
});
