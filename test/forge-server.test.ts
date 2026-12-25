// The Forge's server side: what Meshy is asked and what it may cost, the genie's recipes, and jobs through the real route.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { cleanRecipe } from '../engine/forge.js';
import { mergeRecipe } from '../genie/forge.ts';
import { startServers } from '../server/app.ts';
import type { Asset } from '../server/assets.ts';
import type { Options, Order, Paid } from '../server/services/common.ts';
import { meshy } from '../server/services/meshy.ts';
import type { GenieModule } from '../server/wish.ts';
import { SWORD, WOLF } from './forge-models.ts';
import { glb, png } from './glb.ts';

let fake: ReturnType<typeof createServer>, url = '', dir = '', s: Awaited<ReturnType<typeof startServers>>;
let asked: { path: string; body: any }[] = [];
const credits: Record<string, number> = { '/v1/text-to-image': 3, '/v1/image-to-image': 3, '/v1/multi-image-to-3d': 30, '/v1/image-to-3d': 15, '/v1/retexture': 10 };
let told: any = null, condensed = 0, drawn = 0;
const module = { genieMode: () => 'api', grantWish: async () => { throw new Error('no'); }, drawPicture: async () => png(8, 8),
  forge: async (_: string, task: string, o: any) => { told = { task, ...o }; return task === 'motion' ? { motion: { name: 'wave' } } : { recipe: cleanRecipe(SWORD) }; },
  condense: async (_: string, p: string, max: number) => { condensed++; return p.slice(0, max); } } as unknown as GenieModule;
before(async () => {
  fake = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const p = req.url!;
    if (p === '/out.glb') return void res.end(glb());
    if (p === '/out.png') return void res.end(png(16, 16 + (drawn++ % 40)));
    if (req.method === 'POST') { const body = JSON.parse(raw); asked.push({ path: p, body }); return void res.end(JSON.stringify({ result: `${p.slice(1).replaceAll('/', '_')}_${body.mode ?? ''}_${(body.ai_model ?? '').replace('.', '')}` })); }
    const kind = Object.keys(credits).find((k) => p.startsWith(k));
    const used = p.includes('_preview_') ? (p.includes('71') ? 20 : 5) : p.includes('_refine_') ? 10 : kind === '/v1/image-to-3d' && p.includes('71') ? 30 : credits[kind!]!;
    res.end(JSON.stringify({ id: 'preview', status: 'SUCCEEDED', consumed_credits: used, model_urls: { glb: `${url}/out.glb` }, image_urls: [`${url}/out.png`] }));
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  dir = await mkdtemp(path.join(tmpdir(), 'forge-')); process.env.DATA_DIR = dir;
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', writesPerMinute: 10_000, loadGenie: async () => module, maker: { meshyKey: 'mk', meshyUrl: url, pollMs: 3, paidPerUser: 3, paidPerDay: 100, tripoKey: '', elevenKey: '', blender: null } });
});
after(async () => { await s.close(); fake.closeAllConnections(); fake.close(); await rm(dir, { recursive: true, force: true }); });
beforeEach(() => { asked = []; });
const pic = (n = 'a') => ({ asset: { id: `${n.repeat(32)}.png`, name: 'thing' } as Asset, data: png(8, 8) });

async function run(kind: Paid, options: Options, source: Order['source'] = null) {
  const m = meshy({ key: 'mk', url, creditUsd: 0.02, pollMs: 2 }), kept: string[] = [];
  let billed = 0;
  await m.run({ kind, prompt: 'a fox', source, options, signal: AbortSignal.timeout(8000), say: () => {}, bill: (d) => { billed += d; }, keep: async (_, n) => { kept.push(n ?? ''); } });
  assert.ok(billed <= m.price(kind, 'a fox', !!source, options) + 1e-9, `${kind}: billed ${billed}, held ${m.price(kind, 'a fox', !!source, options)}`);
  return { kept, billed: Math.round(billed * 100) / 100, posts: asked };
}

test('a concept sheet: the front is drawn first, every other view from it, each at its own price', async () => {
  const r = await run('concept', { views: ['front', 'back', 'left'] });
  assert.deepEqual([r.kept, r.billed], [['front', 'back', 'left'], 0.18]);
  assert.deepEqual(r.posts.map((p) => p.path), ['/v1/text-to-image', '/v1/image-to-image', '/v1/image-to-image']);
  assert.match(r.posts[1]!.body.reference_image_urls[0], /^data:image\/png;base64,/);
  assert.match(r.posts[1]!.body.prompt, /rear view/);
  asked = [];
  assert.equal((await run('concept', { views: ['back'] }, pic())).posts[0]!.path, '/v1/image-to-image', 'one view again starts from the approved front');
});

