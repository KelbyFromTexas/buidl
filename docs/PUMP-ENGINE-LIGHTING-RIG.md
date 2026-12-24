# Environment and baked lighting rig

Opt in with `world.lighting.configure()`. Existing games, authored lamps, and interiors are unchanged until called. This rig is **visual only**; no room data, saved state, game RNG, geometry or gameplay rules change.

## Set up a coherent environment
```js
world.sky(0x3f6385, 0xc7d4db); // background only; no extra direct lights
world.lighting.configure({
  preset: 'daylight',
  distance: 100,      // metres of camera-visible shadow coverage
  softness: 2,       // filter radius in shadow texels
  indirect: 0.8,     // scene environment intensity
  ambient: 0.14,
});
```

Presets: `daylight`, `dusk`, `studio`, `facility`. Each selects a cached analytic HDR surface environment, correlated directional key color and direction, and gentle hemisphere fill. Values are plausible artistic defaults rather than calibrated lux/physical sun spectra. A creator can override `direction` (vector from world origin toward emitter), `intensity` (0–8), `color` (numeric RGB), `ambient` (0–1.5), `indirect` (0–3), `environment` (boolean), `shadows` (boolean), `distance` (12–250 m), `softness` (.5–5 shadow texels), `normalBias` (0–.2). Do not combine with a second sunlight from kit.sky or a bright ambient wash. Use `world.sky` for an existing background or specify the sky through the visual-atmosphere module. For indoor fixtures start with the facility preset and zero sun and avoid duplicating the older interior fill.

## Actual two-cascade shadows

The pinned Three r188 SunLight implementation automatically fits two blended cascades to the camera view frustum and snaps their projections to texels. This is a real shadow atlas, not two overlapping direct lights. On a quality tier change the rig releases its old map, then requests a bounded atlas; light energy and environment remain unchanged. Each cascade is 256 (low with shadows enabled), 512 (balanced), or 1024 (high) square texels, further bounded by renderer maximum texture size. Maximum atlas is 2048×1024; disabling shadows or setting sun intensity to zero drops the atlas. Existing PCF filtering supplies softness; not contact-hardening or raytraced shadows. Only meshes authored with castShadow and receiveShadow participate. Do not set distance equal to the world's size: a 1000-square-mile map should have local shadow distance plus distant silhouette/terrain shading.

## Reflection zones

```js
const room = world.lighting.reflectionZone({
  at: [14, 2, -8], size: [12, 6, 10],
  preset: 'facility', intensity: 0.7, priority: 1,
});
// Later: world.lighting.removeReflectionZone(room);
```

Up to 16 author-defined camera volumes select a cached HDR preset or a supplied Three cube/equirectangular texture using `texture` instead of preset. Larger priorities win overlaps; 0.35 m exit hysteresis avoids repeated switches near room boundaries. Reflections update at most every 0.12 seconds during steady gameplay. There is one active scene environment, **not** parallax-corrected per-object reflections, continuous specular blending, live cube captures or screen-space reflection. The baked diffuse grid below provides spatial interpolation even when the camera is outside a volume. Avoid changing scene.environment and scene.environmentIntensity from several modules at once. If a different explicit environment is installed later the rig stops overriding it; explicit configure can reclaim it. Disposal restores the previous environment when still owned. `world.surfaces.probe(name)` now returns a cached preset without changing the scene.

## Baked spatial indirect lighting

Import authored/baked L2 spherical-harmonic radiance coefficients. The native Three r188 LightProbeGridWebGL evaluates interpolated RGB diffuse irradiance at fragment positions using GPU trilinear sampling. No cubemap captures or baking are performed inside the live game. Example of two colored constant sky lobes (for demonstration only; a real bake should contain all nine coefficients):
```js
const coefficients = new Array(2 * 27).fill(0);
coefficients[0] = 1.1; coefficients[1] = .55; coefficients[2] = .35;
coefficients[27] = .35; coefficients[28] = .65; coefficients[29] = 1.1;
const grid = world.lighting.bakedIrradiance({
  at:[0,2,0], size:[20,6,12], resolution:[2,1,1],
  coefficients, intensity: 1,
});
// world.lighting.removeIrradiance(grid);
```

