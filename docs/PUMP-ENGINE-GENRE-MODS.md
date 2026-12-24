# Genre mod library

240 executable, local game-rule foundations: 20 per genre across platformer, shooter, fighting, racing, RPG, survival, strategy, tycoon, cards, puzzle, sports and roguelike. The original source lives in engine/genre-mods, one file per genre. Each module exposes a manifest with concrete command payload descriptions and config defaults.

## Use in Genie
1. Open Packs (/packs) from the main navigation. Browse the 12 official genre packs, filter by genre, search, select a recommended starter, or choose up to eight modules. Community packs remain separate below the built-in catalog. The old /mods link still works.
2. Choose Use in new game, then explicitly add the selected modules to your existing or new idea; no game or model request is created automatically. Or copy the starter wish into an existing game or composer. Genie receives a bounded exact-ID shortlist and relevant command contracts automatically. The shortlist incurs no model call of its own.
3. Build an actual small gameplay loop: input, collision/position queries, a coherent scene, UI, objective, feedback, finish and retry. The game author adapts the reusable rules to the specific controls, art and gameplay.
4. Test via the existing gameplay playtest contract. Preserve previous working mechanics when adding individual mods.

## Developer API
See [engine API](../engine/API.md) for install, command, state, reset, plan, local snapshot and scoped shared state. The catalog is exposed read-only at /api/genre-mods; it contains only trusted built-in manifests, not saved private games. It includes 12 curated starting combinations.

## Limits
These are functional **foundational rule primitives**. A pathfinding rule operates on game-supplied geometry/tiles; a hit rule operates on game-supplied fictional contacts, not on real weapons. A matchmaking/rank rule is local data logic, not an account service. The card renderer module emits layout data, not final artwork. The author must supply all rendering, trusted inputs, permission checks, persistent records and production services. Shared state is public; card mods are local-only. No paid API, new package, commercial assets, or real money is required.

Try Crystal Relay from Playable starters: collect three crystals with E or the interaction button, reach a real completion grade and press Retry. It demonstrates three independently composed shared rule mods. It is a demonstration of composition, not a complete professional platformer or certification of all 240 modules in rendered games.
