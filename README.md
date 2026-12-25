<p align="center">
  <img src="web/public/art/hero-pump-engine.webp" alt="Pump Engine concept artwork" width="960" />
</p>

# Pump Engine

**Build the game you wish existed.**

Pump Engine is an open-source, self-hostable platform for creating, playing, testing and publishing original multiplayer 3D games in the browser. Describe a game to **Genie**, its built-in AI game developer, or build by hand using the visual world editor and JavaScript. Start playing before your idea is finished, iterate while your world is running, and invite friends with a link.

[MIT licensed](LICENSE) · Node.js 24+ · TypeScript / JavaScript · Three.js · Rapier · React · WebSockets · SQLite

> The main web platform and runtime are usable today. The separately maintained portable runtime is an opt-in developer prototype, not a claim of native console, mobile or VR support. The screenshots and concept art represent the project, not a guarantee of AI-generated visual quality.

## Visual quality and live public data

The engine includes 52 hash-pinned, freely licensed curated assets: 16 authored GLBs (including an optional rigged humanoid with 12 vetted clips) and 36 PBR scan maps. New worlds can use blended measured-scale terrain, bounded streamed vegetation, deterministic analytic sky and fog, adaptive two-cascade sun shadows, and terrain-aware locomotion. Optional cached reflection zones, approximate static baked irradiance, UV lightmaps, dielectric water, rain/snow, decals, projected LODs, instancing and spatial reconstruction provide a richer visual toolbox. Existing games retain their style. See the [premium graphics roadmap and authoring guide](docs/PUMP-ENGINE-PREMIUM-GRAPHICS.md) for the actual implemented capabilities and remaining renderer work.

Genie can perform explicitly requested public web research once an operator configures its search provider. Running games can request approved read-only sources such as encyclopedia facts through a bounded server-side broker. Direct external network access remains blocked; external data does not control authoritative game state. See the [public data and research guide](docs/PUMP-ENGINE-PUBLIC-DATA.md) and [asset library guide](docs/PUMP-ENGINE-CURATED-ASSETS.md).

## What you can build

Every new project starts in an unobstructed open field with almost 1,000 square miles of streamed terrain available to build on. Add racing, traversal, cooperative objectives, combat, physics interactions, puzzles, platforming, quests, inventories, progression, UI and your own game rules. The engine provides building blocks; a game's depth and finish depend on its authored logic, content and testing.

### The creation loop

1. **Create** a private playable world from the universal open field, manually or with a prompt. AI generation is optional and submitted explicitly.
2. **Build** with Genie, the visual scene editor, assets, reusable game features, or the embedded code editor. Bring collaborators into your draft workspace.
3. **Play** while a change is prepared; the current draft remains live until a compatible, tested replacement is ready.
4. **Test** the exact revision, review real gameplay observations, fix broken mechanics, compare checkpoints, and restore a known-good version when needed.
5. **Publish** deliberately, share your game's link and let friends join its live rooms. Continue developing your private draft separately.

## Features

