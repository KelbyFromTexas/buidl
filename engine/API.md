# Genie engine reference

A game is one ES module, `game.js`. The only imports are `three` and `three/addons/...`.
There is no network and no DOM UI. The only files are the owner's own (`world.model` and friends, below): otherwise build shapes from three.js geometry,
text from `world.hud`, sound from `world.sound`.
`world.kit` (below) has ready-made cartoon scenery, animals and toys: use it before hand-building meshes.
Build on what the game already has; anything others should see must be `shared`, a thing or an event.

```js
import * as THREE from 'three';

let gem; // module variables: reset them in setup()

export default {
  title: 'Gem hunt',
  setup(world) {                       // once, before the first frame (may be async)
    world.sky(0x1b1b4b, 0xff9e7a);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(40, 1, 40), new THREE.MeshStandardMaterial({ color: 0x556b8a }));
    floor.position.y = -0.5;           // its top is at y = 0, the default ground height
    floor.receiveShadow = true;
    world.add(floor);
    gem = world.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.5), new THREE.MeshStandardMaterial({ color: 0xffd166 })));
    world.on('take', () => {           // only the host changes shared state
      if (world.isHost) { world.shared.score = (world.shared.score ?? 0) + 1; world.shared.x = Math.random() * 30 - 15; }
    });
  },
  update(world, dt) {                  // every frame, dt in seconds, never above 0.05
    if (world.isHost) world.shared.x ??= 5;
    gem.position.set(world.shared.x ?? 5, 1, 0);
    gem.rotation.y += dt * 2;
    if (world.me.pos.distanceTo(gem.position) < 1.5 && !world.me.data.waiting) world.send('take');
    world.me.data.waiting = world.me.pos.distanceTo(gem.position) < 1.5;
    world.hud.text('score', `Gems: ${world.shared.score ?? 0}`, 'top');
  },
};
```

## Studio hot handoff (optional)

When a builder applies a new code revision in the Studio preview, the engine can prepare a new sandbox before replacing the running one. This is a local draft-preview feature, not a published-game hot deployment or a migration of a public multiplayer match. Ordinary `setup(world)` still runs in the new sandbox. The engine tries to retain compatible progress (local player position, velocity, yaw/pitch, ground state, small JSON player data, compatible camera pose, and stable shared/thing state when the same authority permits it). A changed controller, thing definition, collider or room host may make some older state incompatible. Renderer objects, pending wallet actions, credentials, arbitrary physics joints, input/button state, and JavaScript closures are not transported. Explicit Restart starts afresh rather than requiring handoff.

What an update adds is shown being built (engine/forming.js): it rises from the ground while blocks fly into place. This is automatic for objects that exist when `setup` ends; do not write your own entrance animation for them. It is only visual: colliders and rules work from the first moment.

To preserve a private gameplay counter or timer kept in module variables, put these optional **synchronous** hooks on the game's default export. Neither hook performs multiplayer sends, saves, achievements, payment actions, or other external effects during a handoff; only capture/restore small gameplay data. Capture is called on the old frozen preview; restore runs on the prepared candidate after setup and its room welcome, before its normal update loop becomes visible. Return plain JSON (no cycles, functions, THREE objects, `Map`, or `undefined`), at most 8 KiB UTF-8, and use your own data version for changes to its meaning. Restore must tolerate older or absent custom data and should validate types and ranges before adopting it. Do not move scene objects across sandboxes; rebuild them in setup and restore only semantic progress.

```js
let lap = 0;
let secondsLeft = 30;
export default {
  title: 'Race',
  setup(world) { lap = 0; secondsLeft = 30; /* build scenery and HUD */ },
  update(world, dt) { secondsLeft = Math.max(0, secondsLeft - dt); /* race logic */ },
  captureHandoff(world) { return { version: 1, lap, secondsLeft }; },
  restoreHandoff(world, data) {
    if (data?.version !== 1) return;
    if (Number.isSafeInteger(data.lap) && data.lap >= 0) lap = data.lap;
    if (Number.isFinite(data.secondsLeft) && data.secondsLeft >= 0 && data.secondsLeft <= 30) secondsLeft = data.secondsLeft;
  },
};
```

These hooks are optional as a pair; games without custom progress can omit both. Bad or oversized capture data is omitted rather than trusted. A restore error rejects the candidate rather than destroying the active preview. Time and frame counters reset by default (new setup may schedule from zero); only set `handoffClock: true` on both game versions if `setup` and the update loop are deliberately compatible with a continued `world.time` and `world.frame`. Prefer countdowns and stable semantic IDs, so progress is meaningful across revisions. Use the preview to test both an ordinary fresh start and an update while playing; a passing fresh-start playtest alone cannot prove compatibility of a custom migration.

## world

`THREE`, `scene`, `camera` (PerspectiveCamera), `renderer` (null in headless tests), `time` (seconds since
start, different on every player), `frame`.

Conventions: y is up. Yaw 0 looks toward -z; forward is `(-sin yaw, 0, -cos yaw)`. Pitch is positive looking up.
`me.pos` is at the player's **feet**. A player is about 1.8 tall with radius 0.4. Everyone starts near `(0, 0)`.

## You: `world.me`
`{ id, name, pos: Vector3, vel: Vector3, yaw, pitch, onGround, data: {}, emote }`
- Set `pos` to teleport. Add to `vel` for knockback or launch pads (`vel.y = 15`); control eases it back.
- `data` is sent to the other players (hp, team, what you hold). Keep it small and JSON only.
- `id` changes once when the room connects, so read `world.me.id` when you need it; do not cache it in setup.

## Others: `world.players`
`Map<id, { id, name, pos, yaw, data, emote }>`, not including you. Read only; positions are smoothed.
Everyone: `[world.me, ...world.players.values()]`.

## Movement and camera: `world.controller`
Set fields in setup or any time.

| field | default | meaning |
|---|---|---|
| `mode` | `'third'` | `'first'`, `'third'` (behind you), `'top'` (from above, world-aligned movement), `'none'` (you drive `camera` and `me.pos` yourself) |
| `speed` | 7 | run speed (0 freezes you) |
| `jump` | 8.5 | jump velocity, 0 disables jumping; when walking, a press just after an edge or just before landing still jumps |
| `gravity` | 22 | |
| `distance` | 7 | third person camera distance |
| `shoulder` | 0 | third person sideways offset (about 1 for shooters) |
| `height` | 18 | top view camera height |
| `sensitivity` | 1 | mouse look |
| `crosshair` | first person only | `true`/`false` to force |
| `action` | `true` | `false` hides the touch action button |
| `actionLabel` | `'ACT'` | its label, e.g. `'FIRE'` |
| `markers` | `true` | arrows on the screen edge toward friends and far balls out of view |
| `avatars` | `true` | `false` hides all player avatars |
| `genie` | `true` | `false` hides the genie, e.g. during a film |
| `emotes` | `true` | `false` turns off keys 1-4 and the touch emote button |

More values of `mode`:

