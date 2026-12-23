# Portable BUIDL rendering (prototype)

The portable renderer consumes immutable copies of plain simulation snapshots. It does not use Three.js, browser state, frame time, or GPU objects to calculate authoritative game state. Rendering/culling/interpolation are presentation-only.

## Snapshot V1

```js
{
  version: 1,
  tick: 42, // nonnegative integer
  entities: [{
    id: "beacon",
    components: {
      transform: { position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      render: { shape: "sphere", size: [1, 1, 1], color: "#33ccff", visible: true }
    }
  }]
}
```

IDs are unique strings. Scene coordinates are right-handed XYZ, units are the world's own units, rotation is XYZ Euler radians. A box, sphere, or plane starts as a unit primitive centered on its origin; size and transform scale multiply. A plane lies in local XY. All materials are solid, unlit, opaque RGB (no lighting/texture, transparency, or shadows yet). Non-renderable entities without a render component are ignored. Invalid snapshots throw; out-of-order ticks are ignored. Entity updates and removals are represented by submitting complete snapshots.

## Adapter API

```js
import { createBestAdapter, createSnapshotRenderer } from './portable/render/index.mjs';

const adapter = await createBestAdapter({
  canvas,
  prefer: 'webgpu',
  // Necessary only if WebGPU claimed a context before initialization failed.
  fallbackCanvas: old => { const next = old.cloneNode(false); old.replaceWith(next); return next; },
});
const renderer = createSnapshotRenderer({
  adapter, quality: 'medium',
  camera: { position: [0, 4, 8], target: [0, 0, 0], near: 0.1, far: 1000 },
});
renderer.resize(1280, 720, window.devicePixelRatio);
renderer.submit(snapshot);
const stats = renderer.render({ alpha: 1 });
renderer.dispose(); // idempotent
```

Choose `createThreeAdapter({canvas})` for explicit WebGL or `await createWebGPUAdapter({canvas})` for explicit native WebGPU. `createBestAdapter` selects WebGPU if available, otherwise Three; it reports `adapter.fallbackReason` on fallback. WebGPU context mode cannot be reused by WebGL; for failures after claiming the canvas, supply the replacement callback. A WebGPU device loss is surfaced rather than silently pretending to render. To recover, dispose the renderer and initialize the fallback with a new canvas.

A custom renderer needs `resize({width,height,pixelRatio,quality})`, `render(frame)`, `dispose()`. The frame includes `items` (descriptor entities after culling), `liveIds` (all present renderable IDs, including culled/hidden), `camera`, `quality`, `viewport`, `tick`, `alpha`. No backend may change deterministic simulation data. The core owns the adapter's lifetime. If a host injects an existing Three renderer, the host retains that WebGL renderer's lifetime; adapter-owned mesh resources are still released.

`alpha` is clamped to 0..1 and interpolates the last two accepted ticks by matching IDs; position/scale are linear, Euler axes take shortest-angle paths. Newly created entities display immediately. After removing an entity from a snapshot, retained mesh resources are released. Culling conservatively tests a bounding sphere against camera planes; quality controls sphere tessellation and device pixel ratio. Set `quality: { cull:false }` to disable it. `setQuality` and `setCamera` apply settings without changing simulation.

Counters include submitted/visible/culled/hidden entities, interpolated entity count, draw calls submitted, triangles, and CPU milliseconds spent on render preparation and submission. They are **not** GPU execution latency or FPS guarantees. WebGPU batches primitives by geometry with instancing; Three's existing mesh-based adapter shares geometric and material assets. `createAssetCache` provides reference-counted handles with idempotent disposal, including late-arriving async assets; both adapters use resource caches.

## Browser demo

From the repo root, with the repository's npm dependencies installed:

```sh
python -m http.server 8093 --bind 127.0.0.1
```

Open `http://127.0.0.1:8093/portable/render/demo.html`. Select Auto, Three WebGL, or Native WebGPU. Explicit WebGPU must fail visibly on an unsupported browser; Auto must report a Three fallback rather than reporting that a GPU rendered. Loopback is a trustworthy origin for browsers that expose WebGPU there. The demo shows animated boxes and spheres, a plane, a deliberately off-camera object, and live counters. The standalone demo does not invoke game providers or make network requests other than serving local files.

## What is not implemented

This is a primitive rendering slice, not a replacement for the full existing Three game engine. Legacy game scripts that construct or mutate Three objects must be adapted to snapshot data. Native GPU parity beyond opaque colored primitives (materials, lights, fog, models, animation, particles, audio, WebXR) is future work. No native WebGPU performance or browser support claim follows from the pure headless tests; actual GPU execution requires a compatible browser, adapter and secure context.
