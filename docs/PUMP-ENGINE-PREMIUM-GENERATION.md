# Premium generation pipeline

The upgrade changes how Genie designs and verifies games. It is not a promise that every generated game will look professionally produced on the first attempt.

## Default workflow
1. Infer a genre-aware written style board, or preserve the existing revision's deliberate art direction. The boards cover role colors, silhouettes, material families, composition, motion, UI and a described thumbnail. These are design proposals, not generated concept images.
2. Prefer the user's authorized original models when they suit the brief. Otherwise use the 12 local, original PBR props in three coherent style families, attach a compatible authored composition recipe, or build a custom asset. No remote asset or paid provider is required for these built-ins.
3. Build a compact, playable route or encounter with a recognizable focal point, readable objectives, layered scenery and a clear finish.
4. Attach presentation-only motion and genre-led menus/status HUD. Keep collision, rules, score, state handoff and multiplayer authority separate from local visual quality.
5. Render actual opening and after-play frames in the existing sandboxed headless browser. A bounded PNG analysis measures visible contrast and spatial occupancy, not beauty or artistic quality. API generation can inspect returned screenshots; a complete CLI generation can use its existing bounded metered screenshot review. No additional asset-provider account is required.
6. Explicit complete-game requests require a four-step declarative start/progress/finish/retry vertical-slice contract and real screenshot evidence. A failed check cannot pass by deleting the test; repair stays bounded and the last good revision stays playable. Minor edits retain compatible existing contracts and do not trigger a wholesale redesign.

## The reference game
The Last Signal is an authored reference game in `games-templates/last-signal`, not a default starting area. New creator projects still begin in the universal Open Field. The reference game demonstrates a cohesive sci-fi outpost. Start the mission, use the nearby relay, follow the marked route to the remaining two, and restart after restoring all of them. The host validates nearby interaction, holds common progress, and resets the mission. Guests share the objectives, not the host's private menus. This is a small authored example, not a generated-game art benchmark.

See [Engine API](../engine/API.md) for exact helper methods. No claim about GPU performance or aesthetic quality on a real target phone/console follows from browser checks.

## Scope
The art board is deterministic and revision-local; the actual result depends on the game code, source models and provider. The visual evidence gate is intentionally limited to real images and measurable blank-output signals. A passing gate means tested behavior and rendered evidence, not that a human or vision model approved the art. Larger authored model collections, physical-device QA and independent subjective visual evaluation remain valuable next steps.
