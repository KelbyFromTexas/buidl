import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';
import { testGame } from '../genie/test-game.ts';

const make = () => createWorld({ THREE, headless: true, player: { id: 'a', name: 'A' }, seed: 3 }) as any;
const run = (world: any, seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 20); i++) step(world, {}, 0.05);
};

test('a character walks around a wall, and a sealed goal has no path', () => {
  const world = make();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(8, 3, 1));
  wall.position.set(0, 1.5, -10);
  world.addSolid(wall);
  const walker = world.ai.agent(new THREE.Object3D(), { speed: 6 });
  walker.object.position.set(0, 0, -6);
  assert.ok(walker.goTo([0, 0, -14]));
  let through = false;
  for (let i = 0; i < 120; i++) {
    step(world, {}, 0.05);
    const p = walker.object.position;
    if (Math.abs(p.x) < 4 && Math.abs(p.z + 10) < 0.5) through = true;
  }
  assert.ok(!through, 'walked through the wall');
  assert.ok(Math.abs(walker.object.position.z + 14) < 0.1);
  assert.equal(world.ai.path({ x: 0, z: 0 }, { x: 0, z: -10 }, { limit: 500 }), null);
});

test('behavior trees, boss phases, dungeons, weather and menus', () => {
  const world = make();
  const { bt } = world.ai;
  const log: string[] = [];
  const tree = bt.selector(bt.sequence(bt.when((c: any) => c.hungry), bt.do(() => { log.push('eat'); })), bt.do(() => { log.push('walk'); }));
  tree({ hungry: false });
  tree({ hungry: true });
  assert.deepEqual(log, ['walk', 'eat']);
  const f = world.play.fighter({ hp: 100, safeFor: 0 });
  const boss = world.ai.boss(f, [{ below: 0.2 }, { below: 0.6 }]);
  f.damage(90);
  boss.update();
  assert.equal(boss.phase, 2);

  const { rows, rooms } = world.gen.dungeon({ rooms: 6 });
  assert.ok(rooms.length >= 3);
  const seen = new Set<string>();
  const todo = [[rooms[0].cx, rooms[0].cz]];
  while (todo.length) {
    const [x, z] = todo.pop()!;
    if (rows[z!]![x!] !== '.' || seen.has(`${x},${z}`)) continue;
    seen.add(`${x},${z}`);
    todo.push([x! + 1, z!], [x! - 1, z!], [x!, z! + 1], [x!, z! - 1]);
  }
  for (const r of rooms) assert.ok(seen.has(`${r.cx},${r.cz}`), 'every room is reachable');

  world.gen.weather('fog');
  assert.ok(world.scene.fog);
  world.gen.weather('clear');
  assert.ok(!world.scene.fog);

  let picked = '';
  world.hud.menu('Pick', ['Sword', 'Bow'], (_: number, item: string) => { picked = item; });
  world.input.keyDown('KeyX');
  run(world, 0.1);
  assert.equal(picked, 'Bow');
  assert.ok(!world.hud.items.has('menu'));
});

test('talking character, weather, map and board run in a real browser', { timeout: 90000 }, async () => {
  const result = await testGame(`export default { title: 'town', setup(world) {
    world.kit.sky(); world.kit.terrain({ hills: 0 });
    const body = new world.THREE.Mesh(new world.THREE.CapsuleGeometry(0.4, 1).translate(0, 0.9, 0), new world.THREE.MeshLambertMaterial({ color: 0x8855cc }));
    body.position.set(-3, 0, -6);
    this.ann = world.ai.agent(body, { speed: 2 });
    this.ann.wander(3);
    this.ann.talk({ start: { who: 'Ann', text: 'Hello!' } });
    world.gen.weather('snow');
  }, update(world) {
    world.hud.map([{ x: -3, z: -6, color: '#c8f' }, { x: 10, z: 4, color: '#fd6' }]);
    world.hud.board('Sheep found', { Ann: 2, You: 5 }, { pos: 'top-left' });
  } };`);
  assert.deepEqual(result.errors, []);
  const { writeFile } = await import('node:fs/promises');
  if (result.screenshot) await writeFile('data/scratch/town.png', result.screenshot);
});
