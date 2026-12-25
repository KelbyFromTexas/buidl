# WebGPU master plan

Thirty items, done one at a time in this order on branch `webgpu-plan`. An item is done when it is built, tested and committed.
Each entry records what was measured and what it does not do. Nothing here is live until the owner approves a release.
Milestone before any roll-out to every game: one playable underground facility at a measured frame rate.

## Progress

- [x] 1. A shared scene/material contract so games survive renderer changes
- [x] 2. Port all legacy shaders to TSL/WGSL (terrain, water, fog, grass)
- [x] 3. A render graph that schedules GPU passes and reuses memory
- [x] 4. Pipeline caching, asynchronous compilation, prewarming
- [x] 5. Device-loss recovery and a tested legacy fallback
- [x] 6. Clustered lighting
- [x] 7. Cached cascaded soft shadows, shared shadow atlas
- [x] 8. Ambient occlusion, baked probe volumes, screen-space GI
- [x] 9. Screen-space reflections with probe fallback; volumetric atmosphere
- [x] 10. TAA, motion vectors, dynamic-resolution upscaling
- [x] 11. GPU frustum and occlusion culling
- [x] 12. GPU-driven instancing and indirect draws
- [x] 13. Meshlets and hierarchical LOD
- [x] 14. Predictive streaming, floating origin, prioritized chunks
- [x] 15. GPU vegetation, particles, placement, scalable terrain
- [x] 16. glTF/GLB validation, scale, pivots, collision, rig checks
- [x] 17. Mesh compression, KTX2, progressive streaming
- [x] 18. PBR library, buildings, interiors, nature kits
- [x] 19. Retargeting, motion warping, IK, GPU skinning
- [x] 20. Art-direction presets
- [x] 21. Desktop, integrated and mobile profiles
- [x] 22. Worker decoding, measured WebAssembly
- [x] 23. GPU/CPU profiler, per-pass timing, memory
- [x] 24. Adaptive quality: 60 FPS desktop, 30 FPS low tier
- [~] 25. Long-session stability, load tests, real-device certification (done on this PC; real phones need the owner)
- [x] 26. WebGPU-aware generation knowledge, compatibility checks
- [x] 27. Automatic scene optimization, budgeted asset selection
- [x] 28. Visual playtest agent
- [x] 29. Benchmark suite: forest, facility, city, platformer, crowd
- [x] 30. Release gate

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

Items 1 to 3 went live on 2026-12-24 as `6dba581`, with the owner's approval.

### 4. Shader preparation
- New things in a running game get their shaders in the background and appear when those are ready. At most 8 ms of script a frame goes into this.
  Things that were already drawn never disappear. Glow is fully prepared before it is switched on, also when a game starts with it.
- `status.shaders` counts what a running game had to wait for (`late`); a test keeps it at 0 for new things and for glow.
- Longest frame after each event, high quality, shader disk cache off, owner's PC (17 ms = no frame lost):

  | Event | WebGL | WebGPU before | WebGPU now |
  |---|---|---|---|
  | animal | 33-34 ms | 50-67 | 17 |
  | glass | 117-133 | 100-150 | 17 |
  | textured surface | 50 | 50-100 | 17 |
  | rim and dissolve effect | 50-67 | 33-83 | 17 |
  | realistic water | 50-83 | 67-133 | 17 |
  | glow switched on (measured alone) | 734 | not measured alone | 33 |
  | a new light | 384-834 | 484-701 | **still 484-1218** |

- Three has no store for compiled WebGPU shaders that a page could fill itself; the browser keeps its own between visits.
- Full suite: 1053 of 1053, none skipped.
- Limits: **adding or removing a light still stops the game**, because the number of lights is part of every shader; item 6 removes the cause.
  A new thing may appear a few frames late the first time. This reaches into Three's private parts (`_pipelines`, `_renderContexts`), so a new
  version of Three has to pass the test; if the parts are missing it falls back to the old way. WebGL is unchanged.

### 5. When the graphics card stops
- Before: a lost device or context was reported as an error in the game, and the picture stayed dead.
- Now the running game goes on and only the renderer is made again: score, positions and things in the world stay. WebGPU opens a new device
  (up to four tries); for WebGL the engine waits up to ten seconds for the browser to give the context back.
- If WebGPU does not come back, or stops three times within a minute, the page opens the game again with WebGL, and keeps to WebGL until the page is
  reloaded. The player keeps the same seat and place, in a published game and in a studio draft. If WebGL fails too, the page says so and offers "Try again".
- Tested by really ending Chrome's graphics process (`test/graphics-loss-browser.test.ts`), high quality, owner's PC:

  | Case | Drawing again after | Picture before and after |
  |---|---|---|
  | WebGPU | 1.3-1.8 s | identical (difference 0) |
  | WebGPU with glow | 1.4-1.9 s | identical |
  | WebGL | 1.6-1.9 s | identical |
  | WebGPU refuses to come back, published game and draft | opened again with WebGL | same player id, same place (17, -13) |
  | Three crashes in a row | gives up once, one message | - |

- Full suite: 1059 tests, 1056 passed in one run. The other three (`handoff-room`, `launch-page`, `creator-browser`) ran out of time while other
  test suites kept this PC's processor at 100%; each passed when run again by itself. The first run with everything passing came with item 6 (1060 of 1060).
- Limits: opening the game again starts its script again, so what a game neither saves nor shares with the room is lost in that case only.
  A crashed graphics process was tested; a driver update, sleep, and a phone taking memory back were not. The asset preview, the Forge and the front page's 3D room
  draw with their own renderers and do not have this.

### 6. Many local lights
- WebGPU: point and spot lights without shadows are sorted by the graphics card into a grid (64-pixel tiles, 24 depth slices, 48 lights a cell, 512 in a
  scene), and a pixel looks only at its own cell. Built on Three's clustered lighting, changed so that it works for the game's scene only, rests
  while a game has no such lights, and has room for the whole screen from the start (growing later would build every shader again).
- WebGL: a game may have as many; the 16 point and 8 spot lights that matter most to the view are drawn, and the shaders stay the same while they change.
- The stall of item 4 is gone. Longest frame after a new light in the scene of item 4: WebGPU 484-1218 ms → **17 ms** (no frame lost); WebGL still 300 ms.
- Test scene, 1600x900, high quality, owner's PC (RX 7600), no frame limit:

  | Local lights | WebGPU, Three's default | WebGPU now | WebGL now |
  |---|---|---|---|
  | 0 | 0.35 ms a frame | 0.35 | 0.25 |
  | 8 | 0.36 | 0.44 | 0.20 |
  | 24 | 0.69 | 0.44 | 0.50 |
  | 120 | not measured | 0.59 | 0.49 (24 drawn) |
  | longest frame after adding one | 15-51 ms | 1 ms | 5-165 ms |

- WebGL and WebGPU picture with 20 lights: mean difference 0.05 of 255 (`test/lights-browser.test.ts`).
- Full suite: 1060 of 1060, none skipped.
- Limits: below about 10 lights the grid costs slightly more than it saves. Lights that cast shadows, and sun, sky and ambient lights, are still part of the shaders;
  adding one of those can still stop the game (item 7). In WebGL a light can pop in or out where more than 16 + 8 are in view, and adding one below that number
  still builds shaders. More than 48 lights on one spot leaves some out. Not measured on a slow or built-in graphics card.

### 7. Shadows
- WebGPU, the sun of `kit.sky`: three nested maps around the viewer instead of one. They reach 24, 72 and 260 m across (was 64 m), with 1.2, 3.5 and
  25 cm a pixel at high quality (was 3.1 cm), and blend into each other. At high quality the edge gets softer with the distance to what casts it.
- A map is drawn again only if its box moved, something in it changed, or something in it moves in a way only the graphics card knows (animals, skinned
  figures). The middle map is looked at every 2nd frame, the far one every 8th; every map is renewed after about 60 frames.
