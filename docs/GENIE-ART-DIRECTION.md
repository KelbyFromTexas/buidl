# Genie art direction

The game creation and revision prompts now use a project-local art direction reference rather than applying a universal cartoon look to every world. This is a lightweight creative-production aid, not a new asset generator, renderer, or style-scoring model.

## How it works

1. The current game's source is the reference. `genie/art-direction.ts` reads at most 200,000 source characters and reports a bounded set of approximate color, material, lighting, kit and owner-library clues. These are source literals, not proof of a rendered appearance.
2. The optional versioned `// @buidl-art {...}` comment stores a short, descriptive art bible in the same revision as the game code. It has five named color roles (base, secondary, accent, goal, danger) plus style, forms, lighting, motion, effects, audio and HUD descriptions. The three starters have distinct, implementation-grounded notes. Older games work without the comment.
3. The regular API and CLI wish calls receive the reference as user data, never as new system instructions. The fixed guidance asks for matching the existing silhouettes, physical scale, material family, lighting, motion, effect/audio timing and HUD hierarchy. Gameplay or bug-fix changes should preserve prior style; substantial creation and explicit art overhauls may record/update the note. Existing revision restore also restores the corresponding note, since it is part of game.js. No extra model call, new runtime API, service, or dependency is required.
4. The goal planner sequences an initial playable slice with consistent art followed by related features. It does not promise unsupported external assets. Real browser screenshot review helps check visual readability and continuity.

## Boundaries

- Notes are data, not executable exports; malformed, oversized, duplicate and unknown-version notes are ignored by the reader.
- Palette hints are approximate lexical clues; numeric constants can be mistaken for colors. They do not override existing game code, the owner's listed assets, or the current wish.
- The model still chooses and produces the art. There is no claim that every output is beautiful, visually identical, or automatically validated for animation and audio quality. The style note is advisory, so a model may omit it; source-derived context still applies.
- The built-in procedural kit is preferred when appropriate, but custom authored geometry/materials and owner-provided library assets should remain consistent with the actual game. No invented asset IDs or external downloads.
- There is no new persistence schema: comments travel with the source, including normal rollbacks. Only source revisions created after the change can contain the notes.

## Verification

`node --test test/art-direction.test.ts` checks all three templates, note schema and revision behavior, legacy source clues and size bounds, both provider prompt paths (fixed vs project data), and the planner contract. The model is not called during these tests.
