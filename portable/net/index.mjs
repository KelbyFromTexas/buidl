// Portable, in-memory room authority. The caller supplies authenticated client IDs in a real transport.
// There is deliberately no WebSocket listener, real account authentication, or client-side prediction here.
export const FIELD_POLICIES = Object.freeze(['shared', 'local', 'owner', 'server', 'private']);
const MAX_COMMAND_BYTES = 8192;
const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const MAX_ENTITIES = 10000;
const unsafeKey = (k) => k === '__proto__' || k === 'constructor' || k === 'prototype';
const plain = (v) => v !== null && typeof v === 'object' && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const idOk = (s) => typeof s === 'string' && s.length > 0 && s.length <= 128 && !/[\u0000-\u001f\u007f]/.test(s);
const counter = (n) => Number.isSafeInteger(n) && n >= 0;
const encoder = new TextEncoder();
const bytes = (s) => encoder.encode(s).byteLength;

export class NetworkError extends Error {
  constructor(code, message = code) { super(message); this.name = 'NetworkError'; this.code = code; }
}
function fail(code) { throw new NetworkError(code); }

// Deterministic, detached JSON; rejects cycles, exotic objects, accessors, undefined, and unsafe keys.
function copy(value, limit = MAX_SNAPSHOT_BYTES) {
  let nodes = 0; const visited = new Set();
  function walk(v, depth) {
    if (++nodes > 100000 || depth > 32) fail('invalid-json');
    if (typeof v === 'string') { if (v.length > limit) fail('too-large'); return v; }
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v === 0 ? 0 : v;
    if (!Array.isArray(v) && !plain(v)) fail('invalid-json');
    if (visited.has(v)) fail('invalid-json');
    visited.add(v);
    let out;
    if (Array.isArray(v)) {
      if (v.length > 100000) fail('invalid-json');
      out = [];
      for (let i = 0; i < v.length; i++) {
        if (!Object.hasOwn(v, String(i))) fail('invalid-json');
        const d = Object.getOwnPropertyDescriptor(v, String(i));
        if (!d || !Object.hasOwn(d, 'value')) fail('invalid-json');
        out.push(walk(d.value, depth + 1));
      }
    } else {
      out = Object.fromEntries(Object.keys(v).sort().map((k) => {
        const d = Object.getOwnPropertyDescriptor(v, k);
        if (unsafeKey(k) || !d || !Object.hasOwn(d, 'value')) fail('invalid-json');
        return [k, walk(d.value, depth + 1)];
      }));
    }
    visited.delete(v);
    return out;
  }
  const out = walk(value, 0);
  if (bytes(JSON.stringify(out)) > limit) fail('too-large');
  return out;
}
function immediate(value) {
  if (value && typeof value.then === 'function') { Promise.resolve(value).catch(() => {}); fail('async-handler'); }
  return value;
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function snapshotOf(snapshot) {
  const s = copy(snapshot);
  if (!plain(s) || s.version !== 1 || !counter(s.tick) || !Array.isArray(s.entities) || s.entities.length > MAX_ENTITIES) fail('invalid-snapshot');
  const ids = new Set();
  for (const e of s.entities) {
    if (!plain(e) || !idOk(e.id) || ids.has(e.id) || !plain(e.components)) fail('invalid-snapshot');
    ids.add(e.id);
  }
  s.entities.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return s;
}
const defaultOwner = (entity) => entity.components.owner?.clientId;
function policyMap(policies) {
  const p = copy(policies);
  if (!plain(p)) fail('invalid-policy');
  for (const rule of Object.values(p)) {
    if (typeof rule === 'string' && FIELD_POLICIES.includes(rule)) continue;
    if (!plain(rule) || !Object.values(rule).every((v) => FIELD_POLICIES.includes(v))) fail('invalid-policy');
  }
  return p;
}
function ruleOf(policies, component, field) {
  if (!Object.hasOwn(policies, component)) return 'server';
  const rule = policies[component];
  return typeof rule === 'string' ? rule : Object.hasOwn(rule, field) ? rule[field] : 'server';
}
const visible = (policy, own) => policy === 'shared' || own && (policy === 'owner' || policy === 'private');

function project(s, clientId, policies, ownerOf) {
  if (!idOk(clientId)) fail('invalid-client');
  const entities = [];
  for (const e of s.entities) {
    const own = immediate(ownerOf(e)) === clientId;
    const components = [];
    for (const [name, value] of Object.entries(e.components)) {
      if (!Object.hasOwn(policies, name)) continue;
      const rule = policies[name];
      if (typeof rule === 'string') {
        if (visible(rule, own)) components.push([name, value]);
      } else if (plain(value)) {
        const fields = Object.entries(value).filter(([key]) => visible(ruleOf(policies, name, key), own));
        if (fields.length) components.push([name, Object.fromEntries(fields)]);
      }
    }
    // Do not disclose IDs of entities that contain only private/server/local fields.
    if (components.length) entities.push({ id: e.id, components: Object.fromEntries(components) });
  }
  return copy({ version: 1, tick: s.tick, entities });
}

/** Field rules are per component, or per top-level field. Unknown rules are authority-only.
 * shared: visible to all; owner: visible only to entity owner, owner setter available in validated commands;
 * private: visible only to entity owner, no owner setter; server/local: never sent.
 * Do not nest secret values inside a shared field. Ownership comes from trusted state, not a command's payload.
 */
export function projectSnapshot(snapshot, clientId, policies, ownerOf = defaultOwner) {
  return project(snapshotOf(snapshot), clientId, policyMap(policies), ownerOf);
}

function delta(before, after, base) {
  const older = new Map(before.entities.map((e) => [e.id, e]));
  const upsert = [];
  for (const e of after.entities) {
    const prior = older.get(e.id);
    if (!prior || JSON.stringify(prior) !== JSON.stringify(e)) upsert.push(e);
    older.delete(e.id);
  }
  return { kind: 'delta', base, revision: base + 1, tick: after.tick, upsert, remove: [...older.keys()] };
}

/** Apply a full/delta packet on a client. A bad base means request a full packet, not a speculative merge. */
export function applyUpdate(current, packet) {
  if (!plain(packet) || !counter(packet.revision) || packet.revision < 1) fail('invalid-packet');
  if (current && packet.revision <= current.revision) fail('stale-packet');
  if (packet.kind === 'full') {
    const snapshot = snapshotOf(packet.snapshot);
    if (current && snapshot.tick < current.snapshot.tick) fail('stale-tick');
    return { revision: packet.revision, snapshot };
  }
  if (packet.kind !== 'delta' || !current || packet.base !== current.revision || packet.revision !== packet.base + 1) fail('resync-required');
  if (!counter(packet.tick) || packet.tick < current.snapshot.tick || !Array.isArray(packet.remove) || !Array.isArray(packet.upsert)) fail('invalid-packet');
  const prior = snapshotOf(current.snapshot);
  const entities = new Map(prior.entities.map((e) => [e.id, e]));
  const changed = new Set();
  for (const id of packet.remove) {
    if (!idOk(id) || changed.has(id) || !entities.has(id)) fail('invalid-packet');
    changed.add(id); entities.delete(id);
  }
  const patch = snapshotOf({ version: 1, tick: packet.tick, entities: packet.upsert });
  for (const e of patch.entities) {
    if (changed.has(e.id)) fail('invalid-packet');
    changed.add(e.id); entities.set(e.id, e);
  }
  return { revision: packet.revision, snapshot: snapshotOf({ version: 1, tick: packet.tick, entities: [...entities.values()] }) };
}

export function createAuthority({ snapshot, policies = {}, ownerOf = defaultOwner, commands = {}, maxClients = 24 } = {}) {
  let state = freeze(snapshotOf(snapshot));
  const rules = freeze(policyMap(policies));
  if (typeof ownerOf !== 'function' || !Number.isInteger(maxClients) || maxClients < 1 || maxClients > 1000 || !plain(commands)) fail('invalid-config');
  const handlers = new Map();
  for (const [name, h] of Object.entries(commands)) {
    if (!idOk(name) || !h || typeof h.validate !== 'function' || typeof h.apply !== 'function') fail('invalid-command-handler');
    handlers.set(name, { validate: h.validate, apply: h.apply });
  }
  // A disconnected client retains its sequence and seat until resume or explicit authority forget().
  // Session handles are opaque in-process capabilities; a serialized or copied handle is invalid.
  // A real adapter must authenticate the joining ID and protect transport credentials separately.
  const clients = new Map();
  let busy = false;
  function requireSeat(session, connected = true) {
    const seat = clients.get(session?.clientId);
    if (!seat || seat.session !== session || seat.connected !== connected) fail('invalid-session');
    return seat;
  }
  function packetFor(seat, base) {
    const next = project(state, seat.clientId, rules, ownerOf);
    if (seat.revision >= Number.MAX_SAFE_INTEGER) fail('revision-overflow');
    const full = { kind: 'full', revision: seat.revision + 1, snapshot: next };
    let packet = base === seat.revision && seat.view ? delta(seat.view, next, seat.revision) : full;
    let detached;
    try { detached = copy(packet, MAX_SNAPSHOT_BYTES + 256); }
    catch (e) { if (packet.kind !== 'delta') throw e; packet = full; detached = copy(packet, MAX_SNAPSHOT_BYTES + 256); }
    seat.view = next;
    seat.revision = packet.revision;
    return detached; // caller cannot mutate baseline or authority state
  }
  function opened(seat) { return { session: seat.session, lastSequence: seat.sequence, packet: packetFor(seat) }; }

  return Object.freeze({
    join(clientId) {
      if (busy) fail('authority-busy');
      if (!idOk(clientId) || clients.has(clientId)) fail('invalid-client');
      if (clients.size >= maxClients) fail('room-full');
      const seat = { clientId, session: Object.freeze({ clientId, generation: 1 }), connected: true, sequence: 0, revision: 0, view: null };
      const result = opened(seat);
      clients.set(clientId, seat);
      return result;
    },
    disconnect(session) {
      if (busy) fail('authority-busy');
      const seat = requireSeat(session); seat.connected = false;
    },
    resume(session) {
      if (busy) fail('authority-busy');
      const seat = requireSeat(session, false);
      if (session.generation >= Number.MAX_SAFE_INTEGER) fail('session-overflow');
      // Prepare the full view before replacing the old handle; an error remains retryable.
      const next = { ...seat, connected: true, session: Object.freeze({ clientId: seat.clientId, generation: session.generation + 1 }) };
      const result = opened(next);
      clients.set(seat.clientId, next);
      return result;
    },
    forget(session) {
      if (busy) fail('authority-busy');
      const seat = requireSeat(session, false);
      clients.delete(seat.clientId);
    },
    sync(session, baseRevision) {
      if (busy) fail('authority-busy');
      return packetFor(requireSeat(session), baseRevision);
    },
    command(session, command) {
      // Never include a trusted reducer's exception or private snapshot in a command response.
      const rejected = (code) => ({ ok: false, code });
      if (busy) return rejected('authority-busy');
      let seat;
      try { seat = requireSeat(session); } catch { return rejected('invalid-session'); }
      let c;
      try { c = copy(command, MAX_COMMAND_BYTES); } catch (e) { return rejected(e.code === 'too-large' ? 'too-large' : 'invalid-command'); }
      if (!plain(c) || Object.keys(c).sort().join(',') !== 'payload,seq,tick,type' || !counter(c.seq) || c.seq < 1 || !counter(c.tick) || !idOk(c.type)) return rejected('invalid-command');
      if (c.seq <= seat.sequence) return rejected('replay');
      if (c.seq !== seat.sequence + 1) return rejected('out-of-order');
      if (c.tick !== state.tick) return rejected('wrong-tick');
      const h = handlers.get(c.type);
      if (!h) return rejected('unknown-command');
      busy = true;
      try {
        const payload = freeze(c.payload);
        const validate = { actor: seat.clientId, tick: state.tick, state: freeze(snapshotOf(state)) };
        if (immediate(h.validate(Object.freeze(validate), payload)) !== true) return rejected('rejected-command');
        const working = snapshotOf(state);
        const ctx = Object.freeze({
          actor: seat.clientId, tick: state.tick, state: working,
          setOwnerField(entityId, component, field, value) {
            const entity = working.entities.find((e) => e.id === entityId);
            const original = state.entities.find((e) => e.id === entityId);
            if (!entity || !original || immediate(ownerOf(original)) !== seat.clientId || !idOk(component) || !idOk(field) || unsafeKey(component) || unsafeKey(field) || ruleOf(rules, component, field) !== 'owner' || !Object.hasOwn(entity.components, component) || !plain(entity.components[component])) fail('not-owner');
            entity.components[component][field] = copy(value);
          },
        });
        const next = snapshotOf(immediate(h.apply(ctx, payload)) ?? working);
        if (next.tick !== state.tick) return rejected('wrong-tick');
        state = freeze(next);
        seat.sequence = c.seq;
        return { ok: true, seq: c.seq, tick: c.tick };
      } catch { return rejected('rejected-command'); }
      finally { busy = false; }
    },
    advance(step = () => {}) {
      if (busy) fail('authority-busy');
      if (typeof step !== 'function' || state.tick >= Number.MAX_SAFE_INTEGER) fail('invalid-step');
      busy = true;
      try {
        const working = snapshotOf(state), tick = state.tick + 1;
        working.tick = tick;
        const next = snapshotOf(immediate(step(working)) ?? working);
        if (next.tick !== tick) fail('wrong-tick');
        state = freeze(next);
        return tick;
      } finally { busy = false; }
    },
    // Server-only diagnostic/checkpoint. Never forward this API to a client.
    snapshot() { return snapshotOf(state); },
  });
}
