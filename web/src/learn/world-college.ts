import type { CollegeModule } from './types.ts';

/** Applied seminar material; cases use original hypothetical projects. */
export const worldCollege: Record<string, CollegeModule> = {
  'world-greyboxing': {
    opening: "5 minutes: Draw the last game space you remember and label three actions it supported. Recall the difference between an editor object's dimensions and the dimensions a moving player actually experiences. Today's purpose is to replace a beautiful but speculative plan with a playable spatial argument whose assumptions can be tested.",
    units: [
      {
        title: 'Topology before floorplan', minutes: 8,
        body: `A level graph represents dependencies, circulation and choices. Each node is an action or meaningful place, not necessarily a room. Each directed edge means that traversal is possible under specified conditions. A locked lift is an edge with a predicate, whereas a drop into a courtyard can be a one-way edge. This distinction lets the designer identify a stranded return route before drawing walls. Begin with the smallest success path. For a maintenance depot, players arrive at a gate, learn that it needs a charged cell, collect the cell, return and activate the gate. Mark the cell as mandatory and a lookout platform as optional. A visible gate that appears before the cell establishes a reason to explore; a gate that appears only after the cell makes that discovery arbitrary.

Now assign each edge a travel time and a cost. A branching path might be slower but safer, or shorter but require accurate movement. Two corridors that have identical costs, destinations and information offer little strategic difference unless their purpose is atmosphere. A planar graph can hide conflicts between routes, so add an elevation diagram or explicitly label crossings that do not connect. Ask whether a player can turn back from each node and whether a checkpoint preserves the correct dependencies. This paper representation is inexpensive enough to throw away. Only when the graph supports the intended choices should you commit to a blockout.`,
        checkpoint: 'Why does a one-way drop after acquiring a power cell need a planned connection back to the gate?', answer: 'The required return edge must exist in the acquired-cell state. A purely undirected room graph would falsely imply that the drop can be reversed.',
      }, {
        title: 'Controller-derived spatial metrics', minutes: 8,
        body: `Use measurement, not character art, to size architecture. In a prototype, expose the collision capsule, measure walk speed on a ten-meter marked lane, and record successful jumps from stationary and running approaches. Record camera obstruction separately from body obstruction. A character whose collision diameter is 0.7 m may pass through a 0.9 m opening, but a third-person camera could still make the passage disorienting. Record doorway width, ceiling clearance, slope and step limits, braking distance, turning radius, and safe landing depth. Let the game’s actual controller govern all values; a change to movement later is a reason to repeat the measurements.

Suppose the measured reliable standing jump is 2.6 m across five attempts and reliable running reach is 3.4 m. A mandatory gap of 2.1 m with a one-meter landing gives a margin for imperfect arrival speed; a 3.0 m gap could be an optional advanced alternative. Use empirical reliability, not the longest lucky attempt. A designer must account for reachable launch locations as well as gap width. If a wall ends half a meter before the apparent edge, effective reach differs from the diagram.

Map time onto the same metrics sheet. A straight 42 m route at measured 4.2 m/s takes ten seconds only under ideal uninterrupted motion. Turning, precise alignment, climbing and recognition introduce extra time. Label the resulting estimate as a lower bound, and replace it with observed time during the first run.`,
        checkpoint: 'A 24 m hallway takes 6 seconds uninterrupted at 4 m/s. Why might the actual median traverse take 11 seconds?', answer: 'The continuous-motion calculation omits turns, acceleration, recognition, and navigation obstacles. Measure actual runs rather than treating the theoretical lower bound as a pacing guarantee.',
      }, {
        title: 'Prototype, isolate, and falsify', minutes: 9,
        body: `A blockout is useful because it is cheap to change and difficult to misinterpret. Use consistent neutral geometry, distinct temporary markings for affordances, and a working outcome. It should be possible to begin at the same spawn, attempt the same required route, receive a meaningful confirmation, and reach an exit without opening the editor. Darkening everything to hide unfinished art defeats the diagnostic purpose. Use labels with the intended surface dimensions so a designer, programmer and artist are discussing the same contract.

Inspect collisions from the gameplay camera. In Pump Engine, an ordinary solid can use a world-space axis-aligned box; a rotated visible wall may therefore occupy more collision area than its silhouette suggests. Make narrow rotated architecture with simple well-aligned collision proxies or a tested collision representation supported by the engine. In a corridor test, mark two sample lines across a doorway and attempt movement from both. Check that removing the door removes its previous blocker, not merely its visible mesh.

A good iteration log states a hypothesis, a single change and an observation. For example, “failure occurs because the landing is too shallow” can be tested by changing landing depth without changing jump physics or lighting. Measure repeated attempts before and after. A small sample cannot prove universal accessibility, but it can identify an obvious regression. Preserve a known working blockout and rerun its full route after any controller or collider change. Only commission detail when the route, camera and physical interaction pass their specific acceptance gates.`,
        checkpoint: 'Your angled wall looks correct but players collide 0.5 m away. What should the first test isolate?', answer: 'Inspect the actual collision bounds and compare aligned proxy geometry against the same player route before changing navigation cues or movement speed.',
      },
    ],
    caseStudy: {
      title: 'The flooded access depot',
      scenario: 'A four-room prototype has a 4.2 m/s walking controller, 0.72 m capsule diameter and 2.5 m reliable jump. Players must retrieve a battery and return to a shutter. The art team has already proposed 0.9 m doorframes and a 3 m mandatory gap.',
      analysis: 'The success graph requires arrival → shutter discovery → battery → shutter → exit. Insert a route from the battery room back to the shutter that does not reverse a one-way descent. Start with 1.32 m clear doorway width (0.72 m collision diameter plus 0.30 m free space on each side), then test the third-person camera rather than assuming that number is sufficient. Replace the required 3 m gap with a 2.0 m jump and a generous landing; reserve a 2.7 m running alternative only if observed tests support it. A 42 m direct path takes at least ten seconds, so build a 15–25-second traversal beat before adding observation or interaction. Test the shutter while closed, open, and after returning from the cell. Record any collision discrepancy before refining the art.',
      takeaway: 'The design contract is a proved route, clearance and timing budget, not the aesthetic quality of the floorplan.',
    },
    lab: {
      title: 'Measured depot blockout', brief: 'Use a blank project copy or paper plus a runnable movement fixture to build a small battery-and-exit layout. Keep art provisional.',
      steps: [
        {minutes:3,task:'Draw five action nodes with one gated edge, one optional branch and a guaranteed return edge.'},
        {minutes:3,task:'Measure two movement capabilities and one camera or door clearance; compute the required dimensions and lower-bound travel time.'},
        {minutes:4,task:'Place neutral floor, doorway and battery/shutter proxies; mark a safe spawn and implement a finish condition or a manual verification of its state.'},
        {minutes:3,task:'Traverse required and optional paths from the player camera. Record time, clipping, and first failure.'},
        {minutes:2,task:'Adjust exactly one failing dimension and repeat the same approach; document before and after.'},
      ],
      deliverable: 'A labeled route graph, metrics sheet, two run records and the revised blockout or annotated screenshots.',
      rubric: [
        {criterion:'Topology',meets:'At least five action nodes, a gated edge, and a physically valid return route are shown.'},
        {criterion:'Measurement',meets:'Two observed capabilities and one calculated clearance or timing estimate include units and a stated margin.'},
        {criterion:'Gameplay proof',meets:'Two runs show objective and exit status with no editor teleport or unintended clipping.'},
        {criterion:'Iteration',meets:'One isolated change has a before-and-after observation that addresses the original failure.'},
      ],
      extension:'Repeat the passage and jump using touch input or a different camera distance, then revise the reliable clearance margin.',
    },
    assessment: [
      {question:'A room graph has an exit after a one-way drop and the only battery is behind a previously visited gate. The player cannot climb back. What must change first?',options:['Increase the size of the landing below the drop','Introduce a reachable return edge or relocate the required battery','Add a battery-location marker before the drop','Move the checkpoint to the bottom of the drop'],answer:1,explanation:'Topology is broken. A required item must be obtainable before irreversible traversal or a valid return must be available.'},
      {question:'A measured capsule diameter is 0.8 m. You choose 0.3 m free clearance on both sides. What is the initial doorway width to test?',options:['1.1 m','0.8 m','1.4 m','1.8 m'],answer:2,explanation:'0.8 + 0.3 + 0.3 = 1.4 m. Camera and actual collision tests still determine reliability.'},
      {question:'Three testers fail at a doorway although the visible gap is wide enough. Which experiment best isolates the cause?',options:['Overlay collision proxies and replay the same approach','Reduce capsule width and replay','Widen the visible doorway until it feels passable','Add an approach marker to center the player'],answer:0,explanation:'Checking the blocker against visible dimensions targets the observed discrepancy without confounding the test.'},
    ],
    reflection: 'Which measurement surprised you, and what specific future art change should trigger that measurement again?',
  },

  'world-wayfinding': {
    opening: "5 minutes: Sketch your route to a familiar real-world destination without looking at a map. Which features identify direction, which identify a junction, and which identify arrival? Connect these roles to the blockout graph. This session develops navigation that is understandable from the moving player camera rather than only from the designer's overhead view.",
    units: [
      {
        title:'Spatial hierarchy and visual salience',minutes:8,
        body:`Players form a mental map from memorable relationships, not an exact survey. A global landmark answers a regional orientation question, a district identity provides a recognizable change of context, and a local marker identifies the correct approach or interaction. A single landmark cannot do every job: a distant observatory may orient a player across the valley but cannot distinguish two adjacent doors. Establish a visual hierarchy by making the observatory’s silhouette unique, using terrain or architecture to separate districts, and placing a distinctive entrance feature near the required control.

Salience is relative to surroundings. A bright red object loses value in a room full of red sources, and a giant tower cannot orient anyone when every skyline has the same tower. Use shape, edge contrast, height, movement where appropriate, and spatial framing in addition to hue. Different silhouettes must still match the art direction; contrast need not mean random colors. A player navigating in fog or a narrow view may lose distant references, so design local redundancies. A low stone bridge plus a fork sign can identify the same junction when the ridge is temporarily obscured.

At an important destination, the broad silhouette should lead to a door, and the door should lead to the correct usable object. Decorative prominence should not accidentally imply a required interaction. Test hierarchy from the actual arrival position, not a hand-composed cinematic screenshot. A waypoint can support navigation, but it should not be the only evidence that the intended place is real and reachable.`,
        checkpoint:'A player recognizes the wind tower at a distance but cannot distinguish its two service entrances. Which layer is missing?',answer:'A local arrival cue identifying the correct usable entrance, not another global skyline landmark.',
      },
      {
        title:'Decision points, route grammar and loops',minutes:8,
        body:`Wayfinding is strongest when the player can make the next choice before reaching the junction. Look at the intended approach direction and establish a clear view cone: place a doorway or path bend so the player sees the destination or evidence of it while moving normally. A required right-hand branch that sits behind the arrival camera is not inherently impossible, but it needs an early reveal or a nearby contextual instruction. If a junction has three exits, assign each a function and a distinct identity. Avoid three visually equal branches when only one continues progression and the other two have no value.

A route grammar is a consistent relationship between environmental signs and actions. In a fictional pumping station, service hatches might consistently use ribbed frames and readable maintenance labels. Decorative panels should not use the same interaction treatment if they never open. Players learn that grammar through successful repeated examples, so introducing exceptions requires an explicit signal. The grammar also applies to elevation changes: a lit stairwell may communicate public access, whereas a ladder behind a barrier implies optional technical exploration.

An optional loop should advertise a reason to deviate, then return the player to recognizable geography. A viewpoint, a useful item, or a shortcut can be a payoff without presenting it as necessary. Check approach and return directions: a gateway visible forward may vanish behind its own wall on the way back. Build the main route so a player who declines optional exploration still sees the next required objective. This keeps curiosity voluntary rather than accidental punishment.`,
        checkpoint:'An optional cache path ends in a room that has no perceptible return connection. What is the smallest wayfinding improvement?',answer:'Give the player a recognizable return edge or shortcut to a familiar point, and signal it from the payoff room; the optional branch should not strand navigation.',
      },
      {
        title:'Observe navigation rather than explain it',minutes:9,
        body:`A reliable navigation study separates behavior from explanation. Prepare a task such as “reach the workshop using any available route” without giving directions. Start each run from the same position, facing and objective state. Record first wrong turns, hesitation longer than a chosen threshold, reversals, camera sweeps and arrival time. Note whether an incorrect route was an intentional exploration choice or an unintended error. Afterward, ask participants to point to their next intended destination and describe the cues that influenced them. Do not interrupt a hesitation by coaching; doing so makes the path test meaningless.

Create a small decision-point table. For junction J2, list the intended approach, alternatives, the visible cue, and the expected outcome. Test each from both directions, because route readability is directional. If three participants all overshoot J2, strengthen that particular clue before adding a global arrow. Consider camera effects, fog, contrast and device width. A clue that only fits an ultra-wide viewport might disappear on a phone, and a purely color-coded gate can become indistinguishable when color differences are not perceived.

Use a simple accessibility comparison: inspect grayscale or reduced contrast, simulate a narrow layout, and confirm that shape, location, text or sound redundantly indicates the action. The goal is not to ban HUD navigation; a short optional direction cue may be the appropriate accommodation. Success is the correct destination with reasonable orientation cost, not every participant choosing the identical path. Record sample size and route variations so future designers can judge the strength of the evidence.`,
        checkpoint:'How do you distinguish a wrong turn from enjoyable exploration in an observation log?',answer:'Combine the route and timing record with a post-run question about intended destination and cue interpretation; do not treat every optional deviation as an error.',
      },
    ],
    caseStudy:{
      title:'Three roads into Glassbank',
      scenario:'The player approaches a town crossroads from a riverside path. Three similarly sized warehouses flank the fork; the required dispatch office lies behind the center warehouse. Eight pilot runs produce five wrong turns at the fork, mostly to an optional market.',
      analysis:'The distant bridge or water tower cannot identify the dispatch entrance because all three buildings occlude it. Create a unique office roof vent visible above the center warehouse and open a narrow view corridor from the path that frames its entrance. Use a distinct gate shape and a dispatch label at the final arrival. Preserve the market route but place a stall or produce crate at its threshold to clarify its purpose; add a short return through the square. Test the fork again from both riverside and square approaches with no coaching. Record first-choice accuracy and median time to office, while keeping the optional market visits in a separate count. A goal of six correct first choices out of eight is an initial study target, not proof of universal accessibility.',
      takeaway:'A readable route is a chain of distinct orientation, decision and arrival cues.',
    },
    lab:{
      title:'The Glassbank navigation audit',brief:'Design a junction with a required destination and two intentional alternatives. Use a blockout and a short observational test.',
      steps:[
        {minutes:3,task:'Sketch three branches, identify their roles and choose global, junction and arrival cues.'},
        {minutes:3,task:'Place stand-ins for two contrasting silhouettes and frame the next destination from the default approach.'},
        {minutes:3,task:'Add an optional payoff and a recognizable rejoin or return edge; walk all paths.'},
        {minutes:4,task:'Record an uncoached navigation attempt (or clearly labeled self-test) from each direction, noting hesitation and first choice.'},
        {minutes:2,task:'Check a narrow or grayscale viewport, revise one clue and record why.'},
      ],
      deliverable:'Two annotated approach views, a destination/branch diagram and an observation table.',
      rubric:[
        {criterion:'Landmark hierarchy',meets:'One global, one junction, and one close actionable clue have distinct jobs and shapes.'},
        {criterion:'Route comprehension',meets:'Required and optional branch purposes are visible before or at the decision point.'},
        {criterion:'Return path',meets:'The optional payoff reconnects to recognizable geography without mandatory reward collection.'},
        {criterion:'Observation',meets:'Two directional attempts and one non-color or narrow-viewport check are recorded.'},
      ],
      extension:'Add a dusk or fog variant, keeping the same route and measuring whether local cues remain usable.',
    },
    assessment:[
      {question:'A player can see a distinctive skyline landmark but all nearby gates have the same frame. Which addition most directly improves arrival recognition?',options:['Increase the distant landmark silhouette','A unique gate silhouette and contextual label near the correct gate','Apply the same stronger contrast to all nearby gates','Move the global marker farther above the skyline'],answer:1,explanation:'A local unique cue identifies the final action; the global landmark already solves orientation.'},
      {question:'Four of six participants turn away from a required path at the same junction; one knowingly visits a reward. How should you analyze the data?',options:['Classify all diversions from the shortest path as errors','Temporarily remove optional paths and report only that result','Separate intentional exploration from mistaken navigation and retest the junction clue','Track total arrival time without classifying the detours'],answer:2,explanation:'The evidence identifies a specific readability issue, but optional exploration is a valid choice rather than necessarily a navigation error.'},
      {question:'The same door is recognizable from the main path but invisible when returning. Which test should be added?',options:['A reverse-approach view and cue test','An overhead route-distance comparison','A second forward-only playthrough','A brighter version of the same forward-facing cue'],answer:0,explanation:'Decision cues must work from the directions players actually use, including the return route.'},
    ],
    reflection:'Identify one decision point where your art direction currently competes with the clue. What contextual cue could preserve the style while improving orientation?',
  },
  'world-encounter-pacing': {
    opening:"5 minutes: Recall an obstacle whose failure taught you what to do next, and one that felt arbitrary. Explain the difference in information available before action. Today's aim is to plan and tune an encounter so its pressure, decisions and recovery form an intentional sequence.",
    units:[
      {
        title:'Teach, use, vary, release',minutes:8,
        body:`An encounter is a sequence of changing information and pressure rather than a room full of hazards. Establish the objective and the relevant rule before the most demanding version of the task. A teaching beat creates a low-cost example: a rotating bridge can be observed safely, then crossed while stationary. The application beat asks the player to use the rule at meaningful risk. A variation adds a choice or twist after the relationship is understood. A recovery beat gives the player time to register the result, gather resources or interpret the next objective.

Translate this into a diagram with time and pressure axes. The vertical axis is a design hypothesis, not a precise emotional measurement. Mark anticipation, execution, feedback and downtime. A five-minute experience might use 20 seconds for orientation, 45 for teaching, 75 for application, 90 for variation and 70 for traversal and release. These numbers guide composition; actual pacing changes when players stop, retry or take alternatives. Constant high-pressure activity does not necessarily feel exciting. It can reduce clarity and make successive challenges psychologically indistinguishable.

Vary the source of pressure rather than simply increasing enemy health or obstacle speed. A player who understands periodic platforms could later choose a slower robust route or a faster precise jump under the same underlying timing rule. Avoid adding unfamiliar controls, an unclear objective and a new punishment simultaneously. If the encounter fails, players and designers should be able to identify whether comprehension, timing or execution caused it.`,
        checkpoint:'Why give a safe observation perch before a rotating bridge challenge?',answer:'It lets the player perceive the timing rule and opportunity before an expensive attempt, so subsequent failure can be interpreted as an execution or strategy problem.',
      },
      {
        title:'Spatial composition as a decision machine',minutes:8,
        body:`Map the encounter onto the level rather than assuming a challenge can be dropped into any room. The arrival space controls the first information available to the player. The engagement area establishes movement clearance, visibility, timing and available alternatives. The exit provides confirmation and transition. For an obstacle room, inspect where the player stands when the hazard telegraphs, how far movement travels, and whether the safe location is visibly and physically reachable. For a noncombat pressure puzzle, distinguish the locations of controls, feedback and consequences so the rule can be inferred.

A choice requires at least two genuinely viable options under the same initial state. Suppose a short catwalk takes 12 seconds but requires two precise jumps, whereas a side walkway takes 25 seconds with one simple interaction. The fast route should not be a concealed trap, and the safe route should not be so costly that it is effectively unusable. Define intended risks and expected feedback before writing the obstacle script. Geometry can make the two alternatives perceivable simultaneously from a staging area. If one route is conditional on an item or previously taught skill, show the condition rather than letting players repeatedly collide with an unexplained barrier.

Use a simple encounter ledger: objective, teaching cue, available decisions, failure consequence, recovery point and finish evidence. Keep the mandatory path within measured controller limits. Optional mastery may demand tighter precision, but the base task must remain solvable. This ledger makes it possible to compare design intention with actual player behavior rather than conflating encounter density with meaningful complexity.`,
        checkpoint:'A short route is harder and a long route safer. What evidence should establish that this is a real choice?',answer:'Both routes are reachable from the same initial state, their risks and costs are communicated, and each can complete the same objective under its intended conditions.',
      },
      {
        title:'Checkpoint economics and diagnostic playtests',minutes:9,
        body:`Failure cost is part of encounter difficulty. Retrying a ten-second timing challenge after a two-minute unskippable walk makes experimentation expensive without increasing the skill required. Locate the recovery point immediately before the relevant decision, with sufficient room to perceive the hazard again. Determine which state resets: temporary timers, moving platforms and local puzzle switches usually return to a known baseline, while durable quest completion and earned one-time rewards should not be duplicated. List the reset effects rather than relying on an implicit whole-level restart.

Instrument a test with beat IDs, attempt times, failure reasons and whether the player understood success. Separate time spent learning from repeated execution. If the safe teaching beat is completed by everyone but the first application fails repeatedly, measure transition clarity or physical margins. If informed players know the correct response yet consistently miss the required window, tune the window or approach. Do not increase reward payouts to conceal a navigation or timing defect. Similarly, a recovery checkpoint should not silently skip a required objective.

Collect several repeated attempts from consistent starting state and at least one fresh observation when possible. Compare distributions instead of a single average: two fast clears and one extremely long retry can share a mean with a consistently moderate encounter. Record median, range and first failure location. A small classroom sample supports a design hypothesis, not a population-level conclusion. Change one variable, run the same beat again, and retain evidence of failures as well as successes. The design becomes more reliable when each adjustment can be defended from observed behavior.`,
        checkpoint:'A player finishes a high-risk beat, disconnects, and resumes. What should checkpoint restoration avoid?',answer:'It should restore committed progress without replaying one-time effects, while resetting only defined transient hazards and timers.',
      },
    ],
    caseStudy:{
      title:'The tidal sluice sequence',
      scenario:'A platformer has a safe movable dam gate, a timed two-platform crossing, a precision shortcut and a refuge. Five first-time players clear the teaching beat in roughly 15 seconds, but four fail the first timed landing; median application time is 65 seconds instead of the planned 25.',
      analysis:'Do not raise difficulty across the level or add more platforms. The discrepancy is concentrated at one landing. Inspect whether the platform phase is visible from the approach, whether the jump distance is within measured ability, and whether the feedback shows why the previous attempt failed. Move the observation perch, enlarge the landing or retime one window independently. Put the checkpoint just before the crossing; restore the timer and bridge phase but retain the learned milestone. Keep the shortcut optional, then compare the same landing across the next five attempts and measure the new failure count and median. The refuge should communicate that the sequence ended rather than immediately introducing another rule.',
      takeaway:'Challenge should come from understanding and executing the designed problem, not from opaque information or avoidable repetition.',
    },
    lab:{
      title:'A four-beat sluice encounter',brief:'Choose one controller or interaction mechanic and design a playable teaching, application, variation and recovery sequence.',
      steps:[
        {minutes:3,task:'Draw a time/pressure graph and specify the rule, intended learning outcome and finish evidence for all four beats.'},
        {minutes:3,task:'Sketch the geometry showing observation, launch, landing, optional alternative and safe refuge.'},
        {minutes:4,task:'Implement or prototype the timing window, a retry point and explicit transient reset effects.'},
        {minutes:3,task:'Make three equivalent attempts; record time, first failure, and whether feedback explains it.'},
        {minutes:2,task:'Change one measured variable in the weakest beat and repeat one attempt.'},
      ],
      deliverable:'A four-beat spatial diagram, reset contract, timing/failure log and revised playable encounter or annotated interaction fixture.',
      rubric:[
        {criterion:'Learning arc',meets:'Teaching, application, variation and recovery are all identifiable and teach one coherent rule.'},
        {criterion:'Meaningful choice',meets:'Two viable routes or strategies differ in stated cost/risk and each reaches the objective.'},
        {criterion:'Retry behavior',meets:'A failure returns to a safe preceding state without duplicating a durable reward.'},
        {criterion:'Measurement',meets:'Three comparable attempts and one isolated retest record a measurable outcome.'},
      ],
      extension:'Add a mastery route with a tighter timing window but no mandatory progression advantage, then compare novice and confident attempts.',
    },
    assessment:[
      {question:'Most players understand a platform rule but miss a mandatory 3 m jump despite a 2.5 m reliable measured reach. What is the first design change?',options:['Add a midair timing indicator but retain the measured gap','Increase the minimum run-up while retaining the unreliable gap','Offer a stronger completion reward','Shorten or redesign the mandatory gap within measured reach'],answer:3,explanation:'The observed movement constraint, rather than explanation or reward, is the decisive blocker.'},
      {question:'A difficult obstacle retries from a checkpoint 100 seconds earlier. Which modification lowers failure cost without removing the challenge?',options:['Reduce timing speed for all players after any failure','Move the checkpoint to a safe spot immediately before the obstacle and reset its transient state','Allow a full retry but preserve the previous hazard phase','Provide a skip after a single failed attempt'],answer:1,explanation:'Recovery placement reduces unrelated repetition while preserving the original timing and execution requirement.'},
      {question:'Five pilot times are 23, 24, 25, 26 and 102 seconds; the last run failed at one landing. What should a designer examine first?',options:['Only the mean clear time across all five runs','Median clear time alone, ignoring the long run','Median/range and the specific repeated failure location','Overall level clear time after adding another sample of obstacles'],answer:2,explanation:'The distribution and location reveal a localized issue that an average alone can obscure.'},
    ],
    reflection:'Which pressure in your encounter is deliberate skill expression, and which costs could be removed without changing what the player learns?',
  },
  'world-environmental-story':{
    opening:'5 minutes: Look at an ordinary workspace or imagine its contents after a sudden evacuation. List observations separately from interpretations. Recall how a route reveals clues at different distances. The aim is to build a story that players can infer from mutually consistent evidence and experience through a functioning space.',
    units:[
      {
        title:'Evidence, inference and the history of a place',minutes:8,
        body:`Begin with a particular event, a time and a group of people affected by it. “An abandoned station” describes an atmosphere, not a causal history. “The night crew abandoned the station after an upper reservoir leak, returned twice to salvage pumping equipment and moved operations uphill” supplies a sequence of events. It implies physical traces at different times and places: damage below the waterline, organized salvage marks, disconnected equipment, and new improvised infrastructure. Choose evidence that supports the sequence rather than merely adding grime everywhere.

Build an evidence table with columns for observation, intended inference, alternative interpretation and placement. A high water stain could indicate a flood, but alone it could also be paint or a decorative stripe. A clearly raised stack of tools and a corroded power outlet strengthen the flood inference. Avoid relying on a pile of similar clues; diversity of evidence is more persuasive than repetition. Distinguish the previous normal use of the place, the disruptive event, and the current adaptation. An intact repair ledger and a freshly organized temporary workstation can show that the site is not simply frozen in its moment of destruction.

Environmental storytelling can encourage ambiguity, but ambiguity should be intentional. A player who misses one optional artifact may still understand the broad event. If you want a specific deduction to be mandatory for progression, provide redundant evidence and explicit feedback. Use observations in the environment to support interpretation, not an inaccessible single piece of lore.`,
        checkpoint:'Why is a waterline plus elevated supplies stronger evidence of flooding than a waterline alone?',answer:'Different causal traces corroborate a common event and reduce plausible competing interpretations without requiring exposition.',
      },
      {
        title:'Staging narrative through movement',minutes:8,
        body:`Environmental narrative unfolds in the order the player sees and interprets things, which may differ from chronological event order. Design the reveal on the route graph. At the arrival point, establish the type of place and its broad condition. At a meaningful decision, show a focal clue that reframes the objective. At an optional side route, provide a detail or confirmation that rewards curiosity. Map the sightlines from the actual camera and consider how the scene reads when players walk quickly or approach in reverse.

Use composition to allocate attention. A room with ten equally bright objects has ten competing focal points. Make the strongest clue large or isolated; arrange secondary evidence in a coherent visual cluster. Negative space around the clue can increase legibility without requiring an exaggerated glow. Distinguish story objects from usable controls with consistent feedback. A damaged display might establish a past failure, but a currently functioning switch must look and act usable. When prompts communicate the physical action, do not hide important state behind tiny decorative text.

Suppose a tram platform has empty vending shelves, taped arrows toward a service ramp and a loaded handcart parked above a blocked escalator. Together they suggest workers relocated supplies. At the ramp, a usable winch allows the player to recover a stranded cart as part of the current objective. The scene’s story then unfolds through arrival, an inference, and an action. A short optional receipt can confirm the relocation date without becoming a compulsory reading assignment. Test whether the route and objective still work if that receipt is ignored.`,
        checkpoint:'Where should an obligatory repair control appear relative to optional historical notes?',answer:'On the readable required route with an explicit usable affordance; optional notes can deepen interpretation but must not be the only path to the required action.',
      },
      {
        title:'Continuity systems and material consequences',minutes:9,
        body:`A convincing world remembers why objects exist. Create a compact world bible with place function, available materials and technology, social groups, major events, current constraints and a consistent naming convention. Designers use it to judge whether a proposed prop, route or repair belongs. A makeshift workshop powered by salvaged batteries should not unexpectedly contain pristine infrastructure unless the story explains the exception. Distinct group identities can guide modular kit selection and repeated repair motifs without making every room identical.

Represent meaningful changes as explicit game state: a gate is closed, a pump is powered, a room has drained, or a team has relocated. Visual variants should reflect that state rather than relying on a one-time animation to be remembered. If players reload after repairing the pump, the changed environment and its traversal consequences should match the restored state. Avoid coupling collision to whether an optional decorative asset has loaded. A broken stair may have a different current access route, but its blocking rule and visual evidence must remain consistent.

Interpretation and usability require separate tests. Ask a fresh player what they believe happened, which details support their answer and what they think their immediate task is. Their story may differ from your intended exact chronology while still being coherent; distinguish acceptable interpretation from a contradiction that undermines the scene. Then test interaction, state changes and route completion independently. This approach lets a narrative designer improve authenticity and a systems designer protect the actual game contract. Neither a beautiful screenshot nor a correctly marked quest alone proves the environment communicates both.`,
        checkpoint:'A repaired gate is visibly open after reload but its blocking collider remains. Which responsibility failed?',answer:'The current world-state projection is inconsistent. Both visual state and collision should be reconstructed from the durable repair state, not from the previously played animation.',
      },
    ],
    caseStudy:{
      title:'Station C after the reservoir failure',
      scenario:'The station contains a waterline along the lower machinery, dusty empty metal shelving, crates on a mezzanine, and an improvised working pump. Players must restore a service stair. Testers understand that the station is abandoned but think it burned rather than flooded.',
      analysis:'The smoky texture pass competes with the water evidence. Replace generalized black soot with a consistent horizontal residue line and corroded lower fixtures. Show intact equipment above the line and scuffed tracks connecting empty lower shelves to a crate stack upstairs. Position the working pump on the critical route, with a clear repair affordance and visible result when the access stair is restored. An optional relocation checklist can explain return visits. Ask fresh testers to name at least two observations that support their inference before revealing the intended event. Independently test repair, passage and reload; environmental chronology does not excuse a broken collider.',
      takeaway:'Specific, corroborating physical traces and consistent state communicate a narrative more reliably than generic visual decay.',
    },
    lab:{
      title:'Three clues and a consequence',brief:'Construct or annotate a small scene with a prior event, a present objective and an optional confirmation.',
      steps:[
        {minutes:3,task:'Write one event sentence specifying who, what changed, and what changed afterward.'},
        {minutes:3,task:'Make an evidence table with three distinct observations, intended inferences and at least one plausible competing interpretation.'},
        {minutes:4,task:'Position the clues at arrival, required route and optional branch; include a functional current-world interaction or state prototype.'},
        {minutes:3,task:'Test from the player camera without optional lore and record a tester’s inference separately from their understanding of the goal.'},
        {minutes:2,task:'Correct one competing cue or state mismatch and note the change.'},
      ],
      deliverable:'An annotated scene, event/evidence table, one functional state change and interpretation/completion test notes.',
      rubric:[
        {criterion:'Causality',meets:'Three different clues support one specific event and a subsequent adaptation.'},
        {criterion:'Staging',meets:'A focal clue is visible from arrival and at least one confirmation is optional.'},
        {criterion:'Functional context',meets:'The current-world interaction produces an observable change and the required task is not gated by optional lore.'},
        {criterion:'Evidence',meets:'Interpretation and task-completion observations are recorded separately with one justified revision.'},
      ],
      extension:'Create a before-and-after variant of the same scene driven by a durable state ID, then test restored visuals and collision.',
    },
    assessment:[
      {question:'A scene should suggest workers evacuated a laboratory because power failed. Which evidence set best supports that specific interpretation?',options:['A damaged wall, scattered ceiling tiles and broken windows','An interrupted workbench, drained backup batteries and equipment routed to a temporary manual station','Empty storage racks, old footprints and a locked entrance','A detailed evacuation log beside visibly fully operational machinery'],answer:1,explanation:'The observations connect normal activity, disruption and adaptation through a plausible causal chain.'},
      {question:'A player skips an optional diary and consequently cannot identify the only control that advances the main objective. Which change preserves both narrative and usability?',options:['Shorten the diary while leaving it the sole source of instructions','Make a diary-reading requirement part of every quest','Make the usable control explicit on the main route and keep the diary as context','Repeat the diary hint in a different optional collectible'],answer:2,explanation:'Optional narrative interpretation should enrich the route without becoming the sole means of understanding a required interaction.'},
      {question:'The world bible says the district has no electricity, but a pristine automated door is proposed. What is the best design review response?',options:['Check whether a deliberate backup source or alternative mechanism explains the exception before approving','Replace it with a manual door immediately, without evaluating the intended system','Add an explanation only in an external design note, with no world evidence','Keep it functioning identically to powered doors elsewhere and rely on style differences'],answer:0,explanation:'A meaningful exception can strengthen the history if it follows an explicit cause; an unexplained contradiction weakens continuity.'},
    ],
    reflection:'What clue in your scene would remain convincing if every explanatory text line were removed, and why?',
  },

  'world-quest-state':{
    opening:'5 minutes: Recall a quest that acknowledged something you had already done. Identify what the game had to remember beyond the current dialogue line. Today you will design a branching quest as an observable state system, with clear consequences, durable evidence and safe recovery.',
    units:[
      {
        title:'NPC context and consequential choices',minutes:8,
        body:`Design an NPC as a role within the world, not as a prompt that dispenses tasks. Define what the character wants, what they know, what they can influence and what they cannot reasonably know. The station keeper may care about restoring communications, but an unrelated traveler should not magically know a private player inventory unless the world rules justify that knowledge. Conversation lines are views of a state, so the available greeting, options and information change according to validated progress. Provide a way to close dialogue and resume the world without forfeiting progress unless that consequence is explicitly designed.

For each meaningful option, create a consequence table. Include the choice label, prior information available, predicate, immediate effect, durable state change and later evidence. Suppose a repaired generator can power either a clinic or a relay. The player should understand that choosing one commits limited power and which immediate service starts. A choice is meaningful only when the resulting difference is observable; distinct wording that always produces the same state may be valid expression, but it should not be advertised as a strategic branch. Conversely, a choice can affect future access without exposing every later plot detail.

Keep option labels specific and confirm irreversible commitments. Use informed uncertainty when appropriate, but distinguish uncertain future narrative consequences from unclear interface behavior. A tester should be able to describe the decision and notice its actual result. The quest can reveal different motives or outcomes while maintaining a consistent rule about when and how the player commits the branch.`,
        checkpoint:'Two dialogue options sound morally different but produce exactly the same world and journal state. Can they be meaningful strategic choices?',answer:'They may be expressive flavor, but not distinct strategic branches unless some relevant consequence changes and is observable.',
      },
      {
        title:'Finite state transitions and authoritative evidence',minutes:8,
        body:`Represent quest progress with a finite set of named states and allowed transitions. Available, active, ready, resolved and failed or recoverable are possible labels, not mandatory boilerplate. For each transition specify the triggering action, precondition, evidence, resulting state, durable effects and rejected behavior. State names should be stable identifiers independent of display wording. A player pressing a “complete” button does not prove that a required item has been obtained. Completion predicates should examine the actual inventory, location, action result or other game-owned evidence.

Consider a clinic delivery quest. Acceptance changes available to active. Possessing the recovered package permits active to ready. Turning in at the correct recipient commits ready to resolved, consumes the package if required, grants the one-time reward and records the chosen branch. Reopening dialogue in resolved state displays acknowledgement but does not perform another reward transition. If the package can be picked up before acceptance, the acceptance transition should explicitly reconcile actual inventory instead of requiring a duplicate pickup. If the package is sold or lost before turn-in, choose a valid recovery state rather than assuming the old predicate remains true.

Shared multiplayer quests introduce an authority boundary. Decide whether progress belongs to a player or a room. A local UI selection is a request, not proof of a shared outcome. Validate against current state before applying an effect. Simultaneous requests must not both mutate a single one-time transition merely because both read the former state. The durable committed state and reward ledger should agree after success and after a rejected request.`,
        checkpoint:'Two clients submit a turn-in at the same time. Why is checking readiness separately before each asynchronous grant unsafe?',answer:'Both could observe ready before either commit. The authority must serialize or atomically validate and commit the transition and one-time reward.',
      },
      {
        title:'Interruption, persistence and branch recovery',minutes:9,
        body:`Save a small data contract rather than an active conversation or renderer object. It might contain a quest ID, schema version, state, selected branch, evidence identifiers and whether durable effects have committed. Keep identity separate from NPC display name or the instance’s current position in a scene array. Loading the record is a restoration operation; its purpose is to reconstruct the appropriate journal line, NPC response and world presentation, not to execute every transition that happened in the past. A missing or incompatible record should follow an explicit migration or safe recovery rule.

Build a transition matrix with normal and adversarial scenarios. Test accepting twice, performing the objective before acceptance, requesting turn-in before evidence, leaving dialogue mid-choice, repeated reward clicks, reload while ready, reload after completion and the alternate branch. Add environmental interruption: a required NPC moves, a bridge closes, or a region unloads. A required quest should have a planned way to resume or an understandable failure/reset outcome. Keep recovery logic distinct from a hidden developer teleport; players need a legitimate route to the correct state.

If content changes in a later release, retain stable IDs and migrate old state deliberately. Deleting a quest or renaming its state without a mapping can silently invalidate existing saves. Avoid rewriting a player's chosen branch because an updated text line is easier to render. Test a known old-save fixture and assert its chosen service, journal and reward remain consistent. A quest seems polished when the player can leave, return, change approach and recover from mistakes without needing to understand the machinery that preserves the experience.`,
        checkpoint:'Why should loading resolved quest state not call the original turn-in handler?',answer:'The handler may grant one-time effects. Restoration should reconstruct the already committed outcome and presentation without replaying side effects.',
      },
    ],
    caseStudy:{
      title:'One battery, two districts',
      scenario:'A player recovers a power module before meeting the engineer. It can be installed at the clinic or radio relay. The first implementation only watches pickup events after acceptance and grants a token every time conversation reaches the thank-you line.',
      analysis:'Specify available → active → ready → resolved. On acceptance, reconcile existing possession so early pickup correctly moves active to ready. At branch confirmation, validate the module and selected install site, then commit the selected branch with a one-time reward record. The clinic route activates a visible recovery station; the relay opens a shortcut through a signaled power door. Persist the resolved choice and restore that visual and collision state without re-running the reward. Reject dialogue turn-in without current evidence and reject duplicate branch attempts. Test early pickup, repeated acceptance, a disconnect after readiness and two concurrent turn-ins. Give a missing engineer an explicit alternate interaction at the chosen installation panel if the engineer is required.',
      takeaway:'A conversation is a view of a durable game state; it is never itself proof that an objective or reward has committed.',
    },
    lab:{
      title:'Branching power-module quest',brief:'Design a small repair quest as a transition table and implement or simulate its events in a project copy.',
      steps:[
        {minutes:3,task:'Write the NPC motive, two informed branch labels, and a visible consequence for each.'},
        {minutes:3,task:'Define the states and event table with evidence predicates, commit effects and rejected actions.'},
        {minutes:4,task:'Implement or simulate the quest interaction, journal state, selected outcome and one-time reward flag.'},
        {minutes:3,task:'Run early pickup, premature turn-in, repeat turn-in plus both branches or explicit restored-state test cases.'},
        {minutes:2,task:'Save while ready, reload the record, verify the pending action and document one NPC or item recovery path.'},
      ],
      deliverable:'A transition/evidence table, two visible branch results, a sample save record and test cases with expected versus observed outcomes.',
      rubric:[
        {criterion:'Branches',meets:'Two informed options result in distinct observable states with an explicit commitment.'},
        {criterion:'Validation',meets:'Impossible or out-of-order transitions are rejected and early evidence is reconciled.'},
        {criterion:'Durability',meets:'Repeated completion and resolved reload create no second reward; ready reload preserves the turn-in.'},
        {criterion:'Recovery',meets:'A named interruption has a legitimate resume or clear failure/retry transition.'},
      ],
      extension:'Simulate two simultaneous shared turn-in requests and prove the committed branch and grant count remain consistent.',
    },
    assessment:[
      {question:'A quest target was collected prior to acceptance and remains in the player’s inventory. What is the best transition policy?',options:['Discard the collected item when the quest begins','Check current inventory on acceptance and advance readiness once if the predicate holds','Resolve the entire quest immediately upon acceptance without turn-in','Wait for another pickup event rather than reconciling current inventory'],answer:1,explanation:'Reconciling valid earlier evidence prevents a soft lock while preserving the normal completion predicate.'},
      {question:'The player reloads after committing the clinic branch. The radio shortcut should remain locked. Which stored field most directly preserves this?',options:['The last visited installation location alone','The NPC model index and current dialogue line','Stable selected branch and resolved state','A single completed-quest flag shared by both branches'],answer:2,explanation:'The durable branch and state drive the reconstructed world consequences; visual and array properties are not durable identity.'},
      {question:'Two completion requests arrive simultaneously for a shared reward. Which implementation protects against duplicate granting?',options:['Validate and commit a single transition under the designated authority with a durable one-time grant record','Check readiness in both clients before sending their independent grants','Grant each request locally and reconcile the display afterward','Debounce clicks in the conversation UI without an authority-side guard'],answer:0,explanation:'Atomic or serialized validation and commit protects the state from duplicate effects regardless of request timing.'},
    ],
    reflection:'Which part of your quest currently depends on an event that can occur out of order? What durable fact would make it robust?',
  },
  'world-procedural-content':{
    opening:'5 minutes: Recall a repeatable game pattern and a memorable authored exception to it. Identify which features need to remain stable and which can vary. The goal is to understand generation as a bounded, reproducible design pipeline rather than a recipe for randomly placing scenery.',
    units:[
      {
        title:'Generative contracts and hybrid authorship',minutes:8,
        body:`Procedural content begins with a declared design space. Identify which variables may change, which constraints must always hold and what variation contributes to the player's experience. A generator that changes room decoration but never changes navigation has a different purpose from one that creates a new route topology. Treat an authored opening, boss arena or tutorial as a fixed module when exact teaching, composition or pacing matters. Generate the connecting structure when variation brings meaningful replay value. An unlimited number of layouts does not guarantee a diversity of decisions.

Choose a representation before choosing randomness. A room graph can describe dependency and circulation; a grid describes geometric occupancy; a modular socket system describes how manufactured pieces attach. These can be related but need independent checks. An algorithm that validates its graph may still put a door into a solid wall if its placement does not fit the geometry. Conversely, a graph can be connected yet impossible when a lock requires a key on the far side of the locked edge. Use named room archetypes with dimensions, connector directions, floor elevations, clear widths and allowed uses. Define required entrance and exit conditions separately from optional content.

A tiny viable generator can author the first and final rooms, select four connectors from a constrained library, and optionally insert one side cache. First prove this narrow generator produces interesting paths. Then expand variety with weighted room roles, route branches or different encounters. Compare generated outputs using meaningful metrics, such as decision count and expected traversal time, not merely the number of unique seeds. This keeps procedural breadth attached to an authored gameplay promise.`,
        checkpoint:'Why might every generated room graph be connected while many actual levels are impossible to finish?',answer:'Graph connectivity alone does not validate geometric alignment, clearance, or conditional state such as a key behind its own lock.',
      },
      {
        title:'Stable seeds and progression-aware search',minutes:8,
        body:`A saved seed is not by itself a complete reproduction contract. Record a generator version, stable IDs and independent streams for separate kinds of randomness. Derive a substream from a world seed, category and stable room ID so adding a decorative draw does not change what key opens an objective door. A single shared sequence of random numbers is fragile: one extra prop can shift every later allocation. Stable IDs also allow discovered locations and changed objects to survive a repeat visit without persisting every generated vertex.

Validate progression by searching a state space rather than only the connectivity graph. A state can include current room and a small set of acquired key IDs or relevant gate facts. An edge is traversable only if the current state satisfies its predicate. Entering a room may add a key. A breadth-first or depth-first search can start at the entrance and visit reachable states until an exit condition is satisfied or no new states remain. For simple reusable keys, a finite bit mask can make the visited-state key compact; define explicit limits on key categories to keep combinations manageable. Consumable keys, timed gates and one-way edges need richer state models because possession can change.

For example, a maze has entrance A, hall B, cache C and locked exit D. If the only key sits in C and C can be entered only through D, no state reaches the exit despite apparent connected geometry. Move the key to B or introduce a valid independent edge to C. Test the revised graph and remember the rejected seed. Then verify connector alignment and playable movement separately from the symbolic search.`,
        checkpoint:'What should a reachability state include when a door depends on a reusable key?',answer:'The current room plus which relevant key IDs are held, so the search can distinguish entering the same room before and after acquiring the key.',
      },
      {
        title:'Bounded generation, quality metrics and save compatibility',minutes:9,
        body:`A production generator must have a safe failure mode. Place small explicit limits on room count, candidate placements, attempts and total generation work. Each attempt should return a useful success value or a specific rejection reason. If all attempts fail, load an intentionally tested baseline layout or present a clear failure to the creator. An infinite retry loop is not a guarantee of quality or resilience. Generating a thousand seeds once on a development machine does not prove that any individual worst case will finish under a mobile frame budget.

Define invariants for every accepted layout: required route reachable, connector transforms aligned, spawn on clear floor, no overlaps in forbidden volumes, one-time rewards have unique IDs, and optional branches do not block completion. Define quality thresholds for meaningful metrics such as maximum mandatory traversal time, at least one return loop, or room-role diversity. A solvable layout can still be monotonous; separate validity from quality. Save rejected seed, version and failure reason so regressions can be reproduced rather than erased.

Keep changes backward compatible where feasible. Adding a module category changes future possible layouts; applying that change to a saved old seed without a version distinction can move a player into solid geometry or invalidate stable object progress. Decide whether an existing world remains on the old generator, migrates with an explicit mapping, or resets only with informed player consent. Test old and new fixtures in both symbolic and real traversal. This turns a generation algorithm into a content product that can improve over time without silently invalidating prior experiences.`,
        checkpoint:'What should occur after the fourth failed attempt when four is the configured generation limit?',answer:'Stop trying and load a known valid fallback or report a clear failure with the seed and reason. Do not exceed the work contract.',
      },
    ],
    caseStudy:{
      title:'The archive generator',
      scenario:'A six-room vault generator uses one random number stream to place room types, keys and clutter. A new decorative plant changes the layout for saved seed 72. Testing 32 seeds reveals two exits reachable only after traversing their own lock.',
      analysis:'Treat layout, progression and decoration as distinct substreams from seed, stable ID and generator version. Fix authored entrance and exit modules. Validate the graph using state (node, acquired keys), rejecting candidates whose exit cannot be reached. Then separately check connector position/orientation and unobstructed widths. Suggested acceptance gates are 32-seed symbolic reachability, no malformed transforms and a manually traversable sample from each room-family combination; expand the seed suite over time. Cap at four attempts and use the tested baseline upon exhaustion. Retain version 1 for existing saves or explicitly migrate them. A new decorative plant must not change seed 72’s structural signature under the same generator version.',
      takeaway:'Generation is controlled variation with reproducible constraints, not unlimited randomness. Measure whether generated layouts preserve the route and encounter invariants that define the intended experience.',
    },
    lab:{
      title:'A six-room deterministic vault',brief:'Create a modular graph or runnable fixture with fixed start/finish and one lock/key dependency.',
      steps:[
        {minutes:3,task:'Define three module contracts and the fixed entrance/exit. Specify a valid required route and optional branch.'},
        {minutes:3,task:'Create a seed/ID/substream rule and a small fixture that emits or simulates six room connections.'},
        {minutes:4,task:'Implement or manually execute a progression-aware reachability checker; include one deliberately impossible lock placement.'},
        {minutes:3,task:'Run 32 seeds automatically where possible; otherwise enumerate at least four explicit distinct graph fixtures and state the limitation. Record rejected reasons and retry cap.'},
        {minutes:2,task:'Add one decorative choice, compare structural IDs for the same saved seed, and identify the fallback behavior.'},
      ],
      deliverable:'Module contract, graph signatures, reachability evidence including a rejected fixture, and repeatability/fallback notes.',
      rubric:[
        {criterion:'Structure',meets:'Six nodes include fixed start/exit, aligned modules and at least one conditional traversal edge.'},
        {criterion:'State search',meets:'A key-behind-own-lock fixture is explicitly rejected; one valid route is proved with acquiring order.'},
        {criterion:'Reproducibility',meets:'A same-version seed retains structural signature and IDs after a decoration-only change.'},
        {criterion:'Bounded failure',meets:'A stated attempt cap is respected and a known fallback or explicit error is demonstrated.'},
      ],
      extension:'Add consumable keys or one-way gates, extend the search state and compare which previously valid assumptions no longer hold.',
    },
    assessment:[
      {question:'A level has entrance A, room B and locked exit C. The only key is placed inside C. Ordinary graph search says all rooms connect. What should the validator report?',options:['Valid under ordinary directed graph connectivity','Valid if the key has a unique stable ID','Invalid under lock/key state-aware reachability','Valid if the exit is also equipped with a proximity trigger'],answer:2,explanation:'No reachable state acquires the key before traversing the locked edge.'},
      {question:'A decorative plant added to room three changes the placement of keys in all later rooms for the same version/seed. What is the correct architectural fix?',options:['Derive independent deterministic substreams for structure, progression and decoration','Restart the single shared stream at the same global seed before every room','Move the decorative call earlier in the same sequence','Cache only room meshes without storing generation identity'],answer:0,explanation:'Independent random streams and stable IDs prevent unrelated decoration draws from shifting progression.'},
      {question:'A generator spends four allowed attempts on invalid layouts. What is the correct next step?',options:['Retry until a layout passes, regardless of elapsed time','Accept the least invalid candidate without testing mandatory progression','Double the budget for every rejected attempt automatically','Use the tested fallback or report a bounded error with rejected seed'],answer:3,explanation:'The generation budget must remain finite and failures must stay reproducible and recoverable.'},
    ],
    reflection:'Which part of your generated design is most worth hand-authoring, and which variability actually changes a player decision?',
  },

  'world-large-worlds':{
    opening:'5 minutes: Estimate how long a player walking at 5 m/s takes to cross one kilometer, then explain why a visually distant point can still be a poor destination. Recall local landmarks and stable world IDs. This seminar distinguishes usable geographic size, travel design, render residency, and simulation scale.',
    units:[
      {
        title:'The geography of time and worthwhile destinations',minutes:8,
        body:`A map is an arrangement of travel costs and opportunities. Square area tells you potential geographic extent, but players experience routes, slopes, obstacles, services and decisions along a journey. Start with a target experience: local discovery every 45–90 seconds of wandering, a nearby hub within a few minutes, a longer expedition across varied terrain, or a deliberately isolated destination. These intervals are design hypotheses and vary by genre, movement mode and player motivation. An exploration game can make solitude valuable, but the designer should know when a long walk communicates atmosphere and when it is merely empty.

Compute lower-bound travel from path distance divided by measured speed. At 5 m/s, a 300 m path takes 60 seconds, a 1.5 km path takes five minutes, and a 10 km path takes 33 minutes 20 seconds. A route with obstacles and orientation pauses takes longer. In a map approximately 50 km wide, long cross-map walks take hours rather than minutes. Place distinct local loops around hubs, then design explicit travel connections for long distances when that fits the game. A travel service should not skip required interactions or undermine a journey whose risk is the intended content.

Draw a hub graph, not just points spaced in a grid. Each destination needs an identifiable appearance, a reason to visit, a local activity or reward and a clear next possibility. The same spacing pattern everywhere can make different regions feel interchangeable. Use terrain and landmark sightlines to create anticipation. Test a real route segment, then revise your distance assumptions from observed travel rather than committing to huge geography first.`,
        checkpoint:'At a measured 5 m/s, what is the uninterrupted lower-bound time to travel a 1.5 km path?',answer:'1500 ÷ 5 = 300 seconds, or five minutes. Slopes, turns and exploration may increase observed time.',
      },
      {
        title:'Global state, deterministic terrain and local budgets',minutes:8,
        body:`Distinguish a global coordinate space from what is resident on a device. A finite seeded terrain may expose deterministic height queries across its whole domain while allocating only a nearby window of rendered chunks. In Pump Engine’s opt-in terrain, logical chunk coordinates are derived from the world bounds; meshes are generated according to proximity to the local player and old ones are evicted. Different visual detail levels can approximate distant surfaces, but the canonical height query remains the gameplay reference. A height query should not change because the player’s graphics tier changed or a visual asset is still loading.

At a view radius of four chunks, an interior window can contain at most (2 × 4 + 1) squared = 81 terrain meshes. The typical nine fine, sixteen medium and fifty-six coarse arrangement establishes a terrain residency limit, not total visible objects. Region props, water, shadows, avatars, collision proxies, textures and post-processing consume separate budgets. A graphics configuration must measure local resources and actual frame time. Do not promise a frame rate solely because memory residency is finite. A far teleport may remove old meshes before surrounding new visual chunks are fully drawn, so use a readable transition and safe preflight.

Persist meaningful dynamic changes by stable region or object ID, not enormous arrays of every possible tree. Regenerate unchanged scenery from seed and generator version, then apply a validated sparse patch. A completed survey station remains complete after unloading and revisiting. Record absolute coordinates and identity rather than a renderer object's local transform or array index. The map stays logically coherent even though no device renders all of it at once.`,
        checkpoint:'For a view radius of three chunks in an interior location, what is the theoretical maximum terrain window, and what does it exclude?',answer:'(2 × 3 + 1) squared = 49 terrain meshes. It excludes scenery, avatars, effects, other draws, collision and networking costs.',
      },
      {
        title:'Safe travel, simulation boundaries and large-world validation',minutes:9,
        body:`A large-world movement operation must be a validated state transition, not simply a visual camera jump. Check whether the proposed destination is finite and inside the allowed bounds. Obtain its canonical terrain height and verify a clear arrival area. Reset previous velocity or other incompatible movement state, prepare the destination’s necessary local collision proxies and begin its visual streaming before accepting ordinary movement. The camera and player must agree on the same position; an elevated screenshot from a different camera cannot prove valid arrival. Prevent a travel button from claiming an objective without the required actual arrival evidence.

Understand the difference between local presentation and simulation authority. The current opt-in Pump terrain supports analytic character movement over the finite seeded map; legacy full-map rigid-body ground is not automatically supported. Local visual filtering reduces the objects a device presents; it does not create server-authoritative spatial interest partitions, unlimited co-op seats, or full simulation of every far-away region. Decide which far events need simulation, which can be summarized, and which only regenerate when approached. Any gameplay-affecting shared state must still follow existing authority and save rules.

Create a route validation matrix including ordinary walking over a chunk boundary, far teleport, rejected out-of-bounds target, revisit, reload and interruption during arrival. Record global coordinates, canonical height, objective evidence and local residency before and after. Repeated remote travel must not accumulate old chunk buffers or duplicate persistent rewards. Compare low and high presentation tiers against the same gameplay assertions. Only after a representative route and its edge cases pass should you increase the travel network. Geographic extent, authored content density, performance and multiplayer capacity are independent dimensions of a successful release.`,
        checkpoint:'Why is a far-away station not completed merely because its travel destination was selected?',answer:'The objective must validate actual accepted arrival at the correct global location and relevant state, rather than trusting an intent or camera transition.',
      },
    ],
    caseStudy:{
      title:'Three stations across the Kestrel range',
      scenario:'A 1,000-square-mile target map has three survey stations at route distances 0.4 km, 1.8 km and 8 km from the first hub. Measured walking speed is 5 m/s. The first draft loads all region scenery and awards a station stamp when a transport button is pressed.',
      analysis:'The uninterrupted walks take 80 seconds, six minutes and 26 minutes 40 seconds. A survey objective every minute suggests designing short activities around the first station, a local path with intermediate discoveries to the second, and an explicitly gated transport service to the third rather than empty walking. Keep distant terrain logically accessible through the canonical sampler; bound render chunks and local prop residency. Store stamps under stable station IDs only after valid arrival and local scan completion. Validate transport coordinates, canonical height, safe arrival and zero old velocity. Run ordinary chunk crossing, a far trip, a revisit to a previous station and reload. Compare terrain resident count with the configured window; measure props and frame time separately. Refuse the claim that this establishes global physics or expanded multiplayer capacity.',
      takeaway:'A big-world release is a tested network of destinations and local budgets, not a giant numerical map size.',
    },
    lab:{
      title:'A three-station journey contract',brief:'Plan an expedition and use the existing large-world API in a safe project copy or test fixture. Choose travel modes from measured time, not area alone.',
      steps:[
        {minutes:3,task:'Draw three station IDs, their route distances, a local optional discovery and the expected activity at each destination.'},
        {minutes:3,task:'Measure or state walking speed as a labeled assumption, calculate route lower bounds, and choose explicit transport where justified.'},
        {minutes:4,task:'Prototype valid travel with global coordinates, height query, destination bounds, and actual arrival evidence.'},
        {minutes:3,task:'Traverse one chunk edge or recorded fixture equivalent, make a distant trip and reject an out-of-bounds target; log local residency and coordinates.'},
        {minutes:2,task:'Revisit or restore one saved station and verify its stable identity/reward state; record any unresolved limitations.'},
      ],
      deliverable:'A route-time table, station manifest, safe-travel checklist and before/after travel/revisit observations.',
      rubric:[
        {criterion:'Travel rationale',meets:'Three locations have calculated time bounds, distinct local purpose and an explained transport choice.'},
        {criterion:'Spatial validity',meets:'Arrival uses in-bounds global coordinates, canonical height and clear evidence; an invalid target is rejected.'},
        {criterion:'Residency',meets:'Before-and-after observations report configured terrain capacity and active counts or explicitly label a fixture limitation.'},
        {criterion:'Persistence',meets:'A visited station retains stable identity and committed state on revisit/restore, without falsely granting progress at selection.'},
      ],
      extension:'Compare the same journey between two visual quality tiers, confirming objective and canonical height remain unchanged while presentation budgets differ.',
    },
    assessment:[
      {question:'A path is 2.4 km and a controller reliably averages 6 m/s on flat uninterrupted ground. What is its theoretical minimum under that assumption?',options:['4 minutes','6 minutes 40 seconds','12 minutes','40 minutes'],answer:1,explanation:'2400 ÷ 6 = 400 seconds = 6 minutes 40 seconds; actual terrain and pauses can increase the duration.'},
      {question:'An interior terrain view radius is two chunks. What is its maximum active terrain mesh window?',options:['9','16','81','25'],answer:3,explanation:'(2×2+1)² = 25. This does not establish total draw count or frame performance.'},
      {question:'The player travels to a new region, completes a station, unloads it and returns later. What should preserve completion?',options:['A stable station ID and its durable completion record, applied to regenerated scenery','Keep the station’s render root permanently resident','Record only the current chunk window, without completed objective IDs','Recalculate completion from a new random region ID each visit'],answer:0,explanation:'Identity and durable state are separated from local render residency, so revisiting does not erase or duplicate progress.'},
    ],
    reflection:'Which proposed long journey offers worthwhile decisions or atmosphere, and which should be shortened or replaced by a deliberate travel connection?',
  },

  'world-content-pipeline':{
    opening:'5 minutes: Think of two visually different rooms built from similar structural parts. Recall the distinction between content definitions, runtime objects and saved state. Today, the objective is to turn proven level craft into reusable, versioned modules with concrete behavioral regression evidence.',
    units:[
      {
        title:'Spatial module contracts and variation',minutes:8,
        body:`A modular content kit is a set of interoperable production contracts rather than a folder containing visually similar objects. For each structural module define physical dimensions, pivot, local axes, floor elevation, compatible socket types, socket transforms, allowed rotations, clearance envelope, collision policy and visual material family. A doorway may be centered on its edge at local y equal to floor height; a connector type can assert a clear width and headroom. Record whether designers may scale a module, because unconstrained nonuniform scaling can change door alignment or controller clearance.

Build one reference assembly that joins each intended socket pair and rotation. A straight corridor can be four meters long, with identical connection transforms at both ends; a corner rotates traversal ninety degrees without moving the floor interface. A three-way junction exposes a third socket, and an end cap explicitly closes an unused one. Check transformed socket positions and orientations, not just whether silhouettes overlap in the editor. Use separately replaceable decorative layers when stylistic variation should not alter collision or topology. Reusing a master material or mesh can reduce art maintenance without forcing all areas to look identical.

Choose variation that preserves the contract intentionally. A weathered corridor variant can share sockets and clearance with the clean one, while a collapsed variant changes traversal and must be represented as a different module role with its own tested route. Test both graphics and movement after swapping a superficially equivalent variant. Modularity earns its value through predictable composition, ease of revision, and the ability to confirm that changes remain inside defined bounds.`,
        checkpoint:'A corner module fits visually but its socket is 0.3 m higher than adjoining corridor floor. Is it contract-compatible?',answer:'Not automatically. The socket elevation and gameplay clearance must match, or an explicitly tested transition module must resolve the elevation difference.',
      },
      {
        title:'Versioned content, stable instances and lifecycle',minutes:8,
        body:`A maintainable level separates module definitions, placement data, runtime objects and persisted changes. A definition such as hallway-v1 describes the builder contract. A placement manifest identifies a stable instance, its definition, transform and configuration. The builder turns that description into visual objects, collision proxies, interaction registration or other necessary runtime representations. Saved progress refers to the stable placement or objective ID rather than the scene graph object, asset delivery order, or the index in the manifest. Identical module definitions can appear many times without accidentally sharing a player's unlocked door.

When altering content, determine whether a change is compatible with the existing contract. Replacing a wall’s material while preserving geometry and collision should leave its module version and required route stable; moving a doorway or changing the socket type may require a new definition version and explicit migration. Renaming a durable instance ID without a mapping can orphan saved progress. Do not reuse a retired ID for a different objective, because old saves may then unlock the wrong object. Keep a known good manifest and test migration on a copy before replacing prior content.

Runtime teardown is part of reusable assembly. When an instance is removed, unregister its collision, prompts, event handlers and local timers as well as its visible mesh. The removal should tolerate being called twice, and an asynchronous asset callback must not resurrect a removed instance. Dispose owned resources, but do not destroy shared library resources that another live instance uses. Test repeated instantiate/remove cycles and compare object, collider and interaction counts. Good content tooling makes rebuilding predictable, not an accidental accumulation of old game state.`,
        checkpoint:'Two doors use the same door-v1 module. One opens and its state is saved. Which ID should the save reference?',answer:'The unique stable placement instance ID for that door, not the shared door-v1 definition or its array index.',
      },
      {
        title:'Verification matrix and release evidence',minutes:9,
        body:`A content regression suite must prove the behavior promised by its modules. Begin with inexpensive static checks: unique stable IDs, valid dimensions, known definitions, bounded transforms, connector alignment, supported version and valid references. Next run graph or state validation to detect an exit unreachable under required locks, quest transitions or one-way links. Static checks are valuable because they catch many failures without launching a browser, but they cannot tell whether a real controller can traverse a narrow corner or whether a player recognizes the objective.

Define a compact coverage matrix. For each layout, include a fresh save, an interrupted state and a completed state as appropriate. Include required route and optional return, then representative movement and screen conditions. A matrix of three layouts, two saved states and two input types contains twelve cases before adding other variables. Prioritize by risk: test every contract deterministically, then choose one representative visual and interaction run for each high-risk combination. Record intentionally not covered combinations rather than labeling them implicitly passed. Include a known rejected data fixture to prove the validator can actually detect failure.

After a change, compare the manifest version, tested build, route evidence, logs and visual capture. A screenshot can reveal misaligned doors and style breakage, but only traversal evidence proves that a route is playable. Quantify resource behavior after repeated unload/rebuild cycles to detect recurring leaks. Review the new content in the actual game rather than only in an editor. Release when the intended contract is supported by evidence, and preserve a tested version or rollback path if subsequent reuse exposes untested combinations.`,
        checkpoint:'A screenshot after replacing a corridor shows its doorway aligned. Which regression evidence is still missing?',answer:'Actual controller traversal and collision clearance, objective transition, durable save behavior where relevant, and removal/rebuild cleanup are not proved by appearance alone.',
      },
    ],
    caseStudy:{
      title:'The expandable transit kit',
      scenario:'A transit station kit contains a four-meter corridor, a ninety-degree corner, a junction and a keyed door. An artist proposes a renovated doorway with a shifted pivot. A saved user has opened stationB-door while stationA-door remains locked. Rebuilding a room twice leaves an invisible collider.',
      analysis:'Freeze the existing socket contract and compare the renovated doorway transform against it. If the pivot changes, normalize the replacement or issue a compatible new module with explicit placement migration. Keep stationA-door and stationB-door as distinct stable instance IDs. After restoring progress, assert only stationB-door is open, regardless of placement order. Fix teardown so the original collider and any action registration are removed alongside its mesh. Test each rotated socket assembly, three representative station route manifests, fresh and completed saves, and an instantiate/remove/rebuild cycle that returns counts to baseline. Then make a real keyboard/touch traversal to verify the final route. Compare the renovated art with the same acceptance evidence instead of treating a visible improvement as proof of functionality.',
      takeaway:'Reusable content requires a stable spatial and lifecycle contract, not merely repeated meshes.',
    },
    lab:{
      title:'Release a miniature transit kit',brief:'Extract or sketch a straight, corner, junction and objective-door module. Build a repeatable contract and verify one reuse change.',
      steps:[
        {minutes:3,task:'Define dimensions, socket transforms, allowed rotations, minimum clearance and collision responsibility for four modules.'},
        {minutes:3,task:'Create three small placement manifests using stable unique IDs and a definition version; include one reopened door fixture.'},
        {minutes:4,task:'Assemble or validate connector pairings, rotate a corner, and run required-route/reward validation.'},
        {minutes:3,task:'Test fresh versus restored state plus remove/rebuild cleanup; document observed or fixture counts.'},
        {minutes:2,task:'Replace one visual module or art stand-in without changing its contract, record the same checks, and retain the earlier manifest.'},
      ],
      deliverable:'A module specification, three placement manifests, a 2-state test matrix, cleanup evidence and before/after version notes.',
      rubric:[
        {criterion:'Spatial contracts',meets:'Four definitions specify local pivot, connectors, dimensions, clearance and allowed rotation; at least one rotated pairing is tested.'},
        {criterion:'Identity',meets:'Repeated definitions have distinct stable placement IDs and restored opened state belongs only to the intended door.'},
        {criterion:'Behavioral verification',meets:'Three layout checks plus at least one real or explicitly labeled fixture traversal demonstrate required progression.'},
        {criterion:'Lifecycle and change control',meets:'A removal/rebuild returns counters to baseline, and a visual replacement preserves the route and old manifest.'},
      ],
      extension:'Introduce a new module version with a wider aperture and migrate a saved placement while preserving its stable objective identity.',
    },
    assessment:[
      {question:'A corridor is replaced with a visually upgraded version. Its physical socket shifts 0.5 m. What must you do before swapping every placement?',options:['Approve after comparing the silhouette from one camera','Retain all stable IDs and automatically apply the shifted geometry without checking adjoining modules','Restore the original compatible socket contract or explicitly version and migrate/test placements','Resize all adjoining rooms by the same amount without testing connector transforms'],answer:2,explanation:'A socket shift changes the structural interface; validate or explicitly migrate it to preserve route continuity.'},
      {question:'After repeated room rebuilding, an old door collider still blocks an open passage. Which defect is most likely?',options:['The runtime module teardown failed to unregister its collision object','The replacement’s visual material is hiding a new solid mesh','The navigation graph still references the room’s original branch','The restored quest state has not refreshed the door animation'],answer:0,explanation:'Removing only the visual object can leave gameplay blockers; cleanup must cover every owned registration.'},
      {question:'A manifest passes schema and graph validation, but no browser traversal has occurred. What can you safely report?',options:['The content is ready to release because schema and graph prove every controller movement','The schema and symbolic route checks passed, but actual controller and presentation checks remain pending','The physical clearance is proved but player orientation remains untested','The lifecycle and resource usage are proved because validation passed'],answer:1,explanation:'Automated static checks are valuable but do not substitute for the specific runtime and usability tests they do not exercise.'},
    ],
    reflection:'Which reusable module would cause the most expensive regressions if its contract changed tomorrow? Write the acceptance tests that would protect it.',
  },
};
