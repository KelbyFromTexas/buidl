// `guests: true` physics: guests push and drive through the host. Several real worlds with real Rapier in one room.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
// @ts-ignore plain JavaScript
import { createWorld, step } from '../engine/runtime.js';
// @ts-ignore plain JavaScript
import { createPhysics } from '../engine/physics.js';

await RAPIER.init();

const DT = 1 / 60;
const MAX_BYTES = 8 * 1024;
const RATE = 40;
type World = any;
type Msg = any;

/** The room server's rules (server/rooms.ts) without sockets, on simulated time. Copied from engine.test.ts. */
function room(game: any) {
  type Client = { id: string; world: World; inbox: string[]; outbox: string[]; state: unknown; errors: string[]; silent: boolean; car?: any; box?: any; [k: string]: any };
  const clients: Client[] = [];
  const log: { from: string; msg: Msg; bytes: number; at: number }[] = [];
  let shared: unknown = {};
  let next = 0;
  let now = 0;

  const deliver = (to: Client, msg: Msg) => to.inbox.push(JSON.stringify(msg));
  const others = (c: Client, msg: Msg) => { for (const o of clients) if (o !== c) deliver(o, msg); };

  function relay(c: Client, text: string) {
    const msg = JSON.parse(text);
    log.push({ from: c.id, msg, bytes: Buffer.byteLength(text), at: now });
    if (msg.t === 'state') {
      c.state = msg.s;
      others(c, { t: 'state', id: c.id, s: msg.s });
    } else if (msg.t === 'shared') {
      if (clients[0] !== c) return;
      shared = msg.s;
      others(c, { t: 'shared', s: msg.s });
    } else if (msg.t === 'event') {
      const out = { t: 'event', name: msg.name, data: msg.data, from: c.id };
      if (msg.to == null) others(c, out);
      else {
        const target = clients.find((o) => o.id === msg.to);
        if (target && target !== c) deliver(target, out);
      }
    }
  }

  return {
    log,
    join(watching = false) {
      const c: Client = { id: `p${++next}`, world: null, inbox: [], outbox: [], state: null, errors: [], silent: false };
      c.world = createWorld({
        THREE,
        headless: true,
        player: { id: 'me', name: `Player ${next}` },
        transport: (m: Msg) => c.outbox.push(JSON.stringify(m)),
        onError: (e: Error) => c.errors.push(e.message),
      });
      c.world.physics = createPhysics(c.world, RAPIER, (e: Error) => c.errors.push(e.message));
      game.setup(c.world, c);
      clients.push(c);
      deliver(c, {
        t: 'welcome', id: c.id, hostId: clients[0]!.id, shared, watching,
        players: clients.filter((o) => o !== c).map((o) => ({ id: o.id, name: o.world.me.name, state: o.state })),
      });
      if (!watching) others(c, { t: 'join', player: { id: c.id, name: c.world.me.name, state: null } });
      return c;
    },
    leave(c: Client) {
      const wasHost = clients[0] === c;
      clients.splice(clients.indexOf(c), 1);
      others(c, { t: 'leave', id: c.id });
      if (wasHost && clients[0]) others(c, { t: 'host', hostId: clients[0].id });
    },
    run(seconds: number, each?: () => void) {
      for (let f = 0; f < Math.round(seconds / DT); f++) {
        now += DT;
        each?.();
        for (const c of clients) {
          for (const text of c.inbox.splice(0)) c.world.receive(JSON.parse(text));
          step(c.world, { update: c.update }, DT);
        }
        for (const c of clients) for (const text of c.outbox.splice(0)) if (!c.silent) relay(c, text);
      }
    },
  };
}
type Room = ReturnType<typeof room>;

/** No message over 8 KB, never more than 40 from one player in a second, and at most 10 of them for physics. */
function withinLimits(log: Room['log']) {
  const times = new Map<string, { at: number; physics: boolean }[]>();
  for (const m of log) {
    assert.ok(m.bytes <= MAX_BYTES, `${m.msg.t} ${m.msg.name ?? ''} is ${m.bytes} bytes`);
    const list = times.get(m.from) ?? [];
    times.set(m.from, list);
    list.push({ at: m.at, physics: m.msg.name === 'physics:guest' });
    while (m.at - list[0]!.at >= 1 - 1e-6) list.shift();
    assert.ok(list.length <= RATE, `${m.from} sent ${list.length} messages in a second`);
    assert.ok(list.filter((e) => e.physics).length <= 10, `${m.from} sent too many physics messages`);
  }
}
const asked = (r: Room, from?: string) => r.log.filter((m) => m.msg.name === 'physics:guest' && (!from || m.from === from));
const clean = (...clients: { errors: string[] }[]) => { for (const c of clients) assert.deepEqual(c.errors, []); };

