# Genie reliability gate

Genie must be dependable before a build is called ready. A candidate is not the running game until it has passed the applicable checks and the version/handoff has succeeded. A failed wish should preserve the last working game and expose the specific diagnostic, not repeatedly announce that the game broke.

## Run before a release

```sh
npm run verify:genie
npm run verify:genie:browser
```

Use Node 24+ and an installed compatible Chrome or Chromium (`GENIE_CHROME_PATH` can point to a non-default executable). The browser gate builds the production app and runs suites **serially** to avoid creating false failures due to multiple heavy software renderers saturating a test host. A skipped required case is not a pass. The core-only command deliberately makes no browser certification claim.

| Gate | Expected evidence |
|---|---|
| Intent, routing and cache | Instant settings remain cheap and bounded; cache is scoped to authorized context and revalidated. |
| Provider reliability | Budget and cancellation boundaries; exact-candidate verification; changed repairs receive fresh evidence; identical failed candidates cannot consume repeated browser tests. |
| Candidate quality | Real gameplay assertions, no dropping failed checks, full-game opening/progress screenshots with no fabricated visual score, bounded retries, last passing version protected. |
| Tracked request | Durable review, cancel, reconnect and version checks; old or duplicated requests cannot overwrite a newer draft. |
| Running preview | Compatible camera, movement, shared/player state and room identity survive a tested swap; broken candidate rolls back. |
| Creator UX | In-progress refinement is professional; underlying errors are visible in the work log. Terminal failure remains explicit. |
| Real-browser entrypoints | Actual keyboard controls, production Studio, creator launch, room reconnect, visual evidence and playable benchmark. |

The fixtures use local or mocked model providers. They validate the engine, request orchestration, QA and creator experience, **not** actual generation success rates for a remote model or production-server latency. A separate real-provider trial needs a configured provider, approved usage budget, representative prompts and measured success/failure categories. Record elapsed time, tokens/cost if known, validation stage, and whether the prior revision was retained; never report unrun production tests as passed.

If the preview validation times out, treat the candidate as **unverified**, not a conclusively broken program. The model receives the actual evidence and may make one transient recheck or bounded repair. Never weaken validation to avoid an embarrassing message.
