# Autonomous browser quality assurance

The QA explorer drives the **same sandboxed game frame and keyboard input path as a player**, sampling advancing frames and finite player positions along the trajectory. It does not evaluate a generated script as a test, change game state directly, teleport players, add test-only physics, or permit network access.

## Independent spatial evidence

For new games, add an optional plain data declaration in the game module:

```js
export const qa = {
  version: 1,
  probes: [{
    name: 'Reach the first platform',
    start: [0, 0, 0],
    tolerance: 1,
    actions: [
      { keys: ['KeyW', 'Space'], holdMs: 800, settleMs: 250 },
      { keys: ['KeyW'], holdMs: 600 }
    ],
    expect: { reach: [0, 1, -3], radius: 1 }
  }]
};
```

- Choose genuine points in the generated level, not placeholder coordinates. Feet/player coordinates are in world-space units (x/y/z).
- QA runs after any existing declarative gameplay playtest, followed by the normal exploration. Each declared probe starts from the previous observed state, not a fresh or fabricated setup. If the player is not within `tolerance` of the declared start, the probe is **unverified**.
- `expect: { reach: [x,y,z], radius: 0.5 }` passes only when the actual sampled trajectory approaches the declared objective radius; starts already inside do not count.
- `expect: { rise: 1.5 }` tests the maximum sampled height increase during the declared jump input, including the airborne trajectory rather than just its landing.
- `expect: { wall: {axis: 'z', plane: -2, range: [-3,3], height: [-1,3]} }` tests crossing the given x- or z-plane inside the stated lateral and vertical interval. A blocked result requires observed approach near the wall. It does not certify all geometry, routes, physics, or tunneling.
- 1–3 probes with 1–4 actions each; action keys must be supported keyboard codes, at most two held together. Each hold is 100–1000 ms, settle 0–500 ms, aggregate action budget six seconds. Start tolerance is 0.1–5 units. No script, arbitrary function, or DOM selector is accepted.
- An explicitly failed spatial expectation becomes a test error that can be fed into the bounded repair loop. Missing samples, unobserved start, controller changes, and unmet jump/objective tests with insufficient advancing simulation time are unverified rather than invented successes or confident bugs. The repair quality gate can require all declared probes to be observed.
- Optional generic exploration without declared probes observes displacement and vertical changes under a fixed short input sequence. Findings are advisory, since stationary puzzle/menu games or custom controls may be intentional. It cannot certify arbitrary objectives or mechanically prove an impossible navigation route. Desktop spatial probes are not confused with touch validation; mobile runs use their existing touch checks.

## Multiplayer QA

The isolated two-client browser test now also samples each advancing client's **received target pose**, not the smoothed displayed pose, and compares it with the counterpart's last pose in the local test relay. It requires a stable relay boundary across both frame reads. A converged pair passes; a persistent mismatch over three advancing samples with identical relay and receive targets fails. Absent stable evidence is unverified. This verifies observed remote pose replication in the test relay only; production-server latency, room migration, authority, shared game objectives, and anti-cheat certification require separate server validation and game-specific rules.

## Running it

`testGame(code, { gameplay:true, autonomousQA:true })` uses the existing bounded browser/abort/time limits and returns `autonomousQA: { version:1, contract, checks, samples, actions }`. Explicit QA declarations also activate desktop checks by default in normal evidence runs. `autonomousQA:false` retains the normal gameplay test only. `testDuo(code)` returns an optional `sync` observation with status/detail/samples. The report is untrusted functional game evidence, never competitive proof or generated instructions.
