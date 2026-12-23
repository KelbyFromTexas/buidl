// Portable JSON validation. No DOM, filesystem, renderer or browser APIs.
export class ServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
  }
}

export function limit(value, label, fallback, max = 16 * 1024 * 1024) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new ServiceError('invalid_limit', `${label} must be a positive integer no larger than ${max}`);
  }
  return value;
}

export const plainRecord = value => value !== null && typeof value === 'object' &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

export const utf8Size = text => new TextEncoder().encode(text).byteLength;

export function assertId(value, label = 'ID') {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:@-]{0,63}$/.test(value)) {
    throw new ServiceError('invalid_id', `${label} must be 1 to 64 safe identifier characters`);
  }
  return value;
}

export function assertStorageKey(key) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,511}$/.test(key)) {
    throw new ServiceError('invalid_key', 'Storage key must be 1 to 512 safe characters');
  }
  return key;
}

export function assertRevision(revision) {
  if (revision !== null && (!Number.isSafeInteger(revision) || revision < 1)) {
    throw new ServiceError('invalid_revision', 'expectedRevision must be null or a positive revision number');
  }
  return revision;
}

/** Reject values that cannot round-trip as JSON instead of silently dropping them. */
export function jsonCopy(input, options = {}) {
  const bytes = limit(options.maxBytes, 'maxBytes', 512 * 1024);
  const maxDepth = limit(options.maxDepth, 'maxDepth', 32, 128);
  const maxNodes = limit(options.maxNodes, 'maxNodes', 100_000, 1_000_000);
  const seen = new Set();
  let nodes = 0, characters = 0;

  function visit(value, depth) {
    if (++nodes > maxNodes || depth > maxDepth) {
      throw new ServiceError('size_limit', 'JSON contains too many values or nesting levels');
    }
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      if ((characters += value.length) > bytes) throw new ServiceError('size_limit', 'JSON exceeds the byte limit');
      return value;
    }
    if ((typeof value !== 'object' || value === null) || (!Array.isArray(value) && !plainRecord(value))) {
      throw new ServiceError('invalid_json', 'Only plain, finite JSON values are supported');
    }
    if (seen.has(value)) throw new ServiceError('invalid_json', 'Cyclic JSON is not supported');
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        if (value.length > maxNodes - nodes) throw new ServiceError('size_limit', 'JSON array is too long');
        // Do not accept sparse arrays, accessor values or properties that JSON would discard.
        const keys = Reflect.ownKeys(value);
        if (keys.length !== value.length + 1) throw new ServiceError('invalid_json', 'JSON arrays must be dense');
        const out = new Array(value.length);
        for (let i = 0; i < value.length; i++) {
          const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
          if (!descriptor || !('value' in descriptor)) throw new ServiceError('invalid_json', 'Invalid JSON array value');
          out[i] = visit(descriptor.value, depth + 1);
        }
        return out;
      }
      const out = Object.create(null);
      for (const key of Reflect.ownKeys(value)) {
        if (typeof key !== 'string') throw new ServiceError('invalid_json', 'Symbol JSON keys are not supported');
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor?.enumerable || !('value' in descriptor)) {
          throw new ServiceError('invalid_json', 'Only enumerable data properties are supported');
        }
        if ((characters += key.length) > bytes) throw new ServiceError('size_limit', 'JSON exceeds the byte limit');
        out[key] = visit(descriptor.value, depth + 1);
      }
      return out;
    } finally { seen.delete(value); }
  }
  const text = JSON.stringify(visit(input, 0));
  if (utf8Size(text) > bytes) throw new ServiceError('size_limit', 'JSON exceeds the byte limit');
  return JSON.parse(text);
}

/** Stable JSON text for small idempotency signatures, not a cryptographic hash. */
export function canonicalJson(value) {
  if (value !== null && typeof value === 'object') {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function hexBytes(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
