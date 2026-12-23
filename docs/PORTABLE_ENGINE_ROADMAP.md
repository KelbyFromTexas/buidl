# BUIDL Portable Runtime — 30 milestones / six Dot workstreams

**Goal:** an original data-driven game-runtime contract informed by documented data-oriented and deterministic simulation principles, without copying proprietary engine code. Keep the original Genie/Three.js runtime and current production behavior intact. Start with a new opt-in prototype on branch `dot/portable-runtime-v1` based on the audited commit `b75ed070a9807ed32738d9db5396429817f587c4`.

## Milestones and acceptance criteria

### A — Core simulation (Dot 1)
- [ ] 01 Typed component schemas: validate defaults, finite values, bounds, array/object data and schema versions.
- [ ] 02 Entity store: stable IDs, deterministic queries, isolated mutations/change tracking, destruction.
- [ ] 03 Fixed-step simulation: deterministic seed, repeatable command inputs, frame-rate-independent game rules.
- [ ] 04 Snapshots/restore: serializable state, seeded RNG continuation, snapshot validation and deterministic replay.
- [ ] 05 World declaration and schema evolution: versioned loader, validation and tested migration behavior.

### B — Rendering and asset pipeline (Dot 2)
- [ ] 06 Descriptor contract for scene, geometry, materials, transforms, lights and cameras; no renderer imports in rules.
- [ ] 07 Asset registry/handles and deduplicated caching, release/cleanup; future GLB/texture/audio pipeline.
- [ ] 08 Three.js adapter with real rendering, interpolation and proper resource lifetime.
- [ ] 09 Opt-in WebGPU/WGSL adapter with honest feature detection; no claim of native platform availability.
- [ ] 10 Visibility/culling, quality selection, interpolation and measurable graphics counters; advanced GPU rendering later.

### C — Player, presentation and input (Dot 3)
- [ ] 11 Semantic input mapping: keyboard, controller and touch produce bounded action packets.
- [ ] 12 Portable motion/physics interface; deterministic basic movement, collision and world constraints.
- [ ] 13 Camera, character rig and animation descriptors with stable pose/state transitions.
- [ ] 14 Game-owned portable UI layout tree, hit-testing, focus, safe areas, touch and accessibility metadata.
- [ ] 15 Audio/VFX event contract, lifetimes, deduplication, quality/reduced-motion flags.

### D — Multiplayer and authority (Dot 4)
- [ ] 16 Explicit shared/local/owner/private/server data visibility and ownership policies.
- [ ] 17 Per-recipient snapshot projection: no unauthorized fields, no secrets in client state.
- [ ] 18 Authority-validated commands; reject invalid sequence, stale actions and unsupported fields.
- [ ] 19 Change-only replication, ordered deltas, gap detection and recovery through full snapshots.
- [ ] 20 Room/session lifecycle: two independent clients, late join, disconnect/reconnect and test harness.

### E — Platform and persistence (Dot 5)
- [ ] 21 Player/room save schemas, bounded state and atomic revisions, reset versus permanent progress.
- [ ] 22 Storage adapters: in-memory and local durable storage with conflict checks; future cloud/database adapters.
- [ ] 23 Identity and entitlement interfaces with a simulated local provider, no real payment/auth action.
- [ ] 24 Async job contract: idempotency, progress, cancellation, state/errors/limits; mock provider only.
- [ ] 25 Content-addressable asset manifests and scoped external service contracts; future authenticated Genie Cloud/x402 integration.

### F — Authoring and testing (Dot 6)
- [ ] 26 Versioned portable game manifest, world files and entrypoint validation; explicit YAML subset or full parser decision.
- [ ] 27 Developer/agent script portability checks; not a security sandbox for arbitrary hostile code.
- [ ] 28 Deterministic test and replay harness; repeatable seeded fixtures and snapshot comparisons.
- [ ] 29 Agent authoring instructions and preview/rollback/release workflow; validate generated changes before integration.
- [ ] 30 Device/platform release gates, benchmark criteria, docs for renderer/host extension; native builds only when proven.

## First vertical-slice gate
Two players join the same co-op beacon puzzle and move independently. They contribute charge only near the beacon through authority-validated commands. The shared charge and gate state reach both clients; different visual adapters may interpret the same public snapshot. On disconnect/reconnect, identity and state are preserved within the demonstration session. Durable local save/restore preserves the gate outcome. State can be replayed by headless tests. The old Genie engine and its routes are not modified or replaced.

## Boundaries
All new modules live under portable/. Integration demo and scripts are opt-in. No live model calls, public hosting, wallet transactions, pushes or changes to the legacy runtime. Tests run locally with mock providers. A successful browser or native portability test is reported only if performed. A first playable slice doesn't certify the 30 long-term production milestones; distinguish working proof-of-concept from remaining scaling/security/platform work.

## Checkpoint: first local slice
All six Dots delivered initial implementations and regression tests. Status by category:

| Category | First slice delivered | Remaining production work |
|---|---|---|
| A | Schema validation, indexed world store, fixed tick/RNG, snapshots, declaration and migrations | Large-world profiling, schema transfer/hot migrations. |
| B | Primitive scene contract, cached handles, Three/WebGPU adapter code, culling/interpolation/metrics | Actual GPU device tests, full PBR/GLB, lights, shaders, terrain/GI, production performance. |
| C | Symbolic input, fixed-point AABB, camera/rig descriptors, box layout, effect event bus | Physical/VR/device playtests, advanced rigging/physics/audio/VFX backends, accessibility bridge. |
| D | Recipient projection, authority commands/deltas/reconnect, actual two-client localhost transport | Production identity/auth, anti-cheat, matchmaking, distributed hosting, packet loss/latency benchmarks. |
| E | Memory and atomic local-file storage, mocked identity/entitlements and job interface, asset manifest | Shared databases, live identity/provider integration, asset pipeline and production billing with independent review. |
| F | Manifest/hash validator, AST portability lint, deterministic replay, preview/rollback, release gates | Integration with live Genie authoring, hostile-code isolation, native host/export certification. |

Verified 49/49 portable tests and JavaScript production build. Existing BUIDL build and web typecheck also pass. No public deployment or remote branch change; browser validation blocked by the environment. The first slice is not the finish of the 30 production milestones. Next priority: run and profile the exact demo on a real WebGPU-capable Windows browser, then connect validated portable projects to Genie's studio without replacing the existing game runtime.
