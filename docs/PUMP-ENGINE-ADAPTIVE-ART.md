# Adaptive rendering with a consistent art direction

Existing games keep their rendering behavior. New immersive games can opt in:

```js
world.graphics.configure({ quality: 'auto', preserveArt: true, exposure: 1.1 });
```

The same authored models, palette/materials, light colors and gameplay are used
on every device. In preserve-art mode, low retains a 512 px kit-shadow budget
(rather than removing all shadows), terrain grain stays enabled, and authored
bloom remains available if supported by the renderer. Games may author practical
light budgets and use emissive fixtures for low-cost shadowless fill. An artistic
light isn't a performance knob. A lower tier can have softer shadows, lower
resolution, fewer cosmetic particles, less antialiasing and simpler geometry at
a distance. This is consistency of identity, not identical pixels.

Auto uses the established device estimate as an upper bound. Under sustained
slow frames it lowers render-buffer resolution via 1.0 / 0.85 / 0.70 / 0.60
multipliers before moving to a lower tier. It raises quality only after much
longer smooth runs. It won't act on staged handoff frames or when the player
has chosen a fixed quality. Exposure and world/simulation/save state are
unaffected. Reduced-motion remains honored regardless of tier. Existing
quality profiles remain available to the player.

## Author-controlled visual LOD

Place high and lower detail visual child groups under a stable scene root. Give
both groups the same world-space silhouette, materials and palette, and keep
colliders, interactive objects and lights separate from the visual groups.

```js
const root = new world.THREE.Group();
// highDetail and lowerDetail are existing decorative models
root.add(highDetail, lowerDetail);
world.add(root);
world.graphics.trackLOD(root, {
  levels: [
    { object: highDetail, distance: 0 },
    { object: lowerDetail, distance: 30 }
  ],
  hysteresis: 0.15
});
```

The first level begins at 0; more distant levels must be strictly increasing
and at least 12 m away, with at most 4 levels and 128 tracked roots. Automatic
switching is visual-only, bounded, performed every fourth draw (or immediately
on configuration/registration), and applies a deadband around each threshold.
On lower tiers the distance thresholds can come closer, but no detail swap is
made within the near 12 m zone. No automatic disappearing geometry. Returns
`false` for malformed or over-budget registrations. Call
`world.graphics.untrackLOD(root)` before permanently removing/destroying a root;
it restores authored initial visibility and removes that registration. All
registrations are released when the frame is disposed. In headless simulation
there is no camera-driven switch; only the initial decorative representation is
selected. Graphics quality must never affect collision, controls, objectives,
multiplayer state or gameplay.

## Budgets and feedback

`world.graphics.get()` returns the active profile, its `resolutionScale` and a
`diagnostics` snapshot with live renderer-observed draw calls, triangles,
allocated renderer texture and geometry counts, sampled average frame interval,
tracked/simplified LOD count, advisory caps, and the names of counters above
those caps. Metrics are unavailable before a draw (`measured: false`) and frame
timing starts after sufficient samples. They do not predict hardware quality,
GPU memory bytes, nor certify a particular frame rate. Texture count is an
advisory allocation count, not a memory guarantee. The engine never downsamples
or deletes arbitrary game-owned textures to satisfy a cap.

| Tier | Draw calls | Render triangles | Renderer texture allocations | Maximum render pixels |
|---|---:|---:|---:|---:|
| Low | 180 | 180,000 | 48 | 1,048,576 |
| Balanced | 300 | 450,000 | 96 | 2,359,296 |
| High | 500 | 950,000 | 160 | 5,242,880 |

Use bounded instanced assets, LOD and reasonable light budgets first.
Budgets are guidance and observed performance feedback, not universal hard caps;
always playtest on representative hardware.
