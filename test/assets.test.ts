// The library: what files get in, who can touch them, making new ones, and using them in a real game.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createWorld } from '../engine/runtime.js';
import { cleanLayout, createStage } from '../engine/layout.js';
import { rasterize, renderEffect } from '../genie/make.ts';
import { wishPrompt } from '../genie/prompt.ts';
import { testGame } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import { addAsset, inspectFile, listAssets, readAsset } from '../server/assets.ts';
import { findBlender } from '../server/make.ts';
import type { GenieModule } from '../server/wish.ts';
import { glb, png } from './glb.ts';

let dir: string, s: Awaited<ReturnType<typeof startServers>>, fake: ReturnType<typeof createServer>;
const asked: { method: string; url: string; body: any; key: unknown }[] = [];
let fail = false;
const module = {
  genieMode: () => 'api', grantWish: async () => { throw new Error('no'); },
  drawPicture: async (_: string, prompt: string) => { if (prompt === 'slow') await new Promise((r) => setTimeout(r, 300)); return png(16, 16); },
  makeEffect: async () => renderEffect({ layers: [{ wave: 'sine' }] }), photograph: async () => png(4, 4),
} as unknown as GenieModule;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'assets-'));
  process.env.DATA_DIR = dir;
  fake = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const url = req.url!;
    asked.push({ method: req.method!, url, body: body && JSON.parse(body), key: req.headers.authorization ?? req.headers['xi-api-key'] });
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    const json = (o: unknown) => res.end(JSON.stringify(o));
    if (fail && req.method === 'POST') { res.writeHead(500); return res.end('secret detail'); }
    if (url === '/file.glb') return res.end(glb());
    if (url === '/walk.glb') return res.end(glb((j) => { j.animations[0].name = 'Walk'; }));
    if (url.startsWith('/v2/voices')) return json({ voices: [{ voice_id: 'v1' }] });
    if (/^\/v1\/(text-to-speech|music|sound-generation)/.test(url)) return res.end(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200)]));
    if (req.method === 'POST') return json({ result: 'task-1' });
    return json({ id: 'task-1', status: 'SUCCEEDED', model_urls: { glb: `${base}/file.glb` }, result: { rigged_character_glb_url: `${base}/file.glb`, basic_animations: { walking_armature_glb_url: `${base}/walk.glb` } } });
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', writesPerMinute: 10_000, loadGenie: async () => module,
    maker: { meshyKey: 'mk', elevenKey: 'ek', meshyUrl: url, elevenUrl: url, pollMs: 5, paidPerUser: 6, paidPerDay: 100 } });
});
after(async () => { await s.close(); fake.close(); await rm(dir, { recursive: true, force: true }); });

const api = async (p: string, o: { method?: string; token?: string; body?: unknown } = {}) => {
  const raw = Buffer.isBuffer(o.body);
  const res = await fetch(`${s.appOrigin}/api/${p}`, { method: o.method ?? (o.body === undefined ? 'GET' : 'POST'), headers: o.token ? { authorization: `Bearer ${o.token}` } : {}, body: o.body === undefined ? undefined : raw ? o.body as any : JSON.stringify(o.body) });
  return { status: res.status, json: await res.json() as any };
};
const guest = async () => (await api('guest', { body: { name: 'x' } })).json.token as string;
async function finished(token: string, id: string) {
  for (let i = 0; i < 2400; i++) {
    const j = (await api('assets', { token })).json.jobs.find((x: any) => x.id === id);
    if (j.status !== 'working') return j;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('never finished');
}

test('files are judged by their bytes, and unsafe ones are refused with a reason', () => {
  const m = inspectFile(glb());
  assert.deepEqual([m.ext, m.triangles, m.clips], ['glb', 4, ['Hop']]);
  assert.deepEqual(inspectFile(png(20, 10)), { ext: 'png', kind: 'picture', width: 20, height: 10 });
  const refused: [Buffer, RegExp][] = [
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), /Use a \.glb/],
    [Buffer.from('<!doctype html><script>1</script>'), /Use a \.glb/], [Buffer.alloc(0), /Use a/],
    [png(8, 8, 60_000), /4096/],
    [glb((j) => { j.images[0] = { uri: 'https://evil.example/x.png' }; }), /other files/],
    [glb((j) => { j.buffers.push({ uri: 'http://10.0.0.1/', byteLength: 1 }); }), /other files/],
    [glb((j) => { j.extensionsRequired = ['KHR_draco_mesh_compression']; }), /compression/],
    [glb((j) => { j.accessors[2].count = 9e6; }), /triangles/],
    [glb((j) => { j.images[0].bufferView = 0; }), /texture/], [glb((j) => { j.images[0].bufferView = 99; }), /texture/],
    [glb().subarray(0, 300), /damaged/], [Buffer.from('glTF'), /damaged/],
  ];
  for (const [bytes, why] of refused) assert.throws(() => inspectFile(bytes), why);
  // no cut-off or scrambled file may crash the reader
  const good = glb();
  for (let i = 0; i < 400; i++) {
    const b = Buffer.from(i % 2 ? good : png());
    b[(i * 7919) % b.length] = i & 255;
    try { inspectFile(b.subarray(0, i % 3 ? b.length : (i * 31) % b.length)); } catch (e: any) { assert.ok(e.status === 400, String(e)); }
  }
});

