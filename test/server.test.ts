import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { closeGameData } from '../server/game-data.ts';
import { request } from 'node:http';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import WebSocket from 'ws';
import { startServers } from '../server/app.ts';
import type { ServerOptions } from '../server/app.ts';
import { safeJoin } from '../server/static.ts';
import * as store from '../server/store.ts';
import type { GenieModule } from '../server/wish.ts';

const root = path.resolve(import.meta.dirname, '..');
let tmp: string;
let s: Awaited<ReturnType<typeof startServers>>;

const privyKeys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const nextKeys = generateKeyPairSync('ec', { namedCurve: 'P-256' }); // the one Privy changes over to
const pem = (k: typeof privyKeys) => k.publicKey.export({ type: 'spki', format: 'pem' }) as string;
const APP_ID = 'test-app';

// A stand-in genie. The wish text picks how it behaves.
let release: (() => void) | null = null;
const seen: { history: { wish: string; summary: string }[]; code: string; projectReferences?: import('../genie/types.ts').WishInput['projectReferences'] }[] = [];
const fakeGenie: GenieModule = {
  genieMode: () => 'api',
  async grantWish({ wish, researchWish, code, history, projectReferences, onEvent, signal }) {
    seen.push({ history, code, projectReferences });
    onEvent({ type: 'status', text: 'thinking' });
    onEvent({ type: 'done', summary: 'forged by the genie module' });
    if (researchWish === 'Search the web for: test research') {
      onEvent({ type:'say',text:'Source: https://example.org — fixture only' });
      return { code, summary:'Research complete. No game changes.',researchOnly:true };
    }
    if (wish.startsWith('fail')) throw new Error('could not make it work');
    if (wish.startsWith('slow')) {
      await new Promise<void>((resolve, reject) => {
        release = resolve;
        signal?.addEventListener('abort', () => reject(signal.reason));
      });
    }
    return { code: `${code}\n// ${wish}`, summary: `did ${wish}` };
  },
};

async function options(extra: ServerOptions = {}): Promise<ServerOptions> {
  return {
    port: 0, gamePort: 0, host: '127.0.0.1',
    engineDir: path.join(tmp, 'engine'), webDir: path.join(tmp, 'web'),
    privyAppId: APP_ID, privyKey: pem(privyKeys).replace(/\n/g, '\\n') + pem(nextKeys).replace(/\n/g, ''),
    loadGenie: async () => fakeGenie,
    writesPerMinute: 10_000, guestsPerMinute: 10_000,
    // Every test client is 127.0.0.1; the per-address caps have tests of their own.
    socketsPerIp: 1000, socketsPerIpPerRoom: 1000,
    ...extra,
  };
}

before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'server-test-'));
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.TEMPLATES_DIR = path.join(tmp, 'templates');
  const files: Record<string, string> = {
    'templates/blank/game.js': "export default { title: 'blank', setup() {}, update() {} };",
    'templates/blank/meta.json': JSON.stringify({ title: 'Blank arena', blurb: 'Flat' }),
    'engine/frame.html': '<script type="importmap">{}</script><body data-app-origin="__APP_ORIGIN__" data-game-url="__GAME_URL__">',
    'engine/runtime.js': 'export const x = 1;',
    'engine/API.md': 'docs',
    'web/index.html': '<!doctype html>app',
    'web/assets/a.js': 'asset',
    'secret.js': 'outside',
  };
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(tmp, name)), { recursive: true });
    await writeFile(path.join(tmp, name), body);
  }
  s = await startServers(await options());
});

after(async () => {
  await s?.close();
  await rm(tmp, { recursive: true, force: true });
});

const appUrl = () => `http://127.0.0.1:${s.port}`;
const gameUrl = () => `http://127.0.0.1:${s.gamePort}`;

type Opts = { method?: string; token?: string; body?: unknown; origin?: string; base?: string };
async function api(p: string, o: Opts = {}) {
  const res = await fetch((o.base ?? appUrl()) + p, {
    method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}),
      ...(o.origin ? { Origin: o.origin } : {}),
    },
    body: o.body === undefined ? undefined : typeof o.body === 'string' ? o.body : JSON.stringify(o.body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, text, json };
}
const guest = async (name: string) => (await api('/api/guest', { body: { name } })).json as { token: string; user: { id: string; name: string } };
const newGame = async (token: string, title = 'Mine') => (await api('/api/games', { token, body: { title, template: 'blank' } })).json;
const keyFor = async (id: string, token: string) => (await api(`/api/games/${id}/key`, { token })).json.key as string;
const events = (text: string) => text.split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
const until = async (cond: () => unknown) => {
  for (let i = 0; i < 300 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(cond(), 'timed out');
};

/** fetch() normalises "..", so send the path as written. */
function raw(port: number, p: string): Promise<number> {
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: p }, (res) => { res.resume(); resolve(res.statusCode!); }).on('error', reject).end();
  });
}

function privyToken(claims: object, key = privyKeys.privateKey): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const data = `${part({ alg: 'ES256', typ: 'JWT' })}.${part({ iss: 'privy.io', aud: APP_ID, sub: 'did:privy:abc', exp: Date.now() / 1000 + 60, ...claims })}`;
  return `${data}.${sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

describe('auth', () => {
  test('config and guest tokens', async () => {
    const config = (await api('/api/config')).json;
    const { networks, ...rest } = config;
    assert.deepEqual(rest, { appOrigin: s.appOrigin, oldOrigins: [], gameOrigin: s.gameOrigin, privyAppId: APP_ID, genie: 'api' });
    assert.deepEqual(networks.map((n: { id: string; sends: boolean }) => [n.id, n.sends]), [['devnet', true], ['mainnet', false]]);
    const g = await guest('  Ali\u0000ce \u202e ' + 'x'.repeat(50));
    assert.match(g.user.id, /^g_[a-z0-9]{10}$/);
    assert.ok(g.user.name.length <= 24 && !/[\u0000\u202e]/.test(g.user.name));
    assert.equal((await api('/api/games?mine=1', { token: g.token })).status, 200);
  });

  test('missing, forged and tampered tokens are refused', async () => {
    const g = await guest('a');
    const [body, mac] = g.token.split('.') as [string, string];
    const other = Buffer.from(JSON.stringify({ id: 'g_aaaaaaaaaa', name: 'x', exp: 4e9 })).toString('base64url');
    assert.equal((await api('/api/games?mine=1')).status, 401);
    for (const token of ['junk', `${other}.${mac}`, `${body}.AAAA`, `${g.token}.x`]) {
      assert.equal((await api('/api/games?mine=1', { token })).status, 401, token);
    }
  });

  test('Privy access tokens', async () => {
    const make = privyToken;
    const ok = await api('/api/games', { token: make({}), body: { title: 'p', template: 'blank' } });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.ownerId, 'did:privy:abc');
    assert.equal((await api('/api/games?mine=1', { token: make({}, nextKeys.privateKey) })).status, 200);
    const wrongKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    const bad = [make({ exp: 1 }), make({ aud: 'other' }), make({ iss: 'evil' }), make({}, wrongKey), make({ sub: 'g_aaaaaaaaaa' })];
    for (const token of bad) assert.equal((await api('/api/games?mine=1', { token })).status, 401);

    // a guest adds an email and keeps the account, with everything on it
    const g = await guest('Ann');
    const mine = (await api('/api/games', { token: g.token, body: { title: 'kept', template: 'blank' } })).json;
    const ann = make({ sub: 'did:privy:ann' });
    assert.deepEqual((await api('/api/email', { token: g.token })).json, { linked: false });
    for (const token of [...bad, 'junk', 7, undefined]) assert.equal((await api('/api/email', { token: g.token, body: { token } })).status, 401);
    assert.deepEqual((await api('/api/email', { token: g.token, body: { token: ann } })).json.user, g.user);
    assert.deepEqual((await api('/api/email', { token: g.token })).json, { linked: true });
    assert.equal((await api(`/api/games/${mine.id}`, { token: ann })).status, 200, 'an unpublished game only its owner sees');
    assert.deepEqual((await api('/api/email', { body: { token: ann } })).json.user, g.user, 'and signs in to it');
    // nobody else can take that email, and an account has one
    const h = await guest('Bob');
    assert.equal((await api('/api/email', { token: h.token, body: { token: ann } })).status, 409);
    assert.equal((await api('/api/email', { token: g.token, body: { token: make({ sub: 'did:privy:two' }) } })).status, 409);
    // an email used on its own has an account of its own, which a guest cannot swallow
    const own = make({ sub: 'did:privy:own' });
    assert.equal((await api('/api/email', { body: { token: own } })).json.user.id, 'did:privy:own');
    assert.equal((await api('/api/email', { token: h.token, body: { token: own } })).status, 409);
    // it is still there after a restart
    const again = await startServers(await options());
    try {
      assert.deepEqual((await api('/api/email', { base: `http://127.0.0.1:${again.port}`, body: { token: ann } })).json.user, g.user);
    } finally { await again.close(); }
  });
});

