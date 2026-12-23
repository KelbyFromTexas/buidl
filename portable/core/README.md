# Portable runtime core (milestones 1–5)

This is an original, dependency-free ECMAScript module. It is independent of
Three.js, browsers, networking, external services, or the existing Genie world.
Import from `./portable/core/index.mjs`; TypeScript consumers have the adjacent
`index.d.mts` contract. The same module can run in Node and modern browsers.

## Components and a deterministic tick

```js
import { createWorld } from './portable/core/index.mjs';

const schemas = {
  Position: {
    version: 1,
    fields: { x: 'number', y: { type: 'number', default: 0 } },
  },
  Velocity: { fields: { x: 'number', y: 'number' } },
};
const world = createWorld(schemas, { seed: 42, tickHz: 60 });
world.spawn('runner', {
  Position: { x: 0 },
  Velocity: { x: 2, y: 0 },
});
const movement = (world, { dt, inputs, random, tick }) => {
  for (const { id, components: { Position, Velocity } } of world.query('Position', 'Velocity')) {
    world.set(id, 'Position', {
      x: Position.x + Velocity.x * dt,
      y: Position.y + Velocity.y * dt,
    });
  }
};
world.step([movement], { jump: false });
console.log(world.get('runner').components.Position);
```

- Field types are `number`, `integer` (safe integer), `string`, `boolean`,
  `json`, `array` (requires typed `items`) and `object` (requires nested
  `fields`). Options: `optional`, `default`, `enum`, numeric
  `min/max`, string `minLength/maxLength`, array `minItems/maxItems`.
  Unknown keys and undeclared components/fields fail closed. New schema versions
  are positive integers. A field dictionary alone is shorthand for version 1.
- Every mutation validates and detaches plain JSON; invalid and cyclic/non-JSON
  data, accessors, sparse arrays, and unsafe special keys are rejected. Entity IDs
  are explicitly assigned safe strings. IDs remain stable while alive. Removing
  an entity allows its ID to be reintroduced explicitly; clients see both events.
- `get(id)` returns a detached `{ id, components }` object or `undefined`.
  `set(id, name, value)` adds/replaces the entire component, not a shallow patch.
  `unset(id, name)` removes just that component. `remove(id)` removes an entity.
  Queries return detached values matching all specified component names, sorted
  by ID (without locale-dependent ordering). Component membership indexes make
  selective queries scale with candidates rather than all entities.
- `step(systems, inputs)` advances exactly one integer tick, invoking trusted
  **synchronous** systems in the supplied order. The context includes fixed
  `dt = 1 / tickHz`, tick number, a frozen JSON input copy and seeded
  `random()`. There is no real-time clock in a world. The host feeds ticks.
  Throws roll back only core mutations and RNG/tick, using a touched-entity
  undo journal. Side effects outside the core cannot be rolled back.
- The RNG is xorshift32 (deterministic, **not** a cryptographic RNG).
  All systems must themselves be deterministic; no ambient randomness, wall
  time, asynchronous mutation or external I/O belongs in simulation systems.

## Snapshot and change contract

```js
const save = JSON.stringify(world.snapshot());
const resumed = createWorld(schemas, { tickHz: 60 });
resumed.restore(JSON.parse(save));
```

Snapshots use the shared format `{version:1,tick,entities:[{id,components}]}`.
Full core snapshots include `tickHz`, `rngState` and `schemaVersions` and
allow exact deterministic continuation. The minimal common snapshot without
those fields is also accepted; it uses the receiving world's current schema,
tick rate and original seed (so missing RNG metadata **cannot** restore the
original random stream). Restore validates all values and version compatibility
before replacing anything. State is limited to 100,000 entities and JSON of
depth at most 64 / one million visited nodes per validated copy.

`world.revision` is a local change cursor, not a simulation tick.
`world.changesSince(cursor)` returns `{from,to,reset,changes}`, with operation
kind, entity ID, tick and component name when applicable. Events don't repeat
entire component payloads; read the entity or use the current snapshot. The
bounded ring retains 4096 recent mutations. A no-op write creates no change.
When `reset` is true (history missed or snapshot restored), obtain a new full
snapshot. Revisions are local to an instance and are intentionally not persisted.

## World declarations and migrations

Load a JSON object or JSON string containing `version:1`, `schemas`, and
`entities`; `tickHz`, `seed` and `metadata` are optional. Invalid or unknown
root fields, invalid schemas/components and duplicate IDs are rejected.

```js
import { loadWorld } from './portable/core/index.mjs';
const upgraded = loadWorld({
  version: 1,
  schemas: { Score: { version: 1, fields: { points: 'integer' } } },
  entities: [{ id: 'p1', components: { Score: { points: 12 } } }],
}, {
  targetSchemas: { Score: { version: 2, fields: { total: 'integer' } } },
  componentMigrations: { Score: { 1: old => ({ total: old.points }) } },
});
```

Every changed schema must increment its version, and a component migration
from each previous version must be supplied when existing data needs upgrading.
Downgrades, missing target schemas, malformed data and missing migrations reject
the entire load. Older declaration formats can be advanced one version at a time
with trusted `worldMigrations` callbacks. Declarations never supply executable
callbacks; those belong to the application. `migrateWorldDeclaration` returns
the canonical upgraded declaration, including its metadata.

## Current boundary / next steps

Milestones 1–5 have an initial working, tested implementation. The core does not
yet include a renderer, physics solver, animation, collision, network transport,
rollback netcode, interpolation, persistence service, asynchronous scheduler,
untrusted user-script sandbox, or hot schema migration of a running world.
Snapshot schema upgrades should be done through explicit declarations and
migrations; no unverified generic coercion is performed on restore.

Run the focused tests with `node --test test/portable-core.test.ts`. They cover
schema validation, JSON constraints, detached state and indexed queries,
deterministic ticks and snapshot replay, failed tick rollback, restore atomicity,
bounded change history, and explicit migrations.
