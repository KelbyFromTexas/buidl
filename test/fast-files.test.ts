import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { startServers } from '../server/app.ts';
import { createSqueezer, pickEncoding, zip } from '../server/compress.ts';
import * as store from '../server/store.ts';

const root = path.resolve(import.meta.dirname, '..');
let tmp: string;
let s: Awaited<ReturnType<typeof startServers>>;

/** Text that compresses well and is different for each seed. */
const text = (seed: string, lines = 200) => Array.from({ length: lines }, (_, i) => `export const ${seed}${i} = 'the genie builds a game';`).join('\n');
const png = randomBytes(4000);

before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'fast-files-'));
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.TEMPLATES_DIR = path.join(tmp, 'templates');
  const files: Record<string, string | Buffer> = {
    'templates/blank/game.js': text('blank'),
    'templates/blank/meta.json': JSON.stringify({ title: 'Blank arena', blurb: 'Flat' }),
    'engine/frame.html': `<script type="importmap">{}</script><body data-app-origin="__APP_ORIGIN__" data-game-url="__GAME_URL__">${'<p>loading</p>'.repeat(200)}`,
    'engine/runtime.js': text('runtime'),
    'engine/changing.js': text('before'),
    'engine/crowd.js': text('crowd'),
    'engine/small.js': 'export const x = 1;',
    'engine/picture.png': png,
    'web/index.html': '<!doctype html>app',
  };
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(tmp, name)), { recursive: true });
    await writeFile(path.join(tmp, name), body);
  }
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'pem' }) as string;
  s = await startServers({
    port: 0, gamePort: 0, host: '127.0.0.1', engineDir: path.join(tmp, 'engine'), webDir: path.join(tmp, 'web'),
    privyAppId: 'test-app', privyKey: key, loadGenie: async () => null, live: null,
  });
});

after(async () => {
  await s?.close();
  await rm(tmp, { recursive: true, force: true });
});

type Answer = { status: number; headers: IncomingHttpHeaders; body: Buffer };
/** node:http, because fetch unpacks without saying so. */
function get(p: string, headers: Record<string, string> = {}, method = 'GET', port = s.gamePort): Promise<Answer> {
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
    }).on('error', reject).end();
  });
}
const unpack = (a: Answer) => a.headers['content-encoding'] === 'br' ? brotliDecompressSync(a.body) : a.headers['content-encoding'] === 'gzip' ? gunzipSync(a.body) : a.body;

test('Accept-Encoding is read with its weights', () => {
  assert.equal(pickEncoding('gzip, deflate, br'), 'br');
  assert.equal(pickEncoding('br;q=0, gzip'), 'gzip');
  assert.equal(pickEncoding('br;q=0, gzip;q=0.0'), null);
  assert.equal(pickEncoding('identity'), null);
  assert.equal(pickEncoding('*'), 'br');
  assert.equal(pickEncoding('*;q=0.5, br;q=0'), 'gzip');
  assert.equal(pickEncoding(undefined), null);
});

test('br, gzip and plain bodies are the same bytes, with their lengths and a tag each', async () => {
  const bytes = await readFile(path.join(tmp, 'engine', 'runtime.js'));
  const tags = new Set<string>();
  for (const [accept, encoding] of [['br, gzip', 'br'], ['br;q=0, gzip', 'gzip'], ['identity', undefined]] as const) {
    const a = await get('/engine/runtime.js', { 'accept-encoding': accept });
    assert.equal(a.status, 200);
    assert.equal(a.headers['content-encoding'], encoding);
    assert.equal(a.headers.vary, 'Accept-Encoding');
    assert.equal(a.headers['cache-control'], 'no-cache');
    assert.equal(Number(a.headers['content-length']), a.body.length);
    assert.ok(a.headers['last-modified']);
    assert.deepEqual(unpack(a), bytes);
    if (encoding) assert.ok(a.body.length < bytes.length / 2);
    tags.add(a.headers.etag!);
    const head = await get('/engine/runtime.js', { 'accept-encoding': accept }, 'HEAD');
    assert.equal(head.body.length, 0);
    assert.equal(head.headers['content-length'], a.headers['content-length']);
    assert.equal(head.headers.etag, a.headers.etag);
  }
  assert.equal(tags.size, 3);
});

test('a repeat visit gets 304 for any form of the tag, with the cross-origin headers', async () => {
  const br = (await get('/engine/runtime.js', { 'accept-encoding': 'br' })).headers.etag!;
  const plain = (await get('/engine/runtime.js')).headers.etag!;
  for (const tag of [br, plain, `W/${br}`, `"other", ${plain}`, '*']) {
    const a = await get('/engine/runtime.js', { 'accept-encoding': 'br', 'if-none-match': tag });
    assert.equal(a.status, 304, tag);
    assert.equal(a.body.length, 0);
    assert.ok(a.headers.etag);
    assert.equal(a.headers['access-control-allow-origin'], '*');
    assert.equal(a.headers['cross-origin-resource-policy'], 'cross-origin');
    assert.equal(a.headers['cache-control'], 'no-cache');
    assert.equal(a.headers.vary, 'Accept-Encoding');
  }
  const stale = await get('/engine/runtime.js', { 'if-none-match': '"other"', 'if-modified-since': new Date(Date.now() + 60_000).toUTCString() });
  assert.equal(stale.status, 200);
});

test('a changed file has a new tag and new content, even at the same size', async () => {
  const file = path.join(tmp, 'engine', 'changing.js');
  const first = await get('/engine/changing.js', { 'accept-encoding': 'br' });
  await writeFile(file, text('afters'.slice(0, 6)));
  await utimes(file, new Date(), new Date(Date.now() + 5000));
  const second = await get('/engine/changing.js', { 'accept-encoding': 'br', 'if-none-match': first.headers.etag! });
  assert.equal(second.status, 200);
  assert.notEqual(second.headers.etag, first.headers.etag);
  assert.deepEqual(unpack(second), await readFile(file));
});