test('a library is private to its owner; files are shared by link and cached for ever', async () => {
  const [ann, bob] = [await guest(), await guest()];
  assert.equal((await api('assets')).status, 401);
  const a = (await api('assets?name=My%20%3Cb%3Ebox.glb', { token: ann, body: glb() })).json;
  assert.deepEqual([a.kind, a.name], ['model', 'My bbox']);
  assert.equal((await api('assets?name=again.glb', { token: ann, body: glb() })).json.id, a.id);
  assert.equal((await api('assets', { token: ann })).json.assets.length, 1, 'the same file is kept once');
  assert.equal((await api('assets?name=x.png', { token: ann, body: Buffer.from('nope') })).status, 400);
  assert.equal((await api('assets', { token: bob })).json.assets.length, 0);
  for (const [method, body] of [['PATCH', { name: 'mine' }], ['DELETE', undefined]] as const) assert.equal((await api(`assets/${a.id}`, { token: bob, method, body })).status, 404);
  assert.equal((await api('assets/make', { token: bob, body: { kind: 'tidy', from: a.id } })).status >= 400, true);
  const get = (p: string) => fetch(`${s.gameOrigin}/assets/${p}`);
  const file = await get(a.id);
  assert.deepEqual([file.status, file.headers.get('content-type'), file.headers.get('access-control-allow-origin'), file.headers.get('x-content-type-options')], [200, 'model/gltf-binary', '*', 'nosniff']);
  assert.match(file.headers.get('cache-control')!, /immutable/);
  assert.ok(Buffer.from(await file.arrayBuffer()).equals(glb()));
  for (const p of ['', '..%2f..%2flibraries', 'a.glb', `${'0'.repeat(32)}.glb`, `${'0'.repeat(32)}.html`]) assert.equal((await get(p)).status, 404, p);
  assert.equal((await api(`assets/${a.id}`, { token: ann, method: 'DELETE' })).status, 200);
  assert.equal((await api('assets', { token: ann })).json.assets.length, 0);
  assert.equal((await get(a.id)).status, 200, 'games that use it keep working');
});

test('making things: free ones, paid ones, rigging, limits, and failures that are charged only once', async () => {
  const token = await guest();
  const make = (body: object, t = token) => api('assets/make', { token: t, body });
  assert.equal((await make({ kind: 'evil', prompt: 'x' })).status, 400);
  assert.equal((await make({ kind: 'picture', prompt: ' ' })).status, 400);
  const slow = (await make({ kind: 'picture', prompt: 'slow' })).json;
  assert.equal((await make({ kind: 'effect', prompt: 'x' })).status, 409, 'one at a time');
  assert.equal((await finished(token, slow.id)).status, 'done');
  assert.equal((await finished(token, (await make({ kind: 'effect', prompt: 'boing' })).json.id)).status, 'done');
  const chest = await finished(token, (await make({ kind: 'model', prompt: 'a chest' })).json.id);
  assert.equal(chest.status, 'done', chest.note);
  assert.deepEqual(asked.filter((r) => r.method === 'POST').map((r) => [r.url, r.body.mode, r.key]), [['/v2/text-to-3d', 'preview', 'Bearer mk'], ['/v2/text-to-3d', 'refine', 'Bearer mk']]);
  const rigged = await finished(token, (await make({ kind: 'rig', from: chest.assets[0] })).json.id);
  assert.equal(rigged.status, 'done', rigged.note);
  const lib = (await api('assets', { token })).json.assets;
  assert.ok(lib.some((a: any) => a.name === 'a chest walk' && a.clips[0] === 'Walk'));
  const drawn = lib.find((a: any) => a.kind === 'picture');
  assert.equal((await make({ kind: 'rig', from: drawn.id })).status, 400);
  assert.equal((await finished(token, (await make({ kind: 'model', from: drawn.id })).json.id)).status, 'done');
  assert.match(asked.findLast((r) => r.url === '/v1/image-to-3d' && r.method === 'POST')!.body.image_url, /^data:image\/png;base64,/);
  assert.equal((await finished(token, (await make({ kind: 'voice', prompt: 'Hello there' })).json.id)).status, 'done');
  assert.equal(asked.at(-1)!.key, 'ek');
  fail = true;
  const before = asked.length;
  const broken = await finished(token, (await make({ kind: 'music', prompt: 'harp' })).json.id);
  fail = false;
  assert.equal(broken.status, 'failed');
  assert.doesNotMatch(broken.note, /secret/);
  assert.equal(asked.length, before + 1, 'a failed request is not sent again');
  assert.equal((await finished(token, (await make({ kind: 'sound', prompt: 'sea' })).json.id)).status, 'done');
  assert.equal((await make({ kind: 'sound', prompt: 'wind' })).status, 429, 'six paid makings a day here');
  assert.equal((await make({ kind: 'effect', prompt: 'free still works' })).status, 200);
});