| System | Included capabilities |
|---|---|
| AI game development | Streaming wish execution; settings, quick edits and deep builds; scoped context and constraints; bounded repair, cache and reusable feature installation; reload-safe wish journal, cancel, review/apply and version history. |
| Professional game craft | 147 task-aware playbooks spanning game design, engineering, art/audio, world/content, player experience and production/QA. Automatic specialist guidance, genre-aware revision-local art boards, small playable-slice planning, 12 local PBR props, scene recipes, motion polish and game UI. |
| Game runtime | Real browser 3D, adaptive local graphics tiers, filmic color/exposure, budgeted shadows and optional glow, procedural surface materials and reflection probes, improved terrain/sky/nature and bounded VFX, rigs/animation, physics, movement, cameras, interactions, shared objects, NPC behavior and HUD. |
| Creation Studio | Full-screen game with one typing line and a tools menu, project dashboard, searchable scene hierarchy, object properties, multi-selection, transform/placement tools, snapping, camera views, editor undo, code editing, contextual attachments and revision explorer. |
| Assets | Personal/project library, import and upload validation, interactive GLB previews, image/audio previews, tags, favorites, collections, saved search, reusable add-ons and licensed community packs. Optional configured generation providers support paid model, rig, art/audio and related jobs. |
| Playtest and release | Isolated real-Chromium test runs, explicit new-game scenarios, observable gameplay checks, seeded solo/duo/mobile viewport profiles, diagnostics, performance statistics, cancellation, exact-revision test receipts, reviewed release gate and restore-as-new checkpoint. |
| Live iteration | Transactional draft iframe handoff, prepare/verify/activate/rollback, compatible position and runtime state transfer, retained connection and room snapshot, optional game-owned JSON capture/restore hooks. |
| Multiplayer | Public/overflow and private rooms, configurable 1–24 player capacity, spectators, exact-room invitations, host-run shared state, host migration, bounded 30-second reconnect, peer state and save continuity, pinned public revisions and stale-invite protection. |
| Collaboration and community | Builder invites with scoped permissions, game budgets, private drafts, published and unlisted games, discovery, genre/mode/style filters, remixing, likes and wish boards with votes. |
| UX and accessibility | Responsive homepage, creation, project, marketplace, documentation, account, tools, developer dashboard, studio and player pages; compact game chrome, keyboard navigation, focus restoration, reduced-motion support, desktop/mobile viewport layouts and actual game-cover handling. |
| Integrations | Optional wallets, email login, account linking, creator utilities, scoped API keys, dependency-free JavaScript SDK / CLI / MCP server, agent integration and chat-agent package. |
| Economy (optional) | Solana wallet flows, per-game items, token gates, limited play sessions, creator budgets, spend ledger, credits/funding, supported token launch and fee collection flows, pack terms and known usage attribution. |
| Engineering/quality | Bounded provider spend accounting, source and revision validation, route and render metrics, local Git game version support, automated test suites, fixture-only benchmark and opt-in five-game evaluation harness. |

### Built-in genre mods

Compose 240 executable game-rule foundations across 12 genres. Browse the official gameplay packs on the Packs page (/packs), filter the catalog, select a starter combination and carry it into Create or Genie. These are reusable gameplay state machines, not complete games or networked ranked services. See the [genre mod library guide](docs/PUMP-ENGINE-GENRE-MODS.md). The project also includes the [grillmegames design-interview skill](.agents/skills/grillmegames/SKILL.md) for a coding agent working in this repository; invoke it before building an underspecified game. It is a project skill, not a Genie wish-line mutation command.

### Genie: a game developer out of the box

Genie uses the actual engine API and the current draft as context. Explicit complete-game requests require a playable start/progress/finish/retry scenario, captured opening and after-play frames, and a bounded render-evidence check. The automated visual gate identifies nearly blank screenshots, not subjective art quality. Generated candidates and reusable code undergo isolated testing before they replace the current draft. Failed checks feed the repair loop, and an unsuccessful candidate cannot silently remove objective assertions just to pass. Ordinary validated settings such as lighting presets, movement speed and gravity can update without rewriting the game or calling a model. See the [premium generation workflow](docs/PUMP-ENGINE-PREMIUM-GENERATION.md) and inspect the authored Last Signal reference game; new projects still start in Open Field.

Every meaningful build is revision-bound. Genie's **147 playbooks** cover the core disciplines of professional game production, from combat and progression to animation, audio, level design, accessibility, performance and QA. A revision-local style reference guides palette, materials, shape, lighting, motion, effects, audio and HUD consistency without automatically restyling an existing game.

The latest gameplay tests distinguish successful rendering from actual actions and observed outcomes. Passing a bounded scenario is not proof that an entire game is balanced, complete or fun; legacy games without a scenario report objective checks as unverified.

### Adaptive Genie Studio

Choose your own level of autonomy: manual wishes, explicit guided milestones, or a finite approved automatic roadmap. Start from a playable world, optionally use the interactive Grill Me interview, keep a short private editable brief, and define measurable acceptance checks. Each stage builds against the exact current revision, preserves the last working game while validation runs, and uses a funded daily project budget. Optional mentor mode links relevant Academy lessons. Automatic next-day resumption is opt-in, and publishing remains a separate deliberate action. See the [adaptive studio guide](docs/ADAPTIVE-GENIE-STUDIO.md) for workflow, budget and verification details.

Genie also ships a local engineering reference library (147 techniques and 223 licensed implementation guide texts, 21 goals and 13 ordered packs), automatically retrieves only relevant excerpts, and can look up detailed technical contracts through a bounded read-only local tool. These are engineering references, not preimplemented runtime features. See [the technique-library guide](docs/GENIE-TECHNIQUE-LIBRARY.md) for attribution, limits, refreshing and verification.

