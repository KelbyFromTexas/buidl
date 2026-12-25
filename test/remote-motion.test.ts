// What another computer moves is drawn a little in the past, so it moves evenly: the track on its own,
// then two worlds in one room.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createTrack } from '../engine/remote-motion.js';
// @ts-ignore plain JavaScript
import { createWorld, step } from '../engine/runtime.js';

const DT = 1 / 60;
const EVERY = 1 / 12;
const SPEED = 6;
const NORMAL = SPEED * DT;
/** A message: sent `n` intervals in, arriving on frame `at`. */
type Msg = { n: number; at: number };
const steady = (count: number): Msg[] => Array.from({ length: count }, (_, n) => ({ n, at: n * 5 }));

/** Draws at 60 frames a second a runner along x, and gives x for every frame. */
function draw(messages: Msg[], frames: number, place = (n: number) => n * EVERY * SPEED) {
  const track = createTrack({ interval: EVERY });
  const out = { x: 0, y: 0, z: 0, yaw: 0 };
  const xs: number[] = [];
  for (let f = 0; f < frames; f++) {
    for (const m of messages) if (m.at === f) track.push(f * DT, place(m.n), 0, 0, 0);
    track.sample(f * DT, out);
    xs.push(out.x);
  }
  return xs;
}
const steps = (xs: number[], from = 0, to = xs.length) => xs.slice(from + 1, to).map((x, i) => x - xs[from + i]!);
const even = (list: number[]) => {
  const mean = list.reduce((a, b) => a + b, 0) / list.length;
  for (const s of list) assert.ok(Math.abs(s - mean) <= mean * 0.1, `step ${s}, usually ${mean}`);
};
const onward = (xs: number[], most = 1.5) => {
  for (const s of steps(xs)) assert.ok(s >= -1e-9 && s <= NORMAL * most, `stepped ${s / NORMAL} normal steps`);
};

test('constant speed is drawn in even steps, which the old easing did not do', () => {
  even(steps(draw(steady(30), 150), 12));
  const old: number[] = [];
  let x = 0, target = 0;
  for (let f = 0; f < 150; f++) {
    if (f % 5 === 0) target = (f / 5) * EVERY * SPEED;
    x += (target - x) * (1 - Math.exp(-DT * 14));
    old.push(x);
  }
  assert.throws(() => even(steps(old, 12)));
});

test('a turn past half a circle goes the short way', () => {
  const track = createTrack({ interval: EVERY });
  const out = { x: 0, y: 0, z: 0, yaw: 0 };
  track.reset(0, 0, 0, 3.0, 0);
  track.push(EVERY, 0, 0, 0, -3.0);
  for (let t = EVERY; t < 0.3; t += DT) {
    track.sample(t, out);
    assert.ok(Math.abs(out.yaw) >= 2.99, `yaw ${out.yaw}`);
  }
  assert.ok(Math.abs(Math.atan2(Math.sin(out.yaw + 3), Math.cos(out.yaw + 3))) < 0.3);
});

test('after a pause the first move is not stretched over the pause', () => {
  // still, a repeat a second later, then off at full speed
  const messages = [{ n: 0, at: 0 }, { n: 0, at: 60 }, ...Array.from({ length: 12 }, (_, i) => ({ n: i + 1, at: 90 + i * 5 }))];
  const xs = draw(messages, 140);
  onward(xs, 1.1);
  assert.equal(xs[89], 0);
  even(steps(xs, 100, 140));
});

test('messages in a bunch, late, or lost never send it backwards or make it leap', () => {
  const bunched = steady(30).map((m) => (m.n >= 8 && m.n <= 10 ? { n: m.n, at: 50 } : m));
  const late = steady(30).map((m) => (m.n === 8 ? { n: m.n, at: m.at + 4 } : m));
  const stalled = steady(30).map((m) => (m.n >= 8 && m.n <= 10 ? { n: m.n, at: 53 } : m)); // 0.2 s of silence
  for (const list of [bunched, late, stalled]) {
    const xs = draw(list, 140);
    onward(xs);
    even(steps(xs, 125, 140));
  }
  const xs = draw(steady(30).filter((m) => m.n !== 8), 140);
  onward(xs);
  even(steps(xs, 12, 140));
});

test('a long silence eases back to the last known place, then catches up going forward', () => {
  const xs = draw(steady(40).map((m) => (m.n >= 8 && m.n <= 17 ? { n: m.n, at: 85 } : m)), 200);
  for (const s of steps(xs)) assert.ok(Math.abs(s) <= NORMAL * 3, `stepped ${s / NORMAL} normal steps`);
  assert.equal(xs[84], 7 * EVERY * SPEED);
  onward(xs.slice(85), 3);
  even(steps(xs, 185, 200));
});

