# Portable runtime services (Category E, first slice)

The service entry point, `index.mjs`, is plain JS with no packages or Node-specific imports. It exposes a trusted-host API; games must not be given direct access to the unprojected save data or the service implementation's authority. The optional `file-storage.mjs` adapter is Node-only.

## 21. Versioned room and player saves

```js
import { createMemoryStorage, createSaveService } from './index.mjs';
const saves = createSaveService({ storage: createMemoryStorage() });
const state = {
  version: 1, tick: 120, tickHz: 60, schemaVersions: { beacon: 1 }, rngState: 411,
  entities: [{ id: 'beacon', components: { beacon: { charge: 82, unlocked: false } } }],
};
const first = await saves.saveRoom('beacon-room', state, { expectedRevision: null });
const loaded = await saves.loadRoom('beacon-room');
// Restore the portable core from loaded.snapshot using the game's own registered schemas.
await saves.saveRoom('beacon-room', state, { expectedRevision: loaded.revision });
await saves.savePlayer('p1', 'beacon-room', state, { expectedRevision: null });
```

- `loadRoom(roomId)` and `loadPlayer(playerId, roomId)` return `null` or `{ revision, snapshot }`.
- `saveRoom(roomId, snapshot, { expectedRevision })` and `savePlayer(playerId, roomId, snapshot, { expectedRevision })` return `{ revision, snapshot }`. `null` means create only. Supply the stored revision for an update. Stale writers receive `revision_conflict`; they must reload and resolve the conflict, not blindly overwrite.
- `validateSnapshot(snapshot, bounds?)` checks portable version `1`, tick, entity identities, component objects, finite data-only JSON, depth, node counts and byte size. It preserves other JSON fields, including core tick rate, RNG state and component versions. Component schema interpretation belongs to the portable core. Future snapshot versions must be handled by an explicit core migration before saving; unsupported versions are not guessed.
- Defaults: room 512 KiB / 4,096 entities; player 128 KiB / 1,024 entities. Override `limits.roomBytes`, `limits.roomEntities`, `limits.playerBytes`, `limits.playerEntities` when constructing the save service. These are initial limits for the portable prototype, not production capacity guarantees.

**Privacy note:** player-separated storage keys are not authentication. Use a trusted server to choose the authenticated actor and room, derive the appropriate player state, and project only authorized data to each client. A caller-provided player ID alone is not sufficient authorization.

## 22. Portable storage adapter

Both adapters implement async `get(key)` and `set(key, text, { expectedRevision })` with return shape `{ revision, value }`. `get` is `null` for missing data. The memory adapter is portable and intended for previews/tests; its contents survive a new save-service instance using the same adapter but not a process restart.

```js
import { createFileStorage } from './file-storage.mjs'; // trusted Node host only
const saves = createSaveService({ storage: createFileStorage('./private-save-data') });
```

The file adapter uses immutable text records with hashed filenames, a serialized write path, compare-and-set revisions, same-directory temporary files, flush and atomic rename. It reopens saved snapshots after the host restarts. Default ceilings are 1,024 storage keys and 4 MiB per value. Override `maxKeys` and `maxValueBytes` on either adapter.

**Limit:** use a private directory controlled by one server process. The adapter does not provide multi-process locking, distributed transactions, retention/backup management, cross-host failover, or guaranteed power-loss recovery. Use a production database with transactional compare-and-set and explicit user/room ownership before introducing multiple host processes. No production game data is accessed.

## 23. Local identity and entitlement interface

```js
import { createLocalIdentity, createScopedService } from './index.mjs';
const identity = createLocalIdentity([
  { id: 'p1', name: 'First', entitlements: ['preview'] },
  { id: 'p2', name: 'Second', entitlements: [] },
]);
const service = createScopedService({ identity, operations: {
  preview: { entitlement: 'preview', handle: async ({ player, signal }, input) => {
    signal?.throwIfAborted();
    return { previewedBy: player.id, input };
  } },
} });
await service.call('p1', 'preview', { scene: 'beacon' });
```

