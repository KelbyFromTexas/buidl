# Curated assets: grounded, reusable environments

A small CC0 environment library is shipped with the engine and loaded on demand. The initial industrial kit contains three detailed static models and a measured concrete material set (four 1K maps). These are actual third-party model and image files, not runtime placeholders. The entire seed is approximately 3.69 MB on disk; a game that does not use the catalog does not request model or texture bytes.

| Stable ID | What it supplies |
| --- | --- |
| `barrel-03` | Weathered steel drum, 0.93m tall, 1,473 triangles |
| `utility-box-02` | Green electrical cabinet, 1.12m tall, 6,268 triangles |
| `metal-toolbox` | Worn workshop toolbox, 0.35m tall, 14,228 triangles |
| `concrete-damaged-color` | Concrete floor's sRGB base color, 5m repeat |
| `concrete-damaged-normal` | Tangent-space OpenGL normal map, linear |
| `concrete-damaged-roughness` | Linear roughness map |
| `concrete-damaged-ao` | Linear ambient occlusion map |

All model GLBs embed their own diffuse, normal and packed AO/roughness/metal maps. All are from human-authored CC0 assets; review [the original-asset notices](../THIRD_PARTY_NOTICES.md) and `world.curated.list()` for source URLs, credit and local integrity pins. The source mesh data is unchanged; image maps are re-encoded and packaged locally.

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
