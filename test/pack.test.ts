// Smaller models: the same picture from fewer bytes, a rough one first, the nearest first, and textures the card can keep small.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { launchChrome } from '../genie/browser.ts';
import { addAsset } from '../server/assets.ts';
import { LIGHT, pack, pictures, rough } from '../server/pack.ts';
import { madeFile, packedFile, packing } from '../server/packed.ts';
import { startServers } from '../server/app.ts';
import { glb } from './glb.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const REAL = path.join(import.meta.dirname, '..', 'engine', 'curated-library', '68828ce3ec62e8d57c5e9925eee1db71.glb');
let dir: string, bytes: Buffer, id: string, browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'pack-')); process.env.DATA_DIR = dir;
  // not under its own name: that one belongs to the engine and is served from there
  bytes = await readFile(REAL); const n = bytes.readUInt32LE(12), j = JSON.parse(bytes.toString('utf8', 20, 20 + n)); j.asset.generator = 'pack test';
  let text = Buffer.from(JSON.stringify(j)); text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.from(bytes.subarray(0, 20)); head.writeUInt32LE(20 + text.length + bytes.length - 20 - n, 8); head.writeUInt32LE(text.length, 12);
  bytes = Buffer.concat([head, text, bytes.subarray(20 + n)]);
  id = (await addAsset('u', 'thing', bytes)).id;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; }
});
after(async () => { await browser?.close(); await packing(); await rm(dir, { recursive: true, force: true }); });

const json = (b: Buffer) => JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
async function floats(b: Buffer, accessor: number) {
  await MeshoptDecoder.ready;
  const j = json(b), bin = b.subarray(28 + b.readUInt32LE(12)), a = j.accessors[accessor], v = j.bufferViews[a.bufferView], e = v.extensions?.EXT_meshopt_compression;
  if (!e) return new Float32Array(Uint8Array.from(bin.subarray(v.byteOffset, v.byteOffset + a.count * 12)).buffer);
  const out = new Uint8Array(e.count * e.byteStride);
  MeshoptDecoder.decodeGltfBuffer(out, e.count, e.byteStride, bin.subarray(e.byteOffset, e.byteOffset + e.byteLength), e.mode, e.filter);
  return new Float32Array(out.buffer);
}

test('a packed model is the same model', async () => {
  const small = await pack(bytes), j = json(small), old = json(bytes);
  assert.ok(small.length < bytes.length * 0.7, `${bytes.length} -> ${small.length}`);
  assert.deepEqual(j.nodes, old.nodes); assert.deepEqual(j.materials, old.materials);
  const p = old.meshes[0].primitives[0], q = j.meshes[0].primitives[0];
  assert.equal(j.accessors[q.indices].count, old.accessors[p.indices].count, 'no triangle is lost');
  const a = await floats(bytes, p.attributes.POSITION), b = await floats(small, q.attributes.POSITION);
  const box = (v: Float32Array) => { const o = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; v.forEach((x, i) => { const c = i % 3; o[c] = Math.min(o[c]!, x); o[c + 3] = Math.max(o[c + 3]!, x); }); return o; };
  const [A, B] = [box(a), box(b)], size = Math.max(A[3]! - A[0]!, A[4]! - A[1]!, A[5]! - A[2]!);
  A.forEach((v, i) => assert.ok(Math.abs(v - B[i]!) < size * 1e-3));

  // moves, and files with nothing to gain, survive as well
  const box2 = await pack(glb()); assert.equal(json(box2).animations[0].name, 'Hop');
  assert.equal(await rough(glb()), null, 'a small file needs no rough one');
  const first = (await rough(bytes))!;
  assert.ok(first.length < 60_000 && json(first).meshes.length === old.meshes.length, String(first.length));
});

test('without the picture tool the shapes still get smaller and the pictures stay', async (t) => {
  const tool = pictures.tool; assert.ok(tool); t.after(() => { pictures.tool = tool; }); pictures.tool = null;
  const small = await pack(bytes), of = (b: Buffer) => json(b).images.map((i: any) => [i.mimeType, json(b).bufferViews[i.bufferView].byteLength]);
  assert.ok(small.length < bytes.length); assert.deepEqual(of(small), of(bytes)); assert.equal(await rough(bytes), null);
});

