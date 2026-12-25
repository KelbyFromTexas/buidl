// Who made a game: published games say the maker's chosen name, and nothing that was not chosen or should stay private.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startServers } from '../server/app.ts';
import { creatorNames, publicName } from '../server/creator-name.ts';
import { closeGameData } from '../server/game-data.ts';
import { myProfile } from '../server/players.ts';
import * as store from '../server/store.ts';

const previous = process.env.DATA_DIR;
let tmp: string;
let s: Awaited<ReturnType<typeof startServers>>;

before(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'buidl-by-'));
  process.env.DATA_DIR = tmp;
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => null, privyAppId: '', privyKey: '', chain: { networks: [], sponsor: false }, writesPerMinute: 10_000 });
});
after(async () => {
  await s?.close();
  closeGameData(tmp);
  if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
  if (tmp) await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const get = async (url: string, token = '') => {
  const res = await fetch(`${s.appOrigin}/api/${url}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.status, body: await res.json() as any };
};
let made = 0;
/** A game by somebody with this name; no profile when the name is null. */
async function game(name: string | null, publish = true, ownerId = `owner${++made}`) {
  if (name !== null) await myProfile({ id: ownerId, name });
  const g = await store.createGame({ ownerId, title: `Game ${++made}`, template: 'blank' });
  if (publish) await store.publish(g.id);
  await store.setDetails(g.id, { slug: `game-${made}` });
  return { id: g.id, slug: `game-${made}` };
}
/** `by` as the list, the game answer and the play answer give it. */
async function answers(g: { id: string; slug: string }) {
  const list = await get('games'), one = await get(`games/${g.id}`), play = await get(`play/${g.slug}`);
  assert.deepEqual([list.status, one.status, play.status], [200, 200, 200]);
  return [list.body.find((x: any) => x.id === g.id), one.body, play.body].map((x) => ('by' in x ? x.by : 'none'));
}

test('a published game says who made it in the list, game and play answers', async () => {
  assert.deepEqual(await answers(await game('Ada Lovelace')), ['Ada Lovelace', 'Ada Lovelace', 'Ada Lovelace']);
});

test('no profile, or a name nobody chose or that is an address: no field, and no profile is made', async () => {
  const none = await game(null);
  const before = (await readdir(path.join(tmp, 'players'))).length;
  assert.deepEqual(await answers(none), ['none', 'none', 'none']);
  assert.equal((await readdir(path.join(tmp, 'players'))).length, before);
  for (const name of [
    'player-ab12', 'Guest', '7xKX…gAsU', 'ada@example.com', 'ada\u200b＠example.com', 'So11111111111111111111111111111111111111112',
    'So1111111111111111\u202e11111111111111111111111112', `0x${'aB3'.repeat(13)}f`, ' \u202e\u200f ',
    'So1111111111111111\u200d11111111111111111111111112', 'player\u200c-ab12', '\u3164',
  ]) {
    assert.deepEqual(await answers(await game(name)), ['none', 'none', 'none'], JSON.stringify(name));
  }
});

test('a draft says nothing to anybody', async () => {
  const res = await fetch(`${s.appOrigin}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"Maker"}' });
  const { token, user } = await res.json() as any;
  const g = await game('Maker', false, user.id);
  assert.equal((await get(`games/${g.id}`)).status, 404);
  assert.equal((await get(`play/${g.slug}`)).status, 404);
  for (const url of [`games/${g.id}`, `play/${g.slug}`]) {
    const own = await get(url, token);
    assert.equal(own.status, 200);
    assert.ok(!('by' in own.body));
  }
  assert.ok(!(await get('games')).body.some((x: any) => x.id === g.id));
});

test('names are cleaned', async () => {
  assert.equal(publicName('  Ada\u202e \n\t Love\u0000lace\u2069 '), 'Ada Love lace');
  assert.equal([...publicName('🙂'.repeat(40))!].length, 32);
  assert.equal(publicName('<script>x</script>'), '<script>x</script>'); // text: the page escapes it
  assert.equal(publicName(42), undefined);
  assert.deepEqual(await answers(await game('<b>\u202eBo</b>')), ['<b>Bo</b>', '<b>Bo</b>', '<b>Bo</b>']);
});

test('a broken profile file still returns the list', async () => {
  const g = await game(null, true, 'broken');
  await mkdir(path.join(tmp, 'players'), { recursive: true });
  await writeFile(path.join(tmp, 'players', `${createHash('sha256').update('broken').digest('hex').slice(0, 32)}.json`), '{not json');
  assert.deepEqual(await answers(g), ['none', 'none', 'none']);
});

test('names() gives only the names that may be shown, a few reads at a time', async () => {
  let busy = 0, most = 0, reads = 0;
  const creators = creatorNames(async (id) => {
    reads++;
    most = Math.max(most, ++busy);
    await new Promise((r) => setTimeout(r, 2));
    busy--;
    if (id === 'broken') throw new Error('disk');
    return { name: id === 'auto' ? 'player-ab12' : id === 'mail' ? 'a@b.co' : `Name ${id}` };
  });
  const ids = ['auto', 'mail', 'broken', ...Array.from({ length: 20 }, (_, i) => `n${i}`)];
  const found = await creators.names([...ids, 'n0', 'n1']);
  assert.equal(reads, ids.length);
  assert.ok(most > 1 && most <= 8, `${most} reads at once`);
  assert.deepEqual([...found.keys()].sort(), ids.slice(3).sort());
  assert.equal(found.get('n3'), 'Name n3');
});

test('more owners than are kept do not push each other out', async () => {
  let reads = 0;
  const creators = creatorNames(async () => { reads++; return null; }, () => 0);
  const ids = Array.from({ length: 10_050 }, (_, i) => `k${i}`);
  await creators.names(ids);
  reads = 0;
  await creators.names(ids);
  assert.equal(reads, 50);
});

test('a search finds a published game by the public name of its maker, and by no other', async () => {
  const shown = await game('Dusk Heron 56');
  await game('dusk@example.com');
  await game('player-zz99');
  await game('Dusk Draft', false);
  await store.setDetails((await game('Dusk Quiet')).id, { unlisted: true });
  const found = async (q: string) => (await get(`games?q=${encodeURIComponent(q)}`)).body.map((x: any) => x.id);
  assert.deepEqual(await found('dusk'), [shown.id]);
  for (const q of ['example.com', 'zz99', 'owner']) assert.deepEqual(await found(q), [], q);
});

test('each owner is read once, a few at a time, and again after a minute', async () => {
  let time = 0, busy = 0, most = 0;
  const reads: string[] = [];
  const creators = creatorNames(async (id) => {
    reads.push(id);
    most = Math.max(most, ++busy);
    await new Promise((r) => setTimeout(r, 2));
    busy--;
    return { name: `Name ${id}` };
  }, () => time);
  const g = (ownerId: string, live: number | null = 1) => ({ id: ownerId, ownerId, live, title: 'T', createdAt: 0, draft: 1 });
  const out = await creators.credit([g('a'), g('a'), g('draft', null)]);
  assert.deepEqual(out.map((x) => x.by), ['Name a', 'Name a', undefined]);
  assert.deepEqual(reads, ['a']);
  await creators.credit(Array.from({ length: 30 }, (_, i) => g(`m${i}`)));
  assert.ok(most > 1 && most <= 8, `${most} reads at once`);
  time = 59_000;
  await creators.of('a');
  assert.equal(reads.filter((id) => id === 'a').length, 1);
  time = 61_000;
  await creators.of('a');
  assert.equal(reads.filter((id) => id === 'a').length, 2);
  const failing = creatorNames(async () => { throw new Error('disk'); });
  assert.equal(await failing.of('a'), undefined);
});
