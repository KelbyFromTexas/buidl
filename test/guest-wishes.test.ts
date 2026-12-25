// One wish before signing in: per account for good, per network for the day, and nothing else that costs money.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startServers } from '../server/app.ts';
import { networkOf } from '../server/limits.ts';

test('an IPv6 customer is one network, an IPv4 address is itself', () => {
  assert.equal(networkOf('203.0.113.5'), '203.0.113.5');
  assert.equal(networkOf('::ffff:203.0.113.5'), '203.0.113.5');
  assert.equal(networkOf('2001:db8:1:2::1'), networkOf('2001:0DB8:1:2:ffff:1:2:3'));
  assert.notEqual(networkOf('2001:db8:1:2::1'), networkOf('2001:db8:1:3::1'));
  assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0::/64');
});

test('a guest gets one wish, then has to sign in', async () => {
  const old = process.env.DATA_DIR, dir = process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'guest-wish-'));
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const login = (sub: string) => {
    const b = (x: object) => Buffer.from(JSON.stringify(x)).toString('base64url');
    const body = `${b({ alg: 'ES256', typ: 'JWT' })}.${b({ sub, iss: 'privy.io', aud: 'app', exp: Math.floor(Date.now() / 1000) + 600 })}`;
    return `${body}.${sign('sha256', Buffer.from(body), { key: pair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  };
  let calls = 0, plans = 0, fail = false;
  const start = () => startServers({
    port: 0, gamePort: 0, host: '127.0.0.1', live: null, proxySecret: '', trustProxy: true, gamesRepo: null, oldOrigins: [], wishers: [], unlimited: [], mainGame: '',
    chain: { networks: [], sponsor: false }, maker: { meshyKey: '', tripoKey: '', elevenKey: '', blender: null },
    privyAppId: 'app', privyKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(), requireLoginToWish: true, guestWishes: 1,
    loadGenie: async () => ({ genieMode: () => 'api' as const, async plan() { plans++; return ['one']; },
      async grantWish({ code }) { calls++; if (fail) throw Error('fixture failure'); return { code: code + '\n// wished', summary: 'done' }; } }),
  });
  let s = await start();
  const api = async (p: string, ip: string, token?: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'X-Forwarded-For': ip, ...(token && { Authorization: `Bearer ${token}` }) } });
    const text = await r.text(); let json: any; try { json = JSON.parse(text); } catch { /* a stream */ }
    return { status: r.status, text, json };
  };
  const newcomer = async (ip: string) => {
    const { token } = (await api('guest', ip, undefined, { name: 'g' })).json;
    return { token, game: (await api('games', ip, token, { title: 'Mine', template: 'blank' })).json.id };
  };
  const wish = (who: { token: string; game: string }, ip: string) => api(`games/${who.game}/wish`, ip, who.token, { text: 'a tree' });
  try {
    const ann = await newcomer('10.0.0.1');
    // the free wish is a wish: planning and making things still need a login, and use none of it up
    assert.equal((await api(`games/${ann.game}/plan`, '10.0.0.1', ann.token, { text: 'a big plan' })).status, 403);
    assert.equal((await api('assets/make', '10.0.0.1', ann.token, { kind: 'picture', prompt: 'a cat', game: ann.game })).status, 403);
    assert.equal(plans, 0);
    assert.equal((await wish(ann, '10.0.0.1')).status, 200);
    const again = await wish(ann, '10.0.0.2'); // another network does not help the same account
    assert.equal(again.status, 403); assert.match(again.json.error, /used your free wish\. Sign in/);
    const bob = await newcomer('10.0.0.1'); // nor a new account on the same network
    const second = await wish(bob, '10.0.0.1');
    assert.equal(second.status, 403); assert.match(second.json.error, /free wish for your network/);
    assert.equal(calls, 1);
    // several at once are still one
    const eve = [await newcomer('10.0.0.3'), await newcomer('10.0.0.3'), await newcomer('10.0.0.3')];
    const codes = (await Promise.all(eve.map((e) => wish(e, '10.0.0.3')))).map((r) => r.status);
    assert.equal(codes.filter((c) => c === 200).length, 1); assert.equal(calls, 2);
    // a restart forgets nothing; a new day frees the network but not the account
    await s.close(); s = await start();
    assert.equal((await wish(ann, '10.0.0.4')).status, 403);
    const file = path.join(dir, 'guest-wishes.json'), kept = JSON.parse(await readFile(file, 'utf8'));
    await writeFile(file, JSON.stringify({ ...kept, day: '2020-01-01' }));
    assert.equal((await wish(ann, '10.0.0.1')).status, 403);
    assert.equal((await wish(bob, '10.0.0.1')).status, 200);
    // a wish that fails has cost money too
    fail = true; const joe = await newcomer('10.0.0.5'); await wish(joe, '10.0.0.5'); fail = false;
    assert.equal((await wish(joe, '10.0.0.5')).status, 403);
    // signing in lifts it, on the same account and network
    assert.equal((await api('email', '10.0.0.1', ann.token, { token: login('did:privy:ann') })).status, 200);
    for (let i = 0; i < 3; i++) assert.equal((await wish(ann, '10.0.0.1')).status, 200);
    assert.equal((await api(`games/${ann.game}/plan`, '10.0.0.1', ann.token, { text: 'a big plan' })).status, 200);
  } finally {
    await s.close();
    if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
    await rm(dir, { recursive: true, force: true });
  }
});