- WebGPU, spot lights with a shadow: the nearest 8 share one texture of 512 x 512 x 8 (8 MB), read through the light grid of item 6. At most two known lamps are drawn
  again in a frame.
- Test wood (220 trees, 6 cows), 1600x900, high quality, owner's PC, no frame limit. Two runs of the new code; other programs were running, so differences
  below about 20% say little:

  | | WebGL | WebGPU before | WebGPU now |
  |---|---|---|---|
  | standing still, cows moving | 2.0 ms a frame | 3.4 | 3.6, 3.6 |
  | walking | 2.0 | 3.3 | 3.8, 2.7 |
  | longest frame after adding a lamp with a shadow | 338 ms | 120 | 20, 7 |

  1.6 maps a frame are drawn on average, not 3. A scene in which nothing moves draws at most 3 maps in 50 frames.
- Against WebGL near by: mean difference 0.29 of 255 for the sun, 0.02 for lamps (`test/shadows-browser.test.ts`).
- Found and fixed on the way: changing the quality of a running game used a shadow map that was already gone, for as long as the quality stayed. Never live; a test covers it.
- Full suite: 1065 of 1065, none skipped.
- Limits: WebGL keeps its one map. A game's own sun, and point lights with a shadow, work as before: one map (or six sides), and adding one still builds shaders.
  The 9th and further lamps have no shadow. A shape changed without telling Three shows in its shadow up to a second late. Wide soft edges have a fine
  grain until item 10. The three sun maps take 36 MB at high quality instead of 16 MB. WebGPU is still slower than WebGL in this wood.

### 8. Indirect light
All three parts are asked for by a game and are WebGPU only; a game that does not ask looks and costs the same as before.
- `fx.post({ occlusion })`: darker corners and contact points. `fx.post({ bounce })`: lit things lend their colour to what is near. One pass at half the
  size of the screen finds both (`engine/ambient.js`, 32 directions as bits), two even it out, and the finishing pass lays it over surface by surface.
  Without glow, materials keep finishing their own colours, so the sky and flat-coloured things look as they did.
