import assert from 'node:assert/strict';
import { once } from 'node:events';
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
import { createRooms } from '../server/rooms.ts';
import { createGame } from '../server/store.ts';
import { parseFrameMessage } from '../web/src/protocol.ts';

test('save and keep enforce UTF-8 byte limits before replacing good data', () => {
  const saved: unknown[] = [], sent: any[] = [];
  const world = createWorld({
    THREE, headless: true, isHost: true, transport: (msg: unknown) => sent.push(msg),
    onSave: (data: unknown) => saved.push(parseFrameMessage({ genie: 1, type: 'save', data })),
  });
  const full = 'é'.repeat(8191); // including the two JSON quotes, exactly 16 KiB
  world.save.set(full);
  assert.throws(() => world.save.set(full + 'x'), /16 KB/);
  assert.throws(() => world.save.set('猫'.repeat(6000)), /16 KB/);
  assert.equal(world.save.get(), full);
  assert.deepEqual(saved, [{ type: 'save', data: full }]);
  const kept = 'é'.repeat(3071);
  world.keep(kept);
  assert.throws(() => world.keep(kept + 'x'), /6 KB/);
  assert.equal(world.kept, kept);
  step(world, {}, 1 / 60);
  assert.deepEqual(sent.filter((m) => m.t === 'keep'), [{ t: 'keep', s: kept }]);
});

test('unchanged state is sampled at network frequency, and changes still go out promptly', () => {
  const sent: any[] = [];
  const world = createWorld({ THREE, headless: true, isHost: true, transport: (msg: unknown) => sent.push(msg) });
  const thing = world.thing('stone', {});
  const samples = [0, 0, 0];
  const states = [world.me.data, world.shared, thing.state];
  for (const [i, state] of states.entries()) {
    Object.defineProperty(state, 'n', { enumerable: true, get() { samples[i]!++; return 1; } });
  }
  const run = (frames: number) => { for (let i = 0; i < frames; i++) step(world, {}, 1 / 60); };
  run(120);
  samples.fill(0);
  sent.length = 0;
  run(600);
  // The state and shared heartbeat packets serialize a second time for the wire.
  for (const [i, max] of [132, 87, 81].entries()) assert.ok(samples[i]! > 0 && samples[i]! <= max, String(samples));
  sent.length = 0;
  for (const s of states) s.changed = true;
  run(9);
  assert.ok(sent.some((m) => m.t === 'state' && m.s.d.changed));
  assert.ok(sent.some((m) => m.t === 'shared' && m.s.changed));
  assert.ok(sent.some((m) => m.name === '#things' && m.data[0][1].changed));
});

test('departures and reconnects discard old position history', () => {
  const w = createWorld({ THREE, headless: true, transport() {} });
  w.receive({ t: 'welcome', id: 'a', hostId: 'a', players: [{ id: 'b' }] });
  step(w, {}, 1 / 60);
  assert.ok(w.net.positionAt('b'));
  w.receive({ t: 'leave', id: 'b' });
  assert.equal(w.net.positionAt('b'), null);
  w.receive({ t: 'welcome', id: 'c', hostId: 'c', players: [] });
  assert.equal(w.net.positionAt('a'), null);
});

test('a race keeps elapsed time when a late joiner takes over as host', () => {
  const a = createWorld({ THREE, headless: true });
  const b = createWorld({ THREE, headless: true });
  const race = (world: any) => world.play.race([[0, 0]], { laps: 1 });
  a.time = 120;
  const first = race(a);
  first.start(['one', 'two']);
  a.time = 127;
  first.update('one', { x: 0, z: 0 });
  a.time = 130;
  b.time = 5;
  const second = race(b).load(first.save());
  b.time = 7;
  assert.equal(second.update('two', { x: 0, z: 0 }).time, 12);
  assert.equal(second.racers.one.time, 7);
  assert.deepEqual(second.standings(), ['one', 'two']);
});

test('a watcher who arrived before anyone else follows each new host', { timeout: 15000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'genie-watch-'));
  const prev = process.env.DATA_DIR;
  process.env.DATA_DIR = dir;
  const rooms = createRooms({ allowedOrigins: new Set(), checkDraftKey: () => true, mayPlay: async () => true });
  const server = createServer();
  server.on('upgrade', (req, socket, head) => void rooms.upgrade(req, socket, head));
  t.after(async () => {
    rooms.close();
    server.close();
    if (prev === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  });
  const game = await createGame({ ownerId: 'tester', title: 'Room' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws?g=${game.id}&v=draft`;
  const w = createWorld({ THREE, headless: true, transport() {} });
  const ball = w.thing('ball', { state: { x: 0 } });
  const watcher = new WebSocket(url + '&watch=1');
  await once(watcher, 'open');
  watcher.on('message', (raw) => w.receive(JSON.parse(String(raw))));
  watcher.send(JSON.stringify({ t: 'hello' }));
  await once(watcher, 'message');
  assert.ok(w.spectating);
  assert.equal(w.hostId, '');
  for (const x of [10, 20]) {
    const player = new WebSocket(url);
    await once(player, 'open');
    player.send(JSON.stringify({ t: 'hello' }));
    const [welcome] = await once(player, 'message');
    const got = new Promise<void>((resolve) => {
      const receive = (raw: unknown) => {
        if (JSON.parse(String(raw)).t !== 'event') return;
        watcher.off('message', receive);
        resolve();
      };
      watcher.on('message', receive);
    });
    player.send(JSON.stringify({ t: 'event', name: '#things', data: [['ball', { x }]] }));
    await got;
    assert.equal(w.hostId, JSON.parse(String(welcome)).id);
    assert.equal(ball.state.x, x);
    const left = new Promise<void>((resolve) => {
      const receive = () => {
        if (w.hostId) return;
        watcher.off('message', receive);
        resolve();
      };
      watcher.on('message', receive);
    });
    player.close();
    await left;
  }
  watcher.close();
});
