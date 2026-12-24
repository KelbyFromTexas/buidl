import type { Track } from './types.ts';

export const productionTrack: Track = {
  id: 'production',
  title: 'Production, QA & Live Operations',
  description: 'Turn a promising prototype into a reliable release through scope control, disciplined testing, evidence-based decisions and responsible operation.',
  takeaway: 'Leave with a repeatable process for shipping, validating and maintaining games without mistaking unfinished work for a release.',
  icon: '✓',
  lessons: [
    {
      id: 'production-scope-slice',
      title: 'Scope the game around a playable slice',
      level: 'beginner',
      minutes: 25,
      tags: ['scope', 'prototype', 'vertical slice', 'acceptance'],
      summary: 'Identify a game’s essential promise, build a small complete version of it, and turn subjective ideas into observable release criteria.',
      objectives: ['Define player fantasy, core verbs and the repeatable loop.', 'Separate a prototype, vertical slice and content-complete game.', 'Write acceptance criteria that a stranger can verify.'],
      sections: [
        {
          title: 'Start with the promise, not a feature list',
          body: 'Write a one-sentence player promise, identify the decisions the player makes minute to minute, and describe the feedback and consequence of each decision. A core loop links actions to outcomes and the next opportunity. A feature list does not establish that loop. Choose one distinguishing mechanic that makes players want to repeat it, then defer everything that does not prove that mechanic.',
          example: 'For a salvage game: explore a short route, choose which cargo to carry, return safely, then use the earned resources to attempt a riskier route. A hundred locations are unnecessary to prove that first decision.'
        },
        {
          title: 'Prototype versus vertical slice',
          body: 'A prototype tests an uncertainty with the cheapest useful implementation; it may have placeholder art and incomplete menus. A vertical slice is a representative playable encounter with a clear start, input, challenge, result and restart, at the intended quality for that portion. Neither is a finished game. Build breadth only after the slice answers the important design and technical questions.',
          example: 'Gray boxes are enough to find a satisfying jump distance. A slice then adds a readable route, final-feeling control responsiveness, sound or visible landing feedback, a completion state and retry.'
        },
        {
          title: 'Specify what done means',
          body: 'Describe directly observable results rather than words such as polished or amazing: a new player can start, interact, make progress, see an outcome and restart; the supported inputs work; the camera makes the main action visible. Define both the behavior and evidence that verifies it. List deferred work and things existing players rely on that cannot regress. Treat untested items as unverified, not passed.',
          example: 'Acceptance: collect three visible objects through normal input, see the count reach three, receive a completion message and restart to zero. Excluded for v1: crafting, matchmaking and a large overworld.'
        }
      ],
      practice: {
        title: 'Write a one-page slice brief',
        steps: ['Pick an original game idea and a target platform and input method.', 'Describe its core loop in five actions or fewer and one meaningful player choice.', 'Split the backlog into essential slice, later additions and explicitly excluded features.', 'Build or sketch the smallest playable level and write three observable start/progress/result/retry checks.', 'Ask someone unfamiliar with the idea to try it without your explanation and record their actual first decision.'],
        doneWhen: 'The brief fits one page, names a repeatable loop and three observable acceptance checks, and a first-time tester can attempt the slice from start to restart.',
        challenge: 'Remove one planned feature without breaking the player promise; explain why the remaining slice is still worth playing.',
        wish: 'Build one small original collectible challenge with a clear start, meaningful route choice, visible progress, completion and retry. Use real player input. Keep existing features intact and leave larger content for later.'
      },
      check: {
        question: 'Which artifact best demonstrates that a new route-running game has a working vertical slice?',
        options: ['A list of eighty planned levels and a polished logo.', 'One playable course with meaningful controls, visible feedback, a finish condition and restart.', 'A finished-looking terrain screenshot without interactive controls.', 'A large inventory system before the route mechanic is tested.'],
        answer: 1,
        explanation: 'A playable representative course proves the actual loop and quality target. Visual assets, scope lists and secondary systems can be valuable without proving playability.'
      },
      resources: [
        {title:'Rapid, Iterative Prototyping Best Practices',url:'https://www.gdcvault.com/play/1016000/Rapid-Iterative-Prototyping-Best',why:'Iterative game-prototyping methods presented by industry practitioners.'},
        {title:'The Scrum Guide',url:'https://scrumguides.org/scrum-guide.html',why:'Product goals, inspection and a shared definition of done.'}
      ]
    },
    {
      id: 'production-milestones-roles',
      title: 'Plan milestones, dependencies and studio roles',
      level: 'beginner',
      minutes: 30,
      tags: ['planning', 'roles', 'risk', 'milestones'],
      summary: 'Convert a game brief into a dependency-aware roadmap, give each deliverable a clear owner, and prove uncertainty before spending on content.',
      objectives: ['Write milestone exit criteria and identify blocking dependencies.', 'Understand the responsibilities of production, design, engineering, art, and QA.', 'Use a risk register to prioritize cheap experiments.'],
      sections: [
        {
          title: 'Roles describe accountability',
          body: 'The producer manages scope, dependencies, decisions and delivery. Design defines the player experience and rules; engineering owns technical feasibility and implementation; art and audio own the visual and auditory languages; QA provides independent evidence about behavior and risk. A solo developer may wear every hat, but consciously switch between them. Reviewing your own work from another responsibility helps expose gaps that implementation alone does not reveal.',
          example: 'For a teleport mechanic, design specifies player intent, engineering defines safe destinations and state ownership, art creates the arrival cue, and QA verifies boundaries and recovery. Production ensures those prerequisites appear before the next dependent level.'
        },
        {
          title: 'Milestones are decisions supported by evidence',
          body: 'Arrange milestones around risky capabilities rather than equal amounts of feature count. A first playable milestone might establish controls and the loop, a vertical slice establishes the intended experience, a content milestone fills approved systems, and a release candidate verifies the actual package. Make each exit test measurable and name the person or role responsible. A calendar date alone cannot tell you whether a milestone is ready.',
          example: 'Before building 40 multiplayer maps, prove one two-client match with reconnect and a correct shared result. If it fails, defer map production rather than spending time multiplying a broken architecture.'
        },
        {
          title: 'Manage risks as experiments',
          body: 'Track a few material risks with likelihood, impact, mitigation and a test that reduces uncertainty. Rank risks by how damaging they are if false, not by how interesting they sound. State what must happen if an experiment fails. Revise the roadmap when evidence changes; do not call a submitted request complete until its result passes the agreed check.',
          example: 'Risk: target phones may run the terrain poorly. Experiment: build one representative terrain section and measure frame time and memory on a real target device. If performance misses the budget, reduce local detail before producing terrain assets.'
        }
      ],
      practice: {
        title: 'Produce a four-milestone roadmap',
        steps: ['Use the previous slice brief or write a narrow game goal.', 'Create first playable, vertical slice, content and candidate milestones with a responsibility owner and exit test for each.', 'Draw arrows for dependencies and identify one item that can happen in parallel.', 'Write three risks with probability, impact, next experiment and contingency.', 'Move the most uncertain high-impact experiment before the dependent content work.'],
        doneWhen: 'Every milestone has a runnable or reviewable artifact and a pass condition; the highest-impact unknown has an early test, responsible role and fallback.',
        challenge: 'A critical dependency slips by one week. Revise the roadmap while preserving the core acceptance criteria instead of quietly removing QA.',
        wish: 'Review my existing prototype and propose a four-stage roadmap with measurable exit checks, dependencies, risks and owners. Do not implement anything, and distinguish verified current behavior from assumptions.'
      },
      check: {
        question: 'The team wants to create twenty co-op levels, but host migration has never worked in a real two-player test. What should production prioritize?',
        options: ['Create all maps to keep artists busy regardless of dependencies.', 'Estimate migration time without testing.', 'Publish a roadmap calling co-op complete.', 'Test a representative match with a host leaving and the remaining player continuing before scaling content.'],
        answer: 3,
        explanation: 'A high-impact uncertainty should be tested before multiplying work that depends on it. This produces an early decision and avoids expensive rework.'
      },
      resources: [
        {title:'The Scrum Guide',url:'https://scrumguides.org/scrum-guide.html',why:'Defines responsibility, product goals, inspection and adapting based on outcomes.'},
        {title:'Prototyping Based Design',url:'https://gdcvault.com/play/1012473/Prototyping-Based-Design-A-Better',why:'A practitioner presentation about using playable experiments to resolve design uncertainty.'}
      ],
      prerequisites: ['production-scope-slice']
    },
    {
      id: 'production-version-review',
      title: 'Version control, code review and safe rollback',
      level: 'intermediate',
      minutes: 35,
      tags: ['version control', 'review', 'rollback', 'revision'],
      summary: 'Keep changes small, attach reproducible evidence to revisions, and plan rollback so a failed update does not erase working play or progression.',
      objectives: ['Save a known-good baseline and isolate a single change.', 'Review the exact candidate against a behavioral test.', 'Distinguish code rollback from saved-data recovery.'],
      sections: [
        {
          title: 'Version control is evidence of change',
          body: 'A revision is a named snapshot of a particular source state. A branch lets you experiment without changing the accepted revision. Commit a coherent change with a specific reason, then inspect the diff before submitting it. Record tests against the exact revision that ran. Keep build inputs, dependency versions and asset provenance together; a screenshot alone cannot reproduce a release.',
          example: 'Save a baseline where the score and retry already work. On a separate experiment, fix a collision corner and test that scoring and retry still work. Avoid combining that fix with unrelated economy and camera rewrites.'
        },
        {
          title: 'Review the product and the code',
          body: 'Review correctness, intent, complexity, boundary validation, readability and regression coverage. A good review asks how the change behaves for real users as well as how it runs in code. Split blocking defects from suggestions. Automated tests and code inspection are complementary: a passing test does not prove every design choice or every untested device.',
          example: 'A speed tweak may look safe, but the review discovers it alters the host and guest timers differently. The blocking issue is divergent gameplay state; use the agreed authority and add a reproducible two-client regression.'
        },
        {
          title: 'Rollback must consider saves',
          body: 'Keep the previous tested artifact available and define who may approve rollout or rollback. In a shared repository, undo a bad accepted change through a new corrective revision rather than rewriting colleagues’ history. If the change modifies persistent data, test migrations and recovery separately: old code may not understand new saves. Back up disposable fixtures, rehearse migration and choose compatibility boundaries; avoid destructive reset as your first recovery tactic.',
          example: 'A new inventory format must either read the previous representation or migrate a backed-up copy with validation. Prove a known-good player retains their items after the upgrade before promoting the release.'
        }
      ],
      practice: {
        title: 'Rehearse a reversible fix',
        steps: ['Create a disposable project copy and record its known-good revision or export.', 'Make one small change with a clear acceptance check, keeping other mechanics untouched.', 'Inspect the before/after diff and play the exact candidate through the expected path.', 'Record revision identifier, test evidence and review findings; preserve the original artifact.', 'Create a separate corrective revision or restore the copy and verify the original behavior, including a sample save.'],
        doneWhen: 'Both the candidate and the known-good revision remain independently identifiable and runnable, and a recorded rollback rehearsal preserves the expected behavior and test save.',
        challenge: 'Add a versioned test save format, verify old-to-new migration on a copy, and explain whether older code can read the new representation.',
        wish: 'Review this game revision for one small reversible fix. Show the intended changes and a focused regression test; preserve existing data and do not publish or overwrite the known-good revision automatically.'
      },
      check: {
        question: 'A released update changes the saved inventory format and causes crashes. Which is the sound recovery plan?',
        options: ['Preserve backups, verify compatible rollback or a tested corrective migration, then validate saved inventories and gameplay.', 'Immediately delete every player save so old code boots.', 'Force the old revision into shared history and assume every new-format save works.', 'Patch the UI without checking the save data.'],
        answer: 0,
        explanation: 'Code and persistent data have separate compatibility risks. Recovery preserves evidence, protects players’ progress, and tests the exact path before rollout.'
      },
      resources: [
        {title:'Git documentation',url:'https://git-scm.com/docs/git.html',why:'Authoritative version-control command reference; consult the appropriate safe operation before changing shared history.'},
        {title:'Engineering code-review practices',url:'https://google.github.io/eng-practices/review/reviewer/looking-for',why:'A practical framework for reviewing correctness, design, tests and complexity.'},
        {title:'Canarying releases',url:'https://sre.google/workbook/canarying-releases/',why:'Controlled rollout, monitoring and rollback principles.'}
      ],
      prerequisites: ['production-milestones-roles']
    },
    {
      id: 'production-test-repro',
      title: 'Design useful tests and reproduce bugs',
      level: 'intermediate',
      minutes: 35,
      tags: ['QA', 'regression', 'reproduction', 'gameplay tests'],
      summary: 'Use real input, expected behavior and precise context to catch gameplay failures, reproduce defects and turn them into stable regression checks.',
      objectives: ['Distinguish unit, integration, end-to-end and exploratory evidence.', 'Write a reproducible bug report with expected and actual outcomes.', 'Design positive, negative and boundary checks for a game mechanic.'],
      sections: [
        {
          title: 'Choose the smallest useful test level',
          body: 'Unit tests isolate a rule such as reward arithmetic or cooldown duration. Integration tests connect systems such as saving, collision or network messages. End-to-end tests start a running build and act as a real user, checking observed results. Exploratory playtesting finds problems hard to predefine, including confusing goals or uncomfortable movement. Each level answers a different question; combine them according to the risk and keep the tested setup controlled.',
          example: 'For a checkpoint, unit-test the legal order, integration-test save restoration, and play a fresh match to verify the route, input, visible checkpoint feedback and completion. A rendering test that checks for no errors cannot prove the checkpoint works.'
        },
        {
          title: 'Make bugs reproducible',
          body: 'Record the build revision, platform, device/input mode, map or seed, initial state, time and exact actions. State expected and observed outcomes separately. Attach a short screenshot or sanitized log only when it helps establish the problem. If the issue is intermittent, record attempts and frequency rather than inventing steps; isolate variables and seek the shortest reliable reproduction.',
          example: 'Revision A12, touch landscape: after collecting the final token, tap retry and then move forward. Expected: score resets to zero and movement works. Observed: score resets but the movement control is stuck on three of five attempts.'
        },
        {
          title: 'Fix the cause, retain the regression',
          body: 'Triage impact and frequency separately; a rare data-loss defect can matter more than a common cosmetic glitch. Make a focused test that fails with the known bad revision and passes after the fix. Include rejection cases so incorrect input cannot trigger the same effect. Avoid tests that set the expected state themselves, remove the failure condition, or pass because the UI already displayed the target before input.',
          example: 'For duplicate item pickup, assert one reward on the first valid action and no extra reward on immediately repeated input. Also verify an out-of-range action does not grant the item.'
        }
      ],
      practice: {
        title: 'Turn a defect into a repeatable test',
        steps: ['Choose an existing mechanic and identify one specific likely boundary case.', 'Write a reproducible test scenario with initial state, actions, expected outcome and observed outcome; include build and device.', 'Run the normal success path, an invalid input path and one boundary case through actual controls.', 'If a bug occurs, reproduce in an isolated copy and test a targeted fix without changing the expected result.', 'Store the bug report and exact passing/failing revision evidence together.'],
        doneWhen: 'Another tester can reproduce the described case from the instructions, differentiate success from failure, and run the saved regression on a replacement revision.',
        challenge: 'Try the same game with two independent control methods or two isolated clients and identify which failures are device-specific or multiplayer-specific.',
        wish: 'Create a focused gameplay playtest for this existing mechanic using real inputs and visible or observable state changes. Include a valid action, a rejected action and a boundary case; do not alter gameplay simply to make assertions pass.'
      },
      check: {
        question: 'Which test is evidence that an interaction actually changes game state?',
        options: ['The score label exists when the page opens.', 'A renderer launches without exceptions.', 'Start with score zero, press the actual interaction control near an item, and observe score one; verify repeated input cannot award it again.', 'Set the score to one in the test script, then inspect it.'],
        answer: 2,
        explanation: 'A real player action must cause a meaningful state change from the initial state. The negative repeat case catches unintended duplicate rewards.'
      },
      resources: [
        {title:'Playwright: Best practices',url:'https://playwright.dev/docs/best-practices',why:'Explains testing observable behavior, using isolated tests and reducing brittleness.'},
        {title:'Chromium bug-reporting guidelines',url:'https://www.chromium.org/for-testers/bug-reporting-guidelines/',why:'A reproducible-reporting template from the browser project itself; principles transfer to games.'}
      ],
      prerequisites: ['production-version-review']
    },
    {
      id: 'production-telemetry-performance',
      title: 'Telemetry and performance diagnosis',
      level: 'intermediate',
      minutes: 40,
      tags: ['telemetry', 'profiling', 'frame time', 'memory'],
      summary: 'Measure an actual workload, locate the bottleneck, and establish budgets without confusing high average frame rates or isolated screenshots with a performance guarantee.',
      objectives: ['Interpret frame-time distributions and identify plausible CPU, GPU and loading bottlenecks.', 'Design bounded, privacy-aware metrics useful for diagnosing game failures.', 'Verify a performance change with a comparable before/after experiment.'],
      sections: [
        {
          title: 'Measure the workload players experience',
          body: 'Frame time tells you how long rendering and simulation take per frame. At a 60-frames-per-second target, the nominal interval is about 16.7 milliseconds; a single spike can feel bad even when average FPS is high. Report the test scene, device, resolution, quality setting, revision, duration and workload. Compare median and slow-frame percentiles, not just one average, and observe memory after repeated transitions.',
          example: 'Compare the same route five times at the same resolution. Record median frame time, 95th-percentile frame time, worst repeatable spike, draw calls and memory. A software-rendered browser result is valid for that browser host but cannot certify a midrange phone.'
        },
        {
          title: 'Find the limiting system',
          body: 'Use a profiler to separate main-thread update work, render submission, GPU execution, asset transfer and allocation/garbage collection. Watch for unbounded object creation, per-frame scene traversal, duplicated materials, slow world queries and content loading on the critical path. Lower resolution as an experiment: if the same scene becomes faster, pixel processing may be involved; if not, inspect CPU and memory costs. Test one change at a time to establish causality.',
          example: 'If a dense forest shows many identical props and excessive draw calls, test instancing those props. Compare both visible output and frame-time results against the same camera path; do not remove gameplay collision to obtain a prettier metric.'
        },
        {
          title: 'Instrument meaningful events',
          body: 'Choose bounded event names and fields tied to decisions: objective attempts/completions, load duration, disconnects, error category, revision and quality profile. Store only what the diagnosis needs and aggregate when possible. Do not include raw credentials, chat content, unrestricted URLs, payment data or personal identifiers in event payloads. Sample and rate-limit high-frequency events so diagnostics do not cause the slowdown they measure.',
          example: 'An objective_failed event may include a revision, anonymized run identifier, objective identifier and categorical cause. An aggregate can reveal a regression in one build without collecting messages or personal data.'
        }
      ],
      practice: {
        title: 'Profile one real repeatable scene',
        steps: ['Choose one representative gameplay route with a fixed duration, camera path, input and quality preset.', 'Capture at least three baseline runs on the same test device and record frame time, slow-frame percentile, memory and draw calls where available.', 'Use the profiler to find one candidate bottleneck and hypothesize a focused optimization.', 'Apply the change to a separate revision and repeat the exact workload while checking gameplay and visual identity.', 'Record the measurements and device limitations; keep the change only if its verified benefit justifies the tradeoff.'],
        doneWhen: 'A before/after report includes comparable runs, a plausible bottleneck, a measured result, an unchanged gameplay acceptance check and an honest statement of the device scope.',
        challenge: 'Repeat the same experiment on a different target device and investigate why the results differ rather than averaging unrelated hardware.',
        wish: 'Add bounded local profiling instrumentation for this scene and identify one likely bottleneck. Preserve gameplay and visual identity; compare the same repeatable route and report actual measurements or mark unavailable metrics unverified.'
      },
      check: {
        question: 'A game averages 60 FPS but visibly hitches whenever the player enters a new region. What is the best next step?',
        options: ['Declare it optimized because the average meets target.', 'Measure slow-frame percentiles and asset/loading work on a repeatable region transition, then test one targeted mitigation.', 'Reduce player speed without measuring the stall.', 'Disable all diagnostics and rely on a screenshot.'],
        answer: 1,
        explanation: 'Averages can conceal intermittent stalls. Comparable region-transition measurements and a profiler help isolate asset loading, allocation or rendering work before choosing the fix.'
      },
      resources: [
        {title:'Chrome DevTools Performance reference',url:'https://developer.chrome.com/docs/devtools/performance/reference',why:'Primary profiling documentation for browser main-thread work, rendering and trace inspection.'},
        {title:'OpenTelemetry observability primer',url:'https://opentelemetry.io/docs/concepts/observability-primer/',why:'Explains the complementary roles of metrics, logs and traces.'},
        {title:'OWASP Logging Cheat Sheet',url:'https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html',why:'Designing useful events while excluding sensitive data and avoiding unsafe logging.'}
      ],
      prerequisites: ['production-test-repro']
    },
    {
      id: 'production-release-readiness',
      title: 'Release gates, accessibility and platform readiness',
      level: 'advanced',
      minutes: 40,
      tags: ['release', 'accessibility', 'compatibility', 'certification'],
      summary: 'Build a release matrix that checks the actual distributable artifact, accessible gameplay, device behavior and recovery without claiming a platform certification that has not happened.',
      objectives: ['Define release candidate checks, evidence and stop-ship conditions.', 'Test accessible interfaces, controls and feedback with concrete use cases.', 'Separate local testing, target-device verification and platform certification.'],
      sections: [
        {
          title: 'Release the artifact you actually tested',
          body: 'A release candidate is a specific reproducible artifact, not a working development folder. Record its revision, package build, settings and asset sources. Test launch, core loop, finish/retry, clean install, update over existing save, error recovery, unsupported-input handling and all supported features; include license and attribution checks. Failed stop-ship criteria block promotion. Preserve a previous working artifact and an explicit rollout decision.',
          example: 'A development build works with debugging tools attached. On the actual release artifact, start from a fresh install, play a match, restart, then install the update over a fixture save and verify progress.'
        },
        {
          title: 'Make the game usable beyond the default player',
          body: 'Check whether controls can be operated with supported methods, focus remains visible, text and targets are readable at narrow and wide layouts, information is not conveyed by color alone, and motion/flash alternatives preserve feedback. Provide adjustable settings where the game can honor them, such as camera shake, subtitle/readability options or controls. Test navigating menus and completing the objective using those settings; adding a checkbox is not evidence.',
          example: 'A checkpoint should communicate its active state through a clear label or shape as well as color. Test with reduced motion and muted audio to confirm the goal and outcome remain understandable.'
        },
        {
          title: 'Compatibility is an explicit supported matrix',
          body: 'Choose a representative and practical matrix by device, operating environment, screen size, input mode, network condition and save state. A simulated viewport tests layout but is not physical-device performance testing. Official platform approval has its own current submission and technical requirements; consult those requirements for the actual target and do not label an internal test as certification. Record supported, untested and unsupported combinations honestly.',
          example: 'A browser desktop test and phone-shaped viewport validate two layouts. They do not certify controller latency, thermal behavior, suspension/reconnection or a native console build.'
        }
      ],
      practice: {
        title: 'Build a release-candidate checklist',
        steps: ['Identify the exact artifact/revision you would ship and record known-good rollback and backup fixtures.', 'Create a matrix of three representative target combinations with input, resolution, network and save states.', 'Run the start-to-retry flow and settings/navigation tests in each available combination; record pass, fail or unverified with evidence.', 'Test a clean-start and saved-progress migration on disposable data copies; check asset provenance and readable alternatives.', 'Set stop-ship criteria, label untested combinations, and write a short release recommendation without automatically publishing.'],
        doneWhen: 'A release candidate has a revision-scoped checklist, accessibility results, verified and unverified device combinations, an artifact-linked rollback plan, and a clear go/no-go decision.',
        challenge: 'Have another tester operate menus and complete the representative objective using an alternate supported control method and report barriers you missed.',
        wish: 'Audit the release candidate for keyboard/touch navigation, readable objective feedback, reduced motion and retry/save restoration. Provide actual observed evidence and flag unverified devices; do not publish the game.'
      },
      check: {
        question: 'A game passed an automated 390-pixel-wide browser viewport test. What can you legitimately conclude?',
        options: ['Every phone is performance-certified.', 'All assistive technologies and controllers work.', 'The console submission is approved.', 'The tested browser layout and interactions passed at that viewport; real hardware and platform requirements still need verification.'],
        answer: 3,
        explanation: 'A viewport is a controlled layout test, not a physical-device test or certification. Keep the evidence scope explicit.'
      },
      resources: [
        {title:'Web Content Accessibility Guidelines 2.2',url:'https://www.w3.org/TR/WCAG22/',why:'A formal web accessibility standard with criteria relevant to navigation, focus, readability and alternatives.'},
        {title:'Testing a release build',url:'https://developer.apple.com/documentation/xcode/testing-a-release-build',why:'Primary platform guidance on differences between development and release testing and update scenarios.'},
        {title:'Canarying releases',url:'https://sre.google/workbook/canarying-releases/',why:'Releasing controlled increments and validating whether they are healthy before wider rollout.'}
      ],
      prerequisites: ['production-telemetry-performance']
    },
    {
      id: 'production-multiplayer-liveops',
      title: 'Multiplayer QA and live incident response',
      level: 'advanced',
      minutes: 45,
      tags: ['multiplayer', 'latency', 'reconnect', 'live operations'],
      summary: 'Test authority, synchronization and failure recovery with independent clients, then design practical monitoring and a safe incident response playbook.',
      objectives: ['Create a multi-client fault and reconnect test matrix.', 'Distinguish player presentation from authoritative shared state.', 'Plan incident detection, containment, recovery and learning.'],
      sections: [
        {
          title: 'Observe the same match from different clients',
          body: 'Use two or more isolated clients with independent sessions. Check joining, movement, interaction, scores, round results, late joins and disconnect/reconnect. Define who owns authoritative game state and verify that duplicate, stale or invalid requests cannot alter it incorrectly. Differences in camera and local effects are fine; incompatible authoritative results are not. One browser opening two panels that share state is not necessarily an isolated multi-client test.',
          example: 'Client A collects a shared item while B tries to collect it at the same time. The agreed authority records one legal award; both clients converge on that outcome, including after a refresh.'
        },
        {
          title: 'Test the fault paths deliberately',
          body: 'In a private test environment, introduce delayed delivery, intermittent connection loss, host departure, repeated input and interrupted updates. Track visible responsiveness and correctness separately; a correction or interpolation can be visually smooth while state is wrong. Validate reconnection identity, permitted state restore and bounded replay. Do not deliberately disrupt public players or trigger large load against a live service for a classroom exercise.',
          example: 'Disconnect one test client while the other advances progress. Rejoin with the same authorized session and ensure the correct current score arrives, stale actions are rejected and no duplicate item grant occurs.'
        },
        {
          title: 'Use monitoring and incident recovery',
          body: 'Choose indicators tied to player experience, such as connection success, time to join, match completion, error rate and recovery time. Set baselines before changing thresholds. When an incident is detected, identify severity and affected scope, pause or roll back risky changes if supported, communicate clearly, verify recovery and document a blameless postmortem. Assign follow-ups to specific preventive controls and rehearse them in a sandbox.',
          example: 'If join errors spike after a release, stop expanding that revision, compare against the known-good baseline, isolate the likely change, verify recovery in a private two-client match and communicate factual impact rather than promising a cause before evidence.'
        }
      ],
      practice: {
        title: 'Rehearse a private multiplayer incident',
        steps: ['Create a private test match with two independently authenticated test clients; record build and expected authority.', 'Complete a normal objective, then retry one duplicate or out-of-range request through the game controls.', 'Disconnect or refresh one test client and verify reconnect identity, score, current objective and peer view.', 'Simulate one controlled failure in the test copy and write a detection/containment/rollback/verify playbook.', 'Record actual observations, restore the test environment and list unverified failure modes such as host departure.'],
        doneWhen: 'A private two-client run demonstrates consistent shared outcomes, a controlled reconnection case and a written incident plan with monitoring signals and recovery checks.',
        challenge: 'Run an authorized three-client test with staggered joins, host departure if supported, and a changing shared objective; document which guarantees are actually implemented.',
        wish: 'Design a private two-client multiplayer regression for this game with simultaneous objective input, reconnect and shared-state convergence. Exercise only disposable test sessions, keep the known-good build intact, and do not disrupt live users.'
      },
      check: {
        question: 'Two clients claim the same shared reward nearly simultaneously. What is the correct acceptance check?',
        options: ['Each client may grant its own reward, as long as animations match.', 'Hide the other player’s result so no conflict is visible.', 'The agreed authority grants only the legal reward and both clients converge, including when one reconnects.', 'Measure frame rate while ignoring the final shared score.'],
        answer: 2,
        explanation: 'Authority and convergence protect shared outcomes. Animations and frame rate are useful evidence about presentation, not entitlement or shared rule integrity.'
      },
      resources: [
        {title:'Playwright browser contexts',url:'https://playwright.dev/docs/browser-contexts',why:'Isolated browser contexts provide independent sessions for multi-user behavior tests.'},
        {title:'Monitoring distributed systems',url:'https://sre.google/sre-book/monitoring-distributed-systems/',why:'Select actionable system indicators tied to player-visible reliability.'},
        {title:'Postmortem culture',url:'https://sre.google/sre-book/postmortem-culture/',why:'Structured learning after an incident and preventive follow-up rather than blame.'}
      ],
      prerequisites: ['production-release-readiness']
    },
    {
      id: 'production-responsible-postlaunch',
      title: 'Responsible monetization, community and sustainable updates',
      level: 'advanced',
      minutes: 40,
      tags: ['monetization', 'community', 'safety', 'retention', 'live operations'],
      summary: 'Build a post-launch rhythm that protects player trust, supports accessible community controls and makes updates sustainable instead of relying on misleading or manipulative systems.',
      objectives: ['Evaluate a monetization approach against player trust and clear purchase consent.', 'Specify practical community safety and privacy controls.', 'Plan sustainable post-launch experiments with meaningful cohort metrics.'],
      sections: [
        {
          title: 'Treat player trust as a production requirement',
          body: 'Choose transparent, optional offerings suited to the audience and core game. A purchase should clearly name the item, total actual price, what it provides and any recurring terms before a deliberate confirmation. Avoid confusing purchase controls, hidden fees, fake urgency, coercive progression barriers and misleading odds. Keep testing in a simulated or sandbox payment path; actual payment and entitlement verification belong to appropriately authorized services. Requirements concerning age, payments and consumer protection depend on target and must be checked before launch.',
          example: 'A cosmetic preview distinguishes the free default outfit from an optional paid style, states the full price, and offers a clear cancel path. Players who decline still have the complete core loop.'
        },
        {
          title: 'Build a community people can safely participate in',
          body: 'Define conduct expectations and ownership for moderation. Give players an accessible way to mute, block and report abuse when social interaction is supported; show that reporting succeeded without exposing the reporter. Prefer preset communication when moderation resources are limited. Minimize collected data and limit retention/access to what is required for the feature and legitimate investigation. Review emergent abuse and do not collect sensitive messages indiscriminately.',
          example: 'For a small co-op game, six contextual preset messages can support teamwork without running a completely open chat system. A mute control takes effect immediately and remains effective on reconnect.'
        },
        {
          title: 'Measure healthy outcomes, not just activity',
          body: 'Separate new-player onboarding, completion, return visits and voluntary purchases by relevant cohorts and build version; choose a small number of metrics tied to a hypothesis. A change in an overall average can come from a different audience mix. Include support burden, performance, player complaints and accessibility signals alongside business outcomes. Prefer controlled, reversible experiments and be honest when samples are small or causation is unproven.',
          example: 'If fewer newcomers return, compare completion and return rates for similar onboarding cohorts. Fix a confusing first objective before adding daily pressure mechanics or assuming the issue is a lack of rewards.'
        },
        {
          title: 'Keep the update process sustainable',
          body: 'Plan a cadence small enough to maintain quality and moderation, including buffer for incidents and debt reduction. Give updates a hypothesis, acceptance checks, rollout plan and review date. Publish clear factual release notes and distinguish known issues from confirmed fixes. Retire failed experiments and document lessons. A small healthy community with a predictable support process is a better base for continued work than a feature roadmap the team cannot operate.',
          example: 'For a small studio, alternate a narrow content update with a reliability and accessibility pass. If the next update introduces elevated crash or disconnect rates, pause rollout instead of pushing the following scheduled feature.'
        }
      ],
      practice: {
        title: 'Draft a trustworthy thirty-day operating plan',
        steps: ['Name the core experience and one non-manipulative optional offering; sketch a clear price, confirmation and cancellation flow without real transactions.', 'List social controls, moderation ownership and the minimum data needed to operate them.', 'Define three metrics for a specific player-experience hypothesis, with cohort, timeframe and a privacy-conscious collection plan.', 'Plan two small reversible updates with measurable acceptance checks and a support/incident buffer.', 'Write plain-language patch notes and a review date; specify the conditions that would halt rollout or retire a feature.'],
        doneWhen: 'The plan protects the free/core loop, uses clear simulated consent flows, identifies community safety controls, and links each update to observable evidence and a sustainable support commitment.',
        challenge: 'Redesign a fictional misleading purchase screen into a transparent flow and test whether five sample users can identify the actual price, entitlement and cancel action before purchase.',
        wish: 'Prototype an optional cosmetic preview using fictional products and simulated purchases only. Show the actual displayed price, clear confirm/cancel controls, and an unchanged core gameplay loop; do not connect a real payment, wallet or monetization service.'
      },
      check: {
        question: 'Which plan most responsibly evaluates an optional cosmetic offer after release?',
        options: ['Show the clear total price and confirm/cancel flow, preserve the core game, compare relevant opt-in cohort outcomes and complaints, and keep the experiment reversible.', 'Add hidden purchase fees and measure immediate conversion alone.', 'Make the cancel button trigger purchase so more users convert.', 'Force unresolved performance problems to persist until players pay.'],
        answer: 0,
        explanation: 'Transparent consent and an intact core experience protect player trust. Assess outcomes with appropriate cohorts and safeguards, not conversion alone.'
      },
      resources: [
        {title:'FTC: Bringing Dark Patterns to Light',url:'https://www.ftc.gov/system/files/ftc_gov/pdf/P214800%20Dark%20Patterns%20Report%209.14.2022%20-%20FINAL.pdf',why:'Primary consumer-protection research on manipulative digital design and the need for meaningful choice; consult applicable current rules separately.'},
        {title:'W3C Privacy Principles',url:'https://www.w3.org/TR/privacy-principles/',why:'Data minimization and privacy-respecting design principles for user-facing systems.'},
        {title:'Cohort-based retention measurement',url:'https://media.gdcvault.com/gdc2012/slides/Business%20Track/Fiden_Dan_FreeToPlay.pdf#page=35',why:'An industry presentation illustrating why retention should be understood by cohort rather than only aggregate traffic.'}
      ],
      prerequisites: ['production-multiplayer-liveops']
    }
  ]
};
