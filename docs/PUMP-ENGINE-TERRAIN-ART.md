# Terrain art: layered ground, streamed grass and local decals

These are optional visual systems. They do not create a separate collision mesh, affect the shared world state, or change the existing deterministic height sampler. Old terrain projects keep their existing single-surface or palette materials.

## Near-field ground blending

```js
const land = world.largeWorld.build({
  areaSquareMiles: 1000, seed: 821,
  terrainBlend: { distance: 120 },
  surfaceTint: 0xc2e0ae,
  vegetation: { rings: 2, density: 56, cellsPerUpdate: 2 },
});
```

- `terrainBlend: true` enables the default 180 m fade; `terrainBlend: { distance }` accepts 20–400 m. Choose **either** this blend or the original single `surface` string, not both. The optional existing RGB `surfaceTint` applies to both the procedural fallback and the scanned material.
- Meadow grass, forest floor and rock use the pinned CC0 photogrammetry sets (albedo, tangent normal and roughness). Nine on-demand shared maps are loaded; no new third-party network resource. Moisture, canonical gradient, elevation and seed-based breakup determine three smoothly interpolated normalized weights. Texture coordinates are global metre-based, scaled to each scan's measured tile size; adjacent chunks share exact weights/UVs at common lattice vertices, irrespective of load order. On differently tessellated edges, between-vertex interpolation may differ slightly; the existing side skirts continue to hide geometric gaps.
- The original deterministic vertex palette renders during loading, on map failure, headless, and far from the camera. Scanned detail fades smoothly between 32% and 100% of the selected distance. A second rotated albedo sample and continuous macro color variation reduce obvious checkerboard repetition without adding extra normal or roughness samples. Explicit UV derivatives retain mip selection during the fade. Lighting uses the blended normal/roughness as part of the standard material; it is not a second overlapping terrain mesh. `land.stats().terrainBlend` reports `loading`, `ready`, `fallback`, or `headless`. Ready reports loaded material resources; shader compilation is checked by actual browser rendering, outside this status.
- Material ownership belongs to the terrain. The shared same-origin map cache is owned by the world and disposed with it. Rebuilds do not create unbounded duplicate maps.

## Streamed instanced grass

- `vegetation: true` enables defaults (`rings:2,density:64,cellsPerUpdate:2`), or use an explicit object as above. Disable/omit it on interiors, streets, arena floors and games that require open visibility.
- Each 8 m cell uses a deterministic seeded distribution with height and moisture constraints. An instance is a small cluster of three tufts, with a shared tapered-blade mesh and a lit material. Grass is a purely local decoration: it has no colliders, can't alter player movement and isn't a networked entity. Reserve building pads, roads and water with up to 64 axis-aligned exclusion rectangles, e.g. `vegetation:{exclusions:[{at:[10,4],size:[12,8]},{at:[0,0],size:[4,100]}]}`. Centers are global [x,z] metres; width/length are .1–100000m. Rectangles are copied and frozen on build, and an additional 1.2m pad keeps entire grass patches outside. Unknown authored mesh bounds are not automatically detected; specify their exclusions when building.
- Rings 1–3 mean a maximum of 9, 25 or 49 resident cells. Density 8–96 means maximum candidate **instances per cell**, with some rejected by slopes, world bounds or moisture. At the highest configuration this is at most 4,704 instanced patches (each 15 blades × 3 triangles = 45 triangles) and 49 main-pass grass draw calls before culling. At most 1–4 cells are generated each visual update. Low quality clamps residency to 9 cells; the center keeps the same seed/palette/shape. No per-instance shadow-casting pass. Outer patches fade to zero size over the last 30% of the radial range, so the cell boundary does not draw a hard square of grass. Each evicted cell releases its instance GPU buffer; the shared mesh/material are released once when terrain is disposed. Headless builds generate no foliage meshes.
- `land.stats().vegetation` returns cells, desired, pending, actual instances, generated (`built`), evicted, peak cells, configured maxima and last update's built count. These are geometry/resource budgets, not fixed device frame-rate guarantees. Teleport/revisit regenerates identical cells; new frontier cells stream in without preallocating the huge world.

## Decals

```js
const footprint = world.decals.add({
  at: [4, land.heightAt(4, 2), 2],
  ground: true, size: [0.8, 1.2], kind: 'scuff',
  rotation: 0.35, opacity: 0.8, lifetime: 12,
});
// Surface decal on a wall facing +Z:
world.decals.add({
  at: [0, 1.6, -3], normal: [0, 0, 1],
  kind: 'moss', size: [0.9, 0.9], opacity: 0.9,
});
world.decals.remove(footprint);
```

- Four procedural local overlay textures: `dirt`, `scuff`, `moss`, `impact`. `at` is a global XYZ array; `normal` is a nonzero direction for a planar surface; `size` is width/height in metres, 0.025–20 on each axis. Rotation is radians, −2π to +2π; opacity 0–1. `lifetime` is 0 (persistent until explicitly removed/evicted) or 0–600 seconds. Ground mode samples the analytic current height at a small tessellated grid and ignores the supplied y/normal orientation; the normal is still validated. It rejects points outside finite terrain. Recreate ground decals if their underlying terrain changes. For very steep terrain, use small decals and inspect them. Plane mode overlays an explicitly positioned/normal-aligned plane; it is not a general mesh-clipping or projector subsystem.
- Both modes add a small offset from the receiving surface, use polygon offset, write no depth, and preserve depth testing. This avoids ordinary coplanar z-fighting and avoids rendering through occluding geometry. Transparent patches may overlap; use a few at a location instead of stacking dozens.
- `add()` returns an opaque numeric local handle. `remove(handle)` is idempotent; `clear()` hides every active decal. Up to 96 active slots, with old slots reused and oldest active marks evicted at capacity. No unbounded mesh allocation or per-mark file loading. `world.decals.stats()` reports active, pooled, texture count and capacity. World shutdown disposes all pooled geometry/materials and up to four texture buffers.
- No persistence or automatic replication: use your own game state if players must see an important marker, then recreate that marker on each client. Decals are not authoritative evidence of damage or player presence.

## Verification

`node --test test/terrain-art.test.ts test/large-world-terrain.test.ts` exercises canonical UV and blend weight seams, identical terrain queries, invalid-option rollback, deterministic vegetation revisit, tier adaptation, bounded cells/instances and geometry/instance disposal. Decal tests cover ground conformance, planar offset, timer expiry, FIFO eviction, pool reuse and shutdown. With Chrome configured, `node --test test/terrain-art-browser.test.ts` uses real pinned scans, WebGL pixel readback, actual visible grass/decal rendering, draw calls and GL/console checks. Visual evidence can be written via `PUMP_TERRAIN_ART_EVIDENCE`.
