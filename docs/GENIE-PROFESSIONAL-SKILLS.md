# Genie professional game development skills

## Built in, with no user setup

Genie now ships a source-controlled professional practice library of **147 playbooks** across six disciplines. It contains 255 distinct role labels, 617 actionable recommendations, 442 observable acceptance checks and 183 distinct primary-source URLs. It is a practical starting library spanning the major production disciplines, not a claim to reproduce every studio's proprietary knowledge or certify the quality of every generated game.

| Discipline | Skills | Pack |
|---|---:|---|
| Gameplay and systems design | 25 | [design.json](../genie/skills/design.json) |
| Engineering and technical direction | 25 | [engineering.json](../genie/skills/engineering.json) |
| Art, animation, effects and audio | 22 | [art-audio.json](../genie/skills/art-audio.json) |
| Level, narrative and content design | 25 | [world-content.json](../genie/skills/world-content.json) |
| Player experience and game interfaces | 25 | [player-experience.json](../genie/skills/player-experience.json) |
| Production, QA and live operations | 25 | [production-qa.json](../genie/skills/production-qa.json) |

## What changes when you wish

1. The existing settings-only and reusable add-on fast paths remain available; they do not need a new model call.
2. Every model-generation wish receives the always-on craft baseline and a deterministically selected set of specialist playbooks. The same catalog also enriches the approved-step planner and optional screenshot review. The provider, budget ledger, sandbox, engine API, existing gameplay and handoff contract remain authoritative.
3. Selection reads only fixed local bundled files. It scores exact natural-language triggers/tags, gives distinct disciplines priority, and ignores unrelated or untrusted paths. Broad polish requests without a topic receive a multidisciplinary fallback. Up to six playbooks and 9,500 UTF-8 bytes of added guidance are allowed for generation; planning chooses at most four with its own planning baseline. Actual selected titles appear in the Genie run status. No whole-industry corpus is pasted into every request; no retrieval model, embedding service, internet search or new paid call is needed at runtime. Additional prompt tokens are included in existing usage/budget estimates.
4. A changed catalog fingerprint invalidates stale cached model results. Existing authored games and settings are unchanged until a normal wish is applied.
5. Each playbook supplies concrete work recommendations and checks, tied to actual BUIDL capabilities. Genie must not invent a new engine API, claim a test passed without evidence, or claim console/physical-phone/real-user certification from a headless smoke test.

### Better testing tools

The API-model provider has three bounded test_game profiles: `standard` (keyboard/mouse scripted smoke test), `compact` (390×844 viewport using the same inputs, not a touch/device certification), and `extended` (8-second seeded random input plus measured host FPS, draw calls and triangles). Screenshot and error evidence is returned to the model. All profiles share the existing maximum test attempts; a final standard pass is required. If an optional profile discovers a failure, the repaired exact final candidate must pass that same profile/seed before it can be returned. No extra automatic model calls or price changes; the local CLI path keeps its existing automatic real-browser test and optional image review. These tools do **not** prove whether progression is fun, a combo is fair, a story resonates, or the interface is fully accessible; playbook checks make those criteria explicit and need suitable human/targeted verification.

## Selection examples

**Wish:** make it better

- Design a complete, compelling core loop
- Responsive controls and readable embodied feedback
- Responsive feedback and presentation polish
- Action feedback, resource cues and recoverable errors
- Playable vertical-slice acceptance

**Wish:** build a fighting game with combos parry and frame data

- Fighting-game frame advantage, cancels and training
- Action combat with counterplay and readable hit feedback

**Wish:** make a racing game with lap timing and touch controls

- Racing and driving: handling, checkpoint integrity and track rhythm
- Responsive touch controls and mobile layouts
- Animation timing, posing and readable game feel
- Unified keyboard, mouse, gamepad and touch input
- Responsive controls and readable embodied feedback

**Wish:** create a survival RPG with quests weather and creatures

- RPG quests, dialogue and consequence-driven player agency
- Scalable particles, weather and post effects
- Quests with clear goals, progress and rewards
- Survival, resource scarcity and crafting interdependence

**Wish:** make a competitive multiplayer arena with proper replication and anti cheat

