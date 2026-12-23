import { createHash } from 'node:crypto';

/** A deterministic JSON encoding, with no implicit conversion of invalid state. */
export function canonicalJson(value, { maxNodes = 100_000, maxDepth = 64, maxTextBytes = 8 * 1024 * 1024 } = {}) {
  let count = 0;
  let textBytes = 0;
  const active = new Set();
  const text = s => {
    textBytes += Buffer.byteLength(s, 'utf8');
    if (textBytes > maxTextBytes) throw new TypeError('JSON text size limit exceeded');
    return JSON.stringify(s);
  };
  function visit(v, depth) {
    if (++count > maxNodes || depth > maxDepth) throw new TypeError('JSON limits exceeded');
    if (typeof v === 'string') return text(v);
    if (v === null || typeof v === 'boolean') return JSON.stringify(v);
    if (typeof v === 'number' && Number.isFinite(v)) return JSON.stringify(v);
    if (!v || typeof v !== 'object' || active.has(v)) throw new TypeError('Expected acyclic JSON data');
    active.add(v);
    try {
      if (Array.isArray(v)) {
        if (v.length > maxNodes || Reflect.ownKeys(v).length !== v.length + 1) throw new TypeError('Expected dense JSON array');
        return '[' + Array.from({ length: v.length }, (_, i) => {
          const d = Object.getOwnPropertyDescriptor(v, String(i));
          if (!d?.enumerable || !('value' in d)) throw new TypeError('Expected plain JSON array element');
          return visit(d.value, depth + 1);
        }).join(',') + ']';
      }
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) throw new TypeError('Expected plain JSON object');
      const keys = Reflect.ownKeys(v);
      if (keys.some(k => typeof k !== 'string' || ['__proto__', 'prototype', 'constructor'].includes(k))) throw new TypeError('Unexpected or unsafe JSON key');
      const fields = keys.sort().map(k => {
        const d = Object.getOwnPropertyDescriptor(v, k);
        if (!d?.enumerable || !('value' in d)) throw new TypeError('Expected enumerable JSON data property');
        return text(k) + ':' + visit(d.value, depth + 1);
      });
      return '{' + fields.join(',') + '}';
    } finally { active.delete(v); }
  }
  return visit(value, 0);
}

export const cloneJson = value => JSON.parse(canonicalJson(value));
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const hashJson = value => sha256(canonicalJson(value));