// ---- crates ----
const crates = (guests: boolean) => ({
  setup(world: World, c: any) {
    c.box = world.physics.body({ id: 'box', at: [0, 0.5, -3], ...(guests ? { guests: true } : {}) });
  },
});
const pair = (game: any, names = 2) => {
  const r = room(game);
  const all = Array.from({ length: names }, () => r.join());
  all.forEach((c, i) => c.world.me.pos.set(i * 2 - 2, 0, 1));
  r.run(1.5);
  return [r, ...all] as const;
};
const hostZ = (c: any) => c.box.rigid.translation().z;

test("a guest's push moves a guests:true crate for everybody, and so do spin and setVelocity", () => {
  const [r, host, guest] = pair(crates(true));
  guest!.box.push([0, 0, -8]);
  r.run(1.5);
  assert.ok(hostZ(host) < -3.8, `host crate at ${hostZ(host)}`);
  assert.ok(Math.abs(guest!.box.position.z - host!.box.position.z) < 0.2, 'the guest sees it move');
  assert.equal(asked(r).length, 1);

  const before = hostZ(host);
  guest!.box.push([0, 0, -50]); // setVelocity replaces what was pushed before it
  guest!.box.setVelocity([0, 0, 9]);
  guest!.box.setVelocity([0, 3, 4]);
  r.run(1.5);
  assert.ok(hostZ(host) > before + 0.5, `host crate at ${hostZ(host)}`);
  assert.deepEqual(asked(r).at(-1)!.msg.data.b, [['box', [0, 3, 4], null, null]]);

  guest!.box.spin([0, 1, 0]);
  guest!.box.spin([0, 1, 0]);
  r.run(0.3);
  assert.deepEqual(asked(r).at(-1)!.msg.data.b, [['box', null, null, [0, 2, 0]]]);
  withinLimits(r.log);
  clean(host!, guest!);
});

test('without the option the same calls do nothing and send nothing', () => {
  const [r, host, guest] = pair(crates(false));
  const car = guest!.world.physics.vehicle({ id: 'car', at: [8, 1, 0] });
  host!.world.physics.vehicle({ id: 'car', at: [8, 1, 0] });
  const before = hostZ(host);
  Object.assign(guest!.world.controller, { mode: 'follow', target: car.chassis.object });
  r.run(1, () => { guest!.box.push([0, 0, -8]); guest!.box.setVelocity([0, 0, -8]); guest!.box.spin([1, 1, 1]); car.drive({ throttle: 1 }); });
  assert.ok(Math.abs(hostZ(host) - before) < 0.05);
  assert.equal(asked(r).length, 0);
  clean(host!, guest!);
});

test('pushing every frame stays within the message limits, and watchers send nothing', () => {
  const [r, host, guest] = pair(crates(true));
  const watcher = r.join(true);
  r.run(0.5);
  r.run(3, () => { guest!.box.push([0.01, 0, 0]); watcher.box.push([0, 0, -8]); });
  const n = asked(r, guest!.id).length;
  assert.ok(n >= 12 && n <= 30, `${n} messages in 3 s`);
  assert.equal(asked(r, watcher.id).length, 0);
  withinLimits(r.log);
  clean(host!, guest!, watcher);
});