- Competitive multiplayer fairness and meaningful match phases
- Host-owned multiplayer rules and trust boundaries
- Multiplayer reliability and fault cases
- Multiplayer lobby, ready state and reconnect experience
- Bandwidth-conscious replication and smooth presentation

**Wish:** improve lighting animation and sound design

- Game sound design and spatial feedback
- Animation state design and blending
- Lighting, shadows and atmosphere

**Wish:** add HUD inventory accessibility and gamepad support

- Gamepad control parity and navigation
- Survival, resource scarcity and crafting interdependence
- Unified keyboard, mouse, gamepad and touch input
- Accessible art, captions and sensory readability
- Accessible gameplay and interface QA

## Complete catalog

Each entry below is a playbook with roles, natural-language triggers, implementation guidance, acceptance checks and verified primary references in the corresponding JSON file. Source URLs document research provenance; Genie never fetches them while generating a wish.

### Gameplay and systems design

- **Design a complete, compelling core loop** (`design-core-loop`): creative director, lead game designer, systems designer.
- **Prototype the riskiest mechanic and deliver a vertical slice** (`design-vertical-slice`): creative director, lead designer, technical game designer, producer.
- **Responsive controls and readable embodied feedback** (`design-controls-feel`): gameplay designer, technical designer, gameplay programmer.
- **Platformer jump tuning, traversal and level rhythm** (`design-platformer`): movement designer, level designer, technical designer.
- **Action combat with counterplay and readable hit feedback** (`design-action-combat`): combat designer, gameplay animator, technical combat designer.
- **Fighting-game frame advantage, cancels and training** (`design-fighting-frame-data`): fighting game designer, combat designer, balance designer.
- **Boss encounters with phase choreography and team roles** (`design-boss-encounter`): encounter designer, boss designer, combat designer.
- **Purposeful NPC and enemy behavior with fair reactions** (`design-enemy-ai`): AI designer, AI programmer, encounter designer.
- **Racing and driving: handling, checkpoint integrity and track rhythm** (`design-racing`): vehicle designer, racing designer, level designer.
- **Shared-object sports and scoring systems** (`design-sports`): sports game designer, physics gameplay designer, multiplayer designer.
- **Card, deckbuilding and turn-based rules architecture** (`design-card-game`): card game designer, systems designer, play design specialist.
- **Strategy, grid tactics and strategic economies** (`design-strategy`): strategy designer, systems designer, level designer.
- **Survival, resource scarcity and crafting interdependence** (`design-survival-crafting`): survival designer, crafting designer, economy designer.
- **Roguelike runs and constrained procedural variation** (`design-roguelike`): procedural designer, level designer, systems designer.
- **Fair puzzle design and observable solution validation** (`design-puzzles`): puzzle designer, level designer, game designer.
- **RPG quests, dialogue and consequence-driven player agency** (`design-quest-rpg`): quest designer, narrative designer, RPG systems designer.
- **Virtual economies, sources/sinks and resource integrity** (`design-economy`): economy designer, systems designer, balance analyst.
- **Progression, unlocks and meaningful rewards** (`design-progression`): progression designer, systems designer, economy designer.
- **Difficulty tuning and balance evidence** (`design-balance`): balance designer, systems designer, user researcher.
- **Cooperative objectives, interdependence and drop-in play** (`design-cooperative`): multiplayer designer, social systems designer, encounter designer.
- **Competitive multiplayer fairness and meaningful match phases** (`design-competitive`): competitive game designer, multiplayer designer, esports design analyst.
- **Multiplayer state design, network constraints and safe handoff** (`design-multiplayer-state`): network gameplay designer, technical designer, multiplayer programmer.
- **Horror pacing, atmosphere and fair vulnerability** (`design-horror-tension`): horror designer, level designer, encounter designer.
- **Teach mechanics through safe practice and escalating mastery** (`design-mechanic-teaching`): game designer, tutorial designer, level designer.
- **Designer playtesting, telemetry and iterative decision records** (`design-designer-playtest`): game designer, user researcher, gameplay QA analyst.

### Engineering and technical direction

