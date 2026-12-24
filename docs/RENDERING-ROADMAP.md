# Renderer roadmap: practical graphics optimization and future backend work

## Live WebGL engine

The renderer continues to use the existing WebGL game frame and physically based three.js materials.
The new optimizations are opt-in; legacy games keep their authored camera, colors, levels, collisions,
materials and rendering. High and balanced tiers can present a capped display-size image while
rendering fewer internal pixels. The final shader is **spatial reconstruction plus bounded sharpening**.
Spatial-only presentation uses a GPU framebuffer copy after the normally tone-mapped reduced viewport, preserving authored flat backgrounds and unlit material colors. It does not generate new information or use frame history, and is not TAA, a neural upscaler, FSR,
DLSS, TSR, or motion interpolation. The upscaled path is disabled in low and staged handoff frames
and falls back to direct rendering on unsupported/failed effects.

Static mesh grouping and primitive LOD are deliberate author tools. Keep collision separate from
presentation. The engine preserves the original mesh and material identities, gives generated
representations their own cleanup, bounds screen-size switches and static instance counts, and
does not reconstruct modified or skeletal geometry. Arbitrary scanned mesh simplification, meshlets,
occlusion culling, clustered lights, skeletal LOD and streaming region content are distinct future
work. Current counters are measured draw/triangle/texture counts, not a prediction of GPU speed.

Texture streams choose among already-created low/medium/high image files with role-correct color
spaces and bounded concurrent decoding. The engine can also accept pre-transcoded BC1, BC3, ETC2,
and ASTC 4x4 mip blocks when that exact color-space format is supported. This is capability-gated
GPU compression, not a universal converter. The current sandbox does not permit loading a worker
transcoder and library upload formats do not accept KTX2; we do not loosen CSP or mislabel PNG/WebP
network compression as GPU compression. An audited offline compressor/validated transcoded asset
manifest is a future ingestion milestone.

## Temporal reference prototype (not live TAA)

`portable/render/temporal-resolve.mjs` is a bounded CPU reference: it accepts linear colors,
depths and current-to-previous motion offsets, rejects unavailable/out-of-bounds/disoccluded
history, and clamps history to the current neighborhood. Its stationary-camera controller supplies
a repeating eight-phase Halton jitter sequence, resets when camera, viewport, staged state or author
scene revision changes, and rejects stale frame tokens. It is tested in isolation and intentionally
not wired into the live game renderer. It does not claim moving-scene quality or ghost-free output.

Production TAA or temporal super-resolution would need per-vertex/object velocity (including
skinning, particles and deformation), reliable projection jitter, depth histories, transparency
handling, camera-cut and hot-update history invalidation, disocclusion masks, and GPU neighborhood
filtering. Those features require measured browser scenes and mobile QA before any default change.

## WebGPU path

The separate portable renderer already has a real WGSL depth-tested, instanced opaque primitive
adapter. Its contract is narrow, does not implement parity with the full game's lighting,
shadows, PBR, effects, animation, asset or UI stack, and must not be marketed as a live native
or console renderer. `portable/render/webgpu-probe.mjs` reports API/adapter availability,
selected adapter capabilities and limits without acquiring a GPU device, claiming a canvas,
or changing the existing game's runtime. Unsupported adapters preserve the WebGL path.

A longer-term migration should move verified material/shader descriptors, resource lifecycles,
shadow passes, instancing, skinning, clustered/compute lighting and temporal velocity history
behind a dual-backend contract; compare reference images and memory/draw/timing budgets on
actual WebGPU and fallback devices; validate device-loss/recovery and hot handoff; then trial
an explicitly opted-in renderer on supported browser targets. Native/console/VR export is
a separate port and qualification program.
