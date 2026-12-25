# Managed multiplayer control plane (opt-in operator foundation)

The ordinary site still uses the existing shared room relay, with automatic public room fill, private rooms, lobbies, reconnect and host election. It is not silently switched to managed servers. The new **server-only** `createMultiplayerControl` in `server/multiplayer-control.ts` is an explicitly configured coordinator and a provider interface, not a cloud purchase or a new privileged API for generated games. The included `localRelayProvider` provisions actual per-allocation WebSocket relays on loopback and reuses `createRooms`, tested with real clients.

```ts
import { createMultiplayerControl, localRelayProvider } from './server/multiplayer-control.ts';

// Illustrative standalone local operator harness. Never weaken the real
// app's token-gate or account checks: inject its existing access function.
const provider = localRelayProvider({
  allowedOrigins: new Set(['http://your-app.example']),
  mayPlay: async (gameId, key) => existingVerifiedPlayAuthorization(gameId, key),
});
const control = await createMultiplayerControl({
  provider, regions: ['us-east', 'us-west'], maxWorkers: 4,
  idleMs: 60_000, ticketMs: 10_000, pollMs: 5_000,
});
// A trusted broker must check the creator/player's authority first. The
// coordinator is not exposed as an unauthenticated HTTP route.
const assignment = await control.match({ game: gameId, revision: publishedVersion,
  regions: ['us-east', 'us-west'] });
// Supply the short-lived bearer as a WebSocket subprotocol, never in a URL.
const ws = new WebSocket(assignment.endpoint, [assignment.protocol]);
// Same existing hello/state/shared/keep protocol on the dedicated relay.
```

## Capacity and placement

- Explicit region labels and ordered preferences come from the trusted broker (not IP-derived player location). Within a selected region, the busiest ready allocation with capacity is preferred. If none has room and budgets permit, provision a new relay or restart a stopped allocation. Fall back only to explicitly requested regions. Regional labels are logical in the local proof, not geography or measured latency.
- Every reservation occupies one seat before provisioning/dialing the next player. Admission consumes an expiring, cryptographically random token exactly once; only its hash exists in memory. It binds a published game revision, allocation and generation. Existing game/origin rules still run before ticket redemption. Invite-only, draft, spectator and old-version admissions are rejected. The included managed path does not support seat-resume credentials; reconnect requests get a fresh managed reservation and identity. Normal unmanaged rooms retain all existing reconnect features.
- `maxWorkers` is mandatory (1–64), regions are bounded (16), and historic allocations capped (100/game, 1000 total). `reconcile` automatically expires unused reservations and retires idle workers; explicit timer polling is enabled only for constructed coordinators. `status()` exposes operator aggregate allocation/occupied-seat counts, not tickets, player identities or private room codes. Provider failures fail closed. There is no auto-billing or external provider by default.

## Draining and durable worlds

- `drain(allocationId)` rejects new admissions, cancels unredeemed tickets, and allows arrived players to finish. `migrate(allocationId, region)` requires **zero active/reserved seats**, stops the old relay, and provisions the same stable allocation ID with a new generation in the target configured region. An old ticket cannot claim the new generation.
- Host-authored `keep` checkpoints use the existing bounded world persistence (`managed:<allocationId>`); the revision guard and game write lock still apply. The provider stops before the migration opens and flushes pending per-game checkpoint writes. Subsequent clients read the same saved checkpoint. No transfer of live player movement, temporary shared state or browser physics is claimed. Save data is host-reported and not proof of ranked success or payment. The existing per-game world-save bound still applies.
- An atomic JSON journal under the operator's data directory records allocation/generation/region/phase, but not bearer tickets. A single coordinator owns a journal within its process. After local process restart, old loopback relays are gone and allocations restart on demand with incremented generation; persisted keeps retain their allocation namespace. `close` stops providers and flushes state. For multiple coordinators/distributed infrastructure, a transactional shared lease store with fencing/health checks and atomic checkpoint transfer is required first.

## Provider extension boundary

`RoomProvider.launch(spec, admit)` returns an endpoint and idempotent asynchronous `stop` method. A production adapter must fence launches by `(allocationId,generation)`, authenticate coordinator-to-provider communication, reconcile any orphaned worker after restart, and guarantee termination plus checkpoint flush on stop. `localRelayProvider` is a one-process loopback implementation and cannot accept external players. It does not create dedicated cloud machines, negotiate TLS/edge ingress, provide cross-region failover, execute game simulation server-side or certify anti-cheat. Neither native hardware scale nor WAN latency has been measured. The app needs an authenticated operator routing layer and explicit deployment configuration before exposing remote capacity. No real infrastructure, payment, DNS, billing or production settings are changed by these modules.

Tests: `node --test test/multiplayer-control.test.ts test/room-reliability.test.ts test/large-world-room.test.ts test/handoff-room.test.ts`. They exercise real loopback relay launch, regional placement, provider failure, budget caps, ticket replay/expiry/region theft rejection, auth denial, idle reaping, draining, migration, checkpoint recovery after restart and normal room continuity.
