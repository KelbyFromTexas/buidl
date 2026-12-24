# Streaming large-world scenery and sparse region state

A world spanning roughly 1,000 square miles contains tens of thousands of terrain chunks, but it does **not** need tens of thousands of live scene graphs. The region library streams a small deterministic window of authored landmarks and generated decorative props around the local player.

## Authoring region content

The region controller accepts a finite large-world terrain handle. Build your world first, then register landmarks and rules on that build's region controller (or use the standalone `createLargeWorldRegions(world, terrain, options)` engine module in a test). Register all persistent authored props and scatter rules before restoring a saved state.

```js
regions.register({
  id: "outpost-cache",
  kind: "curated",
  asset: "utility-box-02",
  at: [-8400, -6200],
  size: [0.92, 1.12, 0.432], // fallback and opt-in collider dimensions
  solid: true,
  persistent: true,
});
regions.register({
  id: "ridge-beacon",
  kind: "marker",
  at: [1000, -700],
  size: [2, 12, 2],
  color: 0xffb85c,
});
regions.scatter({
  id: "fir-silhouettes",
  kind: "tree",
  count: 12,
  size: [3, 7, 3],
  scale: [0.65, 1.4],
  biomes: ["woodland"],
});
regions.scatter({ id: "weathered-rocks", kind: "rock", count: 10 });
```

- `register`: one stable authored ID, finite world coordinates, kind (`tree`, `rock`, `box`, `marker`, `curated`), optional RGB color, size (width/height/depth, 0.05–40 m), yaw in radians, and `yOffset` (meters above/below analytic ground; clamped −20…80). IDs use letters, digits, hyphen, underscore and at most 40 characters.
- `scatter`: stable rule ID, kind, count per chunk, optional size/color, scale range (0.2–4, with final size ≤40 m), and terrain biome names. The rule uses a seeded, stratified sample of the chunk rather than gameplay RNG. Its generated IDs are `g:<rule>@<column>:<row>:<index>`. If a biome filter doesn't match, the chunk has no props from that rule. Geometry and positions do not depend on visit order, rendering tier, or client.
- `describe(cx,cz)`: pure descriptions of the authored and generated objects in a given zero-based terrain chunk, including persistent IDs and removal state, without loading meshes. Negative and world-edge coordinates use the same terrain chunk resolver.
- `update(center)`: accepts `{x,z}` or `[x,z]`, streams nearby props, and reconciles nearby colliders and curated assets. Use it before simulating physics after an explicit teleport. Normal integrated game movement updates the region controller as part of the world step. `stats()` reports counts, cache eviction/build totals, sparse save bytes, and asset instances (requested, ready, failed counts).

Only explicitly `solid:true` objects request an approximate box collider, and only when near the local player. Generated decorations are non-solid by default. A curated model is streamed lazily from the engine's pinned CC0 library when near; its simple shape fallback remains visible during loading and at long range. The real model's height is normalized to the authored height. For precise collisions of complex architecture, use separately authored authoritative collision and game-specific gameplay rules; do not infer collision from an asynchronously decoded visual mesh.

## Bounded stream and lifecycle

| Budget | Maximum |
|---|---:|
| Live region chunks | 25 (5×5) |
| Authored props | 512 total, 24 per chunk |
| Scatter registrations | 8 total, 24 generated props combined per chunk |
| Active prop descriptions | 1,200 maximum with all chunks filled |
| Near opt-in collider proxies | 64 |
| Near requested curated model instances | 8 |
| Non-urgent chunk construction | 2 per update by default; max 4 |

Nearby collision-critical chunks are populated promptly before movement; distant visuals are budgeted incrementally. Near and far silhouette batches use separate geometric LODs but matching material and dimensions; graphics are not used as the source of gameplay state. Instanced batches use chunk-local coordinates, shared bounded geometry/material templates, and actual instance-buffer disposal on eviction. Permanently disposing the region controller releases all templates, active curated instances, collider meshes, and its root group. Repeated long-distance movement does not accumulate rendered chunks or decoded model instances.

`createLargeWorldRegions(world,terrain,{rings:1|2,chunksPerUpdate:1…4,physicsRadius,curatedRadius,maxCurated})` optionally controls this budget. Near collider activation uses object size as a conservative margin. Higher density, complex combat navigation and fully authoritative large-world physics need a separate measured workload.

## Sparse changed-object state

Only props explicitly marked `persistent:true` can have state deltas:

```js
regions.patch("outpost-cache", { activated: true, removed: true, value: "opened" });
const state = regions.state("outpost-cache");
const snapshot = regions.snapshot(); // plain bounded JSON; no scene data or mesh bytes

// On a new world build, register the same authored IDs + scatter rules first.
regions.restore(snapshot);

// Clear a delta back to its default state:
regions.patch("outpost-cache", { activated: false, removed: false, value: null });
```

`removed:true` hides a registered prop and removes its collision proxy. `activated` and `value` are small game-owned data flags; no implicit inventory reward, mission completion, network message or irreversible simulation event is generated. Values may be booleans, finite bounded numbers, or strings up to 48 characters; null resets the value. Snapshots contain seed, world-bound/chunk identity, and **only changed objects**, capped at 24 changed regions, 64 entries, and 4,096 UTF-8 bytes. Bad IDs, foreign world identities, and exceeding any cap reject the operation without replacing existing state.

This is a **local sparse state mechanism**, not a new persistent multiplayer database. To persist per-player progress, explicitly incorporate the snapshot into the game's existing save API; the existing size cap applies to the entire save, not just the region snapshot. For shared collectible or mission progress, let the authoritative host validate state changes, keep the authoritative snapshot within the existing shared/keeper budget, and send only gameplay-relevant changes through the existing room mechanisms. Every client may independently stream the same static world scenery, but merely calling `patch` is not proof of authority and does not synchronize automatically. A shared world with millions of mutable objects would need a server-owned chunk database and conflict/authorization policy beyond this bounded in-engine implementation.
