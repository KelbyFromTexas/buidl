import { ServiceError, assertId, hexBytes, jsonCopy, limit, plainRecord } from './data.mjs';

/** Preserve extra JSON fields while checking the portable v1 snapshot envelope. */
export function validateSnapshot(snapshot, options = {}) {
  const maxEntities = limit(options.maxEntities, 'maxEntities', 4096, 100_000);
  const maxComponents = limit(options.maxComponents, 'maxComponents', 128, 4096);
  const validated = jsonCopy(snapshot, options);
  if (!plainRecord(validated) || validated.version !== 1 ||
      !Number.isSafeInteger(validated.tick) || validated.tick < 0 || !Array.isArray(validated.entities)) {
    throw new ServiceError('invalid_snapshot', 'Expected portable snapshot version 1, nonnegative integer tick and entities');
  }
  if (validated.entities.length > maxEntities) throw new ServiceError('size_limit', 'Snapshot has too many entities');
  const ids = new Set();
  for (const entity of validated.entities) {
    if (!plainRecord(entity) || typeof entity.id !== 'string' || !entity.id || entity.id.length > 128 ||
        !plainRecord(entity.components) || ids.has(entity.id)) {
      throw new ServiceError('invalid_snapshot', 'Each entity must have a unique bounded ID and components object');
    }
    if (Object.keys(entity.components).length > maxComponents) throw new ServiceError('size_limit', 'Entity has too many components');
    ids.add(entity.id);
  }
  return validated;
}

const encoded = id => hexBytes(new TextEncoder().encode(id));
const roomKey = roomId => `room-${encoded(assertId(roomId, 'roomId'))}`;
const playerKey = (playerId, roomId) => `player-${encoded(assertId(playerId, 'playerId'))}-${encoded(assertId(roomId, 'roomId'))}`;

/** Trusted host interface: the caller must authorize room/player access and supply the correct projection. */
export function createSaveService({ storage, limits = {} } = {}) {
  if (!storage || typeof storage.get !== 'function' || typeof storage.set !== 'function') {
    throw new ServiceError('invalid_storage', 'A text compare-and-set storage adapter is required');
  }
  const room = { maxBytes: limit(limits.roomBytes, 'roomBytes', 512 * 1024), maxEntities: limit(limits.roomEntities, 'roomEntities', 4096, 100_000) };
  const player = { maxBytes: limit(limits.playerBytes, 'playerBytes', 128 * 1024), maxEntities: limit(limits.playerEntities, 'playerEntities', 1024, 100_000) };

  async function load(key, policy) {
    const record = await storage.get(key);
    if (record === null) return null;
    if (!Number.isSafeInteger(record?.revision) || record.revision < 1 || typeof record.value !== 'string') {
      throw new ServiceError('corrupt_record', 'Stored save record is invalid');
    }
    if (record.value.length > policy.maxBytes || new TextEncoder().encode(record.value).byteLength > policy.maxBytes) {
      throw new ServiceError('size_limit', 'Stored save exceeds the configured byte limit');
    }
    let parsed;
    try { parsed = JSON.parse(record.value); } catch { throw new ServiceError('corrupt_record', 'Stored save is not valid JSON'); }
    return { revision: record.revision, snapshot: validateSnapshot(parsed, policy) };
  }
  async function save(key, raw, policy, options) {
    const snapshot = validateSnapshot(raw, policy);
    const { revision } = await storage.set(key, JSON.stringify(snapshot), options);
    return { revision, snapshot };
  }

  return Object.freeze({
    async loadRoom(roomId) { return load(roomKey(roomId), room); },
    async saveRoom(roomId, snapshot, options) { return save(roomKey(roomId), snapshot, room, options); },
    async loadPlayer(playerId, roomId) { return load(playerKey(playerId, roomId), player); },
    async savePlayer(playerId, roomId, snapshot, options) { return save(playerKey(playerId, roomId), snapshot, player, options); },
  });
}
