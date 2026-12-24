# Adaptive Genie provider work

The studio always has **one source-writing builder**. Small ordinary edits use the existing free setting rules, saved add-ons, cache or single-builder route. Approved roadmap stages and full game builds require candidate validation and cannot be marked complete by a classifier-selected instantaneous setting.

## Specialist guidance and model review

Large or multi-domain work selects up to three relevant local role disciplines (gameplay design, art, systems, player experience, multiplayer reliability and QA). These augment the professional playbook retrieval as deterministic guidance, **not independent active agents**. Status messages call them local specialist guidance.

Optionally set `GENIE_STUDIO_ADVISORS=1` on a configured API server to enable up to **two** separate read-only model advisory calls for substantial work. They run sequentially, use the configured router model, at most 400 output tokens and a 30-second request deadline per call. Both calls reserve and charge the same existing daily and per-job budget as the builder. Their bounded responses are advisory data, not patches or authority; the sole builder still owns the complete candidate. Blank, unavailable or budget-blocked advisory calls are identified honestly and retain local guidance. CLI mode and ordinary small wishes do not make extra advisory calls.

No new paid service or parallel budget mechanism is introduced. Optional additional model calls cost time/tokens; the default is off. Reusable candidates must still validate against the current engine and owner/project context. No advisory claim is a test result.

## Roadmap stages and candidate validation

Server-only stage metadata includes index, total, title, acceptance and the explicit first-playable flag. The first new-game playable requires the four-stage gameplay contract and opening/progress visual QA. Later gameplay stages require applicable observable assertions; a graphics/UI-focused stage adds actual screenshot evidence without forcing a second full-game contract. Existing valid assertions are preserved. Every accepted source still receives normal candidate validation.

Static source parsing and declarative contract checks run before Chrome is launched: unsupported TypeScript, malformed syntax, missing export default or a required/malformed contract receives a focused repair diagnostic. Static checks never execute game code, and they do not replace browser evidence. The exact assembled source, including preserved editor layout, is the candidate the browser tests. Repeated identical failures are handled by existing bounded retry guards.

The budgeted roadmap-stage build has a **10-minute upper time limit**, not a promise that a game or every stage will be finished within that period. Ordinary non-roadmap wishes retain their existing 20-minute limit. The roadmap sequences an initial genuinely playable slice first, then independent tested enhancements. Stage/client status describes selected guidance, actual opt-in advice, source validation, gameplay and visual evidence; elapsed/cost metrics attach to the existing wish ledger. Failed or cancelled candidates do not authorize unverified source application.

## Context and privacy

Project brief/mentor context is separate from the wish used for free routing and is bounded and escaped as descriptive data. Stage position, stage acceptance and the project context participate in the reuse fingerprint with the existing owner ID, preventing use of a previous owner's private context or an outdated brief’s cached result. Project context must only be supplied by the authorized server path.

Verification (mock model tests, no external spend):
```
node --test test/studio-team-provider.test.ts test/genie-candidate-quality.test.ts test/genie-reliability-fallback.test.ts
```