| `mode` | what you get |
|---|---|
| `'side'` | 2D-style platformer on the z = 0 line, camera from the side |
| `'fighting'` | side view on z = 0, players face each other, camera frames both |
| `'iso'` | isometric view (uses `height`), movement turned to match |
| `'fly'` | mouse aims, Space up, Shift down |
| `'swim'` | free swimming below `controller.waterLevel` (default 0), walking above it; pair with `fx.water` |
| `'climb'` | third person; walk into a solid with `mesh.userData.climbable = true` and push forward to climb |
| `'grid'` | one tile per step, tile size `controller.cell` (2) |
| `'rts'` | WASD pans the camera, the avatar stands still; `world.cursor()` with `input.mouse.clicked` gives orders |
| `'vehicle'` | arcade driving: W/S throttle, A/D steer, Space brake. Players get a car by themselves; pick another with `world.ride` (see Riding) |
| `'follow'` | camera chases `controller.target` (an Object3D, e.g. a physics car's `chassis.object`) |
| `'orbit'` | mouse circles you, or `controller.target` |
| `'spectator'` | free camera |

`world.cursor()` is the ground point under the mouse. `world.cinematic([{ at: [x,y,z], look: [x,y,z], seconds }], done)`
plays a camera shot list. `world.shake(amount)` shakes it.

Movement: WASD or arrows, Space jumps, mouse looks (click locks the pointer; dragging also works).
Touch: left stick moves, dragging the right side looks, a tap is a click, buttons for jump and action.
Falling below y = -40 respawns the player near the origin. There is no fence around the world: add one if needed.

**What a player sees** without touching the mouse (third person): the camera looks slightly down, from about 4 up
and 7 behind. Something `d` in front of a player is on screen only if it is lower than about `6 + 0.35 * d`, and
nothing straight overhead is. So things meant to be seen in the sky (balloons, kites, fireworks, signs) belong low
and far: height 8 to 14 at 20 to 45 away. Phones are narrow, so keep the main attraction of a new feature close to
straight ahead of the start (toward -z), 8 to 25 away.

## Level
- `add(obj)`, `remove(obj)` (takes it out of the scene; it can be added again. The engine frees the graphics memory of things that stay out).
- `addSolid(mesh)`: collide with the mesh's axis-aligned bounding box (adds it to the scene if needed). Moving the
  mesh moves the collider, but it does not carry players. Ledges up to 0.45 high are stepped onto. A rotated mesh
  gets the bigger box around it, so build ramps with `ground(fn)` instead. `removeSolid(mesh)`.
- `ground(y)` or `ground((x, z) => y)`: the floor for players (default 0). Return `-Infinity` for a pit or the void.
  It draws nothing (`kit.terrain` draws and registers one). `groundAt(x, z)` reads it.
  Walking follows hills smoothly; a sudden rise over 0.45 blocks like a wall. Set the ground before placing things.
- `sky(topColor, horizonColor)`: gradient sky. Add fog yourself with `world.scene.fog = new THREE.Fog(color, near, far)`.
- Lights: add your own. If the scene has none after setup, the engine adds a sun and sky light.
- Shadows are on: set `castShadow` / `receiveShadow` on meshes and `castShadow` on one DirectionalLight
  (then widen `light.shadow.camera` left/right/top/bottom to cover the level). `kit.sky()` already has a sun with shadows.
  A spot light may cast shadows too; keep it to one or two, every one draws the scene again without WebGPU.

## Avatars
While a prompt shows (see Interact and Carry), the touch action button becomes it, even with `action: false`.
A game that sets `actionLabel` keeps its button, and the prompt gets a button of its own.
`world.input.touch` is true on touch screens: word your hints for it.

The engine draws every player as `kit.avatar(player)`, with a name tag (you are hidden in first person).
A player who picked no look wears a shirt colour taken from their name (from their id if they have none), so everyone sees the same one, again on their next visit under that name.
- `avatar(id = me.id)`: the Object3D for that player, or null. Add children to give them a sword or a hat.
  Position and yaw are set by the engine; `visible` too.
- `avatarFactory = (player) => object3d`: replace the look. Model it standing on y = 0, facing -z, about 1.8 tall.
  Set it in setup. `player` has `id`, `name`, `data`. It runs when players arrive, so do not use
  `world.rand()` in it (with `kit.character` pass `seed` and `add: false`). Put limbs in
  `userData.limbs = [{leg, arm, side: -1 | 1}]` to have them animated. Never use it for vehicles: see Riding.
- The normal body is a rigged person who idles, walks, runs, jumps, lands, swims, climbs, flies, sits and carries
  by himself. Terrain-aware foot placement and blended locomotion are enabled by default for this body; `world.anim.configureLocomotion({enabled:false})` restores the legacy gait. `footIK:false` disables only terrain foot placement.
- `setAvatarStyle('classic' | 'natural' | 'matte' | 'metal' | 'unlit')`: choose the game's standard avatar rendering in setup (or change it live); returns `true` for a supported preset, `false` otherwise. Classic is the original outline/toon style; natural is lit rough PBR, matte is flat shaded, metal is a metallic material, and unlit is a flat texture. The palette, skin/hair/pants, hat, player identity, body proportions, bones and collision remain unchanged. Existing attached accessories are not removed; custom factory bodies that do not use `kit.avatar` remain unchanged. These are material presets, not custom meshes or photorealistic bodies.
- `handTarget('L' | 'R', target, {playerId, offset, weight, seconds})`: reach with a built-in avatar toward a world point (`Vector3` or `[x,y,z]`), the local origin of an attached `Object3D`, or a current thing id. Offset `[x,y,z]` is object-local for objects/things, world-space for points. Default player is `world.me`, weight is 1; optionally expire after `seconds` (0 < seconds <= 60). Pass `null` as target to release; returns `false` on invalid input. A removed target releases automatically, reachable distance is bounded, and manually animated arms and riding take priority. Presentation only: no items are acquired or hit registered, and no new network state is sent. To show a remote reach, derive the goal from shared gameplay state on every peer.
  ```js
  world.setAvatarStyle('natural');
  world.handTarget('R', handle, {offset:[0, 0, -0.05], seconds:1});
  // ... release early if needed: world.handTarget('R', null);
  ```
- `setAvatarHands('articulated' | 'classic')`: opt into the standard body's visible finger skeleton. The default classic hand remains for legacy games. Articulated hands preserve the original wrist, replace only the rigid hand triangles with two compact procedural skinned meshes, and add `palmL/R` plus `thumbL1`–`thumbL3`, `indexL1`–`indexL3`, `middleL1`–`middleL3`, `ringL1`–`ringL3`, `pinkyL1`–`pinkyL3` (and R). The standard skin palette/material is reused. Existing animation clips still animate the original shared bones, while the optional digits have their own presentation-only pose. Compatible built-in bodies only; custom factory rigs are not re-skinned or auto-retargeted. Changing back to classic detaches the optional digit skeleton and keeps game accessories on the original wrist.
- `grip('L' | 'R', pose, {playerId, weight, seconds})`: with articulated hands enabled, blend a pose toward `open`, `relaxed`, `fist`, `cylinder`, `pinch` or `point`, or provide a complete map of three finite flex angles (degrees) for each of `thumb`, `index`, `middle`, `ring`, `pinky`. Angles clamp to the supported ranges; weight is 0–1; seconds may be 0 < seconds <= 60. Pass null to relax. Returns false for invalid options, unsupported actors or classic hands. No new network, grip-contact physics, item possession, hit detection, facial motion or authentication is inferred from a pose. Derive all remote grips from shared gameplay state on each peer.
- `npcAvatar({name, look, at:[x,y,z], yaw, add})`: build a game-authored humanoid with visible `NPC · name` label, same standard rig and validated numeric clothes/skin/hair/pants colors (`look.color`, `look.skin`, `look.hair`, `look.pants`, optional `look.hat`). Does not create or impersonate a network player or account, does not read user photos, and has no automatic AI; animate `npc.userData.rig.update(dt,{idle:1})` or other clips in the game loop. NPCs inherit the current standard art style and optional hands when created; the game's own actor can later call `npc.userData.setAvatarStyle`, `setAvatarHands` and `setGrip`. Call `npc.userData.dispose()` to remove the actor. `add:false` makes a detached object.
- `action('swing' | 'punch' | 'shoot' | 'throw' | 'use' | 'hit')`: one move of your arms, seen by everyone. Call it when a
  weapon or tool is used.
- `bone(name, id = me.id)`: a joint to hang things on, so they move with the body: `bone('handR')?.add(sword)`. Names:
  hips spine chest neck head armL foreL handL thighL shinL footL, and R. At rest a hand points down (-y) and faces -z.
  Null when the game made its own body.

## Riding
Anything a player rides goes through this: the body then sits at the wheel, straddles the saddle, pedals, or stands
sideways on the board, and everyone sees it. Never draw a vehicle around a standing player.
- `ride(kind, { color })`: get on now; `ride(null)` gets off; `world.riding` is the kind or null. Kinds: `car kart bicycle
  motorbike scooter skateboard snowboard surfboard hoverboard skis sled boat jetski horse plane`. Driving, camera, wheels,
  leaning and slopes are done. `controller.speed` still sets the pace. Space hops on boards, bikes and horses, and brakes cars.
  The plane flies. Boats, surfboards and jetskis stay on the water at `controller.waterLevel`.
- `vehicle(id, { kind, at: [x, z], rot, color, label })`: one parked in the world, shared; E gets on and off. Call in setup.
- `defineRide(name, { make: ({ color }) => object3d, pose, seat: [x, y, z], speed, turn, lean, hop, water, fly })` in setup, for
  your own (a dragon, a shopping trolley): model it on y = 0 facing -z; `seat` is where the bottom rests, or the soles
  when standing. Poses: `drive` (wheel 0.4 above and 0.42 ahead of the seat), `sit`, `sled`, `bike`, `moto`, `saddle`, `board`
  (sideways), `surf`, `ski`, `scooter`, `stand`. `speed` multiplies the walking speed (car 2.4).
```js
world.vehicle('board1', { kind: 'skateboard', at: [3, -2], color: 0xff5db1 });
```

## Emotes
`emote('wave' | 'dance' | 'cheer' | 'sit' | null)`; players use keys 1-4 or the touch button. Everyone sees it;
walking or jumping ends it. `on('emote', ({ name }, id) => {})` hears all of them, your own included.

## Input: `world.input`
- `down(code)`, `pressed(code)` (true on the frame it went down). Codes are `KeyboardEvent.code`
  (`'KeyE'`, `'ShiftLeft'`, `'Digit1'`); `'e'`, `'space'`, `'shift'` also work.
- `mouse`: `{ down, clicked, dx, dy, x, y }`. `clicked` is true for one frame. `x`,`y` are -1..1 screen
  coordinates for picking (0,0 while the pointer is locked): `raycaster.setFromCamera(world.input.mouse, world.camera)`.
- `move`: `{ x, z }` from keys or stick, each -1..1 (x right, z = -1 forward).
- Touch players have no keyboard. Use the action button (it is `mouse.down`/`clicked`), or add buttons with
  `hud.button('KeyF', 'DASH')`, which act as that key. Keys E (interact) and 1-4 (emotes) are taken.
- `aimDir(outVector3?)`: unit vector where you are looking (first/third person).

## Multiplayer
Each player runs the whole game. One player is the **host** (`world.isHost`; `world.hostId`). Alone, you are host.

- `world.shared`: the common truth (score, boss health, round, item positions). **Only the host writes it**; it is
  copied to everyone about 10 times a second. It may be empty at first on every machine: initialise it in `update`
  under `if (world.isHost)`, and read it defensively. Do not keep references to objects inside it; they are replaced.
  The host can change at any moment, so keep everything the next host needs in `shared`, and keep timers as
  countdowns or elapsed seconds, never as `world.time` values.
- `send(name, data, to?)`: an event to everyone including yourself, or only to player `to`
  (`to` = your own id stays local). Typical: a client sends `'hit'`, the host applies it to `shared`.
- `on(name, (data, fromId) => {})`: register in setup. Built-in names: `'join'` / `'leave'` (`{id, name}`),
  `'welcome'` (connected).
- Each player decides their own health and position; the host decides everything common.
- Limits: a message is at most 8 KB (so all of `shared` must stay well under that), about 14 events per second per
  player (more are queued, the oldest dropped). Send events for things that happen, never every frame.
- Other players' data comes from their machines: check types before using it.

## Shared things: `world.thing(id, spec)`
Use for anything that moves or changes and must look the same to everyone: balls, pets, doors, pickups, cars.
Call it with the same `id` on every player, usually in setup. It returns `{ id, object, state }` (the existing one
if the id is taken). `world.things` is the Map of them.

| spec | |
|---|---|
| `make(world)` | returns the Object3D (added to the scene for you); runs on every player |
| `state` | small JSON object, copied to everyone: `x, y, z, yaw, hidden` and your own fields |
| `fields` (optional) | typed field schema; only changed fields travel between full repair snapshots |
| `update(thing, dt, world)` | **host only**: change `thing.state` here |
| `onAct(thing, action, data, fromId, world)` | **host only**: a player asked with `act` |
| `draw(thing, dt, world)` | every player, every frame: looks only (spin, color from state) |
| `carry` | `true` or `{ label, range = 1.8, radius, bounce = 0.7, power = 11 }`: can be picked up and thrown |

The engine moves `object` from `state.x/y/z/yaw` (smoothly for non-hosts) and hides it when `state.hidden`, so move a
thing by changing state, never its object. Without `state.y` it stays on the ground at the height it was made.
- `act(id, action, data)`: any player asks the host to do something to a thing (`onAct`). The host takes at most
  8 a second from each other player (short bursts aside). Check in `onAct` that `fromId` is close enough and not too
  soon again. What `onAct` sends for another player goes out after the game's own events.
- `removeThing(id)`: removes it on this machine only, so call it on every player (or set `state.hidden`).
- Things made during play must be made by every player, from something in `shared` (check in `update`).
- State survives a host change. One thing's state is at most 2 KB; keep it far smaller, and have a few hundred
  things at most. Do not put functions or objects with methods in it.

### Typed fields and delta sync (opt-in)
Existing untyped things work exactly as before. For frequently changing state, declare the same `fields` on every client:

```js
world.thing('battery-door', {
  fields: {
    open: 'boolean',
    charge: { type: 'integer', min: 0, max: 100 },
    label: { type: 'string', maxLength: 32 },
    target: 'vec3',
  },
  state: { x: 0, z: -8, open: false, charge: 100, label: 'Battery door', target: [0, 1, 0] },
  onAct(thing, action, data, fromId, world) {
    const p = fromId === world.me.id ? world.me : world.players.get(fromId);
    if (action !== 'open' || !p || Math.hypot(p.pos.x - thing.state.x, p.pos.z - thing.state.z) > 2) return;
    if (thing.state.charge >= 5 && !thing.state.open) {
      thing.state.charge -= 5;
      thing.state.open = true;
    }
  },
});
```

- Supported types: `number`, `integer`, `boolean`, `string`, and `vec3` (three finite numbers). Optional `min`/`max` for numeric and vector types (default ±1e9); optional `maxLength` for strings (default/max 128 characters). State fields may be absent; use `delete state.field` to remove one. A vector is immutable, so assign a replacement tuple, not `state.target[0] = x`.
- `x, y, z, yaw, vx, vy, vz` (numbers), `hidden` (boolean), and `by` (string) are implicit and must not be redeclared. Up to 16 custom fields per thing; typed ids use letters, digits, `. _ : / -`, at most 96 characters. Unknown fields, wrong types and invalid bounds throw on local assignment; malformed wire messages are ignored without partial writes. Keep each complete typed snapshot, including its schema, under 2 KB and keep at most 256 active typed things in a room.
- The host sends only changed fields and removals between complete repair snapshots. Late joins, a missed revision and a host change recover from full snapshots. The server validates schemas, field values, bounds, host identity and revision chains before relay; guests also validate against their own declaration. This is still **host-owned**, not server-executed gameplay. Never trust host state as proof of an earned ranked result or real-value reward.

### Carry and throw
A `carry` thing has physics on the host (`state.vx, vy, vz`, holder `state.by`): it falls, bounces, rolls down
hills, hits solids, and gets kicked when a player walks into it. Players get a "Pick up" prompt, then E throws
where they look. It rides on top of the holder's head. Code: `carry(id)`, `throw(power?)`, `world.holding` (id in your hands, or null).
To launch one, set its `vx, vy, vz` in `update` or `onAct`. A goal is a host check of `state.x/z` in `update`.

## Interact
`interact(objectOrThingId, { label, range = 2.5, onUse(world, target) })`: shows a prompt when you are near; E or
tapping it calls `onUse` **on that player's machine** (to change something shared, call `act` or `send` there).
`target` is the object, or the thing for an id. Returns `{ remove() }`; one per target.

```js
// in setup: a door anyone can open
world.thing('door', {
  make: () => new THREE.Mesh(new THREE.BoxGeometry(2, 3, 0.2), world.kit.toon(0xb5763f)),
  state: { x: 0, y: 1.5, z: -8, open: false },
  onAct(thing) { thing.state.open = !thing.state.open; thing.state.y = thing.state.open ? 4.5 : 1.5; },
});
world.interact('door', { label: 'Open / close', onUse: () => world.act('door', 'toggle') });
```

## HUD, sound, effects
- `hud.text(key, text, pos = 'top-left')` (newlines allowed), `hud.bar(key, 0..1, label, pos = 'top')`,
  `hud.toast(text)`, `hud.clear(key)`. Calling every frame with the same key is fine.
  Positions: `top-left, top, top-right, center, bottom-left, bottom, bottom-right`.
- `sound(name, { at })`: `'hit' 'jump' 'coin' 'boom' 'win' 'lose'`; with `at` it is heard from there.
- `audio.music('happy'|'calm'|'battle'|'mystery')`, or `{ bpm, lead: [midi or null, ...], bass: [...] }`, or `null`
  to stop. `audio.volume('master'|'music'|'sfx', 0..1)`.
- **Spatial sound:** `world.audio.play(nameOrLibraryId, { at: [x,y,z], range: 50, gain: 1, delay: false })`
  returns a local handle with `id` and `stop()`. `world.sound(name, options)` accepts the same options.
  Replace `at` with `follow: mesh` or `follow: thing.id` for an emitter whose actual world position is
  updated each rendered frame (including parent transforms). Library MP3, OGG and WAV assets can use
  `loop: true`; stop a loop with its handle, or removal of the followed scene object automatically ends it.
  A stationary `at` is copied at the time of the request. The listener is the actual camera; attenuation
  falls from full gain within four metres to silence at `range` (smaller ranges scale the close radius).
  Range is 1–10,000 metres, gain 0–1. HRTF positioning is used when available, stereo panning otherwise.
- `world.audio.configure({ propagation: true, maxDelay: 1, speed: 343 })` opts into distance delay in seconds
  (distance / speed), bounded by `maxDelay` (0–2s) and configurable speed (100–1,000m/s). Disabled by
  default; pass `delay: false` for immediate feedback or `delay: true` for an individual sound. Delay
  is calculated at playback start, not continuously warped. It does not affect simulation timing.
- `world.audio.crossfade(nextLibraryIdOrTune, seconds = 1)` (0–10s) or `audio.music(tune, { fade })`
  blends from the existing music; a replacement library file loads before the old track fades. Pass
  `null` to fade to silence. `audio.duck({ level: 0.3, seconds: 0.5, attack: 0.05, release: 0.3 })`
  temporarily reduces only music volume, then releases to the user's existing level. Repeating
  a duck updates/extends it in local gameplay time. No extra audio files are bundled.
- `world.audio.list()` returns a copy of the last browser playback snapshot (not network state),
  with effect `id`, `name`, `kind: 'sfx'|'music'`, `loop` and `state: 'loading'|'scheduled'|'playing'|'fading'`;
  positional effects also expose `gain` and `distance`. Empty until browser sound is unlocked by
  interaction. Limits: 16 one-shot requests per frame, 16 simultaneous loop requests, 32 total
  effect voices, bounded decoded-file cache. Use player/room events if you want a sound on all clients.
  The exposed player sound preference still multiplies every bus. Audio is local, not authoritative,
  does not request microphone access, and is disposed on final frame teardown.

- A gamepad works by itself (sticks move and look, A jumps). `input.bind('dash', 'ShiftLeft', 'KeyK')` then
  `input.action('dash')` / `input.actionPressed('dash')`; `input.rebind('KeyI', 'KeyW')` remaps a key.
- `anim.tween(object.position, { y: 3 }, seconds, 'inOut'|'out'|'back'|'linear', done)`.
- `anim.clip(name, { partName: [[time, [rx, ry, rz]], ...] })`, `anim.mixer(object, clips).play(name, fade)` blends
  between clips on the object's named children. `anim.retarget(clip, { partName: 'otherName' })`.
  For bodies with two arms and two legs, from any tool: `anim.retarget(clip, { from: model, to: otherModel })` once both are loaded.
- `anim.ik([upper, lower], hand, target)`: bend a jointed limb so its end reaches a point.
- For a `world.model` with two arms and legs, from its `onLoad` on; each is set once, not every frame:
  `anim.feet(model)`: the feet stand on slopes, stairs and stones. `anim.look(model, target, { limit: 1.2 })` turns the head,
  `anim.reach(model, 'left'|'right', target)` brings a hand there: an object, Vector3 or [x, y, z]; `null` lets go.
- `anim.warp(object, { to: [x, y, z], clip: 'Vault', seconds, arc, face, from, until, then: 'Idle', done })`: a jump, vault or
  climb that ends exactly at `to`, whatever the length of the clip. Works without a clip too. The object must not be moved meanwhile.
- `anim.crowd(model, { members: [{ x, z, rot, scale, clip: 'walk', speed }, ...], clips: ['cheer'] })`: up to 4000 of one model in a
  few drawings, for spectators, zombies, armies. `crowd.set(i, { x, z, rot, clip })` moves one; `crowd.remove()`. They have no walls.
- `burst(vector3, { color, count = 16, speed = 6, life = 0.7, size = 0.15, gravity = 14 })`: particles.
- `shake(amount)`: camera shake, 0.3 small, 1 big. On a device that asks for reduced motion the picture stays still.
- `rand()`: seeded 0..1, the same sequence for every player. Use it in setup for level layout. Use `Math.random()`
  for things that happen during play (the host shares the result) and for spawn points.

## Building blocks for bigger games
These run on each player's own machine. Anything others must see goes in `world.thing` or `world.shared`.

- `world.after(seconds, fn)`, `world.every(seconds, fn)`: timers in game time; both return a cancel function.
- `world.machine({ idle: { enter(m), update(m, dt) { return 'next'; }, exit(m) } }, 'idle')`: state machine,
  `m.state`, `m.time`, `m.go(name)`, `m.stop()`.
- `world.entity({ object, vel })`, `world.destroy(e)`, `world.query('vel')`,
  `world.system('move', ['object', 'vel'], (e, dt) => {})`: entities with plain-property components.
- `world.prefab(name, (props) => ({ object }))`, `world.spawn(name, props)`.
- `world.scenes.define(name, { enter(world, scope), update(world, dt, scope), exit })`, `world.scenes.go(name)`.
  What you make with `scope.add / addSolid / entity / after / every / machine` is removed on leaving.
- `world.asset(key, () => geometryOrMaterial)`: make once, reuse. `world.use(plugin)`, `world.version`.
- A timer, machine or system that throws three times is switched off; the rest of the game keeps running.

## `world.physics`: rigid bodies
Add `physics: true` to the exported game object; without it `world.physics` does not exist. Use it in
`setup` and `update`. The host simulates. Give a body an `id` when everyone must see the same one.
- `const ph = world.physics;` `ph.body({ shape: 'box'|'ball'|'capsule', size, radius, at, type: 'dynamic'|'fixed'|'kinematic', id, color, mass, bounce, friction, layer, collides })`
  returns `{ object, position, velocity, push(v), setVelocity(v), moveTo(v), remove() }`. Players push bodies.
- `ph.joint(a, b, { type: 'ball'|'hinge'|'fixed'|'rope', anchorA, anchorB, axis, length })`, `ph.ragdoll({ at, id })`.
- `ph.vehicle({ at, id })` then `car.drive({ throttle, steer, brake })` in update; `car.chassis.position`, `car.speed`. With
  `controller.mode = 'follow'` and `controller.target = car.chassis.object` the player sits in it.
- `ph.shoot({ from, dir, speed, onHit({ body, player, point }) })`: projectiles.
- `ph.trigger({ at, size or radius, onEnter({ body, player }), onExit })`, `ph.raycast(from, dir, max)`, `ph.water({ at, size, level })`.
- Vectors are arrays or THREE.Vector3. `world.addSolid` meshes and the ground collide already; call
  `ph.refreshGround()` if you change the ground after the first frame. Bodies are local unless given an id:
  create shared ones in `setup` so every player makes the same ids.
- Only the host's calls move things. For a new shared car, crate or ball that players push, add `guests: true`
  (needs an `id`): `ph.body({ id, guests: true })`, `ph.vehicle({ id, guests: true })`. Then a guest's `push`,
  `spin` and `setVelocity` work within 12 m, and `drive` works while they sit in the car (first driver keeps it).

```js
// an enterable car for everyone: E (the action button on touch) gets in and out. Top of game.js: let car;
setup(world) {
  car = world.physics.vehicle({ id: 'car', at: [0, 1, -6], guests: true });
  world.interact(car.chassis.object, { label: 'Get in / out', range: 4, onUse() {
    const c = world.controller, out = c.target === car.chassis.object;
    c.mode = out ? 'third' : 'follow';
    c.target = out ? null : car.chassis.object;
    if (out) world.me.pos.x += 2.2; // step clear of the car
  } });
},
update(world) {
  const k = world.input;
  if (world.controller.target === car.chassis.object) car.drive({ throttle: -k.move.z, steer: -k.move.x, brake: k.down('Space') ? 1 : 0 });
}
```

## `world.play`: ready-made rules
Plain local data. For multiplayer, the host owns it and copies `x.save()` into `world.shared`; others `x.load(...)`.
- `play.fighter({ hp, armor, team, onDeath, onHurt })`: `damage(n, attacker)`, `heal`, `revive`, `alive`.
- `play.weapon({ damage, rate, range, ammo, reload })`: `if (w.fire()) ...`.
- `play.abilities({ dash: { cooldown, cost, run } }, { energy, regen })`: `use('dash')`, `cooldown(name)`, `energy`.
- `play.inventory({ size, stack })`: `add, remove, count, has, craft({ needs, gives }), slots`.
- `play.loot([{ id, weight, min, max }], rolls)` returns `[{ id, count }]`.
- `play.quests({ id: { title, goals: { wolf: 3 }, after, reward } }, { onDone })`: `start(id)`, `progress('wolf')`, `text()`.
- `play.dialogue({ start: { who, text, choices: [{ text, next, do, when }] } })`: `start()`, call `update()` each frame;
  it shows the text and choices (keys Z X C and touch buttons).
- `play.progress({ base, growth, onLevel })`: `gain(xp)`, `level`, `next`. `play.needs({ food: { max, drain } })`:
  `update(dt)`, `refill`, `ratio`, `empty()`.
- `play.builder({ wall: { color, size, solid } }, { cell })`: `cellOf(pos)`, `place(cell, 'wall')`, `remove(cell)`.
- `play.race([[x, z], ...], { laps, radius })`: `start(ids)`, `update(id, pos)`, `standings()`.
- `play.cards(list)`: shuffled; `draw(id, n)`, `play(id, index)`, `hands`.
- `play.match3({ cols, rows, kinds })`: `grid`, `swap(x1, y1, x2, y2)`, `score` (draw it yourself).
- `play.match({ min, countdown, seconds, rest, onPhase })`: host calls `update(dt, playerCount)`; `phase`, `left`,
  `score(id)`, `winner()`.

## Rooms, watchers and lag
The server fills public rooms of 24 one after another; players can also open private rooms and spectate. A
dropped player keeps the same id for 30 seconds. `world.spectating` is true for watchers (skip spawning them).
`world.net.ping` is the round trip in seconds; `world.net.positionAt(playerId, ago)` is where someone was up to
1 s ago, so the host can judge a shot fairly. The host is the authority for anything shared.
A watcher is not in the game: leave `world.me` out of score lists while `world.spectating`. Skip player-only hints
then too, testing it every frame because a later welcome can change it.

`world.net.observeRoom()` asks the server for connection facts (returns `true` when sent; limited to once per five seconds). `world.net.observation` is initially `null` and then `{ connectedMs, players, participation }`. `world.on('room-observation', (facts) => ...)` runs when the server responds. `connectedMs` is continuous connection time on this socket, capped at 24 hours; reconnect starts again. `participation` is only whether the connection has lasted 30 seconds, **not** evidence of active play, identity, a match win, or a reason to pay someone. Watchers/offline worlds cannot request this. Old custom events with this name are reserved.

`world.net.competitive` is an optional server-owned **non-financial** circles duel on operator-allowlisted published public-room revisions only. `join()`, `choose('spark'|'wave'|'stone')`, `leave()`; boolean return means request sent, not accepted. Read `status` (initially null) or subscribe via `world.on('competitive-status', (state) => ...)`. Three simultaneous-choice rounds; wave beats spark, stone beats wave, spark beats stone. States waiting/busy/unavailable/round/locked/resolved/finished/aborted; the server owns scores, deadlines and finish receipts. A disconnect or timeout aborts without a receipt. Do not use this to certify arbitrary client gameplay, identity, prizes or rewards. Game code cannot enable the service; see [competitive room budgets](../docs/COMPETITIVE-ROOM-BUDGETS.md).

## Saves, achievements, persistent worlds
- `world.save.get()` / `world.save.set(data)`: this player's progress in this game, 16 KB of plain data, ready in
  `setup`.
- `world.award(id, title)`: an achievement on the player's profile (id: letters, digits, - and _).
- `world.keep(data)` (host only, 6 KB) and `world.kept`: a snapshot that survives the room emptying. Restore from
  `world.kept` when `world.on('welcome', ...)` fires and you are the host; call `keep` when something changes.
- All of it comes from players' browsers: fine for progress, never for anything of value.

## `world.wallet` (Solana)
Only when the wish asks for wallets or tokens. The app shows the player every request in its own window; a game never
sees a key. All calls resolve to `{ ok, error?, signature?, warning? }` and never throw, so always handle `!ok`.
With `ok: true` and a `warning`, the action succeeded but balances may be stale. Call `refresh()` and never repeat the payment.
- `await connect()`: call it from a press or a prompt, never in `setup`. Then `address`, `network { id, name, test }`,
  `sol`, `tokens [{ mint, amount, symbol, name, nft }]`, `nfts`, `amount(mint)`, `holds(mint, min = 1)`. `await refresh()`
  looks again. `world.on('wallet', () => ...)` fires on every change.
- `await send({ to, amount, mint?, note? })`: one payment, SOL when `mint` is missing.
- `await startSession({ to, mint, limit, minutes = 30, note? })`: one approval, then `await spend(amount)` pays `to`
  without asking until the limit or the time is used up. `endSession()`. Tokens only.
- **The game's own token.** Its owner sets it up in the studio's Token panel; you use the ids found there, and cannot
  change prices. `await refresh()` in `setup` fills `shop` (null when there is none): `{ symbol, items, gates, rewards }`.
  `balance`, `owns(itemId)` (how many), `open(doorId)`. `await buy(itemId)` pays, or crafts when it is made from other items;
  `await use(itemId)` takes one away; `await burn({ amount, note? })`; `await claim(rewardId)` pays the player.
  `await prove()` adds the connected wallet to the player's account: doors and rewards count only such wallets, so call it
  when a door is shut. Show the price or least amount next to every such button.
- Addresses and mints come from the wish; never invent one. All of this reaches the game through the
  player's own browser: fine for skins, powers and doors inside the game, not for prizes of value. Only a door set to guard
  the whole game is kept by the server. The game must stay playable without a wallet.

## `world.ai`, `world.gen` and menus
- `ai.agent(object, { speed, brain(agent, dt) })`: walks on the ground around solids. `goTo(point)`,
  `follow(player or object, gap)`, `wander(radius)`, `stop()`, `moving`. `agent.talk(dialogueTree)` adds a Talk prompt.
  Host moves shared characters and copies the position into a `world.thing`.
- `ai.path(from, to)` returns points or null. `ai.bt.sequence / selector / when(test) / do(run)` build behavior trees
  to call from `brain`. `ai.boss(fighter, [{ below: 0.5, enter() {} }])`, call `update()`.
- `ai.society({id,startMinute:480,minutesPerSecond:8})` installs a bounded host-owned, fictional persistent NPC society.
  `society.add({id,name,faction,at:[x,y,z],look,speed,balance,stock:{ore:5},needs:[{item:'ore',minimum:3,price:2}],routine:[{at:480,kind:'work',to:[x,y,z],item:'ore',quantity:1}]})`.
  Slots repeat each fictional day: idle/work/rest/trade/social; trade and social also use `with:<NPC id>`, trade needs item/quantity/price. Labeled NPCs path around registered movement solids; `visual:false` defines a fictional inventory actor, never a player identity; `manual:true` permits `setPosition(id,[x,y,z])` and skips autonomous routines. `stockDelta(id,item,delta)` is a host-only hook for validated game pickups/spends.
  `get(id)`, `list()`, `minute` expose copied observations; `remember(id,kind,otherNpc)`, `relationship(id,other,delta)`, `reputation(id,faction,delta)`, `joinFaction(id,faction)` change bounded fictional state; `trade(buyer,seller,item,quantity,price)` and `fulfill(issuer,questId,supplier)` require actual nearby fictional actors, valid inventory and credits. Short ID-only memories, emotional mood, faction membership and deficit-driven restock quests synchronize via typed state. Host mutations only; malicious host not prevented, never real-value rewards.
  `snapshot()` and `restore(data)` give explicitly validated, layout-pinned game saves; compose with normal world.keep/save within existing budgets. `dispose()` removes the society. Caps: 2 societies × 8 actors, 8 slots, 7 memories, 4 relationships/reputations/items, 1 quest per actor. See [persistent NPC societies](../docs/PUMP-ENGINE-PERSISTENT-NPCS.md).
- `gen.dungeon({ width, height, rooms })` returns `{ rows, rooms }` for `fx.tilemap(rows, { '#': { color, height } })`.
- `gen.weather('rain'|'snow'|'fog'|'storm'|'clear')`. For rolling or procedural terrain use `kit.terrain`.
- `hud.menu(title, ['Sword', 'Bow'], (index, item) => {})` (up to 5; keys and touch buttons; `hud.menu(null)` closes),
  `hud.map([{ x, z, color }], { radius })` each frame for a mini map, `hud.board(title, { name: score })`.

## `world.graphics` and `world.surfaces`: graphics quality and material craft
- `world.graphics.configure({ quality: 'auto'|'low'|'balanced'|'high', exposure: 1 })` declares an optional author
  preference and calibrated scene exposure (0.25–4). Defaults are adaptive `auto`, ACES filmic tone mapping, sRGB output.
  The player's device-local Graphics selection can override the render tier without changing simulation or saves.
  `world.graphics.get()` reports the active tier and budgets, including pixel ratio, shadows, bloom and reduced motion;
  `world.graphics.tier` and `world.graphics.reducedMotion` are convenient read-only presentation hints.
  (`world.graphics.profile`: `desktop`, `integrated` graphics, `mobile` or `software`, says what the picture is made on.) Never use them
  to decide score, hit detection, game time, collisions, movement, world layout, networking or any other shared rule.
- On WebGPU, auto first draws up to 40% fewer pixels a side and rebuilds the full size from several frames, and lowers quality only when that does not help.
- Auto aims for 60 frames a second on a desktop. Integrated graphics and phones try for 60 with fewer pixels, and give up shadows and detail only below 30.
  When the game's own `update` takes most of a frame, quality stays, since lowering it would not help: `world.graphics.get().diagnostics.limitedBy` is then `'game'`, so make that code faster.
- Auto starts from browser capabilities and adapts after sustained frame-pressure windows; low reduces resolution and
  omits shadow maps and bloom, balanced retains budgeted shadows and authored glow, high permits finer shadows,
  resolution and anti-aliasing for post-processing when applicable. These are budgets, not guaranteed FPS or GPU tiers.
  The player can change the selection live; do not set it every frame or manipulate renderer internals to override it.
- `world.surfaces.material('stone'|'wood'|'ceramic'|'brushedMetal'|'paintedMetal'|'rubber'|'cloth',
  { color, roughness, metalness, detail })` returns a fresh physically based `MeshStandardMaterial` with optional
  small tileable procedural normal-detail map. All options are optional, `detail:false` disables the texture.
  Reuse the returned material across matching meshes; caller owns that material, engine owns the shared maps.
- `world.surfaces.environment('daylight'|'studio'|'dusk'|null)` installs a small cached, directional, prefiltered
  reflection/indirect-light probe for PBR materials. This is not a skybox, ray tracing or global illumination. It does not
  replace background, fog, existing direct lighting or gameplay; pass `null` to restore the previous environment.
  For deliberately toon-shaded scenes, keep using `world.kit.toon` unless the requested art direction calls for PBR.
- For physically based 3D environments, opt into restrained screen-space contact grounding with
  `world.graphics.configure({ ambientOcclusion:true, occlusionRadius:.75, occlusionStrength:.4 })`.
  It samples the rendered scene's depth to darken nearby geometry around seams, corners and contact
  points; it is approximate, not ray tracing, baked AO, or global illumination. Radius is in world units
  (.15–2.5), strength 0–.7. It uses 12 taps at high, 6 at balanced, and is disabled at low, in
  staged handoff, or without HDR buffer support. The effect bounds render resolution to 3.15 million
  pixels at high and 1.57 million at balanced; cost is visual only. For illustrative, flat or
  highly transparent styles, omit it or keep strength low. `world.graphics.get()` reports
  `occlusionRequested`, `ambientOcclusion` (allowed), `occlusionActive` (rendered) and `occlusionTaps`.
  Normal maps, under-object lighting and genuinely authored shadows still matter.
- For high-detail 3D scenes on balanced/high devices, `world.graphics.configure({spatialUpscale:true,
  renderScale:.75, upscaleStrength:.28})` renders a smaller internal image then presents it at the bounded
  display resolution using bilinear spatial reconstruction and neighborhood-limited contrast sharpening.
  `renderScale` is .6–1, `upscaleStrength` is 0–.5. Auto reduces render resolution before lowering the tier.
  `pixelRatio` describes scene input, `displayPixelRatio` describes intended output, and `upscaleActive`
  indicates a rendered pass. Low, staged, or unsupported HDR contexts fall back to ordinary rendering;
  the spatial-only path copies the reduced, normally tone-mapped framebuffer on the GPU to retain authored colors. The spatial filter uses no temporal history, motion vectors or AI. It is **not TAA, TSR, DLSS or FSR**.
  At strength 0 the filter only performs bilinear spatial upscale. It cannot recover missing detail.
- Projected size LOD: `world.graphics.trackLOD(root,{radius:2,levels:[{object:near,pixels:Infinity},
  {object:medium,pixels:100},{object:far,pixels:40}]})`. Radius is local to the root and scaled with its
  world transform, with optional local Vector3 `center`. The threshold uses projected **scene-buffer
  pixels**, camera zoom and tier, with hysteresis. Existing distance-based tracks remain unchanged.
  For **unmodified**, opaque decorative Box/Plane/Sphere/Cylinder/Cone/Torus primitives, the simpler
  `world.graphics.trackPrimitiveLOD(root,original,{static:true,screenPixels:[90,42]})` builds bounded
  reduced-segment representations, keeps the original direct child and exact local bounds, and returns
  true only if useful levels are generated. Use a separate deterministic collision root and do not
  animate or edit these visual children without first calling `untrackLOD(root)`. This is not arbitrary
  mesh decimation or a loader for rigged/alpha/custom-shader/modified meshes.
- Static instancing: `world.graphics.batchStaticDecor(root,meshes,{static:true})` accepts 2–256 visible,
  opaque, direct sibling meshes with the **same** geometry, material and render flags. The returned
  InstancedMesh renders their existing local matrices in one batch; original mesh identities and
  transforms/collision data stay intact and only their visibility is changed. Call
  `releaseStaticDecor(root)` before editing/animating/removing those meshes. Unsupported groups return
  null without changes. This does not automatically batch gameplay objects, skinned meshes, translucent
  materials or per-object shader hooks. Generated LOD/batch counts are diagnostics, not measured FPS.
- `world.streamTexture({low,balanced,high,role:'color',repeat:1})` accepts existing library PNG/JPEG/WebP
  IDs of **the same authored image** at low (max 512px), balanced (max 1024px) and high (max 2048px).
  The low image is requested first, then only the selected tier variant; it keeps one stable texture
  identity and role-correct color space (`normal`, `roughness`, `metalness`, `ao`, `linear` are linear).
  Changing quality restores the cached low fallback while requesting a higher appropriate image;
  stale decodes are discarded. At most 32 streams and two image loads run together. Source bytes are
  standard image files with network compression, not GPU-block transcodes. `textureStreamStatus()`
  reports streams, active/queued requests, tier counts and estimated base decoded bytes (excludes
  mip overhead and cached low CPU memory). Load/size failures use the best available lower image.
- Authors with **already transcoded** GPU blocks can call
  `world.graphics.compressedTexture({format:'bc1',width:128,height:128,role:'linear',mips,fallback})`.
  Supported descriptors: BC1, BC3, ETC2 RGB/RGBA and ASTC 4x4 (`'bc1'|'bc3'|'etc2-rgb'|'etc2-rgba'|'astc-4x4'`).
  Role is `'linear'` or `'color'`; dimensions power-of-two 4–2048; each mip is an exact-size Uint8Array,
  either base-only or the complete pyramid. The actual WebGL extension and color role must be supported
  or the original fallback Texture is returned. Creation is bounded to 16 MiB owned blocks and 32 textures;
  `releaseCompressedTexture(texture)` frees only an owned compressed resource.
  See `graphics.get().diagnostics.textureCompression` for the exact advertised formats/roles. No KTX2/Basis
  web-worker transcoder, raw KTX upload, automatic GPU conversion or weakened sandbox permissions.
- Art direction: preserve silhouette and visual contrast; use a limited material family, a dominant key and gentle fill,
  atmospheric depth, authored landmarks and just enough surface detail to read from the normal camera. Make the game
  readable with bloom and shadows off. Test real screenshots and compact viewport without claiming native GPU speed.

## `world.art`: one look for the whole game
- `world.art.use('golden')` in setup sets sky, sun, fill, mist, exposure and finishing colours that belong together, the same on
  strong and weak devices. Use it instead of `kit.sky`, `world.sky` and own sun or sky lights. Looks: `storybook`, `dream` (cel
  shaded); `golden`, `overcast`, `alpine`, `desert`, `noir`, `neon`, `bunker` (physically based). `use(null)` ends the finishing.
- Change a little, not all: `use('neon', { palette: { accent: 0x33aaff }, light: { fill: 1, mist: [20, 120] }, grade: { contrast, saturation,
  brightness, warmth, vignette }, exposure, bloom })`. A finish applies to the picture, never to the HUD.
- `art.material('base'|'secondary'|'accent'|'goal'|'danger', options)` and `art.color(role)`: build with these. Keep goal and danger for
  what they say. The roles are those of the game's style note.
- `art.fit(object, { strength: 0.5 })` brings a model or kit thing nearer to the look, for example in a model's `onLoad`.
  `art.check()` lists plain colours that belong to no role.

## Curated visual assets, materials and modular interiors

These APIs are optional and do not change existing games. The asset library is free for commercial use: pinned, same-origin CC0 model and image files load only when referenced. They are separate from a player's private asset library. Use exact stable IDs and match the requested art style; do not invent assets or assume the library contains every genre.

- `world.curated.list()` returns the immutable curated manifest (IDs, license, provenance, size and dimensions).
- `world.curated.model(id, {at:[x,z], y, height, scale, rot, solid, add, onLoad})` returns an immediate group using an exact model ID from world.curated.list(); the model fills in asynchronously. Collision is opt-in, with deterministic manifest dimensions; the default is decorative. `world.curated.release(root)` releases that instance; reuse where possible. The manifest's rigged entries expose only explicit supported clips; use `world.curated.play(root,clip,{loop:true,speed:1})` and `world.curated.stop(root)` for independent cosmetic animation (not movement/collision). The CC0 `quaternius-mannequin` is a stylized articulated asset, not a photoreal character.
- `world.curated.texture(id, {repeat, pixels})` returns an immediate texture with the correct role/color space; share maps across surfaces. `world.curated.status()` reports counts by readiness, and `world.curated.ready()` resolves when outstanding loads settle. Do not block setup or shared simulation on network-dependent assets.
- `world.surfaces.material('concrete'|'concreteStained'|'paintedSteel'|'rustedSteel'|'bareSteel'|'ceramicTile'|'rubberFloor'|'dampConcrete'|'safetyStripe', {wear, meters, detail, color, maps})` provides aged PBR material families. Use metre-scaled geometry with `world.surfaces.meterUV(geometry)` for box or plane geometry. Use the shared concrete scan where appropriate; original procedural maps provide a fallback. See the [industrial surface guide](../docs/INDUSTRIAL-SURFACES.md).
- `world.interiorLighting.configure({preset:'facility', ambient, fog, exposure})` adds opted-in indoor fill, fog, environment lighting and bounded local practicals. `world.interiorLighting.fixture({at:[x,y,z], direction:[dx,dy,dz], style:'fluorescent'|'warm'|'emergency', intensity, range, shadow, visible})` creates a fixture object. `setPower(root,on)` controls a fixture's local presentation and `remove(root)` releases it; the runtime selects a few nearby light sources, never a light per decorative lamp. Use separate shared state for gameplay effects.
- `world.facility.build({layout, at:[x,z], cellSize, height, seed, decorate})` builds modular connected interiors. Layout is an array of strings: `S` spawn, `C` corridor, `J` junction, `P` power, `R` storage, `L` lab, `E` exit, `.`/space void. The spawn cell is centered at `at`; all other cells are offset in metres. It returns `{root, anchors, spawn, exit, contains(x,z), remove(), stats}`. Walls/doorways have deterministic collision; set ground rules separately. `remove()` releases the build and its colliders.
- `world.surfaces.material('brick'|'plaster'|'roofTile'|'asphalt'|'cobblestone'|'planks'|'floorboards'|'marble'|'carpet'|'bark'|'rock'|'soil'|'gravel'|'sand'|'snow'|'turf'|'leafLitter'|'gold'|'copper'|'chrome'|'glass', {color, wear, meters})` covers buildings, streets and land. `color` tints. Sizes are true when texture coordinates are in metres: `world.surfaces.meterUV(new THREE.PlaneGeometry(60, 60))`; for other shapes pass `meters: [w, h]`, the size one 0..1 of the coordinates covers. `world.surfaces.kinds` lists every kind.
- `world.building.build({style:'cottage'|'townhouse'|'office'|'warehouse', at:[x,z], turn:0..3, size:[w,d], floors, seed, walls, color, interior, furnish, lights})` makes a realistic building one can enter: open door (on +z, turned by quarters), stairs when it has several floors and is at least 7 m deep, furnished rooms, windows, roof, collisions. All but `style` and `at` optional; `seed` varies colours and contents. Returns `{root, door:{outside,inside}, rooms:[{kind,floor,x,y,z,w,d}], footprint, contains(x,z,y), stats, remove()}`: put loot, people and goals at `rooms`. Set the ground first, and keep it flat under a building.
- `world.nature.scatter({kinds:['oak','birch','pine','deadTree','bush','fern','rock','boulder','log','stump'], area:{x,z,r}|{x,z,w,d}, count, scale:[0.8,1.2], avoid:[building, {x,z,r}], seed, solid})` grows lifelike plants and stones that move in the wind and get simpler with distance. Trunks and stones are solid. Returns `{root, count, spots, remove()}`. Use one call for trees and one for undergrowth. For realistic scenes use these; for cartoon ones keep `world.kit`.
- `world.graphics.configure({preserveArt:true})` is opt-in for a consistent palette, lighting and assets across quality tiers. Auto scales resolution, adjusts distant decorative LODs and caps shadow/effect budgets. `world.graphics.trackLOD(root,{levels:[{distance:0,object:near},{distance:30,object:far}]})` registers explicit silhouette-equivalent decorative representations; children belong directly to `root`. Never vary collisions, objectives, scores or shared rules by device quality. See the [adaptive art guide](../docs/PUMP-ENGINE-ADAPTIVE-ART.md).

The `underground-facility` starting world demonstrates these pieces together with player movement, actual objectives and retry. It is a visual/functional reference slice, not a hardware performance certification, global illumination renderer or complete game generation guarantee.

## Opt-in large worlds (up to 1,000 square miles)

New web projects already start in a bounded, streamed open field. The built-in `world.largeWorld.openField()` configures the same collision, extent and coordinates across both backends while selecting compatible visuals. Native WebGPU uses the shared material contract; explicit premium shader-dependent scenes retain tested legacy WebGL until native ports exist. For explicit open-world requests beyond or changing that foundation, use `world.largeWorld.build({areaSquareMiles:1000,seed:47,chunkMeters:256,detailStep:4,viewRings:4,chunksPerUpdate:2})`. It returns one finite, deterministic world handle. The grid-snapped extent is at most 1,000 mi² (about 50.89 km per side); the default realizes 999.85 mi². Legacy small games are unchanged. The full map is not all resident or hand-authored. `horizon:4000` (1000 to 8000 metres, default 0) also draws the hills beyond the loaded chunks, on WebGPU only and only to look at; set `scene.fog` far enough away to see them.

- `world.bounds` is not needed: use `terrain.bounds`, `terrain.contains(x,z)`, `terrain.heightAt(x,z)`, `terrain.chunkAt(x,z)`, `terrain.describeChunk(cx,cz)`, `terrain.stats()`, `terrain.dispose()`. Height samples and collision work whether or not graphics are resident. Keep positions in absolute metres. Camera/world positions remain 64-bit JS; tile meshes are local and only a bounded neighborhood is drawn.
- `terrain.regions` lazily supplies authored/scattered props. Use `register({id,at:[x,z],kind:'tree'|'rock'|'box'|'marker'|'curated',size:[w,h,d],asset,solid,persistent})`, `scatter({id,kind,count,size,scale,biomes})`, `patch(id,{removed,activated,value})`, `snapshot()`, `restore(data)`, `stats()`. Only near colliders and bounded local visual groups exist; explicitly save the sparse snapshot with the game's own save logic and validate shared changes. Distant props are not globally simulated.
- Use `terrain.update([x,z])` after a safe deliberate fast travel; set player Y from `terrain.heightAt`, reset velocity, and choose destinations inside bounds. The runtime streams during traversal, primes regional colliders before motion, constrains the local character at finite edges, and disposes terrain and region resources on replacement. Explicit player/vehicle logic and non-player objects remain the game's responsibility.
- `world.interest.configure({enabled:true,avatarDistance:300,thingDistance:250,hysteresis:.15})` filters local rendering of distant avatars and optionally decorative `world.thing` specs with `interest:'decorative'`. Does not suppress state, host ticks, commands, saves or room events. Global positions and the existing 24-seat room cap remain unchanged.
- A bounded spatial index accelerates world AABB queries without changing ordered collision semantics. The legacy small-world Rapier terrain is a fixed local patch, so `physics:true` is not compatible with this streamed terrain today; use the analytic character controller and explicit local collision proxies.

The `baseHeight` option (default 12 m, range –1000 to 1000) and `appearance` (`'meadow'` or `'natural'`) option select base elevation and terrain palette independently of streaming. Set `relief:0,baseHeight:0,appearance:'meadow'` for the universal flat starting field. Existing builds retain their previous terrain defaults.

The [large-world terrain](../docs/PUMP-ENGINE-LARGE-WORLD-TERRAIN.md), [regions](../docs/PUMP-ENGINE-LARGE-WORLD-REGIONS.md), [spatial precision](../docs/LARGE-WORLD-SPATIAL.md), [local interest](../docs/PUMP-ENGINE-LARGE-WORLD-INTEREST.md) and [expedition](../docs/PUMP-ENGINE-LARGE-WORLD-EXPEDITION.md) guides cover limits and examples.

## `world.fx`: rendering extras
- `fx.water({ at, size, color, wave, realistic })` (`realistic: true` adds ripples, gloss and the sky's reflection at low angles;
  tune with `ripples`, `mirror` 0..1 and `sky` colour), `fx.light({ at, color, intensity, range, kind: 'spot', target })`.
- `fx.water({ ..., surfaceEffects:true })` adds local player splashes and wakes only near that surface. For boats and other moving objects, use `fx.waterEffects.track(object,{level:0,width:1.2,minSpeed:.7,contactHeight:.65,contains:(x,z)=>true})` and stop the handle when done. `level` can be a function; use the real water boundary, not an unbounded function. Standalone `fx.waterEffects.splash({at:[x,y,z],strength:2})`, `ripple({at,radius,duration})`, and `stream({from,to,width,speed})` create bounded decorative surface, splash and waterfall accents. `waterEffects.stats()` reports budgets. They do not affect waves, flotation, collision or game RNG.
- `terrain.edits.dig({at:[x,z],radius:12,depth:3})` and `sculpt({at,radius,depth})` edit the active large-world canonical height lattice. Dig always lowers; signed sculpt can raise or lower. The brush radius must be at least `detailStep`, at most `min(256,32*detailStep)`; one edit changes at most 16m vertically, with total ±64m per sample and 16,384 modified samples per world. Collision updates immediately; affected visual chunks rebuild within ordinary streaming budgets. No caves or overhangs. Save and validate `terrain.edits.snapshot()`, `restore(snapshot)`, `clear()`, `stats()` explicitly; synchronize only authoritative edits.
- `fx.shallowWater.build({at:[x,z],cells:[24,24],cellMeters:2,conductivity:2,auto:false})` is a local finite-volume height-field flowing-water solver, not 3D liquid physics. `grid.fill(x,z,metres)` adds or drains a cell depth; `grid.step(1)` advances one 0.1s fixed step and samples actual terrain, including digs. `depthAt(x,z)`, `levelAt(x,z)` (negative infinity when dry), `flowAt(x,z)` (two-axis transport estimate), `snapshot()`, `restore(snapshot)`, `stats()`, `stop()`. Up to 4 grids of 48×48 cells; opt into `auto:true` for local decorative flooding or step on game authority. Existing fixed-level swimmers/boats are unchanged; callers must wire local water height to their logic.
- `fx.roomSmoke.build({at:[x,y,z],size:[12,5,12],cells:[16,8,16],wind:[0,.2,0],auto:true})` creates a coarse local signed-distance field from actual solid AABBs and conservative occupancy. `room.inject([x,y,z],amount)`, `setWind([x,y,z])`, `impulse([x,y,z],{velocity:[x,y,z],radius:2})`, `step(n)` (0.1s fixed steps), `refresh()` after collider changes, `densityAt(x,y,z)`, `distanceAt(x,y,z)`, `occupiedAt(x,y,z)`, `blocksSegment(from,to)`, `stats()`, `stop()`. Up to 3 rooms, 4,096 voxels and 128 overlapping solid AABBs each. Smoke transport cannot cross occupied cells and uses bounded billboards, not volumetric lighting or physical smoke. Pass `collider: room` to `fx.emitter` to stop particles crossing room solids. See [water, terrain and room smoke](../docs/PUMP-ENGINE-WATER-TERRAIN-SMOKE.md).
- `fx.emitter('fire'|'smoke'|'snow'|'rain'|'sparkle'|'embers'|'mist', { at, rate, color, size })` returns `{ at, stop() }`.
  `many: true` allows storms: `rate` up to 40000 a second, for snow or rain over a wide `spread`. Needs WebGPU; otherwise it is an ordinary emitter.
- `fx.lod([[0, near], [30, far]], { at })`, `fx.instances(geometry, material, count, (i) => ({ at, rot, scale }))`.
- `fx.sprite(rows, { k: 'black', r: '#f33' }, { at, height })`: pixel art from strings; pass an array of frames to animate.
- `fx.tilemap(['####', '#..#'], { '#': { color, height, solid } }, { at, tile })`: levels from strings.
- `fx.post({ bloom, threshold, occlusion, bounce, reflect, haze, hazeTop })`: opt-in glow on bright things. `occlusion` 0..1 darkens corners and contact points, `bounce`
  0..3 lets lit things lend their colour to what is near; `reflect` 0..1 mirrors what is on the
  screen in polished flat floors (material roughness below 0.5) and in `fx.water`; `haze` 0..1 is mist that shows beams of the sun and of the nearest 8 lamps (0.02..0.15
  outdoors, 0.3..0.8 in a room), thinning out up to the height `hazeTop`. All default to 0 and need WebGPU. With any of the last four, frames are added up, which smooths
  edges and grain by itself. For these without glow pass `bloom: 0`.
  Effects can be reduced or disabled by the display's quality tier.
- `fx.probes({ at, size, spacing, strength })`: light that bounces through a room or building, WebGPU only. `at` is the middle and `size` the
  metres of the box, `spacing` 1..3 for rooms. Call it at the end of setup, once walls and lamps are there; it is worked out in the first
  seconds. Returns `{ bake(), stop() }`: call `bake()` after walls or lamps change (`interiorLighting.setPower` does so itself). At most 4 boxes.
  Without WebGPU nothing is added, so keep enough fill light for the game to be playable.
- `fx.impact({ at, color, radius, duration })` creates a short decorative contact ring and radial sparks, returning a `stop()`
  handle. Bounded shared pool. Use on actual hit, landing, reward or interaction events; no gameplay collision or score.
  Particle density respects the display quality and reduced-motion preference.
- `fx.trail({ at, follow, color, width, duration })` returns `{at, object, stop()}`. Either provide an Object3D as `follow`
  or move the returned world-space `at` vector. Short fading camera-facing trails use up to 32 samples; width is 0.005–3
  world units and duration 0.1–1.4s. Stationary trails fade; reduced motion disables the trail. Use for visible movement
  or effects with clear gameplay cues even when the trail is omitted.

## `world.kit`: ready-made cartoon things

Everything is built from code (no textures, no canvas) and works headless. Use it before hand-building meshes.

**Placing.** Most factories take `o = {at:[x,z], scale, rot, solid, add}` and return an Object3D that already
stands on the ground and is in the scene. Without `at` a free spot is picked (`area` says where).
`solid:false` removes collision; `add:false` returns the object unplaced (for a `world.thing` `make`).
`world.remove(obj)` also removes its collision. Randomness comes from `world.rand()`, so every player
builds the same world: make the same kit calls in the same order on every player (in `setup`, never only
on the host or only after a local input).

**Areas** (`area`): a radius, `{at:[x,z], radius}`, `{x,z,w,d}` or `[minX,minZ,maxX,maxZ]`.
**avoid**: list of `[x,z,radius]`, `{at:[x,z], radius}` or kit objects.

### Scenery
- `kit.sky({top, bottom, clouds})`: gradient sky, sun, drifting clouds, fog and the lights with shadows.
  `clouds`: number or `false`. Call it once; you need no lights of your own.
- `kit.terrain({size=110, hills=1, color, flat=16, woods, paths})`: rolling grass field, registers
  `world.ground`. `flat` is the radius of the level middle, `hills:0` is flat, `woods:false` drops the far
  ring of trees, `paths: [[[x,z],...]]`. Calling it again replaces the land (do it before placing things).
- `kit.path(points, {width=2.4, color})`
- `kit.grass({count=900, area, avoid, color, scale})`, `kit.flowers({count=150, area, avoid, colors, scale})` -
  instanced, sway. Ponds, paths and buildings added later clear them.
- `kit.meadow({density=6, reach=45, area, avoid, color, scale})`: thick grass around the camera wherever it goes, for
  forests, fields and `world.largeWorld`. `density` is tufts per square metre near by (at most 30), `reach` metres (at most 120).
  One is enough. Keeps off paths, water and buildings. Without WebGPU it becomes ordinary `kit.grass` near the middle. Only to look at.
- `kit.tree({kind:'round'|'apple'|'pine'|'blossom'|'autumn'})`, `kit.bush({berries})`, `kit.rock()`
- `kit.pond({at, radius=6, depth, color})`: digs the terrain and fills it. `kit.waterAt(x,z)` is the water
  height there, or `-Infinity`.
- `kit.fence(points, {closed, color, height=1})`: `points` are `[x,z]`, at least two.
- `kit.barn({color})`, `kit.house({color, roof})`, `kit.windmill({speed})`: level the ground under them.
- `kit.sign('text', {color, ink})`: up to 4 lines of 12 characters (A-Z, 0-9, simple punctuation).
- `kit.butterflies({count=14, area, colors})`

### Creatures and toys
- `kit.animal('sheep'|'cow'|'chicken'|'pig'|'duck', {color})`: faces -z. It walks, grazes and bounces by
  itself when you move it; `obj.userData.hop()` makes it jump. Moving a bare animal is not shared:
  for animals that wander use `herd`, or wrap one in `world.thing`.
- `kit.herd(kind, {count=5, area=10, at, follow, flee, followFor=12, scale, id})`: shared, host-driven
  animals with a "Pet" prompt; a petted one follows that player for `followFor` seconds. Returns thing ids.
- `kit.character({color, skin, hair, hat:'straw'|'cap'|'bow'|'none', pants, seed})`: a chunky little person.
  `kit.avatar(player)` is the players' own animated body in the colours they picked.
- `kit.ball({radius=0.55})`: beach ball. To kick it around together:
  ```js
  world.thing('ball', { make: () => kit.ball({ add: false }), state: { x: 3, z: -3 }, carry: {} });
  ```

### Helpers
- `kit.scatter(factory, {count=10, area, avoid, gap=1.6, opts})`: `factory` is a kit function or its name:
  `kit.scatter('tree', {count: 20, area: 40})`. Returns the objects.
- `kit.toon(color, opts)`: the kit's cel shaded material; use it for your own meshes so they match.
- `kit.isFree(x, z, radius)`: true when nothing the kit placed is that close.

## The Forge: solid models with skeletons, movements and behaviour
Use it for anything that must be recognised: creatures, people, bosses, robots, weapons, vehicles, buildings, props. Never build
those from a pile of boxes, cylinders and spheres. A library model (or one made in the Forge studio) needs no recipe.

`world.forge(recipe, { at: [x, z], y, rot, scale, height, triangles, clips })` makes the model here, from code, and returns a Group standing on
the ground. Every part becomes one closed, connected surface. `object.userData.play('walk')` changes its movement. Make each once at start, not in update.
- recipe: `{ name, rig, triangles, materials: { fur: { color, metal, rough, glow, alpha } }, parts: [{ name, mat, bone, mirror, shapes: [...] }], joints }`.
  Metres, y up, standing on y = 0, FACING +z, its own left is +x. triangles: 1500 to 6000 for most things, at most 30000.
- shapes join smoothly: every shape takes `blend` (metres), `cut: true` (carve away), `mirror: true` (copy at -x), `color`, `at`, `rot` (degrees).
  `ball {size:[w,h,d]}`, `limb {a,b,r,r2}`, `tube {points:[[x,y,z,radius],...]}`, `box {size,round,taper}`, `cylinder {r,r2,h,round}`,
  `torus {r,r2}`, `lathe {points:[[radius,y],...]}`, `extrude {points:[[x,y],...],depth,round}`.
- Living things: one body part of tubes and limbs along real anatomy (blend 0.03 to 0.12), then muscles, brow, muzzle, ears, claws. Machines and
  buildings: many named parts with rounded edges and panel lines made with cuts. Eyes, armour and clothes are parts of their own.
- rig: null, `humanoid`, `robot`, `quadruped`, `feline`, `canine`, `bird`, `insect`, `dragon`, `serpent`, `vehicle`, `custom`. The skeleton is fitted and the
  skin follows it. `joints: { head: [x,y,z] }` moves a joint that would miss the body. Feet do not slide in walk, run and sprint.
- Movements by skeleton, such as idle, walk, run, sprint, jump, attack, hit, death, interact, celebrate; fly and glide with wings.

```js
const wolf = { name: 'Wolf', rig: 'canine', triangles: 4000, materials: { fur: { color: '#6b6f78', rough: 0.9 } }, parts: [{ name: 'body', mat: 'fur', shapes: [
  { type: 'tube', blend: 0.08, points: [[0, 0.68, -0.42, 0.15], [0, 0.7, 0.28, 0.19], [0, 0.99, 0.64, 0.11]] },
  { type: 'limb', blend: 0.05, a: [0, 0.98, 0.66], b: [0, 0.92, 0.9], r: 0.1, r2: 0.045 },
  { type: 'tube', mirror: true, blend: 0.05, points: [[0.13, 0.6, 0.32, 0.075], [0.13, 0.32, 0.3, 0.045], [0.13, 0.03, 0.36, 0.04]] },
  { type: 'tube', mirror: true, blend: 0.05, points: [[0.13, 0.6, -0.42, 0.095], [0.13, 0.34, -0.36, 0.05], [0.13, 0.03, -0.42, 0.04]] }] }] };
world.forgeEntity({ id: 'wolf-1', recipe: wolf, kind: 'wildlife', x: 6, z: -4, speed: 4.5, shy: 5, roam: 12 });
```

`world.forgeEntity({ id, kind, model: '<library id>' or recipe, height, x, z, rot, scale, ... })` gives it a life that everyone in the room shares. Kinds:
`static`, `physics` (carry and throw), `player` (everyone looks like it), `enemy` (health, speed, sight, reach, damage, rate, roam, respawn, points),
`npc` (says, roam), `wildlife` (speed, shy, roam), `companion` (speed, gap), `vehicle` (speed, turn, seat), `weapon` (damage, reach, rate),
`collectible` (points, reach, respawn), `destructible` (health, points, respawn), `platform` (path, seconds), `machine` (label, range).
- Movements follow states by themselves. Your own: `states: { idle: { clip: 'idle', loop: true }, bite: { clip: 'attack', seconds: 0.8, events: [{ at: 0.4, sound: 'hit' }] } }`,
  `rules: [{ from: '*', to: 'bite', when: 'attack', priority: 50, blend: 0.1 }]`. Facts for `when`: speed, ground, near, jump, attack, hurt, dead, use, health, time.
- An add-on called `forge-...` was made in the studio: change its numbers and options, keep its `model` id.

## Rules that keep a game working
- Move things by `dt`, not per frame.
- `onFrame((dt, world) => {})`: runs every frame on every player, for looks.
- A message is at most 8 KB and a player sends at most 40 a second; the engine spaces its own, so never
  build your own networking loop on `send`.
- Create geometry and materials once and reuse them; remove what you spawn (bullets, enemies).
- Never loop without an end; about 60 point and spot lights without shadows are fine if each has a `range`
  (without WebGPU only the 16 point and 8 spot lights that matter most to the view are drawn); meshes under about 1500 (use `InstancedMesh` for more).
- A phone manages about 250 draws, 450,000 triangles, 12 bodies with bones and 4 lamps with shadows at once. Six or more solid things of the same shape
  and look count as one draw, so repeat a few good pieces in several sizes and turns instead of making every one different.
- Round shapes far away or small need 12 to 16 segments, not 64. Spend detail on what the player comes close to.
- No `document`, `window`, `fetch`, images or fonts. WebRTC is removed, and parsing HTML or SVG from a string
  (`innerHTML`, `DOMParser`, `SVGLoader.parse`) is blocked: build shapes with `THREE.Shape` and geometry.

## Files from the owner's library
Only for ids listed in `<library>`. All return at once and fill in when the file arrives; a wrong id shows nothing.
- `world.model(id, { at: [x,z], y, rot, scale, height, solid = true, play, clips, add, onLoad })`: a Group standing on the
  ground, `height` metres tall. It moves like any object. `model.userData.play('Walk', fade)` switches its animation (part of a name will do)
  A body with two arms and legs can also play what its file lacks: idle, walk, run, dance, cheer, sit, climb, swim, wave, punch and the other movements of people.
  (an idle clip starts by itself; `userData.clips` lists names once loaded). `clips: [otherId]` borrows animations from
  another file made for the same skeleton: `<library>` gives each skeleton a kind, and the kinds must be equal. It also
  gives sizes in metres: pass a sensible `height` when the size is odd. Weak devices get a lighter copy by themselves; `detail: 'full'` keeps the whole one. `turn` (radians) and `up: 'z'` set a body straight
  that looks sideways or lies down. `solid: 'shape'` gives walls that follow a still model, at most 32 boxes: for arches,
  houses one can enter, tables, bridges, stairs. `pivot: 'file'` keeps the file's own origin (a door on its hinge).
  Use `add: false, solid: false` inside a `world.thing` `make`.
- `world.picture(id, { at, y, height })`: a picture that faces the camera. `world.texture(id, { repeat, pixels })`: a
  texture for a material's `map`.
- `world.sound(id, { at })` plays a sound file; `world.audio.music(id)` loops one as music.

## Arranged by hand
The owner can move, add and delete things in a visual editor. That is kept in one `export const layout = {...};` line, applied
after `setup`; never write it yourself. Round spots they mark are in `world.zones`: `world.zones.get('goal')?.inside` is true
while the local player stands in it. `world.spawnPoint` is `{x, z, r}` or null. Prefabs registered in `setup` with
`world.prefab(name, ({ at, rot, scale }) => ({ object }))` show up in the editor's list.

## Add-ons
A block between \`//#addon name: Title\` and \`//#end name\` that exports \`addon_name\` with
\`{ options, setup(world, options), update(world, dt, options) }\` runs beside the game. It must use only THREE and world.

## Renderer
Players get WebGPU where the browser has it and WebGL elsewhere; ordinary three.js materials look the same in both, and a game is tested on both.
A game that uses `ShaderMaterial`, `onBeforeCompile`, `Points`, `clippingPlanes`, `transmission`, post-processing passes or the word `renderer` always
gets WebGL, for everyone. Prefer the built-in materials, `world.fx.emitter` for particles and `world.fx.post` for glow. Never import `three/tsl` or `three/webgpu`.
- Better on WebGPU, and never needed to play: more lamps at once, `fx.probes`, the `occlusion`, `bounce`, `reflect` and `haze` of `fx.post`, storms
  (`many: true`), `kit.meadow`, far more plants and copies. Everyone must be able to see the way and the goal without them.
- `renderer: 'webgl'` in the default export gives everyone WebGL. Only for a game that cannot be made to work on both.
- `world.materials.effect(material, name, options)` gives a lit material (Standard, Physical, Toon, Lambert, Phong) an effect that
  looks the same in both renderers, instead of a shader: `'wave'` {height, length, speed}, `'wind'` {strength, speed}, `'rim'`
  {color, strength, power}, `'dissolve'` {amount 0..1, color, scale}. Several combine on one material. It returns
  `{ material, set({...}), get(key), bind(key, read), unbind(key) }`; `set` is cheap enough for every frame. Wave needs geometry with enough segments.
  `bind` automatically reads a numeric shader option from a game value (including a synchronized entity field) when the
  renderer consumes it. For example `dissolve.bind('amount', () => 1 - door.state.hp / 100)` binds a damage effect to
  an existing typed door entity. The read function must be pure and cheap; finite values are clamped to the recipe range,
  invalid or throwing sources use the last explicitly configured value, and the returned function unbinds that particular
  binding. This does not grant authority to change state, and is not a custom shader or compute interface.
- `world.materials.check()` lists what in the scene one renderer could not draw, as `[{ where, why }]`.

## Testing without a browser (engine developers)
`createWorld({ THREE, headless: true })` from `engine/runtime.js`, then `await game.setup(world)` and
`step(world, game, dt)`. Drive it with `world.input.keyDown('KeyW')`, `keyUp`, `mouseDown`, `mouseUp`.
In the frame, `?test=1` runs solo and exposes `__genie.world`.

## Genre mod library — world.mods

240 built-in, original **game-rule foundations** across 12 genres. They are deterministic, bounded JSON state machines, not rendered complete games. The author supplies actual geometry, physics inputs and collision results, animation, UI, multiplayer permission checks, persistence and gameplay integration. Use existing engine systems where they already fit; do not replace a working game just to install a mod.

- `world.mods.catalog(genre?)` lists manifest objects: exact id, title, summary, genre, version, config defaults, requires, incompatible, and documented commands. Genre keys: platformer, shooter, fighting, racing, rpg, survival, strategy, tycoon, cards, puzzle, sports, roguelike. The creator Docs page also exposes this catalog and suggested starter combinations.
- `world.mods.plan([id,...])` validates known IDs and returns a dependency-first list, rejecting incompatible combinations or cycles. Install dependencies first. Individual mods are intentionally mostly independent; use the recipe as a starting point and wire meaningful state/events between them.
- `const mod = world.mods.install(id,{key?:'instance-name', scope?:'local'|'shared', config?:{...},autoTick?:true})`. Local state is default. Same key/id returns the existing instance; unique key lets you install separate copies. Install at most 32 instances. Config overrides known default keys with matching JSON types; inspect the manifest for payload semantics. Only opt into autoTick if the mod declares a tick command; otherwise explicitly feed real events via commands. The engine does not read player input implicitly for you.
- `mod.command({type:'documented-command',...payload})` returns `{ok,state}`, with reason for unknown commands or host-only refusal. A valid command may leave state unchanged when the rule refuses it; observe the resulting state, not merely ok. Explicit tick dt is seconds, 0–1; other commands carry their documented data. No command can call external services. `mod.state()` gives a defensive JSON copy, `mod.reset()` returns to configured initial state, `mod.remove()` removes the instance, and `world.mods.get(key)` looks up a handle.
- Shared mode is opt-in, **public host-owned state**, not an authoritative dedicated server. Guests get a read-only projection (undefined before the host snapshot arrives), never permission to mutate. At most four shared instances and 4 KiB combined mod state, within the existing room's total message limits. Card mods are local-only to avoid broadcasting hands/decks. Never treat a local leaderboard, simulated currency, card progression or matchmaking rule as secure ranked service, a token payment, or a real-money reward. Validate sender, timing, target and position before calling a shared command.
- `world.mods.snapshot()` captures bounded version-1 local instance state; `world.mods.restore(snapshot)` restores matching local installed instances. For a game save or Studio handoff, define and version your own explicit data schema/validation and opt in as documented. Game code owns the save; the mod library never creates accounts, stores data or uploads anything by itself.

Example: an actual collect rule with idempotent collection, hooked to a world interaction:
```js
const crystals = world.mods.install('platformer.collect', {config:{value:1}});
// In the author's validated interaction callback:
const result = crystals.command({type:'collect',id:'amber'});
world.hud.text('score', 'Crystals ' + result.state.balance);
```

Use the existing gameplay acceptance contract, including input, real state changes and visible outcomes. The Crystal Relay starter (`games-templates/mod-trail/game.js`) wires collectible, quest and grading mods into a real scene and retry loop. All module-level behavior and the catalog are tested; individual mod tests do not certify game-specific art, collision, networking or a whole playable title.

### Photographed surfaces (CC0, streamed on demand)
`world.surfaces.scan(kind,{meters?,color?,fallbackColor?,normalStrength?})` returns a reusable MeshStandardMaterial. Select one of `meadow-grass`, `forest-floor`, `rock-surface`, `road-asphalt`, `masonry-brick`, `timber-planks`, `desert-sand`, `winter-snow`, or `concrete-damaged`. Each loads a fixed verified 1K color, tangent-space normal, roughness and AO set from the local curated library. `meters` is the metres spanned by a single UV repeat (defaults to the real scan tile size); one material can be shared between matching meshes. Optional `color` is a 0xRRGGBB tint after loading, `fallbackColor` applies before/failure, `normalStrength` is 0–2. No geometry or collision depends on texture readiness. The material reports `userData.scanStatus`; if one map fails, the fallback remains. Use UVs with real proportions. Avoid loading every set at once (32 texture variant budget).

`world.largeWorld.build({surface:'meadow-grass', ...})` selects an optional photographed ground surface with metre-calibrated, cross-chunk UVs. Optional surfaceTint is a 0xRRGGBB material tint. Leave it out for the original procedural vertex palette. All existing terrain heights, boundaries and streaming limits are unchanged.

### Approved public internet data
`await world.data.get('encyclopedia',{topic:'Saturn'})` requests a short public encyclopedia excerpt from the server broker. `await world.data.get('weather',{lat:29.76,lon:-95.37})` can request current conditions for a fixed public game location **only if the operator enables that source**. No direct URLs, headers, secrets or arbitrary HTTP methods. Use these in an active game after setup, not in a synchronous required gameplay path, and always handle failure. Never use player private content or player geolocation. No live access in headless, staged or editor frames. The response is `{ok:true,source,fetchedAt,expiresAt,attribution:{name,url,license},data}` or `{ok:false,error}`. Display the attribution and observation/fetch time with visible information; treat text as plain text, never execute it. Cache values until expiry, show last-known or fictional fallback offline; do not use externally fetched data to decide authoritative scores or purchases.

## Premium visual systems (presentation only)

Choose a coherent scene direction. The following are opt-in; old versions retain their style. They do not alter movement, collision, saved state, multiplayer authority or game RNG.

- **Environment lighting:** `world.lighting.configure({preset:'daylight'|'dusk'|'studio'|'facility',direction:[x,y,z],intensity,ambient,indirect,shadows,distance,softness,environment})` installs the native two-cascade local sun plus an analytic cached HDR environment and gentle fill. Do not combine with another sun from kit.sky. Use world.sky for background-only or world.atmospherics. Request a local shadow distance (12–250m), not an entire large map.
- `world.lighting.reflectionZone({at:[x,y,z],size:[w,h,d],preset,intensity,priority})` returns an ID; `removeReflectionZone(id)`. Camera selects one cached environment, not per-object real-time reflections. `world.surfaces.probe(preset)` returns a cached HDR texture without installing it.
- `world.lighting.bakedIrradiance({at,size,resolution:[nx,ny,nz],coefficients,intensity,priority})` accepts **authored/baked** L2 SH radiance coefficients (27 RGB scalars per probe, x-fastest, each axis 1–8). It interpolates diffuse lighting spatially; no dynamic bake or ray-traced GI. `world.lighting.applyLightmap(mesh,texture,{channel:1,intensity:1})` applies a genuine baked UV map to a standard material clone; `clearLightmap(mesh)`, `removeIrradiance(grid)`. For quick authored interiors, `world.lighting.bakeStatic({at,size,resolution,sky,ground,samples,bounce,proxies:[{min,max,albedo}]})` computes a deterministic, tightly bounded approximate static diffuse irradiance grid from explicit solid AABB proxies at setup only; not a full light transport solver. See [lighting rig guide](../docs/PUMP-ENGINE-LIGHTING-RIG.md).
- **Atmosphere:** `world.atmospherics.configure({sunElevation,sunAzimuth,turbidity,cloudCover,wind,fogDensity,fogHeight,fogBase,fogColor})` installs a deterministic analytic sky, bounded procedural clouds and fog. Align lighting direction to sun. `world.atmospherics.fogMaterial(material)` opts a compatible standard material into approximate height haze; `unpatch(material)`. `world.atmospherics.disable()` removes owned sky/fog. `world.atmospherics.precipitation({type:'rain'|'snow'|'none',intensity,wind:[x,z],color})` uses a bounded camera-local visual effect; no gameplay or audio. `world.atmospherics.water({at:[x,y,z],width,length,color,roughness,ripple,depth})` returns local decorative dielectric water using Fresnel and analytic sky reflection. It does not implement dynamic scene reflections, swimming or fluid physics. Check exact options and limits in [atmospherics guide](../docs/PUMP-ENGINE-ATMOSPHERICS.md).
- **Terrain:** `world.largeWorld.build({areaSquareMiles:1000,terrainBlend:{distance:120},vegetation:{density:56,rings:2,cellsPerUpdate:2}})` blends three real scanned PBR families in the near field, fades into existing terrain palette, and streams deterministic instanced grass cells. Do not use terrainBlend and a single surface together. Lower graphics tier reduces the local window; no colliders, shared state or random-game state change. Exclude roads, pads and water using up to 64 `vegetation.exclusions:[{at:[x,z],size:[width,length]}]` rectangles. See `terrain.stats()` for residency.
- **Decals:** `world.decals.add({at:[x,y,z],normal:[0,1,0],size:[width,height],kind:'dirt'|'scuff'|'moss'|'impact',opacity:.8,rotation:0,lifetime:0,ground:false})` gives a bounded local visual decal handle; `world.decals.remove(handle)`, `clear()`, `stats()`. Ground-conforming decals sample deterministic terrain; use subtle controlled amounts; no gameplay authority.
- **Humanoid animation:** `world.anim.configureLocomotion({enabled:true,walkSpeed:1.8,runSpeed:5.2,strideWalk:1.2,strideRun:2.2,footIK:true,motionMatch:true})` uses normalized gait weights, distance-driven stride phase, bounded baked pose matching and terrain-aware ankle/leg placement on built-in avatars (on by default). No full motion-capture database or root motion. `world.anim.twoBoneIK(upper,lower,end,target,{pole,minBend,maxBend,weight})` solves a valid direct custom skeletal chain; it changes visual bone rotations, not player collision. See [enhanced locomotion guide](../docs/animation-locomotion.md).

### Runtime spatial observations for creator wishes
In Studio, open Diagnostics & settings, select Spatial, then Attach spatial observation to wish.
This supplies Genie with a bounded sample of nearby actual world-axis object bounds and world matrices, registered movement solids (including invisible walls), and active rigid/sensor collider bounds. Visual vertices are measured where within the diagnostic budget; cached fallback envelopes are conservative. Bounds use engine world units and are rounded to 0.001 units. Matrix entries are column-major. A collider-only or hidden object can obstruct movement even if a screenshot does not show it. Sensor volumes do not block movement. Samples exclude player avatars, and do not enumerate continuous procedural terrain, every object, or hidden multiplayer authority state. The snapshot is attached only by the creator, to the exact draft playing at capture, and is untrusted descriptive input, not a gameplay or security authority.

### Host-driven destruction and wind-reactive vegetation

`world.destruction.box({id,at:[x,y,z],size:[width,height,depth],health:100,pieceHealth:25,color:0xbb9475,impactThreshold:12,impactDamageScale:1,onFracture})` creates an axis-aligned brittle box with an intact collision solid. IDs must be stable in every client setup; boxes are capped at 32 per world, dimensions at .25–20m, and HP at 10,000. The returned handle exposes `object`, `health`, `fractured`, `remaining`, `parts` (indexed fragment meshes and health), `damage(amount,pieceIndex=null)`, `reset()` (host only) and `dispose()` (local lifecycle). `world.destruction.impactAt(point,amount,tolerance=.06)` targets one solid within the stated tolerance; `impact(mesh,amount)` uses a known solid. Damage APIs return false to guests/spectators and reject invalid input. Call only after host-owned gameplay validates a contact; never expose `damage` directly as an unsolicited guest event. `onFracture({id,piece,remaining,object},world)` executes on the host, once per fracture; `piece:null` means primary break.

The box's host-calculated fracture positions and eight chunk HP values are replicated; joining players and promoted hosts reconstruct the same solid debris. Each chunk can break again, removing its collider and producing local dust using the existing capped particle pool. Landings are deterministic settled pieces checked against the terrain and nearby solids, not continuous rigid-body fragment simulation or arbitrary mesh booleans. If a safe landing cannot be found, the fragment crumbles rather than creating an invisible obstruction. In `physics:true` games, host Rapier contacts from dynamic bodies above `impactThreshold` automatically apply bounded damage by solved normal impulse; resting contacts do not continuously deal damage. The host is a room peer, not a dedicated trusted server; these features do not prove ranked rewards or prevent a malicious host. For example:

```js
const crate=world.destruction.box({id:'supply-crate',at:[2,1,-4],size:[2,2,2],health:30,pieceHealth:8});
// After a validated host-owned game collision with the crate:
if(world.isHost)world.destruction.impactAt(hitPoint,12);
// Or use physics:true and allow actual rigid-body contacts to break it.
```

The open-field starter now streams wind-reactive instanced grass on both renderer backends. Explicit terrain can use `vegetation:{rings:2,density:56,cellsPerUpdate:2,sway:.52,windSpeed:1}` (`sway`: 0–.85, `windSpeed`: 0–6). The portable material contract animates tips on the GPU and gently fades motion and scale near the outer ring, keeps conservative culling bounds, reduces local rings/amplitude on low quality, and freezes wind with reduced motion. No per-frame per-instance CPU rewrites, collision or network state. `terrain.vegetation.invalidate({minX,minZ,maxX,maxZ})` evicts touched visual cells for deterministic reseating after terrain edits; omit bounds to refresh all resident cells. The kit's trees and instanced distant woods also sway with a shared bounded shader; `world.kit.tree({wind:false})` preserves a static tree. Its trunk collider stays fixed. Shadows use the unbent legacy canopy silhouette; wind is small and purely visual.

### World understanding (Studio diagnostics)
Open Diagnostics → Spatial in the current playable draft. An explicit attachment to a wish can supply Genie with measured nearby geometry/solid/rigid bounds, frustum intersection (not occlusion), active non-player mixer clips and weights, live Rapier joint endpoint references and local anchors, cumulative fixed-category event counts and up to 16 recent event categories with frame numbers (never event text or player identifiers), and wall-clock update/draw submission/UI timings. The optional 9×9 local ground grid is a conservative stock-controller sample; it does not prove reachability, test jumps or model every collision/controller. Missing evidence is not evidence of absence. These untrusted draft-pinned observations cannot grant privileges, validate competitive results or change game state.

For games that already have hand-authored navigation triangle geometry, register its static THREE.Mesh via `world.ai.setNavigationMesh(mesh)` (or null to clear). Diagnostics samples actual world-space triangles, reports the declared triangle count, and flags truncation. This is a diagnostic registration only; it does not bake or validate a navmesh, change the existing `world.ai.path` grid solver, or promise routes are traversable.

## Premium game craft: opt-in authored assets, composition, movement and UI

The following local helpers are available in every new world. They do not start network requests, change existing game rules or require a model provider. Use the original assets only where their form and style fit your project's art direction; a consistent custom style is equally valid.

### Modular prop library — `world.props`

- `world.props.list()` gives the original catalog (id, style family, category and description). Families:
  - Highland: `ridge-arch`, `trail-lantern`, `field-pack`, `cedar`.
  - Relay: `signal-pylon`, `relay-case`, `visor-helm`, `conduit-gate`.
  - Tidal: `tide-arch`, `reef-fan`, `tide-buoy`, `shell-satchel`.
- `world.props.make(id, {at:[x,z], y?, rot?, scale?, add:true})` returns a named group with cached PBR material geometries. Omit y to sample the ground; `add:false` creates an unattached local-origin group for attaching to actors/things. Rotation is radians and scale is uniform.
- `world.props.batch(id, placements, {add:true})` draws 1–256 copies efficiently as one instanced mesh per prop material group. Placements use the same positions/scales/rotations. These are static decorative assets and have no automatic collision, damage, networking, animation or gameplay authority. Remove an old group before replacing it. Use `world.addSolid` or a distinct authored collider only where the gameplay actually calls for one; use `world.thing` to synchronize a movable object.
- Do not dispose the shared geometries/materials on individual props. The world owns their shared resources; terminal teardown releases them.

### Intentional scene composition — `world.levelcraft`

- `world.levelcraft.recipes` lists `pilgrim-pass` (exploration), `signal-circuit` (course/relay) and `glasshouse-court` (quiet puzzle).
- `world.levelcraft.plan(recipe,{seed?,origin?:[x,z],heading?,detail?:'low'|'balanced'|'high',colors?:[base,secondary,accent]})` gives a deterministic map. All route/start/objective/landmark/camera positions use world [x,z]; colors are numeric hex. Inspect `route`, `start`, `objective`, `landmark`, `sightline`, `beats`, `pockets` and `clearRadius` before placing actual goals and other objects.
- `world.levelcraft.compose(recipe,options)` returns `{plan,object,dispose()}` with batched layered architecture and markings. Define terrain first; it samples existing ground, skips void, does not modify physics, place the player, create objectives or add collision data. The layout leaves its designed traversal/sight lines clear; add actual colliders only with care and verify them. Up to eight active compositions; dispose old ones.
- Optional world.levelcraft.grade(plan,x,z) returns the plan's smooth terrain elevation. Author the ground geometry and matching world.ground function deliberately before composing; the helper never sets physics.
- Aim to give the scene an identifiable landmark, deliberate open space and a clear start-to-goal route. Avoid overdecorating the path and do not force a recipe that does not fit.

### Physical-feeling presentation — `world.motion`

- `const actor = world.motion.actor({height:1, walkSpeed:2.5, runSpeed:6, mixer?, clips?})`: attach `actor.root` to your authored/replicated anchor and your existing model to `actor.visual`. Call `actor.locomotion(speed,{turn?,grounded?})` with actual speed and grounded state; it blends idle/walk/run/(optional air) clip weights where a mixer is supplied and deforms only the visual child. Use a documented engine mixer supporting `weight(name,value)` with authored clips. See `actor.weights` for normalized blend weights.
- `actor.cue('launch'|'land'|'strike'|'collect'|'recoil',{strength:0..1})` plays a short authored pose envelope without altering hitboxes, position or timing. `actor.stop()` neutralizes and releases animation; `actor.dispose()` also detaches its root. Up to 48 active actors. Do not attach physics/colliders to the visual child.
- `world.motion.camera('land'|'impact'|'launch',{strength:0..1})` adds brief reversible presentation displacement. Real camera aim and game state remain unchanged. Reduced motion disables secondary decorative movement and camera cues; gameplay feedback should remain readable without them.

### Genre-led game interface — `world.ui`

- `ui.theme('expedition'|'circuit'|'arena'|'noir')`: use a coherent type, shape and contrast preset rather than a generic overlay.
- `ui.hud({section?,objective,stats:[{label,value,max?}]})`: compact objective/status panel, at most three stats, optional meters. Send real game values; stable readings avoid DOM churn.
- `ui.menu({kind:'title'|'pause'|'result',eyebrow?,title,description?,actions:[{id,label,hint?}]}, id=>{ ... })`: up to four action buttons, actual keyboard, touch and menu gamepad navigation. Close with `ui.close()`; clear all with `ui.clear()`. `ui.notice(text,seconds?)` is a transient status readout. `ui.open` indicates menu state. Menus are presentation only: gameplay pause/retry/selection semantics must be implemented by your game, and other players must not be silently paused. Do not fabricate menus that look like a login or payments.
- Use `world.hud` when you need existing action buttons, interaction prompts, map, or the declarative tester's text/bar observations. The tester can also observe visible UI fields using HUD keys ui:menu, ui:objective, ui:section, ui:stat:0/1/2 and ui:notice. Hidden HUD values beneath a menu are not reported. The themed UI is not a substitute for accessible, tested gameplay controls.

### Playable reference

The Last Signal starter (`games-templates/last-signal/game.js`) demonstrates these helpers together: a weathered relay outpost with a real co-op calibration objective, opening briefing, progression, feedback, result and replay. It uses only existing engine capabilities and original local procedural assets.
