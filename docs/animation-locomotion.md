# Enhanced locomotion and two-bone terrain IK

Pump Engine's existing character clips continue to be the default. Enhanced locomotion is an **opt-in, presentation-only** mode for the built-in humanoid avatar rig. It works with the existing player controller, directional hips, upper-body carry and action layers, camera distance updates and multiplayer avatar presentation. It does not add root motion, change acceleration, collision, physics, saves or network authority.

```js
world.anim.configureLocomotion({
  enabled: true,
  walkSpeed: 1.8,
  runSpeed: 5.2,
  strideWalk: 1.2,
  strideRun: 2.2,
  footIK: true,
  motionMatch: true,
  maxStep: 0.24,
  maxSlope: 35
});
```

Speeds are in world units/second, strides are world units/cycle, maxStep is world-scale displacement, and maxSlope is degrees. The defaults are tuned for the platform avatar. Configure once in setup; options are clamped to bounded supported ranges. `world.anim.locomotion` is an immutable view of the current configuration. `world.anim.configureLocomotion({enabled:false})` restores ordinary animation.

### How it works

- Idle, walk, and run weights form a continuous normalized speed blend space. Lower walking speeds transition smoothly from idle; the walk and run share one distance-driven cyclic phase. The existing body direction and backward gait handling still apply.
- At a transition into movement, the optional entry matcher samples up to 36 phase-aligned points in the built-in baked walk/run tables. It scores the current hips/thigh/shin/ankle quaternion features against the candidate blend, and chooses the nearest phase using a deterministic tie-break. This is **bounded pose matching**, not a production motion-capture database, trajectory predictor, or full motion-matching system. It requires no downloadable animation clips.
- Two-bone IK adjusts the existing visual bones for foot contact. A small downhill hips-bone offset helps keep both legs reachable; a bounded world-space stance lock reduces sliding, and terrain normals gently tilt the ankles. The player position and collision capsule do not move.
- This samples `world.groundAt` only, not arbitrary meshes or rigid-body colliders. A void, steep slope, unsupported raised platform, excessive height change, teleport, leg override, or airborne/riding/swimming/climbing/emote pose releases the plant. The feature is unsuitable for planting feet directly on moving platforms or arbitrary imported skeletons without an explicit contact sampler and rig integration.
- Distant player poses skip expensive foot corrections, while the existing avatar animation LOD remains in effect.

For custom rigs, the analytic solver is independently available:

```js
const outcome = world.anim.twoBoneIK(
  upperLeg, lowerLeg, ankle, new THREE.Vector3(1, 0.2, -2),
  { pole: [0, 0, -1], minBend: 4, maxBend: 150, weight: 1 }
);
```

The direct hierarchy must be upper → lower → end, with positive uniform world scale and nonzero limb lengths. Target is a world-space position; pole is a world-space bend direction. Flex limits are measured in degrees from straight. Weight is 0–1. The solver returns `{ok:true,clamped:boolean,error:number}` (error is final target distance) or an invalid-chain/target/pole, unsupported-scale, or degenerate-chain failure. No bone positions or lengths are changed. Existing iterative `world.anim.ik` is unchanged; clip retargeting is still name remapping, not automatic skeletal proportions/axis retargeting.

### Verification

- `node --test test/locomotion-graphics.test.ts test/rig.test.ts`: deterministic exact bone replay, normalized blend and phase matching, reach and flex limits, original body geometry and rides, slope contact, void/steep terrain/manual override safeguards, and identical gameplay positions across legacy/enhanced movement and jumping.
- `GENIE_CHROME_PATH=/path/to/chromium node --test test/locomotion-graphics-browser.test.ts`: actual WebGL renderer, idle ankles within 0.018 world units of a 26.6° terrain slope, moving match, unchanged lateral root position, released contact on jump, zero page/engine errors. This is correctness evidence, not a measured native/mobile GPU performance guarantee.
