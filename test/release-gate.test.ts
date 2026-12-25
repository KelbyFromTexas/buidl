import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gamesIn, readTests, speedFaults } from '../scripts/release-gate.ts';
import { WORLDS, type Row } from '../bench/worlds.ts';

const rows = (o: Partial<Row> = {}): Row[] => Object.keys(WORLDS).flatMap((world) => (['webgl', 'webgpu'] as const).map((renderer) => ({ world, renderer, got: renderer, readyMs: 1, frames: 100, ms: 3, p95: 5, worst: 9, draws: 50, triangles: 5000, textures: 1, tier: '', errors: [], ...o })));
test('tests that failed, were skipped or never finished are told apart from a pass', () => {
  const tail = (p: number, f: number, s: number) => `ℹ tests ${p + f + s}\nℹ pass ${p}\nℹ fail ${f}\nℹ cancelled 0\nℹ skipped ${s}\nℹ todo 0\n`;
  assert.deepEqual(readTests('✔ a (1ms)\n' + tail(1, 0, 0)), { pass: 1, fail: 0, skipped: 0, names: [] });
  assert.deepEqual(readTests('✖ the door opens (12.5ms)\n✖ failing tests:\n✖ the door opens (12.5ms)\n' + tail(3, 1, 2)), { pass: 3, fail: 1, skipped: 2, names: ['the door opens'] });
  assert.equal(readTests('out of memory'), null); assert.equal(readTests(''), null);
});
test('speed: every world on both renderers, 60 pictures a second, and not clearly slower than before', () => {
  assert.deepEqual(speedFaults(rows()), []); assert.deepEqual(speedFaults(rows(), rows()), []);
  assert.deepEqual(speedFaults(rows().slice(1)), ['forest on webgl was not measured']);
  assert.equal(speedFaults(rows({ p95: 20 })).length, 10); assert.equal(speedFaults(rows({ ms: 6 }), rows()).length, 10); assert.equal(speedFaults(rows({ errors: ['boom'], got: '' })).length, 10);
  assert.match(speedFaults(rows({ got: 'webgl' }))[0]!, /asked for webgpu, got webgl/);
});
test('games are found as files and as folders', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'games-')); writeFileSync(path.join(dir, 'a.js'), ''); writeFileSync(path.join(dir, 'notes.md'), ''); mkdirSync(path.join(dir, 'b')); writeFileSync(path.join(dir, 'b', 'game.js'), ''); mkdirSync(path.join(dir, 'empty'));
  assert.deepEqual(gamesIn(dir).map((g) => g[0]).sort(), ['a', 'b']);
});