The identity directory has `mode: 'local-demo'`, `getPlayer(id)`, and `hasEntitlement(id, name)`. The dispatcher has `mode: 'local-demo'` and `call(playerId, operation, input, { signal }?)`, bounded JSON inputs/results and an explicit operation/entitlement catalog. Handlers are trusted functions passed by the host; the dispatcher provides no generic URL fetch facility.

**Limit:** this is not authentication or a production commerce/authorization service. Actor selection is trusted local test input. No account sign-in, payment, wallet, token signing, live endpoint, or permission-granting connection is implemented. A future adapter should replace the local identity directory with server-verified identities and authoritative entitlements. Game clients must not be allowed to select arbitrary identities or register arbitrary handlers.

## 24. Asynchronous cancellable local jobs

```js
import { createJobService } from './index.mjs';
const jobs = createJobService({
  concurrency: 2,
  run: async ({ ownerId, operation, signal }, input) =>
    service.call(ownerId, operation, input, { signal }),
});
const job = jobs.submit({ ownerId: 'p1', roomId: 'beacon-room', operation: 'preview',
  idempotencyKey: 'preview-v1', input: { scene: 'beacon' } });
const completed = await jobs.wait('p1', job.id);
```

`submit` returns an immediate status view (`queued`, `running`, `succeeded`, `failed`, or `cancelled`). Use `get(ownerId, id)`, `wait(ownerId, id)`, `cancel(ownerId, id)`, and `close()`. Unknown/other-owner IDs return `null`. Same owner+idempotency key+equivalent JSON request returns the same record, including a prior terminal outcome. Different request details on an existing key reject as `idempotency_conflict`. Terminal states are immutable. Jobs have an abort signal, and cancellation cannot free the execution slot before a running handler has actually exited.

Default limits: two concurrent handlers, 256 retained total job records, 64 waiters per job, 64 KiB input/output. Terminal records are retained instead of silently forgotten, so the queue cannot re-run an old key after eviction. This is **exactly-once local execution and terminal outcome within one service instance**, not crash-safe provider execution or payment settlement. Durable job journals, external retries and reconciliation, worker leases, budgets, and production service authentication remain future work. The supplied handlers make no real external calls.

## 25. Content identifiers and asset manifests

```js
import { createAssetManifest } from './index.mjs';
const manifest = createAssetManifest();
const item = await manifest.add({ name: 'beacon.glb', mime: 'model/gltf-binary', bytes: glbBytes });
const descriptor = manifest.get(item.name);
const savedManifest = manifest.snapshot(); // { version: 1, assets, uniqueContentBytes }
```

`bytes` is a nonempty `Uint8Array`; IDs are SHA-256 of the bytes using the host's standard Web Crypto implementation. Added MIME categories are GLB, PNG, JPEG, WebP, MP3, WAV and MP4. Names are immutable. Multiple names may refer to identical bytes while consuming the unique-content byte budget once. `validateAssetManifest(manifest)` normalizes and checks version, descriptors, duplicate names and conflicting metadata. Pass `initial: savedManifest` to reopen a manifest.

Defaults: 256 assets, 8 MiB per asset, 64 MiB unique-content byte budget. Configure `maxAssets`, `maxAssetBytes`, `maxTotalBytes`. This is a **metadata registry only**, not a binary store, decoder, uploader, CDN, or media safety validator. The trusted asset pipeline must verify actual media format, hash and authorization before rendering or delivery.

## Verification and remaining gates

Run `node --test test/portable-services.test.ts`. The tests exercise two-player room state, player-scoped saves, restart/revision conflicts in the Node file adapter, bounded values, local entitlement checks, deterministic content IDs, job idempotency/cancellation/capacity and no live service calls.

Production identity, actual remote service adapters, distributed/persistent jobs, financial settlement, transactional global state, and hosted asset storage are explicit release gates. No changes to the existing engine/server, no third-party network calls, and no deployment.
