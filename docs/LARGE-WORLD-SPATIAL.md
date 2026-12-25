# Large-world coordinate and collision precision

1,000 square miles is 2,589.988 km². A centered square with this area spans about **50,891.926 meters per side**, with coordinates from -25,445.963 m to +25,445.963 m.

### One authoritative coordinate system

The large-world contract retains global meter coordinates as JavaScript numbers. Movement, world-space collision boxes, camera/HUD and spatial audio, network/player saves and handoff continue to use the same coordinate system. No per-player origin is serialized. At this scale JS double precision is amply sufficient, and existing handoff validation permits positions up to ±1,000,000 m.

World coordinates and rendered geometry are different concerns. Keep tile vertices and instance matrices in a bounded tile's local frame (e.g. 128 or 256 m) and anchor the group at its global tile coordinate. The renderer's CPU model-view calculation subtracts the camera position in double precision before uploading the camera-relative matrix. Avoid building one ~51 km Float32 mesh or storing ±25 km translations inside each instance matrix. At 25 km a Float32 coordinate spacing is approximately 1.95 mm; precision is finite, so large world-space custom shaders, instancing and any third-party physics engine must not be assumed to offer the same sub-centimeter guarantees. The local-matrix test resolves 1 mm motion at the map boundary.

The engine's normal camera uses a 0.1 m near and 1,000 m far plane. Render a bounded distant terrain ring with atmospheric haze or fog, rather than making the camera's far plane span the full world. A longer visible horizon must be tested for depth precision, shadow budgets and mobile renderer performance. The ordinary decorative LOD registry is intended for individual author-supplied meshes; terrain streaming owns its bounded tile LOD/cache instead.

A true floating-render origin or multi-region physics architecture may be introduced later, but moving the existing scene and player positions in simulation would break systems that currently consume global positions: camera, HUD, audio, tracked poses, world solids, thing state, checkpoint saves and handoff. Do not silently rebase these systems from the renderer.

On WebGPU the camera subtraction happens on the card in 32 bits unless told otherwise, so that renderer counts places from a corner near the camera (`engine/origin.js`, moved when the camera is more than 1,024 m away from it). This is only for drawing: no position a game, save or the network sees is changed. `test/far-browser.test.ts` covers it.

### Local collision queries

`engine/large-world-spatial.js` is an opt-in broadphase. The authoritative runtime Map of solid keys and world-space AABBs remains the source of truth. The spatial index maps AABBs to XZ cells and conservative overlaps; vertical height tests and exact collision decisions remain in the original narrowphase. Registration order is maintained rather than returning hash-bucket order.

```js
import { createLargeWorldSpatial } from './large-world-spatial.js';
const solids = new Map();  // authoritative [mesh, box] entries
const index = createLargeWorldSpatial({ cellSize: 16 });
index.rebuild(solids);

// Whenever the runtime registers or recalculates a Box3:
solids.set(mesh, box);
index.set(mesh, box);

// Closed broadphase query; null explicitly requests the complete legacy scan.
const near = index.queryAt(x, z, radius) ?? solids;
for (const [mesh, box] of near) {
  // Existing narrowphase and vertical overlap logic.
}
const rayCandidates = index.querySegment(x1, z1, x2, z2, 0.4) ?? solids;
// Existing ray-box intersection is the actual narrowphase.

// For a CPU solver that changes pos.x or pos.z while walking registered boxes:
if (!index.visitMoving(pos, radius, resolveOne)) {
  for (const [mesh, box] of solids) resolveOne(mesh, box);
}

index.delete(mesh); solids.delete(mesh);
index.clear();
```

- `set` upserts the refreshed global AABB after each authoritative box update; deleting and re-adding follows Map order. Geometry changes that do not get a refreshed AABB cannot be indexed correctly by either solver. Do not edit indexed bounds without re-registering.
- Inclusive XZ queries return every candidate touching the query boundary. `querySegment` uses a conservative square-footprint sweep against AABBs; it does not replace the continuous 3D raycast.
- `visitMoving` preserves Map order when one collision pushes an x/z position into an initially distant collider. It does not revisit earlier entries the original loop would have processed or skipped. After 32 movement-induced requeries, it visits the remaining registration order once. The callback must not mutate the index.
- Oversized structures use an entry-capped wide list instead of an unbounded cell allocation. A query that spans more than the query cell budget uses a complete scan of bounded indexed entries instead of iterating millions of empty cells. The 20,000 default entry cap and 200,000 link cap are explicit; an invalid or over-cap registration degrades the index and returns `null` from queries until an authoritative rebuild succeeds. Never interpret null as an empty result.
- `stats()` exposes entry, bucket, link, wide-list and last-query inspection counts; results are diagnostic, not performance certification.

### Physics and network boundary

The existing optional rigid-body engine currently constructs one fixed ±80 m terrain trimesh with 2 m cells. It is not yet a map-wide terrain collider. A large world should initially use the CPU terrain height and localized solid collisions, then gain separately tested chunked/rebased rigid-body terrain, broadphase lifecycle and cross-region authority. Do not imply that the current host-only rigid-body simulation supports uninterrupted 51 km vehicle travel.

Deterministic scenery need not become replicated things. Player network positions already use centimeter-rounded global values; avoid broadcasting generated terrain, every tree, or local LOD decisions. Use stable IDs for meaningful dynamic state and keep existing network/snapshot capacity limits. Before restoring an authoritative position, a deterministic direct terrain-height query and required near-spawn colliders must be available; graphics-only chunk jobs are not a substitute for safe collision continuity.

### Verification

The dedicated tests compare seeded randomized queries over the entire map against brute force, exercise exact cell seams and negative coordinates, moved/deleted colliders, oversized bounds, bounded fallback, diagonal segment sweeps, and 100 sequential displacement collisions. A benchmark tests 20,000 active AABBs and 1,200 local queries: 5,418 indexed candidate checks versus 24,000,000 full-scan checks with identical results. Wall-clock timings vary by workload and device. The precision test verifies tile-local geometry and camera-relative 1 mm movement at ±25.45 km without changing global state.

A separate real Chromium WebGL test compares a tile-local 8 cm mesh and a locally translated instance at the origin versus the centered 50.89 km map boundary. Both the stationary and 1 mm-moved scenes have identical framebuffer bytes at origin and edge on the tested renderer; applying the 1 mm motion at the boundary itself changes 84 framebuffer bytes. No GL/page errors. This validates the basic render transform, not all materials, shaders, or device implementations.