### Realistic graphics foundations

Use licensed, pinned industrial models and physically based surface maps from the curated library, modular interiors, motivated fixture lighting and opt-in adaptive rendering that preserves a consistent art direction. The underground facility template is a playable visual benchmark, not a claim of AAA hardware performance. Full-game AI builds require trusted gameplay and screenshot evidence; failed candidates retain the last working version. See the [engine API](engine/API.md) for capabilities and the [asset notices](THIRD_PARTY_NOTICES.md) for provenance. Before releasing Genie changes, run the [reliability gate](docs/GENIE-RELIABILITY-GATE.md): `npm run verify:genie` and `npm run verify:genie:browser`.

### Large open-world foundations

Optional seeded, finite chunk-streamed worlds support up to approximately 1,000 square miles (51 km square) with analytic character collision, local LODs, streamed regional props, bounded sparse state, and local multiplayer presentation interest. Try the playable Far Meridian starting world to travel between distant survey stations. The [large-world guide](docs/PUMP-ENGINE-LARGE-WORLD-EXPEDITION.md) describes the current limits; this is not an unlimited world, a fully authored map or a larger player-cap claim.

### Multiplayer community

Discover games by connected players in their current public rooms and recent public community activity. Friends can form a persistent party and explicitly follow its leader into another published world. The player directory uses opt-in public profiles, separate discoverability, achievement visibility and contact controls. Players customize their avatar, bio, banner, theme, pattern and accent, pin up to six published games and six earned achievements, and optionally showcase their real creator-team roles. Game-reported awards are labeled separately from platform-recorded milestones; private projects remain private. Game chat, private messages, blocking, reports, creator feedback with votes and roadmap statuses, owner announcements, public release history, creator-controlled remix permissions, weekly game jams and multiplayer event RSVPs give creators and players a shared home. See the [community guide](docs/PUMP-ENGINE-COMMUNITY.md) for access, retention and testing details.

### Free game development academy

The Docs route (/docs) is a free, self-paced game-development academy: 48 one-hour original college-style modules (48 suggested study hours) across game design, engineering, art and audio, worlds/levels, player experience, and production/QA. Each module offers a 5-minute opening, 25 minutes of lecture and retrieval practice, a 10-minute worked case, a 15-minute applied lab with a four-part assessment rubric and downloadable worksheet, and a 5-minute scenario assessment and reflection. The original lessons remain as optional recap/practice. The reading room indexes primary-source and practitioner links. Lab checklists, answers, reflections and completion are saved on this device; no AI calls, paid credits, sign-in, or external submission required. This is not an accredited course. The engine reference remains at /docs?view=reference with its existing section anchors.

## Quick start (local development)

Requirements: **Node.js 24 or newer**, **npm 11.21.3 or newer**, and Chrome or a compatible Chromium executable for automated browser testing. AI, external asset-generation providers, hosted accounts and blockchain services are optional.

```bash
git clone https://github.com/KelbyFromTexas/buidl.git
cd buidl
npm ci
npm run build
npm run dev
```

Use the pinned npm release for a reproducible clean dependency install (older npm 11 versions may reject optional peer lock entries): `npx --yes npm@11.21.3 ci`. The project disables dependency lifecycle scripts, including the vulnerable optional native bigint-buffer build. Do not turn these scripts on or manually compile the optional binding in production. See [dependency safety and deployment verification](docs/RELEASE-HARDENING.md).

Open `http://localhost:8787`. Untrusted game code runs on the separate game origin `http://127.0.0.1:8788`. Use those two distinct origins; do not collapse them into one hostname/origin in production. Without a configured model, choose **Build manually** and edit the open field; no AI request is made. Legacy named templates stay available through the explicit developer API and in existing saved games.

For a hot-reloading UI development session, set `APP_ORIGIN=http://localhost:5173` and run `npm run dev` and `npx vite web` in separate terminals. Start with a fresh, disposable data directory when testing changes.

### Configure Genie and optional services

Copy [`.env.example`](.env.example) to `.env` and fill in only the integrations you want to enable; never commit that file. The platform can run in manual mode without any paid provider.

