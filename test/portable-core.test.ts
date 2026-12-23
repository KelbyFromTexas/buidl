import assert from 'node:assert/strict';
import test from 'node:test';
import { assertJson, createWorld, loadWorld, migrateWorldDeclaration, normalizeSchemas, validateComponent } from '../portable/core/index.mjs';

const schemas = {
  Position: { version: 1, fields: { x: 'number', y: { type: 'number', default: 0 } } },
  Health: { version: 1, fields: { hp: { type: 'integer', min: 0, max: 100, default: 100 } } },
  Tags: { version: 1, fields: {
    state: { type: 'string', enum: ['ready', 'paused'] },
    tags: { type: 'array', items: 'string', maxItems: 3 },
    note: { type: 'string', optional: true },
    extra: { type: 'json', default: {} },
  } },
};
const make = (seed = 42) => createWorld(schemas, { seed, tickHz: 30 });

test('portable schemas validate types, bounds, defaults and strict fields', () => {
  const registry = normalizeSchemas(schemas);
  assert.deepEqual(validateComponent(registry.Position, { x: 2 }), { x: 2, y: 0 });
  assert.deepEqual(validateComponent(registry.Tags, { state: 'ready', tags: [] }), { extra: {}, state: 'ready', tags: [] });
  assert.throws(() => validateComponent(registry.Position, { x: 2, z: 0 }), /unknown field/);
  assert.throws(() => validateComponent(registry.Health, { hp: 3.5 }), /integer/);
  assert.throws(() => validateComponent(registry.Health, { hp: 101 }), /range/);
  assert.throws(() => validateComponent(registry.Tags, { state: 'bad', tags: [] }), /allowed value/);
  assert.throws(() => validateComponent(registry.Tags, { state: 'ready', tags: ['a', 'b', 'c', 'd'] }), /count range/);
  assert.throws(() => normalizeSchemas({ Bad: { fields: { x: { type: 'number', min: 1, max: -1 } } } }), /minimum/);
  assert.throws(() => normalizeSchemas({ Bad: { version: null, fields: {} } }), /version/);
  assert.ok(Object.isFrozen(registry.Position.fields.x));
  const nested = normalizeSchemas({ Tree: { leaf: { type: 'object', fields: { size: 'number' } } } });
  assert.deepEqual(validateComponent(nested.Tree, { leaf: { size: 1 } }), { leaf: { size: 1 } });
});

test('JSON boundary rejects non-data values and does not invoke getters', () => {
  const cycle: any = {}; cycle.me = cycle;
  let touched = false;
  const getter = { get value() { touched = true; return 1; } };
  for (const bad of [cycle, getter, { fn() {} }, { bad: NaN }, [undefined], [, 2], new Date(),
    { value: Symbol() }, JSON.parse('{"__proto__":{"bad":true}}')]) {
    assert.throws(() => assertJson(bad), TypeError);
  }
  assert.equal(touched, false);
  const input = { z: -0, a: [1, 2] };
  const cloned = assertJson(input);
  assert.equal(JSON.stringify(cloned), '{"a":[1,2],"z":0}');
  cloned.a.push(3);
  assert.deepEqual(input.a, [1, 2]);
});

test('entity IDs, indexed deterministic queries, detached values, and changes', () => {
  const w = make();
  const original = { Position: { x: 1 }, Health: {} };
  w.spawn('z', original);
  w.spawn('b', { Position: { x: 3 } });
  w.spawn('a', { Health: {} });
  original.Position.x = 999;
  assert.equal(w.get('z').components.Position.x, 1);
  const value = w.query('Position', 'Health')[0];
  value.components.Position.x = 999;
  assert.equal(w.get('z').components.Position.x, 1);
  assert.deepEqual(w.query().map(e => e.id), ['a', 'b', 'z']);
  assert.deepEqual(w.query('Position').map(e => e.id), ['b', 'z']);
  assert.throws(() => w.spawn('z', {}), /Duplicate/);
  assert.throws(() => w.set('z', 'Invalid', {}), /Unknown component/);
  const before = w.revision;
  w.set('z', 'Position', { x: 1 }); // adding the same normalized value is free
  assert.equal(w.revision, before);
  w.set('z', 'Position', { x: 2 });
  w.set('a', 'Position', { x: 4 });
  assert.equal(w.unset('b', 'Position'), true);
  assert.equal(w.unset('b', 'Position'), false);
  assert.equal(w.remove('z'), true);
  assert.equal(w.remove('z'), false);
  assert.deepEqual(w.query('Position').map(e => e.id), ['a']);
  assert.equal(w.get('z'), undefined);
  assert.deepEqual(w.changesSince(before).changes.map(c => [c.kind, c.id]), [
    ['set', 'z'], ['set', 'a'], ['unset', 'b'], ['remove', 'z'],
  ]);
});

