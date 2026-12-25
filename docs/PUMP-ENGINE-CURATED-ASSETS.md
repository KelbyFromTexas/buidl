# Curated assets: grounded, reusable environments

A CC0 environment library is shipped with the engine and loaded on demand. The original industrial kit contains three detailed static models and a measured concrete material set (four 1K maps); the expanded catalog adds twelve outdoor, architectural and workshop props, eight complete photographed surface sets, and one stylized animated mannequin. These are actual human-authored third-party model and image files, not runtime placeholders. The full 52-file catalog occupies about 40.9 MB on disk; a game that does not use it does not request any model or texture bytes.

| Stable ID | What it supplies |
| --- | --- |
| `barrel-03` | Weathered steel drum, 0.93m tall, 1,473 triangles |
| `utility-box-02` | Green electrical cabinet, 1.12m tall, 6,268 triangles |
| `metal-toolbox` | Worn workshop toolbox, 0.35m tall, 14,228 triangles |
| `concrete-damaged-color` | Concrete floor's sRGB base color, 5m repeat |
| `concrete-damaged-normal` | Tangent-space OpenGL normal map, linear |
| `concrete-damaged-roughness` | Linear roughness map |
| `concrete-damaged-ao` | Linear ambient occlusion map |

## Expanded authored model catalog

The new static meshes retain authored geometry, PBR materials, normal maps, and AO/roughness/metalness maps. Each model is individually content-addressed. Use a few selected detailed meshes up close, not hundreds of dense scans for distant scenery.

| ID | Purpose | Geometry budget |
| --- | --- | ---: |
| `rock-07` | Eroded landscape stone; specify a larger `height` for a boulder | 14,844 tris |
| `tree-stump-01` | Woodland stump, fallen forest details | 41,046 tris |
| `fern-02` | Shaded woodland and planted interiors | 6,232 tris |
| `dead-tree-trunk` | Lying weathered log, hero foreground prop | 101,802 tris |
| `street-lamp-01` | Tall industrial or street lighting fixture | 30,610 tris |
| `street-lamp-02` | Smaller street fixture, alley silhouette | 20,338 tris |
| `concrete-road-barrier` | Concrete road and security perimeter detail | 60,928 tris |
| `wooden-crate-01` | Storage, workshops and supply areas | 6,576 tris |
| `old-tyre` | Discarded vehicle tyre | 2,880 tris |
| `rollershutter-door` | Factory and warehouse facade | 1,104 tris |
| `large-castle-door` | Stonework entrance, medieval architecture | 12,640 tris |
| `planter-box-01` | Wood planter, streets and interiors | 8,094 tris |

The environment meshes are static decorative assets: door opening, lamps emitting light, interactive collision, and NPC behavior must be authored independently. Set explicit `height` to fit your own consistent real-world scale. The manifest dimensions describe the actual exported mesh bounds, not the source page's advertised physical measurements. Keep detailed scan meshes close; use simpler instances or procedural distant vegetation elsewhere. ## Animated humanoid

`quaternius-mannequin` is a stylized humanoid with 13,744 triangles, one authored skeleton and the original material colors, not a photoreal textured human. The source GLB from the creator's [CC0 animation library](https://opengameart.org/content/universal-animation-library) is unchanged, with the archive and GLB pinned independently. It ships a useful character for prototyping and stylized games; grounded realism still needs an appropriate reviewed body.

```js
const npc = world.curated.model('quaternius-mannequin', {at:[2,-4],height:1.8});
world.curated.play(npc,'Walk_Loop'); // may be queued before the model finishes loading
// Later, change visual pose:
world.curated.play(npc,'Idle_Loop',{speed:.8,loop:true});
// If removing the visual permanently:
world.curated.release(npc);
```

The twelve exposed exact clips are `Idle_Loop`, `Walk_Loop`, `Jog_Fwd_Loop`, `Sprint_Loop`, `Crouch_Idle_Loop`, `Crouch_Fwd_Loop`, `Dance_Loop`, `Jump_Start`, `Jump_Loop`, `Jump_Land`, `Interact` and `Death01`. Only these manifest-declared clips are accepted; unknown clips or static props return false. The original file has other authored clips, but they are not promoted by this API. No automatic playback. Each instance has independent skeleton bones and mixer state; shared geometry/materials remain immutable. `world.curated.stop(npc)` stops the queued or playing action. Loop defaults to true; set `loop:false` for a one-shot held at its ending pose. Speed is bounded .05–4. Playback is cosmetic and progresses on world frames; controlling position, hitboxes, network authority, NPC logic, and gameplay timing remain separate. A world can hold up to sixteen curated rigged instances (within its 128-model cap). Use small nearby numbers of animated meshes, not crowd scenes of full-detail rigs.

The catalog also contains eight additional complete 1K photographed PBR sets (32 maps). See below.

