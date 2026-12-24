# Adaptive Genie Studio

The creator decides when and how Genie works. A project can stay manual, use guided milestones, or run an explicitly approved automatic roadmap. The existing playable starter stays available while each improved draft is tested and hot-swapped. Nothing here publishes a game or spends money on behalf of the player without the project owner's explicit approval.

## Creator workflow

1. Open a game in Studio. Choose a playable starter if you want a world that can run before any model request.
2. Optionally use the Grill Me interview. Answer the meaningful design decisions one at a time (player fantasy, core loop, controls, art direction and constraints) and keep only the editable short project brief.
3. Create a proposed roadmap. The first milestone is a playable vertical slice, not a giant speculative feature list. Later stages improve mechanics, look and feedback, then validate the intended release. Edit each stage's goal and acceptance criteria before approving.
4. **Guided** mode waits for a deliberate next-stage action. **Automatic** mode continues only through that finite approved roadmap, one tested revision at a time. Pause, cancel, or change direction at any time; a changed draft must not silently invalidate an approved base. No unbounded self-improvement or automatic publishing.
5. **Mentor mode** optionally explains why a decision works and points to appropriate Academy lessons without requiring separate paid teaching requests.

## Budget and persistence

- Roadmaps use the existing funded project ledger and daily project limit, with a single hold/charge per stage. Ordinary manual wishes retain their existing limits. A roadmap must not fall back to the site's free inference quota if project funding is switched off. Estimates and elapsed time are not guarantees; existing provider/site safeguards remain.
- Each running stage owns a unique tracked wish receipt and immutable base revision, so material failures and cancellations cannot overwrite newer drafts. Durable receipt history is the evidence that a stage was committed; a partial verified draft remains usable but does not mean all planned work finished.
- Opt-in next-day resumption is off by default. An approved automatic roadmap may recheck its funded daily budget after UTC midnight only when explicitly enabled, and only if the owner/project and approved base are still valid. No automatic retries after an ambiguous interrupted job or unverified result. User can revoke by pausing/cancelling. No credentials or payment info are stored in a roadmap.
- A ten-minute target applies to a first playable milestone, not a promised full-game turnaround. Preview verification is still mandatory. Preview timeouts remain honest unverified results and cannot be hidden by looser acceptance checks.

## Adaptive workers and quality

Minor hot changes use deterministic existing rule routing; modest code changes use the single builder. Large milestones select relevant specialist disciplines. Local expert playbooks are guidance, not pretending to be separate AI agents. If the operator opts in to metered AI advisory workers, each is read-only, bounded and billed through the same project allowance. The builder alone writes the proposed exact candidate; browser tests and visual QA still decide whether it may be applied. Avoid concurrent provider calls until budgeting can account for them independently.

Use the reliability gates before deploying changes:

```sh
npm run verify:genie
npm run verify:genie:browser
```

Do not treat mocked-provider validation as actual live-provider latency, aesthetics or generation-success evidence. A production trial needs a configured provider, authorized budget, a representative prompt suite, and measured phase-level outcomes.
