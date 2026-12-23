# Reproducible game creation quality benchmark (v1)

This benchmark measures whether a platform can produce a playable game from the same prompt, not whether source code compiles. It deliberately separates browser smoke diagnostics from actual genre-specific gameplay, visual assessment, stability, cost and latency. It does not claim a competitive result from a local template.

## Five fixed game briefs

The exact prompts and versioned SHA-256 identifiers come from `node bench/quality.mjs briefs`. Use the complete prompt unchanged across products. This table is a summary, not an alternate prompt.

| Case | Genre | Essential play checks |
|---|---|---|
| hoop-race | Third-person racing | Ordered checkpoints, finish once, retry/best time, meaningful different times |
| arena-dodge | Action survival | Hit vs miss, telegraph/dodge, wave progression, result/restart |
| crystal-platformer | Platform puzzle | Locked exit, moving platform, checkpoint/fall, collect/win/reset |
| garden-defense | Strategy | Purchase accounting, placement validity, distinct tower roles, waves/result/reset |
| moon-miners | Two-player cooperative | Same-session join, shared objective, disconnect/rejoin, shared win/reset |

Each case has four specific mechanics plus a cross-device controls check, three art-direction checks (palette/coherence, readable game/HUD, action feedback) and two stability checks (three cold launches with 60 seconds active play on each, three restarts). The script computes a separate fraction of passed checks in each category **only after all checks in that category have been reviewed**. Otherwise the score is null, with explicit pass/fail/unverified counts. No automatic visual aesthetics verdict is inferred from an image, no genre-specific objective from a generic input bot.

## Competitor coverage to collect

The selection below reflects different creation workflows; product capabilities are from their own documentation, not a completed benchmark. For this initial release, every cell for generated game quality, stability, cost and latency is **not run**. If a platform cannot support the shared prompt and required export, record the limitation explicitly; don't alter the brief to manufacture a pass.

