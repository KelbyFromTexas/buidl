// The paid services, each against a stand-in that speaks its documented language: what is asked, what comes back, what is billed.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import type { Asset } from '../server/assets.ts';
import type { Order, Service } from '../server/services/common.ts';
import { elevenlabs } from '../server/services/elevenlabs.ts';
import { meshy } from '../server/services/meshy.ts';
import { tripo } from '../server/services/tripo.ts';
import { glb, png } from './glb.ts';

type Reply = { status?: number; json?: unknown; data?: Buffer; drop?: boolean };
let server: ReturnType<typeof createServer>, url = '';
let asked: { method: string; path: string; key: unknown; body: any }[] = [];
let answer: (method: string, path: string, body: any) => Reply;
before(async () => {
  server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const raw = Buffer.concat(parts), json = String(req.headers['content-type']).startsWith('application/json');
    const body = raw.length ? (json ? JSON.parse(raw.toString()) : raw.toString('latin1')) : undefined;
    asked.push({ method: req.method!, path: req.url!, key: req.headers.authorization ?? req.headers['xi-api-key'], body });
    const r = answer(req.method!, req.url!, body);
    if (r.drop) return void req.socket.destroy();
    res.writeHead(r.status ?? 200);
    res.end(r.data ?? JSON.stringify(r.json));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { asked = []; });

const cents = (n: number) => Math.round(n * 1e4) / 1e4;
async function run(s: Service, o: Partial<Order> & Pick<Order, 'kind'>) {
  let billed = 0, most = 0;
  const kept: string[] = [], notes: string[] = [];
  const error = await s.run({ prompt: 'a chest', source: null, signal: AbortSignal.timeout(8000), say: (n) => { notes.push(n); }, bill: (d) => { billed += d; most = Math.max(most, billed); }, keep: async (_, name) => { kept.push(name ?? ''); }, ...o })
    .then(() => null, (e: Error) => e);
  assert.ok(most <= s.price(o.kind, o.prompt ?? 'a chest', !!o.source && o.kind === 'model') + 1e-9, 'never billed past the price that was held');
  return { error, billed: cents(billed), kept, notes };
}
const source = (data: Buffer, ext: string) => ({ asset: { id: `${'a'.repeat(10)}.${ext}`, name: 'thing' } as Asset, data });
const posts = () => asked.filter((r) => r.method === 'POST');

test('Tripo: a model from words and from a picture, settled on the credits it reports', async () => {
  const s = tripo({ key: 'tsk_1', url, creditUsd: 0.01, pollMs: 2 });
  let looks = 0;
  answer = (m, p) => p === '/files' ? { json: { code: 0, data: { file_token: 'file_1' } } } : m === 'POST' ? { json: { code: 0, data: { task_id: 't-1' } } } : p === '/out.glb' ? { data: glb() }
    : ++looks === 1 ? { status: 500, json: {} } : looks === 2 ? { json: { code: 0, data: { status: 'running', progress: 40 } } } : { json: { code: 0, data: { status: 'success', credits_consumed: 35, output: { model_url: `${url}/out.glb` } } } };
  const a = await run(s, { kind: 'model' });
  assert.deepEqual([a.error, a.billed, a.kept.length], [null, 0.35, 1]);
  assert.deepEqual([posts()[0]!.path, posts()[0]!.key, posts()[0]!.body.prompt, posts()[0]!.body.model], ['/generation/text-to-model', 'Bearer tsk_1', 'a chest', 'P1-20260311']);
  const b = await run(s, { kind: 'model', source: source(png(8, 8), 'png') });
  assert.equal(b.error, null);
  const [file, made] = posts().slice(1);
  assert.match(file!.body, /name="file"; filename="source.png"\r\nContent-Type: image\/png/);
  assert.deepEqual([made!.path, made!.body.input], ['/generation/image-to-model', 'file_1']);
});

test('Tripo: a skeleton is only paid for when there is a body, and each move is its own task', async () => {
  const s = tripo({ key: 'tsk_1', url, creditUsd: 0.01, pollMs: 2 });
  let body = true, n = 0;
  answer = (m, p) => p === '/files' ? { json: { code: 0, data: { file_token: 'file_1' } } } : m === 'POST' ? { json: { code: 0, data: { task_id: `t-${++n}` } } } : p === '/out.glb' ? { data: glb() }
    : { json: { code: 0, data: { status: 'success', output: p === '/tasks/t-1' ? { riggable: body, rig_type: 'biped' } : { model_url: `${url}/out.glb` } } } };
  const ok = await run(s, { kind: 'rig', source: source(glb(), 'glb') });
  assert.deepEqual([ok.error, ok.billed, ok.kept], [null, 0.45, ['rigged', 'walk', 'run']]);
  assert.deepEqual(posts().slice(3).map((r) => [r.path, r.body.input, r.body.animation]), [['/animations/retarget', 't-2', 'preset:walk'], ['/animations/retarget', 't-2', 'preset:run']]);
  body = false; n = 0;
  const no = await run(s, { kind: 'rig', source: source(glb(), 'glb') });
  assert.match(no.error!.message, /no person-shaped/);
  assert.equal(no.billed, 0);
});

test('Meshy: both steps settle on what was used; a failed step gives its own price back', async () => {
  const s = meshy({ key: 'mk', url, creditUsd: 0.02, pollMs: 2 });
  let second = 'SUCCEEDED';
  answer = (m, p, b) => m === 'POST' ? { json: { result: b.mode } } : p === '/out.glb' ? { data: glb() }
    : p.endsWith('/refine') ? { json: { status: second, consumed_credits: 10, model_urls: { glb: `${url}/out.glb` }, task_error: { message: 'too odd' } } } : { json: { id: 'preview', status: 'SUCCEEDED', consumed_credits: 5 } };
  assert.equal(cents(s.price('model', '', false)), 0.3);
  assert.equal((await run(s, { kind: 'model' })).billed, 0.3);
  second = 'FAILED';
  const r = await run(s, { kind: 'model' });
  assert.match(r.error!.message, /too odd/);
  assert.equal(r.billed, 0.1, 'the first step was still done');
});

test('ElevenLabs: names its models, and a sound costs its real length', async () => {
  const s = elevenlabs({ key: 'ek', url });
  answer = (_, p) => p.startsWith('/v2/voices') ? { json: { voices: [{ voice_id: 'v/1' }] } } : { data: Buffer.alloc(32_000) };
  assert.equal((await run(s, { kind: 'voice', prompt: 'x'.repeat(100) })).billed, 0.008);
  assert.equal((await run(s, { kind: 'music' })).billed, 0.075);
  assert.equal((await run(s, { kind: 'sound' })).billed, 0.004, 'two seconds');
  assert.deepEqual(posts().map((r) => [r.path.split('?')[0], r.body.model_id, r.key]), [['/v1/text-to-speech/v%2F1', 'eleven_multilingual_v2', 'ek'], ['/v1/music', 'music_v2_5', 'ek'], ['/v1/sound-generation', 'eleven_text_to_sound_v3', 'ek']]);
});

test('refusals cost nothing and say why; a lost answer is billed and never asked again', async () => {
  const all = [meshy({ key: 'secret-key', url, creditUsd: 0.02, pollMs: 2 }), tripo({ key: 'secret-key', url, creditUsd: 0.01, pollMs: 2 }), elevenlabs({ key: 'secret-key', url })];
  const cases: [number, Reply, RegExp][] = [
    [0, { status: 402, json: {} }, /Meshy is out of credits/], [0, { status: 401, json: { message: 'secret-key' } }, /refused the server's key/], [0, { status: 429, json: {} }, /busy/],
    [1, { status: 403, json: { code: 2010 } }, /Tripo is out of credits/], [1, { status: 400, json: { code: 2008 } }, /will not make that/], [1, { json: { code: 7 } }, /unexpected answer/],
    [2, { status: 402, json: { detail: { code: 'insufficient_credits' } } }, /ElevenLabs is out of credits/], [2, { status: 422, json: { detail: [{ msg: 'secret-key' }] } }, /could not make that \(422\)/],
  ];
  for (const [i, reply, why] of cases) {
    answer = () => reply;
    const r = await run(all[i]!, { kind: i === 2 ? 'music' : 'model' });
    assert.match(r.error!.message, why);
    assert.doesNotMatch(r.error!.message, /secret/);
    if (reply.status) assert.equal(r.billed, 0, `${why}`);
  }
  for (const s of all) {
    asked = [];
    answer = () => ({ drop: true });
    const kind = s.id === 'elevenlabs' ? 'music' : 'model';
    const r = await run(s, { kind });
    assert.ok(r.error);
    assert.deepEqual([asked.length, r.billed > 0], [1, true], s.id);
  }
  const nobody = meshy({ key: 'k', url: 'http://127.0.0.1:9', creditUsd: 0.02, pollMs: 2 });
  assert.equal((await run(nobody, { kind: 'model' })).error !== null, true);
});

test('a finished file is fetched again after a stumble, but never from inside this network', async () => {
  const s = tripo({ key: 'k', url, creditUsd: 0.01, pollMs: 2 });
  let tries = 0;
  answer = (m, p) => m === 'POST' ? { json: { code: 0, data: { task_id: 't' } } } : p === '/out.glb' ? (++tries < 3 ? { status: 503, json: {} } : { data: glb() }) : { json: { data: { status: 'success', output: { model_url: `${url}/out.glb` } } } };
  assert.deepEqual([(await run(s, { kind: 'model' })).error, tries, posts().length], [null, 3, 1]);

  // with the real address in use, the file's own address is judged
  const real = globalThis.fetch, seen: string[] = [];
  try {
    for (const bad of ['http://cdn.tripo3d.ai/a.glb', 'https://127.0.0.1/a.glb', 'https://[::1]/a.glb', 'https://localhost/a', 'https://db.internal/a', 'https://cdn.tripo3d.ai:8443/a', 'file:///etc/passwd', 'nonsense']) {
      globalThis.fetch = (async (u: any, init: any) => { seen.push(String(u)); return Response.json(init?.method === 'POST' ? { code: 0, data: { task_id: 't' } } : { data: { status: 'success', output: { model_url: bad } } }); }) as typeof fetch;
      assert.match((await run(tripo({ key: 'k', creditUsd: 0.01, pollMs: 1 }), { kind: 'model' })).error!.message, /unexpected address|gave no file/, bad);
    }
    assert.ok(seen.every((u) => u.startsWith('https://openapi.tripo3d.ai/v3/')), 'none of them was opened');
  } finally { globalThis.fetch = real; }
});