const triangles = (b: Buffer) => { const j = json(b); return j.meshes.flatMap((m: any) => m.primitives).reduce((n: number, p: any) => n + j.accessors[p.indices].count / 3, 0) as number; };
test('the light version has fewer triangles only where there are many, and smaller pictures', async () => {
  const [same, light] = [await pack(bytes), await pack(bytes, { ...LIGHT, side: 256 })];
  assert.equal(triangles(light), triangles(same), 'under the limit all stay'); assert.ok(light.length < same.length * 0.5, `${same.length} -> ${light.length}`);
  const heavy = glb(undefined, 160), less = await pack(heavy, LIGHT); assert.equal(triangles(heavy), 102_400);
  assert.ok(triangles(less) <= 102_400 * LIGHT.share + 100, String(triangles(less))); assert.ok(less.length < (await pack(heavy)).length);
  const some = await pack(bytes, { ...LIGHT, triangles: 5000 }), box = json(bytes).accessors[json(bytes).meshes[0].primitives[0].attributes.POSITION], near = json(some).accessors[json(some).meshes[0].primitives[0].attributes.POSITION];
  assert.ok(triangles(some) < triangles(bytes) * 0.6, String(triangles(some))); assert.deepEqual([near.min, near.max], [box.min, box.max]);
});

test('the server makes them once, in the background, and always has an answer', async () => {
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', loadGenie: async () => null as any });
  try {
    const get = (q = '') => fetch(`${s.gameOrigin}/assets/${id}${q}`);
    const [now, none] = [await get('?as=small'), await get('?as=rough')];
    assert.deepEqual([now.status, now.headers.get('cache-control'), (await now.arrayBuffer()).byteLength], [200, 'public, max-age=30', bytes.length], 'the whole file until then, and not kept for ever');
    assert.equal(none.status, 204);
    await packing();
    const small = await get('?as=small'), first = await get('?as=rough');
    assert.match(small.headers.get('cache-control')!, /immutable/);
    assert.equal(small.headers.get('access-control-allow-origin'), '*');
    assert.ok((await small.arrayBuffer()).byteLength < bytes.length * 0.7);
    assert.deepEqual([first.status, (await first.arrayBuffer()).byteLength < 60_000], [200, true]);
    assert.ok(Buffer.from(await (await get()).arrayBuffer()).equals(bytes), 'the file itself is untouched');
    for (const q of ['?as=small', '?as=rough']) assert.equal((await fetch(`${s.gameOrigin}/assets/${'0'.repeat(32)}.glb${q}`)).status, q === '?as=rough' ? 204 : 404);
    const light = (await addAsset('u', 'light', glb())).id;
    const began = Date.now(); assert.equal(await packedFile(light, 'small'), 'later'); await packing(); assert.ok(Date.now() - began < 20_000, 'the worker answers a second time');
    assert.equal(await packedFile(light, 'rough'), null, 'and it is not tried again');
    // the light version is made when a weak device first asks; until then, and where it saves nothing, the ordinary one is sent
    const heavy = (await addAsset('u', 'heavy', glb(undefined, 160))).id, ask = async (which: string) => { const r = await fetch(`${s.gameOrigin}/assets/${which}?as=light`); return [r.headers.get('cache-control'), (await r.arrayBuffer()).byteLength] as [string, number]; };
    const early = await ask(heavy); assert.equal(early[0], 'public, max-age=30'); await packing(); const late = await ask(heavy); assert.match(late[0], /immutable/); assert.ok(late[1] < early[1] / 2, `${early[1]} -> ${late[1]}`);
    await ask(id); await packing(); const [cache, size] = await ask(id); assert.match(cache, /immutable/); assert.ok(size < bytes.length * 0.7);
  } finally { await s.close(); }
});