describe('requests', () => {
  test('cross-origin writes are refused', async () => {
    for (const origin of ['http://evil.example', 'null', s.gameOrigin]) {
      assert.equal((await api('/api/guest', { body: {}, origin })).status, 403, origin);
    }
    assert.equal((await api('/api/guest', { body: {}, origin: s.appOrigin })).status, 200);
  });

  test('a local dev APP_ORIGIN still accepts the proxied origin; a public one does not', async () => {
    for (const [appOrigin, proxied] of [['http://localhost:5173', 200], ['https://genie.example', 403]] as const) {
      const srv = await startServers(await options({ appOrigin }));
      try {
        const base = `http://127.0.0.1:${srv.port}`;
        assert.equal((await api('/api/guest', { base, body: {}, origin: appOrigin })).status, 200);
        assert.equal((await api('/api/guest', { base, body: {}, origin: `http://localhost:${srv.port}` })).status, proxied);
      } finally {
        await srv.close();
      }
    }
  });

  test('bodies are capped and must be JSON objects', async () => {
    assert.equal((await api('/api/guest', { body: { name: 'x'.repeat(70_000) } })).status, 413);
    assert.equal((await api('/api/guest', { body: '{nope' })).status, 400);
    assert.equal((await api('/api/guest', { body: '[1]' })).status, 400);
  });

  test('rate limits for guests', async () => {
    const limited = await startServers(await options({ guestsPerMinute: 2 }));
    try {
      const base = `http://127.0.0.1:${limited.port}`;
      const codes = [];
      for (let i = 0; i < 3; i++) codes.push((await api('/api/guest', { base, body: {} })).status);
      assert.deepEqual(codes, [200, 200, 429]);
    } finally {
      await limited.close();
    }
  });

  test('web app with SPA fallback, without escaping the folder', async () => {
    assert.match((await api('/g/abcdefghij')).text, /app/);
    assert.equal((await api('/assets/a.js')).text, 'asset');
    assert.equal((await api('/assets/missing.js')).status, 404);
    assert.equal((await api('/api/nothing')).status, 404);
    assert.equal((await api('/')).headers.get('x-frame-options'), 'DENY');
    for (const p of ['/..%2fsecret.js', '/%2e%2e%2fsecret.js', '/..%5csecret.js']) {
      assert.doesNotMatch((await api(p)).text, /outside/);
    }
  });
});

describe('games and ownership', () => {
  test('templates, create, list', async () => {
    assert.deepEqual((await api('/api/templates')).json, [{ name: 'blank', title: 'Blank arena', blurb: 'Flat' }]);
    const g = await guest('owner');
    const game = await newGame(g.token, 'My <b>game</b>');
    assert.match(game.id, /^[a-z0-9]{10}$/);
    assert.deepEqual([game.draft, game.live, game.ownerId], [1, null, g.user.id]);
    assert.deepEqual((await api('/api/games?mine=1', { token: g.token })).json.map((x: any) => x.id), [game.id]);
    assert.ok(!(await api('/api/games')).json.some((x: any) => x.id === game.id));
    for (const template of ['../blank', 'nope', 5]) {
      assert.equal((await api('/api/games', { token: g.token, body: { title: 't', template } })).status, 400);
    }
    assert.equal((await api('/api/games', { body: { title: 't' } })).status, 401);
  });

  test('a stranger cannot see an unpublished game or change a published one', async () => {
    const owner = await guest('o');
    const other = await guest('x');
    const { id } = await newGame(owner.token);
    const token = other.token;
    assert.equal((await api(`/api/games/${id}`, { token })).status, 404);
    assert.equal((await api(`/api/games/${id}`)).status, 404);
    assert.equal((await api(`/api/games/${id}/remix`, { token, body: {} })).status, 404);
    assert.equal((await api(`/api/games/${id}/publish`, { token, body: {} })).status, 404);

    assert.equal((await api(`/api/games/${id}/publish`, { token: owner.token, body: {} })).json.live, 1);
    assert.equal((await api(`/api/games/${id}`)).status, 200);
    assert.equal((await api(`/api/games/${id}/versions`, { token })).status, 403);
    assert.equal((await api(`/api/games/${id}/publish`, { token, body: {} })).status, 403);
    assert.equal((await api(`/api/games/${id}/undo`, { token, body: { version: 1 } })).status, 403);
    assert.equal((await api(`/api/games/${id}/wish`, { token, body: { text: 'hi' } })).status, 403);
    assert.equal((await api(`/api/games/${id}/versions`)).status, 401);
  });

  test('remix copies the live code for strangers and the draft for the owner', async () => {
    const owner = await guest('o');
    const other = await guest('x');
    const { id } = await newGame(owner.token);
    await api(`/api/games/${id}/publish`, { token: owner.token, body: {} });
    await store.saveVersion(id, 'export default {}; // unpublished draft', 'edit');
    assert.equal((await api(`/api/games/${id}/remix`, { token: other.token, body: {} })).status, 403);
    assert.equal((await api(`/api/social/creator/${id}/remix`, { token: other.token, method: 'PUT', body: { allowed: true } })).status, 404);
    assert.equal((await api(`/api/social/creator/${id}/remix`, { token: owner.token, method: 'PUT', body: { allowed: true } })).status, 200);
    const theirs = (await api(`/api/games/${id}/remix`, { token: other.token, body: {} })).json;
    assert.deepEqual([theirs.ownerId, theirs.remixOf, theirs.live], [other.user.id, id, null]);
    assert.doesNotMatch(await store.readCode(theirs.id, 'draft'), /unpublished/);
    assert.equal((await api(`/api/social/creator/${id}/remix`, { token: owner.token, method: 'PUT', body: { allowed: false } })).status, 200);
    assert.equal((await api(`/api/games/${id}/remix`, { token: other.token, body: {} })).status, 403);
    const mine = (await api(`/api/games/${id}/remix`, { token: owner.token, body: {} })).json;
    assert.equal(await store.readCode(mine.id, 'draft'), 'export default {}; // unpublished draft');
  });

  test('versions, undo and publish', async () => {
    const owner = await guest('o');
    const { id } = await newGame(owner.token);
    const token = owner.token;
    const n = await Promise.all([1, 2, 3].map((i) => store.saveVersion(id, `export default {v:${i}}`, `note ${i}`)));
    assert.deepEqual(n.sort(), [2, 3, 4]);
    assert.equal((await api(`/api/games/${id}/versions`, { token })).json.length, 4);
    assert.equal((await api(`/api/games/${id}/undo`, { token, body: { version: 2 } })).json.draft, 2);
    assert.equal((await api(`/api/games/${id}/publish`, { token, body: {} })).json.live, 2);
    for (const version of [0, 99, -1, '2', 1.5, null]) {
      assert.ok([400, 404].includes((await api(`/api/games/${id}/undo`, { token, body: { version } })).status), String(version));
    }
  });

  test('ids and versions are validated before touching files', async () => {
    for (const id of ['..', '../../secret', 'ABCDEFGHIJ', 'abc', 'abcdefghij']) {
      assert.equal(await store.getGame(id), null);
      await assert.rejects(store.readCode(id, 'draft'), /No such game/);
      await assert.rejects(store.saveVersion(id, 'x', 'n'), /No such game/);
    }
    assert.equal((await api('/api/games/%2e%2e%2fsecret')).status, 404);
    const root = path.join(tmp, 'web');
    for (const p of ['../x', '%2e%2e/x', 'a/../../x', 'a\\..\\x', 'C:/x', 'a//b', '.env', 'a./b', '%00', '%zz']) {
      assert.equal(safeJoin(root, p), null, p);
    }
    assert.equal(safeJoin(root, 'assets/a.js'), path.join(root, 'assets', 'a.js'));
  });
});

