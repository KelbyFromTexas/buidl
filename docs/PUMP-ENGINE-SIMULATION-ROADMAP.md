# Simulation and creator runtime upgrade

The target is a dependable, playable, browser-native engine, not a checklist of features that merely compile. Compatibility with existing published games comes first. Work is layered on the WebGPU integration snapshot; legacy-renderer paths remain supported. Each step below is a delivery and acceptance milestone, not a claim that the capability already ships.

## Priority and acceptance sequence

| Stage | Capability | Release evidence required |
|---|---|---|
| 1 | Genie spatial inspection: measured object bounds, transforms and actual colliders | Inspect a live Studio scene, including a collider with no visible mesh. Do not infer collision from appearance; bound the number and size of records and avoid leaking other players' private data. |
| 2 | Player foot placement and hand reaching | Standard players use the existing rig and collision-ground query, with ramp and airborne checks, optional hand target, and no gameplay collision changes. |
| 3 | Game-defined avatar styles | Preserve display identity, shared animation and per-player appearance preferences. Verify local and remote avatars; styles must remain legible on lower graphics tiers. |
| 4 | Spatial audio | Verify attached emitters moving in camera space, safe distance delay, gain/duck/crossfade and active-sound inspection. Dispose/reset and resume after suspension. Audio must respect player controls. |
| 5 | Typed state and authoritative outcomes | Validate schemas, bounded fields, deltas and full recovery snapshots; reject invalid fields, stale/unauthorized writes and spoofed outcomes. Never infer server authority from a host/client claim. No payment changes. |
| 6 | Impact-driven breakable objects | Break intact props with reproducible fragment creation, bounded recursions, collision and cleanup. Treat visual debris as local unless explicitly synchronized. |
| 7 | Water surface effects | Movement-driven wakes, timed splash bursts and bounded effects with low-tier fallbacks. These are not full fluid dynamics. |
| 8 | Swaying streamed vegetation | Match the materials contract on both renderers, keep collisions stable, limit distant animation and respect reduced motion. |
| 9 | Editable terrain and localized flowing water | Bound edit counts and simulation area, invalidate render/collision caches, test persistence/replay limitations and use opt-in state rather than mutating shared worlds implicitly. |
| 10 | Coarse distance fields and room smoke | Bounded field extent/cell count, simple obstacles and wind, local simulation, cleanup; measure performance. Distinguish approximate smoke from physically based volumetric transport/shadowing. |

## Follow-on capability targets

- Typed shader uniforms backed by validated scene fields, renderer-neutral material recipes, then a tightly constrained custom shader/compute interface. No unrestricted device or arbitrary resource allocations for generated games; keep device-loss and compilation failure recovery. Full-screen passes need input/output and resolution budgets.
- Selective entity simulation ownership, deterministic authoritative rules where games require them, and complete resynchronization. Do not mistake cross-device identical floating point results for a prerequisite of every game.
- GPU vegetation/geometry LOD and shadow budgets, real-time diffuse bounce approximations with history rejection, spatial distance fields, and tested culling/streaming. A count of lights is not a useful quality target unless per-device latency and visible contribution are measured.
- Caves, overhangs and editable terrain surfaces require consistent collision/query data, chunk streaming, edit persistence and resource limits. Water should be a separate local simulation with optional, explicitly synchronized state; boat interiors and shore wetness are separate rendering/geometry concerns.
- Smoke obstacles, wind and illumination need tiered approximations with stable frame cost; don't promise full volumetric shadows until measured. Fragmented collision and secondary destruction need explicit gameplay authority and cleanup.
- Additional rig features (finger grips, facial animation), author-defined avatars and morphs should share a skeleton where sensible and remain compatible with the game art direction. Real-person likeness requires consent and appropriate data handling. Agent avatars should be explicitly labeled as agents.
- Live code updates should continue using tested preview handoff; publishing to active multiplayer rooms needs release coordination and rollback. Voice communications require opt-in, mute, block, report, transport and privacy design before release.

## Shared integration gates

1. Run unit and integration tests, then exercise the specific feature in a real browser through the same game frame used by creators and players.
2. Verify runtime disposal, restart, pause, reconnect, multiplayer authority and compatibility with existing games. Avoid moving budgets or spending rules unrelated to engine changes.
3. Validate WebGPU and legacy behavior and label software/fallback rendering accurately. Native GPU hardware, physical phones, memory and thermal tests are separate release gates where unavailable to CI.
4. Measure the worst-case limits, not only the demonstration: maximum fields, fragments, emitters, edits and grid sizes. Reject or degrade excess work without a crash.
5. Publish a reviewable PR from the exact tested tree; never force-push or deploy production automatically. Native hardware and full PC acceptance remain explicit release checks.

## Initial implementation status

The initial implementation lands the ten priority milestones as bounded, backward-compatible APIs and diagnostics:

- Studio's explicit Spatial inspection attachment measures nearby objects and registered collision, and can distinguish a sensor from a movement blocker. Bounds are a diagnostic sample, not complete world data.
- Standard avatars support terrain foot placement, reaching, game-defined art styles, optional articulated fingers/grips, and distinctly labeled game NPCs. Character limbs and grip posing do not change authoritative collision physics.
- Moving sound emitters, distance delay, music transitions, ducking, and playback inspection are exposed. Existing games and muted/suspended browsers remain supported. Voice chat has a separate consent and secure transport plan, not an enabled voice service.
- Typed entity fields and delta replication are opt-in. The room validates message shape, sender authority, revision, and size; server-observed room facts are separate from client claims. Dedicated game-specific result verification, durable reward enforcement, and contested financial activity are not implemented here.
- Materials can bind numeric effect options to live game fields; existing bounded recipes work on both renderer paths. This is not arbitrary WGSL or compute execution.
- Brittle host-owned boxes fracture into bounded settled chunks with secondary breakage; actual Rapier dynamic contact can trigger damage. This is not general mesh fracture or a trusted dedicated simulation.
- Wakes, splashes, streaming vegetation wind, terrain sculpting, local shallow water flow, and coarse obstacle-aware smoke can be enabled independently. Terrain edit snapshots are explicit and do not automatically persist across multiplayer peers. This is not full volumetric light/shadow or fluid dynamics, and caves remain a separate geometry task.

See the engine API and linked guides for concrete calls and limits. Verify the actual target renderer and device before advertising native WebGPU performance; the browser fallback path intentionally stays supported.
