// The engine headless: terrain, shared things, interact, carry and throw, emotes, and several worlds in
// one room (late join, host migration, message size and rate limits). The last test uses the real room server.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as THREE from 'three';
import { WebSocket } from 'ws';
// @ts-ignore plain JavaScript
import { createWorld, step } from '../engine/runtime.js';

const DT = 1 / 60;
const MAX_BYTES = 8 * 1024;
const RATE = 40;
type World = any;
type Msg = any;

/** The room server's rules (server/rooms.ts) without sockets, on simulated time. */
function room() {
  type Client = { id: string; world: World; game: any; inbox: string[]; outbox: string[]; state: unknown; errors: string[] };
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
    join(game: any = {}) {
      const c: Client = { id: `p${++next}`, world: null, game, inbox: [], outbox: [], state: null, errors: [] };
      c.world = createWorld({
        THREE,
        headless: true,
        player: { id: 'me', name: `Player ${next}` },
        transport: (m: Msg) => c.outbox.push(JSON.stringify(m)),
        onError: (e: Error) => c.errors.push(e.message),
      });
      game.setup?.(c.world);
      clients.push(c);
      deliver(c, {
        t: 'welcome', id: c.id, hostId: clients[0]!.id, shared,
        players: clients.filter((o) => o !== c).map((o) => ({ id: o.id, name: o.world.me.name, state: o.state })),
      });
      others(c, { t: 'join', player: { id: c.id, name: c.world.me.name, state: null } });
      return c;
    },
    leave(c: Client) {
      const wasHost = clients[0] === c;
      clients.splice(clients.indexOf(c), 1);
      others(c, { t: 'leave', id: c.id });
      if (wasHost && clients[0]) others(c, { t: 'host', hostId: clients[0].id });
    },
    run(seconds: number, each?: (frame: number) => void) {
      for (let f = 0; f < Math.round(seconds / DT); f++) {
        now += DT;
        each?.(f);
        for (const c of clients) {
          for (const text of c.inbox.splice(0)) c.world.receive(JSON.parse(text));
          step(c.world, c.game, DT);
        }
        for (const c of clients) for (const text of c.outbox.splice(0)) relay(c, text);
      }
    },
  };
}

/** No message over 8 KB, and never more than 40 from one player in any second. */
function withinLimits(log: ReturnType<typeof room>['log']) {
  const times = new Map<string, number[]>();
  for (const m of log) {
    assert.ok(m.bytes <= MAX_BYTES, `${m.msg.t} ${m.msg.name ?? ''} is ${m.bytes} bytes`);
    const list = times.get(m.from) ?? [];
    times.set(m.from, list);
    list.push(m.at);
    while (m.at - list[0]! >= 1 - 1e-6) list.shift();
    assert.ok(list.length <= RATE, `${m.from} sent ${list.length} messages in a second`);
  }
}

const box = (size = 1) => new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshBasicMaterial());
const press = (world: World, code: string) => { world.input.keyDown(code); world.input.keyUp(code); };
const near = (a: number, b: number, slack = 0.05) => assert.ok(Math.abs(a - b) <= slack, `${a} is not near ${b}`);

test('walking follows rolling ground, and the camera stays above it', () => {
  const hills = (x: number, z: number) => Math.sin(x / 5) * 1.5 + Math.cos(z / 4) * 1.5;
  const world: World = createWorld({ THREE, headless: true });
  world.ground(hills);
  world.input.keyDown('KeyW');
  for (let i = 0; i < 600; i++) {
    world.me.yaw = i / 90;
    world.me.pitch = i % 200 < 100 ? 0.9 : -0.9;
    step(world, {}, DT);
    near(world.me.pos.y, hills(world.me.pos.x, world.me.pos.z), 1e-6);
    assert.ok(world.me.onGround);
    assert.ok(world.camera.position.y >= hills(world.camera.position.x, world.camera.position.z) + 0.2);
  }
  assert.ok(world.me.pos.length() > 3);
});

