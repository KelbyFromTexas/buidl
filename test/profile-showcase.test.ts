import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProfileShowcase } from '../server/social/profile-showcase.ts';
import * as store from '../server/store.ts';
import { HttpError } from '../server/errors.ts';

const owner = 'g_showcase_owner', stranger = 'g_showcase_stranger';
const status = (n: number) => (e: unknown) => e instanceof HttpError && e.status === n;
async function fixture(fn: (f: { db: DatabaseSync; service: ReturnType<typeof createProfileShowcase>; make: (title: string, opts?: { owner?: string; published?: boolean; unlisted?: boolean }) => Promise<store.Game>; directory: string }) => Promise<void>) {
  const directory = await mkdtemp(path.join(tmpdir(), 'pump-showcase-'));
  const previous = process.env.DATA_DIR; process.env.DATA_DIR = directory;
  const db = new DatabaseSync(path.join(directory, 'showcase.sqlite'));
  const service = createProfileShowcase(db);
  const make = async (title: string, opts: { owner?: string; published?: boolean; unlisted?: boolean } = {}) => {
    const game = await store.createGame({ ownerId: opts.owner ?? owner, title, template: 'blank' });
    if (opts.published) await store.publish(game.id);
    if (opts.unlisted) await store.setDetails(game.id, { unlisted: true });
    return (await store.getGame(game.id))!;
  };
  try { await fn({ db, service, make, directory }); }
  finally { db.close(); if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous; await rm(directory, { recursive: true, force: true }); }
}

test('showcase order is private, durable, bounded, and public cards carry only real listed owned games', () => fixture(async ({ db, service, make }) => {
  const [a, b, c, privateDraft, hidden, foreign] = await Promise.all([
    make('Alpha published', { published: true }), make('Bravo published', { published: true }), make('Charlie published', { published: true }),
    make('Secret draft title'), make('Private unlisted title', { published: true, unlisted: true }), make('Another creator game', { owner: stranger, published: true }),
  ]);
  await store.countPlay(a.id); await store.countPlay(a.id); await store.like(a.id, stranger, true);
  const saved = await service.set(owner, { pins: [b.id, a.id] });
  assert.deepEqual(saved.pinned.map(g => g.id), [b.id, a.id]);
  assert.deepEqual(saved.otherProjects?.map(g => g.id).sort(), [privateDraft.id, hidden.id].sort());
  assert.equal(saved.games.find(g => g.id === a.id)?.plays, 2);
  assert.equal(saved.games.find(g => g.id === a.id)?.likes, 1);
  const reopened = createProfileShowcase(db);
  const reordered = await reopened.set(owner, { pins: [a.id, b.id] });
  assert.deepEqual(reordered.pinned.map(g => g.id), [a.id, b.id]);
  const publicView = await service.get(owner, true);
  assert.deepEqual(publicView.pinned.map(g => g.id), [a.id, b.id]);
  assert.deepEqual(publicView.games.map(g => g.id), [a.id, b.id, c.id]);
  assert.equal(publicView.otherProjects, undefined);
  assert.deepEqual(Object.keys(publicView.games[0]!).sort(), ['href', 'id', 'likes', 'plays', 'title']);
  const serialized = JSON.stringify(publicView);
  for (const forbidden of [privateDraft.id, hidden.id, foreign.id, 'Secret draft title', 'Private unlisted title', 'Another creator game', 'ownerId', 'draft', 'packHistory', 'releaseHistory']) assert.ok(!serialized.includes(forbidden), forbidden);
  assert.deepEqual((await service.get(stranger, true)).games.map(g => g.id), [foreign.id]);
  assert.deepEqual((await service.get(stranger, true)).pinned, []);
  assert.deepEqual((await service.set(owner, { pins: [] })).pinned, []);
}));

test('pin writes reject forged IDs, private drafts, unlisted projects, duplicates and oversize lists without changing existing order', () => fixture(async ({ service, make }) => {
  const existing = await make('Keep this', { published: true });
  const privateDraft = await make('Draft');
  const hidden = await make('Hidden', { published: true, unlisted: true });
  const foreign = await make('Not yours', { owner: stranger, published: true });
  const more = await Promise.all(Array.from({ length: 6 }, (_, i) => make(`More ${i}`, { published: true })));
  await service.set(owner, { pins: [existing.id] });
  for (const bad of [null, [], {}, { pins: 'bad' }, { pins: [existing.id, existing.id] }, { pins: ['../secret'] }, { pins: [existing.id], owner: stranger }, { pins: [existing.id, ...more.map(g => g.id)] }]) {
    await assert.rejects(service.set(owner, bad), status(400));
  }
  for (const gameId of [privateDraft.id, hidden.id, foreign.id, 'aaaaaaaaaa']) {
    await assert.rejects(service.set(owner, { pins: [existing.id, gameId] }), status(404));
    assert.deepEqual((await service.get(owner, true)).pinned.map(g => g.id), [existing.id]);
  }
  assert.equal((await service.set(owner, { pins: more.map(g => g.id) })).pinned.length, 6);
}));

test('stale pins are never exposed after visibility changes or deletion and valid ones still render', () => fixture(async ({ service, make }) => {
  const [a, b, c, d] = await Promise.all(['Unlisted later', 'Unpublished later', 'Deleted later', 'Still public'].map(title => make(title, { published: true })));
  await service.set(owner, { pins: [a.id, b.id, c.id, d.id] });
  await store.setDetails(a.id, { unlisted: true });
  await store.unpublish(b.id);
  await store.deleteGame(c.id);
  const current = await service.get(owner, true);
  assert.deepEqual(current.pinned.map(g => g.id), [d.id]);
  assert.deepEqual(current.games.map(g => g.id), [d.id]);
  assert.deepEqual((await service.get(owner, false)).otherProjects?.map(g => g.id).sort(), [a.id, b.id].sort());
  for (const id of [a.id, b.id, c.id]) await assert.rejects(service.set(owner, { pins: [id] }), status(404));
}));

test('a concurrent unlisting cannot commit an invalid pin and every public card is rechecked against the store', () => fixture(async ({ service, make }) => {
  const game = await make('Racing visibility', { published: true });
  const unlist = store.setDetails(game.id, { unlisted: true });
  const save = service.set(owner, { pins: [game.id] });
  await unlist;
  await assert.rejects(save, status(404));
  assert.deepEqual(await service.get(owner, true), { pinned: [], games: [], maxPins: 6 });
}));
