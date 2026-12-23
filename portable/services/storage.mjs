import { ServiceError, assertStorageKey, assertRevision, limit, utf8Size } from './data.mjs';

export function storageLimits(options = {}) {
  return {
    maxValueBytes: limit(options.maxValueBytes, 'maxValueBytes', 4 * 1024 * 1024),
    maxKeys: limit(options.maxKeys, 'maxKeys', 1024, 100_000),
  };
}

export function checkWrite(key, value, expectedRevision, maxValueBytes) {
  assertStorageKey(key);
  assertRevision(expectedRevision);
  if (typeof value !== 'string' || value.length > maxValueBytes || utf8Size(value) > maxValueBytes) {
    throw new ServiceError('size_limit', 'Storage value must be bounded UTF-8 text');
  }
}

export function nextRevision(current, expected) {
  if ((current?.revision ?? null) !== expected) {
    throw new ServiceError('revision_conflict', 'The record changed; reload it before saving again');
  }
  const n = (current?.revision ?? 0) + 1;
  if (!Number.isSafeInteger(n)) throw new ServiceError('revision_limit', 'Record revision exhausted');
  return n;
}

/** Async compare-and-set storage interface. Records contain only text + revision. */
export function createMemoryStorage(options = {}) {
  const { maxValueBytes, maxKeys } = storageLimits(options);
  const records = new Map();
  return Object.freeze({
    async get(key) {
      assertStorageKey(key);
      const record = records.get(key);
      return record ? { ...record } : null;
    },
    async set(key, value, { expectedRevision } = {}) {
      checkWrite(key, value, expectedRevision, maxValueBytes);
      const current = records.get(key);
      const revision = nextRevision(current, expectedRevision);
      if (!current && records.size >= maxKeys) throw new ServiceError('storage_full', 'Storage key limit reached');
      const record = { revision, value };
      records.set(key, record);
      return { ...record };
    },
  });
}