| Platform | Relevant workflow | Output comparison |
|---|---|---|
| BUIDL | Prompt-to-game JavaScript/Three.js sandbox and automatic checks | Not run (fixture only) |
| [Spawn 7](https://www.spawn.co/docs/spawn-7) | Engine with typed synchronized fields, WebGPU, build-room links | Not run |
| [Grotto Studio Local](https://github.com/snapss-dev/grotto-studio-local) | Desktop agent-based game creation using an existing account plan | Not run |
| [Rosebud AI](https://rosebud.ai/3d-game-maker) | Browser-based prompt-generated 3D games and iterative playtesting | Not run |
| [GDevelop](https://gdevelop.io/features) | AI-assisted game creation with 2D/3D and event-based engine | Not run |

## Test procedure

1. Create a clean new project on each platform, with its nearest equivalent native blank or default starting world. Record platform/version/model and the initial template, device/browser, and any automatic repair behavior. BUIDL uses the shipped `blank` starter because that is the real creator flow; the runner retains that exact starter, which is not literally empty. Note differences rather than treating them as hidden advantages.
2. Start the clock immediately before submitting the exact brief; stop once the playable candidate is delivered, including the platform's automatic checks/repair. Count provider-reported generation cost if available. Do not include human revisions or later testing time; report those separately. No manual edits or additional prompts in first-pass rounds. Review the unchanged result.
3. Play at desktop (1280×720, keyboard/mouse) and phone-size (390×844, touch, ideally a physical phone). Follow the common rubric and case actions. Record video, screenshots, console/errors or a textual observation log for each assertion, including failures. For two-player tests use two independent sessions. For art, a human reviewer should capture the specified moments and explain their verdict. Run the same steps in each product, with the same time cap and hardware where feasible. For a fair art judgment use the same reviewer or blinded independent review.
4. Repeat three independent generation attempts per case for a meaningful comparison (a single attempt is a smoke comparison). Use a unique run ID per trial. Record all failures and unavailable trials. Export/share privately; do not publish or use real accounts' private play data as evidence.
5. Compare like measures: actual billed USD vs actual billed USD; API-list estimates vs API-list estimates. Subscription credits or included generations may be reported in evidence but USD stays null unless a true incremental cost is available. Review coverage and complete trial counts before drawing conclusions. Avoid ranking an untested competitor.

## Commands

Print the briefs (including check descriptions):

```sh
node bench/quality.mjs briefs
```

Run a no-model diagnostic on a shipped starter using the same sandboxed browser harness as Genie. This is **fixture-only**, never a score for the prompt:

```sh
node bench/quality.mjs fixture --case crystal-platformer --template blank --out ./data/quality-fixture
```

Use a new empty output path each run. The runner refuses to overwrite it. `GENIE_CHROME_PATH` may point to an installed Chromium executable. The output includes the exact tested source, source hash, desktop/phone screenshots when available, seeded eight-second bot smoke statistics/errors, and a manifest. Phone-size smoke uses a viewport; it does not certify real touch devices. The current harness also records its own gameplay-probe diagnostics (not substitutes for shared rubric). A missing screenshot is reported explicitly. Browser infrastructure errors are reported as unavailable, rather than pretending a candidate failed.

Actual model run (do **not** run unless spending the configured API account is authorized):

```sh
node bench/quality.mjs generate --case hoop-race --out ./data/quality-race-1 --allow-paid --max-usd 2
```

Set an API provider and model through the existing Genie configuration outside the command. The script never auto-loads `.env`, never invokes the subscription CLI, and never calls a provider for fixture/init/briefs/compare modes. Each actual run uses an isolated data directory/cache and retains starting source, generated game, generation event timings, API-list cost estimate and browser artifacts. The dollar amount is a **soft admitted-work budget**, not a guaranteed hard charge cap: the existing Genie accounting may overrun the limit on the last admitted call. The runner records partial reported usage when a call fails; unknown actual billing stays unknown. For a strict vendor-side cap, configure it with the vendor before running. Run one case at a time and keep output out of git (e.g. under ignored `data/`).

For another platform (or manual review), create a fillable manifest:

```sh
node bench/quality.mjs init --case hoop-race --platform competitor-name --out ./data/competitor-race-1
```

The directory includes the full prompt and rubric. Use the platform normally, without circumventing access requirements. Set `runId`, `generatedBy` (platform/model/start template/version), `generation.status` (success/partial/failed/not-run), `elapsedMs`, optional `costUsd` and `costKind` (actual-usd or api-list-estimate); otherwise keep null. Add evidence for each measured generation and reviewed check. Individual checks use pass/fail/not-run, concise notes, evidence references. Example:

```json
{"status":"pass","notes":"Crossed hoop 2 first; counter remained 0; then hoop 1 advanced to 1.","evidence":[{"file":"ordered.mp4","sha256":"<64 hex characters>"}]}
```

Copy evidence to the manifest directory, compute a file hash portably with `node -e "const fs=require('node:fs'); console.log(require('node:crypto').createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex'))" FILE`, and use the exact reference. For a retained exported game, set `artifact` to its evidence reference and `artifactSha256` to the same hash; set `artifactKind` to source/export as appropriate. Where export isn't supported, retain a gameplay recording and set kind to recording instead. Success and partial entries require one hashed retained result. Partial intermediate candidates are retained but never counted as completed generation or given completed-manual-review scores. Keep each evidence file below 100 MiB (split long videos). References must be relative paths inside the run directory, and modified/missing evidence is rejected. Hashes pin artifacts; they **do not prove the truth of a human's observations**.

Then compare any number of validated manifests:

```sh
node bench/quality.mjs compare ./data/quality-race-1/manifest.json ./data/competitor-race-1/manifest.json
```

The JSON comparison contains per-platform case coverage, individual trial rows and a separate fixture section. A missing case has no runs and an unreviewed check has no score. Duplicate trial IDs for a case/platform/source, altered prompt identities, unsupported money metrics and evidence integrity mismatches are rejected. No overall winner is invented.

## Initial baseline

No real model/competitor generation or external account calls were made in this implementation. All five prompt-generated cases remain **not run** on BUIDL and on competitor platforms. A no-spend browser fixture run is recorded below; it exercises the evidence pipeline itself, not prompt fidelity.

On the development checkout based on master `4fc3177b102fc4bac055238c62fca1b799d6b970` with in-progress art-direction changes, Dec 23 2026 UTC, the installed system Chromium failed to launch (infrastructure unavailable, both profiles). A second run using packaged headless Chromium 158.0.1, software rendering, successfully executed the existing blank starter (SHA-256 `27951d06262fbca4ccdf6fda5b3d953b9de1302b1be402e39b51193eec2e57f6`) with seed 42207 and requested eight-second bot activity. Browser execution elapsed times include launch/boot/input/snapshot overhead, not generation:

| Profile | Generic smoke | Browser elapsed | Measured bot interval | Rounded FPS | Screenshot |
|---|---|---:|---:|---:|---|
| Desktop | Pass, no runtime errors reported | 40,455 ms | 20 s | 1 | Unavailable |
| Phone-sized viewport | Pass, no runtime errors reported | 47,532 ms | 16 s | 1 | Captured |

Phone screenshot SHA-256: `7b0659ae56c7fb9a40407f706d104a0253d78dc8b263bf3aa14fa6caa64a5068`. These are local diagnostic artifacts, not production device measurements. The very low software-rendered FPS, input overhead and missing desktop screenshot mean this is **not** a performance certification or evidence of art/gameplay quality. No manual rubric checks, cost or generation latency were measured. Fixtures and unrun competitor entries remain excluded from competitive scoring.

A final desktop verification with the new gameplay probe enabled passed the generic browser checks in 31,763 ms (9 s measured bot interval, 2 rounded FPS, 79 draw calls and 7,302 triangles). It captured a screenshot, observed 25 advancing simulation frames and up to 6.79 horizontal movement units. HUD/shared-state change and objective completion were explicitly **unverified** because the starter has no gameplay contract. The runner successfully validated that manifest and compared it with an unrun manual example, leaving all shared rubric scores null.
