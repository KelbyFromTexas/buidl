# Portable in-memory networking

First slice of an authoritative, portable multiplayer room. No production server, game-specific state schema, matchmaking, browser trust, wallet interaction, or transport authentication is implemented here.

The authority accepts the portable core snapshot format (`version: 1`, nonnegative integer `tick`, stable entity IDs and component maps). Core metadata is kept in authority checkpoints and omitted from client snapshots. The authority validates JSON shape, limits, IDs and ticks; game-specific schemas and simulation rules still belong to the trusted server's core/reducers.

## Field visibility and authority

Supply a component-wide policy or a map of **top-level** fields. Unknown rules are hidden. Do not place a secret value anywhere inside a shared field.

| Policy | Client visibility | Client-originated writes |
| --- | --- | --- |
| `shared` | All seats | Only through a validated server command |
| `owner` | The entity's owner | Only through a validated server command and owner setter (or explicit trusted reducer) |
| `private` | The entity's owner | No owner setter; trusted authority reducer only |
| `server` | None | Trusted authority only |
| `local` | None | Local presentation state belongs outside authority and is not synchronized |

By default, authoritative `components.owner.clientId` identifies an entity's owner; a trusted `ownerOf(entity)` may supply another mapping. The owner setter checks ownership in the pre-command authority state. There is no raw client-snapshot update API. Every command needs a synchronous, trusted validator and reducer; rejected/malformed commands roll back state and leave the expected sequence unchanged. Never treat a caller-provided actor or raw client data as authoritative.

A server-only entity has no presence in a client projection if none of its fields are visible to that client. A shared object/array field is visible as a unit, not recursively filtered. Ownership transfer replaces projected entities on the next sync so newly hidden fields disappear.

## Protocol

```js
import { createAuthority, applyUpdate } from './index.mjs';

const room = createAuthority({
  snapshot: core.snapshot(),
  policies: { position: 'shared', inventory: { publicCount: 'shared', hand: 'private' } },
  maxClients: 2,
  commands: {
    interact: {
      validate: ({ actor, state }, payload) => /* check game rules and permission */ payload === true,
      apply: ({ actor, state }, payload) => { /* trusted synchronous reducer updates its detached state */ },
    },
  },
});
const { session, packet } = room.join('p1');
let client = applyUpdate(null, packet);
const ack = room.command(session, { type: 'interact', payload: true, tick: client.snapshot.tick, seq: 1 });
room.advance(working => { /* working.tick is already incremented; return next snapshot or mutate working */ });
client = applyUpdate(client, room.sync(session, client.revision));
```

- Packet revisions are per seat (separate from simulation tick). A delta has `base`, `revision`, `tick`, whole projected changed entities in `upsert` and previously visible deleted IDs in `remove`. Full packets replace the snapshot. Out-of-order/duplicate/missing deltas fail closed; request a full packet with `room.sync(session)` when desynchronized.
- A command uses the **current** authority tick and next positive sequence for its seat. Replays, future/stale ticks and out-of-order commands are rejected. Successful commands consume one sequence. Authority `advance` controls the tick, never the client. Handlers are synchronous; transactional state changes do not make a reducer's external side effects reversible.
- Disconnect retains the seat and sequence. `room.resume(session)` rotates the handle and emits a fresh full packet and last accepted sequence. The old handle cannot submit or sync. Explicit `room.forget(disconnectedHandle)` releases the seat; no expiry policy is inferred here.
- `room.snapshot()` is **server-only**. It must never be a network response. Only `join/resume.packet` and `sync` packets belong on the network.
- Session handles are object-identity capabilities inside this process. The adapter must authenticate player identity, retain its session handle server-side, bind incoming commands to that connection, and implement real transport/session credential protection, limits, expiration and logging. A serialized handle is invalid. This is not a security guarantee for a deployed socket service.
- A real adapter must cap wire payloads and validate transport frames before handing them to the room. Internally JSON values are bounded, commands limited to 8 KiB and snapshots to 2 MiB / 10,000 entities, and the retained room membership capacity configurable.

Run `node --test test/portable-net.test.ts` for the no-network authority and replica regression checks.
