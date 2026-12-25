# Typed multiplayer state and server-observed room facts

## What changes

`world.thing(id, {fields, state, ...})` optionally declares the shape of shared entity state. Existing JSON-only things are unchanged. Field validation is local and also performed at the server's relay boundary. The complete typed state and schema remain under 2 KiB (including envelope); revisioned deltas carry only changed fields and explicit removals. Numeric bounds, finite values, bounded text and fixed-size vectors avoid malformed or unbounded data. A room keeps no more than 256 recent typed baselines, and each materialized snapshot is separately size-checked. Evicted baselines recover on complete messages.

The same declared field schema must be present on each runtime. Periodic complete snapshots recover lost updates (including rate limited messages), late registration and reconnect; per-sender epochs distinguish a new host or refreshed runtime from an older revision sequence. A late join's directed snapshot does not advance the shared broadcast sequence. Unrecognized schemas or gaps never partially overwrite a guest's typed state. A changed typed schema also changes the Studio handoff compatibility fingerprint, so incompatible values aren't copied during code updates. See `engine/API.md` for authoring and limits.

### Authority boundary

The room server derives the originator from the accepted socket, not a payload id, and only the current elected host can send shared thing updates. It validates typed field shapes and bounded revision chains; it does not execute game code or know whether a licensed gameplay event ought to increment a score. A malicious host is still capable of inventing plausible field values. Guests still send action intents, and the host must validate identity, position, timing and game-specific requirements. Do not treat typed fields, ordinary saves, `world.shared`, or client-reported achievements as proof of competitive score, inventory or a monetary reward.

`world.net.observeRoom()` queries an intentionally narrow server-owned observation. The actual admitted socket and server monotonic time determine the connected duration and current count of players. A connection of at least 30 seconds sets `participation: true`; spectators do not request it, reconnect starts a new observation, and the server rate-limits requests. This is a diagnostic for game UX; there is no durable account-linked achievement, ranking, payout, or proof of active player behavior. No game-supplied scoring/identity/elapsed-time input is accepted. Neither the raw message nor the client event can be sent to other players as a server result. The client-facing value is not a signed authorization token.

## Save and reward integrity follow-up

Existing saves/kept worlds remain useful for normal progress but are not authoritative. Existing host claims and client-reported achievements have not been silently changed. A competitive or valuable reward needs a separately reviewed server-owned ruleset that executes game-specific outcome validation (including participant authentication, replay and double-spend defenses, durable idempotency and version binding); only then should a trusted result write server-owned progress or become eligible for a reward. As this runtime does not execute arbitrary creator JavaScript on the server, generic game-result verification is not claimed by this upgrade. No payments, allowances, token settings or unrelated saves are touched.

## Test scope

The codec tests validate changed-only payloads, explicit removal, wrong fields/types, stale and skipped revisions, full repair, bounded map capacity, host epoch changes, and targeted snapshot semantics. Engine and WebSocket integration tests exercise late registration, real host-to-guest messages, invalid and forged updates, host migration, and server-produced room facts. A real published game browser fixture also exercises a key-driven change and observes its payload on an independent WebSocket player.