test('fixed step, seeded RNG, and snapshots are deterministic regardless of insertion order', () => {
  const system = (w, { inputs, random, dt, tick }) => {
    assert.equal(tick, w.tick);
    for (const { id, components } of w.query('Position')) {
      w.set(id, 'Position', { x: components.Position.x + inputs.move * dt + random() });
    }
  };
  const a = make(), b = make();
  for (const id of ['z', 'a']) a.spawn(id, { Position: { x: 0 } });
  for (const id of ['a', 'z']) b.spawn(id, { Position: { x: 0 } });
  for (let n = 0; n < 25; n++) {
    assert.equal(a.step([system], { move: n % 4 }), n + 1);
    b.step([system], { move: n % 4 });
  }
  assert.equal(JSON.stringify(a.snapshot()), JSON.stringify(b.snapshot()));
  const saved = JSON.parse(JSON.stringify(a.snapshot()));
  const resumed = make(100);
  resumed.restore(saved);
  for (let n = 25; n < 50; n++) {
    a.step([system], { move: n % 4 });
    resumed.step([system], { move: n % 4 });
  }
  assert.deepEqual(a.snapshot(), resumed.snapshot());
  assert.equal(a.tick, 50);
});

test('invalid system ticks roll back entities, RNG, indexes, tick and changes', () => {
  const w = make(), before = w.snapshot();
  const revision = w.revision;
  assert.throws(() => w.step([(world, context) => {
    world.spawn('ghost', { Position: { x: context.random() } });
    world.set('ghost', 'Health', { hp: 5 });
    world.remove('ghost');
    world.spawn('invalid', { Health: { hp: -1 } });
  }]), /range/);
  assert.deepEqual(w.snapshot(), before);
  assert.equal(w.revision, revision);
  assert.deepEqual(w.query('Health'), []);
  w.spawn('a', { Position: { x: 1 } });
  assert.throws(() => w.step([(world) => world.step([])]), /Nested/);
  assert.equal(w.tick, 0);
  assert.throws(() => w.step([async () => {}]), /synchronous/);
  assert.throws(() => w.step([(world, { inputs }) => { inputs.x = 2; }], { x: 1 }), TypeError);
  assert.equal(w.tick, 0);
});

test('restore validates everything atomically and supports common minimal snapshots', () => {
  const w = make();
  w.spawn('a', { Position: { x: 1 } });
  const before = w.snapshot(), revision = w.revision;
  for (const invalid of [
    { ...before, tick: -1 }, { ...before, version: 2 }, { ...before, rngState: 0 },
    { ...before, tickHz: 60 }, { ...before, schemaVersions: { Position: 2 } },
    { ...before, entities: [...before.entities, ...before.entities] },
    { ...before, entities: [{ id: 'a', components: { Health: { hp: 999 } } }] },
  ]) {
    assert.throws(() => w.restore(invalid), TypeError);
    assert.deepEqual(w.snapshot(), before);
    assert.equal(w.revision, revision);
  }
  w.restore({ version: 1, tick: 7, entities: [{ id: 'b', components: { Health: {} } }] });
  assert.equal(w.tick, 7);
  assert.deepEqual(w.get('b'), { id: 'b', components: { Health: { hp: 100 } } });
  assert.equal(w.get('a'), undefined);
  assert.equal(w.changesSince(revision).reset, true);
  assert.deepEqual(w.query('Position'), []);
});

test('history remains bounded and advertises a needed full resync', () => {
  const w = make();
  w.spawn('a', { Position: { x: 0 } });
  for (let i = 1; i <= 4200; i++) w.set('a', 'Position', { x: i });
  const missed = w.changesSince(0);
  assert.equal(missed.reset, true);
  assert.deepEqual(missed.changes, []);
  const latest = w.changesSince(w.revision - 2);
  assert.equal(latest.reset, false);
  assert.equal(latest.changes.length, 2);
  assert.deepEqual(latest.changes.map(c => c.revision), [w.revision - 1, w.revision]);
});

test('strict world declaration loader and explicit schema migration preserve stable IDs', () => {
  const v1 = { version: 1, tickHz: 20, seed: 5, schemas: { Position: { fields: { x: 'number' } } },
    entities: [{ id: 'a', components: { Position: { x: 4 } } }] };
  const v3 = { Position: { version: 3, fields: { east: 'number', north: 'number' } } };
  const componentMigrations = { Position: { 1: p => ({ x: p.x, y: 2 }), 2: p => ({ east: p.x, north: p.y }) } };
  const loaded = loadWorld(JSON.stringify(v1), { targetSchemas: v3, componentMigrations });
  assert.equal(loaded.tickHz, 20);
  assert.deepEqual(loaded.get('a'), { id: 'a', components: { Position: { east: 4, north: 2 } } });
  assert.throws(() => loadWorld(v1, { targetSchemas: v3 }), /Missing component migration/);
  assert.throws(() => loadWorld(v1, { targetSchemas: { Position: { fields: { east: 'number' } } } }), /version increment/);
  assert.throws(() => loadWorld({ ...v1, extra: true }), /Unknown world declaration field/);
  assert.throws(() => loadWorld({ ...v1, entities: [{ id: 'a', components: { Position: { x: 'bad' } } }] }), /number/);
  assert.throws(() => loadWorld({ ...v1, version: 2 }), /Unsupported/);
  const legacy = { ...v1, version: 0 };
  const upgraded = migrateWorldDeclaration(legacy, { worldMigrations: { 0: d => ({ ...d, version: 1 }) } });
  assert.equal(upgraded.version, 1);
  assert.deepEqual(upgraded.entities, v1.entities);
  assert.throws(() => migrateWorldDeclaration(legacy), /Missing world declaration migration/);
});