- **Runtime architecture and separation of concerns** (`engineering-runtime-architecture`): lead gameplay programmer, engine programmer, technical director.
- **Explicit gameplay states and transitions** (`engineering-gameplay-state-machine`): gameplay programmer, systems programmer, combat programmer.
- **Frame-rate independent timing and bounded fixed steps** (`engineering-fixed-timestep`): engine programmer, gameplay programmer, physics programmer.
- **Character locomotion and traversal** (`engineering-character-movement`): movement programmer, gameplay programmer, physics programmer.
- **Collision geometry, ground support and triggers** (`engineering-collision-and-triggers`): physics programmer, level technical designer, gameplay programmer.
- **Rigid bodies, kinematics, joints and vehicles** (`engineering-rigid-body-physics`): physics programmer, vehicle programmer, gameplay programmer.
- **Camera, aiming and cinematic transitions** (`engineering-game-camera`): camera programmer, gameplay programmer, technical artist.
- **Unified keyboard, mouse, gamepad and touch input** (`engineering-cross-device-input`): input programmer, gameplay programmer, accessibility engineer.
- **Host-owned multiplayer rules and trust boundaries** (`engineering-multiplayer-authority`): network gameplay programmer, multiplayer engineer, security engineer.
- **Bandwidth-conscious replication and smooth presentation** (`engineering-network-replication`): network programmer, engine programmer, network gameplay programmer.
- **Room lifecycle, reconnection, spectators and host migration** (`engineering-room-lifecycle`): online systems programmer, multiplayer engineer, client programmer.
- **Spatial queries and latency-aware game interactions** (`engineering-spatial-hit-validation`): gameplay programmer, network gameplay programmer, physics programmer.
- **Versioned saves and persistent world restoration** (`engineering-save-data-migration`): persistence engineer, online systems programmer, gameplay programmer.
- **Safe draft hot updates between sandboxes** (`engineering-draft-hot-handoff`): engine programmer, live tooling programmer, technical director.
- **Repeatable procedural generation and playable topology** (`engineering-procedural-worlds`): procedural generation programmer, level systems programmer, gameplay programmer.
- **Navigation, pathfinding and bounded AI scheduling** (`engineering-navigation-ai`): ai programmer, gameplay programmer, systems programmer.
- **Deterministic rule simulation and reproducible replay** (`engineering-deterministic-local-simulation`): simulation programmer, engine programmer, verification engineer.
- **Resource lifetime, pooling and reusable objects** (`engineering-object-lifecycle`): engine programmer, memory programmer, gameplay programmer.
- **Scalable rendering, instancing and level of detail** (`engineering-render-scale-lod`): graphics programmer, technical artist, rendering engineer.
- **Runtime profiling and evidence-led optimization** (`engineering-profiling-debugging`): performance engineer, graphics programmer, engine programmer.
- **Browser and hardware compatibility engineering** (`engineering-device-compatibility`): client programmer, platform engineer, accessibility engineer.
- **Safe editor authoring and stable scene identity** (`engineering-editor-authoring-tools`): tools programmer, technical designer, engine programmer.
- **Sandbox isolation and defensive validation** (`engineering-sandbox-security`): security engineer, client engineer, backend engineer.
- **Engineering verification and regression instrumentation** (`engineering-test-harness`): gameplay programmer, test automation engineer, build engineer.
- **Platform client/server engineering and release isolation** (`engineering-platform-server-client`): backend engineer, client infrastructure engineer, online services programmer.

### Art, animation, effects and audio

