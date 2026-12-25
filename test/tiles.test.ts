// Pictures of surfaces painted in WebAssembly, and packed models that give the page a turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { industrialKinds, industrialTile } from '../engine/industrial-surfaces.js';
import { KINDS, outdoorTile } from '../engine/outdoor-surfaces.js';
import { quickTile, tileStats, tilesReady } from '../engine/tiles.js';
import { patient } from '../engine/assets.js';

test('WebAssembly paints every surface byte for byte like the recipes (after a change: node scripts/build-tiles.mjs)', async () => {
  assert.equal(await tilesReady, true);
  for (const [kinds, paint] of [[industrialKinds, industrialTile], [Object.keys(KINDS), outdoorTile]] as const) for (const kind of kinds) for (const wear of [0, 0.25, 0.5, 0.75, 1]) {
    const before = tileStats.quick, quick = paint(kind, wear), plain = paint(kind, wear, true);
    assert.equal(tileStats.quick, before + 1, `${kind} was painted in WebAssembly`);
    for (const part of ['albedo', 'normal', 'orm'] as const) assert.ok(Buffer.from(quick[part].buffer).equals(Buffer.from(plain[part].buffer)), `${kind} ${wear} ${part}`);
  }
});

test('pictures do not share memory, and an unknown one is left to the recipes', () => {
  const a = outdoorTile('brick', 0.5), first = a.albedo.slice(); outdoorTile('snow', 0);
  assert.deepEqual(a.albedo, first); assert.equal(quickTile('outdoor', -1, 0), null);
});

test('unpacking many pieces gives others a turn, keeps the order and survives a broken piece', async () => {
  const work = (ms: number) => { const until = performance.now() + ms; while (performance.now() < until); }, seen: number[] = [];
  const d = patient({ supported: true, ready: Promise.resolve(), decodeGltfBuffer(out: Uint8Array, _n: number, _s: number, source: Uint8Array) { if (source[0] === 99) throw Error('broken'); seen.push(source[0]!); work(1); out[0] = source[0]!; } } as any);
  let turns = 0, over = false; const tick = () => { if (!over) { turns++; setImmediate(tick); } }; setImmediate(tick);
  const all = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => d.decodeGltfBufferAsync(1, 4, new Uint8Array([i === 20 ? 99 : i]), 'ATTRIBUTES', 'NONE'))); over = true;
  assert.ok(turns >= 5, `${turns} turns in 40 ms of work`); assert.equal(all.filter((x) => x.status === 'rejected').length, 1);
  assert.deepEqual(seen, Array.from({ length: 40 }, (_, i) => i).filter((i) => i !== 20)); assert.equal((all[39] as any).value[0], 39);
});
