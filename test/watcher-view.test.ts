// Someone who comes to watch: the camera finds a player, the arrows are measured from the camera,
// and the starter games do not treat them as a player.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createWorld, step } from '../engine/runtime.js';
import field from '../games-templates/field/game.js';
import arena from '../games-templates/blank/game.js';
import colossus from '../games-templates/colossus/game.js';

const DT = 1 / 30;
type World = any;

function make(game: any = {}) {
  const sent: any[] = [];
  const errors: string[] = [];
  const world: World = createWorld({ THREE, headless: true, seed: 7, transport: (m: any) => sent.push(m), onError: (e: Error) => errors.push(e.message) });
  game.setup?.(world);
  const run = (seconds: number) => { for (let i = 0; i < Math.max(1, Math.round(seconds / DT)); i++) step(world, game, DT); };
  return { world, sent, errors, run };
}

const friend = (id: string, x: number, z: number, y = 0) => ({ id, name: `Friend ${id}`, state: { p: [x, y, z], y: 0, d: { hp: 100 } } });
const welcome = (world: World, watching: boolean, players: any[] = [], shared: any = {}) =>
  world.receive({ t: 'welcome', id: watching ? 'w1' : 'me1', hostId: 'h', watching, players, shared });

/** Is the player's middle on screen, and how far from the camera are they? */
function view(world: World, id: string) {
  const p = world.players.get(id).pos;
  const middle = new THREE.Vector3(p.x, p.y + 1, p.z);
  world.camera.updateMatrixWorld();
  const at = middle.clone().project(world.camera);
  const ahead = middle.clone().applyMatrix4(world.camera.matrixWorldInverse).z < 0;
  return { inView: ahead && Math.abs(at.x) < 0.9 && Math.abs(at.y) < 0.9, away: middle.distanceTo(world.camera.position) };
}
const framed = (world: World, id: string) => {
  const v = view(world, id);
  assert.ok(v.inView, 'the player is on screen');
  assert.ok(v.away >= 4 && v.away <= 15, `${v.away} away`);
};
const place = (world: World) => [...world.camera.position.toArray(), world.me.yaw, world.me.pitch];

test('a new watcher sees the player who is there', () => {
  for (const [x, z] of [[40, 30], [-25, -50], [0, 12]] as const) {
    const { world, run } = make();
    welcome(world, true, [friend('a', x, z)]);
    run(0.2);
    framed(world, 'a');
    assert.ok(world.me.pitch < 0, 'looking down at them');
  }
});

test('a wall in the way is looked around', () => {
  const { world, run } = make();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 1));
  wall.position.set(30, 6, 34);
  world.addSolid(wall);
  welcome(world, true, [friend('a', 30, 30)]);
  run(0.2);
  framed(world, 'a');
  const to = world.players.get('a').pos.clone().setY(1).sub(world.camera.position);
  const ray = new THREE.Ray(world.camera.position, to.clone().normalize());
  const struck = ray.intersectBox(new THREE.Box3().setFromObject(wall), new THREE.Vector3());
  assert.ok(!struck || struck.distanceTo(world.camera.position) > to.length(), 'nothing between');
});

test('with nobody there it waits, then frames the first who joins and is seen', () => {
  const { world, run } = make();
  welcome(world, true);
  run(1);
  const before = place(world);
  world.receive({ t: 'join', player: { id: 'a', name: 'A', state: null } });
  run(0.5);
  assert.deepEqual(place(world), before, 'joined but not seen yet');
  world.receive({ t: 'state', id: 'a', s: { p: [33, 0, -41], y: 0 } });
  run(0.5);
  framed(world, 'a');
});

test('a watcher who already moved or looked is left alone', () => {
  const acts: [string, (w: World) => void, (w: World) => void][] = [
    ['key', (w) => w.input.keyDown('KeyW'), (w) => w.input.keyUp('KeyW')],
    ['up', (w) => w.input.keyDown('Space', 'up'), (w) => w.input.keyUp('Space', 'up')],
    ['stick', (w) => { w.input.stick.x = 1; }, (w) => { w.input.stick.x = 0; }],
    ['look', (w) => { w.input.mouse.dx = 40; }, () => {}],
  ];
  for (const [name, start, end] of acts) {
    const { world, run } = make();
    welcome(world, true);
    run(0.2);
    start(world);
    run(0.1);
    end(world);
    const before = place(world);
    world.receive({ t: 'join', player: friend('a', 40, 40) });
    run(0.5);
    assert.deepEqual(place(world), before, name);
    // a reconnect does not yank the view either
    welcome(world, true, [friend('a', 40, 40)]);
    run(0.5);
    assert.deepEqual(place(world), before, `${name}, after reconnecting`);
  }
});

test('the camera is placed once for each welcome', () => {
  const { world, run } = make();
  welcome(world, true, [friend('a', 40, 30)]);
  run(0.2);
  const first = place(world);
  world.receive({ t: 'state', id: 'a', s: { p: [-60, 0, -60], y: 0 } });
  run(1);
  assert.deepEqual(place(world), first, 'it does not chase them');
  welcome(world, true, [friend('a', -60, -60)]); // reconnected, having touched nothing
  run(0.2);
  framed(world, 'a');
});

