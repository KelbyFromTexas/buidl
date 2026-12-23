// Portable data boundary: JSON values and a small declarative component schema
// language. Declarations contain data, never runtime callbacks.
const BAD_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/;
const MAX_DEPTH = 64;
const MAX_NODES = 1_000_000;
const own = (value, key) => Object.hasOwn(value, key);

export function assertName(name, label = 'Name') {
  if (typeof name !== 'string' || !NAME.test(name) || BAD_KEYS.has(name)) throw new TypeError(`${label} must be a safe identifier`);
  return name;
}
export function isRecord(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

/** Validate and return a detached, canonical JSON copy. No getters, cycles,
 * typed arrays, functions, non-finite numbers, sparse arrays or inherited data. */
export function assertJson(value, label = 'data') {
  const ancestors = new Set();
  let count = 0;
  function copy(v, where, depth) {
    if (++count > MAX_NODES || depth > MAX_DEPTH) throw new TypeError(`${label} exceeds JSON complexity limit`);
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return Object.is(v, -0) ? 0 : v;
    if (typeof v !== 'object' || v === null || ancestors.has(v) || (!Array.isArray(v) && !isRecord(v))) {
      throw new TypeError(`${where} must be acyclic plain JSON data`);
    }
    ancestors.add(v);
    let out;
    if (Array.isArray(v)) {
      if (v.length > MAX_NODES - count) throw new TypeError(`${label} exceeds JSON complexity limit`);
      const desc = Object.getOwnPropertyDescriptors(v);
      const keys = Reflect.ownKeys(desc).filter(k => k !== 'length');
      if (keys.length !== v.length) throw new TypeError(`${where} must be a dense JSON array`);
      out = [];
      for (let i = 0; i < v.length; i++) {
        const d = desc[i];
        if (!d || !d.enumerable || !('value' in d)) throw new TypeError(`${where} must be a dense JSON array`);
        out.push(copy(d.value, `${where}[${i}]`, depth + 1));
      }
    } else {
      out = {};
      const desc = Object.getOwnPropertyDescriptors(v);
      const keys = Reflect.ownKeys(desc);
      if (keys.some(k => typeof k !== 'string' || BAD_KEYS.has(k))) throw new TypeError(`${where} has an unsafe JSON key`);
      for (const k of keys.sort()) {
        const d = desc[k];
        if (!d.enumerable || !('value' in d)) throw new TypeError(`${where}.${k} must be a plain JSON data property`);
        out[k] = copy(d.value, `${where}.${k}`, depth + 1);
      }
    }
    ancestors.delete(v);
    return out;
  }
  return copy(value, label, 0);
}

export function freezeJson(value) {
  if (value !== null && typeof value === 'object') {
    for (const v of Object.values(value)) freezeJson(v);
    Object.freeze(value);
  }
  return value;
}

const FIELD_TYPES = new Set(['number', 'integer', 'string', 'boolean', 'json', 'array', 'object']);
const compare = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function keysAre(value, allowed, where) {
  if (!isRecord(value)) throw new TypeError(`${where} must be an object`);
  for (const k of Object.keys(value)) if (!allowed.includes(k)) throw new TypeError(`${where} has unknown option "${k}"`);
}

function normalizeField(raw, where) {
  const field = typeof raw === 'string' ? { type: raw } : raw;
  keysAre(field, ['type', 'optional', 'default', 'min', 'max', 'minLength', 'maxLength', 'minItems', 'maxItems', 'items', 'fields', 'enum'], where);
  const type = field.type;
  if (!FIELD_TYPES.has(type)) throw new TypeError(`${where} has an unsupported field type`);
  const result = { type };
  if (own(field, 'optional')) {
    if (typeof field.optional !== 'boolean') throw new TypeError(`${where}.optional must be boolean`);
    if (field.optional) result.optional = true;
  }
  const allowedForType = {
    number: ['min', 'max'], integer: ['min', 'max'], string: ['minLength', 'maxLength'],
    array: ['minItems', 'maxItems', 'items'], object: ['fields'], boolean: [], json: [],
  }[type];
  for (const k of ['min', 'max', 'minLength', 'maxLength', 'minItems', 'maxItems', 'items', 'fields']) {
    if (own(field, k) && !allowedForType.includes(k)) throw new TypeError(`${where}.${k} is not valid for ${type}`);
  }
  for (const k of ['min', 'max']) if (own(field, k)) {
    if (typeof field[k] !== 'number' || !Number.isFinite(field[k]) || (type === 'integer' && !Number.isSafeInteger(field[k]))) throw new TypeError(`${where}.${k} must be a finite ${type}`);
    result[k] = field[k];
  }
  for (const k of ['minLength', 'maxLength', 'minItems', 'maxItems']) if (own(field, k)) {
    if (!Number.isSafeInteger(field[k]) || field[k] < 0) throw new TypeError(`${where}.${k} must be a nonnegative integer`);
    result[k] = field[k];
  }
  for (const [min, max] of [['min', 'max'], ['minLength', 'maxLength'], ['minItems', 'maxItems']]) {
    if (own(result, min) && own(result, max) && result[min] > result[max]) throw new TypeError(`${where} minimum exceeds maximum`);
  }
  if (type === 'array') {
    if (!own(field, 'items')) throw new TypeError(`${where}.items is required`);
    result.items = normalizeField(field.items, `${where}.items`);
    if (result.items.optional || own(result.items, 'default')) throw new TypeError(`${where}.items cannot be optional or have defaults`);
  }
  if (type === 'object') result.fields = normalizeFields(field.fields, `${where}.fields`);
  if (own(field, 'enum')) {
    if (!Array.isArray(field.enum) || !field.enum.length) throw new TypeError(`${where}.enum must be a nonempty array`);
    result.enum = field.enum.map((v, i) => validateField(result, v, `${where}.enum[${i}]`));
    if (new Set(result.enum.map(v => JSON.stringify(v))).size !== result.enum.length) throw new TypeError(`${where}.enum has duplicate values`);
  }
  if (own(field, 'default')) result.default = validateField(result, field.default, `${where}.default`);
  return result;
}

function normalizeFields(fields, where) {
  if (!isRecord(fields)) throw new TypeError(`${where} must declare fields`);
  const out = {};
  for (const k of Object.keys(fields).sort()) out[assertName(k, `${where} field`)] = normalizeField(fields[k], `${where}.${k}`);
  return out;
}

/** {Component: {version:1, fields:{x:'number'}}}. Field-only shorthand
 * is accepted for version 1. The canonical schema is deeply immutable. */
export function normalizeSchemas(schemas) {
  const input = assertJson(schemas, 'schemas');
  if (!isRecord(input)) throw new TypeError('schemas must be a component dictionary');
  const out = {};
  for (const [name, raw] of Object.entries(input)) {
    assertName(name, 'Component name');
    if (!isRecord(raw)) throw new TypeError(`Schema ${name} must be an object`);
    const spec = own(raw, 'fields') || typeof raw.version === 'number' ? raw : { fields: raw };
    keysAre(spec, ['version', 'fields'], `Schema ${name}`);
    const version = own(spec, 'version') ? spec.version : 1;
    if (!Number.isSafeInteger(version) || version < 1) throw new TypeError(`Schema ${name} version must be a positive integer`);
    out[name] = { version, fields: normalizeFields(spec.fields, `Schema ${name}.fields`) };
  }
  return freezeJson(out);
}

function validateField(field, value, where) {
  const type = field.type;
  let out = value;
  if (type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) throw new TypeError(`${where} must be a finite number`);
  if (type === 'integer' && !Number.isSafeInteger(value)) throw new TypeError(`${where} must be a safe integer`);
  if (type === 'string' && typeof value !== 'string') throw new TypeError(`${where} must be a string`);
  if (type === 'boolean' && typeof value !== 'boolean') throw new TypeError(`${where} must be a boolean`);
  if ((type === 'number' || type === 'integer') && ((own(field, 'min') && value < field.min) || (own(field, 'max') && value > field.max))) throw new TypeError(`${where} is outside its numeric range`);
  if (type === 'string' && ((own(field, 'minLength') && value.length < field.minLength) || (own(field, 'maxLength') && value.length > field.maxLength))) throw new TypeError(`${where} is outside its length range`);
  if (type === 'array') {
    if (!Array.isArray(value)) throw new TypeError(`${where} must be an array`);
    if ((own(field, 'minItems') && value.length < field.minItems) || (own(field, 'maxItems') && value.length > field.maxItems)) throw new TypeError(`${where} is outside its item count range`);
    out = value.map((v, i) => validateField(field.items, v, `${where}[${i}]`));
  }
  if (type === 'object') out = validateFields(field.fields, value, where);
  if (field.enum && !field.enum.some(v => compare(v, out))) throw new TypeError(`${where} is not an allowed value`);
  return out;
}

function validateFields(fields, data, where) {
  if (!isRecord(data)) throw new TypeError(`${where} must be an object`);
  for (const name of Object.keys(data)) if (!own(fields, name)) throw new TypeError(`${where} has unknown field "${name}"`);
  const out = {};
  for (const [name, field] of Object.entries(fields)) {
    if (own(data, name)) out[name] = validateField(field, data[name], `${where}.${name}`);
    else if (own(field, 'default')) out[name] = assertJson(field.default);
    else if (!field.optional) throw new TypeError(`${where}.${name} is required`);
  }
  return out;
}

/** Validate one value against a normalized component schema, applying defaults.
 * Call normalizeSchemas once up front. No caller-owned references are retained. */
export function validateComponent(schema, value, label = 'component') {
  if (!schema || !isRecord(schema.fields)) throw new TypeError('Unknown component schema');
  return validateFields(schema.fields, assertJson(value, label), label);
}
