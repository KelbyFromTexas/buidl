import type { Track } from './types.ts';

export const designTrack: Track = {
  id: 'design',
  title: 'Game design',
  description: 'Learn to turn an idea into a playable system: define the experience, build meaningful decisions, tune difficulty and test what players actually do.',
  takeaway: 'A complete, independently playable prototype and a design journal that explains the decisions behind it.',
  icon: '◆',
  lessons: [
    {
      id: 'design-player-fantasy',
      title: 'Start with the player fantasy',
      level: 'beginner', minutes: 22, tags: ['Concept', 'Design pillars', 'Player experience'],
      summary: 'Translate an appealing idea into a promise about what a player can actually do, feel and learn.',
      objectives: [
        'Write a one-sentence player fantasy using an active verb and a concrete challenge.',
        'Derive three design pillars and one deliberate exclusion from that fantasy.',
        'Convert an experience goal into an observable acceptance criterion.',
      ],
      sections: [
        {
          title: 'A fantasy is an experience, not a genre',
          body: 'A genre describes familiar rules and conventions. A setting describes the world. The player fantasy describes the identity or capability the player experiences through those rules. Start with “As a [role], I [active verb] despite [constraint], so that [emotional payoff].” The constraint matters because an unrestricted power often produces no interesting problem. Choose a fantasy that can be felt through actions rather than only explained in a story or trailer.',
          example: '“As a storm courier, I find safe routes between isolated rooftops before the wind changes, earning the feeling of being resourceful under pressure.” The challenge is weather and route choice, not simply walking around a city.',
        },
        {
          title: 'Design pillars resolve disagreements',
          body: 'A pillar is a decision rule for development, not a list of attractive adjectives. Write three priorities and explain what each would make you reject. A pillar such as “readable before surprising” can rule out invisible hazards, even when they would make a level harder. If two proposed features conflict, select the one that serves the agreed fantasy more directly. Three clear rules are more useful than a dozen interchangeable aspirations.',
          example: 'For the courier: quick route reading, expressive movement, recoverable mistakes. Reject a giant skill menu that interrupts navigation or a random death that has no readable warning.',
        },
        {
          title: 'Choose the audience and the first five minutes',
          body: 'Imagine a specific player rather than “everyone who plays games.” A person learning precise platform movement may accept a short practice area; a casual player trying an instant party game may not. Describe what the intended player should understand without an explanation from the developer. Design backward from the first meaningful choice, first success and first safe opportunity to learn from a mistake.',
          example: 'Within two minutes a newcomer sees two rooftop routes, chooses one, crosses a gap, receives a delivery confirmation and understands how to try again. That is a clearer goal than “make the city fun.”',
        },
        {
          title: 'Separate hypotheses from requirements',
          body: 'You do not yet know whether the fantasy is fun. A visual mood board, a worldbuilding document and a persuasive pitch are inputs, not evidence that players feel what you intended. Write a hypothesis beside each pillar, choose a cheap observation, and leave unfinished ideas outside the first playable version. A hypothesis can be disproved without meaning the entire concept failed.',
          example: 'Hypothesis: alternate routes feel expressive. Observation: during five independent attempts, players voluntarily choose both routes and can describe why. A failure means revise route differences or how they are communicated.',
        },
      ],
      practice: {
        title: 'Write a one-page experience brief',
        steps: [
          'Write a fantasy sentence for an original game. Underline the active verb, the constraint and the emotional payoff.',
          'Define the intended audience and first interaction. Then describe first success, first recoverable mistake and next opportunity in four short sentences.',
          'Write three design pillars as rules and an exclusion that prevents scope creep.',
          'Pick the riskiest experience assumption and describe how you will observe it in a one-room or paper prototype.',
        ],
        doneWhen: 'Your brief contains one active fantasy, three concrete decision rules, one excluded feature and an observable hypothesis a test player could disprove.',
        challenge: 'Give the brief to someone without its title or artwork. Ask them to describe what they expect to do. If they only describe the setting, rewrite the fantasy.',
        wish: 'Prototype one playable room for my game fantasy: [insert sentence]. Prioritize the three design pillars: [list]. Show the first meaningful choice, its visible outcome, one recoverable failure, and an immediate retry. Keep excluded features out.',
      },
      check: {
        question: 'Which design pillar gives the clearest instruction when deciding whether to add an unpredictable obstacle?',
        options: [
          'Make it epic.',
          'Give every region ten enemy types.',
          'Threats must be readable before they can cost the player progress.',
          'Use the most detailed graphics possible.',
        ],
        answer: 2,
        explanation: 'A decision rule lets the team choose between competing options. Readable threats constrain the obstacle design while leaving implementation choices open; the other options are vague aspirations or content targets.',
      },
      resources: [
        {title:'Gameplay system design for small teams (conference slides)',url:'https://media.gdcvault.com/gdc2025/Slides/Fan_Monica_Gameplay%2BSystem%2BDesign.pdf',why:'An industry designer’s slides on connecting design intent and systems thinking.'},
        {title:'Testing where the fun is (conference session)',url:'https://www.gdcvault.com/play/1014939/Where-s-the-Fun-How',why:'A practitioner perspective on questioning the experience before committing to a large build; recording access may vary.'},
      ],
    },
    {
      id: 'design-core-loop',
      title: 'Build a core gameplay loop',
      level: 'beginner', minutes: 26, tags: ['Rules', 'Game loop', 'First playable'],
      prerequisites: ['design-player-fantasy'],
      summary: 'Turn an experience brief into repeatable actions, clear state transitions and a reason to play another round.',
      objectives: [
        'Diagram the action, decision, result and repeat cycle as explicit game states.',
        'Distinguish the core loop from a session loop and long-term progression.',
        'Specify a complete short playthrough including failure, success and retry.',
      ],
      sections: [
        {
          title: 'The core loop lives at the scale of a decision',
          body: 'The shortest recurring sequence is the core loop. A player reads a situation, selects an action, receives feedback from the rules, then faces a changed situation. Each pass should reveal something new: a safer route, an opportunity, a cost, a higher target or a different opponent response. If the player simply waits for a bar to fill, identify which decisions actually alter the outcome. Repetition can be satisfying, but the reason to repeat should be intentional.',
          example: 'In a salvage game: scan wreckage → choose which salvage is worth carrying → retrieve it while spending limited battery → return or risk another pickup. Battery and inventory make the following decision different.',
        },
        {
          title: 'Keep immediate, session and progression loops distinct',
          body: 'The moment-to-moment loop deals with decisions made in seconds. The session loop gives the activity a beginning, middle and end: launch, overcome a sequence, receive a result, restart. The long-term loop changes available options through mastery, unlocks or goals across sessions. You can test the immediate and session loops without inventing a shop or account system. Add the longer loop after a single session feels worthwhile.',
          example: 'Immediate: choose a salvage target. Session: recover three parts and reach the airlock. Long term: earn a larger crate that changes route planning. A crate purchase does not rescue a dull retrieval mechanic.',
        },
        {
          title: 'Use explicit states to prevent contradictory outcomes',
          body: 'Describe the game as a small state machine: READY, PLAYING, RESULT_SUCCESS or RESULT_FAILURE, then READY again. For each transition write the input or rule that triggers it and what should happen once. Keep outcomes separate from animations. Otherwise the game may grant points twice, allow movement during an ending, or accidentally begin a new run before old timers are cleared. Reset all run-owned data in one place.',
          example: 'At 0 battery, PLAYING becomes RESULT_FAILURE exactly once. Pressing Retry resets battery, cargo, result and timer; it does not reload the page or preserve the previous run’s score.',
        },
        {
          title: 'Prove the loop, not just the rendering',
          body: 'A moving character or attractive environment is evidence that some presentation works, but it is not yet evidence of a complete game. Run a representative playthrough from a fresh start. Record a real input that changes state, an objective completion, a genuine loss and a retry. Verify the winning or losing condition is calculated by the rules rather than merely displayed as a label. A short, functioning loop is the safest base for expansion.',
          example: 'A test should confirm that choosing “Retrieve” adds a particular part to cargo and subtracts battery, docking with sufficient cargo wins, docking too early cannot win, and retry begins with empty cargo.',
        },
      ],
      practice: {
        title: 'Prototype a complete sixty-second loop',
        steps: [
          'Choose three pieces of state (for example battery, cargo and score) and define their starting values on paper.',
          'Draw the core loop with one action, a resource tradeoff and a visible result. Add READY, PLAYING and two terminal states.',
          'Implement or simulate one normal action, a loss condition, a win condition and Retry. Use placeholders rather than spending time on assets.',
          'Play four paths: win, lose, attempt an illegal win and retry. Write expected versus observed state values for each path.',
        ],
        doneWhen: 'The four paths can be repeated independently, all expected state transitions match the observed values, and reset removes the previous session’s score and timers.',
        challenge: 'Play the loop five times without adding content. Note one decision you make differently as your skill improves. If every attempt is identical, introduce a clearly signaled tradeoff.',
        wish: 'Build a compact original salvage prototype from the state machine above. Make every action visibly change the actual cargo or battery, include both success and failure, prevent premature success, and provide retry without reloading. Keep visuals simple until those rules are tested.',
      },
      check: {
        question: 'A salvage game displays “Success” after the timer expires even when the player recovered nothing. Which change addresses the core defect?',
        options: [
          'Calculate success from the actual cargo and docking conditions, and test both outcomes.',
          'Make the success text larger.',
          'Award a badge for waiting out the timer.',
          'Add a second level before the result.',
        ],
        answer: 0,
        explanation: 'The rules and the result screen must agree. Validating cargo and docking makes the objective real; changing visuals, rewards or content would leave the underlying state-machine problem intact.',
      },
      resources: [
        {title:'Gameplay system design for small teams (conference slides)',url:'https://media.gdcvault.com/gdc2025/Slides/Fan_Monica_Gameplay%2BSystem%2BDesign.pdf',why:'Useful source for thinking about systems and the effects of their rules.'},
        {title:'Rapid, iterative prototyping',url:'https://www.gdcvault.com/play/1016000/Rapid-Iterative-Prototyping-Best',why:'Practitioner approaches to making and refining the shortest useful playable experiment.'},
      ],
    },
    {
      id: 'design-meaningful-choice',
      title: 'Design choices that matter',
      level: 'beginner', minutes: 27, tags: ['Agency', 'Tradeoffs', 'Decision design'],
      prerequisites: ['design-core-loop'],
      summary: 'Give players understandable alternatives whose benefits and costs depend on the situation, rather than a single obvious best answer.',
      objectives: [
        'Identify a meaningful decision, its alternatives and its opportunity cost.',
        'Explain when an option becomes a dominant strategy and how to test it.',
        'Communicate relevant information before a decision without dictating the answer.',
      ],
      sections: [
        {
          title: 'A choice exists when alternatives change the outcome',
          body: 'An input is not automatically a decision. Two buttons that produce the same result only express preference, while two actions with meaningfully different costs, risks or future possibilities create a strategic decision. Express choices as conditional statements: option A is valuable when one condition holds, option B when another condition holds. The player needs a reason to favor either and an opportunity to switch as the situation changes.',
          example: 'In the salvage prototype, a dense battery yields six credits but occupies three slots, whereas a lightweight sensor yields three credits in one slot. Which is better depends on remaining capacity and travel cost.',
        },
        {
          title: 'Make opportunity costs visible',
          body: 'Opportunity cost is what you give up by making a particular choice. A route that takes longer may sacrifice time but conserve health. An expensive upgrade may foreclose another useful upgrade. Costs are meaningful when the sacrificed alternative would be valuable to the player. If an option is faster, safer and more rewarding all at once, it leaves little reason to choose the others.',
          example: 'Fast bridge: 12 seconds, exposed to gusts. Tunnel: 22 seconds, safe but requires power. Players who can afford power may use the tunnel; players with a tight deadline may risk the bridge.',
        },
        {
          title: 'Give players the information needed to reason',
          body: 'Fair uncertainty is not the same thing as an arbitrary surprise. A player can know a risk exists without knowing exactly how it will unfold. Provide readable signals, consistent costs and a way to learn from outcomes. Do not require players to consult an invisible damage spreadsheet to understand a beginner encounter. When testing a choice, ask what information players noticed, not whether they correctly guessed your preferred solution.',
          example: 'Mark the exposed bridge with visible wind flags and the tunnel with a clear battery requirement. A first-time player can infer the tradeoff even before learning the exact timings.',
        },
        {
          title: 'Look for dominant strategies, not equal numbers',
          body: 'A dominant strategy consistently beats alternatives under all relevant conditions. Exact symmetry is not necessary for balance: a slow utility role can be valuable alongside a fast scorer. Build a small matrix of situations, options and results; search for a row or column with no plausible counterexample. If players discover an unexpectedly strong action, analyze why before weakening it. It might have revealed a new choice worth preserving.',
          example: 'If the bridge is both faster and safe after an easily discovered jump maneuver, the tunnel is obsolete. Instead of adding arbitrary penalties, change costs or route conditions so both serve distinct purposes.',
        },
      ],
      practice: {
        title: 'Construct and test a two-route decision',
        steps: [
          'Draw two paths to the same objective. Assign a known time cost, a resource cost and one readable risk.',
          'Make a 2×3 choice matrix: two routes across three starting resource/deadline conditions. Predict which route is attractive in each condition.',
          'Ask two or more people to choose a route under each condition without giving your recommendation. Observe the choice and ask why afterward.',
          'Modify one cost or signal when a route is never selected or misunderstood. Repeat the same scenarios.',
        ],
        doneWhen: 'Both routes are defensible in at least one condition, players can name the tradeoff, and observed results reflect the chosen cost instead of converging to the same outcome.',
        challenge: 'Add a third conditional option without making it a universal upgrade. Describe what new situation it serves.',
        wish: 'Extend my prototype with two routes to the same objective. Implement the specified time and resource costs, readable risk signals, and distinct gameplay outcomes. Add a simple debug readout so I can compare routes in repeated tests.',
      },
      check: {
        question: 'Route A is always faster, costs less energy and is equally safe as Route B. What is the most useful next design step?',
        options: [
          'Randomly increase Route B’s visual quality.',
          'Remove the displayed energy cost.',
          'Reward choosing Route A every time.',
          'Redesign the situational tradeoffs so each route can be preferable under a known condition.',
        ],
        answer: 3,
        explanation: 'A dominates B across the stated conditions. Meaningful alternatives need a reason to exist; situational advantages and clear opportunity costs create a real decision instead of an artificial penalty or bonus.',
      },
      resources: [
        {title:'Gameplay system design for small teams (conference slides)',url:'https://media.gdcvault.com/gdc2025/Slides/Fan_Monica_Gameplay%2BSystem%2BDesign.pdf',why:'Practitioner material on interconnected mechanics and system-level consequences.'},
        {title:'Fast fail your systems with modeling',url:'https://gdcvault.com/play/1021449/Fast-Fail-Your-Systems-with',why:'A primary conference session on exploring behavior through small models before expensive production.'},
      ],
    },
    {
      id: 'design-feedback',
      title: 'Make feedback readable and satisfying',
      level: 'intermediate', minutes: 29, tags: ['Game feel', 'Feedback', 'Accessibility'],
      prerequisites: ['design-core-loop'],
      summary: 'Use anticipation, confirmation, recovery and accessible presentation to communicate the underlying game state clearly.',
      objectives: [
        'Separate mechanical state changes from the visual and sensory feedback that communicates them.',
        'Specify anticipation, immediate confirmation and recovery for one player action.',
        'Design redundant, reduced-motion-friendly feedback and test its readability.',
      ],
      sections: [
        {
          title: 'Feedback answers three player questions',
          body: 'Before acting, a player asks what can happen; during an action, they ask whether the input registered; after the result, they ask what changed. Give each question a signal. An available interaction can show a prompt, a committed action can produce a short pose change, and the result can change an object, score or status. Intentional polish reinforces the rules rather than competing with them. A particle effect that plays whether an action succeeds or fails is decoration, not reliable confirmation.',
          example: 'A repair station indicates an available socket. Pressing Use immediately moves the character’s hand. On a valid repair, the indicator turns online and the objective count increases. A failed repair reports a specific missing component instead of showing a false success flash.',
        },
        {
          title: 'Time feedback to the event it describes',
          body: 'Map visual and sensory feedback to anticipation, contact or activation, and recovery. Deliberate delay may communicate weight, but the player should not confuse that delay with unregistered input. Measure input-to-confirmation instead of assuming a longer animation is higher quality. Separate the gameplay event from the animation duration so optional effects and frame-rate changes cannot alter when the rules award results.',
          example: 'A charged jump shows a clear wind-up, responds immediately to release, marks takeoff at the moment velocity changes, and signals landing. The same movement still works if camera motion and particles are disabled.',
        },
        {
          title: 'Use hierarchy, restraint and redundancy',
          body: 'Not every signal deserves the strongest animation. Reserve the strongest effects for critical state transitions, give routine actions shorter feedback, and leave enough visual contrast to see the next decision. Redundant signals help people who cannot distinguish a color or do not use audio: pair color with shape, text or a change in the object itself. Provide reduced-motion options that preserve information while reducing flashes, camera shake and rapid transitions.',
          example: 'A goal station uses a check symbol and the word “Online” in addition to a green light. A failure uses an X and the missing requirement in addition to red. The signal stays understandable with sound off and reduced motion on.',
        },
        {
          title: 'Evaluate feel with a controlled comparison',
          body: 'Choose one action and record two otherwise identical versions. Start with functional feedback, then adjust one timing, emphasis or recovery behavior. Observe actual performance as well as preference: missed inputs, repeat presses, errors, time to recognize the result and ability to act again. A dramatic effect can feel impressive once but become tiring when a player repeats it hundreds of times. Test the repeated action, not only a highlight.',
          example: 'Compare an unresponsive collection against a version with an immediate pickup shrink and score change. If players still double-press Use, inspect interaction timing before adding larger particles.',
        },
      ],
      practice: {
        title: 'Create a feedback timing sheet and compare two builds',
        steps: [
          'Pick a single repeated action from an existing prototype. Write the exact rule change, input conditions and how success differs from failure.',
          'Design an anticipation cue, immediate input acknowledgment, outcome cue and recovery state. Include at least two independent ways to identify success.',
          'Build or mock version A using functional feedback and version B changing one timing or presentation variable; keep the game rules identical.',
          'Run five repetitions with sound off and reduced motion. Record missed or repeated inputs, recognition time and player preference.',
        ],
        doneWhen: 'The action changes game state exactly once, success and failure are distinguishable without color or audio alone, and reduced motion does not hide the next actionable state.',
        challenge: 'Repeat the action twenty times. Remove the least useful effect and see whether clarity, performance or comfort improves.',
        wish: 'Improve the feedback for my existing [action] without changing its timing or balance. Distinguish valid and invalid attempts through an immediate acknowledgment, a visible state change and readable status. Respect reduced motion, avoid excessive shake, and test the action with sound disabled.',
      },
      check: {
        question: 'A pickup animation plays and a bright flash appears, but inventory does not increase because the bag is full. What should the feedback do?',
        options: [
          'Play the same flash but increase its brightness.',
          'Show a distinct rejection cue explaining that inventory is full, leaving the item visible.',
          'Hide the item even though it was not collected.',
          'Increase the inventory count in the UI without changing the game state.',
        ],
        answer: 1,
        explanation: 'Feedback communicates the result of the actual rules. An explicit rejection and remaining item are truthful and actionable; success visuals or cosmetic state changes teach the player an incorrect mental model.',
      },
      resources: [
        {title:'Game feel and readable animation (conference session)',url:'https://gdcvault.com/play/1022759/Game-Feel-Why-Your-Death',why:'A practitioner session examining how presentation shapes the impact and readability of game events.'},
        {title:'Prime, teach, observe: tutorializing innovative mechanics',url:'https://gdcvault.com/play/1021120/Prime-Teach-Observe-Tutorializing-Innovative',why:'A conference reference for using observable gameplay to teach a player what actions mean.'},
      ],
    },
    {
      id:'design-difficulty-progression',
      title:'Shape challenge and player progression',
      level:'intermediate', minutes:32, tags:['Difficulty', 'Progression', 'Onboarding'],
      prerequisites:['design-meaningful-choice','design-feedback'],
      summary:'Teach mechanics, sequence increasing demands, and tune rewards and difficulty from evidence rather than arbitrary stat inflation.',
      objectives:[
        'Build an introduction, practice, test and combination sequence for a mechanic.',
        'Differentiate learning difficulty, execution challenge and resource pressure.',
        'Design a progression reward that expands a player’s available decisions.',
      ],
      sections:[
        {
          title:'Difficulty is several distinct demands',
          body:'A player may fail because they did not know what was possible, understood the rules but could not execute, had too little decision time, or were managing competing resources. These are different problems. Lowering enemy health does not fix an unreadable attack or confusing controls. Decide which skill a challenge is meant to examine, then isolate that variable before increasing several demands together.',
          example:'A platformer player repeatedly misses a moving platform. If they did not see it, improve framing or contrast. If they saw it but mistimed the jump, first offer a slower practice crossing. These solve different causes.',
        },
        {
          title:'Introduce, practice, test, combine',
          body:'Teach a mechanic in a safe context where the player can observe its effect. Follow it with an easy opportunity to practice independently, a test in which the mechanic solves an actual problem, and a combination with an earlier rule. Preserve a chance to recover from a beginner mistake. Only introduce a new pressure when the player has had a plausible chance to understand the old one.',
          example:'Introduce a dash on level ground; practice across a short gap with no penalty; test across a moving platform; combine with a wind gust that requires choosing when to dash. Do not begin with all four pressures active.',
        },
        {
          title:'Reward options and mastery, not chores',
          body:'Progression can reward player skill, new strategic choices, access to content, cosmetics or increased capability. Every unlock should have a recognizable purpose and a bounded cost. A mandatory repeated chore can inflate session count without strengthening the core experience. Use sidegrades to create new possibilities that make earlier decisions different, and avoid forcing obsolete routes merely to increase total playtime.',
          example:'A new climbing glove lets the courier grasp certain rough surfaces but consumes more stamina; a wind vane forecasts gusts but occupies the equipment slot. Both can change how an older roof is traversed.',
        },
        {
          title:'Tune one pressure and measure the result',
          body:'Maintain a short table of challenge variables such as speed, time window, resource availability and hazard frequency. Test a baseline and one changed version while keeping other factors fixed. Observe first-attempt completion, attempts before mastery, time spent, where the challenge failed and whether players knew why. Choose difficulty targets appropriate for your audience; there is no universal correct completion rate.',
          example:'A ten-second crossing originally allows three seconds of safe opportunity. Increase that interval to four seconds without changing movement speed or rewards. If both completion and understanding improve, you learned which pressure mattered.',
        },
      ],
      practice:{
        title:'Build a four-step mastery sequence',
        steps:[
          'Select one mechanic already present in your loop. State what a player must understand and execute.',
          'Design four short encounters: introduction, practice, test and combination. Vary only one new pressure at each stage.',
          'Create one progression reward as an option or sidegrade, stating its benefit and drawback.',
          'Run three or more complete sessions; record attempts, location of failures and whether players knew the cause. Adjust one variable and rerun.',
        ],
        doneWhen:'Each encounter tests an identifiable skill, a player can retry after failure, the reward changes a later decision, and one tuning adjustment has before/after observations.',
        challenge:'Design an assist mode that reduces the tested pressure without removing the core decision or changing unrelated systems.',
        wish:'Add a four-step, replayable teaching sequence for my existing [mechanic]. Introduce it safely, offer practice, test the skill, then combine it with one known rule. Record completion and failure locations; add an optional assist that widens timing but preserves the choice.',
      },
      check:{
        question:'New players can describe the rule but fail the first jump because the platform moves too quickly. Which intervention best addresses this evidence?',
        options:[
          'Reduce the early platform speed and keep the later mastery test for practiced players.',
          'Replace all jumping rules with automatic traversal.',
          'Add a longer text explanation of the already-understood rule.',
          'Give points every time the player falls.',
        ],
        answer:0,
        explanation:'The evidence points to execution timing, not a missing explanation or flawed objective. Reducing the early pressure gives room to practice while leaving the later challenge meaningful.',
      },
      resources:[
        {title:'Prime, teach, observe: tutorializing innovative mechanics',url:'https://gdcvault.com/play/1021120/Prime-Teach-Observe-Tutorializing-Innovative',why:'A primary design session on introducing mechanics and observing player understanding.'},
        {title:'Difficult games by data and design',url:'https://www.gdcvault.com/play/1034838/UX-Summit-Difficult-Games-by',why:'Practitioner discussion of using design and evidence to approach difficult experiences.'},
      ],
    },
    {
      id:'design-combat-balance',
      title:'Balance fictional combat and interacting rules',
      level:'advanced', minutes:39, tags:['Systems balance', 'Counterplay', 'Frame data'],
      prerequisites:['design-meaningful-choice','design-difficulty-progression'],
      summary:'Design game-only encounter rules with readable counterplay, meaningful recovery, bounded combos and measured tradeoffs between options.',
      objectives:[
        'Calculate frame advantage from a hypothetical game action’s recovery and opposing stun.',
        'Compare options across situations using risk, reward and counterplay.',
        'Plan bounded balance experiments that catch dominant behaviors without relying on a single win rate.',
      ],
      sections:[
        {
          title:'Model a game action as an opportunity and a cost',
          body:'For a fictional arena game, an action has a commitment period, a moment when it can affect the game state, and a recovery period. Speed, reach, accuracy, resource cost, defensive risk and recovery time determine its role. Strong actions can be fair when they expose the player to a clear, relevant response. The goal is not real fighting instruction; the timings, states and examples here exist exclusively to balance abstract video-game rules.',
          example:'A quick pulse costs one energy and causes small damage but can interrupt a slow charge. The charge has higher payoff if it connects, yet its long start-up is readable and an opponent can evade it. A shield blocks pulses but temporarily sacrifices movement.',
        },
        {
          title:'Calculate turn advantage on the simulation clock',
          body:'At a fixed 60 updates per second, each frame lasts about 16.67 milliseconds. If an action has seven remaining recovery frames on contact and the affected opponent cannot act for eleven frames, the actor recovers four frames earlier: frame advantage = opposing stun − remaining actor recovery. Positive advantage does not itself guarantee a combo; the next action must become active before the opponent can escape. Use explicit frame ranges and define whether each frame endpoint is inclusive.',
          example:'Quick pulse: 6 startup, 9 remaining recovery, 13 hitstun gives +4 on hit; 7 blockstun gives −2 on block. A follow-up with 8 startup frames does not automatically combo from +4. Test the input and the opponent’s first possible escape on the exact simulation clock.',
        },
        {
          title:'Prevent one option from solving every situation',
          body:'Create a matrix in which actions are evaluated against distinct opposing choices or encounters. A powerful action that also has the safest recovery, lowest cost and easiest execution may dominate the system. Preserve recognizable strengths and weaknesses, then test whether the weaker options have situational value. For combo systems, apply bounded chain length, damage scaling or release windows; never assume an animation is a valid interruption or escape.',
          example:'Pulse beats a slow charge when timed during startup; shield absorbs a pulse but loses mobility and can be bypassed by a game-rule interaction; a charge punishes predictable shield use but can miss a moving opponent. Each answer creates another risk.',
        },
        {
          title:'Use measurement as a diagnosis, not a verdict',
          body:'Log action usage, situation, successful hits, counter opportunities, total resource cost and round outcomes. Compare deterministic scripted matchups and human playtests separately. A 50% overall win rate can hide an action that wins whenever a particular condition occurs, while an initially weak option may be difficult but rewarding to learn. Change one variable, repeat identical scenarios and keep the variation that improves the intended tradeoff.',
          example:'If a scripted actor spends 80% of actions on pulse and wins every resource-limited encounter with no reason to charge, inspect pulse cost, recovery and opponent counter opportunities. Do not simply lower every action by the same amount.',
        },
      ],
      practice:{
        title:'Build a three-action balance worksheet',
        steps:[
          'Invent three abstract game actions and list startup, active duration, recovery, resource cost, hitstun and blockstun in a shared table.',
          'Calculate on-hit and on-block advantage and identify one response or counter-opportunity for each action in at least three situations.',
          'Implement a minimal training scenario with a deterministic seed, visible action timeline and two dummy behaviors; test a legal chain, a gap the dummy can escape, and an intentionally exhausted resource.',
          'Replay the same scripted sequences at least ten times per scenario. Record failures, option usage and whether the same result occurs from identical inputs.',
          'Change one timing or cost, rerun the exact scenarios and explain how the result affects the intended strengths and weaknesses.',
        ],
        doneWhen:'Every action has a distinct situational role, at least one legal and one escapable chain are confirmed by the simulation, chains cannot loop indefinitely, and the recorded before/after scenarios support one tuning decision.',
        challenge:'Investigate an apparent infinite chain or a strategy that ignores defense; add a test reproducing it before choosing the smallest rule change that closes it.',
        wish:'Implement a game-only abstract three-action training scenario from my frame and resource worksheet. Make startup/recovery and stun explicit; display frame advantage and input history; include a dummy with two deterministic behaviors. Test legal chains, escape windows, resource exhaustion and a bounded maximum combo length without changing unrelated mechanics.',
      },
      check:{
        question:'A video-game action has 12 recovery frames after contact and causes 16 frames of opponent stun. Which claim follows?',
        options:[
          'It guarantees every follow-up, no matter its startup.',
          'It is −4 because the opponent has more stun.',
          'It is +4 on hit; the next action still needs a valid timing-window test to establish a true combo.',
          'It causes exactly 16 points of damage.',
        ],
        answer:2,
        explanation:'Sixteen minus twelve is four frames of advantage. This measures relative readiness, not damage or a universal combo guarantee. The next action’s startup, cancellation rules and escape windows must still be checked.',
      },
      resources:[
        {title:'Fast fail your systems with modeling',url:'https://gdcvault.com/play/1021449/Fast-Fail-Your-Systems-with',why:'A primary conference session for modeling system interactions and testing alternative values before expensive iteration.'},
        {title:'Difficult games by data and design',url:'https://www.gdcvault.com/play/1034838/UX-Summit-Difficult-Games-by',why:'Practitioner material on understanding challenge with evidence instead of treating numerical tuning as a universal solution.'},
      ],
    },
    {
      id:'design-genre-prototype',
      title:'Prototype the mechanic that defines a genre',
      level:'advanced', minutes:35, tags:['Genre', 'Prototyping', 'Vertical slice'],
      prerequisites:['design-core-loop','design-difficulty-progression','design-combat-balance'],
      summary:'Choose a focused experiment that proves the genre-specific promise, then turn it into a complete vertical slice rather than a collection of placeholders.',
      objectives:[
        'Identify the highest-risk mechanic for a selected game genre.',
        'Define a one-room or one-round prototype with clear out-of-scope features.',
        'Specify a representative vertical slice and measurable gate before scaling production.',
      ],
      sections:[
        {
          title:'Genres are toolkits for different player decisions',
          body:'A genre is useful because it suggests expected skills and recurring choices. In a platformer, test movement feel and spatial readability; in a puzzle game, test the process of discovery; in an RPG, test agency and consequence; in a racing game, test momentum and track decisions; in strategy, test resource tradeoffs and planning. A familiar menu does not prove the defining skill works. Choose the promise that would be most disappointing if implemented poorly.',
          example:'A racing prototype does not need fifty vehicles to discover whether braking and cornering create interesting decisions. It needs one course with a readable curve, a finish condition and a repeatable timing comparison.',
        },
        {
          title:'Ask a falsifiable question before writing features',
          body:'The riskiest mechanic is an assumption that could invalidate the design, not necessarily the biggest feature. Write a short question you can answer with a cheap experiment, name the observation that would convince you, and decide what you will do if the hypothesis fails. Simplify art, narrative and supporting content so they do not conceal the result. Keep controls and feedback functional because those are often part of the experiment itself.',
          example:'For a puzzle adventure the question might be “Can a player infer the rotation rule from one demonstration without being told the solution?” A single room with a preview and undo may answer it more effectively than an elaborate campaign.',
        },
        {
          title:'Build a vertical slice with complete transitions',
          body:'A prototype tests an uncertain mechanic; a vertical slice demonstrates a small, representative version of the full experience, including its start, central decision, completion and recovery. It may use placeholder content, but the rules and transitions should be real. Set a visual and performance target for this slice and measure it on actual target hardware when available. Do not call an inactive button or simulated reward a functioning feature.',
          example:'A single arena contains a readable entry state, an actual opponent, the intended counterplay, a finish state, a result screen based on real game state and a rematch. Other arenas and online ranking stay off the scope list until the slice passes.',
        },
        {
          title:'Expand only where the current design earns it',
          body:'After acceptance, identify the parts that can become reusable data and the parts that require original content or engineering. Reuse encounter rules, control conventions and validation tools rather than duplicating them independently for every level. Be explicit about technology risks that still need their own prototypes, such as multiplayer authority, large world streaming, saving and device compatibility. A vertical slice proves the tested experience at its tested scale, not arbitrary future scale.',
          example:'If the first racing track works, create a reusable checkpoint rule and track schema. A large online roster still needs an independent networking test; it does not become reliable merely because solo laps pass.',
        },
      ],
      practice:{
        title:'Choose and ship a one-room vertical slice',
        steps:[
          'Pick one genre and identify the defining mechanic and its riskiest assumption. Write a falsifiable hypothesis and success criterion.',
          'List the smallest set of rules, level pieces and feedback needed to test it. Put at least five attractive but unnecessary features outside scope.',
          'Create a playable prototype and run the specific experiment. Record the observed result and revise one variable.',
          'Complete one representative sequence with real start, progress, finish, failure if relevant, and retry. Record a test for each stage.',
          'Before expanding, write remaining unverified assumptions and outline two independent experiments to test them.',
        ],
        doneWhen:'An independent person can play the selected slice from start to completion and retry; game-state evidence proves its central mechanic, and untested expansion assumptions are clearly excluded from any success claim.',
        challenge:'Adapt the same prototype into a different genre by changing its central decision, not simply its title or theme. Compare which existing systems remain useful.',
        wish:'Build only a single-room vertical slice for an original [genre] game. Prove [defining mechanic] through real player input, observable progress, a finish condition and retry. Follow the stated pass criteria and leave [out-of-scope list] out. Provide the controls and a repeatable playtest path.',
      },
      check:{
        question:'You are making a puzzle adventure and need to know whether players infer a rotation rule. Which work best answers the current question?',
        options:[
          'Build the final cinematic introduction.',
          'Make one test room with a demonstration, an independent inference task, a visible result and undo.',
          'Generate an inventory of one hundred decorative props.',
          'Add multiplayer ranking before the rotation puzzle exists.',
        ],
        answer:1,
        explanation:'The experiment should isolate the unproven decision. A small room with a demonstration, task and undo makes the learning process observable; other content cannot establish whether players understand the mechanic.',
      },
      resources:[
        {title:'Rapid, iterative prototyping best practices',url:'https://www.gdcvault.com/play/1016000/Rapid-Iterative-Prototyping-Best',why:'A primary industry session on reducing uncertainty through iterative playable experiments.'},
        {title:'Level design workshop: solving puzzle design',url:'https://www.gdcvault.com/play/1023549/Level-Design-Workshop-Solving-Puzzle',why:'A specialist conference reference for one genre’s distinct design problem: meaningful, fair puzzle interaction.'},
      ],
    },
    {
      id:'design-playtest-iteration',
      title:'Playtest, diagnose and iterate',
      level:'advanced', minutes:37, tags:['Playtesting', 'Evidence', 'Iteration'],
      prerequisites:['design-genre-prototype','design-feedback'],
      summary:'Capture observable player behavior and comparable test runs, turn findings into specific experiments, and preserve evidence for the next revision.',
      objectives:[
        'Write a testable design hypothesis, controlled scenario and observable metric.',
        'Distinguish usability observation, balance data, participant preference and a verified defect.',
        'Create a prioritized iteration record including before/after evidence and regression checks.',
      ],
      sections:[
        {
          title:'Start with a question, not a request for praise',
          body:'A useful playtest answers a defined question. Write the scenario, player type, starting state, expected result and what would disprove the hypothesis. A broad prompt such as “Did you like it?” can collect preferences, but it does not reveal why a player failed or how an action works. For early usability tests, give the player a goal and let them find their own path. Avoid coaching until you have observed what they attempted.',
          example:'Hypothesis: first-time players can find the repair station and activate it within forty-five seconds. Record time, wrong interactions and whether they discovered the Use prompt without hints. Ask them afterward what they believed would happen.',
        },
        {
          title:'Capture different evidence types separately',
          body:'A usability observation reports behavior: the player overlooked a prompt. A preference reports a subjective assessment: the player likes brighter effects. A balance observation compares outcomes in controlled situations. A defect is a reproducible violation of an expected rule, such as the score changing twice for one collection. All evidence can help, but one person’s opinion is not a verified defect, and a test bot’s completion is not proof that a new human player understands the loop.',
          example:'“Three testers never saw the tunnel sign” supports a readability investigation. “One tester dislikes tunnels” is a preference. “The tunnel sometimes consumes energy twice after retry” is a bug to reproduce with an exact input sequence.',
        },
        {
          title:'Keep the experiment comparable',
          body:'Record the prototype revision, settings, map seed if applicable, initial resources, input device and scenario. Make small groups of intentional changes and rerun the same script. Include a second scenario to check that a fix did not merely overfit the original case. For large samples, compare relevant cohorts and distributions as well as averages. For a few volunteers, report counts and concrete behaviors; do not overstate statistical significance.',
          example:'v12: four of six novices found the sign without a hint. v13 changes only sign placement: five of six found it. The result suggests an improvement, not universal proof. Repeat with additional independent participants and a different approach angle.',
        },
        {
          title:'Prioritize impact and preserve a regression trail',
          body:'Rank findings by how seriously they block the intended experience, how often they occurred, and how costly they are to fix. First address crashes, stuck states, incorrect wins, lost progress and unreadable critical actions. Link each chosen change to a hypothesis and record before/after observations, the revision identifier and what is still unverified. Once a bug is reproduced, write a deterministic regression scenario where possible so later features cannot silently reintroduce it.',
          example:'Finding: retry sometimes leaves the old countdown running. Fix: reset the session timer and result state together. Regression: lose, retry, wait for the old timer duration, then confirm that the new run is still active. Repeated success is stronger evidence than a verbal assurance.',
        },
      ],
      practice:{
        title:'Run and document a complete iteration cycle',
        steps:[
          'Choose one hypothesis about the defining mechanic of your vertical slice. Record build revision, initial state, scenario and a specific threshold.',
          'Ask three or more independent testers to play without coaching, or use a reproducible script for a rule-level question. Log observations and distinguish them from opinions.',
          'Rank findings by impact, frequency and feasibility. Pick one important change and write the expected improvement before implementing it.',
          'Repeat the same scenario with the change and add one alternate scenario. Compare results and note which parts remain unverified.',
          'Write a regression check for the most consequential defect or behavior; record the tested version and how to reproduce the result.',
        ],
        doneWhen:'Your design journal shows the hypothesis, comparable baseline and revised observations, one prioritized change, a repeatable regression and a specific unresolved question, without presenting unobserved behavior as fact.',
        challenge:'Ask a second person to reproduce the test from the written journal alone. Revise ambiguous instructions until their procedure agrees with yours.',
        wish:'Act as a playtest partner for this version of my prototype. Preserve the current working revision. Add an observable check for [hypothesis/action] and report exact starting conditions, input, state changes, and any failure. Fix only [selected finding], rerun the same check and a relevant alternate path, and distinguish observed results from unverified claims.',
      },
      check:{
        question:'A test bot still completes your game after a change, but people keep missing the first interactive object. What is the most useful interpretation?',
        options:[
          'Human observations are invalid because the bot succeeded.',
          'The entire core mechanic has been proven fun.',
          'The solution must be to raise the bot’s difficulty.',
          'The rule-level completion path may work, but the usability hypothesis failed; test and revise the interaction’s readability.',
        ],
        answer:3,
        explanation:'Automated completion and human understanding are different questions. The bot can prove a scripted path while real users reveal that navigation or interaction cues are unclear. Improve the cue and retest both dimensions.',
      },
      resources:[
        {title:'Moving the needle: user research at the end of production',url:'https://www.gdcvault.com/play/1022163/Moving-the-Needle-User-Research',why:'Primary industry session on using user research to prioritize actionable changes.'},
        {title:'Rapid, iterative prototyping best practices',url:'https://www.gdcvault.com/play/1016000/Rapid-Iterative-Prototyping-Best',why:'Practitioner material on repeated experimentation rather than treating an initial design as final.'},
      ],
    },
  ],
};