Export grid samples at regular cell centers from your offline baker: 27 scalars per cell, nine RGB L2 spherical-harmonic **radiance** coefficients, in standard Three SphericalHarmonics3 order. Flatten cells with X fastest, then Y, then Z. Valid dimensions are 1–8 per axis, at most 512 cells per grid; up to 4 grids per world, each metadata range bounded and coefficients finite (-32..32). The engine stores a seven-subvolume packed RGBA half-float 3D atlas with padded Z slices; max payload is 35,840 bytes per atlas (8×8×70×8). Grid size is in metres. Avoid placing a coarse grid across thick walls: this is interpolated diffuse lighting with no real-time occlusion solver. Assign higher priority to a smaller overlapping room volume. These coefficients supplement existing environment illumination and direct lights; account for that in a bake so energy is not counted twice. For purely baked fill turn down ambient and environment.

## Lightmaps for static geometry

Use an offline baked irradiance texture and a dedicated non-overlapping UV channel. `world.lighting.applyLightmap(mesh, texture, {channel:1, intensity:1})` validates that UV1 exists and clones the standard/physical material and texture view so other meshes using the original remain unchanged. Channels 0–3 supported. Texture source stays caller-owned; `clearLightmap(mesh)` restores the material if still installed. Max 128 registered meshes; dispose/detach when no longer needed. The baked image must represent lighting, not base color. Author its color-space metadata appropriately and account only for indirect light if realtime direct sun remains.

## Evidence and limitations

`world.lighting.stats()` reports whether configured, preset, shadow cascades/size/distance, active reflection-zone ID, count of baked grids/lightmaps. Resource disposal releases rig-owned textures/maps and lightmap clones, not user-supplied environment/lightmap sources. Graphics settings only affect shadow sampling/cost, not the art identity. Browser tests check actual WebGL pixels and allocation; CPU tests check projection, atlas packing, quality caps, shader input ownership, and zone hysteresis. This is not an automatic dynamic global-illumination baker, physically based atmospheric simulation, native console implementation, or raytraced renderer.

## Small offline/static authoring bake

For quickly authored facilities and modular rooms that do not yet have an external bake, the engine includes a deterministic authoring-only helper. Supply opaque static boxes (not the entire mesh scene). This produces the same real, spatially interpolated SH grid above, with approximate sky visibility and optional single-surface diffuse color bounce.

```js
// Use at creation/setup before the first simulation step, never in update().
const {grid, diagnostics} = world.lighting.bakeStatic({
  at:[0,1.8,0], size:[12,3,8], resolution:[4,2,2],
  sky:[.65,.75,1.0], ground:[.12,.10,.08], // linear radiance, not sRGB
  samples:64, bounce:.65,
  proxies:[
    {min:[-6,2.9,-4], max:[0,3.2,4], albedo:[.45,.40,.36]},
    {min:[-6,0,-4], max:[-5.7,3,4], albedo:[.28,.35,.40]},
  ],
});
```

The convenience method refuses to bake once simulation time has started. The standalone `bakeStaticIrradiance(options)` export in `engine/static-irradiance.js` is useful offline: serialize its `at,size,resolution,coefficients` and load through `world.lighting.bakedIrradiance`; repeated inputs are identical. Limit: 64 cells, 64 AABB proxies, 16–128 equal-solid-angle directions per cell, 0.1–5000 metre maximum ray reach (default capped at 250 m), linear sky/ground RGB in 0–3, diffuse albedo 0–1 and bounce 0–1. Cells inside opaque proxies receive zero coefficients. Diagnostics report probe, sample, and proxy counts, blocked directions and inside-solid probes. Explicit proxy dimensions and distances must match scene metres.

This approximate bake integrates an analytic sky/ground radiance along deterministic sphere samples. Opaque box intersections block the environment; an optional single outward visibility sample estimates the intercepted box face's diffuse response. It is **not** a full mesh raytracer, BVH, direct-sun shadow baker, light-transport solver, multi-bounce GI or dynamic lighting update. It intentionally cannot model thin glass, arbitrary mesh interiors, moving geometry or accurate indirect shadows. Use detailed external bakes for final assets; use this helper for quick, bounded room lighting then inspect the result and adjust proxies. Keep the configured direct sun separate and reduce the existing ambient/environment intensity to avoid duplicate diffuse energy.
