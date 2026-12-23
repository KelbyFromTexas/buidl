import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  createMemoryStorage, createSaveService, validateSnapshot, createLocalIdentity,
  createScopedService, createJobService, createAssetManifest, validateAssetManifest,
} from '../portable/services/index.mjs';
import { createFileStorage } from '../portable/services/file-storage.mjs';

const snapshot = () => ({
  version: 1, tick: 120, tickHz: 60, rngState: 411, schemaVersions: { transform: 1, beacon: 1 },
  entities: [
    { id: 'p1', components: { transform: { position: [0, 0, 0] }, player: { active: true } } },
    { id: 'p2', components: { transform: { position: [4, 0, 0] }, player: { active: true } } },
    { id: 'beacon', components: { beacon: { charge: 82, unlocked: false, contributors: ['p1', 'p2'] } } },
  ],
  metadata: { label: 'co-op', extras: [null, true, { unchanged: 'keep me' }] },
});
const nextTurn = () => new Promise<void>(resolve => setImmediate(resolve));
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };

test('room and player snapshots preserve core metadata and survive save service replacement', async () => {
  const storage = createMemoryStorage();
  const saves = createSaveService({ storage });
  assert.equal(await saves.loadRoom('test-room'), null);
  const state = snapshot();
  const saved = await saves.saveRoom('test-room', state, { expectedRevision: null });
  assert.equal(saved.revision, 1);
  state.entities[2].components.beacon!.charge = 100;
  // Mutating either the request or response does not mutate the stored record.
  saved.snapshot.metadata!.extras.push('not saved');
  const replacement = createSaveService({ storage });
  const loaded = (await replacement.loadRoom('test-room'))!;
  assert.deepEqual(loaded.snapshot, snapshot());
  const next = await replacement.saveRoom('test-room', state, { expectedRevision: loaded.revision });
  assert.equal(next.revision, 2);
  await assert.rejects(replacement.saveRoom('test-room', state, { expectedRevision: 1 }), { code: 'revision_conflict' });
  await replacement.savePlayer('p1', 'test-room', snapshot(), { expectedRevision: null });
  assert.equal(await replacement.loadPlayer('p2', 'test-room'), null);
  assert.equal(await replacement.loadPlayer('p1', 'another-room'), null);
  assert.equal((await replacement.loadRoom('test-room'))!.revision, 2);
  assert.equal((await replacement.loadPlayer('p1', 'test-room'))!.revision, 1);
});

test('save validation rejects unportable values, bad envelopes, duplicates and oversized data', async () => {
  assert.throws(() => validateSnapshot({ ...snapshot(), version: 2 }), { code: 'invalid_snapshot' });
  assert.throws(() => validateSnapshot({ ...snapshot(), tick: -1 }), { code: 'invalid_snapshot' });
  assert.throws(() => validateSnapshot({ ...snapshot(), entities: [{ id: 'a', components: {} }, { id: 'a', components: {} }] }), { code: 'invalid_snapshot' });
  assert.throws(() => validateSnapshot({ ...snapshot(), bad: Infinity }), { code: 'invalid_json' });
  assert.throws(() => validateSnapshot({ ...snapshot(), bad: undefined }), { code: 'invalid_json' });
  const cyclic: any = { ...snapshot() }; cyclic.cyclic = cyclic;
  assert.throws(() => validateSnapshot(cyclic), { code: 'invalid_json' });
  const accessor = { ...snapshot(), get bad() { throw new Error('must not run'); } };
  assert.throws(() => validateSnapshot(accessor), { code: 'invalid_json' });
  assert.throws(() => validateSnapshot(snapshot(), { maxEntities: 2 }), { code: 'size_limit' });
  assert.throws(() => validateSnapshot({ ...snapshot(), extra: '😀'.repeat(1000) }, { maxBytes: 2048 }), { code: 'size_limit' });
  const saves = createSaveService({ storage: createMemoryStorage(), limits: { roomBytes: 2048, playerBytes: 100 } });
  await saves.saveRoom('r', snapshot(), { expectedRevision: null });
  await assert.rejects(saves.savePlayer('p1', 'r', snapshot(), { expectedRevision: null }), { code: 'size_limit' });
  await assert.rejects(saves.saveRoom('../secrets', snapshot(), { expectedRevision: null }), { code: 'invalid_id' });
});