- **Art direction and visual identity** (`art-direction-style-bible`): art director, visual development artist, creative director.
- **Concept art and visual development** (`art-concept-visual-development`): concept artist, visual development artist, illustrator.
- **Modular environment and set dressing** (`art-environment-modular-kit`): environment artist, set dresser, level artist.
- **Spatial composition and environmental storytelling** (`art-environment-landmarks`): world artist, environment artist, level artist.
- **Character and creature art** (`art-character-readability`): character artist, creature artist, costume artist.
- **Game-ready hard-surface props and modeling** (`art-prop-modeling`): 3d modeler, prop artist, hard surface artist.
- **Topology, retopology and deformation quality** (`art-topology-deformation`): character modeler, technical artist, retopology artist.
- **glTF/GLB asset pipeline and import QA** (`art-asset-ingestion-gltf`): technical artist, asset pipeline engineer, 3d artist.
- **Materials, texture design and PBR** (`art-materials-pbr-textures`): material artist, texture artist, technical artist, look development artist.
- **Lighting, shadows and atmosphere** (`art-lighting-mood`): lighting artist, environment artist, look development artist.
- **Technical art: instancing, LOD and budgets** (`art-technical-render-budget`): technical artist, performance artist, rendering artist.
- **Procedural terrain, vegetation and biome art** (`art-procedural-biomes`): world artist, procedural artist, environment artist.
- **Rigging, skin weighting and socket attachments** (`art-rigging-skinning`): rigger, technical animator, character technical artist.
- **Animation state design and blending** (`art-animation-state-transitions`): gameplay animator, technical animator, character animator.
- **Animation timing, posing and readable game feel** (`art-motion-acting-polish`): character animator, gameplay animator, motion designer.
- **Gameplay VFX and readable telegraphs** (`art-vfx-telegraphs`): visual effects artist, combat effects artist, technical artist.
- **Scalable particles, weather and post effects** (`art-vfx-performance-lifecycle`): vfx artist, technical effects artist, performance artist.
- **Game sound design and spatial feedback** (`art-sound-design-spatial`): sound designer, audio implementer, foley artist.
- **Interactive music, composition and audio mix** (`art-music-composition-adaptive`): game composer, music designer, audio director.
- **Cinematic camera, staging and transitions** (`art-cinematic-camera`): cinematic designer, camera designer, director, presentation artist.
- **Responsive feedback and presentation polish** (`art-feedback-juice`): motion designer, game feel designer, presentation artist, ui artist.
- **Accessible art, captions and sensory readability** (`art-accessible-visual-audio`): accessibility designer, ui artist, audio designer, art director.

### Level, narrative and content design

- **Playable greybox and scale** (`world-blockout`): level designer, technical level designer, environment designer.
- **Spatial wayfinding and landmark design** (`world-wayfinding`): level designer, environment designer, game ux designer.
- **Critical path and rewarding optional exploration** (`world-exploration`): level designer, world designer, quest designer.
- **Traversal geometry and safe route testing** (`world-traversal`): technical level designer, level designer, gameplay designer.
- **Distinct biomes, districts and world regions** (`world-districts`): world designer, environment designer, level designer.
- **Bounded procedural levels and deterministic routes** (`world-procedural-layout`): technical level designer, procedural content designer, gameplay programmer.
- **Environmental storytelling through play** (`world-environmental-story`): narrative designer, level designer, environment designer.
- **Coherent factions, lore and local motivations** (`world-worldbuilding`): worldbuilder, narrative designer, game writer.
- **Playable narrative beats and story arcs** (`world-story-arc`): narrative designer, game writer, mission designer.
- **Branching dialogue and legible choices** (`world-dialogue-choice`): narrative designer, dialogue designer, game writer.
- **Quests with clear goals, progress and rewards** (`world-quest-structure`): quest designer, mission designer, gameplay programmer.
- **Quest dependency and soft-lock prevention** (`world-quest-continuity`): quest designer, narrative designer, quality assurance designer.
- **Mission layout and multiple valid approaches** (`world-mission-spaces`): mission designer, level designer, quest designer.
- **Encounter beats, readable challenge and recovery** (`world-encounter-pacing`): encounter designer, level designer, gameplay designer.
- **Puzzle progression, hints and resetability** (`world-puzzle-teaching`): puzzle designer, level designer, gameplay designer.
- **Contextual first-time experience and tutorial** (`world-onboarding`): game ux designer, game designer, level designer.
- **In-game objective HUD and information hierarchy** (`world-objective-information`): game ux designer, mission designer, interface designer.
- **Collectible families and reliable rewards** (`world-collectibles`): systems designer, level designer, content designer.
- **Fictional shops, resource faucets and sinks** (`world-soft-economy`): economy designer, systems designer, gameplay designer.
- **Co-op objectives, regrouping and roles** (`world-cooperative-mission`): multiplayer designer, mission designer, world designer.
- **Checkpoints, recovery and encounter resets** (`world-checkpoints`): level designer, mission designer, gameplay designer.
- **NPC purpose, services and bounded routines** (`world-npc-routines`): world designer, narrative designer, npc designer.
- **Campaign sequence and mechanical pacing** (`world-campaign-pacing`): campaign designer, lead level designer, game designer.
- **Reusable content modules and safe level authoring** (`world-module-pipeline`): technical level designer, content designer, technical designer.
- **Reachability and regression checks for authored content** (`world-content-validation`): technical designer, quest designer, quality assurance designer.