test('pictures and tiny files are sent as they are', async () => {
  const picture = await get('/engine/picture.png', { 'accept-encoding': 'br, gzip' });
  assert.equal(picture.headers['content-encoding'], undefined);
  assert.equal(picture.headers.vary, undefined);
  assert.deepEqual(picture.body, png);
  assert.equal((await get('/engine/picture.png', { 'if-none-match': picture.headers.etag! })).status, 304);
  const small = await get('/engine/small.js', { 'accept-encoding': 'br' });
  assert.equal(small.headers['content-encoding'], undefined);
  assert.equal(small.body.toString(), 'export const x = 1;');
});

test('a draft stays private after its owner fetched it; live code and the frame are compressed and never stored', async () => {
  const post = (p: string, token?: string, body: object = {}) => fetch(`http://127.0.0.1:${s.port}${p}`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: s.appOrigin, ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body),
  }).then((r) => r.json() as Promise<any>);
  const { token } = await post('/api/guest');
  const made = await post('/api/games', token, { template: 'blank' });
  assert.ok(made.id, JSON.stringify(made));
  const id: string = made.id;
  const { key: k } = await fetch(`http://127.0.0.1:${s.port}/api/games/${id}/key`, { headers: { authorization: `Bearer ${token}` } })
    .then((r) => r.json() as Promise<any>);
  assert.ok(k, 'the owner has a draft key');
  const draft = `/game/${id}/draft/game.js`;
  const owner = await get(`${draft}?k=${encodeURIComponent(k)}`, { 'accept-encoding': 'br' });
  assert.equal(owner.status, 200);
  assert.equal(owner.headers['content-encoding'], 'br');
  for (const p of [draft, `${draft}?k=wrong`]) {
    const stranger = await get(p, { 'accept-encoding': 'br', 'if-none-match': '*' });
    assert.equal(stranger.status, 404);
    assert.equal(stranger.body.toString(), 'Not found');
  }

  await post(`/api/games/${id}/publish`, token);
  const code = Buffer.from(await store.readCode(id, 'live'));
  for (const accept of ['br', 'gzip', 'identity']) {
    const live = await get(`/game/${id}/live/game.js`, { 'accept-encoding': accept });
    assert.equal(live.status, 200);
    assert.equal(live.headers['content-encoding'], accept === 'identity' ? undefined : accept);
    assert.equal(live.headers['cache-control'], 'no-store');
    assert.equal(live.headers.etag, undefined);
    assert.equal(Number(live.headers['content-length']), live.body.length);
    assert.deepEqual(unpack(live), code);
  }
  const frame = await get(`/frame?g=${id}&v=live`, { 'accept-encoding': 'br' });
  assert.equal(frame.headers['content-encoding'], 'br');
  assert.equal(frame.headers['cache-control'], 'no-store');
  assert.ok(frame.headers['content-security-policy']);
  assert.match(unpack(frame).toString(), new RegExp(`/game/${id}/live/game.js`));
});

test('ten requests at once compress once', async () => {
  const real = zip.run;
  let runs = 0;
  zip.run = (body, encoding) => { runs++; return real(body, encoding); };
  try {
    const all = await Promise.all(Array.from({ length: 10 }, () => get('/engine/crowd.js', { 'accept-encoding': 'br' })));
    assert.equal(runs, 1);
    for (const a of all) assert.deepEqual(a.body, all[0]!.body);
  } finally {
    zip.run = real;
  }
});

test('the memory limit drops the least recently used; failures and useless results are not sent', async () => {
  const cache = createSqueezer(3000);
  let loads = 0;
  const ask = (key: string) => cache.squeeze(key, 'gzip', () => { loads++; return Buffer.concat([randomBytes(800), Buffer.alloc(800)]); });
  await ask('a'); await ask('b'); await ask('a');
  assert.equal(loads, 2);
  await ask('c'); // no room for three: b was used longest ago
  await ask('a');
  assert.equal(loads, 3);
  await ask('b');
  assert.equal(loads, 4);
  assert.ok(cache.size <= 3000);
  assert.equal(await cache.squeeze('noise', 'br', () => randomBytes(4000)), null);
  const real = zip.run;
  zip.run = async () => { throw new Error('broken'); };
  try {
    assert.equal(await cache.squeeze('broken', 'br', () => Buffer.alloc(4000)), null);
  } finally {
    zip.run = real;
  }
  assert.ok(await cache.squeeze('broken', 'br', () => Buffer.alloc(4000)));
});

test('what is kept holds no more memory than its own bytes', async () => {
  const cache = createSqueezer();
  for (const encoding of ['br', 'gzip'] as const) {
    const kept = await cache.squeeze('one', encoding, () => Buffer.from(text('kept')));
    assert.equal(kept!.buffer.byteLength, kept!.length, encoding);
  }
});

test('how much smaller the engine is (printed, not asserted)', async () => {
  const dir = path.join(root, 'engine');
  let plain = 0, br = 0, gz = 0, files = 0;
  for (const name of await readdir(dir, { recursive: true })) {
    if (!/\.(m?js|css|json|svg|wasm|glb|html)$/.test(name)) continue;
    const body = await readFile(path.join(dir, name));
    const cache = createSqueezer();
    files++;
    plain += body.length;
    br += (await cache.squeeze(name, 'br', () => body))?.length ?? body.length;
    gz += (await cache.squeeze(name, 'gzip', () => body))?.length ?? body.length;
  }
  console.log(`engine: ${files} files, ${plain} bytes plain, ${br} br, ${gz} gzip`);
});
