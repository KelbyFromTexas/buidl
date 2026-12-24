# Large-world multiplayer presentation interest

The optional large-world interest policy is **local render presentation only**.
A creator can keep distant remote avatars and explicitly decorative scene things
out of the local view while traversing a large (roughly 51 × 51 km) world.

```js
world.interest.configure({
  enabled: true,
  avatarDistance: 300,
  thingDistance: 250,
  hysteresis: 0.15,
});
```

Everything remains disabled by default, preserving existing games. Distances
are metres (16–10,000), and the deadband is a fraction of distance (0–0.4).
Decisions use the authoritative absolute player position and thing state, not
the renderer's shifted or interpolated transforms. An earlier visible object
can remain visible slightly farther than the authored radius; an earlier
hidden object must move slightly inside it. This prevents boundary flicker.
A new record on leave/rejoin or handoff gets a fresh decision. An invalid
position fails open rather than silently hiding the object.

Only expressly decorative things opt in:

```js
world.thing('distant-decoration', {
  interest: 'decorative',
  make: makeDecoration,
  state: { x: 24000, y: 5, z: -21000 },
});
```

Never mark a collision obstacle, interaction target, carrier, light critical
to navigation, or game objective as decorative. Engine checks refuse direct
solid roots and authored carry/action objects. Custom gameplay collision or
interaction systems are the game author's responsibility; do not make
visibility a gameplay predicate. Authored update and draw callbacks, assigned
state and multiplayer events still run; only the object's renderer visibility
is restricted. Distant friend navigation markers remain available.

## Why this is not server-side area-of-interest filtering

The current room is a relay, with game simulation and shared things owned by
the selected host. That host needs the entire global room state and all
essential events, including interactions by distant players. Filtering by
network distance would lose state or events needed when the host or a joining
player revisits an area, and could introduce authority/anti-cheat errors.

The engine therefore retains the existing room membership (24-player maximum
per room), authentication, shared-state replication, reconnect receipts,
stable IDs and hot handoff snapshots. Absolute metre coordinates for a 51 km
world fit within existing handoff bounds. Existing centimetre-rounded poses
continue to use absolute coordinates on the wire, including resync and rejoin.
This feature helps local rendering only, not network throughput, host CPU
scaling, persistent-world capacity, or authoritative dedicated-server support.
Large content should still be streamed independently from room simulation;
a huge map does not imply every prop must be a replicated room thing.
