# WebGPU master plan

Thirty items, done one at a time in this order on branch `webgpu-plan`. An item is done when it is built, tested and committed.
Each entry records what was measured and what it does not do. Nothing here is live until the owner approves a release.
Milestone before any roll-out to every game: one playable underground facility at a measured frame rate.

## Progress

- [x] 1. A shared scene/material contract so games survive renderer changes
- [x] 2. Port all legacy shaders to TSL/WGSL (terrain, water, fog, grass)
- [x] 3. A render graph that schedules GPU passes and reuses memory
- [ ] 4. Pipeline caching, asynchronous compilation, prewarming
- [ ] 5. Device-loss recovery and a tested legacy fallback
- [ ] 6. Clustered lighting
- [ ] 7. Cached cascaded soft shadows, shared shadow atlas
- [ ] 8. Ambient occlusion, baked probe volumes, screen-space GI
- [ ] 9. Screen-space reflections with probe fallback; volumetric atmosphere
- [ ] 10. TAA, motion vectors, dynamic-resolution upscaling
- [ ] 11. GPU frustum and occlusion culling
- [ ] 12. GPU-driven instancing and indirect draws
- [ ] 13. Meshlets and hierarchical LOD
- [ ] 14. Predictive streaming, floating origin, prioritized chunks
- [ ] 15. GPU vegetation, particles, placement, scalable terrain
- [ ] 16. glTF/GLB validation, scale, pivots, collision, rig checks
- [ ] 17. Mesh compression, KTX2, progressive streaming
- [ ] 18. PBR library, buildings, interiors, nature kits
- [ ] 19. Retargeting, motion warping, IK, GPU skinning
- [ ] 20. Art-direction presets
- [ ] 21. Desktop, integrated and mobile profiles
- [ ] 22. Worker decoding, measured WebAssembly
- [ ] 23. GPU/CPU profiler, per-pass timing, memory
- [ ] 24. Adaptive quality: 60 FPS desktop, 30 FPS low tier
- [ ] 25. Long-session stability, load tests, real-device certification
- [ ] 26. WebGPU-aware generation knowledge, compatibility checks
- [ ] 27. Automatic scene optimization, budgeted asset selection
- [ ] 28. Visual playtest agent
- [ ] 29. Benchmark suite: forest, facility, city, platformer, crowd
- [ ] 30. Release gate

## Evidence

### 1. Shared material contract
- `engine/materials.js` is one table of named effects with a WebGL recipe; `RECIPES` in `engine/webgpu.js` holds the WebGPU one.
  All the engine's own shaders (outline, animal, sway, ground, sky, halo, particles) go through it. A test fails if either side lacks a recipe.
- Games get `world.materials.effect` (wave, wind, rim, dissolve; they combine) and `world.materials.check()`.
- Measured in Chrome on the owner's PC: the same scene in both renderers differs by 0.11 of 255 per channel on average, 0.08% of pixels clearly.
- Full suite: 987 of 987 and 59 of 59.
- Limits: games that already carry their own GLSL are not translated; they stay on WebGL. Shadows of waving or dissolving surfaces keep the plain shape.

### 2. Every engine shader in TSL
- Water waves moved from the CPU to the graphics card in both renderers. Before: 16 µs of work and 58 KB uploaded, 20 times a second per lake. Now: none.
- New `realistic: true` water: ripples, gloss and the sky's colour at low angles.
- Fixed on WebGPU: grass and flowers swayed by a different pattern than on WebGL; smoke and other particles took their fog from the emitter's position, not their own.
- Checked by picture, WebGL against WebGPU, with time held still: hills, trees, grass, flowers, pond, two waters and smoke, in range fog (mean difference 0.54 of 255, 0.12% of pixels clearly different) and density fog (0.56, 0.09%). Realistic water up close: 0.07.
- The large streamed terrain uses a plain standard material and needed no port. No engine shader is left outside the contract, except the forming clip, which has its own pair.
- Full suite: 987 of 987 and 60 of 60.
- Limits: water does not reflect objects (item 9), show depth or make foam at the shore. Swimmers and boats use the flat water level, not the wave height, as before.

### 3. Render graph
- `engine/render-graph.js`: each pass says what it reads and writes. The plan drops unused passes, orders the rest, shares textures whose
  lifetimes do not overlap, keeps last frame's picture where a pass asks for it (`x@last`), and can run a pass every n-th frame.
  Checked on 200 random graphs: no pass ever reads a texture that was drawn over.
- `engine/passes.js`: the glow is its first user (14 passes), replacing Three's BloomNode. Textures are reused when quality changes.
- **Bug found in the live release (`eba2dce`)**: glow on WebGPU had one third of WebGL's strength. Fixed here: mean difference 22.8 → 0.56 of 255.
- Memory: 13 pictures in 12 textures, 8.46 MB instead of 8.72 MB at 480×270. The glow chain has a different size at each level, so sharing
  saves only 3% now; it matters more once items 8 to 10 add full-size passes.
- Full suite: 1052 of 1052. (12 chain tests skipped at first because the Linux VM was asleep; run again, all passed.)
- Limits: only the WebGPU renderer uses the graph; WebGL keeps Three's composer. Shadow maps are still scheduled by Three, not the graph.
  No pass uses `every` or `@last` yet.