test('a game that takes the camera out of spectator mode is not fought', () => {
  const { world, run } = make({ update: (w: World) => { w.controller.mode = 'none'; w.camera.position.set(1, 2, 3); } });
  welcome(world, true, [friend('a', 40, 30)]);
  run(0.5);
  assert.deepEqual(world.camera.position.toArray(), [1, 2, 3]);
  assert.equal(world.me.yaw, 0);
});

test('arrows: from the camera for a watcher, as before for a player', () => {
  const watcher = make();
  welcome(watcher.world, true);
  watcher.run(0.2);
  const { camera, me } = watcher.world;
  // 5 behind the camera, wherever their unused body happens to be
  const behind = friend('a', camera.position.x + Math.sin(me.yaw) * 5, camera.position.z + Math.cos(me.yaw) * 5);
  watcher.world.input.mouse.dx = 0.001; // has looked around, so the camera stays put
  watcher.run(0.1);
  watcher.world.receive({ t: 'join', player: behind });
  watcher.run(0.1);
  assert.deepEqual(watcher.world.markers.map((m: any) => [m.id, m.kind]), [['a', 'friend']]);

  for (const [distance, expected] of [[5, 0], [13, 1]] as const) {
    const player = make();
    welcome(player.world, false, [friend('a', 0, distance)]); // behind a player who looks north
    player.run(0.2);
    assert.equal(player.world.markers.length, expected, `${distance} away`);
  }
});

const texts = (world: World) => [...world.hud.items.values()].map((i: any) => String(i.text ?? i.label ?? '')).join('\n');
const STARTERS = { field, arena, colossus };

test('the starters do not treat a watcher as a player', () => {
  for (const [name, game] of Object.entries(STARTERS)) {
    const { world, sent, errors, run } = make(game);
    const shared = name === 'arena' ? { star: { n: 1, spot: 0 }, scores: {} }
      : name === 'colossus' ? { phase: 'fight', hp: 1800, max: 1800, score: {}, yaw: 3, atk: { n: 1, type: 'slam', t: 0, spots: [[0, 8]] } }
      : {};
    welcome(world, true, [friend('a', 8, 12)], shared);
    // stand on the star, hold fire and drag, and stray past the edge of the field
    world.me.pos.set(0, 0, name === 'field' ? 90 : name === 'arena' ? 0 : 8);
    world.input.mouseDown();
    const stood = world.me.pos.clone();
    for (let i = 0; i < 90; i++) {
      step(world, game, DT);
      assert.ok(!/\bYou\b/.test(texts(world).replace('You are', '')), `${name}: ${texts(world)}`);
      assert.equal(world.hud.items.has('hello'), false);
      assert.equal(world.hud.items.has('hp'), false);
    }
    assert.deepEqual(world.hud.toasts, [], name);
    assert.deepEqual(errors, [], name);
    assert.deepEqual(sent.filter((m) => m.t !== 'ping'), [], `${name} sends nothing`);
    assert.ok(world.me.pos.distanceTo(stood) < 1e-6, `${name} leaves the watcher's body alone`);
    if (name === 'arena') {
      assert.match(world.hud.items.get('score').text, /Friend a/);
      assert.equal(world.hud.items.get('goal').text, 'Race to the star');
    }
    if (name === 'colossus') {
      assert.equal(world.hud.items.has('boss'), true);
      assert.equal(world.hud.items.has('tip'), false);
      assert.equal(world.controller.crosshair, false);
      assert.match(world.hud.items.get('board').text, /Friend a/);
      assert.equal(world.me.data.hp, 100);
      world.receive({ t: 'shared', s: { ...world.shared, phase: 'win', wait: 5 } });
      run(0.1);
      assert.match(world.hud.items.get('big').text, /THE COLOSSUS FALLS/);
      world.receive({ t: 'leave', id: 'a' });
      run(0.1);
      assert.equal(world.hud.items.has('board'), false);
    }
    if (name === 'arena') {
      world.receive({ t: 'leave', id: 'a' });
      run(0.1);
      assert.equal(world.hud.items.has('score'), false);
    }
  }
});

test('the starters still show a player what they showed before', () => {
  const start = (game: any) => {
    const world: World = createWorld({ THREE, headless: true, seed: 7 });
    game.setup(world);
    for (let i = 0; i < 5; i++) step(world, game, DT);
    return world;
  };
  assert.match(start(field).hud.items.get('hello').text, /Kick the ball/);
  const a = start(arena);
  assert.equal(a.hud.items.get('score').text, '★ 0  You');
  assert.equal(a.hud.items.get('goal').text, 'Race to the star');
  const c = start(colossus);
  assert.equal(c.hud.items.get('hp').label, 'HP 100');
  assert.ok(c.hud.items.has('boss') && c.hud.items.has('tip'));
  assert.equal(c.controller.crosshair, true);
  assert.deepEqual(c.hud.toasts.map((t: any) => t.text), ['Shoot its core. Jump the shockwave.']);
});
