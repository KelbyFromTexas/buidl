# Enhanced locomotion and two-bone terrain IK

Pump Engine uses enhanced locomotion by default for the built-in humanoid avatar rig. It remains **presentation-only** and can be disabled per game. It works with the existing player controller, directional hips, upper-body carry and action layers, camera distance updates and multiplayer avatar presentation. It does not add root motion, change acceleration, collision, physics, saves or network authority.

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

## Standard player hand goals and matching the art style

Choose the game's avatar material in setup; this does not replace the rig or change the player's chosen identity, clothes, hair, skin or hat. It also leaves attachments on existing bones when changing styles live.

```js
world.setAvatarStyle('natural'); // classic, natural, matte, metal, unlit
const button = world.kit.ball({radius:0.06, at:[0.4,-0.3]});
button.position.y = 1.2;
world.handTarget('R', button, {offset:[0,0,-0.02], seconds:0.6});
```

Hand goals are local presentation data. To reach toward a moving shared thing for every player, call `world.handTarget('R', thing.id, {playerId:thing.state.by})` on each peer when the synchronized gameplay state says the object is held. Pass null to clear. Validate ownership and interactions through ordinary authoritative game rules; the IK API cannot grant items, damage or rewards. The solver keeps bone lengths fixed, supports only the compatible rig, bounds reach, fades clear/expired goals and skips riding, distant corrections and a manually owned arm. Classic hands do not articulate individual fingers; the optional articulated hand setup below adds a visible digit chain without changing the original locomotion skeleton. It cannot infer an arbitrary mesh's gripping points; author the local offset for the intended interaction.

`rig.reachStatus()` exposes per-arm `{weight,error,clamped}` for debugging the visual solve, not authoritative gameplay input. Art style presets share the existing player texture, so style does not introduce per-player image uploads or replace the skeletal/body shape. Custom factory bodies remain game-controlled.

## Optional shared digit rig and game-owned humanoids

```js
world.setAvatarHands('articulated'); // legacy hands remain the default
world.grip('R','cylinder');
world.grip('L','point',{seconds:1.5});
world.handTarget('R', doorHandle, {offset:[0,0,-0.02]});

const guide = world.npcAvatar({name:'Guide',look:{color:0x31698b},at:[1,0,-2]});
guide.userData.setGrip('R','point');
// game.update(world, dt): guide.userData.rig.update(dt,{idle:1},{speed:0});
```

Each hand contains a palm plus five 3-joint chains attached to the original wrist. The two slightly rounded procedural replacement meshes share the body texture and current art style; original rigidly wrist-weighted hand triangles are removed only for opt-in bodies. The original main skeleton, retargeting names and clips stay intact. Presets blend over time and custom flex triples are bounded by 85°, 100°, 80° (thumb has lower limits). The grip is visual, not a physical grasp, contact solver, facial rig, or photo/likeness feature. `world.bone('indexR3')` exposes the optional distal joint; digit-specific game attachments return to their original wrist when disabling articulated mode. Each avatar has separate finger bones/poses but shares corresponding generated meshes, adding only two skinned draw objects per body.

NPCs use the standard rig with an explicit NPC name tag; they do not enter room membership, claim a player ID, load a profile, or create an autonomous agent. Game code drives them, and their creator calls `npc.userData.dispose()` when done. Style, reach and grip alone must never be used as authority to grant items, score or rewards.