describe('game origin', () => {
  test('frame with a nonce-free CSP, game code, engine and three', async () => {
    const owner = await guest('o');
    const { id } = await newGame(owner.token);
    const k = await keyFor(id, owner.token);
    const base = gameUrl();
    const frame = await api(`/frame?g=${id}&v=draft&k=${k}`, { base });
    assert.equal(frame.status, 200);
    const csp = frame.headers.get('content-security-policy')!;
    assert.doesNotMatch(csp, /nonce|'unsafe-eval'|script-src[^;]*'unsafe-inline'|strict-dynamic/);
    assert.match(csp, new RegExp(`script-src ${s.gameOrigin} 'wasm-unsafe-eval' 'sha256-[A-Za-z0-9+/]+=*';`));
    assert.ok(frame.text.includes(`data-app-origin="${s.appOrigin}"`));
    assert.ok(frame.text.includes(`data-game-url="${s.gameOrigin}/game/${id}/draft/game.js?k=${k}"`));
    for (const d of ["default-src 'none'", `connect-src ${s.gameOrigin}/assets/ blob:;`, `frame-ancestors ${s.appOrigin}`]) assert.ok(csp.includes(d), d);
    for (const p of [`/game/${id}/draft/game.js?k=${k}`, `/game/${id}/1/game.js?k=${k}`, '/engine/runtime.js', '/vendor/three/build/three.module.js']) {
      const res = await api(p, { base });
      assert.equal(res.status, 200, p);
      assert.equal(res.headers.get('access-control-allow-origin'), '*', p);
    }
    assert.equal((await api(`/game/${id}/live/game.js`, { base })).status, 404);
  });

  test('unpublished code needs the owner key; the published version does not', async () => {
    const owner = await guest('o');
    const stranger = await guest('s');
    const { id } = await newGame(owner.token);
    const other = await newGame(owner.token);
    const base = gameUrl();
    assert.equal((await api(`/api/games/${id}/key`, { token: stranger.token })).status, 404);
    const foreign = await keyFor(other.id, owner.token);
    const good = await keyFor(id, owner.token);
    for (const k of ['', 'x', foreign, `9999999999.${good.split('.')[1]}`]) {
      for (const p of [`/frame?g=${id}&v=draft`, `/game/${id}/draft/game.js?`, `/game/${id}/1/game.js?`]) {
        assert.equal((await api(`${p}&k=${k}`.replace('?&', '?'), { base })).status, 404, `${p} ${k}`);
      }
    }
    await api(`/api/games/${id}/publish`, { token: owner.token, body: {} });
    await store.saveVersion(id, 'export default {}; // secret next version', 'edit');
    assert.equal((await api(`/api/games/${id}/key`, { token: stranger.token })).status, 403);
    assert.equal((await api(`/game/${id}/live/game.js`, { base })).status, 200);
    assert.equal((await api(`/game/${id}/1/game.js`, { base })).status, 200);
    for (const v of ['draft', '2']) assert.equal((await api(`/game/${id}/${v}/game.js`, { base })).status, 404);
    await assert.rejects(connect(`g=${id}&v=draft`), /403/);
    await assert.rejects(connect(`g=${id}&v=2`), /403/);
  });

  test('bad ids, versions and paths are 404', async () => {
    const owner = await guest('o');
    const { id } = await newGame(owner.token);
    for (const p of [
      '/frame', `/frame?g=${id}&v=live`, `/frame?g=${id}&v=9`, `/frame?g=${id}&v=01`, `/frame?g=../x&v=draft`,
      `/game/${id}/9/game.js`, `/game/${id}/x/game.js`, '/game/abcdefghij/draft/game.js',
      '/engine/API.md', '/engine/..%2fsecret.js', '/engine/..%5csecret.js', '/engine/../secret.js',
      '/vendor/three/package.json', '/vendor/three/src/Three.js', '/vendor/three/build/..%2fpackage.json',
      '/vendor/three/build/../package.json', '/api/config', '/', '/index.html',
    ]) assert.equal(await raw(s.gamePort, p), 404, p);
    assert.equal((await api('/api/guest', { base: gameUrl(), body: {} })).status, 405);
  });
});

