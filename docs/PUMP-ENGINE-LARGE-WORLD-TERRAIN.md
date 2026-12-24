# Bounded large-world terrain

Pump Engine's original small-world kit remains unchanged. Its opt-in large-world terrain supports a **finite** centered map of up to 1000 square miles using deterministic terrain queries and distance-based render streaming. This is not a request to preload every mountain or prop at once.

```js
const land = world.largeWorld.build({
  areaSquareMiles: 1000,
  seed: 74,
  chunkMeters: 256,
  detailStep: 4,
  viewRings: 4,
  chunksPerUpdate: 2,
  relief: 1,
});
world.me.pos.set(0, land.heightAt(0, 0), 0);
// Gameplay state and global metre coordinates do not depend on rendering.
const site = { x: 12000, z: -18000 };
const altitude = land.heightAt(site.x, site.z);
const chunk = land.chunkAt(site.x, site.z);
const description = land.describeChunk(chunk.x, chunk.z);
// Use the terrain streaming stats to track active memory and render budget.
console.log(land.stats());
```

- The limit means 1000 square miles **total area**, not 1000 miles on each side. The square is snapped down to the finest terrain lattice so it never exceeds the requested area. At default settings, 50,888 m × 50,888 m gives 999.8457 square miles and 199 × 199 logical chunks (39,601 possible).
- Config: area 0.0001–1000 square miles, seed uint32, chunk size one of 64/128/256/512 m, finest grid 2/4/8/16 m with at most 64 cells per chunk side, view radius 1–4 chunks, generation cap 1–2 chunks per update, and relief 0–3 (0=flat; higher produces stronger rolling ridges). Invalid input leaves an existing terrain untouched.
- `bounds` includes min/max X/Z, width, height, columns, rows, actual area. `contains(x,z)` tests bounds, `heightAt(x,z)` returns `-Infinity` outside; `chunkAt(x,z)` returns null outside and otherwise a descriptor with integer zero-based X/Z and key. `describeChunk(cx,cz)` gives the chunk's world bounds, center, elevation and deterministic biome hint (grassland/woodland/dry/rocky); invalid indices return null. Edge chunks may be smaller.
- World positions remain global meters and the ground is sampled by an integer lattice that is seeded globally and split into the same two triangles as the near mesh. Far queries, player locomotion, revisits, reload and visual asset timings use the same collision height. Renderer availability, selected graphics quality, mesh load order and global gameplay RNG do not change it. The runtime constrains local walking to a finite edge; author game-specific water, mountain barriers, transitions, and non-player out-of-bounds behavior as needed.
- At full view radius 4, the rendered window is at most 81 chunks: 9 fine (~4 m grid with defaults), 16 medium (~8 m), and 56 coarse (~16 m). Each uses one terrain mesh with local coordinates. Equal-resolution edges share exact global samples and canonical normals; skirts extend below the visible sides to hide mixed-resolution T-junctions. The skirts never participate in physical collision.
- Streaming prioritizes the center and nearby fine chunks. At most two chunks are generated in each visual update; if the first takes more than 8 ms, the second is deferred. Old LOD mesh remains installed until its replacement is ready, and remote obsolete buffers are disposed rather than accumulating. A single expensive synchronous chunk can exceed the soft CPU allowance; this is an implementation budget, **not** a certified frame-rate guarantee. Normal movement crosses preloaded neighboring chunks. The game may show a loading state during initial generation or extreme teleport until nearby content is ready.
- Headless terrain installs the full ground query without any render meshes, making collision tests and deterministic layouts independent of GPU. A fixed-size collision sample cache avoids repeated noise work. No global mesh or per-logical-chunk state table is allocated.
- `update(center?)` accepts an optional global `{x,z}` or `[x,z]` center, defaulting to the local player. The runtime calls it once per frame; author-controlled teleport can request the new center immediately. An additional regional-only preflight primes nearby solid props on initial activation or distant relocation before normal player movement, without terrain mesh allocation. Set the player's Y to `heightAt` on teleport. `stats()` reports desired/active/pending chunks, draw calls, vertices, triangles, LOD buckets, actual area, generation/eviction counts, and measured peak active mesh counts. Terrain draw calls exclude props, avatars, shadows, postprocessing and any renderer's own extra passes.
- `world.largeWorld.current` is the active handle or null; `land.dispose()` (or `world.largeWorld.dispose()`) removes its terrain root, disposes geometry/materials, and restores the previous ground sampler. Only one large terrain is active per world. Do not destructively edit `world.ground` or call the legacy single-mesh terrain generator over an active large terrain; dispose first.
- Set authored camera far distance/fog to suit the streaming view distance, usually about 700–1000 m at default radius. Terrain alone does not imply detailed foliage, towns, physics on every distant object, a globally simultaneous simulation, or a complete game. Use sparse regional prop/object systems for those. The handle's lazy `land.regions` manager is initialized on first access (not for terrain-only worlds); register authored or scattered scenery there, and `land.update(center)` streams both terrain and initialized regions. Region persistence/authority remains game-owned.

## Verification

Terrain tests cover the exact bounded extent math, seeded deterministic distant height queries, finite boundaries, canonical fine triangle interpolation, matching edge normals and positions, multiple LODs, capped residency, disposal and identical distant revisits, primitive runtime movement across a chunk boundary and the finite edge. The default interior window is 151,040 authored terrain triangles including skirts, 88,153 vertices and at most 81 terrain meshes. This excludes regional props and all other renderer work. Browser and multiplayer evidence are separate: no 60-FPS, 1000-concurrent-player, or full-map-render claim is implied by the area capability.

## Universal open field

New projects created from the web start with `world.largeWorld.build({areaSquareMiles:1000,seed:1337,relief:0,baseHeight:0,appearance:"meadow",terrainBlend:{distance:120},surfaceTint:0xc2e0ae,vegetation:{rings:2,density:56,cellsPerUpdate:2},chunkMeters:256,detailStep:8,viewRings:2,chunksPerUpdate:2})`. The grid-snapped actual area is slightly below 1,000 square miles. Only 25 nearby terrain chunks can be resident with these settings. The base elevation is zero so existing editor placements, props and small game mechanics can be authored at ground level. Change relief and appearance deliberately if a design requires different terrain; legacy games keep their own stored code. The original reference templates remain for explicit developer API usage and tests, not the public creation picker.

### Starter renderer compatibility

The universal starter uses `world.largeWorld.openField()`: identical finite extent, analytic collision and terrain coordinates on both backends. Native WebGPU uses the shared material contract for sky and grass, while legacy WebGL enables the licensed layered terrain, atmosphere, cascades and contact-occlusion extension. Explicit shader-dependent games retain WebGL until those extensions have native ports.