test('out of data it carries on for a tenth of a second, holds, and ends on the last place sent', () => {
  const xs = draw(steady(13), 100);
  const sent = 12 * EVERY * SPEED, dry = 60 + 7.5; // the last message, then the delay
  const most = Math.max(...xs);
  assert.ok(Math.abs(most - sent - SPEED * 0.1) < 0.02, `guessed ${most - sent} m past`);
  const top = Math.ceil(dry + 6); // a tenth of a second of guessing
  assert.equal(xs[top + 1], xs[top + 3]); // standing
  assert.equal(xs[60 + 30], sent); // half a second after the last message
  assert.equal(xs[99], sent);
});

test('a jump of more than 8 metres is instant', () => {
  const xs = draw(steady(10), 60, (n) => (n < 6 ? n * 0.5 : 100 + n * 0.5));
  assert.equal(xs[30], 103);
  assert.ok(xs[29]! < 4);
});

/** Two worlds and a room that hands each message on at the next frame, or drops it. */
function pair(setup: (world: any) => void, speed: { run: boolean }) {
  const inbox: [string[], string[]] = [[], []];
  const worlds: any[] = [0, 1].map((i) => createWorld({
    THREE, headless: true, player: { id: `p${i}`, name: `P${i}` },
    transport: (m: any) => {
      const to = inbox[1 - i]!;
      if (m.t === 'state') to.push(JSON.stringify({ t: 'state', id: `p${i}`, s: m.s }));
      else if (m.t === 'event') to.push(JSON.stringify({ ...m, from: `p${i}` }));
    },
    onError: (e: Error) => assert.fail(e),
  }));
  worlds.forEach((world, i) => {
    setup(world);
    world.receive({ t: 'welcome', id: `p${i}`, hostId: 'p0', players: [{ id: `p${1 - i}`, name: 'other', state: null }], shared: {} });
  });
  return (frames: number, each?: () => void) => {
    for (let f = 0; f < frames; f++) {
      worlds.forEach((world, i) => {
        for (const text of inbox[i]!.splice(0)) world.receive(JSON.parse(text));
        step(world, i === 0 ? { update: (w: any) => {
          const t = w.things.get('cart');
          if (speed.run) t.state.x += 3 * DT;
        } } : {}, DT);
      });
      each?.();
    }
    return worlds;
  };
}

test('a guest sees a walking player and a host-moved thing move evenly and arrive', () => {
  const speed = { run: false };
  const run = pair((world) => {
    world.thing('cart', { make: () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()), state: { x: 0, z: -20 } });
  }, speed);
  const [host, guest] = run(30);
  host.input.keyDown('KeyD');
  speed.run = true;
  run(60);
  const player: number[] = [], cart: number[] = [];
  const object = guest.things.get('cart').object;
  run(90, () => {
    player.push(guest.players.get('p0').pos.x);
    cart.push(object.position.x);
  });
  even(steps(player));
  even(steps(cart));
  const p = guest.players.get('p0');
  assert.equal(p.target.x, Math.round(p.target.x * 100) / 100);
  assert.ok(p.target.x - p.pos.x > 0.3, 'target is still the newest place, pos is drawn behind it');
  host.input.keyUp('KeyD');
  speed.run = false;
  const stopped = { p: 0, c: 0 };
  run(30, () => {
    stopped.p = guest.players.get('p0').pos.x;
    stopped.c = object.position.x;
  });
  run(6);
  assert.ok(Math.abs(stopped.c - host.things.get('cart').state.x) < 0.01, `cart ${stopped.c} / ${host.things.get('cart').state.x}`);
  assert.ok(Math.abs(stopped.p - host.me.pos.x) < 0.02, `player ${stopped.p} / ${host.me.pos.x}`);

  // the guest's own code moving it: the plain easing, until the host speaks again
  const state = guest.things.get('cart').state;
  state.x += 2;
  run(60);
  assert.ok(Math.abs(object.position.x - state.x) < 0.01);
});

test('a ground-placed thing that is given a height rises from where it is, not from zero', () => {
  const run = pair((world) => {
    world.thing('crate', { make: () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()), state: { x: 0, z: -20 } });
    world.groundAt = () => 5; // raised ground, after the thing measured how it stands
  }, { run: false });
  const [host, guest] = run(30);
  const state = host.things.get('crate').state;
  state.x = 1;
  run(60);
  const object = guest.things.get('crate').object;
  const from = object.position.y;
  state.y = from + 1;
  let low = from;
  run(60, () => { low = Math.min(low, object.position.y); });
  assert.ok(low >= from - 1e-6, `dipped from ${from} to ${low}`);
  assert.ok(Math.abs(object.position.y - state.y) < 0.01);
});
