# Persistent fictional NPC societies

Install an opt-in society from inside a game's normal setup. The runtime advances its fictional clock, navigates visible actors with existing ground A* and registered movement solids, schedules work/rest/social/trade activities, records bounded event history, produces and trades fictional resources, and issues restock quests from actual inventory deficits. It does not use paid model calls, infer personal traits, collect player information, or execute financial transactions.

```js
const village = world.ai.society({ id:'village', startMinute:480, minutesPerSecond:8 });
village.add({
  id:'smith', name:'Smith', faction:'guild', at:[0,0,-4],
  balance:25, stock:{ore:0,tools:2},
  needs:[{item:'ore',minimum:3,price:2}],
  routine:[
    {at:0,kind:'rest',to:[0,0,-4]},
    {at:480,kind:'work',to:[2,0,-4],item:'tools',quantity:1},
    {at:720,kind:'trade',to:[3,0,-4],with:'miner',item:'ore',quantity:1,price:2},
    {at:1080,kind:'social',to:[0,0,-4],with:'miner'}
  ]
});
village.add({id:'miner',name:'Miner',faction:'miners',at:[3,0,-4],stock:{ore:10,tools:0}});
```

- NPCs are labeled game-owned actors; they do **not** join multiplayer as people. `visual:false` makes a simulation-only actor (e.g. a fictional party inventory defined by the game). Actor/faction/item IDs are short ASCII game identifiers, not users' names, wallet IDs, chat records or real-world personal identifiers. NPC names are authored fictional display labels.
- `society.get(id)` and `society.list()` return new observations/copies of position, routine, faction, stock, game credits, emotional state, recent memories, reputation, relationships, open quest. Never mutate the raw shared thing state to change behavior.
- Simulated time is minutes from a fictional day zero. Slots repeat every 1,440 minutes, with the last slot carrying through midnight. Work creates declared fictional stock, once upon actual arrival per slot. Rest and social slots alter mood; social succeeds once near another NPC. Trade moves stock and credits between local actors only when within 3 world units, enough stock and credits exist, capacity allows, and neither side is hostile. A failed action can retry within the same slot. NPCs use local bounded route plans only; no navmesh, collision-checked jumps, elevators or guaranteed route through a large world.
- `society.remember(npc,'help'|'harm'|'trade'|'work'|'rest'|'met'|'quest',otherNpc)` stores a structured event referencing an existing actor and fictional minute. Seven newest episodic memories persist; durable summary values are separate. Help/harm modify mood. `society.relationship(npc,otherNpc,delta)` and `society.reputation(npc,faction,delta)` update bounded scores (−100…100), while trades and quests naturally improve them. Trades refuse if a relation is below −50 or faction reputation below −60. `society.joinFaction(npc,faction)` changes membership to a declared faction. Mood maps to calm, worried, happy or upset; it moves gradually toward neutral on fictional hourly boundaries.
- When a declared need falls below minimum and credits permit, an NPC offers a restock quest for the missing quantity, bounded by its available credits. Quests expire after one fictional day or become obsolete when the need is satisfied. IDs are monotonic per NPC. `society.fulfill(issuer,questId,supplier)` requires a current not-expired quest and actual in-game transfer of required inventory for fictional credits; repeated and invalid submissions fail. No price or balance is taken from a guest message. Game writers may define a `{visual:false,manual:true}` fictional supplier/party actor with declared stock, then call `setPosition(id,[x,y,z])` from host-observed game position and `stockDelta(id,item,delta)` only after the host validates a pickup/spend. Manual actors do not navigate or execute daily work slots. This lets a game connect its own player quest/inventory logic without storing real identities. Never wire guest requests directly to these mutations or treat a client assertion as proof that a virtual or real reward was earned.
- Explicit `society.trade(buyer,seller,item,quantity,price)` calls apply the same bounded rules as autonomous trade. There is **no real currency**, blockchain transfer, market API or external side effect.

## Persistence and authority

The host alone advances and mutates each society (guests and spectators read projected state). Every actor projects bounded typed state into the current room; reconnects and late joins recover full state, and a promoted honest host can resume from the newest received state. Missing or malformed clock/actor state remains inert (rather than crashing a frame) until the host explicitly restores a valid snapshot. There is no trusted dedicated-server gameplay verification and a malicious host can invent plausible fictional state.

`society.snapshot()` returns a compact version-1 JSON copy, with society ID, configuration layout fingerprint, fictional clock, and actor state. `society.restore(data)` validates exact actor set/layout, field ranges, reference IDs, memory records, stock, and clear/known quest status before applying anything; mismatch returns false and leaves current state untouched. Configuration changes require a deliberately authored migration, not automatic reinterpretation. The fingerprint guards compatibility only, not authenticity.

Persistence is explicit: the application already provides 16 KB per-player saves and a 6 KB host-kept world snapshot. Keep existing game data instead of replacing it, and call at natural milestones or periodically rather than per frame. For a small shared village:

```js
// The host's normal welcome receives world.kept before this callback.
// Only restore on intended initial world load; don't overwrite active host-migrated state.
let loaded = false;
world.on('welcome', () => {
  if (loaded) return;
  loaded = true;
  if (world.isHost && world.kept?.village && !village.restore(world.kept.village))
    console.warn('Village save needs migration');
});
// In a validated, host-owned checkpoint (or a slower game timer):
if (world.isHost) {
  const save = { ...(world.kept ?? {}), village:village.snapshot() };
  if (new TextEncoder().encode(JSON.stringify(save)).length <= 6144)
    world.keep(save);
}
```

A solo game may explicitly compose `{...world.save.get(), village:village.snapshot()}` and call `world.save.set` within its existing budget. Society snapshots reject >15 KB; several full societies may exceed the shared-kept-world budget, so smaller persistent zones or game-specific partitioning are necessary. A snapshot contains only fictional state; it never contains credentials or player data. Studio handoff's existing typed compatible-state mechanism applies; for authors requiring strict schedule changes, use versioned society IDs and explicit snapshot migration.

**Bounds:** two societies per world, eight actors per society, eight daily slots per actor, four stock items / relationship peers / faction reputation entries, seven event records, one active restock quest, game credits 0…100,000, stock 0…999. Route searches ≤ one per .15 simulation seconds per society and ≤256 visited nodes; no physics-authority claim. `society.dispose()` removes its clock and actors, frees owned avatar rigs and makes methods inert; terminal world cleanup disposes all societies.
