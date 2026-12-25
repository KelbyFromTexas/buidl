// A game is looked at with both renderers before it counts as tested.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { preflightSource } from '../genie/preflight.ts';
import { checkRenderers, describeRenderers, pictureDifference, rendererFaults, type Look } from '../genie/renderer-check.ts';
import { needsWebGL, webglReasons } from '../server/webgpu.ts';
import { testGame } from '../genie/test-game.ts';

const png = (colour: (x: number, y: number) => number[], w = 80, h = 50) => {
  const chunk = (name: string, body: Buffer) => { const b = Buffer.alloc(body.length + 12); b.writeUInt32BE(body.length); b.write(name, 4, 'ascii'); body.copy(b, 8); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const rows = Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.from([0, ...Array.from({ length: w }, (_, x) => colour(x, y)).flat()])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
};
const GAME = 'export default { setup() {} };';

test('says which line keeps a game on WebGL, and what to use instead', async () => {
  const code = `import * as THREE from 'three';\nexport default {\n  setup(w) {\n    const m = new THREE.ShaderMaterial({});\n    w.scene.onBeforeRender = (renderer) => {};\n  } };`;
  const why = webglReasons(code); assert.deepEqual(why.map((r) => [r.line, r.found]), [[4, 'ShaderMaterial'], [5, 'renderer']]); assert.match(why[0]!.instead, /materials\.effect/);
  for (const name of ['blank', 'open-world', 'underground-facility']) { const c = await readFile(new URL(`../games-templates/${name}/game.js`, import.meta.url), 'utf8'); assert.deepEqual(webglReasons(c), []); assert.equal(needsWebGL(c), false); }
  const asks = `export default { renderer: 'webgl', setup() {} };`; assert.equal(needsWebGL(asks), true); assert.equal(webglReasons(asks)[0]!.wanted, true);
  let opened = 0; const open = async (): Promise<Look> => { opened++; return { renderer: 'webgl', errors: [] }; };
  const r = await checkRenderers(code, open); assert.equal(opened, 0); assert.deepEqual(rendererFaults(r), []); assert.match(describeRenderers(r), /line 4, `ShaderMaterial`/);
  assert.match(describeRenderers(await checkRenderers(asks, open)), /asks for WebGL/); assert.equal(describeRenderers(undefined), '');
});

test('only what is worse on WebGPU counts against a game, and never the check itself', async () => {
  const day = png((x, y) => [y * 4, 150, 200]), later = png((x, y) => [y * 4, 150, x > 60 ? 100 : 200]), black = png(() => [0, 0, 0]);
  assert.equal(pictureDifference(day, day), 0); assert.ok(pictureDifference(day, later) < 15); assert.ok(pictureDifference(day, black) > 80);
  const check = (gl: Partial<Look>, gpu: Partial<Look>) => checkRenderers(GAME, async (r) => ({ renderer: r, errors: [], picture: day, ...(r === 'webgl' ? gl : gpu) }));
  assert.equal((await check({}, { picture: later })).webgpu, 'same');
  const dark = await check({}, { picture: black }); assert.equal(dark.webgpu, 'differs'); assert.match(rendererFaults(dark)[0]!, /renderer: 'webgl'/);
  const broken = await check({ errors: ['both'] }, { errors: ['both', 'only here'] }); assert.deepEqual(broken.errors, ['only here']); assert.match(rendererFaults(broken)[0]!, /^Only on WebGPU.*only here/);
  assert.equal((await check({}, { renderer: 'webgpu-on-webgl2', picture: black })).webgpu, 'unchecked', 'no card here');
  const failed = await checkRenderers(GAME, async () => { throw new Error('no browser'); }); assert.equal(failed.webgpu, 'unchecked'); assert.deepEqual(rendererFaults(failed), []);
});

test('what exists on one renderer only is refused before a browser starts', () => {
  for (const from of ['three/tsl', 'three/webgpu']) assert.match(preflightSource(`import { x } from '${from}';\n${GAME}`, false)[0]!, /only one of the two renderers/);
  assert.deepEqual(preflightSource(`import * as THREE from 'three';\n${GAME}`, false), []);
});

test('the real test plays both, and finds a game that only WebGPU breaks', { timeout: 150_000 }, async (t) => {
  const code = (more: string) => `import * as THREE from 'three'; export default { playtest: { steps: [{ name: 'walks', key: 'KeyW', holdMs: 300, settleMs: 100, expect: [{ path: 'player.position.z', op: 'changed' }] }] }, setup(w) { w.kit.sky(); w.kit.terrain({ size: 60 }); ${more} } };`;
  const plain = (more: string) => testGame(code(more).replace(/playtest: .*? }, setup/, 'setup'));
  const good = await plain(''); if (good.renderers?.webgpu === 'unchecked') return t.skip('no WebGPU here');
  assert.deepEqual([good.ok, good.errors, good.renderers?.webgpu], [true, [], 'same']);
  const [throws, black] = await Promise.all([plain(`if (THREE.WebGPURenderer) throw new Error('only here');`),
    plain(`if (THREE.WebGPURenderer) { const m = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial({ color: 0, side: THREE.BackSide })); w.camera.add(m); w.scene.add(w.camera); }`)]);
  assert.equal(throws.ok, false); assert.match(throws.errors[0]!, /^Only on WebGPU.*only here/); assert.equal(black.ok, false, JSON.stringify(black.renderers)); assert.match(black.errors[0]!, /very different/);
});