test('interact shows a prompt in reach and E uses it', () => {
  const world: World = createWorld({ THREE, headless: true });
  const post = box();
  post.position.set(0, 0.5, -2);
  world.add(post);
  let used = 0;
  const handle = world.interact(post, { label: 'Ring', onUse: () => used++ });
  step(world, {}, DT);
  assert.deepEqual(world.prompt, { label: 'Ring', code: 'KeyE' });
  press(world, 'KeyE');
  step(world, {}, DT);
  assert.equal(used, 1);
  world.me.pos.set(0, 0, 20);
  step(world, {}, DT);
  assert.equal(world.prompt, null);
  world.me.pos.set(0, 0, 0);
  handle.remove();
  step(world, {}, DT);
  assert.equal(world.prompt, null);
});

/** A turning crate and a counter anyone can bump; `runs` counts updates per world. */
function crates(count = 1) {
  const runs = new Map<World, number>();
  return {
    runs,
    setup(world: World) {
      for (let i = 0; i < count; i++) {
        world.thing(`crate${i}`, {
          make: () => { const m = box(); m.position.set(i * 2, 0.5, -10); return m; },
          state: { hits: 0, t: 0 },
          update(thing: any, dt: number) {
            runs.set(world, (runs.get(world) ?? 0) + 1);
            thing.state.t += dt;
            thing.state.x += dt;
          },
          onAct(thing: any, action: string, data: any, from: string) {
            if (action !== 'hit') return;
            thing.state.hits += data;
            thing.state.by_ = from;
          },
        });
      }
    },
  };
}

test('only the host runs things; others follow smoothly and ask it with act()', () => {
  const net = room(), game = crates();
  const a = net.join(game), b = net.join(game);
  net.run(1);
  assert.ok(a.world.isHost && !b.world.isHost);
  assert.ok(game.runs.get(a.world)! > 50 && !game.runs.has(b.world));
  const [host, guest] = [a.world.things.get('crate0'), b.world.things.get('crate0')];
  near(guest.object.position.x, host.object.position.x, 0.3);
  let last = guest.object.position.x;
  net.run(1, () => {
    const x = guest.object.position.x;
    assert.ok(x - last >= -1e-9 && x - last < 0.1, `jumped ${x - last}`);
    last = x;
  });
  b.world.act('crate0', 'hit', 3);
  a.world.act('crate0', 'hit', 1);
  net.run(0.5);
  assert.equal(host.state.hits, 4);
  assert.equal(guest.state.hits, 4);
  assert.equal(guest.state.by_, b.id);
  withinLimits(net.log);
});

