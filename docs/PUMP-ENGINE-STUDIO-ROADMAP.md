# Adaptive Studio: durable approved roadmaps

A Studio roadmap is an editable local proposal until it is saved, then a durable owner-scoped **draft** until explicitly approved. Saving a proposal does not call a model, charge credits, or modify the game. A saved draft includes the current game revision, compact immutable brief, overall goal, autonomy and mentor choices, and 1–12 individually described stages with acceptance criteria.

## Studio workflow

| State/action | Meaning |
| --- | --- |
| Draft → Approve (guided) | Approve the roadmap structure and move to Ready. Nothing is generated yet. |
| Ready → Advance (guided) | Explicitly authorize exactly the next stage. After its verified version is saved, another Advance is required. |
| Draft → Approve (automatic) | Authorize execution of the listed stages in order. The scheduler queues one stage at a time within the funded daily project budget. |
| Pause | Prevents any new stage from starting. The current approved stage may complete its existing work. |
| Resume | Explicitly reauthorizes stopped work against its last confirmed game revision. In guided mode it only returns to Ready; automatic mode queues the next eligible stage. |
| Cancel | Prevents future stages and attempts cancellation of the exact active wish. A version commit already in progress can finish; the recorded receipt determines the real outcome. |
| Budget wait | The actual daily project credit limit has been reached. No additional stage begins that UTC day. |
| Failed/interrupted | No confirmed successful stage receipt, a cancelled or interrupted provider, or an unknown outcome. Review the draft before explicitly resuming. |
| Done | Every stage has an exact confirmed, fully completed version receipt, and the current draft matches the final version. |

The saved roadmap is immutable until cancelled; edit the proposal before saving, or cancel it and create one against the current draft. A game can have several unapproved drafts but at most one active approved roadmap. Actions use the roadmap's own revision counter, so stale browser buttons, repeated approval/advance and concurrent requests cannot authorize a second run.

When the creator edits or undoes the game outside the roadmap, the scheduler refuses to start the next stage against an outdated game revision. Cancel the old plan and create a fresh one from the current revision. Any committed partial candidate is recorded as **incomplete**, with the exact new base version and a visible explanation. It neither advances the checklist nor automatically retries after a budget reset. Explicit resume may retry that incomplete stage only if the current draft still matches the confirmed partial revision.

## Funded daily limits and next-day continuation

A roadmap never uses the site's unfunded free wish path. Before every paid stage, the scheduler verifies current ownership and wish eligibility, a trusted approval network address, the exact game draft, a funded enabled project budget and sufficient room in its daily credit limit. The actual detached wish pipeline again enforces those checks and atomically reserves the available daily credits. Existing model, platform concurrency, per-address, overall and safety limits still apply; roadmap creators manage the daily project limit rather than a separate per-stage price estimate.

Automatic next-day continuation is optional. It applies only to an automatic approved roadmap with the creator's opt-in and **real daily spending exhaustion**. The scheduler records the UTC budget date and waits for a later UTC date. It rechecks ownership, authorization, trusted approval context, draft revision and funding before starting the next stage. Disabled spending, empty balance, temporary reservations, provider failure, partial success and uncertain outcomes are not automatically retried on the next day. A failed funding check at the next-day boundary pauses the roadmap until the owner explicitly resumes.

There is no new billing meter, model credential storage, auto top-up, or automatic paid-plan purchase. The existing ledger remains the authority for known actual usage and exactly-once settlement.

## Stage verification and recovery

Each stage has a unique wish ID and exact base revision recorded in SQLite *before* invoking the normal wish pipeline. Its prompt names only that approved stage's title, goal and acceptance criteria, preserves existing systems, and stays inside the normal wish size cap. The full approved project brief is carried as separate, immutable owner context. The first explicitly described playable vertical slice gets the complete gameplay and visual quality gate; a targeted existing-project improvement does not masquerade as a new game. Subsequent stages preserve existing contracts and use relevant tests instead of inventing another full game.

The scheduler consumes durable wish receipts. A fully completed stage advances only when the receipt belongs to its exact wish, game and base and identifies a committed version. It rechecks the current draft; if it cannot establish that the draft still matches the completed version, it stops future paid work. The existing wish/store layer owns source validation, generation, test gates, commit compare-and-swap, cancellation and ledger settlement.

On restart, the scheduler reconciles claimed stage IDs with the wish journal rather than launching those IDs again. A confirmed completed version may advance the checklist; a missing, interrupted, incomplete or otherwise ambiguous receipt stops for inspection. This is deliberate: a crash may occur between version-file commit and recording the final receipt. The roadmap must not infer from a missing receipt that no paid work or commit occurred. No interrupted paid stage is replayed automatically.

A private trusted IP is recorded only from the real approval/advance/resume request, never from user-supplied roadmap data. It is not part of any roadmap response, prompt or brief.

## Implementation and evidence

`server/studio-roadmap.ts` implements the bounded SQLite scheduler; app/API adapters call the normal owner-authorized detached Wisher and receipt lookup. One scheduler handles a small capped number of local jobs, with at most one active stage per game. A final synchronous dispatch guard closes the cancellation gap between scheduler claim and actual provider claim. Shutdown first stops dispatch, then lets the Wisher abort or finish in-flight work and closes the scheduler. If a dependency still does not settle, the scheduler closes on its bounded timeout and leaves the durable claimed run ID for later reconciliation.

`test/studio-roadmap.test.ts` uses real temporary SQLite files and an injected, non-billing wish adapter. It covers draft/guided/automatic transitions, owner scope and revisions, budget-day rollover and funding/authorization checks, partial completion, pause/cancel, exactly scoped pre-dispatch cancellation, restart reconciliation, stale draft rejection and daily limits below two cents. These are state-machine tests, not evidence of production provider uptime, actual model quality, or correctness of every possible game generated by a stage. Those need the actual wish quality gates, observed playtests, and provider-specific operational verification.
