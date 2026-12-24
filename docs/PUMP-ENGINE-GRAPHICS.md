# Pump Engine graphics upgrade

This release improves the real production browser renderer and the art toolbox Genie uses, rather than just changing the website. It keeps the existing Three.js runtime, authored game rules, sandbox, input, multiplayer protocol and saved revisions.

## Visual quality controls

Studio and the published player provide **Graphics quality** (Auto, Performance, Balanced, High). This is a browser-local preference, separate from the game revision, game save, room or account. Changing it sends a renderer-only update to the already running frame, not a restart; new frames and draft handoffs receive the same preference. Auto starts from capability heuristics and adjusts on sustained frame pressure. Fixed choices are still bounded in resolution.

| Tier | Drawing buffer budget | Shadow budget | Authored bloom |
|---|---|---|---|
| Performance | Up to 1x DPR / about 1 megapixel | Off | Off |
| Balanced | Up to 1.5x DPR / about 2.36 megapixels | Budgeted kit shadow maps | Supported |
| High | Up to 2x DPR / about 5.24 megapixels | Finer kit shadow maps | Supported, with additional anti-aliasing for the offscreen path |

Caps apply to the drawing buffer and quality-controlled kit shadows, not user-supplied texture dimensions. A staging iframe keeps a reduced drawing buffer while the current game is still running. These settings are local presentation hints only, never sources of game authority or score. No frame-rate guarantee is implied.

## Building richer scenes

- Use `world.graphics.configure({ quality: 'auto', exposure: 1 })` for authored exposure and a quality preference. Keep scenes readable without bloom or dynamic shadows. Do not override a player's choice.
- Use `world.surfaces.material` for seven reusable PBR surface families, including stone, wood, ceramic, brushed and painted metal, rubber and cloth. Small, tileable procedural micro-normal maps add surface detail without remote assets. `world.surfaces.environment` can install a cached low-cost reflection probe; it is not ray tracing or real-time global illumination.
- Existing kit scenery receives more visually coherent sky/atmosphere, terrain grain and vertex ambient depth while retaining its authored collisions and recognizable stylized design. Sky geometry follows the camera and resources are managed locally.
- `world.fx` supports richer mask-based particles, new embers and mist varieties, water highlights, pooled impact accents and bounded motion trails. Effects are bounded and adapt to reduced motion and quality. They are decorative, not gameplay.
- Starting worlds demonstrate whole-scene art direction: a flowering meadow with depth and open traversal, a carved celestial arena with readable objectives, and an armored giant encounter with more authored visual detail and batch geometry. The starter gameplay and controls are unchanged.

See [engine API](../engine/API.md) for available options and examples. This uses procedural art and existing assets; it does not introduce a paid rendering, image or asset dependency.

## Verification

Run the focused graphics and engine tests, typecheck, and production build. Browser tests use actual rendered frames and matched fixture screenshots, not artwork mockups. GPU performance varies by device; software-rendered browser measurements are useful for regressions, not a physical-device certification. Keep the local quality choice available for creators and players.

An author should still verify normal gameplay, mobile HUD readability, accessible cues without color or glow alone, visual continuity on code handoff, and budgeted render cost in the intended target environment.

For a matched-frame visual check, run the benchmark from a checkout with dependencies installed and a working Chromium binary:

```sh
node bench/graphics-scenes.mjs /path/to/old-checkout /tmp/graphics-before baseline
node bench/graphics-scenes.mjs . /tmp/graphics-after candidate
node bench/graphics-report.mjs /tmp/graphics-before /tmp/graphics-after
```

The comparison pins the camera, seeded randomness and simulation step to match scene state. It reports drawing work and wall-clock samples, not a synthetic graphics quality score.