### Player experience and game interfaces

- **Player research and usability testing** (`ux-research-and-usability`): UX researcher, Game UX designer, Playtest coordinator.
- **Information architecture and visual navigation consistency** (`ux-information-architecture`): Information architect, UX designer, Game UI designer, UI art director.
- **Title screen and fast entry into play** (`ux-title-and-launch-flow`): Game UI designer, Creative director, UX designer.
- **Gameplay HUD hierarchy and readable status meters** (`ux-gameplay-hud`): HUD designer, Game UI designer, Gameplay programmer.
- **Game typography, contrast and text legibility** (`ux-typography-contrast`): UI visual designer, Typography designer, Accessibility specialist.
- **Interaction prompts and in-world affordances** (`ux-action-affordances`): Interaction designer, Level UX designer, Gameplay programmer.
- **Accessible action binding and remappable input** (`ux-action-binding-remaps`): Input systems designer, Accessibility specialist, Gameplay engineer.
- **Gamepad control parity and navigation** (`ux-controller-parity`): Controller UX designer, Input engineer, Cross-platform QA.
- **Responsive touch controls and mobile layouts** (`ux-mobile-touch`): Mobile UX designer, Cross-platform designer, UI engineer.
- **First-time experience and contextual onboarding** (`ux-contextual-onboarding`): Onboarding designer, Game UX designer, Tutorial designer.
- **Action feedback, resource cues and recoverable errors** (`ux-responsive-feedback`): Interaction designer, Game feel designer, HUD designer.
- **Non-color-dependent and color-vision-accessible UI** (`ux-noncolor-accessibility`): Accessibility designer, Visual UI designer, Gameplay UX designer.
- **Captions, dialogue subtitles and multimodal cues** (`ux-captions-and-audio-cues`): Accessibility specialist, Audio UX designer, Narrative UI designer.
- **Reduced motion, comfortable cameras and photosensitivity** (`ux-motion-and-photosensitivity`): Accessibility designer, Camera designer, VFX UX specialist.
- **Pause, resume, restart and destructive-action confirmation** (`ux-pause-resume-and-confirmation`): Game UX designer, Game state programmer, Accessibility specialist.
- **Player settings, accessibility options and reset** (`ux-settings-preference-model`): Settings UX designer, Accessibility specialist, UI systems engineer.
- **Save, checkpoint, continue and recovery UX** (`ux-save-and-checkpoint-feedback`): Progression UX designer, Gameplay systems engineer, Save systems QA.
- **Multiplayer lobby, ready state and reconnect experience** (`ux-matchmaking-and-lobby`): Multiplayer UX designer, Lobby systems designer, Network gameplay engineer.
- **Round results, scoreboards and rematch flow** (`ux-results-rematch`): Results screen designer, Competitive UX designer, Gameplay systems designer.
- **Safe player social interaction and quick communication** (`ux-social-communication`): Social systems designer, Trust and safety UX designer, Multiplayer UI designer.
- **Localization-ready UI and internationalization** (`ux-localization-internationalization`): Localization engineer, Localization UX designer, Technical UI writer.
- **Genre-specific interaction patterns and task-oriented UI** (`ux-genre-specific-interaction`): Genre UX designer, Game designer, Interaction architect.
- **Inventory, quest journal and dialogue choice usability** (`ux-inventory-quest-dialogue`): RPG UX designer, Narrative UI designer, Systems UI designer.
- **Responsive UI, bounded HUD work and input latency** (`ux-performance-and-input-latency`): UI performance engineer, Game QA engineer, UX designer.
- **Player experience acceptance and accessibility review** (`ux-cross-platform-review`): UX QA lead, Accessibility tester, Game producer.

