import { ServiceError, assertId, jsonCopy, plainRecord, limit } from './data.mjs';

/** Local demo directory only. Selecting an ID is not account authentication. */
export function createLocalIdentity(players = []) {
  if (!Array.isArray(players) || players.length > 1024) throw new ServiceError('invalid_identity', 'Expected a small local player array');
  const records = new Map();
  for (const raw of players) {
    const p = jsonCopy(raw, { maxBytes: 16 * 1024 });
    if (!plainRecord(p)) throw new ServiceError('invalid_identity', 'Player record must be an object');
    const id = assertId(p.id, 'player ID');
    if (records.has(id) || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 80) {
      throw new ServiceError('invalid_identity', 'Duplicate player or invalid name');
    }
    const entitlements = p.entitlements ?? [];
    if (!Array.isArray(entitlements) || entitlements.length > 256) throw new ServiceError('invalid_identity', 'Invalid local entitlements');
    records.set(id, Object.freeze({ id, name: p.name, entitlements: Object.freeze([...new Set(entitlements.map(x => assertId(x, 'entitlement ID')))]) }));
  }
  return Object.freeze({
    mode: 'local-demo',
    getPlayer(id) { return records.get(assertId(id, 'player ID')) ?? null; },
    hasEntitlement(id, entitlement) {
      return records.get(assertId(id, 'player ID'))?.entitlements.includes(assertId(entitlement, 'entitlement ID')) ?? false;
    },
  });
}

/** Local mock dispatcher; only explicitly registered handlers can run. No remote calls are provided. */
export function createScopedService({ identity, operations = {}, maxBytes } = {}) {
  if (identity?.mode !== 'local-demo' || !plainRecord(operations)) {
    throw new ServiceError('invalid_service', 'A local demo identity directory and explicit operations are required');
  }
  const bound = limit(maxBytes, 'maxBytes', 64 * 1024);
  const allowed = new Map();
  for (const [name, definition] of Object.entries(operations)) {
    assertId(name, 'operation ID');
    if (!plainRecord(definition) || typeof definition.handle !== 'function') throw new ServiceError('invalid_service', 'Operation must have a mock handler');
    const entitlement = definition.entitlement === undefined ? null : assertId(definition.entitlement, 'entitlement ID');
    allowed.set(name, { handle: definition.handle, entitlement });
  }
  return Object.freeze({
    mode: 'local-demo',
    async call(playerId, operation, input, { signal } = {}) {
      signal?.throwIfAborted();
      const player = identity.getPlayer(playerId);
      if (!player) throw new ServiceError('unknown_player', 'Unknown local player');
      const def = allowed.get(assertId(operation, 'operation ID'));
      if (!def) throw new ServiceError('unknown_operation', 'Operation is not registered');
      if (def.entitlement !== null && !identity.hasEntitlement(player.id, def.entitlement)) {
        throw new ServiceError('not_entitled', 'Local player is not entitled to this operation');
      }
      const boundedInput = jsonCopy(input, { maxBytes: bound });
      const result = await def.handle(Object.freeze({ player, signal }), boundedInput);
      signal?.throwIfAborted();
      return jsonCopy(result, { maxBytes: bound });
    },
  });
}
