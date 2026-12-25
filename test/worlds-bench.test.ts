import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchChrome } from '../genie/browser.ts';
import { measure, slower, WORLDS, type Row } from '../bench/worlds.ts';

const row = (o: Partial<Row> = {}): Row => ({ world: 'city', renderer: 'webgpu', got: 'webgpu', readyMs: 900, frames: 500, ms: 4, p95: 6, worst: 9, draws: 400, triangles: 300_000, textures: 20, tier: 'desktop high', errors: [], ...o });
test('only what is clearly slower, or broken, is reported', () => {
  assert.deepEqual(slower([row()], [row({ ms: 4.8, p95: 7.4, draws: 430, worst: 80 })]), []); // noise
  assert.deepEqual(slower([row({ ms: 0.5, p95: 0.6 })], [row({ ms: 0.9, p95: 1 })]), []); // half as slow again, but nothing one could notice
  assert.deepEqual(slower([row()], [row({ ms: 9.5, p95: 28.6 })]), ['city on webgpu: a frame takes 9.5 ms, was 4', 'city on webgpu: one frame in twenty takes 28.6 ms, was 6']);
  assert.deepEqual(slower([row()], [row({ draws: 900 })]), ['city on webgpu: 900 draws, was 400']); assert.deepEqual(slower([], [row({ errors: ['boom'] })]), ['city on webgpu: boom']); assert.deepEqual(slower([], [row()]), []);
});

test('every world plays on both renderers, and a broken one is reported at once', { timeout: 200_000 }, async (t) => {
  const browser = await launchChrome({ args: ['--mute-audio'] }).catch(() => null); if (!browser) return t.skip('Chrome-compatible browser not available');
  try {
    const small = { size: { width: 480, height: 270 }, seconds: 1, settle: 0.3 };
    for (const name of Object.keys(WORLDS)) await Promise.all((['webgl', 'webgpu'] as const).map(async (renderer) => {
      const r = await measure(browser, name, renderer, small); assert.deepEqual(r.errors, [], `${name} ${renderer}`); assert.ok(r.frames > 3 && r.draws > 10 && r.triangles > 1000 && r.ms > 0, JSON.stringify(r)); assert.equal(r.got, 'webgl' === renderer ? 'webgl' : r.got);
    }));
    const file = path.join(await mkdtemp(path.join(tmpdir(), 'worlds-')), 'broken.js'); await writeFile(file, 'export default { setup(w) { w.nothingLikeThis(); } };');
    WORLDS.broken = { file: pathToFileURL(file).href, way: [[0, 0], [1, 1]] };
    assert.match((await measure(browser, 'broken', 'webgl', small)).errors[0]!, /nothingLikeThis/);
  } finally { delete WORLDS.broken; await browser.close(); }
});
