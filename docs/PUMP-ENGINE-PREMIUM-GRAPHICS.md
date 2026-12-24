# Premium game graphics: production roadmap and authoring standard

The goal is richer art at the player's actual camera while retaining smooth play, device accessibility, deterministic mechanics and hot-update safety. This is a set of tested building blocks, not a claim that every generated game already matches a major studio production.

| Roadmap | Implemented today | Boundaries |
|---|---|---|
| Asset quality | 52 verified, pinned CC0 assets; 16 GLBs and 36 scan maps; human-authored props, architecture and natural models, and a rigged mannequin with 12 vetted clips | The mannequin is stylized; assets do not cover every genre. Do not invent catalog IDs. |
| Environment + reflections | Native lighting preset rig; cached HDR reflections and camera-local zones | No full scene reflection solver, live cubemap captures or per-object parallax. |
| Shadows + baked light | Real two-cascade sun shadows; native interpolated SH irradiance grids, approximate static proxy bake and UV lightmaps | No ray-traced global illumination, multi-bounce transport or accurate fully automatic mesh bake. |
| Atmosphere | Analytic scattering-inspired sky, clouds, distance and approximate height haze, camera-local rain/snow, Fresnel water | No volumetric raymarch simulation, real-time planar scene reflections or fluid physics. |
| World detail | Three-way scanned terrain blend with anti-tiling, distance fade, bounded instanced vegetation and exclusion masks, local decals | Streaming is local; world size is not content density. Decals and plants do not create collision. |
| Characters | Speed blend spaces, distance-driven stride, bounded gait pose matching, terrain-aware two-bone foot IK, skeleton-isolated curated clip playback | Full mocap database/trajectory matching and arbitrary skeleton retargeting are not implied. |
| GPU budgets | Authored screen-size LODs, automatic pristine-primitive variants, bounded static instancing, tier-selected image streaming, pretranscoded supported GPU blocks | Arbitrary mesh decimation, skeletal LOD, KTX2/Basis transcoding and full auto-batching are separate work. |
| Next renderer | Actual adaptive spatial reconstruction/sharpening, bounded temporal CPU reference with history rejection, separate portable WebGPU feature probe and narrow existing adapter | No live production TAA, neural upscaler, WebGPU parity or native/console release is claimed. |

## Build a coherent scene, not a collection of features

1. Select the genre's actual art direction and scale; prefer the curated real asset library when relevant. Use manual or owner-supplied assets if a subject is not present. Avoid filling scenes with primitives when a fitting real model exists; deliberate stylization remains a valid design choice.
2. Use a consistent material family and coherent real-world UV scale; reserve distinctive contrast for player goals and hazards. Reuse meshes and textures. Establish the motivated key light, gentle fill and light/shadow contact.
3. For outdoor scenes, use one analytic sky + one matched sun (don't stack a kit sun over the new rig), a terrain blend or a single scan, and localized foliage. Exclude grass from roads, structures and water. Use atmosphere sparingly and place a recognizable first landmark before expanding.
4. Light enclosed spaces locally with direct fixtures, reflection zones and an authored baked map or explicitly bounded static box-proxy irradiance bake during setup. Avoid overlapping incompatible environment systems and do not invent an externally baked asset.
5. Make movement legible from the actual play camera. Human avatars may use terrain foot placement and the locomotion blend. Treat jaw, finger, clothing, and advanced mocap systems as separate disciplines, not features guaranteed by a skinned model.
6. Apply ready-to-use optimization tools only to appropriate decorative content. Reuse materials/geometry, stream on-demand, set drawing/texture budgets and test low quality. Avoid making gameplay depend on a downloaded prop's mesh, an animation bone or visual distance.
7. Review opening and gameplay-progress screenshots plus bounded graph audit. Look at composition, material plausibility, readability, silhouette, continuity, visible repetition and shadow contact. Shader/material counts are advisory, not a beauty score. Preserve requested cartoon, pixel, or minimalist art.

## Authoring references
- [Curated assets](PUMP-ENGINE-CURATED-ASSETS.md)
- [Environment lighting and baked irradiance](PUMP-ENGINE-LIGHTING-RIG.md)
- [Atmosphere, weather and water](PUMP-ENGINE-ATMOSPHERICS.md)
- [Terrain blend, grass and decals](PUMP-ENGINE-TERRAIN-ART.md)
- [Locomotion and IK](animation-locomotion.md)
- [Spatial reconstruction, temporal reference and WebGPU roadmap](RENDERING-ROADMAP.md)
- [Engine API](../engine/API.md)

The universal open field is an empty creator canvas with a bounded, streamed 1,000-square-mile potential. It now uses the optional premium atmospheric lighting, blended terrain, streamed visual-only vegetation and enhanced avatar presentation by default for **new** website projects. Existing stored games and explicit legacy templates keep their authored code.

The premium exterior benchmark in the bench folder is an original static visual benchmark, not a selectable starter or an example of a complete game. The matching browser test validates its actual rendered assets and resource readiness. Test on real low/high browser hardware before claiming frame rates or choosing an effect as default.
