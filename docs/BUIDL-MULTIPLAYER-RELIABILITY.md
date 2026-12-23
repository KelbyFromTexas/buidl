# Multiplayer reliability

## What is supported

- A published player or draft uses one WebSocket seat. Modern clients negotiate `genie.room.v1`: after an unexpected disconnect, the server retains that seat and the last replicated player/shared/kept state for 30 seconds. A truly empty room retires once reservations expire. Reconnecting to a full room reclaims the same reserved seat; it does not displace another player or move to a different overflow room. Explicit Leave/Watch/lobby switches use a distinct close reason and release capacity immediately. Older clients retain their legacy reconnect ID behavior without reserving capacity.
- One replacement handshake at a time. A half-open replacement does not evict the active player before its validated hello; a successful replacement rotates the bearer and preserves host order where the old player never actually dropped. A dropped host is immediately replaced by the oldest connected player.
- Network rejoin preserves the running iframe. During a known disconnect the game simulation pauses, stale packets aren't replayed, and the next successful welcome restores the relay snapshot. The parent handles automatic bounded retries and explicit retry/fresh-join options.
- Refresh within the same release uses a short-lived, tab-local handoff receipt written on pagehide: the seat bearer, last reported position and exact game/release/room/account scope. A duplicate active tab does not find a stored bearer. The new WebSocket carries the resume token in a subprotocol header, not a URL or the game sandbox. An expired seat requires an explicit fresh join. The browser keeper still retains guest progress locally and signed-in progress through its existing account save; pagehide makes a best-effort keepalive flush for pending remote saves.
- Copy Invite includes the **actual** public seat (including overflow) or private room, plus the published revision; it contains no wallet/session or resume token. A stale release link warns the friend before opening current code. Watch/join-in retains the same room selector. Lobby counts show current release only and account for temporarily reserved seats.
- A publish never moves existing rooms to another program. Players see a non-blocking release notification and may finish before deliberately switching. Existing admitted old-release players can reconnect to their exact seat during the same grace window with their valid token and current access gate. New players cannot join old releases, and an unpublished game does not accept public reconnects. Old revision source authorization remains unchanged. A numeric release is pinned in the player URL after connection so a refresh cannot silently move to a newer release.
- The host's old-release writes to persisted `world.keep` cannot overwrite the current release's world. The revision check and disk write share the publication lock. Old rooms can continue their own in-memory state. Public overflow rooms remain isolated from the main persisted world.

## Boundaries

This is a player-hosted relay, not dedicated authoritative game servers. Reconnect continuity is in-process and bounded; server restarts or seat expiry may lose transient room state. Only replicated data and explicitly persisted saves can survive a refresh. Arbitrary private module state, physics objects, unsaved data, and game-specific schema changes do not automatically migrate across releases. Existing draft hot handoff can use the game's explicit capture/restore hooks; published rooms instead remain isolated until participants elect to switch. Creator code must validate and migrate its own persisted save/kept schema when changing it. No guarantee is made that a final network write succeeds while the browser process is terminated.

## Verification

Run:
- `node --test test/room-reliability.test.ts test/audit-network.test.ts test/handoff-room.test.ts`
- `node --test --test-name-pattern='rooms|sockets are capped' test/server.test.ts`
- `npm run build && GENIE_CHROME_PATH=/path/to/chrome node --test test/hosting.test.ts test/room-reliability-browser.test.ts`

The new integration tests exercise actual WebSocket rooms, active replacement, expiry, explicit leave, capacity, old/new room isolation, access revocation, unpublish, persisted world writes and scoped invite/receipt parsing. The browser test uses a desktop browser and an independent real WebSocket client against a local synthetic game, plays a scored move, reloads a guest and inspects the visible HUD. It opens a phone-sized context for stale-invite navigation after closing the desktop renderer, avoiding concurrent software WebGL load. It also tests a real invitation, published revision isolation, socket rejoin, and stale-link guard. No paid service or deployment is involved.
