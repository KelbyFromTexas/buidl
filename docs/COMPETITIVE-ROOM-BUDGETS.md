# Server-owned competition and room relay budgets

## Supported competition

Competition is disabled by default. An operator can enable **one specific non-financial rule**, `circles-v1`, on exact published revisions by setting `COMPETITIVE_GAMES=0123456789:1,anotherid0:2` (ten-character game IDs; valid published numeric revision). Draft and private rooms do not run this rule. There is no client-side way to opt an arbitrary game into server attestation. No provider, wallet, payout, ranked economy or financial changes were made.

Two admitted public-room players join by sending an opt-in action. The server pairs them, accepts one choice each per round, reveals choices only after both lock, and awards a point for the winning choice. There are exactly three rounds, ties award no point. `wave` beats `spark`, `stone` beats `wave`, and `spark` beats `stone`. A timed-out or disconnected match aborts without a receipt (it does **not** silently award a win); a live socket replacement using an existing valid resume token preserves the server match if the socket remains admitted. Old or duplicate choices, client-supplied result fields, watchers, and nonparticipants cannot produce a result.

A completed match has a random 128-bit match ID, exact game/revision scope, ephemeral room participant IDs, three-round scores and winner. The server signs a canonical receipt with HMAC-SHA256. Configure `COMPETITIVE_RECEIPT_SECRET` with a deployment-owned random string of at least 32 bytes and keep it strictly server-only to preserve signature verification across process restarts. When unset, process-local randomness is used, so historic verification does not survive a restart. The in-process operator functions `rooms.verifyCompetitiveReceipt(receipt, scope?)` and `startServers().verifyCompetitiveReceipt` validate the signature and exact result shape; there is no public signing endpoint. A game must never treat its own local copy of a received receipt as proof on a different server.

Receipts are read-only evidence of the **circles-v1** server rule, not identity verification, protection from bots/collusion, authoritative physics, leaderboards, prizes, economic rewards or generic competitive proof. Verification is idempotent (same immutable object verifies the same way); it doesn't redeem a receipt. A future durable ranking service would need an account-bound match protocol and persistent unique match-ID constraints to prevent double redemption. In-progress matches do not migrate across server processes or restarts.

## Game API

```js
// In update(), after genuine input:
if (world.input.pressed('KeyF')) world.net.competitive.join();
if (world.input.pressed('Digit1')) world.net.competitive.choose('spark');
if (world.input.pressed('Digit2')) world.net.competitive.choose('wave');
if (world.input.pressed('Digit3')) world.net.competitive.choose('stone');
const state = world.net.competitive.status;
world.hud.text('duel', state ? state.status + ' ' + (state.scores?.join(':') ?? '') : 'Join a duel', 'top-left');
```

The states are `waiting`, `busy`, `unavailable`, `round`, `locked`, `resolved`, `finished`, and `aborted`. A `round` includes match ID, participants, round, scores, and remaining time; a `resolved` includes the choices; `finished` includes the signed receipt. `world.on('competitive-status', (state) => ...)` receives server notifications. `world.net.competitive.leave()` withdraws and aborts the match. Method return values indicate only whether a network request was sent; they are not evidence of server acceptance. Existing game-authored events cannot use the reserved `competitive-status` name. One choice per exact match and round; default server round deadline is 15s, waiting deadline 30s, and competition actions are limited to 8 per second per socket within the existing room cap. This uses no game-code execution on the server.

## Relay performance budgeting

Every live room samples its actual WebSocket ingress messages/bytes, relay egress messages/bytes (counted per recipient), accepted message-handler elapsed time, rate-limited drops and socket backpressure in bounded ten-second windows. The internal `rooms.performanceBudget()` / `startServers().roomPerformanceBudget()` snapshot has current and previous counters, window duration, pressure reasons, sustained-pressure count, and bounded `recentAlerts` (last 32 transitions, sampled automatically each ten seconds). Private room codes, resume tokens and player identifiers are omitted. No public endpoint exposes this data.

Default thresholds are 700 incoming messages/s, 2,000,000 outgoing bytes/s, handler elapsed time >15% of the sample, >5 rate drops/s, and any socket backpressure. Transient pressure yields `watch`; `scale` is advisory only after two consecutive complete windows of sustained egress or handling pressure with at least two active players. Drop floods alone cannot request capacity. Empty intervening windows reset the streak. Short partial windows do not produce a scale signal.

These are measured relay indicators, not frame rate, GPU budget, process CPU profiles, RTT or cloud-provider cost. Threshold checks do not evict existing players or change capacity; a separately configured infrastructure controller must validate region, account/instance limits, occupancy, and provider budgets before acting. No external provisioning or spending is triggered by this module.