test('far-away, unknown, broken and huge requests are ignored or limited', () => {
  const [r, host, guest] = pair(crates(true));
  host!.world.physics.body({ id: 'plain', at: [2, 0.5, -3] });
  const send = (data: unknown) => { guest!.world.send('physics:guest', data, host!.id); r.run(0.2); };
  const still = () => {
    const v = host!.box.rigid.linvel();
    assert.ok(Math.hypot(v.x, v.y, v.z) < 0.2 && Math.abs(hostZ(host) + 3) < 0.05, `moved: ${hostZ(host)}`);
  };
  for (const data of [null, 7, 'x', { b: 1, c: 2 }, { b: [null, 4, [], ['nope', null, [0, 0, -9]], ['__proto__', [1, 1, 1]]] },
    { b: [['box', [0, 0, NaN], [0, null, -9], ['1', 2, 3]]] },
    { b: [['box', [0, 0], [0, 0, -9, 1]]] }, { b: [['plain', [0, 0, -9]]] }, { c: [['box', 1, 0, 0], ['car', NaN, 0, 0]] }]) send(data);
  still();
  assert.ok(Math.abs(host!.world.physics.bodies.find((h: any) => h.id === 'plain').position.z + 3) < 0.05);

  guest!.world.me.pos.set(0, 0, 30);
  r.run(1.5);
  guest!.box.push([0, 0, -8]);
  r.run(1);
  still();

  guest!.world.me.pos.set(0, 0, 1);
  r.run(1.5);
  send({ b: [['box', [0, 0, -1e9]]] });
  const v = host!.box.rigid.linvel();
  assert.ok(v.z < -1 && v.z >= -30.01, `speed ${v.z}`);

  // a flood: only so many are used in a second
  let used = 0;
  const real = host!.box.rigid.applyImpulse.bind(host!.box.rigid);
  host!.box.rigid.applyImpulse = (...a: unknown[]) => { used++; real(...a); };
  host!.box.rigid.setTranslation({ x: 0, y: 0.5, z: -3 }, true);
  host!.box.rigid.setLinvel({ x: 0, y: 0, z: 0 }, true);
  r.run(2);
  for (let i = 0; i < 200; i++) guest!.outbox.push(JSON.stringify({ t: 'event', name: 'physics:guest', data: { b: [['box', null, [0, 0.01, 0]]] }, to: host!.id }));
  r.run(0.1);
  assert.equal(used, 15);
  clean(host!, guest!);
});

test('one message, or a stream of them, cannot fling a body faster than the limit', () => {
  const [r, host, guest] = pair(crates(true));
  const speed = () => { const v = host!.box.rigid.linvel(); return Math.hypot(v.x, v.y, v.z); };
  const huge = ['box', null, [0, 0, -1e9]];
  guest!.world.send('physics:guest', { b: Array(16).fill(huge) }, host!.id);
  r.run(2 * DT);
  assert.ok(speed() > 1 && speed() <= 30.01, `speed ${speed()}`);
  for (let i = 0; i < 15; i++) guest!.world.send('physics:guest', { b: [huge] }, host!.id);
  r.run(2 * DT);
  assert.ok(speed() <= 30.01, `speed ${speed()}`);
  clean(host!, guest!);
});

test('a push or velocity set in setup, before the room has a host, still happens', () => {
  const [r, host, guest] = pair({
    setup(world: World, c: any) {
      c.box = world.physics.body({ id: 'box', at: [0, 0.5, -3], guests: true });
      c.box.setVelocity([0, 0, -8]);
    },
  });
  r.run(0.5);
  assert.ok(hostZ(host) < -3.8, `host crate at ${hostZ(host)}`);
  assert.equal(asked(r).length, 0);
  clean(host!, guest!);
});

// ---- cars ----
const cars = {
  setup(world: World, c: any) {
    c.car = world.physics.vehicle({ id: 'car', at: [0, 1, 20], guests: true });
  },
};
const board = (c: any) => Object.assign(c.world.controller, { mode: 'follow', target: c.car.chassis.object });
const alight = (c: any) => Object.assign(c.world.controller, { mode: 'third', target: null });
const z = (c: any) => c.car.chassis.rigid.translation().z;
/** Everyone runs the same code, as the guide shows it: keys drive the car only from the seat. */
const drivers = (...all: any[]) => {
  for (const c of all) {
    c.keys = { throttle: 0, steer: 0 };
    c.update = () => { if (c.world.controller.mode === 'follow') c.car.drive(c.keys); };
  }
};