| Setting | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_PROFILE` | Enable API-backed Genie (provider usage may incur charges). |
| `GENIE_X402`, `GENIE_X402_KEY_FILE` | Buy model calls one by one with USDC over x402, without an API key; see [operations](docs/PLATFORM-OPERATIONS.md). |
| `GENIE_LOCAL_CLI=1` | Enable the configured local developer CLI on a private loopback installation; not a public shared account. |
| `GENIE_MODEL`, `GENIE_FAST_MODEL`, `GENIE_ROUTER_MODEL`, `GENIE_FALLBACK_MODEL` | Select provider models and routing behavior. |
| `GENIE_DAILY_BUDGET_USD`, `GENIE_DAILY_LIMIT`, `GENIE_GLOBAL_DAILY_LIMIT`, `GENIE_CONCURRENCY` | Configure spend admission and request limits. An already admitted provider call may exceed its estimate. |
| `GENIE_REQUIRE_LOGIN`, `GENIE_WISHERS` | Limit who can invoke paid model work. |
| `GENIE_CHROME_PATH` | Path to an installed Chrome/Chromium executable for browser playtests. |
| `APP_ORIGIN`, `GAME_ORIGIN`, `PORT`, `GAME_PORT`, `HOST` | Distinct app and game origins and listen addresses. |
| `DATA_DIR`, `TEMPLATES_DIR`, `GAMES_REPO` | Persistent data, starter worlds and optional Git version storage. |
| `PRIVY_APP_ID`, `PRIVY_VERIFICATION_KEY` | Optional email/account login and embedded wallet integration. |
| `MESHY_API_KEY`, `TRIPO_API_KEY`, `ELEVENLABS_API_KEY` | Optional paid asset-generation services; off without credentials. |
| `SOLANA_NETWORKS`, `SOLANA_MAINNET_SENDS`, `SOLANA_MAINNET_LAUNCHES` | Optional supported networks and separately gated real-money features. Leave disabled when developing. |

The [operator reference](docs/PLATFORM-OPERATIONS.md) covers deployment, reverse proxy configuration, rates, budgets, the API/SDK, marketplace terms and wallet integrations. For changing the public hostname, configure `APP_ORIGIN`, `APP_DOMAINS` and `OLD_APP_ORIGINS` as documented; old addresses can transfer an authorized account to the new one. Keep one running server per data directory, back it up and do not commit its contents.

## Engine architecture

The current production runtime executes untrusted game code in a restricted browser iframe. The web application owns account authentication, authorization, wallet prompts, asset access, WebSocket relay, revisions and model jobs. Games receive only documented game capabilities, not provider or wallet credentials.

```text
Creator / Player (React UI)
  ├── Studio editor · Genie wishes · test/preview · revisions
  ├── Auth / API / budget ledger · assets · release controls
  └── Isolated game-origin iframe
        ├── Game.js + documented world API
        ├── Three.js renderer · Rapier physics · input/audio/VFX
        └── Parent-mediated room, save and wallet requests
                            │
                      WebSocket room relay
                            │
                  Other browsers in the same release