const GAME = `import * as THREE from 'three'; export default { setup(w) { w.controller.mode='none'; w.controller.genie=false; Object.assign(globalThis,{w,THREE}); w.graphics.configure({quality:'high'}); w.scene.background=new THREE.Color(0x8899aa);
 const sun=new THREE.DirectionalLight(0xffffff,3);sun.position.set(2,4,3);w.scene.add(sun,new THREE.HemisphereLight(0xffffff,0x667788,1.5)); w.camera.position.set(0,1.2,3);w.camera.lookAt(0,.8,0);
 globalThis.put=(o={})=>new Promise((done)=>{globalThis.m=w.model('ID',{height:1.7,solid:false,onLoad:done,...o})}); } };`;

test('in a game it looks the same, and a rough one stands in until it is there', { timeout: 200_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  assert.ok(await madeFile(id, 'small'), 'made by the test above');
  const { page, errors } = await openGame(browser, GAME.replace('ID', id), 'webgl', { width: 640, height: 480 });
  const real = () => errors.filter((e) => !/powerPreference/.test(e));
  let hold: () => void = () => {}; const held = new Promise<void>((r) => { hold = r; });
  await page.route('**/assets/*as=small*', async (r) => { await held; await r.fallback(); });
  await page.evaluate('globalThis.done = false; void put().then(() => { done = true; })');
  await page.waitForFunction(() => (globalThis as any).m.getObjectByName('rough'));
  await frames(page, 5);
  assert.deepEqual(await page.evaluate('[done, w.modelStats.rough, m.userData.height ?? null]'), [false, 1, null], 'the game waits for the real one');
  const first = await pixels(browser, page);
  hold(); await page.waitForFunction(() => (globalThis as any).done); await frames(page, 10);
  assert.equal(await page.evaluate("m.getObjectByName('rough') ?? null"), null);
  const small = await pixels(browser, page);
  assert.ok(await page.evaluate('(() => { let ok = true; m.traverse((o) => { if (o.geometry) for (const a of Object.values(o.geometry.attributes)) ok &&= !a.isInterleavedBufferAttribute; }); return ok; })()'), 'plain numbers for the rest of the engine');
  assert.deepEqual(real(), []); await page.close();

  // the file as it was given
  const whole = await openGame(browser, GAME.replace('ID', id), 'webgl', { width: 640, height: 480 });
  await whole.page.route('**/assets/*as=small*', async (r) => r.fulfill({ body: bytes, contentType: 'model/gltf-binary', headers: { 'access-control-allow-origin': '*' } }));
  await whole.page.evaluate('put().then(() => 1)'); await frames(whole.page, 10);
  const given = await pixels(browser, whole.page); await whole.page.close();
  if (process.env.SHOTS) for (const [n, p] of [['given', given], ['small', small], ['rough', first]] as const) await (await import('sharp')).default(p.data, { raw: { width: p.width, height: p.height, channels: 3 } }).png().toFile(`${process.env.SHOTS}/pk-${n}.png`);
  const same = difference(given, small), near = difference(given, first);
  t.diagnostic(`given and packed ${same.mean.toFixed(3)}, given and rough ${near.mean.toFixed(3)}`);
  assert.ok(same.mean < 0.6 && same.far < 0.002, JSON.stringify(same));
  assert.ok(near.mean < 6, JSON.stringify(near));

  // WebGPU: never a moment without either
  const swap = await openGame(browser, GAME.replace('ID', id), 'webgpu', { width: 640, height: 480 });
  await swap.page.route('**/assets/*as=small*', async (r) => { await new Promise((d) => setTimeout(d, 1500)); await r.fallback(); });
  await swap.page.evaluate("void put().then(() => { globalThis.done = true; }); 0");
  await swap.page.waitForFunction(() => (globalThis as any).m.getObjectByName('rough')); await frames(swap.page, 60);
  await swap.page.evaluate(() => { const g = globalThis as any; g.gaps = 0; g.trail = []; const look = () => { g.trail.push([g.__genie.frames, g.__genie.calls, !!g.m.getObjectByName('rough'), g.done ?? false, g.__genie.shaders?.waiting ?? null].join(' ')); if (g.__genie.calls < 1) g.gaps++; if (!g.over) requestAnimationFrame(look); }; look(); });
  await swap.page.waitForFunction(() => (globalThis as any).done && !(globalThis as any).m.getObjectByName('rough'));
  await frames(swap.page, 5);
  const trail = await swap.page.evaluate('over = true, trail.slice(-24)') as string[];
  assert.equal(await swap.page.evaluate('gaps'), 0, trail.join('\n'));
  await swap.page.close();

  // WebGPU: textures as blocks
  const gpu = await openGame(browser, GAME.replace('ID', id), 'webgpu', { width: 640, height: 480 });
  await gpu.page.evaluate('put().then(() => 1)'); await frames(gpu.page, 20);
  const blocks = await pixels(browser, gpu.page), stats = await gpu.page.evaluate('({ ...w.modelStats })') as any;
  const other = await openGame(browser, GAME.replace('ID', id), 'webgpu', { width: 640, height: 480 });
  await other.page.route('**/engine/squeeze.js', (r) => r.fulfill({ body: 'export const squeezeTextures = async () => {};', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } }));
  await other.page.evaluate('put().then(() => 1)'); await frames(other.page, 20);
  const plain = await pixels(browser, other.page), untouched = await other.page.evaluate('w.modelStats.textures');
  if (process.env.SHOTS) for (const [n, p] of [['plain', plain], ['blocks', blocks]] as const) await (await import('sharp')).default(p.data, { raw: { width: p.width, height: p.height, channels: 3 } }).png().toFile(`${process.env.SHOTS}/pk-${n}.png`);
  const d = difference(plain, blocks);
  t.diagnostic(`textures ${stats.textures}, ${stats.before} -> ${stats.bytes} bytes; picture differs by ${d.mean.toFixed(3)} (control swapped ${untouched})`);
  if (stats.textures) { assert.ok(stats.bytes <= stats.before / 3.9 && d.mean < 0.6 && d.far < 0.002, JSON.stringify([stats, d])); assert.equal(untouched, 0); }
  assert.deepEqual(gpu.errors.filter((e) => !/powerPreference/.test(e)), []);
  await gpu.page.close(); await other.page.close();
});

