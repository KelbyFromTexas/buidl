// "Playing now": the discover list counts who is in the public rooms of each published version, and nobody else.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { startServers } from '../server/app.ts';
import { closeGameData } from '../server/game-data.ts';
import { createGame, publish } from '../server/store.ts';

const root = path.resolve(import.meta.dirname, '..');
let tmp: string;
let s: Awaited<ReturnType<typeof startServers>>;
const sockets: WebSocket[] = [];

before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'playing-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => null, privyAppId: '', privyKey: '', chain: { networks: [], sponsor: false }, socketsPerIp: 64, socketsPerIpPerRoom: 16, writesPerMinute: 10_000 });
});
after(async () => {
  for (const ws of sockets) ws.terminate();
  await s?.close();
  closeGameData(tmp);
  if (tmp) await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const call = async (url: string, token = '', body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
  const res = await fetch(`${s.appOrigin}/api/${url}`, {
    method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json() as any;
  assert.ok(res.ok, `${url}: ${res.status} ${JSON.stringify(json)}`);
  return json;
};

/** Somebody who is in the room: a player once the room has welcomed them, or a watcher. */
function join(query: string): Promise<WebSocket> {
  const ws = new WebSocket(`${s.appOrigin.replace('http', 'ws')}/ws?${query}`);
  sockets.push(ws);
  return new Promise((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name: 'P' })));
    ws.on('message', (raw) => { if (JSON.parse(String(raw)).t === 'welcome') resolve(ws); });
    ws.on('close', (code) => reject(new Error(`closed ${code}`)));
    ws.on('error', reject);
  });
}
const leave = (ws: WebSocket) => new Promise<void>((r) => { ws.on('close', () => r()); ws.close(1000); });

const list = async (query = 'sort=playing') => await call(`games?${query}`) as { id: string; playing?: number }[];
const counted = async () => Object.fromEntries((await list()).filter((g) => 'playing' in g).map((g) => [g.id, g.playing]));
const until = async (expected: Record<string, number>) => {
  for (let i = 0; i < 100 && JSON.stringify(await counted()) !== JSON.stringify(expected); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(await counted(), expected);
};

test('players in public rooms of the published version are counted, and nobody else', async () => {
  const owner = (await call('guest', '', { name: 'Owner' })).token as string;
  const make = async (title: string) => (await call('games', owner, { title, template: 'blank' })).id as string;
  const release = async (id: string) => call(`games/${id}/publish`, owner, {});
  const open = await make('Open world');
  await release(open);
  assert.deepEqual(await counted(), {}, 'nothing is invented for an empty room');

  const one = await join(`g=${open}&v=live`);
  const two = await join(`g=${open}&v=live`);
  await until({ [open]: 2 });

  // none of these adds anything
  await join(`g=${open}&v=live&watch=1`);
  await join(`g=${open}&v=live&room=secret01`);
  const key = (await call(`games/${open}/key`, owner)).key as string;
  await join(`g=${open}&v=draft&k=${key}`);
  const draft = await make('Never published');
  const draftKey = (await call(`games/${draft}/key`, owner)).key as string;
  await join(`g=${draft}&v=draft&k=${draftKey}`);
  const invite = await make('Invite only');
  await release(invite);
  await join(`g=${invite}&v=live`);
  await until({ [open]: 2, [invite]: 1 });
  await call(`games/${invite}/multiplayer`, owner, { maxPlayers: 4, access: 'invite' }, 'PUT');
  await until({ [open]: 2 });
  const hidden = await make('Unlisted');
  await release(hidden);
  await join(`g=${hidden}&v=live`);
  await call(`games/${hidden}`, owner, { unlisted: true }, 'PATCH');
  await until({ [open]: 2 });
  assert.ok(!(await list()).some((g) => g.id === hidden || g.id === draft));

  // only the discover list says it
  for (const g of await call('games?mine=1', owner)) assert.ok(!('playing' in g), 'mine carries a count');
  assert.ok(!('playing' in await call(`games/${open}`, owner)), 'a single game carries a count');
  assert.equal((await list('sort=new')).find((g) => g.id === open)?.playing, 2, 'every discover order says it');
  assert.ok(!('playing' in (await list('sort=new')).find((g) => g.id === invite)!), 'and it was never stored or cached');

  await leave(one);
  await until({ [open]: 1 });
  await leave(two);
  await until({});

  // a room of an older release is not the game people can walk into now
  const old = await join(`g=${open}&v=live`);
  await until({ [open]: 1 });
  const { code, version } = await call(`games/${open}/code`, owner);
  await call(`games/${open}/code`, owner, { code: `${code}\n// next`, base: version }, 'PUT');
  await release(open);
  await until({});
  assert.equal(old.readyState, WebSocket.OPEN);
});

test('playing first is right past the cut to 100, then the most liked', async () => {
  const ids: string[] = [];
  for (let i = 0; i < 104; i++) {
    const g = await createGame({ ownerId: 'g_manyowner0', title: `Many ${i}`, template: 'blank' });
    await publish(g.id);
    ids.push(g.id);
  }
  // the newest-first cut would keep these two out if it came before the sort
  const [quiet, busy] = [ids[0]!, ids[1]!];
  await join(`g=${quiet}&v=live`);
  await join(`g=${busy}&v=live`);
  await join(`g=${busy}&v=live`);
  await call(`games/${ids[50]}/like`, (await call('guest', '', { name: 'Fan' })).token, { on: true });
  for (let i = 0; i < 100 && (await list())[1]?.playing !== 1; i++) await new Promise((r) => setTimeout(r, 20));
  const hits = await list('sort=playing&q=Many');
  assert.equal(hits.length, 100);
  assert.deepEqual(hits.slice(0, 3).map((g) => [g.id, g.playing]), [[busy, 2], [quiet, 1], [ids[50], undefined]]);
  assert.ok(!(await list('sort=new&q=Many')).some((g) => g.id === quiet), 'the newest order is as before');
  assert.equal((await list('sort=top&q=Many'))[0]?.id, ids[50], 'most liked is as before');
});
