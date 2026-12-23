import { assertJson, assertName, freezeJson, isRecord, normalizeSchemas, validateComponent } from './schema.mjs';

export const SNAPSHOT_VERSION = 1;
export const DEFAULT_TICK_HZ = 60;
const MAX_ENTITIES = 100_000;
const MAX_CHANGE_HISTORY = 4096;
const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const own = (o, k) => Object.hasOwn(o, k);
const sorted = values => [...values].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const copy = value => value === undefined ? undefined : assertJson(value);
function idOf(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new TypeError('Entity id must be 1–128 safe characters');
  return id;
}
function positiveTickHz(hz) {
  if (!Number.isSafeInteger(hz) || hz < 1 || hz > 240) throw new TypeError('tickHz must be an integer from 1 to 240');
  return hz;
}
function seedState(seed) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new TypeError('seed must be an unsigned 32-bit integer');
  return seed || 0x6d2b79f5; // xorshift32 requires a nonzero state
}

/** Fixed-tick, owner-independent entity store. Only trusted synchronous systems
 * may run here. Every component is detached, validated JSON; no DOM or render
 * engine references can become part of world state. */
export function createWorld(inputSchemas, { seed = 1, tickHz = DEFAULT_TICK_HZ } = {}) {
  const schemas = normalizeSchemas(inputSchemas);
  const schemaVersions = freezeJson(Object.fromEntries(Object.entries(schemas).map(([name, s]) => [name, s.version])));
  const initialSeed = seedState(seed);
  const hz = positiveTickHz(tickHz);
  let rngState = initialSeed;
  let tick = 0;
  let revision = 0;
  let entities = new Map();
  // Indexed by component for selective queries. Keep values as immutable
  // references; transaction rollback only journals the touched entities.
  let indexes = new Map(Object.keys(schemas).map(name => [name, new Set()]));
  let changes = [];
  let changeStart = 0;
  let historyFloor = 0;
  let transaction = null;

  function schema(name) {
    assertName(name, 'Component name');
    if (!own(schemas, name)) throw new TypeError(`Unknown component "${name}"`);
    return schemas[name];
  }

  function normalized(id, components) {
    const data = assertJson(components, `Entity ${id} components`);
    if (!isRecord(data)) throw new TypeError(`Entity ${id} components must be a dictionary`);
    const entry = {};
    for (const [name, value] of Object.entries(data)) entry[name] = validateComponent(schema(name), value, `${id}.${name}`);
    return freezeJson({ id, components: entry });
  }

  function replace(id, next) {
    const old = entities.get(id);
    if (old) for (const name of Object.keys(old.components)) if (!next || !own(next.components, name)) indexes.get(name).delete(id);
    if (next) {
      for (const name of Object.keys(next.components)) if (!old || !own(old.components, name)) indexes.get(name).add(id);
      entities.set(id, next);
    } else entities.delete(id);
  }

  function publish(event) {
    if (revision === Number.MAX_SAFE_INTEGER) throw new RangeError('World revision limit reached');
    const item = { revision: ++revision, ...event };
    if (changes.length < MAX_CHANGE_HISTORY) changes.push(item);
    else {
      historyFloor = changes[changeStart].revision;
      changes[changeStart] = item;
      changeStart = (changeStart + 1) % MAX_CHANGE_HISTORY;
    }
  }
  function mutate(id, next, kind, component) {
    if (transaction) {
      if (!transaction.before.has(id)) transaction.before.set(id, entities.get(id));
      transaction.events.push({ tick, id, kind, ...(component === undefined ? {} : { component }) });
    } else {
      if (revision === Number.MAX_SAFE_INTEGER) throw new RangeError('World revision limit reached');
      publish({ tick, id, kind, ...(component === undefined ? {} : { component }) });
    }
    replace(id, next);
  }
  function getExisting(id) {
    idOf(id);
    const entry = entities.get(id);
    if (!entry) throw new TypeError(`Unknown entity "${id}"`);
    return entry;
  }

  function random() {
    // A reproducible unsigned 32-bit PRNG, not for security or cryptography.
    let n = rngState;
    n ^= n << 13;
    n ^= n >>> 17;
    n ^= n << 5;
    rngState = n >>> 0;
    return rngState / 0x100000000;
  }

  const world = {
    get tick() { return tick; },
    get tickHz() { return hz; },
    get dt() { return 1 / hz; },
    get revision() { return revision; },
    get size() { return entities.size; },
    schemas,

    spawn(id, components = {}) {
      idOf(id);
      if (entities.has(id)) throw new TypeError(`Duplicate entity "${id}"`);
      if (entities.size >= MAX_ENTITIES) throw new RangeError('World entity limit reached');
      const entry = normalized(id, components);
      mutate(id, entry, 'spawn');
      return copy(entry);
    },

    get(id) { return copy(entities.get(idOf(id))); },
    has(id) { return entities.has(idOf(id)); },

    set(id, component, value) {
      const entry = getExisting(id);
      const next = freezeJson(validateComponent(schema(component), value, `${id}.${component}`));
      if (own(entry.components, component) && same(entry.components[component], next)) return copy(next);
      const components = Object.freeze(Object.fromEntries(Object.entries({ ...entry.components, [component]: next }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
      const updated = Object.freeze({ id, components });
      mutate(id, updated, 'set', component);
      return copy(next);
    },

    unset(id, component) {
      const entry = getExisting(id);
      schema(component);
      if (!own(entry.components, component)) return false;
      const next = { ...entry.components };
      delete next[component];
      mutate(id, Object.freeze({ id, components: Object.freeze(next) }), 'unset', component);
      return true;
    },

    remove(id) {
      idOf(id);
      if (!entities.has(id)) return false;
      mutate(id, undefined, 'remove');
      return true;
    },

    /** Query by all named components; no names means all entities. Stable order
     * is ascending ID, independent of spawn/input order or runtime locale. */
    query(...names) {
      for (const name of names) schema(name);
      let candidates = entities.keys();
      if (names.length) {
        const base = names.reduce((a, b) => indexes.get(a).size <= indexes.get(b).size ? a : b);
        candidates = indexes.get(base).values();
      }
      return sorted(candidates).filter(id => names.every(name => indexes.get(name).has(id))).map(id => copy(entities.get(id)));
    },

    /** Local monotonic cursor. A client behind retained history must resync
     * from a full snapshot rather than assume there were no changes. */
    changesSince(since = 0) {
      if (!Number.isSafeInteger(since) || since < 0 || since > revision) throw new TypeError('Invalid change revision');
      const reset = since < historyFloor;
      const events = [];
      if (!reset) for (let offset = since - historyFloor; offset < changes.length; offset++) {
        events.push(copy(changes[(changeStart + offset) % MAX_CHANGE_HISTORY]));
      }
      return { from: since, to: revision, reset, changes: events };
    },
    random,

    /** Advance exactly one fixed tick. Systems are invoked in caller order,
     * with immutable copied inputs and seeded random(). Failed ticks roll back
     * world mutations, RNG, and tick (not outside effects of trusted systems). */
    step(systems = [], inputs = {}) {
      if (transaction) throw new Error('Nested world steps are not supported');
      const list = typeof systems === 'function' ? [systems] : Array.isArray(systems) ? [...systems] : systems;
      if (!Array.isArray(list) || list.some(system => typeof system !== 'function' || system.constructor?.name === 'AsyncFunction')) {
        throw new TypeError('Systems must be synchronous functions');
      }
      const data = freezeJson(assertJson(inputs, 'tick inputs'));
      if (tick === Number.MAX_SAFE_INTEGER) throw new RangeError('World tick limit reached');
      const oldTick = tick, oldRng = rngState;
      transaction = { before: new Map(), events: [] };
      tick++;
      try {
        const context = Object.freeze({ tick, dt: 1 / hz, inputs: data, random });
        for (const system of list) {
          const result = system(world, context);
          if (result && typeof result.then === 'function') {
            Promise.resolve(result).catch(() => {}); // reject the system contract without an unhandled rejection
            throw new TypeError('Systems must not return a Promise');
          }
        }
        if (transaction.events.length > Number.MAX_SAFE_INTEGER - revision) throw new RangeError('World revision limit reached');
        for (const event of transaction.events) publish(event);
        return tick;
      } catch (err) {
        for (const [id, old] of transaction.before) replace(id, old);
        rngState = oldRng;
        tick = oldTick;
        throw err;
      } finally { transaction = null; }
    },

    snapshot() {
      // One canonical copy also enforces the same complexity limit as restore.
      return assertJson({
        version: SNAPSHOT_VERSION, tick, tickHz: hz, rngState, schemaVersions,
        entities: sorted(entities.keys()).map(id => entities.get(id)),
      }, 'snapshot');
    },

    /** Validate everything before replacing world state. This accepts the
     * common minimal snapshot format; for exact RNG continuation use the
     * complete snapshot emitted above. Restoring invalidates history cursors. */
    restore(snapshot) {
      if (transaction) throw new Error('Cannot restore during a world step');
      const state = assertJson(snapshot, 'snapshot');
      if (!isRecord(state) || state.version !== SNAPSHOT_VERSION || !Number.isSafeInteger(state.tick) || state.tick < 0 ||
          !Array.isArray(state.entities) || state.entities.length > MAX_ENTITIES) throw new TypeError('Invalid snapshot version, tick, or entities');
      if (own(state, 'tickHz') && state.tickHz !== hz) throw new TypeError('Snapshot tickHz does not match world');
      if (own(state, 'schemaVersions') && !same(state.schemaVersions, schemaVersions)) throw new TypeError('Snapshot schema versions do not match world');
      const nextRng = own(state, 'rngState') ? seedState(state.rngState) : initialSeed;
      if (own(state, 'rngState') && state.rngState === 0) throw new TypeError('Invalid snapshot RNG state');
      const next = new Map();
      const nextIndexes = new Map(Object.keys(schemas).map(name => [name, new Set()]));
      for (const e of state.entities) {
        if (!isRecord(e) || !own(e, 'id') || !own(e, 'components') || Object.keys(e).length !== 2) throw new TypeError('Snapshot entities must have id and components');
        const id = idOf(e.id);
        if (next.has(id)) throw new TypeError(`Duplicate entity "${id}" in snapshot`);
        const entry = normalized(id, e.components);
        next.set(id, entry);
        for (const name of Object.keys(entry.components)) nextIndexes.get(name).add(id);
      }
      if (revision === Number.MAX_SAFE_INTEGER) throw new RangeError('World revision limit reached');
      entities = next;
      indexes = nextIndexes;
      tick = state.tick;
      rngState = nextRng;
      historyFloor = ++revision;
      changes = [];
      changeStart = 0;
      return world;
    },
  };
  return Object.freeze(world);
}
