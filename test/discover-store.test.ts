// New links end on a whole word, "Newest" means first published, and search finds a kind of game.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { noDiscoveryFilters } from '../sdk/discovery.ts';
import * as store from '../server/store.ts';

let dir: string;
const prior = process.env.DATA_DIR;
before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'genie-discover-'));
  process.env.DATA_DIR = dir;
});
after(async () => {
  if (prior === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = prior;
  await rm(dir, { recursive: true, force: true });
});

const draft = (title: string) => store.createGame({ ownerId: 'o', title, template: 'blank' });
const read = async (id: string) => (await store.getGame(id))!;
const release = async (title: string) => {
  const g = await draft(title);
  await store.publish(g.id);
  return read(g.id);
};
const ids = async (q: string, sort?: string, filters = noDiscoveryFilters) => (await store.discover(q, sort, filters)).map((g) => g.id);
const tick = () => new Promise((r) => setTimeout(r, 5));

test('a long title is cut at a word and does not end on a filler word', async () => {
  const cases: [string, string][] = [
    ['Dragon riders of the floating islands forever', 'dragon-riders-of-the-floating'],
    ['Penguins sliding down enormous hills of snow', 'penguins-sliding-down-enormous-hills'],
    ['abcde fghij klmno pqrst uvwxy z12345', 'abcde-fghij-klmno-pqrst-uvwxy-z12345'], // exactly 36
    ['abcde fghij klmno pqrst uvwxy z123456', 'abcde-fghij-klmno-pqrst-uvwxy'], // 37
    ['fghij abcde klmno pqrst uvwxy z12345 more', 'fghij-abcde-klmno-pqrst-uvwxy-z12345'],
    ['a'.repeat(50), 'a'.repeat(36)],
    ['Castle of the', 'castle'],
    ['The Of And', 'the'],
  ];
  for (const [title, slug] of cases) assert.equal((await release(title)).slug, slug, title);
  const short = await release('Of a');
  assert.equal(short.slug, `game-${short.id}`);
});

test('games with one long title all get valid, different links', async () => {
  const slugs: string[] = [];
  for (let i = 0; i < 10; i++) slugs.push((await release('Twin lantern keepers in the deepest cavern')).slug!);
  assert.equal(new Set(slugs).size, 10);
  assert.equal(slugs[0], 'twin-lantern-keepers-in-the-deepest');
  assert.equal(slugs[9], `${slugs[0]}-10`);
  for (const s of slugs) assert.match(s, /^(?=.{3,40}$)[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test('a link a game already has is kept', async () => {
  const g = await draft('Renamed later');
  const long = 'a-link-chosen-by-hand-on-the'; // neither cut nor trimmed
  await store.setDetails(g.id, { slug: long });
  await store.publish(g.id);
  await store.setDetails(g.id, { title: 'Something else' });
  await store.unpublish(g.id);
  await store.publish(g.id);
  assert.equal((await read(g.id)).slug, long);
});

test('newest is the first publish, and publishing again keeps the place', async () => {
  const old = await draft('Order slow');
  await tick();
  const quick = await release('Order quick');
  await tick();
  assert.equal((await read(old.id)).publishedAt, undefined);
  await store.publish(old.id);
  assert.deepEqual(await ids('order'), [old.id, quick.id]);
  const first = (await read(quick.id)).publishedAt;
  await tick();
  await store.unpublish(quick.id);
  await store.publish(quick.id);
  await store.publish(quick.id, 1);
  assert.equal((await read(quick.id)).publishedAt, first);
  assert.deepEqual(await ids('order'), [old.id, quick.id]);
  await store.deleteGame(quick.id);
  assert.equal((await store.restoreGame(quick.id, 'o')).publishedAt, first);
  const copy = await store.createGame({ ownerId: 'o', title: 'Order copy', remixOf: quick.id });
  assert.equal(copy.publishedAt, undefined);
  await tick();
  await store.publish(copy.id);
  assert.deepEqual(await ids('order'), [copy.id, old.id, quick.id]);
  assert.deepEqual(await ids('order', 'top'), [copy.id, old.id, quick.id], 'equal likes fall back to newest');
  assert.deepEqual((await store.listGames({ ownerId: 'o', published: true })).filter((g) => g.title.startsWith('Order')).map((g) => g.id),
    [copy.id, quick.id, old.id], "a creator's own list is still by the day made");
});

test('a game from before the publish time was noted counts from the day it was made', async () => {
  const legacy = async (title: string) => {
    const g = await release(title);
    const file = path.join(dir, 'games', g.id, 'game.json');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    delete saved.publishedAt;
    await writeFile(file, JSON.stringify(saved));
    await store.setDraft(g.id, 1); // saves again, so the index sees the old record
    return read(g.id);
  };
  const a = await legacy('Vintage one');
  await tick();
  const b = await legacy('Vintage two');
  await tick();
  const c = await release('Vintage new');

  // offline since before this change, with no picture: having been played shows it was out
  const d = await legacy('Old favourite');
  await store.countPlay(d.id);
  const saved = path.join(dir, 'games', d.id, 'game.json');
  await writeFile(saved, JSON.stringify({ ...JSON.parse(await readFile(saved, 'utf8')), live: null }));
  await store.publish(d.id);
  assert.equal((await read(d.id)).publishedAt, d.createdAt);

  assert.equal(a.publishedAt, undefined);
  assert.deepEqual(await ids('vintage'), [c.id, b.id, a.id]);

  await store.publish(a.id); // an update
  assert.equal((await read(a.id)).publishedAt, undefined);
  await store.unpublish(a.id);
  await store.publish(a.id);
  assert.deepEqual(await ids('vintage'), [c.id, b.id, a.id]);

  // taken offline before this change: its cover shows it was out
  await store.setCover(b.id, 1, Buffer.from('png'));
  const file = path.join(dir, 'games', b.id, 'game.json');
  await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), live: null }));
  await store.publish(b.id);
  assert.equal((await read(b.id)).publishedAt, b.createdAt);
});

test('search finds a kind of game, across title and category, without case or accents', async () => {
  const car = await release('Neon Drift');
  await store.setDetails(car.id, { discovery: { genre: 'racing', modes: ['coop', 'versus'], style: '3d' } });
  await tick();
  const hero = await release('Éclair Quést');
  await store.setDetails(hero.id, { discovery: { genre: 'rpg', modes: ['solo'], style: 'interface' }, blurb: 'Crème brûlée' });
  await tick();
  const plain = await release('Plain neon');
  for (const q of ['racing', 'RACING', 'rácing', 'co-op', 'coop', 'competitive', 'versus', '3d', 'racing neon']) assert.deepEqual(await ids(q), [car.id], q);
  for (const q of ['role-playing', 'rpg', 'interface', 'text', 'solo', 'eclair quest', 'creme brulee', 'ÉCLAIR role']) assert.deepEqual(await ids(q), [hero.id], q);
  assert.deepEqual(await ids('neon'), [car.id, plain.id], 'a title that starts with the word comes before a newer one that only has it');
  assert.deepEqual(await ids('racing eclair'), [], 'every word must match');
  assert.deepEqual(await ids('neon', 'new', { ...noDiscoveryFilters, genre: 'racing' }), [car.id]);
  assert.deepEqual(await ids('racing', 'new', { ...noDiscoveryFilters, style: '2d' }), []);
});

test("search finds the maker's name, alone or with words from the game", async () => {
  const race = await release('Harbour race');
  const other = await store.createGame({ ownerId: 'p', title: 'Harbour walk', template: 'blank' });
  await store.publish(other.id);
  const makers = new Map([['o', 'Dúsk Héron 56']]);
  const found = async (q: string, m?: Map<string, string>) => (await store.discover(q, 'new', noDiscoveryFilters, new Map(), m)).map((g) => g.id);
  const [drift] = await store.discover('neon drift'); // a racing game by the same maker
  assert.deepEqual(await found('dusk heron harbour race', makers), [race.id]);
  for (const q of ['DÚSK race', 'heron 56 race']) assert.deepEqual(await found(q, makers), [race.id, drift!.id], q);
  assert.deepEqual(await found('harbour', makers), [other.id, race.id]);
  assert.deepEqual(await found('dusk walk', makers), [], 'every word must match the same game');
  assert.deepEqual(await found('dusk'), [], 'no names given');
});

test('the list still stops at 100', async () => {
  for (let i = 0; i < 101; i++) await release(`Crowd ${i}`);
  const hits = await store.discover('crowd');
  assert.equal(hits.length, 100);
  assert.ok(!hits.some((g) => g.title === 'Crowd 0'));
});

const find = async (q: string, sort = 'new', playing = new Map<string, number>(), makers = new Map<string, string>()) =>
  (await store.discover(q, sort, noDiscoveryFilters, playing, makers)).map((g) => g.title);
const made = async (title: string, details: Parameters<typeof store.setDetails>[1] = {}, ownerId = 'o') => {
  const g = await store.createGame({ ownerId, title, template: 'blank' });
  await store.setDetails(g.id, details);
  await store.publish(g.id);
  await tick();
  return g.id;
};
/** Each test below has its own folder, so that its lists can be compared whole. */
const fresh = async (t: { after(f: () => Promise<void>): void }) => {
  const own = await mkdtemp(path.join(os.tmpdir(), 'genie-search-'));
  process.env.DATA_DIR = own;
  t.after(async () => { process.env.DATA_DIR = dir; await rm(own, { recursive: true, force: true }); });
};

test('filler words, plurals, other words for a kind and punctuation', async (t) => {
  await fresh(t);
  await made('Sunset Sprint', { discovery: { genre: 'racing' } });
  await made('Tiny car derby');
  await made('Puppy park');
  await made('Bos the ox');
  await made('Boss arena', { blurb: 'A shooter' });
  await made('Farm friends', { discovery: { modes: ['coop'] } });
  await made('Sky hops', { discovery: { genre: 'platformer' } });
  for (const q of ['racing game', 'the racing game', 'a game of racing', 'race', 'racers', 'driving', '"racing"', 'racing, games!']) assert.deepEqual(await find(q), ['Sunset Sprint'], q);
  assert.deepEqual(await find('cars'), ['Tiny car derby']);
  assert.deepEqual(await find('puppies'), ['Puppy park']);
  assert.deepEqual(await find('boss'), ['Boss arena']);
  for (const q of ['fps', 'shooting game']) assert.deepEqual(await find(q), ['Boss arena'], q);
  for (const q of ['obby', 'parkour']) assert.deepEqual(await find(q), ['Sky hops'], q);
  for (const q of ['coop', 'co-op', 'co op', 'Co-Op games']) assert.deepEqual(await find(q), ['Farm friends'], q);
  assert.deepEqual(await find('racing puppies'), [], 'every word must match');
});

test('accents, other alphabets, pictures and nothing but punctuation', async (t) => {
  await fresh(t);
  await made('Éclair rush');
  await made('Космические гонки');
  await made('ねこのぼうけん');
  await made('Frog 🐸 pond');
  await made('Bob’s barn');
  const everything = await find('');
  assert.equal(everything.length, 5);
  assert.deepEqual(await find('   '), everything);
  assert.deepEqual(await find('ECLAIR'), ['Éclair rush']);
  assert.deepEqual(await find('гонки'), ['Космические гонки']);
  assert.deepEqual(await find('ぼうけん'), ['ねこのぼうけん']);
  assert.deepEqual(await find('🐸'), ['Frog 🐸 pond']);
  assert.deepEqual(await find("bob's"), ['Bob’s barn']);
  for (const q of ['!!!', '?', '""', '-', '🦄']) assert.deepEqual(await find(q), [], q);
});

test('a title of filler words is still found, and the exact title comes first', async (t) => {
  await fresh(t);
  await made('The Game');
  await made('In the End');
  await made('The Game of the year');
  await made('Weekend');
  assert.deepEqual(await find('The Game'), ['The Game', 'The Game of the year']);
  assert.deepEqual(await find('in the end'), ['In the End', 'Weekend']);
  assert.deepEqual(await find('game'), ['The Game of the year', 'The Game']);
  assert.deepEqual(await find('by'), [], 'the word "by" alone is looked for as it is');
});

test('the best match comes first whatever the order, and the chosen order holds within it', async (t) => {
  await fresh(t);
  await made('Comet');
  await made('Comet chase');
  await made('Red comet');
  await made('Supercomet');
  const told = await made('Night sky', { blurb: 'Catch a comet' });
  const want = ['Comet', 'Comet chase', 'Red comet', 'Supercomet', 'Night sky'];
  await store.like(told, 'a', true);
  for (const sort of ['new', 'top', 'playing']) assert.deepEqual(await find('comet', sort, new Map([[told, 9]])), want, sort);
  await made('Blue comet');
  assert.deepEqual((await find('comet')).slice(2, 4), ['Blue comet', 'Red comet'], 'newest first within a rank');
});

test('an exact name is not lost among more than 100 newer matches', async (t) => {
  await fresh(t);
  await made('Orbit');
  for (let i = 0; i < 150; i++) await release(`Big orbit ${i}`);
  for (const sort of ['new', 'top', 'playing']) {
    const hits = await find('orbit', sort);
    assert.equal(hits.length, 100);
    assert.equal(hits[0], 'Orbit', sort);
  }
});

test('"by" and a name finds that maker\'s games before descriptions that mention it', async (t) => {
  await fresh(t);
  const makers = new Map([['d', 'Dusk Heron 56']]);
  await made('Lantern', {}, 'd');
  await made('Stars', { blurb: 'Made at dusk, with a heron' });
  for (const q of ['by dusk', 'by Dusk Heron', 'By "Dusk Heron"']) assert.deepEqual(await find(q, 'new', new Map(), makers), ['Lantern', 'Stars'], q);
  assert.deepEqual(await find('dusk', 'new', new Map(), makers), ['Stars', 'Lantern'], 'without "by", newest first');
});

test('unlisted, unpublished and deleted games are never found', async (t) => {
  await fresh(t);
  const makers = new Map([['d', 'Dusk Heron']]);
  const details = { discovery: { genre: 'racing' as const } };
  await made('Secret cars', { ...details, unlisted: true }, 'd');
  await store.unpublish(await made('Secret cars', details, 'd'));
  await store.deleteGame(await made('Secret cars', details, 'd'));
  await store.createGame({ ownerId: 'd', title: 'Secret cars', template: 'blank' });
  for (const q of ['', 'Secret cars', 'secret', 'car', 'racing game', 'race', 'by Dusk Heron']) assert.deepEqual(await find(q, 'new', new Map(), makers), [], q);
});

test('a plural finds the singular only as a whole word, and whole words come first', async (t) => {
  await fresh(t);
  await made('Car Park Puzzle');
  await made('Card Castle');
  await made('Racing game where cats drive tiny cars', { discovery: { genre: 'racing' } });
  await made('Scary Forest', { blurb: 'A cartoon wood' });
  assert.deepEqual(await find('cars'), ['Racing game where cats drive tiny cars', 'Car Park Puzzle']);
  assert.deepEqual(await find('car'), ['Car Park Puzzle', 'Card Castle', 'Racing game where cats drive tiny cars', 'Scary Forest']);
  assert.deepEqual(await find('racing games'), ['Racing game where cats drive tiny cars']);
  assert.deepEqual(await find('races'), ['Racing game where cats drive tiny cars']);
});

test('hyphens, possessives and "ies" count as whole words, also for a maker', async (t) => {
  await fresh(t);
  const makers = new Map([['d', 'Dusk Heron']]);
  await made('car-park');
  await made("My car's race");
  await made('Old cars’ home');
  await made('Cartoon', { blurb: 'Scary cards' });
  await made('Cat Island');
  await made('cats drive');
  await made('Puppy school');
  await made('Puppyish');
  await made('Lantern', {}, 'd');
  assert.deepEqual((await find('cars')).sort(), ['My car\'s race', 'Old cars’ home', 'car-park']);
  assert.deepEqual(await find('cats'), ['cats drive', 'Cat Island']);
  assert.deepEqual(await find('puppies'), ['Puppy school']);
  assert.deepEqual(await find('by herons', 'new', new Map(), makers), ['Lantern']);
  assert.deepEqual(await find('by dusks', 'new', new Map(), makers), ['Lantern']);
});

test('a word the title only begins with comes after a whole word, before a later word start', async (t) => {
  await fresh(t);
  await made('Red car');
  await made('Big cart');
  await made('Cartoon town');
  assert.deepEqual(await find('car'), ['Red car', 'Cartoon town', 'Big cart']);
  assert.deepEqual(await find('cart'), ['Big cart', 'Cartoon town']);
});
