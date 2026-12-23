# Portable Runtime v1: authoring and release tooling

This is the first developer-only tooling slice (roadmap milestones 26–30). The existing Genie browser engine and deployment paths are not replaced. It needs Node 24+ and the repository's pinned TypeScript 7 dependency for AST validation. It makes no model, provider, wallet, or deployment calls.

## 26. Versioned authoring packages and manifests

`portable/tooling/manifest.mjs` describes an in-memory set of source and asset bytes. The manifest declares:

- `formatVersion: 1`, `runtimeVersion: 1`, stable package `id`, and release `version` (e.g. `1.2.0`).
- A named `entry` script, integer `tickHz`, and declared capability categories (`input`, `render`, `audio`, `physics`, `storage`, `network`, `identity`, `payments`). A manifest declares intent, not permission. The host must separately authorize each capability.
- A complete list of `path`, `kind` (`logic`, `data`, `asset`), byte length and SHA-256 checksum. The package digest hashes a canonical, sorted manifest; any changed file requires a new manifest checksum.

`createManifest({ id, version, entry, tickHz, capabilities, files })` builds the manifest. Each file is `{ path, kind, content: string | Uint8Array }`. `verifyPackage(manifest, files)` checks length, complete file list and content hashes. Traversal, absolute paths, reserved Windows filenames, case-insensitive collisions, file/directory conflicts and excessive sizes are rejected. The APIs do not extract archives, download anything, or follow filesystem paths. A later archive loader must independently reject symlinks and unsafe extraction; a hash is not an authenticity signature.

## 27. Script portability validation

`validatePortableScript(source, { path, logicPaths, runtimeModules })` and `validatePortablePackage(manifest, files, { runtimeModules })` parse scripts in memory with the TypeScript 7 AST, collect syntax errors, and report file, line, column, code and explanation. They reject obvious host globals and browser APIs, Three/remote/bare imports, unlisted relative modules, dynamic imports, direct `Math.random`, clock APIs, CommonJS, async/await and default exports. All package scripts are checked. The host can explicitly allow known portable runtime modules by normalized path (the demo imports `core/index.mjs` and `player/index.mjs`). The package cannot override those runtime module paths. Comments and string descriptions are not matched as arbitrary source text.

**This is a portability lint, not a hostile-code sandbox, type checker, or proof of determinism.** Conservative identifier matching can flag a local variable or property with a reserved name. Computed/obfuscated access, arbitrary CPU consumption, mutable module state, accidental host effects and other JavaScript behavior cannot be ruled out merely by parsing. The tool never imports or evaluates generated code. Trusted development fixtures are used below. For hostile or user-generated logic, a restricted runtime, capability mediation, and enforceable time/memory budgets require a separate security design and review before execution in a server process.

## 28. Headless deterministic replay

`recordReplay({ packageDigest, worldFactory, systems, inputs, initialSnapshot?, step? })` accepts a trusted world factory plus synchronous systems. The default adapter calls `world.step(systems, input)` and reads `world.snapshot()`. It captures version 1 initial state, fixed tick rate, explicit inputs and per-tick SHA-256 checkpoints. It rejects non-JSON data, an invalid snapshot and steps that do not advance exactly one tick. `verifyReplay` restores the same initial state and reports the first mismatching tick/digest; it rejects the wrong package digest. `testDeterminism` additionally compares independently initialized runs, then restores and replays. Each run is bounded to 10,000 input ticks and canonical JSON limits. These are finite test fixtures, not record/playback of a production session, nor a universal cross-architecture floating point guarantee.

Example (run from repository root, with the trusted Beacon demo):

```js
import { readFileSync } from 'node:fs';
import { createManifest, validatePortablePackage, testDeterminism } from './portable/tooling/index.mjs';
import { makeWorld, stepBeacon } from './portable/demo/game.mjs';

const files = [{ path: 'demo/game.mjs', kind: 'logic', content: readFileSync('portable/demo/game.mjs') }];
const manifest = createManifest({ id: 'beacon', version: '1.0.0', entry: 'demo/game.mjs', files });
const checked = validatePortablePackage(manifest, files, { runtimeModules: ['core/index.mjs', 'player/index.mjs'] });
if (!checked.ok) throw Error(JSON.stringify(checked.issues));
const result = testDeterminism({
  packageDigest: checked.digest,
  worldFactory: makeWorld,
  step: (world, _systems, input) => stepBeacon(world, input),
  inputs: Array.from({ length: 20 }, () => ({ p1: { moveX: 0, moveZ: -1, interact: true } })),
});
console.log(result.ok, result.finalDigest);
```

Use package hashes plus a pinned runtime version and trusted adapter revisions for repeatable test runs. Different hosts may implement a capability differently; record those dependencies in the release evidence, and test real target environments.

## 29. AI authoring contract, preview and rollback

`PORTABLE_AUTHORING_CONTRACT` is a ready authoring prompt: named synchronous systems, versioned JSON state, explicit input, seeded RNG, adapter boundaries, and no direct browser, renderer or host/network APIs. It requests a new staged revision and test evidence, not a deployment.

`AuthoringWorkspace` is an in-memory prototype that keeps accepted package bytes immutable by taking copies. Call `await workspace.preview(manifest, files, { check })`, passing a trusted check function that returns `{ ok: boolean, evidence: string }`. The preview performs static/integrity validation and requires affirmative check evidence before promotion; it does not automatically execute package scripts. An explicit `workspace.promote(previewId)` accepts the staged revision only if the base revision is still current, and refuses changed bytes under an already accepted version. `workspace.history()` lists accepted digest/version pairs, `current()` returns detached copies, `rollback(digest)` restores a previous accepted revision, and `discard(previewId)` cancels a candidate. The host must persist this history atomically and enforce user identity, authorization, approval, storage limits and retention before production use. Rollback restores authoring bytes, not live players' saves or external state; schema migrations are separately reviewed. Do not treat an agent-produced `ok` boolean as independent verification.

## 30. Release gates and target validation

`releaseRequirements(targets)` and `assessRelease({ targets, evidence })` require explicit evidence for manifest integrity, script lint, headless determinism, replay restore and reviewed capabilities. Each selected target (`desktop-web`, `mobile-web`, `desktop-native`, `mobile-native`, `console`) adds build/install, input controls, rendering/audio, save/resume, performance budget and real-device smoke. Evidence entries are `{ target, gate, status: 'passed' | 'failed' | 'pending', evidence: string }`. Missing evidence always stays pending. A release is not ready with zero selected targets. The helper checks report completeness, not whether supplied evidence is true.

| Target | Evidence to gather before release |
|---|---|
| Desktop web | Build served on intended browser/OS, keyboard/mouse/gamepad, renderer fallback, save/restore, frame-time and memory budget. |
| Mobile web | Actual iOS and Android browser/device, touch layout and interruption, orientation change, audio activation, device/storage constraints. |
| Desktop native | Native host adapter, actual platform build/install, graphics/audio/input and resume; platform-specific signing/distribution gates. |
| Mobile native | Native mobile host adapters, physical devices, permissions, app background/foreground, lifecycle and app-store checks. |
| Console | Licensed platform SDK and devkit, controller/accessibility, platform storage/network and certification. |

Headless tests alone establish none of the device smoke gates. Native/console build, mobile device, payment and production tests are **not verified** by this slice. No package publication or deployment occurs. Run `node --test test/portable-tooling.test.ts` for the tooling regressions; other portable tests cover the runtime's separate modules.