- `fx.probes({ at, size, spacing })`: baked light that has bounced twice (`engine/probes.js`, on Three's LightProbeGrid). It holds bounced light only, so it
  adds to a game's fill light instead of doubling it. All powered fixtures of `interiorLighting` take part, not only the 2 to 4 near the viewer.
- Test room, 8 x 4 x 10 m, 320 points: baked in 1.3 s while the game ran, longest frame 18 ms, no shader waited for. Ceiling from 0,0,0 to 53,38,20.
  The underground facility, 1458 points: works; its slowest bake step was 23 ms, after which the first step was made 8 times smaller (not measured again).
- Cost of the screen effects, test wood, 1600x900, owner's PC, no frame limit, two runs, ms a frame: nothing 1.9 / 1.7, glow 2.4 / 2.1,
  occlusion 2.1 / 2.2, occlusion and bounce 2.1 / 2.0, all three 2.6 / 2.8. The running cost of probes was not measured.
- Found and fixed on the way: a black strip at the left edge of the screen; bakes that went on using the lamps of the first bake.
- Tests: `test/ambient.test.ts`, `test/ambient-browser.test.ts` (corners, open floor and sky, colour of both walls, lamps out and baked again, quality
  changes, a graphics crash). Full suite: 1073 of 1073, none skipped.
- Limits: nothing in WebGL or at low quality for the screen effects; WebGL has no probes either. What is not on the screen lends no colour, except through probes. The tint
  of a surface is guessed from its lit colour. See-through things get the shading of what is behind them. Lamps light through walls while baking, as they do in the
  game without shadows. Moving things take light from probes but do not change it. `fx.probes` first called in a running game may stall it once.
  No starting world uses these yet.

### 9. Reflections and light in the air
Asked for by a game, WebGPU only, not at low quality.
- `fx.post({ reflect })` (`engine/mirror.js`): rays through the picture at half its size. Opaque materials leave how shiny they are in the alpha of the
  scene's picture, which nothing else used, so no further texture is needed; `fx.water` marks itself with its blending. Where a ray
  finds nothing, the material's own reflection of the environment (`surfaces.environment`) stays.
- `fx.post({ haze, hazeTop })` (`engine/air.js`): 16 steps from the eye to each second pixel, lit by the sun and the nearest 8 lamps. It reads the shadow maps of
  item 7, so a thing that stands in a beam cuts it off.
- Measured in `test/mirror-air-browser.test.ts`, brightness of 255: wall in a polished floor +73, in a dull floor 0, in water +58; open beam +59, below a plate that
  hangs in it none; air in the shade of a wall 82, in the sun 97. Turned off, the picture is the same as before; WebGL is unchanged.
- Cost, test wood, 1600x900, owner's PC, no frame limit, two runs with other programs running, ms a frame: nothing 2.8 / 3.0, reflections 3.5 / 3.9,
  haze 3.4 / 3.6, everything of items 8 and 9 with glow 5.1 / 4.7. That wood has no water, polished floor or lamps, so scenes with those cost more.
- All effects together hold 39 MB of textures at 960x540.
- Found and fixed on the way: water did not mark itself; a bright line where dark things stood before the sky.
- Full suite: 1079 of 1079, none skipped.
- Limits: only what is on the screen is reflected. Bent surfaces keep their environment reflection only, and normal maps do not bend the reflections of floors. The
  fallback is one of the ready-made environments, not a picture taken in the game's own room. Point lights, and spot lights without a shadow, shine
  through walls in the haze. Rough edges of beams close to a lamp are visible at small sizes until item 10.

### 10. Frames added up, motion, and small pictures enlarged
WebGPU and perspective cameras only (`engine/time.js`). It runs in two cases: with any effect of items 8 and 9, and when the automatic quality draws small.
- The camera moves by a part of a pixel each frame and the frames are added up. Where a still point was a frame ago follows from its depth. Things that
  moved by themselves (at most 300) are drawn once more into a picture of how far they went. The history keeps each point's distance and whether it moved by
  itself, so nothing is left behind a thing that went away.
- Automatic quality on WebGPU now draws 85, 70, then 60% of the size and rebuilds the full size, before it lowers the quality. If 60% is not at least 7% faster than the full
  size, pixels were not the limit: it goes back to the full size and lowers the quality, and does not try sizes again until the window or setting changes.
- Mean difference from a picture of twice the size, of 255, 960x540, with occlusion and bounce, fence scene / wood: smoothing as before this item 0.319 / 0.745, added up 0.153 / 0.349,
  drawn at 60% 0.455 / 0.892. (Measured at sharpness 0.25 and 0.45; it is now 0.35 and 0.6, between values that measured the same or better.)
- Against plain drawing with four samples, without effects, it is not better: 0.098 plain, 0.101 to 0.111 added up. So games without effects keep the four samples.
- Cost, test wood, owner's PC, no frame limit, two runs, ms a frame:
  2560x1440: plain 2.2 / 2.4, drawn at 60% 2.7 / 2.8; all effects before 3.6 / 3.7, added up 3.5 / 3.5, at 60% 3.3 / 3.1.
  5120x2880: plain 2.1 / 2.3, at 60% 2.8 / 2.7; all effects before 4.8 / 4.8, added up 4.9 / 4.8, at 60% 3.6 / 3.9.
  So on this card drawing small only pays with effects on; without them it is slower. No weak card was available to measure where it is meant to help.
- `test/time-browser.test.ts`: closeness, size before quality, no trail (3 to 7 columns, 13 to 16 with the fix taken out), bending bodies, change-over while a game runs, size
  coming back. `test/graphics-preserve-art.test.ts`: the choice between size and quality.
- Found and fixed on the way: colours finished twice without effects; a running set of passes took on a size it was not made for; red trails and vanishing thin posts.
- Full suite, last run: 1086 of 1087, none skipped. The one, "the blocks have the colours of what is seen" (`test/forming.test.ts`), draws at random and falls below its own limit in 6 of 300 tries;
  this item does not touch its code, and it passed in the run before. In that run `creator-browser` ran out of time under load; it passed twice alone and in the last run.
- Limits: a still camera shimmers a little (0.02 to 0.13 of 255 between frames). Shadows of moving things trail for a few frames. Grass and other things bent in the shader, and the limbs
  of characters, have no motion of their own and are softer while they move. See-through things leave no distance and can smear. With a slow processor, the
  sizes are tried for about six seconds before the quality goes down. No phone or built-in graphics card has been tried.

### 11. The graphics card leaves out what cannot be seen
`engine/cull.js`, WebGPU only, by itself, for each `InstancedMesh` with at least 48 instances and 150,000 triangles in all.
- Before the main camera draws, a compute step tests each instance against the view and against a small picture (384 wide) of the 24 largest solid things, drawn from the same camera
  in the same frame. So nothing is a frame late after a turn. What passes goes into a second list, and the card draws that list (indirect draw).
- Shadows, light probes and other cameras still see every instance. The game's own mesh is not touched; a stand-in with the same material is drawn in its place, once its
  shaders are ready.
- Left to the ordinary way: see-through and bent things, several materials on one mesh, instances that move in most frames, `frustumCulled = false`.
- `test/cull-browser.test.ts` compares pictures with and without it from 9 views and with moved and hidden walls, glass, moved, recoloured and fewer instances, another
  material, glow, low quality, and swaying plants: no pixel differs noticeably. Also in the first frame after the camera jumps.
- Cost, owner's PC, 1600x900, no frame limit, settled, ms a frame, all instances / chosen: 5,000 of 1,536 triangles in the open 1.7 / 1.1, behind a wall 1.8 / 0.5;
  20,000 in the open 5.3 / 2.9, behind a wall 5.4 / 0.5. 200 instances (77,000 triangles): 0.4 / 0.5 to 0.7, a loss, hence the limit of 150,000.
- Most games made so far use few instances of this size, so they will see no difference. Item 12 brings repeated single things here.
- Found on the way: Three does not count such draws, so the game's own numbers fell; they are now reported as before, with every instance the game has. Right after the camera moves far, a
  thin strip of the farthest shadows (item 7) can take some frames to follow, with or without this.
- Full suite: 1090 of 1092, none skipped; the two were one wrong check in the new test (asking for plants behind the camera). Corrected, that file passes 7 of 7, twice.
- Limits: single things are still only tested against the view, by script. A gap between two large things that is narrower than one pixel of the small picture (5 pixels on a screen 1920 wide) can be missed. A
  new or shown again wall starts to hide things up to 30 frames later. No phone or built-in graphics card has been tried.

### 12. GPU-driven instancing and indirect draws

Equal things that a game places one by one (six or more; same geometry and material, or separate ones with the same content) are drawn together (`engine/flock.js`), for the picture and for shadow maps. Large groups go through the choosing by the card of item 11. The game's own objects are not touched.

- Milliseconds a frame at 1600x900 without a frame limit, apart / together: 1,000 crates sharing one shape 2.2-2.5 / 1.05; 1,000 crates with a shape and material each 3.4 / 1.4; a wood of 220 trees 1.95 / 1.55; 60 things that are all different 0.47-0.51 / 0.48-0.57 (no gain, at most a small loss).
- Draws: wood 314 to 87, colossus 149 to 108, mod-trail 84 to 40; the other starter games gain nothing.
- `test/flock-browser.test.ts` compares the picture with and without in 14 situations.
- Found on the way: a shadow map drawn while a new thing was not ready was kept for up to 60 frames without it. It is now drawn again in the next frame.
- Also found: in every frame in which a lamp's shadow map was drawn, the light grid was worked out from the lamp's place instead of the viewer's, so the light was wrong in that frame: once a second in a still scene, in every frame when something moved in the light. Release 6ee4bcc still has this. Fixed by giving Three's frame object back as it was after a map is drawn; a test looks at 60 frames one by one (brightness changes by 0.000, without the fix by 2.454).
- Limits: things that are see-through, skinned, morphing, mirrored, slanted by their parents, with an own drawing order, or with water or swaying effects are drawn by themselves as before. Comparing separate materials costs time: at most a small loss where nothing is equal. Measured on one PC with one graphics card.

### 13. Fewer triangles for what is small, and large models piece by piece
`engine/lod.js` and `engine/cull.js`, WebGPU only, by itself, for geometries of 1,500 to 1,500,000 triangles.
- A geometry is cut into pieces of 1,000 neighbouring triangles. Three pieces at a time are joined and made simpler inside, with their outer edge kept, up to eight times. All levels share the game's vertices; its objects are not touched.
- A level is used when its surface is at most 0.35 pixels off by the simplifier's own estimate. Single things get one level each, instances (and the groups of item 12) one of up to four levels each, chosen by the card.
- Within 2.5 radiuses of a mesh of 40,000 triangles or more, the card chooses piece by piece what is in view, not hidden, and how detailed. This is our own simple form of it, not Nanite: whole models stay in memory.
- The levels are made in the game's own thread (the sandbox allows no workers), about 2 ms a frame; single steps took up to 15 ms. Ready after 0.3 to 0.9 s in the scenes below, 2.7 s for 1.2 million triangles.
- Cost, owner's PC, 1600x900, no frame limit, ms a frame, without / with (each measured twice, a recording program was running): 60 models of 200,000 triangles 9.5 and 10.9 / 1.15 and 1.17;
  4,000 instances of 4,800 triangles 5.1 and 4.9 / 2.2 and 2.1; close to one of 1.2 million 1.11 and 1.06 / 1.03 and 1.01; mixed scene 0.94 and 0.88 / 0.89 and 0.92 (no gain);
  300 different boxes 1.66 and 1.71 / 1.75 and 2.04 (no gain, perhaps a small loss; earlier runs went both ways).
- `test/lod-browser.test.ts` compares the picture with and without: single things, 900 instances, a large mesh from outside, close by, inside and behind a wall, moved, edited, disposed, with glow, at low quality, bent bodies.
  Mean difference at most 0.37 of 255, at most 0.09% of pixels clearly different.
- Found on the way: a straight limb lost the rings at its joint, because they are not needed until it bends. Bodies with bones are now also judged in a pose in which every bone is turned. Choosing by pieces from far
  away cost more than it saved, hence only close by.
- Limits: see-through things get levels but not pieces. Flat shaded, wireframe, displaced, morphing, swaying and shader materials keep all their triangles, as does anything with `userData.whole = true`. A geometry that is edited
  more than a few times is left alone. The levels take more memory: about half as many index numbers again. Changes of level are not blended. Most games made so far use simple shapes and gain nothing. One PC with one graphics card.
- Full suite: the first run was stopped when the PC ran low on memory. Run again in parts, fewer at a time: 1462 of 1463, none skipped. The one, "the studio is only the game, a line to type on" (it waited for the
  "Yes, stop" button), passed twice alone; this item does not touch the studio.

### 14. Land that is ready before the player, and a steady picture far out
- `engine/large-world.js` (both renderers, for games that use `world.largeWorld`): from the way the player has made, the chunks needed about four seconds from now are made ahead, about 2 ms at a time.
  Missing chunks in view come before those behind the camera. Up to 48 finished chunks are kept ready, also those just passed. A jump across the map throws them all away, as before. Collision never depended on any of this.
- Props of regions: which far chunk is filled first now follows the way of the player; near ones still come first.
- 9 seconds of travel, processor slowed six times, before / now: at 60 m/s frames with a hole 34 / 0, longest frame 67 / 33 ms; at 150 m/s 113 / 12, longest frame 200 / 50 ms, frames drawn 283 / 531.
- `engine/origin.js` (WebGPU only): a floating origin for drawing. 25 km out the picture moved by 0, then by two millimetres, then by 0 again when the camera glided a millimetre at a time; WebGL never did this. Now every
  step moves it alike (0.183 to 0.188 of 255), also with effects, for single things, groups, instances and bodies with bones. Item 12's groups and item 10's motion are counted from nearby as well.
- Cost with 900 separate things: 3.5 to 4.3 ms a frame without, 4.2 to 4.9 with, in noisy runs: up to about 1 ms. Three's own switch for this (`highPrecision`) cost 3.5 to 12 ms more while the camera moved, so it is not used.
- Tests: `test/large-world-terrain.test.ts` (1,200 frames at 60 m/s without a hole, turning back, the same land in slices as at once, everything released), `test/far-browser.test.ts`.
- Limits: light, shadows and effects that ask for a place in the world still use the card's coarse numbers, 2 mm at 25 km. Above about 100 m/s holes at the far edge remain possible, and detail comes late. Models from the
  library are not loaded ahead, only sorted. Rigid bodies (`physics: true`) still do not work in large worlds. Measured on one PC.
- Full suite: 1301 non-browser, 22 chain and 144 browser tests pass, none skipped. The first run found that light probes had gone dark: they draw six directions at once, which the floating origin did not know; fixed, and all browser
  tests run again. One check in `test/ambient-browser.test.ts` failed once under heavier load because it waited a fixed 0.7 s for new shaders; it now waits for the effect.

### 15. Particles, grass and far land from the card
- Particles (`engine/particle-fx.js`, WebGPU): script writes a particle once, when it begins; the card works out its way from its age. With 8 emitters at the old limit, script a tick (20 a second) 0.124 to 0.156 ms before, 0.018 to 0.024 now;
  sent to the card 127 KB a tick before, 5 KB now. Nothing is simulated step by step, so no compute pass was needed. `many: true` allows up to 60,000 in one emitter and 120,000 in all; both at once showed no
  measurable cost here (0.47 ms a frame, the same as with the seven ordinary emitters).
- `kit.meadow()` (`engine/meadow.js`): a compute step chooses each frame where tufts stand around the camera, and an indirect draw shows them. Up to 160,000 places are looked at, 18,307 tufts drawn in the densest view tried. 0.96 ms a frame
  without a meadow, 0.91 and 0.92 with one (1280×720): below what can be measured on this card. Script describes the land nearby at most 1.5 ms a frame. Keeps off paths, water and buildings, also ones added later. WebGL gets ordinary grass.
- `largeWorld.build({ horizon })` (`engine/horizon.js`): rings of coarser grids, up to 8 km, computed on the card with the world's own formula. 12,675 points differ from the script's heights by at most 0.00003 m. 0.57 to 0.78 ms a frame without, 0.69 to 0.77 with.
  Off unless asked for. `kit.terrain` already has levels of detail from item 13.
- Tests: `test/meadow-browser.test.ts` (tufts on the ground and off everything built, the same tufts after moving, bare new paths, released when removed, WebGL; heights of the far land, no gap in the picture; particles seen, then gone; no shader made late).
- Found on the way: where coarse land lies above the finer land it meets, one looked in under its edge and saw sky; it dips there now.
- Limits: all of it is for the eye only. Tufts do not cast shadows and are not bent by players. Far land has no trees or props, casts no shadows, and needs fog set far away. Fine dark specks on the seams of large-world chunks
  were there before and still are. Particles follow a fixed path, so they do not collide. Existing games change only in how particles are drawn. Timed on one fast card; phones and built-in graphics not tried.
- Full suite: 1301 non-browser, 22 chain and 149 browser tests pass, none skipped.

### 16. Models are checked and measured when they come in
- `server/model-check.ts`: every `.glb` that enters a library is read in full. Refused with a reason: data cut off, triangles at corners that are not there, tangled parts, missing bones, numbers that are none, nothing to see, and small files that unpack into
  huge ones. Measured: size at rest (with all parts and bones in place), bones, the kind of skeleton (equal kinds can share animations), which way a person looks, whether it lies down, and notes such as a wrong unit, stray corners, a far pivot or too many surfaces.
- The genie gets these facts with the library list, and the owner sees size, skeleton and notes in the asset inspector. Models from before are measured when next used, at most 8 a wish, and stay usable whatever the result.
- `world.model` (both renderers): `solid: 'shape'` gives walls that follow the model, at most 32 boxes; `turn` and `up: 'z'` set a body straight; `pivot: 'file'` keeps the file's origin. A warning says when borrowed animations do not fit the skeleton.
- Evidence: 402 models found on this PC, 400 accepted; the other two use a compression that was refused before too. Slowest check: 0.47 s at first, about 0.2 s after a change (43,332 triangles in many parts). Walls for a 400,000-triangle model took 0.9 to 1.8 s at first, 0.12 s now.
- Tests: `test/model-check.test.ts` (measures, 16 kinds of broken files, memory, four ways of naming bones, walls of a crate, an arch, a table and a ball), `test/assets.test.ts` (walls in a real game: turned, moved, removed).
- Limits: nothing changes by itself in games that exist; the genie or the author has to ask for the new options. Which way a model looks is only known for people with named bones, and was tried on made-up skeletons, not checked by eye on real ones. Units are a
  note, not a correction. Walls are cut for the way the model stands when it is added and do not follow turning afterwards or animated bodies. Slanted walls become steps with small gaps, and openings narrower than about a fortieth of the model may close.
  The check runs on the server's main thread. Whether the genie makes good use of the facts was not tried, as that spends credit.
- Full suite: 1308 non-browser, 22 chain and 149 browser tests pass, none skipped.

### 17. Smaller models, smaller textures, and a rough model first
- `server/pack.ts`, `server/packed.ts`: beside each model the server keeps a copy for games: mesh compressed with meshopt, pictures at most 2048 wide and as WebP. Made once, in a worker thread, the first time a game asks; until then the game gets the file as it was given.
  That file is never changed, and downloads and the Forge still use it. Sizes in KB: two animated characters made here 6,631 to 910 and 8,736 to 1,399; three models of the engine's collection 870 to 460, 1,293 to 806, 729 to 491. Packing takes 0.4 to 2.2 s.
- A rough model of 14 to 46 KB (at most about 3,000 triangles, pictures 128 wide) stands in when the real one takes longer than 0.12 s. No walls, no animations and no `onLoad` before the real one. It leaves once every part of the real one is drawn.
- `world.model` fetches at most four files at once, the nearest to the player first.
- `engine/squeeze.js` (WebGPU): the card turns the textures of models into BC7 while loading: a quarter of the memory, 21.3 to 5.3 MB and 64 to 16 MB for the two characters. Picture differs by 0.175 of 255 from plain textures.
- Until the character is there, at 20 Mbit/s (simulated): 3.1 to 0.6 s and 4.1 to 0.9 s on WebGL, 3.2 to 0.7 s and 4.3 to 1.1 s on WebGPU. Given and packed model differ by 0.02 (a character at rest) and 0.298 (a tool box) of 255.
- KTX2 files are not used. Their usual decoder builds code at run time or runs in a worker, and the game sandbox allows neither. Compressing on the card gives the same saving of memory, and WebP is a small download. It does mean the work is done again on every load.
- New dependencies: `sharp` (pictures; comes with ready-made native parts for Windows and Linux) and `meshoptimizer` (was there already for types).
- Tests: `test/pack.test.ts` (same shape, every triangle, server answers and cache times, same picture, no frame without either model, texture memory, nearest first).
- Found on the way: the worker did not answer a second time, Three calls `onAfterRender` for things it left out, and simplifying smeared the pictures of rough models. All fixed.
- Found at the release: the processor of the rented server has no SSE4 or SIMD, so `sharp` does not run there. Shapes are still packed there, but pictures stay whole and models with pictures get no rough stand-in, so most of the saving above is missing on the site. With a newer processor type set for the server, raise `MADE_BY` in `server/packed.ts` to make the files again.
- Limits: BC7 is for desktop cards; phones keep plain textures. Bodies with bones, face shapes, or many small parts have no rough model. Pictures loaded with `world.texture` and the engine's own collection (`world.curated`) are not packed. Models that arrive already compressed are
  still refused. The first visitor of a new model gets the large file. The copies take disk space beside the originals. Not tried on the Linux server or on a real slow line.
- Full suite: 1308 non-browser, 22 chain and 153 browser tests pass, none skipped. After the last change to the renderer all browser tests and the asset, material and engine tests ran again.

### 18. Materials, buildings, rooms and nature
- `engine/outdoor-surfaces.js`: 21 more kinds for `world.surfaces.material` (37 in all): brick, plaster, roof tiles, asphalt, cobblestone, planks, floorboards, marble, carpet, bark, rock, soil, gravel, sand, snow, turf, leaf litter, gold, copper, chrome, glass.
  Colour, relief, roughness and shade are worked out together from one recipe, in true metres. Nothing is downloaded. 22 to 98 ms a kind, once, when first used; 0.75 MB of pictures each before smaller sizes.
- `engine/building-kit.js` (`world.building.build`): cottage, townhouse, office, warehouse. Real door and window openings, stairs, rooms (hall, living, kitchen, bedroom, study, office, storage) with furniture, roof, collisions. 2,700 to 25,300 triangles and 14 to 23 meshes each.
  Furniture is left out from about 45 m. Three real lights stand in for all lamps: those nearest to the player.
- `engine/nature-kit.js` (`world.nature.scatter`): oak, birch, pine, dead tree, bush, fern, rock, boulder, log, stump; three shapes each, a full and a light version, chosen by distance and quality; wind; solid trunks and stones. 500 trees: 1,393,000 triangles if all were full, 179,000 if all are light.
- Five buildings are made in 0.39 to 0.47 s and 1,400 plants in 0.34 s, materials included (before a game starts; during play it would be a stall).
- 1920 x 1080 on this PC (RX 7600), no frame limit, median time between frames: wood of 500 trees and 900 smaller things with sun shadows 1.9 to 2.5 ms on WebGPU and 0.9 to 1.1 on WebGL; street of five buildings 1.4 to 2.0 and 0.8 to 1.1. **WebGPU is the slower one here**: its culling and lighting steps cost more than they save in scenes this small.
- Both renderers show the same: street differs by 0.37, a kitchen by 0.28, the wood by 0.45 of 255 with the wind held still. No shader waited for.
- Tests: `test/building-nature.test.ts` (edges of tiles meet; every style and turn builds the same each time and cleans up; walking in by the door, not through a window, up two flights and off them; every room of six different houses can be reached; plants keep clear of houses), `test/building-nature-browser.test.ts` (both renderers).
- Limits: buildings turn by quarters only, need flat ground, and doors do not open or close. Stairs need 7 m of depth, otherwise only the ground floor is entered. Roofs of gabled houses stop at the ceiling: one cannot walk on the slope. Plants change version at once, which can be seen when looking for it.
  Plants keep their place on the ground at the time they are made. Shadow of leaves is hard-edged. Light from a lamp is not stopped by walls. The genie knows these from `engine/API.md`; whether it uses them well is not tested (that takes credit; item 26).
- Full suite: 1314 non-browser, 22 chain, 154 browser tests pass, none skipped. In the first full run 5 browser tests failed (4 because their list of files lacked the new one, 1 because the wind stood differently in the two pictures); those were put right and ran again alone.

### 19. Retargeting, motion warping, IK and GPU skinning
- **What**: `engine/motion.js`. Bones are recognised by name and by what hangs on what. `anim.retarget(clip, { from, to })` carries a clip to a body with other names, sizes, bone axes and resting pose; the hips move in proportion to the leg length. A model with two arms and legs can also play the engine's own movements of people (`play('dance')`). `anim.feet`, `anim.look` and `anim.reach` bend a body to the ground, a sight and a handle after its clip. `anim.warp` ends a jump or vault exactly at a place. `anim.crowd` draws up to 4000 of one model, each with its own movement and moment, from a picture of all bone positions.
- **Retargeting, measured on four real bodies** (Mixamo, Meshy, Character Creator, a plain Blender rig), direction of eight limbs and the back at 20 moments: the engine's walk, run, dance, sit, cheer and wave on each: 0.0-0.5 degrees off on average, 5.2 at worst (cheer, between two keys). Clips between the four: 0.4-3.2 on average, 6.1 at worst. At most 71 ms for a clip of 20 s, about 10 ms for one of 6 s. A horse-like animal is refused.
- **Crowd, measured** (10,000-triangle character, 1080p, no frame limit, this PC): 100 copies 2.61 ms on WebGL and 3.34 on WebGPU; 100 in a crowd 1.31 and 1.52; 400 in a crowd 1.45 and 4.67. Drawings for 100: 201 before, 3 now. The picture of eight movements takes 0.4 MB for that body, 2.9 MB for one of 54 bones in four parts. One run each: take the times as rough.
- **Alike**: crowd against real bones 0.0004 of 255 on WebGPU, 0.00002 on WebGL; the two renderers 0.18 (test body) and 0.31 (real character).
- **Tests**: `test/motion.test.ts` (5: names, retargeting to five builds, feet, hands and head, leaps), `test/motion-browser.test.ts` (crowd on both renderers).
- **Found on the way**: Maya writes a helper between every two bones; one file was saved in the middle of a movement; another leaves the bind pose of its arms and legs empty; each skinned part may have a bind space of its own. On WebGPU the crowd's shadow first fell in the resting pose, because Three's shadow pass does not see changed vertices: it has its own place for that now.
- **Limits**: only bodies with two arms and two legs; no animals, no faces. Fingers only when their names agree. Feet, look, reach and warp were tested on made-up skeletons in Node, not looked at on a real character in the browser. Feet find the ground and the tops of solid things, no holes. Bodies from `kit.avatar` do not use feet, look or reach. A crowd has no walls, no coarser models far away and is not culled one by one, so on WebGPU 100 copies draw fewer triangles than 100 in a crowd. Animals of the kit still cast the shadow of a standing animal, as before.
- **Full suite**: 1319 non-browser, 22 chain, 155 browser: 1,496 pass, none fail, none skipped.

### 20. Art-direction presets
- **What**: `engine/art.js`, `world.art`. Nine looks (storybook, golden, overcast, alpine, desert, noir, neon, bunker, dream), each with sky, sun and its direction, fill, mist, exposure, glow, five colour roles (the same five as the style note of a game) and a finish. `use` with small changes, `material(role)`, `fit(object)` for things made elsewhere, `check()` for colours that belong to no role. The finish (contrast, saturation, brightness, warmth) is done by the browser's compositor and a dark edge under the HUD, so it is one and the same after both renderers. The builder's guidance names the looks for new games only.
- **The same on every device, measured** in two scenes, nine looks, 480x270, mean difference of 255: WebGL against WebGPU 0.3-0.9 (simple scene) and 0.9-2.0 (house and wood); high against low quality 0.1-2.1 and 2.9-5.5; both at once 0.3-2.3 and 2.9-5.2. The larger numbers are leaves and shadow edges drawn with fewer pixels. Shadows stay on in low quality.
- **The same across games, measured, and only half good**: how each look shifts the colours of one game was compared with how it shifts the other. The right one of nine was nearest in 17 of 36 cases (chance: 4). Two stricter measures tried before, absolute colours and size of the shift, found 4 of 36, no better than chance: a green wood stays mostly green in any look.
- **Cost**: finish on or off, 1080p without frame limit: 0.51 and 0.51 ms WebGL, 1.67 and 1.71 WebGPU. This counts frames made by the page; what the compositor adds on a weak phone was not measured.
- **Tests**: `test/art.test.ts` (3), `test/art-browser.test.ts` (two looks, two qualities, two renderers, HUD untouched).
- **Found on the way**: a copy of a material forgets its effects (wind, outline); `fit` describes them again.
- **Limits**: a look needs `use` in the game: games that exist are not changed. A look sets `preserveArt`, so weak devices first lose resolution and keep shadows, which costs them time. Things with a picture on them are only tinted. `fit` leaves self-lit things alone. Colour roles were chosen by eye and by distance, not tested with colour-blind players. No phone was used.
- **Full suite**: 1322 non-browser, 22 chain, 156 browser: 1,500 pass, none fail, none skipped.

### 21. Desktop, integrated and mobile profiles

- What: `engine/graphics.js` now keeps the kind of device apart from the quality it runs at. `deviceProfile` gives `desktop`, `integrated`, `mobile` or `software`, with a first quality and the highest one auto may reach. It uses the graphics card's name (`cardKind`), the pointer, memory, cores and texture limit. A card it does not know counts as desktop, as before.
- Integrated, mobile and software profiles have their own pixel, shadow and draw budgets. A player who picks a quality still gets all of it; an author's choice is held to the device's pixels. Games can read `world.graphics.profile`. A test page can show another profile with `&profile=mobile`.
- WebGPU often names only the maker, and AMD makes both kinds, so in that case WebGL is asked once for the name.
- Auto quality: when a rise in quality or resolution turns out too much, the next try waits twice as long, up to eight times.
- Measured here (RX 7600, 2560x1440, golden look, 250 plants, a cottage, bloom, occlusion and haze; uncapped, one run of 3 s each). WebGL: desktop 3.95 ms at 3.69 MP, integrated 1.95 ms at 1.60 MP, mobile 1.95 ms at 1.60 MP, software 0.58 ms at 0.52 MP. WebGPU: desktop 11.79 ms at 3.69 MP, integrated 5.44 ms at 3.11 MP (it had risen to high), mobile 4.97 ms at 1.60 MP, software 1.12 ms at 0.52 MP.
- Simulated, not measured: a simple cost model of my own for six devices over 120 s. Time below 60 FPS went from 26 to 6 s (WebGL) and 26 to 8 s (WebGPU) for an Intel UHD 620, from 24 to 6 s and 26 to 6 s for an Iris Xe, and from 24 to 0 s in both for an Apple M1. The Radeon 780M, the mid phone and the RTX 3060 were at 0 s before and after.
- Tests: `test/graphics-profiles.test.ts` (names of cards and drivers, budgets, the longer waits) and `test/graphics-profiles-browser.test.ts` (both renderers, each profile's pixels and shadows).
- Found on the way: the old auto quality went back and forth for ever on a device between two levels, about 24 changes in two minutes in the simulation; the resolution steps on WebGPU did the same.
- Limits: no built-in graphics, phone, Mac, Safari or Firefox was tried; only the names and the simulation stand for them. Card names are a hint and new ones will be missed. The profiles set budgets and quality; they do not switch single effects such as occlusion or reflections off.
- Full suite: 1326 other tests, 22 chain and 157 browser tests. All passed except one, `player-error-box-browser` "a broken game on a phone", which timed out waiting for JUMP to register. Alone it then failed once in three, and in a paired run whose output got mixed it failed once on an unknown side. With separate logs it passed 14 of 14 with this change and 14 of 14 without. The cause is not known, and a link to this change is neither shown nor ruled out.

### 22. Worker decoding, measured WebAssembly

- Measured first, on this PC, where the processor's time goes. Pictures of models are decoded by the browser away from the page's thread. Unpacking meshes (already WebAssembly) takes 3 to 14 ms a model. The engine's own surface pictures, noise painted in JavaScript, took most of the script time of building houses and rooms.
- No worker in games: the sandbox forbids them and that stays. The outer page could run one, but 3 to 14 ms does not justify sending every file there and back. Models are packed in a worker on the server since item 17.
- `patient` in `engine/assets.js`: all pieces of a model used to be unpacked in one go. Now the page gets a turn after about 4 ms. Longest stop while unpacking a 5 MB character with 813 pieces: 30 to 17 ms, and 126 to 63 ms with the processor slowed four times. One run each.
- `engine/tiles.js`, `engine/tiles-wasm.js`, `scripts/build-tiles.mjs`: the 26 surfaces are painted in WebAssembly. The script reads the recipes from the engine's own JavaScript and adds types, so there is one source. The JavaScript still paints where WebAssembly has not started or fails.
- Same bytes: 102,236,160 numbers compared with the code before this item (26 surfaces, 5 amounts of wear), none different.
- All 26 surfaces, median of 7 each in Node: 963 to 272 ms. In a game page, median of 3: twelve cottages 276 to 132 ms, five surfaces of an underground facility 143 to 43 ms, a forest of 600 plants 240 to 204 ms. Processor slowed four times: 1550 to 772, 714 to 275 and 1236 to 1058 ms.
- Tried and dropped: lookup tables for the noise in JavaScript. Same bytes, but slower (889 to 1059 ms). In WebAssembly the same tables do help.
- Size: 27.8 KB of WebAssembly, 11.5 KB compressed to load.
- Tests: `test/tiles.test.ts` (every byte of every surface against the recipes, no shared memory, turns, order and a broken piece while unpacking).
- Found on the way, not changed here: on WebGL the longest stops are the graphics driver finishing shaders (`getProgramInfoLog`), 60 to 520 ms in the same scenes. That belongs to the load times of item 25.
- Limits: at a quarter of the speed the 5 MB character took longer to arrive, 457 to 579 ms in one run each. A slowed processor on this PC stands in for a phone; none was tried, nor Safari or Firefox. After a change to a recipe the script must be run again; the test fails until then. The painter keeps 2.3 MB of memory. Leaves, plants and terrain are still made in JavaScript.
- Full suite: 1329 other tests, 22 chain and 157 browser tests pass, none skipped.

### 23. GPU/CPU profiler, per-pass timing, memory

- `engine/profile.js`: the thread's time by part (movement, animation, characters, game code, physics, things, camera and effects, genie, drawing, texts), the card's time by pass (shadows, scene, ambient, mirror, air, glow, finish, culling, grass, lamps, genie), the last eight frames over 50 ms with the part that took longest and how many shaders and textures were new, and memory with the six largest textures and shapes by name.
- WebGPU: every pass writes when it began and ended, and overlapping passes are not counted twice in the total. WebGL has one stopwatch, so there the parts follow each other, on every fourth frame.
- Off unless the studio's Performance view is open or a test asks (`__genie.profiler`). Off, it adds a few empty calls a frame and no work for the card.
- Studio: Diagnostics, Performance shows all of it. The page checks and limits what a game's frame sends. The copied report leaves out names of textures and shapes.
- Measured (RX 7600, 1920x1080, golden look, terrain, cottage, 250 plants, all screen effects, quality fixed at high, frame rate not limited, medians of 5). Frame with the profiler off and on: WebGL 2.84 and 2.85 ms, WebGPU 9.45 and 9.49 ms.
- The same scene by pass. WebGPU 8.09 ms on the card: scene 5.34, shadows 1.29, ambient 0.56, adding up frames 0.31, finish 0.25, air 0.16. WebGL 2.81 ms: scene 1.78, shadows 0.70, finish 0.18, glow 0.14 (it has no occlusion, reflections or haze).
- A deliberate stall of 90 ms in the game's code was reported as "game code, 90 ms" on both.
- Tests: `test/profile-frames.test.ts`, `test/profile-frames-browser.test.ts` (both renderers: passes, blame, nothing left behind when off), and `test/ux-browser.test.ts` opens the view in the studio on desktop, tablet and phone sizes.
- Found on the way: with the frame rate not limited, auto quality fell to low on this card in WebGL. There the browser queues frames and then stops for some 170 ms, which auto quality takes for a slow card. To be looked at in item 24.
- Limits: browsers round these times, so passes under about 0.1 ms are rough. "Drawing" can include waiting for the card, and at 60 frames a second a card runs slower than it could, so passes look longer. On WebGL the last part can include waiting, and memory is estimated from the scene, without render targets. No times for the card where the browser does not give them. Not tried on a phone, Safari or Firefox.
- Full suite: 1334 other tests, 22 chain and 158 browser tests pass, none skipped.

### 24. Adaptive quality: 60 FPS desktop, 30 FPS low tier

- Auto quality (`engine/graphics.js`) now has a target per kind of device. Desktop: 60 frames a second (it acts above 20.5 ms; before, above 26 ms). Integrated graphics, phones and software drawing: they try for 60 with fewer pixels only, and give up shadows and detail only below 30 (above 38 ms).
- Integrated graphics and phones now go to fewer pixels first on WebGL too, not only on WebGPU.
- A decision takes two windows of at least 30 frames and 0.4 s each, and leaves out the longest tenth of the frames (loading, shaders, other programs).
- When the game's own code takes over 60% of a slow frame, quality stays: `diagnostics.limitedBy` is `'game'`. When nothing on the way down helped (a slow display, a browser saving power), quality goes back to where it was and stays: `'other'`.
- Simulated, 12 made-up devices on both renderers, two minutes each, before and after. Weak phone on WebGL: 60 FPS at low, now 60 at balanced with 0.7 of the size. Phone held at 30 by power saving: low, now balanced. Strong card with 28 ms of game code: low, now high at the same 30 FPS. GTX 1050 on a 144 Hz display on WebGPU: 48 FPS, now 71. No device got slower.
- Real Chrome (RX 7600, 1920x1080), 16 s each: no frame limit, WebGL stays at high (item 23 found it falling to low); 60 Hz stays at high; 30 ms of game code stays at high on both renderers.
- Tests: `test/graphics-targets.test.ts` (both targets, slow game code, slow displays, single long frames, and the same simulation result at low, balanced and high).
- Changed expectations: 24.4 ms no longer counts as good on a desktop, quality that did not help comes back, and `test/time-browser.test.ts` puts its fake slowness in the drawing, no longer in the game's code.
- Found on the way: the unreliable "390x844: the notice does not cover the game" was the test's own fault. It read two boxes at two moments during a resize. It reads them together now: 6 of 6 alone, and in the suite.
- Limits: the devices are simulated. No real phone, integrated card or 144 Hz display was tried (item 25). The game's time is only what its code takes on the page's thread, so a game that adds too many objects still counts as slow drawing. Finding the right level can take several changes in the first seconds.
- Full suite: 1340 other tests, 22 chain and 158 browser tests pass, none skipped.

### 25. Long-session stability, load tests, real-device certification

- Long sessions: `engine/tidy.js` frees the graphics memory of what a game takes out of its scene. Up to 400 things or 64 MB wait, in case they come back; beyond that the longest gone go first. Anything can still be added again. Before, every removed shape and picture stayed for good, and on WebGPU some 17 KB of ordinary memory each.
- Measured, 3,000 things made and removed: shapes 165 to 291 on WebGL, 35 to 56 on WebGPU, inside the limit. 480 s of long play (20 new things a second) in Chrome with both renderers and in Firefox, side by side: 16.7 ms a frame, worst 50 ms, shapes level at 182 to 260, heap 26 to 40 MB and 110 to 59 MB (Firefox does not tell).
- Loading on WebGL: shaders are built side by side before the first picture, also the genie's, and those of a model before it appears. Median of 5, no shader cache, 1280x720, before and after. Village with glow: ready 4349 and 1449 ms, longest stop 1500 and 378 ms. Simple scene: 1028 and 791, 449 and 275. Facility: 1163 and 1104, 398 and 309.
- Other browsers: Firefox 162 and WebKit 27.2 (Playwright builds) play all four scenes without an error on WebGL.
- Found there: the colours of a look were a chain of browser filters on the canvas, which halved the frame rate in Firefox (32.7 ms, 16.7 without) and cost WebKit 25 ms. `engine/grade.js` now does the same sums on the card, on both renderers. Now 16.7 and 13.9 ms. It differs from the browser's filters by at most 2.3 of 255.
- Check for real devices: `node scripts/device-check.ts` (with `--lan` for phones in the same network, `--minutes 15` for a long run) plays four scenes and prints the results on the PC. It serves only the engine, Three.js and the engine's own library.
- Tests: `test/tidy.test.ts`, `test/long-play-browser.test.ts` (both renderers, right shaders before the first picture, the device check and what it refuses to serve), `test/art-browser.test.ts`.
- Not done: no real phone, tablet, Mac or Safari was tried. That needs the owner's devices. WebKit on Windows is Safari's engine, not Safari, and its speed says little about an iPhone. Firefox had no WebGPU here.
- Limits: over the network browsers allow no WebGPU, so phones check WebGL until this is on the site. New kinds of material that a game makes while it runs can still stop WebGL for a moment. The tidying looks at direct children of the scene and what is inside them, not at things removed from a group that stays. On WebGPU a building made and removed again leaves about 25 KB (17 MB after 720).
- Full suite: 1343 other tests, 22 chain and 162 browser tests pass, none skipped.

### 26. WebGPU-aware generation knowledge, compatibility checks

- Every full test of a game now also looks at it with both renderers for a moment (`genie/renderer-check.ts`). An error that only WebGPU gives, or a very different picture (over 40 of 255 apart on average), fails the test, and the genie is told what to use instead or to ask for WebGL.
- `renderer: 'webgl'` in a game's default export gives everyone WebGL. `webglReasons()` names each line that keeps a game on WebGL and what to use instead; the genie gets that as advice, never as a fault. Importing `three/tsl` or `three/webgpu` is refused before a browser starts.
- `engine/API.md` and the engineering skill say what is better on WebGPU and that nobody may need it to play.
- Measured on the 33 different games on this PC: 2 need WebGL, 31 get WebGPU. All 31 ran there without an error of their own, 0 to 8 of 255 apart from WebGL. The check adds 3 to 7 s to a full test of 5 to 7 s (10 games, two at a time). No false alarm.
- Found by it, and also in the live version (231a4d9): with glow and the genie in the game, WebGPU showed black, or stood still on an old picture when glow came later. The last pass of glow went past the canvas's samples and the genie, drawn after it, started from those. On WebGL the same pass wrote depth over the whole screen, so the genie was never seen with glow. Both fixed in a commit of their own (5e08837); `test/glow-genie-browser.test.ts` fails without it.
- Tests: `test/renderer-check.test.ts`, with a game that throws and one that is black only on WebGPU.
- Limits: without a graphics card the check says "unchecked" and passes the game, so it depends on the PC tester. It sees the first second or so at 480x270, not later levels. Small differences, up to 40 on average, pass. Quick tests of small edits skip it. With glow the genie is drawn over walls in front of it, on both renderers. No real wish was made with it (that costs credit).
- Full suite: 1343 other tests, 22 chain and 167 browser tests pass, none skipped.

### 27. Automatic scene optimization, budgeted asset selection

- WebGL now draws equal things together as well (`engine/flock-webgl.js`, with the choosing of item 12). The game's own objects are not touched.
- Milliseconds a frame, 1280x720, no frame limit, two runs each, apart and together: 1,000 crates that share a shape 2.04, 2.67 and 0.78, 0.86; 1,000 crates with a shape and material each 3.67, 3.66 and 1.31, 1.32; 220 trees 1.88, 1.97 and 1.52, 1.47; 60 things that all differ 0.64, 0.57 and 0.63, 0.60. Draws: 952 to 10, 952 to 10, 605 to 418, 67 to 67.
- Models have a light version for weak devices (`?as=light`): pictures at most 1024 wide, and fewer triangles above 15,000 (at least 40% stay; bodies with bones keep all). Made in the background the first time it is asked for. Integrated, mobile and software profiles get it; desktops do once the pictures of models take 512 MB, nearest models first. `detail: 'full'` keeps the whole one.
- Three characters on this PC: pictures on the card 21.3 to 5.3, 21.3 to 5.3 and 64 to 16 MB; download 394 to 141, 910 to 581 and 1,399 to 910 KB. Drawn 480 pixels high they differ by 0.17, 0.02 and 0.01 of 255.
- After a full test the genie reads what the scene costs, when it is too much for a phone: the kind of thing, how many, and what to do (`engine/cost.js`, `genie/scene-cost.ts`). It is advice and never fails a game. Takes 1 to 5 ms. The list of the owner's files now gives their triangles.
- Tests: `test/flock-webgl-browser.test.ts` (11 situations, the picture is exactly the same), `test/scene-cost.test.ts`, `test/pack.test.ts`.
- Limits: on WebGL shadow maps are still drawn thing by thing, and materials with effects of the engine or shader code are left alone. Fewer triangles for far things (item 13) stays WebGPU only. The limits for a phone are my estimate, not measured on one. The cost is worked out from the scene, so it counts what is out of view, and not shadows. Whether the genie follows the advice well is not known: no wish was made with it. The engine's own collection has no light version.
- Full suite: 1346 other tests, 22 chain and 170 browser tests pass, none skipped.

### 28. Visual playtest agent

- In every full test a bot plays the game on a page of its own (`playAndLook` in `genie/test-game.ts`): the start, walking on, turned aside, jumping, going back, further on, and the same place on a narrow phone picture. Where the way is blocked it tries another direction.
- From the pictures and what the engine reports (`engine/witness.js`, `genie/visual-playtest.ts`) it says whether the player moves, moves its limbs, can be seen, whether the camera has room, whether it is nearly black or washed out, whether texts cover each other or leave the screen, and whether the player falls for good. How much of the player is hidden is counted in pixels: the scene is drawn with and without the player at the same instant.
- The genie gets these lines and one sheet with the seven pictures, in place of the two screenshots (57 to 66 KB, was 197 to 352 KB). The owner's playtest shows the lines too. It is advice and never fails a game.
- 33 real games on this PC: 2 remarks, both true when I looked at the pictures (help text over the health bar on a phone; an empty game that is black). The first rules gave 8 remarks, 6 of them wrong: falling in a rooftop game, one moment behind a boss, a wall in first person. Now only what lasts is reported.
- A full test of three games took 11.1, 10.6 and 11.9 s, and 8.5, 10.1 and 9.0 s without the bot (one run each). It plays beside the ordinary test; after the other one it added 7 to 8 s.
- Tests: `test/visual-playtest-browser.test.ts` (a good game, a body without limbs and five broken games, each with the right remarks), `test/visual-playtest.test.ts`.
- Limits: no model has looked at a sheet yet, as that costs credit, so whether the genie sees more in it is not known. The rules find coarse faults only, not bad taste, poor letter contrast, flicker or things that float. The bot follows no goal and does not get far into a game. It plays on WebGL only, and the narrow picture has no touch buttons. In the owner's playtest it runs after the test, so that takes about 8 s longer.
- Full suite: 1350 other tests, 22 chain and 171 browser tests pass, none skipped.

### 29. Benchmark suite: forest, facility, city, platformer, crowd

- `node bench/worlds.ts` plays five small games (`bench/worlds/`, and the underground starter) along the same way each time, on both renderers, without a frame limit. `--save` keeps the numbers, `--against` says what became clearly slower and ends with an error then. The crowd is a full room: 24 players, whose moves arrive as the messages of real ones.
- This PC (RX 7600), 1280x720, high quality, mean and slowest twentieth of the frames in ms (60 FPS allows 16.7):

| | WebGL | WebGPU | WebGL 1080p | WebGPU 1080p |
|---|---|---|---|---|
| Forest | 2.51, 5.80 | 6.25, 7.80 | 3.86, 9.50 | 9.40, 10.90 |
| Facility | 0.53, 0.80 | 0.79, 1.10 | 0.74, 0.70 | 0.94, 1.20 |
| Town | 2.42, 3.00 | 5.68, 7.70 | 2.64, 4.10 | 6.50, 9.00 |
| Platformer | 0.86, 1.10 | 2.53, 3.10 | 0.95, 1.20 | 4.15, 5.40 |
| Crowd | 1.61, 2.10 | 2.39, 3.30 | 1.58, 2.00 | 2.56, 3.40 |

- WebGPU is slower than WebGL in all five. In the forest and the town it also draws what WebGL leaves out (thick grass, reflections, shading in corners, mist); the platformer and the crowd ask for none of that and are slower too.
- Two runs of the four scenes that stayed the same differ by at most 4% in the mean. The first run is kept as `bench/results/worlds-rx7600.json`.
- Found with it and mended (f9407b2): in the town on WebGPU one frame in twenty took 28.6 ms, now 7.7, and the mean fell from 9.49 to 5.69. Item 13 compared the corners of shapes without an index as text; one step took up to 37 ms, now 6. That was never live.
- Tests: `test/worlds-bench.test.ts` (every world on both renderers, a broken one, what counts as slower), `test/lod-twins.test.ts`.
- Limits: one PC with one card. The settings of a phone (`--profile mobile`) run here at 0.6 to 5.6 ms, which says nothing about the speed of a phone. Single frames still take long now and then: up to 141 ms once in the WebGL forest at 1080p, cause not looked for. The player is moved along the way, so walking, collisions and the network itself are not measured.
- Full suite: 1352 other tests, 22 chain and 173 browser tests pass, none skipped.

### 30. Release gate

- Games: the server plays a version before it is published, also when a tool (SDK, plugin) publishes it; before, only the Studio button asked for a test. What is refused, with the reason, while the live version stays: errors, broken shaders, a failed check of the game's own goal, a goal check that the live version has and the new one dropped, and far too much to draw (more than 3000 draws, 5 million triangles or 800 MB of pictures, or less than 20 FPS where there is a graphics card). `genie/release-rules.ts`
- The limits are wide on purpose: the heaviest of 37 games had 685 draws, 1.2 million triangles and 95 MB. All 33 real games and the 7 starters pass.
- Engine: `npm run gate` runs build, tests, chain tests, browser tests, starters and the speed of item 29 (60 FPS for 19 of 20 frames, and not clearly slower than the kept numbers), and ends with an error unless everything passed. A skipped test and files that are not committed are a no. `--only` and `--share 1/2` run it in pieces.
- Proved with faults put into a copy, one at a time: a dead E key (two starters cannot reach their goal), a broken WebGL shader (the field starter), a broken WebGPU shader (forest and crowd), 20 ms more work a frame (all ten measurements). Each was refused; the copy without a fault passed the speed part, the only part run on it.
- Tests: `test/release-rules.test.ts`, `test/release-gate.test.ts`.
- Limits: when the PC that tests is off, a tool's publish goes through untested (the Studio button waits). A tool's publish plays alone only, not with two players or on a phone screen. The game's own test runs on WebGL. Whether a game without a goal check can be won is not known. Nothing forces anyone to run `npm run gate` before a release. The kept speeds belong to one PC.
- The gate was never run in one go to the end: the PC ran short of memory during the tests and it was stopped. In pieces everything passed: 1298 other tests, 22 chain and 234 browser tests, none failed or skipped (these before the last change to an error message of the gate itself), then build, starters and speed on 6d6da13.