describe('wishes', () => {
  test('a granted wish streams events, saves a version and keeps history', async () => {
    const owner = await guest('o');
    const { id } = await newGame(owner.token);
    const token = owner.token;
    const res = await api(`/api/games/${id}/wish`, { token, body: { text: 'add a dragon' } });
    assert.match(res.headers.get('content-type')!, /text\/event-stream/);
    // The module's own 'done' is not passed through.
    assert.deepEqual(events(res.text), [{ type: 'status', text: 'thinking' }, { type: 'done', version: 2, summary: 'did add a dragon' }]);
    assert.match(await store.readCode(id, 'draft'), /add a dragon/);

    await api(`/api/games/${id}/wish`, { token, body: { text: 'add rain' } });
    await api(`/api/games/${id}/undo`, { token, body: { version: 2 } });
    await api(`/api/games/${id}/wish`, { token, body: { text: 'add snow' } });
    assert.deepEqual(seen.at(-1)!.history, [{ wish: 'add a dragon', summary: 'did add a dragon' }]);

    const failed = await api(`/api/games/${id}/wish`, { token, body: { text: 'fail please' } });
    assert.deepEqual(events(failed.text).at(-1), { type: 'error', message: 'could not make it work' });
    assert.equal((await store.getGame(id))!.draft, 4);
    for (const text of ['', '   ', 'x'.repeat(2001), 5]) {
      assert.equal((await api(`/api/games/${id}/wish`, { token, body: { text } })).status, 400);
    }
  });

  test('one run per game; a dropped connection aborts and unlocks', async () => {
    const owner = await guest('o');
    const { id } = await newGame(owner.token);
    const token = owner.token;
    release = null;
    const first = api(`/api/games/${id}/wish`, { token, body: { text: 'slow one' } });
    await until(() => release);
    assert.equal((await api(`/api/games/${id}/wish`, { token, body: { text: 'another' } })).status, 409);
    assert.equal((await api(`/api/games/${id}/undo`, { token, body: { version: 1 } })).status, 409);
    release!();
    assert.equal(events((await first).text).at(-1).type, 'done');

    release = null;
    const controller = new AbortController();
    const dropped = await fetch(`${appUrl()}/api/games/${id}/wish`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: 'slow two' }), signal: controller.signal,
    });
    assert.equal(dropped.status, 200);
    await until(() => release);
    controller.abort();
    await new Promise((r) => setTimeout(r, 100));
    const next = await api(`/api/games/${id}/wish`, { token, body: { text: 'after' } });
    assert.equal(events(next.text).at(-1).type, 'done');
    assert.equal((await store.getGame(id))!.draft, 3, 'the dropped wish saved nothing');
  });

  test('daily limits, per user and overall, survive a restart', async () => {
    const day = async (extra: ServerOptions) => {
      await rm(path.join(tmp, 'data', 'usage.json'), { force: true });
      return startServers(await options(extra));
    };
    const a = await guest('a');
    const b = await guest('b');
    const ga = await newGame(a.token);
    const gb = await newGame(b.token);
    const wishOn = async (srv: typeof s, who: typeof a, game: any) =>
      (await api(`/api/games/${game.id}/wish`, { base: `http://127.0.0.1:${srv.port}`, token: who.token, body: { text: 'w' } })).status;

    let srv = await day({ dailyLimit: 1 });
    assert.deepEqual([await wishOn(srv, a, ga), await wishOn(srv, a, ga), await wishOn(srv, b, gb)], [200, 429, 200]);
    await srv.close();
    srv = await startServers(await options({ dailyLimit: 1 }));
    assert.equal(await wishOn(srv, a, ga), 429);
    await srv.close();

    srv = await day({ dailyLimit: 1, ipDailyLimit: 1, globalDailyLimit: 1, unlimited: [a.user.id] });
    assert.deepEqual([await wishOn(srv, a, ga), await wishOn(srv, a, ga), await wishOn(srv, b, gb), await wishOn(srv, b, gb), await wishOn(srv, a, ga)],
      [200, 200, 200, 429, 200], 'no limit for the named account, and it uses up nobody else\'s');
    await srv.close();

    srv = await day({ globalDailyLimit: 1 });
    assert.deepEqual([await wishOn(srv, a, ga), await wishOn(srv, b, gb)], [200, 429]);
    await srv.close();
    await rm(path.join(tmp, 'data', 'usage.json'), { force: true });
  });

  test('without a genie module the server still runs', async () => {
    const off = await startServers(await options({ loadGenie: async () => null }));
    try {
      const base = `http://127.0.0.1:${off.port}`;
      const owner = await guest('o');
      const { id } = await newGame(owner.token);
      assert.equal((await api('/api/config', { base })).json.genie, 'off');
      assert.equal((await api(`/api/games/${id}/wish`, { base, token: owner.token, body: { text: 'hi' } })).status, 503);
    } finally {
      await off.close();
    }
  });

  test('research-only wishes journal sources and finish without a version or changed game', async () => {
    const owner=await guest('researcher'), game=await newGame(owner.token);
    const before=await store.readCode(game.id,'draft');
    const runId=crypto.randomUUID();
    const r=await api('/api/games/'+game.id+'/wish',{token:owner.token,body:{text:'Search the web for: test research',runId,base:1,review:true,context:[],constraints:''}});
    assert.equal(r.status,200,r.text);
    const stream=events(r.text);
    assert.ok(stream.some(e=>e.type==='say'&&e.text.includes('https://example.org')));
    const done=stream.find(e=>e.type==='done');
    assert.ok(done&&!done.version);
    assert.equal((await store.getGame(game.id))!.draft,1);
    assert.equal(await store.readCode(game.id,'draft'),before);
  });

  test('wish board: pitch, one vote each, owner grants', async () => {
    const owner = await guest('o');
    const fan = await guest('f');
    const { id } = await newGame(owner.token);
    assert.equal((await api(`/api/games/${id}/wishes`, { token: fan.token, body: { text: 'x' } })).status, 404);
    await api(`/api/games/${id}/publish`, { token: owner.token, body: {} });
    assert.equal((await api(`/api/games/${id}/wishes`, { body: { text: 'x' } })).status, 401);
    const wish = (await api(`/api/games/${id}/wishes`, { token: fan.token, body: { text: 'lava floor' } })).json;
    assert.deepEqual([wish.votes, wish.name, wish.voters], [0, 'f', undefined]);
    const vote = () => api(`/api/wishes/${wish.id}/vote`, { token: fan.token, body: {} });
    assert.equal((await vote()).json.votes, 1);
    assert.equal((await vote()).json.votes, 1);
    assert.equal((await api(`/api/wishes/${wish.id}/vote`, { token: owner.token, body: {} })).json.votes, 2);
    assert.equal((await api(`/api/wishes/${wish.id}/grant`, { token: fan.token, body: {} })).status, 403);
    for (const bad of ['abcdefghij', '..%2fx', 'x']) {
      assert.equal((await api(`/api/wishes/${bad}/vote`, { token: fan.token, body: {} })).status, 404);
    }
    const granted = await api(`/api/wishes/${wish.id}/grant`, { token: owner.token, body: {} });
    assert.equal(events(granted.text).at(-1).version, 2);
    const list = (await api(`/api/games/${id}/wishes`, { token: fan.token })).json;
    assert.deepEqual([list[0].grantedVersion, list[0].voted], [2, true]);
    closeGameData();
    assert.deepEqual((await api(`/api/games/${id}/wishes`, { token: fan.token })).json, list, 'votes and grant survive reopening');
  });
});