test('models: light ones stay cheap, big ones and several pictures use the fine model, paint keeps the shape', async () => {
  let r = await run('model', { triangles: 3000, pose: 'a-pose' });
  assert.deepEqual([r.billed, r.posts[0]!.body.model_type, r.posts[0]!.body.target_polycount, r.posts[0]!.body.pose_mode], [0.3, 'smart-topology', 3000, 'a-pose']);
  asked = []; r = await run('model', { triangles: 80_000, pbr: true, texture: 4096 });
  assert.deepEqual([r.billed, r.posts[0]!.body.ai_model, r.posts[1]!.body.enable_pbr, r.posts[1]!.body.texture_resolution], [0.6, 'meshy-7.1', true, '4k']);
  asked = []; r = await run('model', { more: [pic('b'), pic('c')] }, pic());
  assert.deepEqual([r.billed, r.posts[0]!.path, r.posts[0]!.body.image_urls.length], [0.6, '/v1/multi-image-to-3d', 3]);
  asked = []; r = await run('texture', {}, { asset: { id: `${'d'.repeat(32)}.glb`, name: 'x' } as Asset, data: glb() });
  assert.deepEqual([r.billed, r.kept, r.posts[0]!.path], [0.2, ['painted'], '/v1/retexture']);
});

test('changing some parts: others stay byte for byte, and shared materials do not spread the change', () => {
  const old = cleanRecipe(SWORD);
  const next = mergeRecipe(old, { set: [{ ...SWORD.parts[2], shapes: [{ type: 'cylinder', at: [0, 0.08, 0], r: 0.03, h: 0.18 }] }, { ...SWORD.parts[0], shapes: [{ type: 'ball', size: 9 }] }], remove: ['guard'], materials: { steel: { color: '#ff0000' } } }, ['grip']);
  assert.deepEqual(next.parts.map((p) => p.name), ['blade', 'guard', 'grip']);
  assert.deepEqual(next.parts[0], old.parts[0]); assert.deepEqual(next.parts[1], old.parts[1]);
  assert.notDeepEqual(next.parts[2], old.parts[2]);
  const painted = mergeRecipe(old, { set: [old.parts[0]], materials: { steel: { color: '#ff0000' } } }, ['blade']);
  assert.equal(painted.materials[painted.parts[0]!.mat]!.color, '#ff0000');
  assert.equal(painted.materials[painted.parts[1]!.mat]!.color, '#c8d0da', 'the guard was not selected');
  assert.equal(mergeRecipe(WOLF, { materials: { fur: { color: '#111111' } } }).materials.fur!.color, '#111111');
});

test('through the site: long descriptions, recipes, results, limits, and only your own pictures', async () => {
  const api = async (p: string, token?: string, body?: unknown) => { const r = await fetch(`${s.appOrigin}/api/${p}`, { method: body === undefined ? 'GET' : 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
  const guest = async (name: string) => (await api('guest', undefined, { name })).json.token as string;
  const done = async (token: string, r: { status: number; json: any }) => { assert.equal(r.status, 200, JSON.stringify(r.json)); for (;;) { const j = (await api('assets', token)).json.jobs.find((x: any) => x.id === r.json.id); if (j.status !== 'working') return j; await new Promise((k) => setTimeout(k, 15)); } };
  const ann = await guest('Ann'), bob = await guest('Bob');
  assert.deepEqual(['concept', 'texture', 'sculpt', 'adjust', 'motion'].map((k) => true), Object.entries((await api('assets', ann)).json.can).filter(([k]) => ['concept', 'texture', 'sculpt', 'adjust', 'motion'].includes(k)).map(([, v]) => v));
  const long = 'scales '.repeat(1200);
  const made = await done(ann, await api('assets/make', ann, { kind: 'sculpt', prompt: long, rig: 'dragon', options: { triangles: 9e9 } }));
  assert.deepEqual([made.status, made.result.recipe.name, made.assets.length], ['done', 'Sword', 0]);
  assert.deepEqual([told.task, told.rig, told.triangles, told.prompt.length > 8000], ['sculpt', 'dragon', 200_000, true]);
  await done(ann, await api('assets/make', ann, { kind: 'adjust', prompt: 'wider', recipe: WOLF, select: ['body', 5], model: { parts: [] } }));
  assert.deepEqual([told.recipe.name, told.select], ['Wolf', ['body']]);
  assert.equal((await done(ann, await api('assets/make', ann, { kind: 'motion', prompt: 'wave', rig: 'humanoid' }))).result.motion.name, 'wave');
  const sheet = await done(ann, await api('assets/make', ann, { kind: 'concept', prompt: long, options: { views: ['front', 'back', 'evil'] } }));
  assert.deepEqual([sheet.status, sheet.assets.length, condensed], ['done', 2, 1], sheet.note);
  assert.ok(asked.every((a) => a.body.prompt.length < 2200));
  assert.equal((await api('assets/make', bob, { kind: 'model', from: sheet.assets[0] })).status >= 400, true);
  const mine = (await api('assets', ann)).json.assets.map((a: any) => a.id);
  assert.equal((await done(ann, await api('assets/make', ann, { kind: 'model', from: mine[0], options: { more: [mine[1]] } }))).status, 'done');
  assert.equal((await api('assets/make', ann, { kind: 'texture', prompt: 'gold', from: mine[0] })).status, 400, 'a picture has no shape to paint');
});
