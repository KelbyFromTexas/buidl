import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';
import { testGame } from '../genie/test-game.ts';

test('fx builds headless and cleans up', () => {
  const world = createWorld({ THREE, headless: true, player: { id: 'a', name: 'A' } });
  const fire = world.fx.emitter('fire', { at: [0, 1, 0] });
  const water = world.fx.water({ size: 10 });
  const map = world.fx.tilemap(['##', '#.'], { '#': { color: 0xff0000 } });
  const sprite = world.fx.sprite(['r.', '.r'], { r: 'red' });
  for (let i = 0; i < 20; i++) step(world, {}, 0.05);
  assert.equal(map.children.filter((c: any) => !c.visible).length, 3);
  assert.equal(world.fx.emitter('__proto__').object.isPoints, true);
  fire.stop();
  water.stop();
  sprite.stop();
  assert.equal(water.parent, null);
  assert.equal(fire.object.parent, null);
});

const GAME = `export default { title: 'fx', setup(world) {
  world.kit.sky(); world.kit.terrain({ hills: 0 });
  world.fx.water({ at: [-8, 0.3, -8], size: 8 });
  world.fx.emitter('fire', { at: [2, 0.2, -5] });
  world.fx.emitter('snow', { at: [0, 0, -6] });
  world.fx.sprite(['.kk.', 'kyyk', 'kyyk', '.kk.'], { k: '#222', y: '#fd3' }, { at: [-2, 0, -4] });
  world.fx.tilemap(['####', '#..#'], { '#': { color: '#c65', height: 1.5 } }, { at: [4, 0, -12] });
  world.fx.post({ bloom: 0.5 });
} };`;

test('fx runs in a real browser, glow included', { timeout: 90000 }, async () => {
  const result = await testGame(GAME);
  assert.deepEqual(result.errors, []);
  assert.ok(result.ok);
  const { writeFile, mkdir } = await import('node:fs/promises');
  await mkdir('data/scratch', { recursive: true });
  if (result.screenshot) await writeFile('data/scratch/fx.png', result.screenshot);
});
