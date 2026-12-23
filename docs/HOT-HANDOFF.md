# Seamless draft updates (staged handoff)

## What changed

Studio now requests the exact numeric revision of a draft instead of remounting its game on every code edit or wish. It keeps the currently-playing iframe, room WebSocket, save keeper and wallet ownership alive while a new sandbox iframe loads. The unpublished draft room is still keyed as `v=draft`, not as the code revision.

1. **Prepare:** new sandbox loads immutable code, runs setup and draws successfully while paused at reduced render density. It cannot relay network messages, persistent saves, achievements, inspector/editor actions or wallet requests. The old game continues normally.
2. **Capture:** freeze the old game at the handoff boundary, release its held input, and transfer bounded, validated JSON state. This preserves compatible position, yaw/pitch, velocity, camera, player data, local save, score/shared state and named world objects (including a compatible held ball/free ride).
3. **Resync:** the already joined draft connection requests a fresh room welcome without creating another seat. No join/leave, host migration or resume-token exposure. Incoming packets are buffered and replayed in order; transient events that are not covered by the new snapshot survive.
4. **Restore:** the candidate loads the room welcome and restores compatible gameplay state. Candidate setup configuration wins over incompatible old state. A rendered acknowledgment is required.
5. **Activate:** the candidate switches to full rendering quality, draws successfully and acknowledges activation before the parent commits the swap and enables its effects. Only then is the previous iframe removed.
6. **Abort:** if prepare, capture, resync, restore, activation, navigation, wallet work, network drop, timeouts or traffic bounds prevent completion, the existing frame resumes and its buffered packets replay once. The saved code revision still exists in History. Publishing is blocked until the intended visible preview has succeeded.

Settings-only changes use the existing live tweak path and a correlated apply ACK rather than creating a candidate. Draft-key renewal does not restart the running game. Explicit Restart still performs a deliberate reset. The original published-player frame behavior is unchanged; moving existing public visitors to new releases is a separate rollout feature.

## Game-specific progress

Keep scene IDs stable and put persistent state in `world.me.data`, host `world.shared`, logical `world.thing(id)` state and saves as appropriate. Game-owned module variables are not magically portable. Declare synchronous `captureHandoff(world)` and `restoreHandoff(world, data)` hooks for lap counters, tricks or custom checkpoints, using small bounded plain JSON (up to 8 KiB for the custom data). Preserve compatible versioned fields and supply defaults for new ones.

Only set `handoffClock: true` on both versions when their time/frame semantics are compatible. New setup clocks otherwise start normally, avoiding immediate expiration of timers introduced by the new code. See engine/API.md for examples.

## Important limits

- This preserves compatible engine state, not an arbitrary JavaScript heap, live Rapier handles, procedural objects without stable IDs, sound playback offsets, pointer lock, parked vehicle attachments or incompatible custom game state.
- Changed collision geometry can require a safe new spawn. New controller/settings are not replaced by obsolete configuration. The candidate must be compatible with the old live state or intentionally implement migration hooks.
- A brief capture/restore freeze is necessary; held keys and pointer lock are released for safety, so a first-person game may need another click. Two temporary renderers use additional memory. A hidden or memory-constrained tab may time out and keep the old version.
- The same socket prevents updates themselves emptying a solo room. An actual network outage still follows the game's normal reconnect rules.
- Iframe message validation and source/correlation matching prevent accidental cross-frame effects, not a cryptographic trust guarantee against arbitrary malicious code within its own frame. Existing sandbox and authority restrictions remain.

## Verification and rollout

The production-target worktree is based on the public repository's `master` at `d1ecd9545151554b7bf882c8108568f213667c1b`. That upstream revision already contains the audit and opt-in portable-runtime changes. This release adds only the hot-handoff feature; it does not bring in the unrelated Studio V2 prototype.

Run the focused tests:

```sh
node node_modules/typescript/bin/tsc -p web/tsconfig.json --noEmit
npm run build
node --test test/*handoff*.test.ts
node --test --test-name-pattern="game origin|rooms" test/server.test.ts
```

The real browser integration uses installed Chrome (or optional `GENIE_CHROME_PATH`) and a temporary original boarding/score/ball fixture. It does not access the live Buidlboarding game, which is not part of this repository's source. On a computer with Chrome, run it and try a draft of the actual game before starting a server with the new code. Existing public visitors remain on their current release until normal reload.

If applying the source patch manually, use a clean checkout of the base commit, `git apply --check` first, and review changes. Never force push or overwrite local unrelated work. Restart your server only after building the intended merged revision.