test('memory storage is bounded and requires explicit compare-and-set revision', async () => {
  const storage = createMemoryStorage({ maxKeys: 1, maxValueBytes: 8 });
  await assert.rejects(storage.set('one', 'x'), { code: 'invalid_revision' });
  await storage.set('one', 'ok', { expectedRevision: null });
  await assert.rejects(storage.set('one', '😀😀😀', { expectedRevision: 1 }), { code: 'size_limit' });
  await assert.rejects(storage.set('two', 'ok', { expectedRevision: null }), { code: 'storage_full' });
  const writes = await Promise.allSettled([
    storage.set('one', 'a', { expectedRevision: 1 }), storage.set('one', 'b', { expectedRevision: 1 }),
  ]);
  assert.equal(writes.filter(w => w.status === 'fulfilled').length, 1);
  assert.equal((await storage.get('one'))!.revision, 2);
});

test('atomic local file adapter reopens persisted snapshots and rejects concurrent stale writes', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'portable-saves-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const first = createSaveService({ storage: createFileStorage(directory, { maxKeys: 2 }) });
  const second = createSaveService({ storage: createFileStorage(directory, { maxKeys: 2 }) });
  await first.saveRoom('r', snapshot(), { expectedRevision: null });
  assert.deepEqual((await second.loadRoom('r'))!.snapshot, snapshot());
  const after = snapshot(); after.tick++;
  const results = await Promise.allSettled([
    first.saveRoom('r', after, { expectedRevision: 1 }), second.saveRoom('r', after, { expectedRevision: 1 }),
  ]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  const reopened = createSaveService({ storage: createFileStorage(directory, { maxKeys: 2 }) });
  assert.deepEqual(await reopened.loadRoom('r'), { revision: 2, snapshot: after });
  await reopened.savePlayer('p1', 'r', snapshot(), { expectedRevision: null });
  await assert.rejects(reopened.savePlayer('p2', 'r', snapshot(), { expectedRevision: null }), { code: 'storage_full' });
  assert.equal((await readdir(directory)).length, 2);
});

test('mock identity and service catalog allow only explicitly entitled local players', async () => {
  const identity = createLocalIdentity([
    { id: 'p1', name: 'First', entitlements: ['preview'] }, { id: 'p2', name: 'Second', entitlements: [] },
  ]);
  assert.equal(identity.mode, 'local-demo');
  assert.equal(identity.hasEntitlement('p1', 'preview'), true);
  assert.equal(identity.hasEntitlement('p2', 'preview'), false);
  let runs = 0;
  const service = createScopedService({ identity, operations: {
    preview: { entitlement: 'preview', handle: async ({ player }, input) => { runs++; return { player: player.id, input }; } },
  } });
  assert.deepEqual(await service.call('p1', 'preview', { type: 'beacon' }), { player: 'p1', input: { type: 'beacon' } });
  await assert.rejects(service.call('p2', 'preview', {}), { code: 'not_entitled' });
  await assert.rejects(service.call('missing', 'preview', {}), { code: 'unknown_player' });
  await assert.rejects(service.call('p1', 'other', {}), { code: 'unknown_operation' });
  const abort = new AbortController(); abort.abort();
  await assert.rejects(service.call('p1', 'preview', {}, { signal: abort.signal }));
  assert.equal(runs, 1);
});