test('what stands near the player is fetched first', { timeout: 60_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) ids.push((await addAsset('u', `m${i}`, glb((j) => { j.asset.generator = String(i); }))).id);
  const { page } = await openGame(browser, `export default { setup(w) { w.controller.mode='none'; globalThis.w=w; w.camera.position.set(0,2,0); globalThis.go=()=>{ ${JSON.stringify(ids)}.forEach((id,i)=>w.model(id,{at:[(12-i)*20,0]})); }; } };`, 'webgl');
  const asked: string[] = [];
  await page.route('**/assets/*as=small*', async (r) => { asked.push(new URL(r.request().url()).pathname.slice(8)); await new Promise((d) => setTimeout(d, 60)); await r.fallback(); });
  await page.evaluate('w.camera.position.set(0,2,0); w.camera.updateMatrixWorld(); go()');
  await page.waitForFunction(() => (globalThis as any).w.modelStats.loaded === 12);
  const order = asked.map((a) => ids.indexOf(a));
  assert.deepEqual(order.slice(0, 4).sort((a, b) => a - b), [8, 9, 10, 11], order.join());
  assert.deepEqual(order.slice(-4).sort((a, b) => a - b), [0, 1, 2, 3], order.join());
  await page.close();
});

test('weak devices and full scenes get the light version, unless the game wants it whole', { timeout: 90_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  const asked = async (before: string, o = '{}', profile = '') => {
    const { page, errors } = await openGame(browser!, GAME.replace('ID', id), 'webgl', { width: 320, height: 180 }), seen: string[] = [];
    if (profile) { await page.goto(`${page.url()}&profile=${profile}`); await page.waitForFunction(() => (window as any).__genie?.ready); }
    page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/assets/')) seen.push(u.searchParams.get('as')!); });
    await page.evaluate(`(async () => { ${before}; await put(${o}); })()`); const light = await page.evaluate('w.modelStats.light'); assert.deepEqual(errors, []); await page.close();
    return [seen.filter((x) => x !== 'rough'), light];
  };
  const full = 'w.modelStats.pictures = 600 * 2 ** 20';
  assert.deepEqual(await Promise.all([asked(''), asked('', '{}', 'mobile'), asked(full), asked('', "{ detail: 'full' }", 'mobile')]), [[['small'], 0], [['light'], 1], [['light'], 1], [['small'], 0]]);
});