type Client = { ws: WebSocket; inbox: any[]; closed: Promise<number>; send(m: unknown): void; next(t: string): Promise<any> };
async function connect(query: string, headers: Record<string, string> = {}): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?${query}`, { headers });
  const inbox: any[] = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d.toString())));
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  return {
    ws, inbox, closed,
    send: (m) => ws.send(JSON.stringify(m)),
    async next(t) {
      await until(() => inbox.some((m) => m.t === t));
      return inbox.splice(inbox.findIndex((m) => m.t === t), 1)[0];
    },
  };
}
async function hello(query: string, name: string) {
  const c = await connect(query);
  c.send({ t: 'hello', name });
  return Object.assign(c, { welcome: await c.next('welcome') });
}

describe('rooms', () => {
  let id: string;
  let token: string;
  let k: string;
  before(async () => {
    token = (await guest('o')).token;
    id = (await newGame(token)).id;
    k = await keyFor(id, token);
  });

  test('upgrades are validated', async () => {
    for (const q of ['g=abcdefghij&v=draft', 'g=../x&v=draft', `g=${id}&v=live`, `g=${id}&v=7`, `g=${id}`]) {
      await assert.rejects(connect(q), /Unexpected server response: (400|404)/, q);
    }
    for (const Origin of ['http://evil.example', 'null', s.gameOrigin]) {
      await assert.rejects(connect(`g=${id}&v=draft&k=${k}`, { Origin }), /403/);
    }
    (await connect(`g=${id}&v=draft&k=${k}`, { Origin: s.appOrigin })).ws.close();
  });

  test('join, state, events, host-only shared and host migration', async () => {
    const q = `g=${id}&v=draft&k=${k}`;
    const a = await hello(q, 'a');
    assert.equal(a.welcome.hostId, a.welcome.id);
    const b = await hello(q, 'b');
    assert.deepEqual([b.welcome.hostId, b.welcome.players.map((p: any) => p.name)], [a.welcome.id, ['a']]);
    assert.equal((await a.next('join')).player.id, b.welcome.id);
    const c = await hello(q, 'c');

    b.send({ t: 'state', s: { x: 1 } });
    assert.deepEqual(await a.next('state'), { t: 'state', id: b.welcome.id, s: { x: 1 } });

    b.send({ t: 'shared', s: { hp: 0 } }); // not the host: dropped
    b.send({ t: 'event', name: 'ping', data: 1 });
    await c.next('event');
    assert.ok(!c.inbox.some((m) => m.t === 'shared'));
    a.send({ t: 'shared', s: { hp: 50 } });
    assert.deepEqual((await c.next('shared')).s, { hp: 50 });

    await a.next('event');
    c.send({ t: 'event', name: 'dm', data: 'hi', to: a.welcome.id, from: 'forged' });
    assert.equal((await a.next('event')).from, c.welcome.id);
    b.inbox.length = 0;

    const late = await hello(q, 'd');
    assert.deepEqual(late.welcome.shared, { hp: 50 });
    assert.ok(!b.inbox.some((m) => m.name === 'dm'));

    a.ws.close();
    assert.equal((await b.next('leave')).id, a.welcome.id);
    assert.equal((await b.next('host')).hostId, b.welcome.id);
    for (const x of [b, c, late]) x.ws.close();
  });

  test('versions get separate rooms; live and its number share one', async () => {
    await api(`/api/games/${id}/publish`, { token, body: {} });
    const d = await hello(`g=${id}&v=draft&k=${k}`, 'd');
    const live = await hello(`g=${id}&v=live`, 'l');
    const one = await hello(`g=${id}&v=1`, 'n');
    assert.equal(live.welcome.players.length, 0);
    assert.equal(one.welcome.hostId, live.welcome.id);
    for (const c of [d, live, one]) c.ws.close();
  });

  test('messages before hello and junk are ignored', async () => {
    const q = `g=${id}&v=draft&k=${k}`;
    const a = await hello(q, 'a');
    const b = await connect(q);
    b.send({ t: 'event', name: 'early' });
    b.ws.send('not json');
    b.ws.send(Buffer.from([1, 2, 3]));
    b.send(null);
    b.send({ t: 'hello', name: 'b' });
    await b.next('welcome');
    await a.next('join');
    assert.deepEqual(a.inbox.filter((m) => m.t === 'event'), []);
    a.ws.close();
    b.ws.close();
  });

  test('size cap, rate limit and room cap', async () => {
    const q = `g=${id}&v=draft&k=${k}`;
    const a = await hello(q, 'a');
    const b = await hello(q, 'b');
    a.send({ t: 'event', name: 'big', data: 'x'.repeat(9000) });
    assert.equal(await a.closed, 1009);
    await b.next('host');

    const c = await hello(q, 'c');
    for (let i = 0; i < 100; i++) c.send({ t: 'event', name: 'n', data: i });
    await new Promise((r) => setTimeout(r, 200));
    const got = b.inbox.filter((m) => m.t === 'event').length;
    assert.ok(got >= 35 && got <= 55, `relayed ${got}`);

    const rest = [];
    for (let i = 0; i < 22; i++) rest.push(await hello(q, `p${i}`)); // b + c + 22 = 24
    const extra = await connect(q);
    assert.equal(await extra.closed, 4000);
    for (const x of [b, c, ...rest]) x.ws.close();
  });

  test('private rooms are separate, watchers only listen, a dropped player keeps their id', async () => {
    const q = `g=${id}&v=draft&k=${k}&room=abcd12`;
    const a = await hello(q, 'a');
    assert.deepEqual(a.welcome.players, []);
    const w = await hello(`${q}&watch=1`, 'w');
    assert.equal(w.welcome.watching, true);
    assert.equal(w.welcome.hostId, a.welcome.id);
    w.send({ t: 'event', name: 'x' });
    w.send({ t: 'shared', s: { hacked: 1 } });
    w.send({ t: 'ping', c: 5 });
    assert.equal((await w.next('pong')).c, 5);
    a.send({ t: 'shared', s: { ok: 1 } });
    assert.deepEqual((await w.next('shared')).s, { ok: 1 });
    assert.ok(!a.inbox.some((m) => m.t === 'join' || m.t === 'event' || m.t === 'shared'));
    a.ws.close();
    await a.closed;
    const again = await hello(`${q}&r=${a.welcome.resume}`, 'a');
    assert.equal(again.welcome.id, a.welcome.id);
    const thief = await hello(`${q}&r=not-a-token`, 't');
    assert.notEqual(thief.welcome.id, a.welcome.id);
    for (const c of [w, again, thief]) c.ws.close();
    await assert.rejects(connect(`g=${id}&v=draft&k=${k}&room=NO!`), /400/);
  });

  test('a full public room spills into a second one, and the busiest with space fills first', async () => {
    const big = await startServers(await options({ socketsPerIp: 100, socketsPerIpPerRoom: 100 }));
    const open: WebSocket[] = [];
    try {
      const published = await api(`/api/games/${id}/publish`, { base: `http://127.0.0.1:${big.port}`, token, body: {} });
      assert.ok(published.status < 300, JSON.stringify(published.json));
      const join = async () => {
        const ws = new WebSocket(`ws://127.0.0.1:${big.port}/ws?g=${id}&v=live`);
        open.push(ws);
        await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
        const welcome = new Promise<any>((r) => ws.once('message', (d) => r(JSON.parse(d.toString()))));
        ws.send(JSON.stringify({ t: 'hello', name: 'p' }));
        return welcome;
      };
      for (let i = 0; i < 24; i++) await join();
      const overflow = await join();
      assert.deepEqual(overflow.players, [], 'the 25th starts a new room');
      assert.equal((await join()).players.length, 1, 'the 26th joins them');
    } finally {
      for (const ws of open) ws.terminate();
      await big.close();
    }
  });

  test('avatars travel with players, and only the host can keep a world past an empty room', async () => {
    const q = `g=${id}&v=draft&k=${k}&room=keep0001`;
    const a = await hello(q, 'a');
    assert.equal(a.welcome.kept, null);
    const b = await connect(q);
    b.send({ t: 'hello', name: 'b', avatar: { color: 255, hat: 'crown', skin: -1 } });
    await b.next('welcome');
    assert.deepEqual((await a.next('join')).player.avatar, { color: 255 });
    b.send({ t: 'keep', s: { stolen: true } });
    a.send({ t: 'keep', s: { towers: 2 } });
    assert.deepEqual((await b.next('kept')).s, { towers: 2 });
    a.ws.close();
    b.ws.close();
    await Promise.all([a.closed, b.closed]);
    await new Promise((r) => setTimeout(r, 100));
    const c = await hello(q, 'c');
    assert.deepEqual(c.welcome.kept, { towers: 2 });
    c.ws.close();
  });

  test('a socket that never says hello is closed', async () => {
    const quick = await startServers(await options({ helloTimeoutMs: 50 }));
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${quick.port}/ws?g=${id}&v=draft&k=${k}`);
      assert.equal(await new Promise((r) => ws.on('close', (code) => r(code))), 4001);
    } finally {
      await quick.close();
    }
  });
});

describe('abuse limits', () => {
  const on = (srv: typeof s) => `http://127.0.0.1:${srv.port}`;

  test('the game quota holds against parallel creates and remixes', async () => {
    const srv = await startServers(await options({ maxGamesPerUser: 3 }));
    try {
      const { token, user } = await guest('greedy');
      const codes = await Promise.all(Array.from({ length: 20 }, () =>
        api('/api/games', { base: on(srv), token, body: { title: 't', template: 'blank' } }).then((r) => r.status)));
      assert.equal(codes.filter((c) => c === 201).length, 3);
      assert.equal((await store.listGames({ ownerId: user.id })).length, 3);
    } finally {
      await srv.close();
    }
  });

  test('wishes are limited per address, whoever signs them', async () => {
    await rm(path.join(tmp, 'data', 'usage.json'), { force: true });
    const srv = await startServers(await options({ ipDailyLimit: 2 }));
    try {
      const codes = [];
      for (let i = 0; i < 3; i++) {
        const { token } = await guest(`g${i}`);
        const { id } = await newGame(token);
        codes.push((await api(`/api/games/${id}/wish`, { base: on(srv), token, body: { text: 'w' } })).status);
      }
      assert.deepEqual(codes, [200, 200, 429]);
    } finally {
      await srv.close();
      await rm(path.join(tmp, 'data', 'usage.json'), { force: true });
    }
  });

  test('one wish at a time per address; a trusted proxy tells addresses apart', async () => {
    for (const trustProxy of [false, true]) {
      // This fixture isolates address/concurrency limits with a mocked provider.
      const srv = await startServers(await options({ trustProxy, requireLoginToWish:false }));
      try {
        const wish = async (who: string, text: string) => {
          const { token } = await guest(who);
          const { id } = await newGame(token);
          return fetch(`${on(srv)}/api/games/${id}/wish`, {
            method: 'POST', body: JSON.stringify({ text }),
            headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-For': `6.6.6.6, ${who === 'a' ? '10.0.0.1' : '10.0.0.2'}` },
          });
        };
        release = null;
        const first = await wish('a', 'slow');
        await until(() => release);
        const second = await wish('b', 'quick');
        assert.equal(second.status, trustProxy ? 200 : 429);
        await second.text();
        release!();
        await first.text();
        assert.equal((await wish('b', 'after')).status, 200);
      } finally {
        await srv.close();
      }
    }
  });

  test('guests can be refused wishes', async () => {
    const srv = await startServers(await options({ requireLoginToWish: true }));
    try {
      const { token } = await guest('g');
      const { id } = await newGame(token);
      assert.equal((await api(`/api/games/${id}/wish`, { base: on(srv), token, body: { text: 'w' } })).status, 403);
      // the same guest with an email is let through
      assert.equal((await api('/api/email', { base: on(srv), token, body: { token: privyToken({ sub: 'did:privy:wisher' }) } })).status, 200);
      assert.equal((await api(`/api/games/${id}/wish`, { base: on(srv), token, body: { text: 'w' } })).status, 200);
    } finally {
      await srv.close();
    }
  });

  test('reads are rate limited too', async () => {
    const srv = await startServers(await options({ readsPerMinute: 2 }));
    try {
      const codes = [];
      for (let i = 0; i < 3; i++) codes.push((await api('/api/games', { base: on(srv) })).status);
      assert.deepEqual(codes, [200, 200, 429]);
    } finally {
      await srv.close();
    }
  });

  test('sockets are capped per address and per room, and silent ones are dropped', async () => {
    const { token } = await guest('o');
    const a = (await newGame(token)).id;
    const b = (await newGame(token)).id;
    const q = async (id: string) => `g=${id}&v=draft&k=${await keyFor(id, token)}`;
    const [qa, qb] = [await q(a), await q(b)];
    const main = s;
    const srv = await startServers(await options({ socketsPerIp: 3, socketsPerIpPerRoom: 2 }));
    s = srv; // connect() dials s
    try {
      const one = await connect(qa);
      const two = await connect(qa);
      await assert.rejects(connect(qa), /429/);
      const three = await connect(qb);
      await assert.rejects(connect(qb), /429/);
      one.ws.close();
      await one.closed;
      await new Promise((r) => setTimeout(r, 50));
      const again = await connect(qa);
      for (const c of [two, three, again]) c.ws.close();
    } finally {
      s = main;
      await srv.close();
    }
    const quick = await startServers(await options({ idleTimeoutMs: 300 }));
    s = quick;
    try {
      const idle = await hello(qa, 'idle');
      const busy = await hello(qa, 'busy');
      const beat = setInterval(() => busy.send({ t: 'state', s: 1 }), 50);
      assert.equal(await idle.closed, 4002);
      assert.equal(busy.ws.readyState, WebSocket.OPEN);
      clearInterval(beat);
      busy.ws.close();
    } finally {
      s = main;
      await quick.close();
    }
  });

  test('the frame is sandboxed by header and never a whole tab; the app pins where it can go', async () => {
    const { token } = await guest('o');
    const { id } = await newGame(token);
    await api(`/api/games/${id}/publish`, { token, body: {} });
    const p = `/frame?g=${id}&v=live`;
    const csp = (await api(p, { base: gameUrl() })).headers.get('content-security-policy')!;
    for (const d of ['sandbox allow-scripts allow-pointer-lock', "require-trusted-types-for 'script'", "trusted-types 'none'", "frame-src 'none'"]) {
      assert.ok(csp.includes(d), d);
    }
    const as = (dest: string) => new Promise<number>((resolve, reject) => {
      request({ host: '127.0.0.1', port: s.gamePort, path: p, headers: { 'sec-fetch-dest': dest } },
        (res) => { res.resume(); resolve(res.statusCode!); }).on('error', reject).end();
    });
    assert.deepEqual([await as('iframe'), await as('document'), await as('empty')], [200, 403, 403]);
    assert.ok((await api('/')).headers.get('content-security-policy')!.includes(`frame-src ${s.gameOrigin}`));
  });
});

