// What auto quality aims for: 60 frames a second on a desktop, at least 30 elsewhere, and never at the cost of the game.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createGraphics, deviceProfile, graphicsDriver } from '../engine/graphics.js';
import { createWorld } from '../engine/runtime.js';

const DESKTOP = { card: 'NVIDIA GeForce RTX 3060' }, LAPTOP = { card: 'Intel(R) UHD Graphics 620' }, PHONE = { card: 'Mali-G52', coarse: true };
type State = { tier: string; resolutionScale: number };
/** Plays for `seconds` on a device where a frame costs what `cost` says; `game` of it is the game's own code. */
function play(facts: object, cost: (s: State) => number, { seconds = 40, game = 0, upscale = false } = {}) {
  const g = createGraphics() as any, d = graphicsDriver(g) as any; let ms = 0;
  d.bind(deviceProfile(facts as any), () => {}, true, upscale); d.viewport(1280, 720, 1, false);
  const seen: string[] = []; for (let t = 0; t < seconds * 1000; t += ms) { const s = g.get(); ms = cost(s); d.sample(ms, game); const now = `${s.tier} ${s.resolutionScale}`; if (seen.at(-1) !== now) seen.push(now); }
  return { ...g.get() as State, ms, seen, by: g.get().diagnostics.limitedBy };
}
const TIER: Record<string, number> = { low: 0.4, balanced: 0.7, high: 1 };

test('a desktop gives up quality until it holds 60', () => {
  const r = play(DESKTOP, (s) => 24 * TIER[s.tier]!); assert.equal(r.tier, 'balanced', r.seen.join()); assert.ok(r.ms < 18);
  const up = play(DESKTOP, (s) => 24 * TIER[s.tier]! * s.resolutionScale ** 2, { upscale: true }); assert.equal(up.tier, 'high', up.seen.join()); assert.ok(up.resolutionScale < 1 && up.ms < 20.5);
});

test('a weaker device keeps its shadows and detail at 30, and loses them below', () => {
  assert.equal(play(LAPTOP, () => 33.3).tier, 'balanced'); assert.equal(play(PHONE, () => 33.3).tier, 'balanced');
  const slow = play(PHONE, (s) => 60 * TIER[s.tier]!); assert.equal(slow.tier, 'low', slow.seen.join()); assert.ok(slow.ms < 34);
  const fewer = play(PHONE, (s) => 4 + 26 * s.resolutionScale ** 2); assert.equal(fewer.tier, 'balanced'); assert.ok(fewer.ms < 20.5, '60 where fewer pixels are enough');
});

test('when the game itself takes the time, the picture stays', () => {
  for (const facts of [DESKTOP, PHONE]) for (const upscale of [false, true]) { const r = play(facts, () => 40, { game: 32, upscale }); assert.equal(r.seen.length, 1, r.seen.join()); assert.equal(r.by, 'game'); }
});

test('a display or a browser that sets a slower pace gets the picture back', () => {
  for (const [facts, tier] of [[DESKTOP, 'high'], [PHONE, 'balanced']] as const) { const r = play(facts, () => 40); assert.equal(`${r.tier} ${r.resolutionScale}`, `${tier} 1`, r.seen.join()); assert.equal(r.by, 'other'); assert.ok(r.seen.length <= 8, r.seen.join()); }
});

test('single long frames are not a slow device, at any frame rate', () => {
  let n = 0; const queue = play(DESKTOP, () => (++n % 200 === 0 ? 170 : 1), { seconds: 20 }); assert.deepEqual(queue.seen, ['high 1']);
  n = 0; const loading = play(DESKTOP, () => (++n % 20 === 0 ? 90 : 16.7), { seconds: 20 }); assert.deepEqual(loading.seen, ['high 1']);
});

test('the same game goes the same way at every quality', () => {
  const run = (quality: string) => {
    const w: any = createWorld({ THREE, headless: true, player: { id: 'a', name: 'A' } } as any); graphicsDriver(w.graphics)!.setPlayer(quality);
    const ball = w.add(new THREE.Mesh(new THREE.SphereGeometry(0.5), new THREE.MeshStandardMaterial())); w.kit.terrain({ size: 60 });
    let v = 0; for (let i = 0; i < 240; i++) w.step({ update(world: any, dt: number) { v -= 9.8 * dt; ball.position.y += v * dt; const floor = world.kit.heightAt?.(0, 0) ?? 0; if (ball.position.y < floor) { ball.position.y = floor; v *= -0.7; } } }, 1 / 60);
    return JSON.stringify([w.time, w.frame, ball.position.toArray(), w.camera.position.toArray(), w.me?.position?.toArray?.() ?? null]);
  };
  const all = ['low', 'balanced', 'high'].map(run); assert.equal(all[0], all[2]); assert.equal(all[1], all[2]);
});
