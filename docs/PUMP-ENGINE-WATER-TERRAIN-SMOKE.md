# Water, terrain deformation and room smoke

These opt-in extensions use the existing scene, scheduler, gameplay ground and collider data. They work without a native GPU using bounded CPU simulation and ordinary renderer materials; headless water/terrain/smoke data is independent of any graphic resources. Existing games do not gain automatic fluid mechanics or destruction.

## Wakes, splashes and streams

```js
const lake = world.fx.water({
  at: [0, -0.1, 0], size: 30, realistic: true, surfaceEffects: true
});
const wake = world.fx.waterEffects.track(boat, {
  level: -0.1, width: 2.2, minSpeed: 1, contactHeight: .65,
  contains: (x, z) => Math.abs(x) < 15 && Math.abs(z) < 15
});
// Stop handles with the objects or scene that owns them.
wake.stop();
lake.stop();
```

The automatic surface option follows the local player, while explicit tracking can follow a game object, vector or function returning a position. A track checks surface bounds and proximity, leaves V-shaped foam accents when it moves, and splashes upon entering water. Teleports do not create long streaks. Wakes are short-lived visual ribbons rather than displaced wave equations. Use `world.fx.waterEffects.splash({at:[x,y,z],strength:2})` for an authored impact, `ripple` for a contact ring and `stream({from:[0,4,0],to:[0,0,0],width:1,speed:2})` for a decorative stream or falling ribbon. Flowing foam and waterfall impact splashes are bounded to a single accent mesh, up to 24 tracks, 8 streams, 64 wake segments, 32 ripples and 256 droplets. Reduced motion suppresses ballistic droplets/wakes and motion on the ribbons.

## Dig a crater, fill it, and observe the water move

```js
const terrain = world.largeWorld.build({
  areaSquareMiles: 1, chunkMeters: 64, detailStep: 2, relief: 0,
  baseHeight: 0
});
terrain.edits.dig({ at: [4, 0], radius: 6, depth: 3 });
const water = world.fx.shallowWater.build({
  at: [4, 0], cells: [20, 20], cellMeters: 1, auto: false
});
water.fill(0.5, 0.5, 4);
water.fill(1.5, 0.5, 2);
// Call on the authoritative simulation, once per fixed 0.1s:
water.step();
const depth = water.depthAt(4.5, 0.5);
const level = water.levelAt(4.5, 0.5); // -Infinity if dry
const transport = water.flowAt(4.5, 0.5);
```

Height edits are sparse deterministic deltas on the fine terrain lattice. Collision uses the same lattice immediately. The ordinary streaming scheduler re-meshes intersecting resident chunks (including seam normals) without exceeding its per-update budget. A distant coarse visual chunk cannot resolve tiny edits until a finer LOD is streamed. Terrain vegetation caches need refreshing and authored props are not automatically moved. There are no underground openings or overhangs.

Water transfers finite volume between adjacent cells according to differences in surface height; sources and drains are explicit. Grid borders are closed, floor elevations are resampled from current gameplay ground each step, and dry/invalid floor cells receive no flow. The visual surface is a one-draw, discrete local cell mesh with shared wet corner heights to avoid tile gaps. This is a useful bounded flooding model, not a full liquid dynamics solver. It does not simulate fluid pressure, wet shore materials, dry boat cabins, cloud reflections, erosion, swimming, or forces. Query the level when implementing those systems. Use decorative `auto:true` only where per-client timing is accepted.

The save formats are plain versioned JSON; preserve both snapshots separately and validate on the game authority before broadcasting or restoring. Do not trust client edits, client-sent reward results, or data from unrelated terrain seeds/configurations. Explicitly stop a grid when leaving the scene.

## Smoke constrained by room collision

```js
// Place the actual solids (including invisible walls) first.
const room = world.fx.roomSmoke.build({
  at: [0, 2, 0], size: [10, 4, 10],
  cells: [20, 8, 20], wind: [0.5, 0.4, 0],
  dissipation: 0.07, auto: true
});
room.inject([-2, 1, 0], 2);
room.impulse([-2, 1, 0], { velocity: [1, 2, 0], radius: 3 });
const solidOrOutside = room.occupiedAt(0, 2, 0);
const distance = room.distanceAt(1, 2, 0);
const plume = room.densityAt(1, 2, 0);
world.fx.emitter('smoke', { at: [-2, 1, 0], collider: room });
```

Room fields sample solid AABBs, not visible meshes. A coarse signed-distance estimate is stored for each cell center, and cells intersecting a wall are blocked conservatively—even when their centers are outside the actual wall. Thin passages can consequently disappear if the cells are too large. Density moves along unblocked neighboring faces due to diffusion and wind/buoyancy; impulses temporarily alter the local advection. Call `room.refresh()` after moving a wall or changing a door's collider. Smoke is removed from newly blocked cells and can now flow through a newly opened passage. Individual particles supplied with the room collider terminate on crossing occupied cells. This is coarse collision, not per-triangle collision.

Render only the densest bounded billboard subset, sorted approximately from the camera. Low-tier and reduced-motion budgets are lower; these settings do not change the transport field. Lighting and shadow-casting smoke are not implemented. This is not pressure-based turbulence, a 3D fluid solver or a replacement for authoritative collision. Since the room is finite, colliders outside it do not affect the density; `occupiedAt` treats the boundary as solid.

## Verification and limits

- Test both preferred and compatible renderer paths using the real game frame; software fallback is not evidence of native device GPU performance.
- Validate bounds and budgets before accepting arbitrary coordinates/configuration from other players.
- Run mesh/physics regressions for every affected scene and use `stop()` to release local effects.
- None of these APIs write shared state or consume gameplay random numbers.