describe('identity', () => {
  test('saves, avatars, friends and achievements belong to the signed-in player', async () => {
    const ann = await guest('ann');
    const bob = await guest('bob');
    const { id } = await newGame(ann.token);
    const save = `/api/games/${id}/save`;
    assert.equal((await api(save)).status, 401);
    assert.equal((await api(save, { token: bob.token })).status, 404, 'unpublished games stay hidden');
    assert.deepEqual((await api(save, { token: ann.token })).json, { data: null });
    assert.equal((await api(save, { method: 'PUT', token: ann.token, body: { data: { level: 3 } } })).status, 200);
    assert.deepEqual((await api(save, { token: ann.token })).json, { data: { level: 3 } });
    assert.equal((await api(save, { method: 'PUT', token: ann.token, body: { data: 'x'.repeat(20_000) } })).status, 413);
    await api(`/api/games/${id}/publish`, { token: ann.token, body: {} });
    assert.deepEqual((await api(save, { token: bob.token })).json, { data: null }, 'never someone else\'s');

    await api('/api/me', { token: bob.token });
    await api(`/api/games/${id}/achievements`, { token: bob.token, body: { id: 'first', title: 'First steps' } });
    const added = await api('/api/me/friends', { token: ann.token, body: { id: bob.user.id } });
    assert.deepEqual(added.json.friends, [{ id: bob.user.id, name: 'bob', achievements: 0 }], 'public achievements are opt-in');
    assert.equal((await api('/api/social/profiles/me',{method:'PUT',token:bob.token,body:{public:true,discoverable:true,achievements:true,allowContact:true}})).status,200);
    const privateGame=await newGame(bob.token);
    await api(`/api/games/${privateGame.id}/achievements`,{token:bob.token,body:{id:'secret',title:'Private progress'}});
    assert.deepEqual((await api('/api/me',{token:ann.token})).json.friends,[{ id:bob.user.id,name:'bob',achievements:1 }], 'only listed public achievements are shown');
    assert.equal((await api('/api/me/friends', { token: ann.token, body: { id: 'nobody' } })).status, 404);
    assert.equal((await api('/api/me/friends', { token: ann.token, body: { id: ann.user.id } })).status, 404);
    const worn = await api('/api/me', { method: 'PUT', token: ann.token, body: { avatar: { hat: 'bow', evil: 1 } } });
    assert.deepEqual(worn.json.avatar, { hat: 'bow' });
    assert.deepEqual((await api('/api/me/friends', { token: ann.token, body: { id: bob.user.id, remove: true } })).json.friends, []);
  });
});

test('memory follows the draft, so undo forgets it', async () => {
  const g = await store.createGame({ ownerId: 'u', title: 'm', template: 'blank' });
  await store.saveVersion(g.id, 'export default {}', 'a', { wish: 'a', summary: 'a', remember: ['likes blue'] });
  await store.saveVersion(g.id, 'export default {}', 'b', { wish: 'b', summary: 'b', remember: ['no violence'] });
  assert.deepEqual(await store.projectMemory(g.id), ['likes blue', 'no violence']);
  await store.setDraft(g.id, 2);
  assert.deepEqual(await store.projectMemory(g.id), ['likes blue']);
});

test('a game holding what looks like a key is not published', async () => {
  const g = await store.createGame({ ownerId: 'u', title: 's', template: 'blank' });
  await store.saveVersion(g.id, `export default {}; // sk-ant-${'a'.repeat(30)}`, 'oops');
  await assert.rejects(store.publish(g.id), /API key/);
  await store.saveVersion(g.id, `export default {}; const key = '0x${'ab'.repeat(32)}';`, 'oops');
  await assert.rejects(store.publish(g.id), /Ethereum private key/);
  await store.saveVersion(g.id, "export default {}; const colour = 0xff8800; const mint = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R';", 'fine');
  await store.publish(g.id);
});

