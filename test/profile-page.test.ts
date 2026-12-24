// Your profile says which game each achievement came from, and never names a game you may not see.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startServers } from '../server/app.ts';
import { dayWords, groupAwards } from '../web/src/profile-words.ts';

let dir: string;
const open = () => startServers({
  port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', live: null, wishers: [], gamesRepo: null, proxySecret: '', trustProxy: false,
  chain: { networks: [], sponsor: false }, maker: { meshyKey: '', tripoKey: '', elevenKey: '', blender: null },
  writesPerMinute: 10_000, guestsPerMinute: 10_000,
  loadGenie: async () => ({ genieMode: () => 'off' as const, async grantWish() { throw new Error('no genie here'); } }),
});
let s: Awaited<ReturnType<typeof open>>;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'buidl-profile-'));
  process.env.DATA_DIR = dir;
  delete process.env.TEMPLATES_DIR;
  s = await open();
});
after(async () => {
  await s?.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 200 }).catch(() => {});
});

async function call(route: string, method = 'GET', token?: string, body?: unknown): Promise<any> {
  const res = await fetch(`${s.appOrigin}/api/${route}`, {
    method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert.ok(res.ok, `${method} ${route}: ${res.status}`);
  return res.json();
}
const guest = async (name: string): Promise<{ token: string; user: { id: string } }> => call('guest', 'POST', undefined, { name });
const make = async (token: string, title: string): Promise<string> => (await call('games', 'POST', token, { title, template: 'blank' })).id;
const publish = (token: string, id: string) => call(`games/${id}/publish`, 'POST', token, {});
const earn = (token: string, game: string) => call(`games/${game}/achievements`, 'POST', token, { id: 'first', title: 'First steps' });

test('the profile names only games this person may see', async () => {
  const me = await guest('Player'), other = await guest('Maker');
  const live = await make(other.token, 'Open world'), hidden = await make(other.token, 'Secret draft');
  const gone = await make(other.token, 'Thrown away'), own = await make(me.token, 'My draft');
  for (const id of [live, hidden, gone]) await publish(other.token, id);
  for (const id of [live, hidden, gone, own]) await earn(me.token, id);
  // taken back and deleted after the achievements were earned
  await call(`games/${hidden}/unpublish`, 'POST', other.token, {});
  await call(`games/${gone}`, 'DELETE', other.token);

  const slug = (await call(`games/${live}`, 'GET', me.token)).slug as string;
  const seen = await call('me', 'GET', me.token);
  assert.deepEqual(seen.games, { [live]: { title: 'Open world', slug, live: true }, [own]: { title: 'My draft', live: false } });
  assert.deepEqual(Object.keys(seen.achievements).sort(), [live, hidden, gone, own].sort(), 'what was earned stays');
  assert.doesNotMatch(JSON.stringify(seen), /Secret draft|Thrown away/);

  // the other answers built the same way carry it too
  assert.deepEqual((await call('me', 'PUT', me.token, { avatar: {} })).games, seen.games);
  await call('me', 'GET', other.token);
  assert.deepEqual((await call('me/friends', 'POST', me.token, { id: other.user.id })).games, seen.games);
});

test('achievements are grouped by game, newest first, with the unnamed ones last', () => {
  const at = (title: string, time: number) => ({ title, at: time });
  const earned = {
    old: { a: at('Old', 10) },
    lost: { a: at('Lost early', 1) },
    fresh: { a: at('Second', 20), b: at('Newest', 90) },
    deleted: { a: at('Lost late', 99) },
    empty: {},
  };
  const games = { old: { title: 'Old game', live: true }, fresh: { title: 'Fresh game', slug: 'fresh', live: false } };
  const groups = groupAwards(earned, games);
  assert.deepEqual(groups.map((g) => [g.game?.title, g.awards.map((a) => a.title)]), [
    ['Fresh game', ['Newest', 'Second']],
    ['Old game', ['Old']],
    [undefined, ['Lost late', 'Lost early']],
  ]);
  assert.deepEqual(groups[0]!.game, { id: 'fresh', title: 'Fresh game', slug: 'fresh', live: false });
  // an older server says nothing about games
  assert.deepEqual(groupAwards(earned).map((g) => [g.game, g.awards.length]), [[undefined, 5]]);
  assert.deepEqual(groupAwards({}), []);
});

test('a day is said in words', () => {
  assert.equal(dayWords(new Date(2026, 11, 24, 12).getTime()), '24 December 2026');
  assert.equal(dayWords(NaN), '');
});
