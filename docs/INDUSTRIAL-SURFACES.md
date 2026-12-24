# Meter-scaled industrial surfaces

Industrial materials are opt-in and keep the original art and simulation of all other games. The nine built-in sets use locally generated, original repeatable physically based texture maps, not stock photographs, copied game assets, AI asset services or a renderer-side noise pass.

```js
// Local size is measured in metres. Calibrate a new geometry before transforming/scaling it.
const geo = world.surfaces.meterUV(new THREE.BoxGeometry(8, 3.2, 0.22));
const mat = world.surfaces.material('concreteStained', { wear: 0.75 });
const wall = new THREE.Mesh(geo, mat);
world.add(wall);
```

| Material | Best use |
| --- | --- |
| `concrete` | Cast walls, floor and slab |
| `concreteStained` | Service corridors and water marks |
| `paintedSteel` | Machinery and worn green-gray cladding |
| `rustedSteel` | Unprotected oxidized steel |
| `bareSteel` | Brushed, electrically conductive metal |
| `ceramicTile` | Cleanable lab / washroom tiles and recessed grout |
| `rubberFloor` | Dark tactile anti-slip flooring |
| `dampConcrete` | Wet surfaces with reduced roughness and darkened pigment |
| `safetyStripe` | Worn yellow-black safety trim |

The geometry helper supports local unscaled BoxGeometry and PlaneGeometry, preserves native face orientation, and is idempotent per geometry. For custom UVs, provide `meters: [width, height]` when the native mesh has 0–1 UV coordinates (e.g. a 12 m × 4 m wall), or author UVs directly in metre units and use the default. Texture repeat views are bounded, share their underlying texel buffers, and are rounded to 1/16 m. Geometry with non-unit scale should be authored at its intended size before UV calibration.

By default, detailed stained concrete in a browser game streams one vetted 5 × 5 m CC0 concrete scan set from the engine's pinned curated library. It displays the original procedural fallback until all four images are ready and retains the fallback if any fails. Set `curated:false` to force procedural-only surfaces; explicit caller maps and non-uniform repeat variants also stay procedural. The scan retains its photographed weathering independently of the procedural `wear` option.

Each procedural material has a genuine 256 × 256 color texture (sRGB), a tangent-space normal map (linear), and packed AO/roughness/metalness channels (linear). Concrete and rubber stay dielectric; oxidation is separate from exposed steel; wet surfaces darken and lower roughness rather than becoming metallic. Texture patterns are periodic and mipmapped. `wear` is finite, clamped 0–1 and rounded to five authored levels (0, .25, .5, .75, 1). If needed, `detail:false` produces a flat material. `color` is a tint multiplier over detailed albedo, not a replacement for its RGB pigment. Numeric `roughness` and `metalness` multiply the corresponding channels and clamp to 0–1.

The optional `maps: {map, normalMap, roughnessMap, metalnessMap, aoMap}` accepts caller-owned loaded Three textures, including licensed curated library maps. Color space, UV scaling and resource lifetime remain the caller's responsibility; the built-in surface cache never disposes those external textures. The renderer uses the same selected material and texture identity across graphics tiers.

`world.surfaces.environment('facility')` is an opt-in low-radiance cool overhead / warm dark floor probe that can supplement practical lights for interior reflections. `environment(null)` restores the environment that preceded it, unless a different system replaced it.

## Budget and validation

Textures are generated only when used. Each unique material/wear pair uses 768 KiB of raw RGBA texels (plus mip/driver overhead); the nine default sets together use 6.75 MiB. At most 45 bases (9 × 5 wear levels) and 96 shared repeat views are permitted per world, so metre UVs are preferred over issuing many unique repeats. Use one material for matching objects. `world.surfaces.industrialStats()` measures base raw texture bytes and cache entries, not device VRAM. World teardown disposes owned texture sources and views.

```sh
node --test test/industrial-surfaces.test.ts test/graphics-surfaces.test.ts
GENIE_CHROME_PATH=/path/to/chromium node --test test/industrial-surfaces-browser.test.ts test/graphics-surfaces-browser.test.ts
```

Browser test renders every swatch through WebGL, measures pixel changes relative to the same untextured objects and validates no GL errors. This measures real material use, not a subjective photorealism score. Generated patterns supplement a curated material library; they do not replace scan-based detail.
