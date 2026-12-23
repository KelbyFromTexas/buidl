# Observable gameplay checks
Genie runs generated code in the existing isolated Chromium game frame before returning it. The solo playtest sends actual keyboard and mouse input through the game frame; it does not invoke game callbacks from Node, set points, teleport the avatar, call network endpoints, or execute game-authored test expressions. The existing runtime, rendering, blocked-request, and timeout checks remain in force. Changed or generated code can be given an executable acceptance sequence without changing live game behavior.

## Declarative acceptance sequence

New games requested through the Create launchpad, plus explicit game/objective-building wishes, require at least one input-driven assertion. Existing games without contracts can still receive generic observations for ordinary edits.
Author literal, plain-data metadata alongside the default export. Use an existing gameplay action and an actual outcome visible in the normal HUD or shared game state. A static screenshot, a model's description, and a frame rendering without errors are insufficient to prove an objective works.

```js
export const playtest = {
  version: 1,
  steps: [
    { name: 'Interact to collect', key: 'KeyE', holdMs: 300,
      expect: { shared: 'score', equals: 1 } },
    { name: 'Score shown to player', expect: { hud: 'score', contains: 'Score: 1' } },
    { name: 'Walk forward', key: 'KeyW', holdMs: 700,
      expect: { move: 0.3 } }
  ]
};
```

- 1–4 steps with unique names, lasting at most 80 characters.
- `key` accepts standard browser KeyA–KeyZ, Digit0–Digit9, arrow keys, Space, ShiftLeft, ControlLeft, Enter, Tab and Escape. Or use `click: [x,y]` with normalized coordinates 0–1. Do not specify both.
- Optional `holdMs` defaults to 160 (60–1000), `settleMs` defaults to 200 (0–500). With neither input field the step waits and checks the current state.
- `expect: {shared: 'name', equals: <scalar>}` checks a direct, primitive field of `world.shared` (bounded strings, numbers, booleans, null). `changed: true` instead checks a different observable value.
- `expect: {hud: 'id', contains: 'text'}` checks the text of an existing HUD item. `changed: true` works with text, labels, or bar values.
- `expect: {move: 0.3}` checks at least that much horizontal displacement between before/after samples in world units.
- Checks with input and equals/contains already satisfied before the action fail because they do not verify an effect. Use a passive assertion to verify initial state.
- A contract is skipped only when a caller deliberately selects runtime-only quick testing. Missing, malformed, unobservable or failed contract evidence does not constitute a successful contract-backed verification. Legacy games without a contract still receive bounded advisory observations; no objective-completion claim is made.
- Repair real mechanics and check meaningful outcomes. Do not spoof outcomes, fabricate test-only state, or remove checks merely to obtain a pass.

A test result exposes bounded gameplay observations and per-check pass/fail/unverified outcomes. Standard smoke and seeded wandering runs both support contracts. This is not a full playthrough, anti-cheat test, native-device benchmark, multiplayer or human design-quality certification. Observable changes during generic inputs may be caused by timers or autonomous game events. The test does not prove causation. In particular, an arbitrary game objective cannot be inferred from generic WASD sampling. More complex routes and timing-sensitive gameplay need specialized acceptance scenarios or human testing.