test('a late joiner gets every thing, and only the host is believed', () => {
  const net = room(), game = crates(150);
  const a = net.join(game);
  a.world.thing('crate0').state.hits = 7;
  // things that never move are sent to a newcomer too, though they are unchanged
  const still = (world: World) => { for (let i = 0; i < 120; i++) world.thing(`stone${i}`, { state: { n: 0 } }); };
  still(a.world);
  net.run(2);
  for (const t of a.world.things.values()) if (t.id.startsWith('stone')) t.state.n = 5;
  net.run(2);
  net.log.length = 0;
  const b = net.join(game);
  net.run(1); // registered before the states arrive for some, after for others
  still(b.world);
  net.run(1);
  assert.equal(b.world.things.get('crate0').state.hits, 7);
  assert.equal(b.world.things.get('stone119').state.n, 5);
  near(b.world.things.get('crate149').state.x, a.world.things.get('crate149').state.x, 1);
  const snapshots = net.log.filter((m) => m.msg.name === '#things' && m.msg.to === b.id);
  assert.ok(snapshots.length > 1, 'the snapshot is chunked');
  withinLimits(net.log);
  // a guest cannot overwrite things
  a.world.receive({ t: 'event', name: '#things', data: [['crate0', { hits: 99 }]], from: b.id });
  b.world.receive({ t: 'event', name: '#things', data: [['crate0', { hits: 99 }]], from: 'p99' });
  assert.equal(a.world.things.get('crate0').state.hits, 7);
  assert.equal(b.world.things.get('crate0').state.hits, 7);
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('host migration keeps the state and carries on', () => {
  const net = room(), game = crates(3);
  const a = net.join(game), b = net.join(game), c = net.join(game);
  net.run(1);
  b.world.act('crate1', 'hit', 5);
  net.run(1);
  const x = a.world.things.get('crate1').state.x;
  net.leave(a);
  net.run(1);
  assert.ok(b.world.isHost && !c.world.isHost);
  const [now, seen] = [b.world.things.get('crate1'), c.world.things.get('crate1')];
  assert.equal(now.state.hits, 5);
  assert.ok(now.state.x > x + 0.5 && now.state.x < x + 1.5, `${x} -> ${now.state.x}`);
  near(seen.state.x, now.state.x, 0.3);
  assert.ok(game.runs.get(b.world)! > 40);
  c.world.act('crate1', 'hit', 1);
  net.run(0.5);
  assert.equal(seen.state.hits, 6);
});

test('a flood stays inside the limits, and still converges', () => {
  const net = room(), game = crates(200);
  const a = net.join({
    setup: game.setup,
    update(world: World) { if (world.isHost) world.shared.frame = world.frame; world.me.data.n = world.frame; },
  });
  const b = net.join(game);
  net.run(4, () => {
    for (const c of [a, b]) c.world.send('spam', { at: c.world.frame });
    b.world.act('crate0', 'hit', 1);
  });
  withinLimits(net.log);
  net.run(8);
  near(b.world.things.get('crate199').state.x, a.world.things.get('crate199').state.x, 3);
  assert.ok(b.world.things.get('crate0').state.hits > 20);
  withinLimits(net.log);
});

test('a thing with too much state is reported and not sent', () => {
  const net = room();
  const a = net.join(), b = net.join();
  net.run(0.2);
  a.world.thing('big', { state: { text: 'é'.repeat(3000) } });
  a.world.thing('small', { state: { ok: 1 } });
  b.world.thing('big', {});
  b.world.thing('small', {});
  net.run(1);
  assert.equal(b.world.things.get('small').state.ok, 1);
  assert.equal(b.world.things.get('big').state.text, undefined);
  assert.equal(a.errors.length, 1);
  assert.match(a.errors[0]!, /big.*limit/);
});

test('a kit ball is carried, thrown and kicked, and everyone sees it', () => {
  const game = { setup(world: World) { world.thing('ball', { make: () => world.kit.ball({ at: [0, -1.5] }), carry: true }); } };
  const net = room();
  const a = net.join(game), b = net.join(game);
  b.world.me.pos.set(10, 0, -1.5);
  net.run(0.5);
  const [ball, seen] = [a.world.things.get('ball'), b.world.things.get('ball')];
  // the guest walks up and picks it up
  b.world.me.pos.set(0, 0, 0.3);
  net.run(0.5);
  assert.equal(b.world.prompt?.label, 'Pick up');
  press(b.world, 'KeyE');
  net.run(0.5);
  assert.equal(ball.state.by, b.id);
  assert.equal(b.world.holding, 'ball');
  assert.equal(b.world.prompt.label, 'Throw');
  near(seen.object.position.y - ball.lift, 1.95); // held over the head
  b.world.me.pitch = 0.5; // aim up
  net.run(0.2);
  press(b.world, 'KeyE');
  const skin = seen.object.userData.skin.quaternion.clone();
  let high = 0, falls = 0, bounces = 0, vy = 0;
  net.run(6, () => {
    high = Math.max(high, seen.object.position.y);
    if (ball.state.vy < -1) falls++;
    if (vy < -1 && ball.state.vy > 0) bounces++;
    vy = ball.state.vy;
  });
  assert.equal(ball.state.by, '');
  assert.equal(b.world.holding, null);
  assert.ok(high > 2 && falls > 0 && bounces > 0, `high ${high}, bounces ${bounces}`);
  assert.ok(ball.state.z < -5, `thrown to ${ball.state.z}`);
  assert.ok(skin.angleTo(seen.object.userData.skin.quaternion) > 0.1, 'it rolls');
  near(seen.object.position.z, ball.object.position.z, 0.3);
  // walking into it kicks it
  const z = ball.state.z;
  a.world.me.pos.set(ball.state.x, 0, z + 0.6);
  net.run(1);
  assert.ok(ball.state.z < z - 1);
  // a holder who leaves drops it
  b.world.me.pos.set(ball.state.x, 0, ball.state.z + 1);
  net.run(0.2); // the host hears where they are before what they ask
  b.world.carry('ball');
  net.run(0.3);
  assert.equal(ball.state.by, b.id);
  net.leave(b);
  net.run(4);
  assert.equal(ball.state.by, '');
  near(ball.state.y - ball.lift, 0); // on the grass
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('emotes are seen by others and end by themselves or by walking', () => {
  const net = room();
  const a = net.join(), b = net.join();
  const seen: string[] = [];
  b.world.on('emote', (d: any, from: string) => seen.push(`${from} ${d.name}`));
  net.run(0.3);
  press(a.world, 'Digit1');
  net.run(0.3);
  assert.equal(b.world.players.get(a.id).emote, 'wave');
  net.run(3);
  assert.equal(b.world.players.get(a.id).emote, null);
  a.world.emote('sit');
  net.run(8);
  assert.equal(b.world.players.get(a.id).emote, 'sit');
  a.world.input.keyDown('KeyW');
  net.run(0.3);
  assert.equal(b.world.players.get(a.id).emote, null);
  a.world.input.keyUp('KeyW');
  a.world.emote('nonsense');
  a.world.send('emote', { name: 'cheer' }); // cannot be forged for others
  net.run(0.3);
  assert.deepEqual(seen, [`${a.id} wave`, `${a.id} sit`]);
});

test('kit worlds are the same for everyone, and a herd follows its host', () => {
  const game = {
    setup(world: World) {
      world.kit.sky();
      world.kit.terrain({ size: 120 });
      world.kit.scatter('tree', { count: 8, area: 30 });
      world.kit.flowers({ count: 40 });
      world.kit.herd('sheep', { count: 3, area: { at: [0, -12], radius: 6 } });
    },
  };
  const net = room();
  const a = net.join(game), b = net.join(game);
  const layout = (w: World) => w.scene.children.filter((o: any) => o.userData.kit?.kind === 'tree').map((o: any) => o.position.toArray().join());
  assert.equal(layout(a.world).length, 8);
  assert.deepEqual(layout(a.world), layout(b.world));
  net.run(3);
  const [s, t] = [a.world.things.get('sheep1:0'), b.world.things.get('sheep1:0')];
  near(t.object.position.x, s.object.position.x, 0.5);
  near(t.object.position.z, s.object.position.z, 0.5);
  b.world.me.pos.set(t.object.position.x + 1.2, a.world.groundAt(t.object.position.x + 1.2, t.object.position.z), t.object.position.z);
  net.run(0.2); // the host hears where they are before what they ask
  b.world.act('sheep1:0', 'pet');
  net.run(0.5);
  assert.equal(s.state.friend, b.id);
  assert.equal(t.state.friend, b.id);
  withinLimits(net.log);
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('the real room server relays two worlds: things, act, late join, host migration', { timeout: 30_000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'genie-engine-'));
  process.env.DATA_DIR = dir;
  const { createGame, saveVersion, publish } = await import('../server/store.ts');
  const { createRooms } = await import('../server/rooms.ts');
  const game = await createGame({ ownerId: 'tester', title: 'Room' });
  await saveVersion(game.id, 'export default {}', 'test');
  await publish(game.id);
  const rooms = createRooms({ allowedOrigins: new Set(), checkDraftKey: () => false, mayPlay: async () => true });
  const server = createServer();
  server.on('upgrade', (req, socket, head) => void rooms.upgrade(req, socket, head));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws?g=${game.id}&v=live`;
  const things = crates(60);
  const players: { world: World; ws: WebSocket; errors: string[]; closed: number | null }[] = [];
  let last = performance.now();
  const loop = setInterval(() => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (const p of players) step(p.world, {}, dt);
  }, 16);
  t.after(async () => {
    clearInterval(loop);
    for (const p of players) p.ws.terminate();
    rooms.close();
    server.close();
    await rm(dir, { recursive: true, force: true });
  });

  const until = async (ok: () => unknown, what: string) => {
    for (const end = Date.now() + 8000; !ok(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < end, what);
  };
  async function join() {
    const ws = new WebSocket(url);
    const errors: string[] = [];
    const world: World = createWorld({
      THREE,
      headless: true,
      transport: (m: Msg) => ws.send(JSON.stringify(m)),
      now: () => performance.now() / 1000,
      onError: (e: Error) => errors.push(e.message),
    });
    things.setup(world);
    const p = { world, ws, errors, closed: null as number | null };
    ws.on('close', (code) => { p.closed = code; });
    ws.on('message', (raw) => world.receive(JSON.parse(String(raw))));
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ t: 'hello', name: 'n' }));
    await until(() => world.hostId !== null, 'welcome');
    players.push(p);
    return p;
  }

  const a = await join(), b = await join();
  assert.ok(a.world.isHost && !b.world.isHost);
  b.world.act('crate5', 'hit', 2);
  await until(() => b.world.things.get('crate5').state.hits === 2, 'act reaches the host and comes back');
  const c = await join();
  await until(() => c.world.things.get('crate5').state.hits === 2, 'late join');
  a.ws.close();
  players.splice(players.indexOf(a), 1);
  await until(() => b.world.isHost, 'host migration');
  c.world.act('crate5', 'hit', 1);
  await until(() => c.world.things.get('crate5').state.hits === 3, 'the new host answers');
  assert.equal(b.closed ?? c.closed, null);
  assert.deepEqual([...b.errors, ...c.errors], []);
});

test('a hostile emote field neither breaks the room for a joiner nor repeats the event', () => {
  const world: World = createWorld({ THREE, headless: true, transport: () => {}, onError: (e: Error) => errors.push(e.message) });
  const errors: string[] = [];
  const heard: string[] = [];
  world.on('emote', (d: any) => heard.push(d.name));
  const bad = [{ toString: 1 }, ['wave'], 7, '__proto__'];
  world.receive({
    t: 'welcome', id: 'me', hostId: 'h', shared: { score: 3 },
    players: [{ id: 'h', name: 'Host', state: null }, ...bad.map((e, i) => ({ id: `evil${i}`, name: { toString: 1 }, state: { e } })), { id: 'last', name: 'Last', state: { e: 'wave' } }],
  });
  assert.equal(world.hostId, 'h');
  assert.equal(world.shared.score, 3);
  assert.equal(world.players.size, 6);
  for (let i = 0; i < 12; i++) for (const e of bad) world.receive({ t: 'state', id: 'evil0', s: { e: JSON.parse(JSON.stringify(e)) } });
  assert.equal(world.players.get('evil0').emote, null);
  assert.deepEqual(heard, ['wave']);
  assert.deepEqual(errors, []);
});

test('a guest spamming act cannot push out the events the host sends', () => {
  const net = room();
  const game = {
    setup(world: World) {
      world.thing('bell', { onAct: () => world.send('rang') });
      world.kit.herd('sheep', { count: 1, area: { at: [0, -30], radius: 1 } });
    },
  };
  const a = net.join(game), b = net.join(game);
  let scores = 0, rang = 0;
  b.world.on('score', () => scores++);
  a.world.on('rang', () => rang++);
  net.run(1);
  b.world.me.pos.set(400, 0, 400);
  net.run(20, (frame) => {
    // a raw client: no queue of its own in the way, 40 asks a second
    if (frame % 3 === 0) a.world.receive({ t: 'event', name: '#act', data: ['sheep1:0', 'pet'], from: b.id });
    if (frame % 3 === 1) a.world.receive({ t: 'event', name: '#act', data: ['bell', 'ring'], from: b.id });
    if (frame % 84 === 0) a.world.send('score');
  });
  net.run(3);
  assert.equal(a.world.things.get('sheep1:0').state.friend, undefined, 'too far away to pet');
  assert.equal(scores, 15, 'every event of the host arrived');
  assert.ok(rang > 20 && rang < 8 * 20 + 20, `the host took ${rang} acts`);
  withinLimits(net.log);
});

test('a pet counts once a second', () => {
  const net = room();
  const game = { setup(world: World) { world.kit.herd('sheep', { count: 1, area: { at: [0, -3], radius: 0.5 }, flee: false }); } };
  const a = net.join(game), b = net.join(game);
  let pets = 0;
  a.world.on('kit:pet:sheep1', () => pets++);
  b.world.me.pos.set(0, 0, -2);
  net.run(0.5);
  net.run(2, (f) => { if (f % 6 === 0) b.world.act('sheep1:0', 'pet'); });
  assert.ok(pets >= 1 && pets <= 3, `${pets} pets`);
});

test('a host sending nonsense positions does not break a guest', () => {
  const net = room();
  const game = { setup(world: World) { world.thing('ball', { make: () => world.kit.ball({ at: [0, -3] }), carry: true }); } };
  const a = net.join(game), b = net.join(game);
  let frames = 0;
  b.world.onFrame(() => frames++);
  net.run(0.3);
  for (const x of [{ toString: 1 }, 'far', null, [1]]) {
    b.world.receive({ t: 'event', name: '#things', data: [['ball', { x, y: x, z: 1, vx: x, yaw: x }]], from: a.id });
    step(b.world, game, DT);
  }
  b.world.receive({ t: 'event', name: '#things', data: [['late', { x: { toString: 1 }, z: 1 }]], from: a.id });
  b.world.thing('late', { make: () => box() });
  step(b.world, game, DT);
  assert.ok(Number.isFinite(b.world.things.get('ball').object.position.x));
  assert.ok(frames >= 5);
  assert.deepEqual(b.errors, []);
});

test('a second sky and terrain free what the first ones held', () => {
  const world: World = createWorld({ THREE, headless: true });
  world.kit.sky();
  const land = world.kit.terrain({ size: 80 });
  const freed = new Set<unknown>();
  const held: any[] = [land.geometry, land.material];
  for (const top of world.scene.children) {
    if (top === world.skyMesh || top === land) continue;
    top.traverse((o: any) => held.push(...[o.geometry, o.material, o.isInstancedMesh ? o : null, o.isDirectionalLight ? o.shadow : null].filter(Boolean)));
  }
  const unique = new Set(held);
  for (const thing of unique) {
    if (thing.addEventListener) thing.addEventListener('dispose', () => freed.add(thing));
    else thing.dispose = () => { freed.add(thing); };
  }
  world.kit.sky();
  world.kit.terrain({ size: 80 });
  assert.equal(freed.size, unique.size);
});

test('a carried thing rides above the head, and arms go up', () => {
  const game = { setup(world: World) { world.thing('ball', { make: () => world.kit.ball({ at: [0, -1.5] }), carry: true }); } };
  const world: World = createWorld({ THREE, headless: true });
  game.setup(world);
  step(world, game, DT);
  press(world, 'KeyE');
  for (let i = 0; i < 40; i++) step(world, game, DT); // the arms take a moment to get there
  const ball = world.things.get('ball');
  assert.equal(world.holding, 'ball');
  const bounds = new THREE.Box3().setFromObject(ball.object);
  assert.ok(bounds.min.y > world.me.pos.y + 1.8, `the ball starts at ${bounds.min.y}`);
  near(ball.object.position.x, world.me.pos.x);
  near(ball.object.position.z, world.me.pos.z);
  const limbs = world.avatar().children[0].children[0].userData.limbs;
  for (const l of limbs) assert.ok(Math.abs(l.arm.rotation.z) > 2.5);
});

test('sitting keeps the body on the ground and the legs showing', () => {
  for (const slope of [0, 0.36, -0.36]) {
    const world: World = createWorld({ THREE, headless: true });
    world.ground((_x: number, z: number) => -z * slope); // uphill (or down) ahead
    world.emote('sit');
    for (let i = 0; i < 40; i++) step(world, {}, DT);
    const root = world.avatar();
    root.updateMatrixWorld(true);
    const body = root.children[0].children[0];
    for (const side of ['L', 'R']) {
      const foot = body.userData.bones[`foot${side}`].getWorldPosition(new THREE.Vector3());
      if (process.env.SHOW) console.log(slope, side, foot.toArray().map((v) => v.toFixed(2)), world.groundAt(foot.x, foot.z).toFixed(2));
      const floor = world.groundAt(foot.x, foot.z);
      assert.ok(foot.y > floor - 0.02 && foot.y < floor + 0.45, `foot ${foot.y - floor} above a ${slope} slope`);
      assert.ok(foot.z < -0.3, 'legs out in front');
      assert.ok(Math.abs(foot.x) > 0.2, `legs show past the body (${foot.x})`);
    }
  }
});

test('the genie stands on his own ground, and never under it', async () => {
  // @ts-ignore plain JavaScript
  const { createGenie } = await import('../engine/genie.js');
  const hills = (x: number) => x * 0.36;
  const world: World = createWorld({ THREE, headless: true });
  world.ground(hills);
  const genie = createGenie(world, {});
  const run = () => { for (let i = 0; i < 90; i++) { step(world, {}, DT); genie.update(DT); } };
  const pos = genie.figure.position;
  // wherever he wanders, he stands on the land under himself
  for (let i = 0; i < 4; i++) {
    run();
    near(pos.y, hills(pos.x), 0.05);
  }
  // a low custom camera cannot bury him
  world.controller.mode = 'none';
  world.ground(3);
  world.camera.position.set(0, 4.7, 10);
  world.camera.rotation.set(0, 0, 0);
  run();
  assert.ok(pos.y >= 3 - 1e-6, `genie at ${pos.y}`);
});

test('the genie does not follow the player during a wish, nor after one that failed', async () => {
  // @ts-ignore plain JavaScript
  const { createGenie } = await import('../engine/genie.js');
  const world: World = createWorld({ THREE, headless: true });
  world.ground(0);
  const bubble: { hidden?: boolean } = {};
  const genie = createGenie(world, bubble), pos = genie.figure.position;
  const run = (seconds: number, vx: number) => { for (let i = 0; i < seconds / DT; i++) { world.me.pos.x += vx * DT; step(world, {}, DT); genie.update(DT); } };
  const gap = () => Math.hypot(pos.x - world.me.pos.x, pos.z - world.me.pos.z);
  run(1, 0);
  genie.say('Working on it', 'work');
  const began = pos.clone();
  run(20, 5);
  assert.ok(pos.distanceTo(began) < 6.5, `went ${pos.distanceTo(began)} m`);
  assert.ok(gap() > 80 && !bubble.hidden, 'left alone, and still telling how it goes');
  genie.say('That did not work', 'sad');
  run(3, 0);
  assert.ok(pos.distanceTo(began) < 7);
  run(20, 0);
  assert.ok(bubble.hidden && gap() < 25, 'back to her usual rounds');
});

test('far friends and balls out of view get a marker at the screen edge', () => {
  const net = room();
  const game = { setup(world: World) { world.thing('ball', { make: () => world.kit.ball({ at: [0, -3] }), carry: true }); } };
  const a = net.join(game), b = net.join(game);
  net.run(0.5);
  assert.deepEqual(a.world.markers, []); // everything is near
  b.world.me.pos.set(40, 0, 0); // off to the right
  net.run(0.5);
  const [mark] = a.world.markers;
  assert.equal(mark.kind, 'friend');
  near(mark.x, 1);
  b.world.me.pos.set(0, 0, 40); // behind
  net.run(0.5);
  assert.ok(a.world.markers[0].y < -0.9);
  b.world.me.pos.set(0, 0, -40); // ahead, in view
  net.run(0.5);
  assert.deepEqual(a.world.markers, []);
  a.world.things.get('ball').state.x = -40;
  net.run(0.5);
  near(a.world.markers[0].x, -1);
  assert.equal(a.world.markers[0].kind, 'thing');
});

test('physics bodies move on the host, show the same for a guest, and survive the host leaving', async () => {
  const { default: RAPIER } = await import('@dimforge/rapier3d-compat');
  // @ts-ignore plain JavaScript
  const { createPhysics } = await import('../engine/physics.js');
  await RAPIER.init();
  const made = new Map<World, any>();
  const game = {
    setup(w: World) {
      w.physics = createPhysics(w, RAPIER);
      made.set(w, w.physics.body({ id: 'crate', at: [6, 5, 0] }));
    },
  };
  const r = room();
  const host = r.join(game);
  const guest = r.join(game);
  r.run(2);
  const a = made.get(host.world), b = made.get(guest.world);
  near(b.position.y, a.position.y, 0.1);
  near(b.position.y, 0.5, 0.15);
  a.push([0, 0, -8]);
  r.run(2);
  assert.ok(a.position.z < -0.5, `host crate at z ${a.position.z}`);
  near(b.position.z, a.position.z, 0.2);
  const before = b.position.z;
  r.leave(host);
  r.run(2);
  near(b.position.z, before, 0.5);
  b.push([0, 25, 0]);
  r.run(0.3);
  assert.ok(b.position.y > 1.5, `new host moves it: ${b.position.y}`);
  assert.deepEqual([...host.errors, ...guest.errors], []);
  withinLimits(r.log);
});

test('the room measures lag, keeps a second of positions, and a watcher stays out of play', () => {
  const r = room();
  const a = r.join();
  const b = r.join();
  a.world.input.keyDown('KeyD');
  r.run(2);
  const now = a.world.net.positionAt(a.id, 0), before = a.world.net.positionAt(a.id, 0.5);
  assert.ok(now.x - before.x > 2, `${before.x} then ${now.x}`);
  assert.ok(b.world.net.positionAt(a.id, 0.2));
  b.world.receive({ t: 'pong', c: -0.08 + 2 });
  assert.ok(b.world.net.ping >= 0);
  const w: World = createWorld({ THREE, headless: true, transport: () => {} });
  w.receive({ t: 'welcome', id: 'w1', hostId: a.id, watching: true, players: [], shared: {} });
  step(w, {}, DT);
  assert.equal(w.controller.mode, 'spectator');
  assert.ok(!w.isHost);
});

test('a game saves, awards once, and the host keeps the world', () => {
  const saves: unknown[] = [], awards: string[] = [], sent: any[] = [];
  const w: World = createWorld({
    THREE, headless: true, player: { id: 'u', name: 'U', save: { coins: 1 } },
    transport: (m: any) => sent.push(m), onSave: (d: unknown) => saves.push(d), onAward: (id: string) => awards.push(id),
  });
  assert.deepEqual(w.save.get(), { coins: 1 });
  w.save.set({ coins: 2 });
  assert.deepEqual(saves, [{ coins: 2 }]);
  assert.throws(() => w.save.set('x'.repeat(20000)), /16 KB/);
  w.award('a', 'A');
  w.award('a', 'A');
  assert.deepEqual(awards, ['a']);
  w.receive({ t: 'welcome', id: 'me', hostId: 'me', players: [], shared: {}, kept: { n: 1 } });
  assert.deepEqual(w.kept, { n: 1 });
  w.keep({ n: 2 });
  step(w, {}, DT);
  assert.deepEqual(sent.filter((m) => m.t === 'keep'), [{ t: 'keep', s: { n: 2 } }]);
});
