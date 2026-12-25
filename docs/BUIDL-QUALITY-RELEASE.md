# Game creation quality release

This release strengthens the existing Genie → Studio → Play workflow rather than replacing the engine. The goal is to get creators to a real working game sooner, catch functional regressions before attaching a revision, and keep a single visual identity as a project evolves.

## What is shipped

| Workstream | Behavior | Scope of evidence |
|---|---|---|
| Automated gameplay QA | Isolated Chromium drives actual keys/clicks and observes simulation motion, HUD and shared state. Declarative game-defined assertions block broken candidates. New games created from the launchpad require an input-driven assertion even if the concept is only a noun phrase. API and CLI repair loops receive bounded failure details, and cached/reusable code is checked before use. | Scenario outcomes, not an entire game or human-quality guarantee. Runtime errors and missing/unverified assertions are distinguished. |
| Creator first run | Clear pathways into a playable starter, an AI-generated game, or a manual world. Preserve the initial idea, identify configured-vs-unavailable Genie, and explain budget use before submission. | Private drafts; no implicit AI generation or publication. |
| Multiplayer continuity | Room-aware invite links, same-seat reconnect and bounded grace periods. Protect room snapshots, last-known position/state and the new release's saved state from an old host. | Existing compatible sessions only. Public games are revision-isolated; no unsafe automatic migration of arbitrary game logic or state. |
| Professional art direction | A bounded per-revision style note records palette, forms, lighting, motion, effects, audio and HUD. Existing worlds use their own code and assets as the reference. Genie and planning prompts reinforce continuity. | Prompt-guided coherent art; no fabricated render, asset or audiovisual quality guarantee. No extra paid model call. |
| Competitive benchmark | Five fixed prompts, 50 evidence-backed review criteria, fixture and explicit opt-in generation commands, per-trial artifacts and validated manifests. | Fixture smoke is not a competitive score; generation quality, cost and third-party trial results remain unmeasured until real runs. |

## Try the release

1. On the homepage, choose the quick playable starter. Sign in, create a private project and enter Studio. If using an AI idea, read the budget notice and explicitly submit it.
2. Make a wish. On the seeded solo run, look for actual gameplay observations. Under **Test my game**, open **Technical details** and press **Run**: each check shows as observed, failed or not checked. A game with no contract can still pass runtime checks without proving its objective works. Click **Get a fix ready** only to request a repair; it fills the wish box and sends nothing.
3. Publish a test world, select a room, invite a friend with its link, then briefly lose the connection. Returning to that same session should restore the admitted seat during the grace period; a new version does not forcibly reboot the old game. Do not treat a server restart as an in-memory room recovery mechanism.
4. Make a gameplay edit to an existing world. Its art palette and material/visual choices should stay coherent. Ask for an explicit restyle if you want a different look.
5. Run `node bench/quality.mjs briefs` and review the common tests. The no-model fixture command in the benchmark guide is safe to run without billing. Actual model generation requires explicit budget authorization and a vendor-side limit if a hard spend ceiling is required.

## Technical guides

- [Gameplay contracts and evidence](GENIE-GAMEPLAY-PLAYTEST.md)
- [Project art direction](GENIE-ART-DIRECTION.md)
- [Five-game quality benchmark](BUIDL-GAME-QUALITY-BENCHMARK.md)
- [Multiplayer continuity and limitations](BUIDL-MULTIPLAYER-RELIABILITY.md)
- [Earlier draft hot-handoff design](HOT-HANDOFF.md)

The benchmark measures generated game outcomes, not marketing claims. Never treat fixture smoke, model summaries or missing measurements as a competitive win. The release introduces no new runtime dependencies or paid service requirement.