All fifteen static model GLBs embed their own diffuse, normal and packed AO/roughness/metal maps; the animated mannequin instead uses authored flat material colors. All are from human-authored CC0 assets; review [the original-asset notices](../THIRD_PARTY_NOTICES.md) and `world.curated.list()` for source URLs, credit and local integrity pins. The source mesh data is unchanged; image maps are re-encoded and packaged locally.

## Authoring

```js
const drum = world.curated.model('barrel-03', {
  at: [2, -5], height: .93, rot: .4, solid: false,
});
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(15, 15),
  new THREE.MeshStandardMaterial({
    map: world.curated.texture('concrete-damaged-color', {repeat: 3}),
    normalMap: world.curated.texture('concrete-damaged-normal', {repeat: 3}),
    roughnessMap: world.curated.texture('concrete-damaged-roughness', {repeat: 3}),
    aoMap: world.curated.texture('concrete-damaged-ao', {repeat: 3}),
    roughness: 1, metalness: 0,
  }),
);
floor.rotation.x = -Math.PI / 2;
world.add(floor);
```

The model group is returned immediately, initially empty. Set `add:false` to parent it beneath a facility group; an optional `onLoad(group)` callback fires only when the textured mesh is present. `solid:true` uses a deterministic bounding proxy from the pinned dimensions, never asynchronous mesh collision. Prefer separately authored collision proxies for fitted complex geometry. Keep any fallback mesh until the load callback, and never gate gameplay, multiplayer authority, or a required objective on the visual asset's eventual arrival.

Textures automatically choose the proper color space from the catalog map role. `repeat` is limited to 0.02–64 and rounded to hundredths; repeated calls with the same options share the texture. Texture variants are capped at 32 and model instances at 128 per world. Model geometry and materials share one decoded asset per world; callers must not mutate or dispose shared resources. Call `world.curated.release(group)` when permanently deleting a model rather than only temporarily detaching it. The world owns cleanup on frame disposal. Failed requests can be retried by a later call; waiting operations time out after 15 seconds. `world.curated.status()` reports loaded, loading, failed, and headless objects; `await world.curated.ready()` waits for known outstanding requests and reports the same counts. Headless worlds do not load images/models; deterministic proxies remain available.

The catalog is a fixed reviewed list, not a network proxy. Each game requests only the content-addressed local game-origin `/assets/<digest>.<ext>` paths for selected assets. The server verifies the pinned SHA-256 before supplying immutable data; no third-party requests, keys, paid service or new tracking are needed. Adding assets is an explicit review/build operation: verify source license and checksums, package embedded GLBs or image maps, verify byte-level compatibility and a real browser render, update the catalog and notices, and keep the prior digest available while published games reference it.

## Outdoor and architecture surface sets

All four maps per set are verified and content-addressed; only sets actually used in game code are requested. The high-quality scan helper applies all four together or maintains a plain-color fallback. No new paid service is required.

| Set | Physical tile | Original source |
|---|---:|---|
| `meadow-grass` | 2.0 m | [Leafy Grass](https://polyhaven.com/a/leafy_grass) |
| `forest-floor` | 2.14 m | [Forest Floor](https://polyhaven.com/a/forest_floor) |
| `rock-surface` | 2.0 m | [Rock Surface](https://polyhaven.com/a/rock_surface) |
| `road-asphalt` | 3.0 m | [Asphalt 02](https://polyhaven.com/a/asphalt_02) |
| `masonry-brick` | 3.0 m | [Brick Wall 001](https://polyhaven.com/a/brick_wall_001) |
| `timber-planks` | 1.5 m | [Wood Planks](https://polyhaven.com/a/wood_planks) |
| `desert-sand` | 2.14 m | [Sand 02](https://polyhaven.com/a/sand_02) |
| `winter-snow` | 2.0 m | [Snow 01](https://polyhaven.com/a/snow_01) |

Use `world.surfaces.scan("road-asphalt",{meters:12})` on metre-scaled UVs, or `world.largeWorld.build({areaSquareMiles:1000,surface:"meadow-grass"})` for the streamed terrain. The original terrain and old games remain unchanged when the new setting is absent.

## Maintainer staging workflow

`python scripts/stage-curated-models.py --out /tmp/pump-asset-review rock_07 fern_02` stages verified 1K Poly Haven GLTF sources and their self-contained GLB conversions. Requires Python 3, Pillow and curl. This is an explicit maintainer command, not a runtime download path. It checks original source MD5 and byte size against the provider's metadata, keeps mesh bytes and material attributes, embeds JPEG/PNG maps, checks finite bounds/triangle/transfer limits, and emits content-addressed files plus `results.json` for review. It does not edit the catalog or replace any existing digest. If a candidate fails acquisition or validation, it returns nonzero; successful staged entries may still be reviewed separately. Review the original artist/CC0 license, inspect actual mesh/texture quality, then append accepted records and copy only their GLBs. Do not import unverified archive mirrors, animated meshes without supported clone/rigging, or runtime remote URLs.