### Production, QA and live operations

- **Creative brief and scope control** (`qa-design-brief`): creative director, game director, producer, lead designer.
- **Playable vertical-slice acceptance** (`qa-vertical-slice`): executive producer, game director, technical director, qa lead.
- **Milestones, dependencies and risk register** (`qa-milestones-risk`): producer, project manager, scrum master, technical lead.
- **Technical design and engine boundary** (`qa-technical-direction`): technical director, lead programmer, systems architect.
- **Revision-scoped code review** (`qa-code-review`): lead programmer, code reviewer, technical qa, engineering manager.
- **Structured player usability and gameplay playtest** (`qa-human-playtest`): qa tester, user researcher, gameplay designer, producer.
- **Automated gameplay smoke and assertions** (`qa-automated-gameplay`): qa automation engineer, gameplay programmer, test engineer.
- **Regression and compatibility matrix** (`qa-regression-matrix`): qa lead, automation engineer, release engineer.
- **Bug reproduction and severity triage** (`qa-bug-triage`): qa lead, game tester, support engineer, producer.
- **Multiplayer reliability and fault cases** (`qa-multiplayer-reliability`): network programmer, multiplayer qa, online engineer.
- **Frame-time and rendering profiling** (`qa-performance-profiling`): performance engineer, rendering programmer, technical artist, technical qa.
- **Asset, memory and responsiveness budgets** (`qa-performance-budgets`): technical director, performance qa, technical artist, web engineer.
- **Device, browser and platform readiness matrix** (`qa-device-compatibility`): compatibility qa, certification tester, release producer.
- **Internationalization and localization QA** (`qa-localization`): localization engineer, localization qa, translator, ui designer.
- **Accessible gameplay and interface QA** (`qa-accessibility`): accessibility specialist, accessibility qa, ui programmer, game designer.
- **Diagnostics, event design and QA telemetry** (`qa-telemetry`): analytics engineer, qa analyst, observability engineer, live operations analyst.
- **Player safety and multiplayer social controls** (`qa-player-safety`): trust and safety designer, community manager, online qa, game director.
- **Player data minimization and access boundary** (`qa-data-privacy`): privacy engineer, security qa, technical director, data steward.
- **Rewards, currency and transaction integrity** (`qa-economic-integrity`): economy designer, backend security engineer, financial qa, technical director.
- **Release readiness and evidence gate** (`qa-release-gates`): release engineer, qa lead, producer, publisher.
- **Rollback, saved state and revision migration** (`qa-rollback-save-migration`): release engineer, persistence programmer, technical director, regression qa.
- **Asset provenance, licensing and intellectual property** (`qa-asset-rights`): producer, licensing coordinator, art director, content qa.
- **Maintainable game revisions and handover** (`qa-maintainability`): lead programmer, tools engineer, technical writer, engineering manager.
- **Live operations, incident response and recovery** (`qa-live-operations`): live operations manager, site reliability engineer, support lead, release engineer.
- **Post-launch feedback and iteration cadence** (`qa-postlaunch-iteration`): live game producer, community manager, product analyst, game director.

## Maintenance and verification

- Use the checked-in JSON schema: `id`, `title`, `roles`, `tags`, `triggers`, `guidance`, `checks`, and `sources` (title + HTTPS URL). Discipline IDs are unique and prefixed. Verify content against the current `engine/API.md` and `CONTRACT.md`, cite primary official/developer sources, and keep guidance original.
- Run `node --test test/professional-skills.test.ts` for schema, selection, prompt injection boundary, provider/plan integration, cache behavior, profile limits, evidence and final-candidate gating. With Chrome configured, run `node --test test/professional-skills-browser.test.ts` for the real runtime profiles (fake model, no paid calls).
- Follow with relevant existing Genie, route, add-on, engine and server tests; use actual Studio and device testing before releasing any user game. Do not use a real wallet or production model account in fixtures.
- No live model inference has been run by this implementation's verification fixtures. Evaluate future quality with opt-in A/B game-generation tasks and explicit human playtesting rather than treating the new prompt as proof of a subjective quality gain.
