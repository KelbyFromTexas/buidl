# Engine round 2: the open field

Goal (from the owner): every game starts as **just a big open field**, cartoony and happy-go-lucky,
multiplayer from the first second, and players build from there by wishing. No farm, no buildings, no
animals in the starting world (the owner corrected an earlier "pasture" idea). Original work only
(nothing from Spawn or any other project on this machine; no downloaded assets: everything is built
from three.js code). CONTRACT.md still applies, including every security rule; do not weaken CSP or the
frame sandbox. Some files may be half-written by an earlier, stopped run: review and finish them.

## Feel
Bright toon shading (stepped light), saturated greens and sky blue, puffy clouds, gentle rolling ground,
squash and stretch, bouncy movement. 60 fps on a mid laptop and playable on a phone: instance repeated
things, keep draw calls low. Must look good with no textures from disk.

## `world.kit` (engine/kit.js): ready-made cartoon things for wishes, usable headless (no DOM, no canvas)
`kit.toon(color, opts)`; `kit.sky({top,bottom,clouds})`; `kit.terrain({size,hills,color,paths})` (registers
`world.ground(fn)`); `kit.tree`, `kit.bush`, `kit.rock`, `kit.flowers({count,area})`, `kit.grass({count,area})`
(instanced, sways), `kit.fence(points)`, `kit.barn`, `kit.windmill`, `kit.pond`, `kit.house`, `kit.sign(text)`,
`kit.animal('sheep'|'cow'|'chicken'|'pig'|'duck')`, `kit.character(opts)`, `kit.butterflies`,
`kit.scatter(factory, {count, area, avoid})`, `kit.herd(kind, {count, area})`. These are the genie's toolbox;
the starting field does not use most of them. Each returns an Object3D placed by `{at:[x,z], scale, rot}`,
standing on the ground, added to the scene, solid where it should be (`solid:false` to opt out). Placement
uses `world.rand()` so every player sees the same world.

## Runtime additions (engine/runtime.js, client.js)
- Terrain: walking on `ground(fn)` hills is smooth; camera never goes under the ground; a big play area.
- Shared things: `world.thing(id, {make(world)->Object3D, state, update(thing, dt, world), onAct})` — `update`
  runs on the host only; `thing.state` (small JSON) replicates and is smoothed for others;
  `world.act(id, action, data)` lets any player ask the host to do something. Host migration keeps state.
  Stay within 8 KB per message and 40 msg/s; send only what changed, in chunks.
- `world.interact(object|thingId, {label, range, onUse})`: prompt near things, E key / touch button.
- `world.carry/throw` for small things; bouncing balls work.
- Emotes: keys 1-4 and a touch button (wave, dance, cheer, sit), seen by everyone; name tags.
- Everything documented in engine/API.md, the Genie's only reference. Accurate and compact.

## Default template `games-templates/field`
The default for new games (server and web), listed first. Under 60 lines: a big open grassy field with sky,
clouds, gentle swells, sparse grass tufts and a few flowers, players and emotes, and one beach ball to kick
around together. Nothing else. Keep `blank` and `colossus` working.

## Genie behaviour (genie/prompt.ts)
Build on what exists: keep everything the player already has unless the wish says to replace it; prefer
small targeted edits and kit calls; anything other players should see must be shared state or a thing.
