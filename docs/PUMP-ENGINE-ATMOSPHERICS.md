# Physical atmosphere and dielectric water (opt-in)

Use these effects for outdoor worlds where natural light, haze, sky and bodies of water support the art direction. They are not automatically applied to existing games, and do not change gameplay, collision, the existing kit, authored lights or environment probes. Choose this sky or the existing `world.kit.sky()` rather than layering both: the kit also creates decorative sun/cloud objects and its own lights.

```js
// setup(world), after deciding on outdoor art direction:
world.atmospherics.configure({
  sunElevation: 24, sunAzimuth: 125, turbidity: 2,
  cloudCover: .55, wind: .015,
  fogDensity: .006, fogHeight: 34, fogBase: 0,
  fogColor: 0xb3c6d1,
});
const lake = world.atmospherics.water({
  at: [0, 1.5, -50], width: 120, length: 170,
  color: 0x285460, roughness: .24, ripple: .32, depth: 4,
});
// An explicitly selected standard material can receive height-aware haze.
world.atmospherics.fogMaterial(buildingMaterial);
// Optional local precipitation; independent of the sky and fog.
world.atmospherics.precipitation({type: 'rain', intensity: .6, wind: [1, -.4]});
```

- **Sky:** one camera-following analytic gradient with optical-path and Rayleigh wavelength terms, anisotropic aerosol scattering, a sun disk, dusk and a single procedural 2D cloud layer. No sky capture, volumetric cloud raymarch or multiple atmospheric shell simulation. Direction is X = sin(azimuth) × cos(elevation), Y = sin(elevation), Z = cos(azimuth) × cos(elevation), degrees. Match your *own* outdoor key light to that direction; this API never changes authored lights. Use the same sky and authored color palette across device tiers.
- **Weather:** author cloud cover from 0 to 1 and a bounded cyclic cloud drift (`wind`, -0.2 to 0.2 radians/sec). Turbidity is a dimensionless aerosol/art-direction parameter, 1–12, not a measured meteorological value. This is visual cloud cover and haze. For rain or snow, call `precipitation({type:'rain'|'snow', intensity, wind:[x,z], color})`: one 36×24×36 world-unit box wraps deterministic particles around the viewing camera. Rain uses depth-tested lines; snow uses soft points. Intensity is 0–1, horizontal wind is clamped to ±8 units/sec. Choose `type:'none'` or intensity 0 to release the volume. Reduced motion hides precipitation. Rain/snow do not simulate ground impacts, wetness, shelter, collisions, accumulation, or gameplay visibility. Explicitly turn it off when entering indoor zones; it is a camera-local visual, not roof detection.
- **Fog:** enabling the atmosphere installs a Three.js distance `FogExp2`. Calling `fogMaterial` adds a bounded exponential-height estimate to a selected built-in material, using the average exponential density along the camera–surface segment. Ordinary materials retain distance fog. `fogBase` and `fogHeight` control the vertical density profile; density is local artistic extinction, 0–0.2. Materials can retain existing shader extensions if the standard fog chunks remain present. Avoid shared materials across different world instances with different fog. Custom ShaderMaterials are not patched. `unpatch(material)` removes the extension.
- **Water:** opaque single-sided plane with an analytic sky reflection, wave-normal ripples, Schlick Fresnel for water IOR ≈1.333, bounded roughness and GGX-inspired sun glint, and color-dependent Beer–Lambert attenuation through a configurable approximate depth. The water color is the deep scattering tint. No planar reflections of real objects, refraction of the scene, shoreline foam, waves that physically move vertices or underwater rendering. Do not use the visual plane as a collider; author swimming, buoyancy or hazards separately. The plane should remain horizontal. Width/length are 1–100,000 world units; depth is .1–50; roughness .08–.9; ripple 0–1.
- **Adaptive rendering:** 2/3/4 cloud noise octaves and 2/3/4 ripple waves on low/balanced/high tiers, and at most 160/360/720 local rain/snow particles respectively. No extra targets, no map-wide precipitation allocation. Distance-filter fine ripples. No visual random draws, no wall clock: drift and ripples use absolute `world.time`; reduced motion freezes at the current visual time. This is local presentation, not a synchronized weather state machine. If weather affects a multiplayer game, share authoritative *gameplay* state first and derive visual settings on each client.
- **Resource lifecycle:** at most 24 water planes and 128 explicitly patched materials per world. `removeWater(lake)` disposes the plane. `disable()` removes the atmospheric sky, restores its previous legacy sky visibility and previous fog if the atmosphere still owns them, but leaves water and independently configured precipitation in place. `dispose()` removes precipitation and water and unpatches materials; safe to call twice. A subsequent explicit author fog assignment is not overwritten by teardown. `stats()` reports actual active sky, water count, patched-material count, cloud octaves, atmosphere fog ownership, precipitation type and active particle count.

## Verification

```sh
node --test test/atmospherics.test.ts
GENIE_CHROME_PATH=/path/to/chromium node --test test/atmospherics-browser.test.ts
```

The browser test draws the shaders on real WebGL and reads pixels: day and dusk differ, changing cloud cover alters the sky, ripples change predictably with time, reduced motion holds the same image, low tier remains visually similar, rain and snow change rendered pixels, reduced motion suppresses precipitation, and a near-ground material receives substantially more haze than one high above the fog base. It also asserts no shader compilation errors and no WebGL errors. Optionally set `PUMP_ATMOSPHERE_PREVIEW=/tmp/atmosphere.png` to retain its rendered water preview. A software-rendered Chromium pass is a functional graphics check, not a mobile hardware FPS benchmark.