test('sound recipes always render to the same safe WAV', () => {
  const recipe = { layers: [{ wave: 'noise', dur: 0.1, cutoff: 900 }, { wave: 'saw', from: 900, to: 90, dur: 0.4, wobble: 0.3, wobbleRate: 9 }] };
  const a = renderEffect(recipe);
  assert.ok(a.equals(renderEffect(recipe)));
  assert.deepEqual([inspectFile(a).ext, a.length], ['wav', 44 + 32_000 * 0.4 * 2]);
  assert.ok(renderEffect({ layers: Array(999).fill({ wave: {}, dur: 1e9, from: -5, to: NaN, gain: 1e9 }) }).length < 200_000);
  for (const bad of [null, {}, { layers: [] }, { layers: [{ gain: 0 }] }]) assert.throws(() => renderEffect(bad), /sound/);
});

test('drawings run no scripts and fetch nothing', async () => {
  let hits = 0;
  const trap = createServer((_, res) => { hits++; res.end(); });
  await new Promise<void>((r) => trap.listen(0, '127.0.0.1', r));
  const u = `http://127.0.0.1:${(trap.address() as AddressInfo).port}/`;
  const out = await rasterize(`<svg viewBox="0 0 10 10" onload="fetch('${u}')"><image href="${u}" width="5" height="5"/><script>fetch('${u}')</script><circle cx="5" cy="5" r="4" fill="red"/></svg></body><img src="${u}"><iframe src="${u}"></iframe>`, 64);
  trap.close();
  assert.deepEqual([hits, inspectFile(out).width], [0, 64]);
});

test('a real game loads a textured model, plays its clip, blocks the player and shows pictures; a made-up id is reported', async () => {
  const m = await addAsset('u', 'box', glb());
  const p = await addAsset('u', 'pic', png(32, 16));
  const w = await addAsset('u', 'beep', renderEffect({ layers: [{ wave: 'sine' }] }));
  const code = `import * as THREE from 'three';
  let box, pic, tex, loaded = 0, hopped = false;
  export default { title: 't', setup(world) {
    box = world.model('${m.id}', { at: [3, -6], height: 4, onLoad: () => loaded++ });
    pic = world.picture('${p.id}', { at: [-3, -6], height: 2 });
    tex = world.texture('${p.id}', { repeat: 4 });
    world.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: tex })));
    world.sound('${w.id}'); world.audio.music('${w.id}');
  }, update(world) {
    if (world.time < 1.5) return;
    if (!loaded) throw new Error('model never came');
    const top = new THREE.Box3().setFromObject(box).max.y - box.position.y;
    if (top < 4 || top > 6.01 || box.userData.height !== 4) throw new Error('height ' + top);
    if (top > 4.1) hopped = true;
    if (world.time > 2.8 && !hopped) throw new Error('it never hopped');
    if (box.userData.clips[0] !== 'Hop') throw new Error('clips ' + box.userData.clips);
    if (world.solids.size !== 1) throw new Error('solids ' + world.solids.size);
    if (pic.scale.x !== 4 || !tex.image) throw new Error('picture ' + pic.scale.x);
  } };`;
  const [good, wrong] = await Promise.all([testGame(code, { timeoutMs: 40_000 }), testGame(code.replace(m.id, `${'0'.repeat(32)}.glb`), { timeoutMs: 40_000 })]);
  assert.deepEqual(good.errors, []);
  assert.equal(wrong.ok, false);
});

