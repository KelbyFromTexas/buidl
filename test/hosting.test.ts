// Two different games on the same rooms: player limits, the lobby, invite-only games and what the owner sees.
import { pick } from './studio-menu.ts';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import WebSocket from 'ws';
import { startServers } from '../server/app.ts';
import { closeGameData } from '../server/game-data.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const root = path.resolve(import.meta.dirname, '..');
let tmp: string;
let s: Awaited<ReturnType<typeof startServers>>;

before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'hosting-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => null, privyAppId: '', privyKey: '', socketsPerIpPerRoom: 16 });
});
after(async () => {
  await s?.close();
  closeGameData(tmp);
  if (tmp) await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const call = async (url: string, token = '', body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
  const res = await fetch(`${s.appOrigin}/api/${url}`, {
    method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) as any };
};
const guest = async (name: string) => (await call('guest', '', { name })).json.token as string;
const publishedGame = async (token: string, template: string) => {
  const id = (await call('games', token, { title: template, template })).json.id as string;
  assert.equal((await call(`games/${id}/publish`, token, {})).status, 200);
  return id;
};

/** A player who has said hello. Resolves with what the room answered. */
function join(game: string, query = ''): Promise<{ ws: WebSocket; id: string; players: unknown[] } | { closed: number }> {
  const ws = new WebSocket(`${s.appOrigin.replace('http', 'ws')}/ws?g=${game}&v=live${query}`);
  return new Promise((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name: 'P' })));
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === 'welcome') resolve({ ws, id: m.id, players: m.players });
    });
    ws.on('close', (code) => resolve({ closed: code }));
    ws.on('unexpected-response', (_req, res) => resolve({ closed: res.statusCode ?? 0 }));
    ws.on('error', reject);
  });
}
const seated = async (game: string, query = '') => {
  const r = await join(game, query);
  assert.ok('ws' in r, `expected a seat, got ${JSON.stringify(r)}`);
  return r;
};

describe('shared hosting', () => {
  let owner: string;
  let arena: string;
  let boss: string;

  before(async () => {
    owner = await guest('Owner');
    arena = await publishedGame(owner, 'blank');
    boss = await publishedGame(owner, 'colossus');
  });

  test('a game starts open to all, and says so in its manifest', async () => {
    const { json } = await call(`games/${arena}/multiplayer`);
    assert.deepEqual([json.manifest.maxPlayers, json.manifest.access, json.manifest.entry, json.online, json.owner], [24, 'open', 'game.js', 0, null]);
  });

  test('only the owner changes hosting, and only to sensible values', async () => {
    const other = await guest('Other');
    assert.equal((await call(`games/${arena}/multiplayer`, other, { maxPlayers: 2, access: 'open' }, 'PUT')).status, 403);
    for (const bad of [{ maxPlayers: 0, access: 'open' }, { maxPlayers: 25, access: 'open' }, { maxPlayers: 2.5, access: 'open' }, { maxPlayers: 2, access: 'friends' }]) {
      assert.equal((await call(`games/${arena}/multiplayer`, owner, bad, 'PUT')).status, 400, JSON.stringify(bad));
    }
    assert.equal((await call(`games/${arena}/multiplayer`, owner, { maxPlayers: 2, access: 'open' }, 'PUT')).status, 200);
  });

  test('the player limit fills rooms one after another, and the two games never mix', async () => {
    const a = await seated(arena);
    const b = await seated(arena);
    const c = await seated(arena); // the first room is full
    const d = await seated(boss);
    assert.deepEqual([b.players.length, c.players.length, d.players.length], [1, 0, 0]);
    assert.deepEqual(await join(arena, '&seat=1'), { closed: 4000 });
    const e = await seated(arena, '&seat=2');
    assert.equal(e.players.length, 1);

    const lobby = (await call(`games/${arena}/multiplayer`)).json;
    assert.deepEqual(lobby.rooms, [{ seat: 1, players: 2 }, { seat: 2, players: 2 }]);
    assert.equal(lobby.online, 4);
    assert.equal((await call(`games/${boss}/multiplayer`)).json.online, 1);
    const mine = (await call(`games/${arena}/multiplayer`, owner)).json.owner;
    assert.equal(mine.peak, 4);
    assert.ok(mine.messages >= 4 && mine.bytes > 0);
    for (const p of [a, b, c, d, e]) p.ws.close();
  });

  test('a private room is counted for the owner and never listed', async () => {
    const p = await seated(boss, '&room=secret12');
    const seen = await call(`games/${boss}/multiplayer`, owner);
    assert.deepEqual(seen.json.rooms, []);
    assert.deepEqual([seen.json.owner.privateRooms, seen.json.owner.privatePlayers], [1, 1]);
    assert.ok(!JSON.stringify(seen.json).includes('secret12'));
    p.ws.close();
  });

  test('invite only: no code, no seat', async () => {
    assert.equal((await call(`games/${boss}/multiplayer`, owner, { maxPlayers: 4, access: 'invite' }, 'PUT')).status, 200);
    assert.deepEqual(await join(boss), { closed: 403 });
    assert.deepEqual(await join(boss, '&seat=1'), { closed: 403 });
    assert.deepEqual(await join(boss, '&watch=1'), { closed: 403 });
    (await seated(boss, '&room=friends1')).ws.close();
  });

  const built = existsSync(path.join(root, 'web', 'dist', 'index.html'));
  test('in two browsers: set hosting in the studio, then meet through the lobby', { skip: built ? false : 'needs the built site', timeout: 120_000 }, async () => {
    const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
    try {
      const open = async () => {
        const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
        page.setDefaultTimeout(30_000);
        await page.addInitScript(NO_POINTER_LOCK);
        return page;
      };
      const studio = await open();
      const session = (await call('guest', '', { name: 'Host' })).json;
      const id = await publishedGame(session.token, 'blank');
      await studio.addInitScript((v) => { if (top === self) localStorage.setItem('genie.session', v); }, JSON.stringify({ mode: 'guest', ...session }));
      await studio.goto(`${s.appOrigin}/g/${id}`);
      await studio.getByText('1 here').waitFor(); // the preview has loaded, so clicks no longer race it
      await pick(studio, 'Multiplayer');
      await studio.getByLabel('Players per room').fill('6');
      await studio.getByRole('button', { name: 'Save hosting' }).click();
      await studio.getByText('Saved.').waitFor();
      await studio.getByText('Playing now', { exact: true }).waitFor();

      const first = await open();
      await first.goto(`${s.appOrigin}/p/${id}`);
      await first.getByText('1 here').waitFor();
      const second = await open();
      await second.goto(`${s.appOrigin}/p/${id}`);
      await second.getByText('2 here').waitFor();
      await second.getByRole('button', { name: 'Lobby' }).click();
      await second.getByText('2 of 6').waitFor();
      await second.getByRole('button', { name: 'Join room 1' }).click();
      await second.waitForURL(/seat=1/);
      await second.getByText('2 here').waitFor();
    } finally {
      await browser.close();
    }
  });
});
