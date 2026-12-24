# Modular underground facility kit

`world.facility.build()` provides a meter-scale, original industrial interior with true physical walls, floors, ceilings, doorway piers and collidable room props. It is an opt-in authoring foundation rather than a full game: the game controls traversal, camera, objective state, room lighting, and interactions.

```js
const facility = world.facility.build({
  layout: [
    '..PRE',
    '..L..',
    '.RJC.',
    '..S..',
  ],
  at: [0, 0],
  cellSize: 5,
  height: 3.5,
  seed: 1337,
});
world.ground((x,z) => facility.contains(x,z) ? 0 : -Infinity);
world.controller.mode = 'first';
world.me.pos.set(facility.spawn.x, 0, facility.spawn.z);
// Use the returned anchors for real practical lighting and objectives:
// facility.anchors.find(a => a.kind === 'power')
```

## Room codes and dimensions

Layout rows are strings with at most 12 columns and 12 rows. Use at most 48 occupied cells, exactly one `S`, at most one `E`, and connect all occupied cells orthogonally. An invalid layout is rejected before allocating geometry. The spawn cell center is `at`; each column increases X and each row increases Z by `cellSize` (4–8 m). Clear room height is 2.8–5 m. The builder creates a physical doorway on each connected cell boundary; all other boundaries close with a solid wall. The opening is 2.35 m (3.15 m between access/corridor/junction cells), with a lintel. No explicit per-edge door-state or dynamic lock behavior is implied. The benchmark game can place a dynamic object or objective on the clear centerline using the returned anchors.

| Code | Anchor `kind` | Intent |
|---|---|---|
| S | spawn | Access and spawn, wall-mounted status terminal |
| C | corridor | Traversal, ceiling services |
| J | junction | Navigation, directional signs |
| P | power | Power cabinets and electrical hardware |
| R | storage | Industrial rack and weathered drum |
| L | lab | Tile flooring, workbench and diagnostic console |
| E | exit | Green signage and safety panel |
| . or space | — | Void |

Adjacent doors are open passages, not gameplay-scripted doors. Each room preserves its center for traversal, pickups or interactions. Decorative room props are anchored to closed wall edges, not placed across a doorway.

## Options and result

`{layout?,at?,cellSize?,height?,seed?,decorate?,curated?}`

- Omit `layout` to use the 8-cell reference layout above. The default 5 m cell size, 3.5 m height and seed 1337 are independent of game RNG.
- Set `decorate:false` for an austere physical shell. Set `curated:false` to use procedural surfaces and props only.
- Returned `root` is the Three.js group containing static material batches, decorative objects and invisible collision proxies.
- `anchors` provides immutable `{id,kind,x,z,row,col}` records, `spawn` and optional `exit` are center coordinates. `contains(x,z)` tests the layout footprint.
- `remove()` unregisters all solid proxies, releases curated instances, detaches the root, and disposes the kit's own geometry/materials/textures exactly once. `world.facility.dispose()` removes every active build. Rebuild rather than reattaching a disposed root.
- `stats` reports occupied cells, authored draw groups, triangles, collider count and curated model count. It excludes the additional draw groups/triangles of asynchronously loaded models; their own manifest records mesh complexity. Static geometry merges by material within 4×4-cell chunks to limit draw calls while retaining spatial culling.

The kit uses meter-calibrated weathered PBR surfaces, lazily loads pinned open-license curated assets where available, and retains matched-size visible local placeholders until streaming succeeds. Failed loads do not create invisible obstacles; the collider position and dimensions are fixed at setup and do not depend on rendering quality or request timing. The authored signs use local bitmap lettering, no remote images or fonts.

For actual illumination, coordinate directional practical lights with the centers in `anchors`. A visible diffuser lies immediately below each ceiling at `height - 0.193` m; place the real down-light slightly below it (`height - 0.26`) so the luminaire does not block its own beam. The facility does not automatically change global sky or lighting, preserving existing game styles. Use a first-person or carefully constrained shoulder camera to avoid clipping through a low ceiling.

## Verification and limits

The runtime tests exercise actual player movement through an open door, blocking at a pier and outer wall, supported floor, ceiling head collision, rejection of invalid/disconnected plans, maximum legal size, deterministic geometry, identical collision regardless of asset arrival, removal/disposal and repeat builds. The material and lighting systems have separate renderer tests and the playable benchmark checks them together. This is an original modular kit for authoring believable indoor spaces, not a claim of AAA production parity or a full indoor-editor/navmesh/baked-lighting system.