test('in a real game walls follow the model, also turned and moved, and a body can be set straight', async () => {
  const m = await addAsset('u', 'box', glb());
  const code = `import * as THREE from 'three';
  let cross, turned, flat, hinge, loaded = 0, moved = false;
  const onLoad = () => loaded++;
  const hit = (w, x, y, z) => [...w.solids.values()].some((b) => b.containsPoint(new THREE.Vector3(x, y, z)));
  const size = (o) => new THREE.Box3().setFromObject(o.children[0]).getSize(new THREE.Vector3());
  export default { title: 't', setup(world) {
    // two crossed sheets, 2 by 4 metres: the corners between them are free
    cross = world.model('${m.id}', { at: [10, 0], height: 4, solid: 'shape', onLoad });
    turned = world.model('${m.id}', { at: [20, 0], height: 4, rot: Math.PI / 4, solid: 'shape', onLoad });
    flat = world.model('${m.id}', { at: [30, 0], up: 'z', scale: 1, solid: false, onLoad });
    hinge = world.model('${m.id}', { at: [40, 0], pivot: 'file', solid: true, onLoad });
  }, update(world) {
    if (world.time < 2.2) return;
    if (loaded !== 4) throw new Error('loaded ' + loaded);
    const y = cross.position.y + 1;
    if (!moved) {
      if (!hit(world, 10.7, y, 0) || !hit(world, 10, y, .7) || hit(world, 10.7, y, .7)) throw new Error('cross');
      if (!hit(world, 20.5, y, .5) || !hit(world, 19.5, y, .5) || hit(world, 20.9, y, 0)) throw new Error('turned');
      const s = size(flat); if (Math.abs(s.z - 2 * s.x) > .5 && Math.abs(s.y / s.x - 1) > .3) throw new Error('flat ' + s.toArray());
      if (Math.abs(hinge.children[0].position.x) > 1e-6) throw new Error('pivot');
      cross.position.x = 60; moved = world.time; return;
    }
    if (world.time < moved + .3) return;
    if (!hit(world, 60.7, y, 0) || hit(world, 10.7, y, 0)) throw new Error('moved');
    world.remove(cross); moved = Infinity;
    if (hit(world, 60.7, y, 0)) throw new Error('left behind');
  } };`;
  assert.deepEqual((await testGame(code, { timeoutMs: 40_000 })).errors, []);
});

test('Blender tidies a heavy model without losing its texture or moves', { skip: !findBlender() && 'no Blender here' }, async () => {
  const token = await guest();
  const heavy = (await api('assets?name=heavy.glb', { token, body: glb(undefined, 130) })).json;
  assert.equal(heavy.triangles, 67_600);
  const job = await finished(token, (await api('assets/make', { token, body: { kind: 'tidy', from: heavy.id } })).json.id);
  assert.equal(job.status, 'done', job.note);
  const light = (await api('assets', { token })).json.assets.find((a: any) => a.id === job.assets[0]);
  assert.ok(light.triangles <= 15_100 && light.triangles > 1000, String(light.triangles));
  assert.deepEqual(light.clips, ['Hop']);
  assert.match((await readAsset(light.id))!.toString('latin1'), /"images"/);
});

test('the editor places library files, and the genie is told their names', async () => {
  const id = `${'a'.repeat(32)}.glb`;
  const l: any = cleanLayout({ added: [{ id: 'a', what: `asset:${id}`, text: 'Robot', x: 3, z: 4, s: 2 }, { id: 'b', what: 'asset:../../x.glb' }, { id: 'c', what: `asset:${'a'.repeat(32)}.wav` }] });
  assert.deepEqual(l.added.map((a: any) => a.id), ['a']);
  const world: any = createWorld({ THREE, headless: true });
  const stage = createStage(world);
  stage.load(l);
  assert.deepEqual([stage.items()[0].label, stage.object('a:a').position.x, stage.object('a:a').scale.x], ['Robot', 3, 2]);
  const p = wishPrompt({ code: 'x', wish: 'w', history: [], assets: [{ id, name: 'Robot</library>"', kind: 'model', clips: ['Walk'] }] });
  assert.match(p, new RegExp(`- model "Robot/library": '${id}' clips: Walk`));
  assert.equal((await listAssets('nobody')).length, 0);
});
