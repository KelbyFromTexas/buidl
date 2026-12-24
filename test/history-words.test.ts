// History says which starter or game a version came from, without rewriting old notes or giving away a private title.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startServers } from '../server/app.ts';
import * as builders from '../server/builders.ts';
import { closeGameData } from '../server/game-data.ts';
import * as store from '../server/store.ts';

const previous = process.env.DATA_DIR;
let tmp: string;
let s: Awaited<ReturnType<typeof startServers>>;

before(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'buidl-history-'));
  process.env.DATA_DIR = tmp;
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => null, privyAppId: '', privyKey: '', chain: { networks: [], sponsor: false }, writesPerMinute: 10_000 });
});
after(async () => {
  await s?.close();
  closeGameData(tmp);
  if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
  if (tmp) await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

type Person = { token: string; user: { id: string; name: string } };
async function guest(name: string): Promise<Person> {
  const res = await fetch(`${s.appOrigin}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  return await res.json() as Person;
}
async function ask(url: string, who: Person, body?: unknown) {
  const res = await fetch(`${s.appOrigin}/api/${url}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${who.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(res.ok, `${url} ${res.status}`);
  return await res.json() as any;
}
/** The first note, as History and the release panel give it. */
async function told(id: string, who: Person): Promise<string> {
  const note = (await ask(`games/${id}/versions`, who))[0].note;
  assert.equal((await ask(`games/${id}/quality`, who)).note, note);
  return note;
}
const versionsFile = (id: string) => path.join(tmp, 'games', id, 'versions.json');
/** Makes the first note the way it was once stored. */
async function store1(id: string, note: string): Promise<string> {
  const versions = JSON.parse(await readFile(versionsFile(id), 'utf8'));
  versions[0].note = note;
  const text = JSON.stringify(versions);
  await writeFile(versionsFile(id), text);
  return text;
}
async function join(gameId: string, owner: Person, who: Person) {
  const game = (await store.getGame(gameId))!;
  const { invite } = await builders.invite(game, owner.user);
  await builders.join(game, who.user, invite);
}
const stored = async (id: string) => (await store.listVersions(id))[0]!.note;

test('a new game names its starter, and an old note is told the same way without being rewritten', async () => {
  const ann = await guest('Ann');
  const title = (await store.listTemplates()).find((t) => t.name === 'blank')!.title;
  const g = await ask('games', ann, { title: 'Mine', template: 'blank' });
  assert.equal(await stored(g.id), `Started from ${title}`);
  assert.equal(await told(g.id, ann), `Started from ${title}`);
  const old = await store1(g.id, 'Started from blank');
  assert.equal(await told(g.id, ann), `Started from ${title}`);
  assert.equal(await readFile(versionsFile(g.id), 'utf8'), old);
  for (const other of ['Started from scratch', 'Started from blank today', `Remixed from ${g.id}`]) {
    await store1(g.id, other);
    assert.equal(await told(g.id, ann), other);
  }
});

test('a remix names its source, and a private title reaches only its owner', async () => {
  const ann = await guest('Ann'), bob = await guest('Bob'), cat = await guest('Cat');
  const source = await ask('games', ann, { title: 'Lantern Cove', template: 'blank' });
  await store.publish(source.id);
  await store.setRemixAllowed(source.id, source.ownerId, true);
  const copy = await ask(`games/${source.id}/remix`, bob, {});
  assert.equal(await stored(copy.id), 'Remixed from Lantern Cove');
  assert.equal(await told(copy.id, bob), 'Remixed from Lantern Cove');

  const old = await store1(copy.id, `Remixed from ${source.id}`);
  await store.setDetails(source.id, { title: 'Lantern Bay' });
  assert.equal(await told(copy.id, bob), 'Remixed from Lantern Bay');
  await store.unpublish(source.id);
  await join(copy.id, bob, cat);
  for (const who of [bob, cat]) assert.equal(await told(copy.id, who), 'Remixed from another game');
  assert.equal(await readFile(versionsFile(copy.id), 'utf8'), old);

  // her own private game: she sees its title, somebody building the copy does not
  const own = await ask(`games/${source.id}/remix`, ann, {});
  assert.equal(await stored(own.id), 'Remixed from another game of yours');
  await join(own.id, ann, cat);
  await store1(own.id, `Remixed from ${source.id}`);
  assert.equal(await told(own.id, ann), 'Remixed from Lantern Bay');
  assert.equal(await told(own.id, cat), 'Remixed from another game');

  await store.deleteGame(source.id);
  assert.equal(await told(copy.id, bob), 'Remixed from another game');
});