test('published games get readable links, search, likes and a way back', async () => {
  const mk = async (title: string) => {
    const g = await store.createGame({ ownerId: 'pub', title, template: 'blank' });
    await store.publish(g.id);
    return (await store.getGame(g.id))!;
  };
  const a = await mk('Café Zorbtown!'), b = await mk('Café Zorbtown!'), odd = await mk('??');
  assert.deepEqual([a.slug, b.slug, odd.slug], ['cafe-zorbtown', 'cafe-zorbtown-2', `game-${odd.id}`]);
  assert.equal((await store.findSlug('cafe-zorbtown'))!.id, a.id);
  await assert.rejects(store.setDetails(b.id, { slug: 'cafe-zorbtown' }), /taken/);
  await assert.rejects(store.setDetails(b.id, { slug: '../x' }), /link name/);
  await store.setDetails(b.id, { blurb: 'Bouncy <b>', slug: 'zorb-two' });
  assert.equal(await store.like(b.id, 'x', true), 1);
  assert.equal(await store.like(b.id, 'x', true), 1, 'one like each');
  const ids = async (q: string, sort?: string) => (await store.discover(q, sort)).map((g) => g.id);
  assert.deepEqual(await ids('zorbtown', 'top'), [b.id, a.id]);
  assert.deepEqual(await ids('bouncy zorbtown'), [b.id]);
  await store.setDetails(b.id, { unlisted: true });
  assert.deepEqual(await ids('zorbtown'), [a.id]);

  const n = await store.saveVersion(a.id, 'export default { bad: 1 }', 'bad');
  await store.publish(a.id);
  await store.publish(a.id, 1);
  let now = (await store.getGame(a.id))!;
  assert.deepEqual([now.live, now.draft, now.slug], [1, n, 'cafe-zorbtown']);
  await assert.rejects(store.publish(a.id, 99), /No such version/);
  await store.setCover(a.id, n, Buffer.from('late'));
  assert.equal((await store.getGame(a.id))!.cover, undefined, 'a picture of an old release is dropped');
  await store.unpublish(a.id);
  assert.deepEqual(await ids('zorbtown'), []);
});

describe('publishing over the API', () => {
  test('only the owner edits, rolls back or takes a game offline', async () => {
    const owner = await guest('o');
    const { token } = await guest('x');
    const { id } = await newGame(owner.token, 'Gatekept');
    const url = `/api/games/${id}`;
    assert.equal((await api(`${url}/like`, { token, body: {} })).status, 404, 'a draft stays hidden');
    await api(`${url}/publish`, { token: owner.token, body: {} });
    for (const [method, p, body] of [['PATCH', url, { title: 'stolen' }], ['POST', `${url}/unpublish`, {}], ['POST', `${url}/publish`, { version: 1 }]] as const) {
      assert.equal((await api(p, { method, body, token })).status, 403, p);
      assert.equal((await api(p, { method, body })).status, 401, p);
    }
    const patched = (await api(url, { method: 'PATCH', token: owner.token, body: { blurb: 'hi', live: 99, ownerId: 'x', likes: 500 } })).json;
    assert.deepEqual([patched.blurb, patched.live, patched.ownerId, patched.likes], ['hi', 1, owner.user.id, undefined]);
    assert.equal((await api(`${url}/publish`, { token: owner.token, body: { version: '1' } })).status, 400);
  });

  test('likes, plays, covers and links', async () => {
    const owner = await guest('o');
    const fan = await guest('f');
    const { id } = await newGame(owner.token, 'Linked World');
    const url = `/api/games/${id}`;
    await api(`${url}/publish`, { token: owner.token, body: {} });
    assert.equal((await api('/api/play/linked-world')).json.id, id);
    assert.equal((await api(`${url}/like`, { body: {} })).status, 401);
    assert.deepEqual((await api(`${url}/like`, { token: fan.token, body: {} })).json, { liked: true, likes: 1 });
    assert.deepEqual((await api(`${url}/like`, { token: fan.token, body: { on: false } })).json, { liked: false, likes: 0 });
    for (let i = 0; i < 3; i++) await api(`${url}/played`, { body: {} });
    assert.equal((await api(url)).json.plays, 1, 'reloading does not add plays');
    assert.equal((await api(`${url}/cover`)).status, 404);
    await store.setCover(id, 1, Buffer.from('png'));
    const cover = await api(`${url}/cover`);
    assert.deepEqual([cover.status, cover.headers.get('content-type'), cover.text], [200, 'image/png', 'png']);

    // the owner's own picture wins over the automatic one, also after another release
    const png = Buffer.alloc(40);
    png.writeUInt32BE(0x89504e47, 0); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(1280, 16); png.writeUInt32BE(720, 20);
    const put = (body: Buffer, token?: string, method = 'PUT') => fetch(new URL(`${url}/cover`, s.appOrigin), { method, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(method === 'PUT' ? { body: new Uint8Array(body) } : {}) });
    const shown = async () => Buffer.from(await (await fetch(new URL(`${url}/cover`, s.appOrigin))).arrayBuffer());
    assert.deepEqual([(await put(png)).status, (await put(png, fan.token)).status, (await put(png, fan.token, 'DELETE')).status], [401, 403, 403]);
    assert.equal((await put(Buffer.from('<svg onload="x"/>'), owner.token)).status, 400);
    assert.equal((await put(Buffer.concat([Buffer.from('OggS'), Buffer.alloc(40)]), owner.token)).status, 400, 'a sound is not a picture');
    const tooBig = await new Promise<number>((done, fail) => { // refused by its announced size, before any of it is sent
      const req = request(new URL(`${url}/cover`, s.appOrigin), { method: 'PUT', headers: { authorization: `Bearer ${owner.token}`, 'content-length': 4 * 1024 * 1024 + 1 } }, (res) => { done(res.statusCode!); req.destroy(); });
      req.on('error', fail).flushHeaders();
    });
    assert.equal(tooBig, 413);
    const mine = await (await put(png, owner.token)).json() as { picture: string };
    assert.match(mine.picture, /^[0-9a-f]{16}\.png$/);
    assert.deepEqual(await shown(), png);
    await store.setCover(id, 1, Buffer.from('newer'));
    assert.deepEqual(await shown(), png, 'a new automatic picture does not replace it');
    assert.equal(((await (await put(png, owner.token, 'DELETE')).json()) as { picture?: string }).picture, undefined);
    assert.equal((await shown()).toString(), 'newer', 'back to the automatic picture');
    await api(`${url}/unpublish`, { token: owner.token, body: {} });
    assert.deepEqual([(await api(`${url}/cover`)).status, (await api('/api/play/linked-world')).status], [404, 404]);
  });
});

