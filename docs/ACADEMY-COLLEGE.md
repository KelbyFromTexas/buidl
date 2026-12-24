# Pump Engine Academy: 48-hour learning curriculum

## Learning design
The Academy is a free, self-paced resource, not an accredited college or a guarantee of professional competence. It preserves all 48 lesson IDs, prerequisites, prior concepts, optional Genie exercises and reading links. Study time is a planning estimate, not enforced seat time.

| Segment | Suggested minutes | Activity |
| --- | ---: | --- |
| Opening | 5 | Recall prior knowledge and establish practical outcomes |
| Lecture | 25 | Three substantive units and embedded retrieval prompts/model answers |
| Worked case | 10 | Analyze a realistic game-development decision and transfer its principle |
| Applied lab | 15 | Complete a five-step exercise, prepare a concrete artifact, use a four-criterion self-assessment rubric |
| Assessment | 5 | Three scenario questions with explanations and a private reflection |
| Total | 60 | All 48 sessions total 2,880 suggested minutes |

Each of the six disciplines offers eight lessons; the full study sequence covers experience design, game engineering, production art/audio, world content, player experience and production/QA. Students can study the discipline in order or follow the existing first-game path. Optional extensions and original recap exercises are not included in the hour. Lab activities support paper, free tools, and a student's existing projects; no purchase or paid Genie request is needed.

## Learning interface
A clickable agenda moves through sections. Learners reveal model answers after attempting retrieval practice. The lab checklist and scenario assessment control completion; scores are self-check feedback, not external grading. Download local Markdown worksheets for a portfolio artifact. Private reflections, checked tasks and assessment selections persist in browser storage and can be individually reset. Earlier completed foundations are retained and identified separately; the new college modules require their own lab and assessment completion. Continue learning resumes the last unfinished lesson. Resetting Academy progress explicitly clears both completion records and study drafts. No learning content or notes are sent as API writes.

## Source and release contract
Original module data lives in `web/src/learn/*-college.ts`; `CollegeModule` in `types.ts` defines the shape. `catalog.ts` joins exact lesson IDs and indexes the expanded text for search. Keep original authoritative resources and practitioner links as associated reading. Do not reproduce protected materials or make unverified tool/performance claims. Cases use hypothetical numbers unless a source is identified.

Tests enforce 48 exact matching modules, 25-minute lecture allocations, five-step 15-minute labs, appropriate question choices, minimum substantive original lecture depth, 48 unique case/lab paths, and 2,880 minutes. Browser regression tests exercise retrieval, wrong/correct assessment attempts, persisted lab/reflection state, completion, mobile widths, and engine-reference routes. No paid-model or network writes should occur during study.