```

| Directory | Responsibility |
|---|---|
| [`engine/`](engine/) | Production runtime, scene kit, physics, rigs, input, editor protocol, state handoff, UI/game APIs. |
| [`games-templates/`](games-templates/) | Original runnable starting worlds with project-local visual references. |
| [`genie/`](genie/) | Provider adapters, routing, budgets, prompts, skills, gameplay QA, bounded repair and metrics. |
| [`web/`](web/) | Responsive public site, creator workspace, asset library, live player and release UI. |
| [`server/`](server/) | HTTP APIs, accounts, assets, storage, publishing, room relay, auth, ledger and services. |
| [`sdk/`](sdk/), [`plugin-genie/`](plugin-genie/), [`genie-agent/`](genie-agent/) | Scoped tool/agent integration and social chat-agent package. |
| [`portable/`](portable/) | Separate opt-in runtime experiment: typed entities, deterministic simulation, rendering adapters, input, networking, persistence and release tooling. |
| [`bench/`](bench/), [`test/`](test/) | Reproducible diagnostics, browser fixtures, functional regressions and evidence-driven benchmark tooling. |
| [`cloudflare/`](cloudflare/), [`scripts/`](scripts/) | Deployment and operator utilities. |

### Portable runtime prototype

The opt-in portable modules explore typed component schemas, fixed-tick seeded simulation, snapshot/restore/replay, authority-validated commands, projected state and delta replication, descriptor rendering, symbolic input, physics/motion, capability adapters, package manifests and release validation. They include a local cooperative beacon demo. This is a separate developer prototype; it does not replace the production browser runtime or certify native-device exports.

```bash
npm run portable:build
npm run portable:demo
npm run portable:test
```

See [roadmap](docs/PORTABLE_ENGINE_ROADMAP.md) and [authoring tooling](docs/portable-tooling.md).

## Development and testing

```bash
npm run typecheck
npm run build
npm test
```

Browser tests require compatible Chromium and a built app. Core tests use isolated game fixtures and fake model/service providers; individual optional chain tests need a private Solana validator (see `test/validator.ts`). Never configure production data or live accounts for fixture tests. Viewport checks are not physical device or native certification.

For the game-quality benchmark, use the no-provider fixture workflow and the fixed genre prompts:

```bash
node bench/quality.mjs briefs
node bench/quality.mjs fixture --case crystal-platformer --template blank --out ./data/quality-fixture
```

The benchmark evaluates mechanics, visual direction, stability, elapsed generation time and spending independently, with hashed artifacts and explicit unverified results. The fixture runs do not measure actual prompt-generated gameplay or establish a production comparison. Only run paid generation if you have configured a provider and approved a budget. See [benchmark guide](docs/BUIDL-GAME-QUALITY-BENCHMARK.md).

## Documentation

- [Game authoring API](engine/API.md) and [build/security contract](CONTRACT.md)
- [Professional development playbooks](docs/GENIE-PROFESSIONAL-SKILLS.md), [gameplay scenario testing](docs/GENIE-GAMEPLAY-PLAYTEST.md), [coherent art direction](docs/GENIE-ART-DIRECTION.md)
- [Studio creator workflows](docs/buidl-ui-implementation.md), [sitewide interface](docs/BUIDL-SITEWIDE-DESIGN.md), [homepage design](docs/BUIDL-LANDING-PAGE.md)
- [Rendering quality and art tools](docs/PUMP-ENGINE-GRAPHICS.md)
- [Seamless draft updates](docs/HOT-HANDOFF.md), [multiplayer reliability](docs/BUIDL-MULTIPLAYER-RELIABILITY.md), [quality release](docs/BUIDL-QUALITY-RELEASE.md)
- [Operator and integration reference](docs/PLATFORM-OPERATIONS.md), [portable runtime roadmap](docs/PORTABLE_ENGINE_ROADMAP.md), [quality benchmark](docs/BUIDL-GAME-QUALITY-BENCHMARK.md)

## Security, hosting and limitations

Pump Engine is a development platform, not a fully independently audited financial or game-hosting service. **Treat every generated or uploaded game as untrusted.** Keep distinct HTTPS origins, preserve the frame's sandbox and Content Security Policy, restrict model-provider credentials, set access/rate limits, and configure a trusted reverse proxy correctly. Use disposable test data and test networks first. A model call or asset job already in progress can overrun a soft estimate; use vendor-side spending caps when necessary.

Live production rooms currently use a player-hosted relay, so clients should not be trusted to decide valuable financial rewards or ranked results. The bounded reconnect window retains state in the current server process, not across restarts; game-specific state schemas and arbitrary cross-release migrations are the author's responsibility. Publishing never silently swaps an incompatible public session. Wallet approvals take place outside the game frame and player wallet private keys are not held by the app; never enter a seed phrase in a game. Optional token and fee flows are not independently audited and must be explicitly configured before real-money use. Other creator integrations and real physical-device coverage vary by configuration.

## Contributing

Issues, bug reports, tests, runtime improvements, documentation, templates and original or properly licensed assets are welcome. Keep changes scoped, include reproducible verification steps, and avoid committing tokens, wallet keys, `.env` files or private data. Preserve third-party attribution and the separation between the browser game runtime and privileged app/server capabilities. Use an isolated branch and review passing tests before merging.

## License

Pump Engine's original source code and documentation are available under the **[MIT License](LICENSE)**. You can use, modify and distribute the software, including commercially, under the license terms. Font software, adapted character assets, dependencies, user-contributed content and third-party services retain their own terms; see [third-party notices](THIRD_PARTY_NOTICES.md). The software license does not grant rights to third-party trademarks or imply endorsement.