describe('studio', () => {
  test('hand edits are checked, versioned and never overwrite newer work', async () => {
    const owner = await guest('o');
    const { token } = await guest('x');
    const { id } = await newGame(owner.token);
    const url = `/api/games/${id}`;
    await api(`${url}/publish`, { token: owner.token, body: {} });
    const put = (p: string, body: unknown, t = owner.token) => api(`${url}/${p}`, { method: 'PUT', token: t, body });
    const good = "export default { title: 'é', setup() {}, update() {} };\n";
    assert.equal((await api(`${url}/code`, { token })).status, 403);
    assert.equal((await put('code', { code: good, base: 1 }, token)).status, 403);
    assert.equal((await put('settings', { tweaks: { speed: 9 } }, token)).status, 403);
    const broken = await put('code', { code: `${good}let a = 1 2`, base: 1 });
    assert.equal(broken.status, 400);
    assert.match(broken.json.error, /line 2/);
    assert.match((await put('code', { code: 'export default { a: 1 as number };', base: 1 })).json.error, /TypeScript/);
    assert.match((await put('code', { code: 'let a = 1;', base: 1 })).json.error, /export default/);
    assert.equal((await put('code', { code: good, base: 1 })).json.version, 2);
    assert.equal((await put('code', { code: good, base: 1 })).status, 409, 'someone saved in between');
    assert.deepEqual((await api(`${url}/code`, { token: owner.token })).json, { version: 2, code: good });
    const big = `${good}//${'x'.repeat(200_000)}`;
    assert.equal((await put('code', { code: big, base: 2 })).status, 200, 'bigger than an ordinary request');

    const set = (await put('settings', { tweaks: { speed: 9, evil: 'x', sky: 'nope' } })).json;
    assert.deepEqual(set, { version: 4, tweaks: { speed: 9 } });
    assert.deepEqual((await put('settings', { tweaks: { sky: 'night' } })).json.tweaks, { speed: 9, sky: 'night' });
    assert.match(await store.readCode(id, 'draft'), /export const tweaks = \{"speed":9,"sky":"night"\};/);
  });

  test('only the owner arranges the world, and a stale save keeps what was saved meanwhile', async () => {
    const owner = await guest('o');
    const { token } = await guest('x');
    const { id } = await newGame(owner.token);
    const url = `/api/games/${id}/layout`;
    const put = (body: unknown, t = owner.token) => api(url, { method: 'PUT', token: t, body });
    const layout = { spawn: { x: 3, z: 4, r: 0 }, evil: 1 };
    assert.equal((await api(url, { token })).status, 404, 'a stranger cannot tell the draft exists');
    assert.equal((await put({ layout, base: 1 }, token)).status, 404);
    await api(`/api/games/${id}/publish`, { token: owner.token, body: {} });
    assert.equal((await api(url, { token })).status, 403);
    assert.equal((await put({ layout, base: 1 }, token)).status, 403);
    assert.equal((await put({ layout })).status, 400);
    assert.equal((await put({ layout, base: 1 })).json.version, 2);
    const stale = (await put({ layout: { zones: [{ id: 'z', name: 'goal', x: 1, z: 1 }] }, base: 1 })).json;
    assert.deepEqual([stale.version, stale.layout.spawn.x, stale.layout.zones[0].name], [3, 3, 'goal']);
    assert.equal((await put({ layout: {}, base: 99 })).status, 404);
    assert.deepEqual((await api(url, { token: owner.token })).json, { version: 3, layout: stale.layout });
    assert.equal((await put({ layout: {}, base: 3 })).json.version, 4);
    assert.doesNotMatch(await store.readCode(id, 'draft'), /layout/);
  });

  test('a deleted game is gone for everyone and only its owner can bring it back', async () => {
    const owner = await guest('o');
    const { token } = await guest('x');
    const { id } = await newGame(owner.token, 'Doomed');
    const url = `/api/games/${id}`;
    await api(`${url}/publish`, { token: owner.token, body: {} });
    assert.equal((await api(url, { method: 'DELETE', token })).status, 403);
    assert.equal((await api(url, { method: 'DELETE', token: owner.token })).status, 200);
    assert.equal((await api(url)).status, 404);
    assert.equal((await api('/api/games?mine=1', { token: owner.token })).json.length, 0);
    assert.equal((await api(`${url}/restore`, { token, body: {} })).status, 404);
    const back = await api(`${url}/restore`, { token: owner.token, body: {} });
    assert.deepEqual([back.status, back.json.live, back.json.slug], [200, 1, 'doomed']);
    assert.equal((await api(url)).status, 200);
    assert.equal((await api('/api/games/..%2f..%2fx/restore', { token: owner.token, body: {} })).status, 404);
  });
});


test('private project references track saved source, Genie, undo, builders and trash', async () => {
  const owner=await guest('Reference owner'),builder=await guest('Reference builder'),stranger=await guest('Reference outsider');
  const game=await newGame(owner.token), other=await newGame(stranger.token), url=`/api/games/${game.id}`;
  const get=(token?:string)=>api(`${url}/references`,{token});
  const code="export default { setup(world) { world.thing('relay-door',{}); world.kit.tree(); }, update() {} };";
  assert.equal((await api(`${url}/code`,{method:'PUT',token:owner.token,body:{code,base:1}})).json.version,2);
  const sidecar=path.join(process.env.DATA_DIR!,'games',game.id,'references.json');
  assert.equal(JSON.parse(await readFile(sidecar,'utf8')).version,2);
  const original=await get(owner.token);assert.equal(original.status,200);assert.equal(original.json.version,2);
  const door=original.json.references.find((r:any)=>r.label==='relay-door');assert.ok(door);
  assert.deepEqual((await get(owner.token)).json,original.json);
  assert.deepEqual(JSON.parse(await readFile(sidecar,'utf8')),original.json);
  await writeFile(sidecar,'{broken');assert.deepEqual((await get(owner.token)).json,original.json);
  const key=(await api('/api/keys',{token:owner.token,body:{name:'test key',scopes:['read']}})).json.key;
  assert.equal((await get(key)).status,403);

  assert.equal((await get()).status,401);assert.equal((await get(stranger.token)).status,404);
  assert.equal((await api(`/api/games/${other.id}/references`,{token:stranger.token})).json.references.some((r:any)=>r.id===door.id),false);
  const invite=(await api(`${url}/builders/invite`,{token:owner.token,body:{}})).json.invite;
  assert.equal((await api(`${url}/builders`,{token:builder.token,body:{invite}})).status,200);
  assert.deepEqual((await get(builder.token)).json,original.json);
  const member=(await api(`${url}/builders`,{token:builder.token})).json.me;
  assert.equal((await api(`${url}/builders/${member}`,{method:'DELETE',token:owner.token})).status,200);
  assert.equal((await get(builder.token)).status,404);
  const result=await api(`${url}/wish`,{token:owner.token,body:{text:'Adjust the relay door'}});
  assert.equal(events(result.text).at(-1).type,'done');
  assert.equal(seen.at(-1)?.projectReferences?.version,2);
  assert.equal(seen.at(-1)?.projectReferences?.digest,original.json.digest);
  assert.equal(seen.at(-1)?.projectReferences?.references[0]?.id,door.id);
  assert.equal(JSON.parse(await readFile(sidecar,'utf8')).version,3);
  const current=await get(owner.token);assert.equal(current.json.version,3);assert.equal(current.json.references.find((r:any)=>r.label==='relay-door').id,door.id);
  assert.equal((await api(`${url}/code`,{method:'PUT',token:owner.token,body:{code:"export default { setup(w) { w.thing('bridge',{}); } };",base:3}})).json.version,4);
  assert.ok(!(await get(owner.token)).json.references.some((r:any)=>r.id===door.id));
  assert.equal((await api(`${url}/undo`,{token:owner.token,body:{version:2}})).status,200);
  const restored=await get(owner.token);assert.equal(restored.json.references.find((r:any)=>r.label==='relay-door').id,door.id);
  assert.ok(!(restored.json.references.some((r:any)=>r.label==='bridge')));
  assert.equal((await api(url,{method:'DELETE',token:owner.token})).status,200);
  assert.equal((await get(owner.token)).status,404);
  assert.equal((await api(`${url}/restore`,{token:owner.token,body:{}})).status,200);
  assert.equal((await get(owner.token)).json.references.find((r:any)=>r.label==='relay-door').id,door.id);
  let limited=false;
  for(let i=0;i<31;i++){const r=await get(owner.token);if(r.status===429){limited=true;break;}assert.equal(r.status,200);}
  assert.ok(limited,'dedicated reference reads are rate-limited');
  assert.equal((await api(`${url}/code`,{token:owner.token})).status,200,'reference throttling does not affect normal Studio reads');
  assert.equal((await api(`/api/games/${other.id}/references`,{token:stranger.token})).status,200,'other account on the same network still has its own allowance');
});


test('private project references refresh when only saved editor metadata changes',async()=>{
  const owner=await guest('Layout reference owner'),game=await newGame(owner.token),url=`/api/games/${game.id}`;
  const get=async()=>{const r=await api(`${url}/references`,{token:owner.token});assert.equal(r.status,200);return r.json;};
  const original=await get();assert.equal(original.references.length,0);
  const layout={added:[{id:'tree1',what:'tree',x:2,z:3,r:0,s:1}]};
  const update=await api(`${url}/layout`,{method:'PUT',token:owner.token,body:{layout,base:1}});assert.equal(update.status,200);
  const placed=await get();assert.equal(placed.version,update.json.version);assert.notEqual(placed.digest,original.digest);
  const tree=placed.references.find((r:any)=>r.editorId==='tree1');assert.deepEqual(tree.position,[2,3]);
  const move=await api(`${url}/layout`,{method:'PUT',token:owner.token,body:{layout:{added:[{...layout.added[0],x:9}]},base:placed.version}});assert.equal(move.status,200);
  const moved=await get();assert.notEqual(moved.digest,placed.digest);assert.deepEqual(moved.references.find((r:any)=>r.id===tree.id).position,[9,3]);
  const clear=await api(`${url}/layout`,{method:'PUT',token:owner.token,body:{layout:{},base:moved.version}});assert.equal(clear.status,200);
  assert.ok(!(await get()).references.some((r:any)=>r.id===tree.id));
});
