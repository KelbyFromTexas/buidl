# Indoor practical lighting

A room should read as a place whose lamps actually illuminate the surfaces around them. Interior lighting is an opt-in, world-local layer for grounded industrial or other 3D interiors. It uses existing PBR materials, a modest prefiltered room environment, diffuse ceiling/floor fill, and a small real shadow-casting spotlight pool. It does not replace existing outdoor or stylized lighting.

```js
export function setup(world) {
  world.graphics.configure({ preserveArt: true });
  world.interiorLighting.configure({
    preset: 'facility',
    ambient: 0.36,        // minimum useful diffuse fill, not a second sun
    fog: 0.012,           // density per meter; zero disables the module's fog
    fogColor: 0x293339,
    exposure: 1,
  });
  const lamp = world.interiorLighting.fixture({
    at: [0, 2.9, 0],     // meters, near the actual ceiling light
    direction: [0, -1, 0],
    style: 'fluorescent', // cool work light; warm and emergency also available
    range: 10,            // meters
    intensity: 24,       // spotlight candela in engine world units
    shadow: true,
  });
  // For a fixture already built into an authored model, set visible:false:
  world.interiorLighting.fixture({
    at: [5, 2.85, 0], style: 'warm', visible: false,
  });
  // Use explicit game state to drive power if desired:
  // world.interiorLighting.setPower(lamp, false);
}
```

## Design and constraints

- Configure the module only for interiors intended to use it. Use real ceiling and doorway geometry, appropriate material roughness/metalness, and leave a playable path and visible exit or objective. Avoid stacking arbitrary global lights on top of this preset.
- The default three practical styles have paired visible fixture meshes and light colors. `visible:false` skips fixture meshes for a model that already contains a lamp. Custom numeric light color is accepted for external fixtures only; built-in meshes retain the matching style palette. `angle` sets the half-cone angle in radians. `powered:false` starts a lamp off. `setPower(fixture, boolean)` toggles the visual and its emitted light. There is no animated flicker, on any device or reduced-motion setting.
- Configure accepts `sky` and `ground` numeric colors for hemisphere fill, and `probe:false` to omit the facility probe when another deliberate lighting environment is already configured. Exposure, distance, intensity, ambient and density are bounded.
- Up to 96 registered practicals. Camera-nearest eligible lamps share a pool of four SpotLights, recalculated on a bounded cadence or camera/quality change. Selection is stable when two fixtures are almost equally distant. With `preserveArt:true`, all tiers keep the same four-light budget and the same fill, fog, exposure and colors; only shadow detail changes. Older default quality mode selects at most 2/3/4 lamps on low/balanced/high. Only one shadow map is allocated (512, 768, or 1024 square according to tier). On a standard low setting with shadows disabled, direct lights and indirect fill remain visible.
- Interior lights are renderer-local and camera-dependent. They are not proof that an object is hidden in multiplayer, nor are they a game-state or scoring mechanic. If a game has power switches, alarms, or objectives, synchronize those game rules separately and set the lamp power from the agreed state. For a competitive simulation, do not gate hit detection or visibility on which local spotlight is drawn.
- Fixture geometry and housing/emitter materials are shared by style. `remove(fixture)` unregisters a light and its meshes; detached objects are also pruned during updates. `dispose()` removes owned scene objects, releases shared resources and light shadow maps, and restores the prior fog/environment/exposure when those settings are still owned by the module. World/client lifecycle integration steps after camera placement, including a staged handoff preview; ordinary games never allocate an interior-lighting group unless they opt in.

## Verification

The headless tests exercise opt-in, camera-based selection, power and removal, finite limits, stable reduced-motion behavior, direct-light budgets, shared geometry, and only-owned resource disposal. The browser test uses a genuine 160×112 WebGL render of a small corridor and compares high, art-preserving low, and powered-off lighting with framebuffer measurements. It verifies real allocated shadow maps, stable composition through tier changes, visible response to power, and remaining usable indirect fill. This is render evidence for the lighting layer, not a certification of appearance or performance on every device.