test('job retries deduplicate across running and completed state and cannot observe another player', async () => {
  let runs = 0;
  const gate = deferred();
  const service = createJobService({ run: async ({ ownerId }, input) => { runs++; await gate.promise; return { ownerId, input }; } });
  const request = { ownerId: 'p1', roomId: 'r', operation: 'preview', idempotencyKey: 'k1', input: { a: 1, b: 2 } };
  const a = service.submit(request);
  const b = service.submit({ ...request, input: { b: 2, a: 1 } });
  assert.equal(a.id, b.id);
  await nextTurn();
  assert.equal(service.get('p1', a.id)!.status, 'running');
  assert.equal(service.get('p2', a.id), null);
  assert.equal(service.cancel('p2', a.id), null);
  assert.throws(() => service.submit({ ...request, input: { a: 2 } }), { code: 'idempotency_conflict' });
  gate.resolve();
  const completed = (await service.wait('p1', a.id))!;
  assert.equal(completed.status, 'succeeded');
  assert.deepEqual(completed.result, { ownerId: 'p1', input: { a: 1, b: 2 } });
  completed.result!.input.a = 100;
  assert.equal(service.submit(request).result!.input.a, 1);
  assert.equal(service.cancel('p1', a.id)!.status, 'succeeded');
  assert.equal(runs, 1);
  service.close();
});

test('cancelled jobs do not complete, and an occupied slot is not reused until the handler exits', async () => {
  const gate = deferred();
  const calls: string[] = [];
  const service = createJobService({ concurrency: 1, run: async ({ operation }) => {
    calls.push(operation);
    if (operation === 'slow') await gate.promise; // Uncooperative stand-in; cancellation must not release slot early.
    return { ok: true };
  } });
  const submit = (operation: string) => service.submit({ ownerId: 'p1', operation, idempotencyKey: operation, input: null });
  const slow = submit('slow'), queued = submit('queued'), next = submit('next');
  await nextTurn();
  assert.deepEqual(calls, ['slow']);
  assert.equal(service.cancel('p1', queued.id)!.status, 'cancelled');
  assert.equal(service.cancel('p1', slow.id)!.status, 'cancelled');
  assert.equal((await service.wait('p1', slow.id))!.status, 'cancelled');
  await nextTurn();
  assert.deepEqual(calls, ['slow']);
  gate.resolve();
  assert.equal((await service.wait('p1', next.id))!.status, 'succeeded');
  assert.deepEqual(calls, ['slow', 'next']);
  assert.equal(service.get('p1', slow.id)!.result, null);
  service.close();
});

test('job bound prevents unbounded retention and failure details stay local', async () => {
  const jobs = createJobService({ maxJobs: 1, run: async () => { throw new Error('private mock failure'); } });
  const request = { ownerId: 'p1', operation: 'render', idempotencyKey: 'one', input: {} };
  const job = jobs.submit(request);
  assert.deepEqual(await jobs.wait('p1', job.id), { id: job.id, ownerId: 'p1', roomId: null, operation: 'render', status: 'failed', result: null, error: 'job_failed' });
  assert.equal(jobs.submit(request).status, 'failed'); // same key stays terminal, not re-executed
  assert.throws(() => jobs.submit({ ...request, idempotencyKey: 'two' }), { code: 'job_limit' });
  jobs.close();
});

test('asset manifest is deterministic, content-addressed and bounded', async () => {
  const manifest = createAssetManifest({ maxAssets: 3, maxAssetBytes: 8, maxTotalBytes: 4 });
  const bytes = new TextEncoder().encode('abc');
  const first = await manifest.add({ name: 'beacon.glb', mime: 'model/gltf-binary', bytes });
  assert.equal(first.id, 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const alias = await manifest.add({ name: 'other.glb', mime: 'model/gltf-binary', bytes });
  assert.equal(alias.id, first.id);
  assert.equal(manifest.snapshot().uniqueContentBytes, 3);
  assert.deepEqual(await manifest.add({ name: 'beacon.glb', mime: 'model/gltf-binary', bytes }), first);
  await assert.rejects(manifest.add({ name: 'beacon.glb', mime: 'model/gltf-binary', bytes: new Uint8Array([1]) }), { code: 'asset_conflict' });
  await assert.rejects(manifest.add({ name: 'big.glb', mime: 'model/gltf-binary', bytes: new Uint8Array([1,2]) }), { code: 'size_limit' });
  await assert.rejects(manifest.add({ name: 'bad.html', mime: 'text/html', bytes }), { code: 'invalid_asset' });
  assert.deepEqual(validateAssetManifest(manifest.snapshot()), manifest.snapshot());
  assert.deepEqual(createAssetManifest({ initial: manifest.snapshot() }).get('beacon.glb'), first);
});