test('a guest drives for everyone; the host and a second rider cannot take the wheel; leaving the seat stops it', () => {
  const [r, host, one, two] = pair(cars, 3);
  drivers(host, one, two);
  // games may also call drive() on every player all the time: the host's counts only while no guest drives
  const meddle = () => { host!.car.drive({ throttle: 0, steer: 0 }); two!.car.drive({ throttle: -1 }); };
  board(one);
  one!.keys.throttle = 1;
  r.run(1.5, meddle);
  assert.ok(z(host) < 15, `host car at ${z(host)}`);
  assert.ok(Math.abs(one!.car.chassis.position.z - host!.car.chassis.position.z) < 5, 'the driver sees it');
  assert.ok(Math.abs(two!.car.chassis.position.z - host!.car.chassis.position.z) < 5);
  assert.equal(asked(r, two!.id).length, 0, 'not in the seat, so nothing is sent');
  assert.equal(asked(r, host!.id).length, 0);
  // the magnitude: the sign Rapier gives the host's own value says nothing about forward or back here
  const real = Math.abs(host!.car.speed), seen = one!.car.speed;
  assert.ok(real > 5 && Math.abs(seen - real) < real * 0.35, `guest speed ${seen}, host ${real}`);

  board(two);
  two!.keys.throttle = -1;
  const vz = () => host!.car.chassis.rigid.linvel().z;
  const before = vz();
  r.run(0.7);
  assert.ok(vz() < before - 2, `still the first driver: ${vz()}`);
  assert.ok(asked(r, two!.id).length > 0);

  alight(one);
  alight(two);
  r.run(0.4);
  const coast = Math.abs(host!.car.speed);
  r.run(1);
  assert.ok(Math.abs(host!.car.speed) <= coast, 'no more throttle');
  assert.equal(host!.car.control.throttle, 0);
  const sent = asked(r).length;
  r.run(1);
  assert.equal(asked(r).length, sent, 'nothing sent from outside the car');
  withinLimits(r.log);
  clean(host!, one!, two!);
});

test('leaving the room and silence each stop the driving, and a held key stays held', () => {
  for (const how of ['leave', 'silence']) {
    const [r, host, guest] = pair(cars);
    drivers(guest);
    board(guest);
    guest!.keys.throttle = 1;
    r.run(1.2);
    assert.ok(z(host) < 16, `held for more than a silence: ${z(host)}`);
    if (how === 'leave') r.leave(guest!);
    else guest!.silent = true;
    r.run(1);
    const coast = Math.abs(host!.car.speed);
    r.run(1);
    assert.ok(Math.abs(host!.car.speed) <= coast, how);
    clean(host!, guest!);
  }
});

test('after the host leaves, driving goes on: a guest sends again, or acts directly as the new host', () => {
  const [r, host, one, two] = pair(cars, 3);
  drivers(one, two);
  board(two);
  two!.keys.throttle = 1;
  r.run(1);
  r.leave(host!);
  r.run(0.3);
  const from = z(one);
  r.run(1);
  assert.ok(z(one) < from - 3, `new host's car ${from} -> ${z(one)}`);

  alight(two);
  two!.world.me.pos.set(20, 0, 0); // standing clear of the car
  r.run(0.5);
  board(one);
  one!.keys.throttle = -1;
  const sent = asked(r).length;
  r.run(2);
  const back = one!.car.chassis.rigid.linvel().z;
  assert.ok(back > 3, `the new host reverses its own car: ${back}`);
  assert.equal(asked(r).length, sent);
  withinLimits(r.log);
  clean(one!, two!);
});

test('removing bodies cleans up', () => {
  const [r, host, guest] = pair(crates(true));
  guest!.box.push([0, 0, -8]);
  guest!.box.remove();
  host!.box.remove();
  r.run(0.5);
  guest!.world.send('physics:guest', { b: [['box', null, [0, 0, -8]]] }, host!.id);
  r.run(0.5);
  assert.equal(asked(r).length, 1);
  clean(host!, guest!);
});

test('the example in the engine guide lets a guest get in, drive and get out', async () => {
  const guide = await (await import('node:fs/promises')).readFile(new URL('../engine/API.md', import.meta.url), 'utf8');
  const code = /```js\r?\n(\/\/ an enterable car[\s\S]*?)```/.exec(guide)![1]!;
  const make = new Function(`let car; const game = ({ ${code} }); return { game, car: () => car };`);
  const [r, host, guest] = pair({
    setup(world: World, c: any) {
      const own = make();
      own.game.setup(world);
      c.car = own.car();
      c.update = own.game.update;
    },
  });
  guest!.world.me.pos.set(2, 0, -6);
  r.run(0.3);
  assert.equal(guest!.world.prompt?.label, 'Get in / out', 'phones get a button from the prompt');
  const press = (key: string) => guest!.world.input.keyDown(key);
  const lift = (key: string) => guest!.world.input.keyUp(key);
  press('KeyE'); r.run(0.1); lift('KeyE');
  press('KeyW'); r.run(1.5); lift('KeyW');
  assert.ok(z(host) < -10, `host car at ${z(host)}`);
  press('KeyE'); r.run(0.1); lift('KeyE');
  assert.equal(guest!.world.controller.mode, 'third');
  assert.ok(guest!.world.me.pos.distanceTo(guest!.car.chassis.position) > 1.5, 'stepped clear');
  clean(host!, guest!);
});
