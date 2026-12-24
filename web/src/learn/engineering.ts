import type { Track } from './types.ts';

export const engineeringTrack: Track = {
  id: 'engineering',
  title: 'Game programming & engine architecture',
  description: 'Learn how the world moves, responds to input, enforces rules, communicates online and stays fast. Start with vectors and finish with a measurable, maintainable multiplayer prototype.',
  takeaway: 'Build a responsive, testable game whose controls, simulation, rendering and network responsibilities do not fight one another.',
  icon: '⌘',
  lessons: [
    {
      id: 'engineering-world-coordinates',
      title: 'Coordinates, vectors and transformations',
      level: 'beginner', minutes: 28, tags: ['math', 'movement', '3D', 'transforms'],
      summary: 'Move a character deliberately, orient it in a world, and understand what a camera or parent transform changes.',
      objectives: [
        'Distinguish a position, displacement, direction and velocity in consistent units.',
        'Normalize directional input without increasing diagonal speed.',
        'Predict the difference between world-space and local-space transforms.'
      ],
      sections: [
        {
          title: 'Choose a coordinate convention',
          body: 'A coordinate system tells everyone what the numbers mean. In a 3D project, decide which axis points up, whether a unit corresponds to a metre, which way the character faces, and whether angles are radians or degrees. A position is an address; a displacement describes how to get from one address to another. Velocity is displacement per second. Write down the convention once so level designers, simulation code, saves and network messages agree.',
          example: 'If +Y is up, a player at (4, 1, 7) moves three metres east by adding (3, 0, 0). Its new address is (7, 1, 7); neither gravity nor the camera needs to change.'
        },
        {
          title: 'Vectors answer spatial questions',
          body: 'Subtract the observer position from a target position to obtain the direction towards the target. Its length is the distance. Divide by that length only when it is nonzero; the resulting unit vector has length one. Multiply by a desired speed and then by elapsed seconds to move the object. For keyboard input, cap diagonal vector length at one, but keep the magnitude of partial analogue input so a joystick can move slowly. Use a dot product of unit directions to compare facing without relying on angles around a discontinuity.',
          example: 'Input (1, 1) has length √2, so a full diagonal becomes (0.707, 0.707). At 6 m/s and a 1/60-second step, both diagonal and straight movement cover 0.1 m.'
        },
        {
          title: 'World and local space',
          body: 'An object can own children: for example, a character owns a backpack and the backpack owns a light. Their local transforms are measured relative to their parents, not the entire scene. A rotated parent rotates a child’s local direction; a translated parent moves its local point. Convert between spaces deliberately rather than mixing numbers from different frames. Animation offsets should generally be local; world navigation, collision, replication and saving should agree on a world-space address.',
          example: 'A lamp is one metre to the right of a vehicle locally. Rotate the vehicle 180 degrees and the lamp is now one metre to its left in the original world frame, even though the local offset never changed.'
        },
        {
          title: 'Interpolation is not authority',
          body: 'A smooth camera or rendering pose can interpolate between two known positions without changing the simulated address. This separation becomes particularly useful over a large map: local render geometry may use an origin near the camera while player state remains in absolute coordinates. Test spatial math at the origin, at negative coordinates, and far away. Log three numbers rather than trusting a view that may itself have a transform bug.',
          example: 'If the visual origin is (25000, 0, 25000), a marker at world (25003, 0, 25002) is rendered near local (3, 0, 2). Its saved coordinates stay absolute.'
        }
      ],
      practice: {
        title: 'Build a movement and orientation playground',
        steps: [
          'Create a flat scene with an origin marker and three distinctly colored axis markers. Label the coordinate units used.',
          'Move a character forward, sideways and diagonally at a declared speed. Show its position and travelled distance.',
          'Attach a decorative object to the character with a fixed local offset, then rotate the character.',
          'Compare one second of straight and diagonal motion; verify the attachment remains in the intended local place after a 180-degree turn.'
        ],
        doneWhen: 'The character moves 6 m in one second along either straight or full diagonal input (within 0.1 m), the coordinates match the markers, and turning preserves the attachment offset.',
        challenge: 'Relocate the experiment 25 km from the world origin and show that movement and local attachment still behave the same.',
        wish: 'Create a small coordinate playground with an origin and axis markers, a movable character, a visible X/Y/Z and distance HUD, normalized diagonal movement at six units per second, and a backpack that turns with the character. Keep the simulation coordinates independent of camera smoothing.'
      },
      check: {
        question: 'The full keyboard input (1, 1) makes the player move faster diagonally than straight. What should you change?',
        options: ['Double the vertical axis only', 'Normalize the full direction before multiplying by speed', 'Lower every movement speed', 'Multiply each vector component by frame rate'],
        answer: 1,
        explanation: 'The raw diagonal vector is √2 times longer than an axis-aligned vector. Capping its length at one preserves the same maximum movement speed in every direction.'
      },
      resources: [
        { title: 'Geometry Interfaces Module', url: 'https://www.w3.org/TR/geometry-1/', why: 'A standards reference for coordinate points, matrices and transformations.' },
        { title: 'Scene graph hierarchy', url: 'https://threejs.org/manual/pages/scenegraph.html', why: 'See how local transforms compose into world transforms in a practical renderer.' }
      ]
    },
    {
      id: 'engineering-simulation-clock',
      title: 'Update loops, fixed timesteps and interpolation',
      level: 'beginner', minutes: 32, tags: ['simulation', 'timing', 'determinism', 'rendering'],
      prerequisites: ['engineering-world-coordinates'],
      summary: 'Stop movement, physics and cooldowns from depending on how fast a device draws frames.',
      objectives: [
        'Explain why render cadence and simulation cadence can differ.',
        'Design a fixed-step simulation with bounded catch-up work.',
        'Identify which state is simulated and which values are only displayed.'
      ],
      sections: [
        {
          title: 'One game, multiple clocks',
          body: 'A rendering frame is an opportunity to show the current game, not a unit of gameplay. A fast monitor may present 144 frames per second while a weaker device presents 30. If you add one metre each frame, players on those machines move at different speeds. Use seconds for authored speeds and durations, and document what advances while paused, disconnected or hidden. Set up objects and controls once; update them during gameplay rather than recreating them every frame.',
          example: 'A 2-second boost should expire after two seconds of simulated time, whether the renderer displays 60, 120 or 288 frames during that period.'
        },
        {
          title: 'Fixed steps keep rules consistent',
          body: 'For rules that must be reproducible, choose a simulation step such as 1/60 of a second. Accumulate elapsed real time and consume it in increments of that step; a slow frame may need two or more updates, while a fast frame may need none. Restrict the number of catch-up steps and clamp a huge elapsed gap so one hitch cannot cause an endless recovery spiral. Use the engine’s established simulation loop when it already supplies bounded timing; do not accidentally nest another independent physics clock inside it.',
          example: 'With an accumulator of 0.045 s and a 1/60 s step, execute two updates (0.0333 s), retain about 0.0117 s, then render.'
        },
        {
          title: 'Render a smooth picture',
          body: 'Retain previous and current authoritative positions at step boundaries. The leftover accumulator divided by the simulation step tells you where to draw between those two poses. This displayed pose is slightly behind the newest authoritative state, which is a deliberate tradeoff for smoothness. Collision and scoring use simulated state, never the blended position. For animation and camera damping, use time-based smoothing rather than a fixed percentage per frame.',
          example: 'If position went from 10 to 12 at the last simulated step, rendering at 40% interpolation shows 10.8. The authoritative state stays 12.'
        },
        {
          title: 'Test motion with evidence',
          body: 'Compare equal-length simulated runs with different render cadences and verify final position, timers and points. Use controlled inputs, a known random seed, and snapshots of the results. Include a long hitch and a pause/resume scenario. A fixed step improves reproducibility but is not a magic guarantee: floating-point order, physics behavior, non-seeded randomness and unsorted iteration can still cause divergent outcomes.',
          example: 'For a 5 m/s character, run 120 fixed 1/60 s steps. Its expected displacement over 2 s is 10 m; report the measured result and tolerance.'
        }
      ],
      practice: {
        title: 'Build a clock-independent moving-platform test',
        steps: [
          'Make a platform that advances at four units per second from a marked starting point.',
          'Separate movement rules from rendering and represent a boost timer in simulation seconds.',
          'Use a fixed-step test harness or the engine-provided step function to run the same two simulated seconds at 30, 60 and 120 render frame cadences.',
          'Simulate a long pause and resume; bound catch-up work and show elapsed time and final platform position.'
        ],
        doneWhen: 'The platform travels eight units in two simulated seconds with consistent boost expiry across all three render cadences, and resume does not produce an uncontrolled jump.',
        challenge: 'Record a seed and a command timeline, then replay it twice; compare a serialized end-state snapshot.',
        wish: 'Build a movement timing test with a moving platform at four units per simulated second and a two-second boost timer. Expose a visible elapsed simulation-time and position readout, keep rendering independent of rules, and document how to compare equal-time runs at different frame rates.'
      },
      check: {
        question: 'After a tab wakes from a 20-second suspension, a game catches up for hundreds of simulation steps and freezes again. Which approach avoids this?',
        options: ['Run every missed step in one frame', 'Use the renderer frame index as physics time', 'Clamp large elapsed gaps and bound steps per frame', 'Apply interpolation to the authoritative collision shape'],
        answer: 2,
        explanation: 'A catch-up budget prevents missed time from causing runaway work. A game should have an explicit policy for elapsed time when it cannot simulate.'
      },
      resources: [
        { title: 'Fix Your Timestep', url: 'https://gafferongames.com/post/fix_your_timestep/', why: 'A primary practitioner explanation of fixed-step simulation, accumulation and interpolation.' },
        { title: 'Page Visibility API', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API', why: 'Understand why browser render loops can pause when a tab is hidden.' }
      ]
    },
    {
      id: 'engineering-action-input',
      title: 'Input, actions and cross-device movement',
      level: 'beginner', minutes: 30, tags: ['controls', 'input', 'accessibility', 'gamepad'],
      prerequisites: ['engineering-world-coordinates', 'engineering-simulation-clock'],
      summary: 'Build responsive controls that express what players intend, not which particular device or button they pressed.',
      objectives: [
        'Map physical inputs to semantic gameplay actions.',
        'Distinguish press, hold and release events and recover from interrupted input.',
        'Create tests for keyboard, touch and controller behavior.'
      ],
      sections: [
        {
          title: 'Separate input collection from intent',
          body: 'Keyboard keys, gamepad axes and touch gestures describe different hardware. Convert them into a small action vocabulary: Move, Jump, Interact, Pause and so on. Gameplay checks the action, not a particular key. Keep rebinding and accessibility within the mapping layer so a changed keyboard layout or controller can perform the same mechanic. Define whether movement is in world coordinates, camera-relative coordinates or character-local coordinates; then apply that transform before collision.',
          example: 'Space, a controller face button and a touch Jump button all produce JumpPressed. A mechanic needs one jump eligibility rule instead of three separate implementations.'
        },
        {
          title: 'Edges, continuous actions and buffers',
          body: 'A held action is true while the physical control stays down. A press edge occurs once when it changes from up to down; a release edge occurs once when it changes back. Running may be a hold, jumping may be a press, and a charged interaction may resolve on release. Avoid firing press-only actions on every frame of a held control. When fixed ticks consume input, carry a short timestamped press buffer so a quick tap between ticks is not lost; consume each edge once.',
          example: 'Holding Jump for half a second should cause one jump if Jump is a press action, not one jump on every simulated update.'
        },
        {
          title: 'Device imperfections and interruption',
          body: 'Analogue sticks usually report noisy values around their center, so use a small radial dead zone, normalize or remap the remaining range, and retain partial speed. When a tab loses focus, a device disconnects or a touch gesture is cancelled, clear only the affected input source and prevent stuck movement. If two physical controls map to the same action, that action remains held while either is active. Reconcile input on reconnect and do not replay stale pressed buttons into a new session.',
          example: 'The player holds W and the controller stick forward. Releasing W does not stop movement if the controller remains held; unplugging that controller clears its own hold.'
        },
        {
          title: 'Make controls observable',
          body: 'Display meaningful feedback for actions that are unavailable, such as a stamina meter or a brief in-game hint. Ensure controls have focus and menu transitions release gameplay input so typing in an interface does not move the character. Test the same mechanic on a small touch viewport, a keyboard, and a controller. Use safe test environments and independent instrumentation rather than relying only on what the animation appears to do.',
          example: 'Track a counter each time Jump is accepted, and compare ten taps on touch with ten key presses. Listen for a cancel event when leaving the game view.'
        }
      ],
      practice: {
        title: 'Build a device-neutral movement controller',
        steps: [
          'Declare Move, Jump and Interact actions and list their keyboard, touch and controller bindings.',
          'Show normalized direction, speed, and a counter of accepted Jump and Interact presses in a debug HUD.',
          'Test a long hold, a quick tap and two equivalent bindings held at once.',
          'Cancel a touch, move focus to a menu or disconnect the controller; verify stale actions clear without resetting the world.'
        ],
        doneWhen: 'Ten intentional presses yield ten accepted actions across equivalent bindings, a long hold does not spam press-only mechanics, and no movement persists after interruption.',
        challenge: 'Add user-configurable movement sensitivity, dead zone and a left-handed touch-control arrangement without changing jump rules.',
        wish: 'Make a keyboard, touch and controller movement demo with shared semantic Move, Jump and Interact actions. Show accepted presses and movement vector in a debug HUD, normalize full diagonal input, and release stale input on focus loss or touch cancellation without duplicating gameplay logic.'
      },
      check: {
        question: 'A player holds two different controls mapped to Interact, then releases only one. What should the action layer report?',
        options: ['Release Interact immediately', 'Trigger Interact again on every frame', 'Reset every input on both devices', 'Keep Interact held until both controls are released, without emitting another press'],
        answer: 3,
        explanation: 'A semantic hold aggregates its active physical sources. Releasing one source should not cancel another, and an already-held action should not emit a fresh press edge.'
      },
      resources: [
        { title: 'Gamepad input API', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API', why: 'Read how button and axis states are polled and gamepad connections change.' },
        { title: 'Pointer cancellation', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Element/pointercancel_event', why: 'Understand cancellation when a pointer gesture is interrupted.' }
      ]
    },
    {
      id: 'engineering-state-machines',
      title: 'Explicit state machines and gameplay rules',
      level: 'intermediate', minutes: 35, tags: ['state-machines', 'rules', 'debugging', 'lifecycle'],
      prerequisites: ['engineering-simulation-clock', 'engineering-action-input'],
      summary: 'Turn overlapping conditions into clear states, legal transitions and rules that can be tested.',
      objectives: [
        'Model a mechanic as a small set of mutually exclusive states with explicit transitions.',
        'Implement timed behavior and guards without contradictory flags.',
        'Separate the accepted rule event from animation and presentation.'
      ],
      sections: [
        {
          title: 'Represent what mode an object is in',
          body: 'Many bugs come from combinations of flags that were never meant to coexist. A single state value makes exclusive modes obvious. A door might be Closed, Opening, Open or Closing. Each state has permitted events and a defined result for unexpected events. Begin with a small state diagram before writing update code, and name the conditions that allow each transition. Concurrent concerns, such as a player being in a game session and also wearing a cosmetic item, should be separate state domains.',
          example: 'Closed + permitted Interact → Opening. Opening + animation complete → Open. While Opening, repeated Interact can be ignored instead of restarting the same animation.'
        },
        {
          title: 'Events, guards and entry effects',
          body: 'An event asks to change a state; a guard says whether it may change. Entry and exit actions run only when a transition succeeds, rather than every update. Store duration or remaining time in simulation units, replacing uncontrolled timers tied to a display. Define event priority when simultaneous inputs compete for an exclusive action. A rejected event should leave the state unchanged unless there is a deliberate feedback effect.',
          example: 'A lever requires a key card and an idle mechanism. KeyCardUnlocked and Idle are guards. A successful transition to Activating consumes the card once and starts a 0.8-second timer.'
        },
        {
          title: 'Keep the rule separate from the animation',
          body: 'The simulation should own selection, cost, damage, pickup, cooldown and completion decisions. Rendering, animation and audio display decisions already made. For example, label an animation’s functional contact window in simulation time, rather than allowing a missed graphic event to corrupt score. On restart, clear timers and instance-specific progress; preserve only explicitly saved data. If a mechanic can survive live code changes, define a small versioned state representation rather than copying live scene objects.',
          example: 'A racing checkpoint awards a lap only after crossing valid checkpoints in order; the celebratory animation may finish early or be disabled without granting or removing the lap.'
        },
        {
          title: 'Exercise every legal edge',
          body: 'Build a small transition table with input state, event, guard, expected state and side effect. Test both allowed and forbidden transitions, including repeated button presses and reset during a transition. Log the previous state, event and next state to explain failures. Test long runs rather than only a single successful use; the aim is to detect double rewards, stuck modes and accidental looping.'
        }
      ],
      practice: {
        title: 'Build a lockable, interrupt-resistant door',
        steps: [
          'Draw states Locked, Closed, Opening, Open and Closing with transition guards and timings.',
          'Implement an interaction that unlocks the door once and a separate open/close request; ignore duplicate events while moving.',
          'Display the state and remaining action time. Animate a visual door from the state but never trigger game rewards from the animation alone.',
          'Test repeated interaction, invalid attempts, reset midway through opening, and restart from a fresh game.'
        ],
        doneWhen: 'A locked door cannot open without the key, unlocking consumes the key once, repeated requests do not duplicate transitions, and reset restores a valid closed or locked starting state.',
        challenge: 'Add a blocked-close transition that returns the door to Opening when the doorway is occupied. Test that no actor is trapped.',
        wish: 'Build a small door-state-machine training level with locked, closed, opening, open and closing modes. Interactions must be guarded, key consumption occur only once, timers use simulation time, and the state HUD must show why repeated or invalid requests do not execute.'
      },
      check: {
        question: 'A reward is granted repeatedly because update() runs every frame while the player is in Completed. What is the cleanest fix?',
        options: ['Grant the reward once on the transition into Completed', 'Hide the reward animation', 'Lower the frame rate', 'Set a different random timer every frame'],
        answer: 0,
        explanation: 'Entry effects run only after a legal transition, so remaining in a state cannot accidentally repeat a reward.'
      },
      resources: [
        { title: 'State Chart XML (SCXML)', url: 'https://www.w3.org/TR/scxml/', why: 'The W3C statechart standard formalizes state configurations, events, transitions and entry/exit actions.' }
      ]
    },
    {
      id: 'engineering-collision-camera',
      title: 'Collision, movement feel and camera systems',
      level: 'intermediate', minutes: 40, tags: ['collision', 'physics', 'camera', 'movement'],
      prerequisites: ['engineering-world-coordinates', 'engineering-simulation-clock', 'engineering-action-input'],
      summary: 'Build movement that respects solid surfaces and a camera that supports the player instead of fighting them.',
      objectives: [
        'Distinguish visual geometry, colliders and overlap-only triggers.',
        'Explain broadphase, narrowphase and why fast objects can pass through thin surfaces.',
        'Create and test a third-person camera with obstruction handling and reduced motion.'
      ],
      sections: [
        {
          title: 'Colliders are not decorative meshes',
          body: 'A model can look solid without possessing a shape used by collision detection. Give walkable surfaces and obstacles simple colliders that match their functional silhouettes. Invisible collision volumes can be useful, but players should not hit walls they cannot see. A trigger reports overlap without preventing movement; use it for a checkpoint or collectible interaction. Collision groups filter which kinds of shapes can affect each other, so purely cosmetic geometry does not overwhelm the solver.',
          example: 'A detailed rail has bolts and decorative trim, but a simple box collider is enough to block a character. A checkpoint trigger can be a separate thin volume that does not block it.'
        },
        {
          title: 'Handle speed and narrow gaps',
          body: 'Collision broadphase narrows the list of potential shape pairs, then narrowphase checks the actual overlap or contact. Discrete simulation compares positions after a step; if a fast object moves farther than an obstacle’s thickness in one step it may miss that obstacle. Swept collision, shape casts, continuous detection or smaller simulation substeps can address this for important objects. Test slopes, thin walls, steps, corners and high-speed traversal without relying on visible geometry alone.',
          example: 'If a rolling ball moves 0.8 m per physics step and a wall is 0.1 m thick, the ball may cross completely between two position checks. A sweep along its previous-to-new path detects the wall.'
        },
        {
          title: 'Make the player feel grounded',
          body: 'A character motor usually needs different behavior from a free tumbling object. Separate horizontal intent, vertical gravity and grounded/contact state. Preserve expected speed and direction when climbing steps or sliding along barriers. Avoid resetting vertical velocity blindly whenever the character touches any wall; a wall is not a floor. Use consistent jump rules and verify edge cases such as a platform edge, slope transition or respawn after falling out of bounds.',
          example: 'A wall contact blocks the component of motion pointing into the wall, while tangential movement remains available. Ground contact has a suitable upward normal and can enable a new jump.'
        },
        {
          title: 'Design a camera around the action',
          body: 'The camera is a separate presentation system: it has a desired pose and an achievable pose. For a third-person view, determine the ideal offset behind the target and test the segment or shape swept from target to camera against occluding colliders. Shorten the offset when obstructed; restore it gradually when clear. Limit exaggerated shake and offer reduced-motion behavior. Test near walls, low ceilings, narrow corridors, rapid yaw changes and different aspect ratios.',
          example: 'The camera wants to be five metres behind the player. An obstacle lies at three metres, so move the camera to just in front of that contact and smoothly restore five metres when the obstacle clears.'
        }
      ],
      practice: {
        title: 'Build a traversal and camera test course',
        steps: [
          'Arrange a small ramp, low step, narrow corridor, thin barrier and walkable platform edge. Give each obstacle a deliberate solid or trigger shape.',
          'Add player movement and a checkpoint trigger with visible activation feedback.',
          'Add a third-person camera that shortens when an obstacle blocks its line to the target. Keep its smoothing and shake visual only.',
          'Walk, jump and approach corners at low and high speed. Repeat at different render rates, a phone-sized viewport, and reduced-motion settings.',
          'Record clipping or tunneling failures and fix one using an appropriate collision technique; rerun the same path.'
        ],
        doneWhen: 'The character cannot cross the solid wall, the trigger allows passage and activates once, step/ramp traversal behaves predictably, and the camera remains usable in the corridor without persistent clipping.',
        challenge: 'Add a collision-debug view that distinguishes character shape, static bodies and triggers, with a repeatable fast-ball sweep test.',
        wish: 'Create a small traversal test course with matching solid collision for walls, a step and ramp, a non-blocking checkpoint trigger and a third-person camera with obstacle shortening and smooth recovery. Add a reduced-motion option and an observable debug status for grounded, checkpoint and camera obstruction.'
      },
      check: {
        question: 'The player hits a thin wall at slow speed but passes through it at high speed. What should you investigate first?',
        options: ['Change the wall texture', 'Increase camera smoothing', 'Make the player invisible', 'Sweep or continuously test its movement path instead of only checking discrete endpoint overlap'],
        answer: 3,
        explanation: 'The object may cross the barrier entirely between two discrete checks. Swept or continuous collision detects contacts along that path.'
      },
      resources: [
        { title: 'Physics collider types', url: 'https://rapier.rs/docs/user_guides/javascript/colliders/', why: 'Primary physics library documentation explains shape selection, sensor colliders and collision behavior.' },
        { title: 'Continuous collision detection', url: 'https://www.rapier.rs/docs/user_guides/javascript/rigid_body_ccd/', why: 'Study the mechanism for avoiding missed contacts when objects move quickly.' },
        { title: 'Camera configuration', url: 'https://threejs.org/manual/pages/cameras.html', why: 'Understand perspective, aspect ratio and clipping bounds in a practical renderer.' }
      ]
    },
    {
      id: 'engineering-npc-navigation',
      title: 'NPC decisions, navigation and pathfinding',
      level: 'intermediate', minutes: 42, tags: ['AI', 'navigation', 'pathfinding', 'NPCs'],
      prerequisites: ['engineering-state-machines', 'engineering-collision-camera'],
      summary: 'Build believable opponents or companions that select goals, navigate around obstacles and recover safely when their plan fails.',
      objectives: [
        'Separate NPC perception, decision, path planning and movement.',
        'Use heuristic graph search to navigate a weighted traversable map.',
        'Bound planning work and recover from blocked or unavailable routes.'
      ],
      sections: [
        {
          title: 'The agent needs information, not omniscience',
          body: 'A non-player character is believable when it has understandable abilities and limitations. Give it observations based on nearby destinations, line of sight, sound cues or explicit triggers. Keep the decision policy separate from the code that steers the character. A state machine can describe Patrol, Inspect, Pursue and Return, with clear transition rules. Use a last-known location and a timeout when a target disappears instead of letting the agent know everything at all times.',
          example: 'A service robot patrols between three markers. On hearing a dropped object, it investigates that last-known point for four simulated seconds, then resumes its route if nothing is found.'
        },
        {
          title: 'Plan on a traversable graph',
          body: 'Represent reachable ground as cells, points or connected regions, with links describing legal movement. A path search accumulates the cost already travelled and estimates remaining cost to prioritize promising routes. For a flat four-direction grid with unit edge costs, Manhattan distance is a simple estimate; a diagonal graph needs a distance estimate consistent with its link costs. An admissible estimate does not overestimate the cheapest remaining path. Keep the pathfinding representation separate from rendered mesh tessellation.',
          example: 'On a 4-direction grid, (2, 3) to (5, 7) has Manhattan distance 7. Obstacle cells can lengthen the real path, but the estimate remains a lower bound.'
        },
        {
          title: 'Follow, replan and recover',
          body: 'Planning gives waypoints; movement turns those waypoints into legal character motion. Advance to the next waypoint within a tolerance, use collision-aware steering, and replan only when the goal moves significantly, a path is blocked or a planned timeout expires. Do not rerun a full search every frame for every agent. Bound expanded nodes or work per update and ensure unreachable goals return a clear failure rather than looping indefinitely. An NPC that cannot reach a goal can select a different destination or wait briefly.',
          example: 'If a door closes across the only route, the robot should detect that its next link is blocked, request a bounded new search, and return to patrol if no route exists.'
        },
        {
          title: 'Measure behavior under changing conditions',
          body: 'Show an agent’s current state, target, waypoint count and last search cost in a debug view. Test one agent first, then increase the count and distribute planner work across frames. Make scripted test routes deterministic with a seed and stable tie-breaking when comparing results. Track both outcome quality (did the agent reach the goal?) and cost (expanded nodes and time). Do not claim a larger world supports more simultaneous AI simply because the terrain is larger.'
        }
      ],
      practice: {
        title: 'Build a patrol-and-investigate robot',
        steps: [
          'Create a small maze with two routes, three patrol markers, and an interaction that raises an investigation cue.',
          'Construct a traversable navigation representation and plan a route around solid walls, showing the waypoints.',
          'Give the robot Patrol, Investigate and Return states; cap replan frequency and handle an unreachable target.',
          'Block its original route during play; observe a new route or clear recovery behavior, then spawn several agents and record planning work.'
        ],
        doneWhen: 'The robot reaches valid investigation points without walking through walls, uses the alternative route when the main route closes, and returns or waits predictably if no route exists.',
        challenge: 'Build a ten-agent stress test with staggered planning budgets and compare worst-case search time and expanded nodes to the one-agent baseline.',
        wish: 'Build a small maze patrol simulator with robots that investigate a visible cue, use a traversable navigation graph around walls, and return to patrol when their target is unreachable. Display each robot state and waypoint route. Bound search work and avoid replanning on every frame.'
      },
      check: {
        question: 'Ten NPCs each run a full map search every frame even when their targets and routes have not changed. What should you do first?',
        options: ['Increase the texture resolution', 'Reuse valid paths and schedule bounded replanning when needed', 'Make obstacles decorative instead of solid', 'Delete target checks'],
        answer: 1,
        explanation: 'Cached valid routes with event-driven replanning preserve behavior and avoid repetitive CPU work. Measure the change rather than assuming search cost.'
      },
      resources: [
        { title: 'A Formal Basis for the Heuristic Determination of Minimum Cost Paths', url: 'https://ai.stanford.edu/~nilsson/OnlinePubs-Nils/PublishedPapers/astar.pdf', why: 'The original A* research explains the heuristic search principle behind many path planners.' },
        { title: 'State Chart XML (SCXML)', url: 'https://www.w3.org/TR/scxml/', why: 'A primary reference for organizing decision modes and transitions.' }
      ]
    },
    {
      id: 'engineering-multiplayer-continuity',
      title: 'Multiplayer authority, replication and reconnect',
      level: 'advanced', minutes: 48, tags: ['multiplayer', 'netcode', 'authority', 'determinism', 'reconnect'],
      prerequisites: ['engineering-simulation-clock', 'engineering-state-machines', 'engineering-collision-camera'],
      summary: 'Keep players in one coherent shared game through latency, reconnects, joins and updates without treating remote requests as truth.',
      objectives: [
        'Define who owns player intent, authoritative shared state and visual prediction.',
        'Explain snapshots, interpolation, sequence numbers and deterministic local verification.',
        'Design and test reconnect, explicit departure and bounded data validation.'
      ],
      sections: [
        {
          title: 'Name the authority before writing netcode',
          body: 'A shared game needs an explicit decision-maker for authoritative state. A server-authoritative game validates client intents on a dedicated server; a room-host model may assign game simulation to a selected player instead. The latter simplifies a prototype but does not provide trusted competitive outcomes. Clients should request actions, such as an attempt to collect a token, while the authority verifies actor, distance, timing, remaining eligibility and current state. Use message size and rate limits, scoped authentication and rejection paths; keep secrets and financial decisions out of shared client state.',
          example: 'The client sends Collect request id 21 for token A. The authority verifies A still exists and is within interaction distance, then removes A and raises the score once. A duplicate request cannot award it again.'
        },
        {
          title: 'Snapshots, deltas and visible motion',
          body: 'A snapshot describes state at a known point in a session. A delta describes changes after that point. Use stable entity IDs, monotonic sequence numbers or ticks, and a bounded history so late or duplicate updates can be recognized. Joiners need a coherent baseline before applying further changes. Rendering can blend buffered movement snapshots, while local responsiveness may use prediction that is later reconciled with authority. Do not use a predicted image as evidence of a confirmed score.',
          example: 'If snapshots 101 and 103 arrive, buffer them for a smooth view and avoid replacing tick 103 with a delayed tick 102. An authoritative resync replaces the baseline before later deltas are applied.'
        },
        {
          title: 'Deterministic rules are useful, but not universal',
          body: 'Simulation replay is easiest when the input order, fixed step, random seed, iteration order and initial state are consistent. Compare compact serialized outcomes from repeated runs of the same command stream. Full lockstep requires every peer to produce matching results and may stall on missing input or diverge on unsupported physics differences; most action prototypes are better served by authoritative state and bounded prediction. Use a game-specific schema for coordinates, counters and objects instead of serializing renderer or physics handles.',
          example: 'Two peers replay a seeded ten-turn puzzle and compare the final grid, moves and score. If one generates a different random reward because it calls randomness in a draw function, fix the simulation boundary.'
        },
        {
          title: 'Treat disconnect, rejoin and version changes as states',
          body: 'A connection opening is not the same as joining a room. Wait for the room’s welcome or authenticated baseline before restoring gameplay authority. On a transient disconnect, freeze or clearly constrain affected gameplay, retain the last safe preview, discard stale action requests and try a bounded reconnect. A reconnect receipt should be scoped, short-lived and excluded from share URLs. Where a room cannot restore the previous seat, explain that a fresh join may reset session-only state. Do not silently move players into incompatible game versions; preserve saved progress separately from transient room state.',
          example: 'After a disconnect mid-collection, the returning client receives its original seat and current score in the baseline. If the action had already been accepted, it does not re-send that stale collection request.'
        }
      ],
      practice: {
        title: 'Build a two-player synchronized collection room',
        steps: [
          'Identify the room authority, local inputs, shared tokens and score, and a stable token ID scheme. State the project’s trust limitations.',
          'Make collection an action request that the authority accepts only once after checking proximity and eligibility. Display pending and confirmed score separately if prediction is used.',
          'Open two independent clients. Collect tokens and try a duplicate request; both views should converge on the same confirmed score.',
          'Simulate a disconnect while one client is approaching a token, then reconnect. Verify the returning player’s seat, current confirmed score and valid token state.',
          'Test a fresh player joining after several collections and a malformed or out-of-range action request. Record which outcomes are confirmed and which require separate services.'
        ],
        doneWhen: 'Two clients agree on token removal and score, duplicate or invalid requests cannot collect twice, a successful reconnect receives the latest confirmed state without replaying old actions, and a failed resume offers a clear fresh-join route.',
        challenge: 'Add and measure interpolation under delayed snapshots, then repeat the state tests with a joining spectator and an explicit seat expiration.',
        wish: 'Create a small two-player collection-room prototype with stable token IDs and authority-checked collect intents. Include shared confirmed score, duplicate-request protection, and a reproducible two-client join and reconnect test. Clearly describe if authority is room-host based and do not claim secure ranked or financial functionality.'
      },
      check: {
        question: 'A disconnected client has queued a collect request. When it reconnects, the target token may already be gone. What is the safest behavior?',
        options: ['Immediately add the score locally', 'Send every queued gameplay request, regardless of age', 'Wait for the verified welcome/snapshot, discard stale actions, then accept new validated requests', 'Create a new seat automatically and copy the old score without checking'],
        answer: 2,
        explanation: 'Reconnect re-establishes the room’s current authority and state. Replaying stale actions risks duplicate rewards and inconsistent simulation.'
      },
      resources: [
        { title: 'Snapshot Interpolation', url: 'https://new.gafferongames.com/post/snapshot_interpolation/', why: 'A primary practitioner explanation of buffering and blending network snapshots.' },
        { title: 'Deterministic Lockstep', url: 'https://gafferongames.com/post/deterministic_lockstep/', why: 'See the requirements and latency tradeoffs of running synchronized simulations.' },
        { title: 'WebSocket Security Cheat Sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html', why: 'Learn why authenticated connections still require message validation and rate limits.' }
      ]
    },
    {
      id: 'engineering-performance-architecture',
      title: 'Profiling, resource budgets and modular game architecture',
      level: 'advanced', minutes: 50, tags: ['performance', 'profiling', 'architecture', 'memory', 'testing'],
      prerequisites: ['engineering-simulation-clock', 'engineering-state-machines', 'engineering-npc-navigation', 'engineering-multiplayer-continuity'],
      summary: 'Measure what makes the game slow, improve the right subsystem, and make features reusable without creating a fragile monolith.',
      objectives: [
        'Measure performance reproducibly and separate CPU, GPU and resource bottlenecks.',
        'Choose a suitable optimization based on a measured bottleneck without changing game rules.',
        'Design reusable modules with clear lifecycle, authority and regression contracts.'
      ],
      sections: [
        {
          title: 'Measure frame time, not only average FPS',
          body: 'A steady 60 frames per second requires roughly 16.7 ms between frames; 30 FPS corresponds to about 33.3 ms. Averages can hide stutter, so record frame-time distributions, worst or percentile values, and traces during specific actions. Label the test device, viewport, quality settings, scene, build and duration. A CPU profiler explains scripting and simulation cost; renderer counters and GPU timing help confirm rendering bottlenecks. A texture allocation count is not a GPU memory measurement, and software-renderer results do not certify physical devices.',
          example: 'A five-second capture shows most frames near 15 ms but a 120 ms spike on entering a region. Investigate the region-load trace, not just the average FPS.'
        },
        {
          title: 'Reduce work without reducing the game',
          body: 'Identify what is expensive before optimizing it. Repeated CPU searches may benefit from an index or cached route; repeated objects may benefit from shared geometry and instancing; distant decorative models may use simpler silhouettes. Stream assets or terrain near relevant areas under bounded budgets rather than constructing an entire large world at startup. Keep collision, simulation authority and player-visible rules unchanged by rendering quality. Adapt resolution or distant visual detail gradually, with a deadband so quality does not oscillate every frame.',
          example: 'Reduce distant decoration from 600 to 90 triangles while using the same material and leaving the authoritative object state and collision unchanged. Compare matched camera captures and measured draw or geometry counters.'
        },
        {
          title: 'Define modules by ownership and lifecycle',
          body: 'A useful module owns a responsibility and exposes a small contract. A quest system stores objectives, an inventory system owns item mutation, a renderer projects current state, and a room module synchronizes permitted state. Construct instances once, feed them explicit commands and simulation time, and expose read-only or copied snapshots where practical. Keep stable IDs, configuration and state distinguishable; when a scene changes, release its geometry, materials, event listeners and timers, and make teardown safe to call twice.',
          example: 'The collection module offers collect(tokenId, actorId) to validated callers and snapshot() for display or persistence. A HUD does not mutate its internal collection counter directly.'
        },
        {
          title: 'Protect quality with regression and evidence gates',
          body: 'Benchmark a representative scene before and after a targeted change using comparable conditions. Confirm the actual objective loop remains playable: start, progress, finish and retry. Exercise pause, reconnect and version-update failure boundaries as relevant. Inspect logs, screenshots, performance traces and state snapshots; keep the last good revision if a replacement is broken. Avoid adding a dependency or complex architecture just to pursue a microbenchmark, and be honest about hardware or scenarios that have not been tested.'
        }
      ],
      practice: {
        title: 'Profile and modularize a busy game scene',
        steps: [
          'Build a representative playable loop with repeated decorative props, several NPCs, a collection objective and restart.',
          'Capture a baseline with recorded viewport, quality and test duration. Note frame-time distribution, draw calls, triangles, and one trace of a slow moment.',
          'Identify one measured bottleneck and make a focused change such as shared geometry, bounded navigation scheduling or decorative distance-based detail.',
          'Extract one game-rule system into a named command-and-state module with explicit setup, update and cleanup responsibilities.',
          'Repeat the identical benchmark and verify controls, objective, state after a safe update and restart. Document what improved, what worsened and what hardware was not tested.'
        ],
        doneWhen: 'The same playable route succeeds before and after, the target metric is measured and compared in matching conditions, and repeated restart does not create extra objects/listeners or duplicate objective progress.',
        challenge: 'Run the scene at two viewport sizes and quality levels; demonstrate that lower render complexity leaves collision, rules, objective progress and art identity intact.',
        wish: 'Create a small but busy playable scene with repeated props, NPC navigation, a collection objective and restart. Add a debug overlay showing observed renderer counts and timing guidance. Keep game rules separate from rendering, then propose one measurable optimization and rerun the same objective sequence, documenting device limits and actual before/after evidence.'
      },
      check: {
        question: 'A game drops frames when 100 identical decorative meshes appear. What is the best engineering approach?',
        options: ['Assume it is network latency and rewrite multiplayer', 'Hide the entire objective at lower quality', 'Add a second renderer automatically', 'Profile the scene, test shared geometry or instancing if draw overhead is the bottleneck, then compare matched measurements and gameplay'],
        answer: 3,
        explanation: 'A measured bottleneck justifies a focused change. Matched evidence and gameplay regressions verify whether performance improved without changing the game.'
      },
      resources: [
        { title: 'Runtime performance reference', url: 'https://developer.chrome.com/docs/devtools/performance/reference', why: 'A primary browser profiling guide for recording and interpreting execution traces.' },
        { title: 'On the Criteria to Be Used in Decomposing Systems into Modules', url: 'https://experts.mcmaster.ca/scholarly-works/2169027', why: 'Parnas’s foundational work explains how module boundaries organize independent responsibilities.' },
        { title: 'Renderer statistics', url: 'https://threejs.org/docs/pages/WebGLRenderer', why: 'The renderer API exposes actual rendering and allocation counters for evidence-based comparisons.' }
      ]
    }
  ]
};
