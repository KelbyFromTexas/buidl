import { cloneJson, hashJson, sha256 } from './canonical.mjs';

export const AUTHORING_FORMAT = 1;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const KINDS = new Set(['logic', 'data', 'asset']);
const CAPABILITIES = new Set(['input', 'audio', 'storage', 'network', 'physics', 'render', 'identity', 'payments']);
const MAX_FILES = 500, MAX_FILE_BYTES = 64 * 1024 * 1024, MAX_TOTAL_BYTES = 256 * 1024 * 1024;

/** Package paths are portable ASCII relative paths, including on Windows. */
export function assertPackagePath(p) {
  if (typeof p !== 'string' || p.length === 0 || p.length > 240 || !p.split('/').every(part =>
    /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) && !part.endsWith('.') &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new TypeError(`Invalid portable package path: ${String(p)}`);
  }
  return p;
}

function exact(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw new TypeError(`Invalid ${label}`);
}

export function validateManifest(raw) {
  const m = cloneJson(raw);
  exact(m, ['formatVersion', 'id', 'version', 'runtimeVersion', 'entry', 'tickHz', 'capabilities', 'files'], 'manifest');
  if (m.formatVersion !== AUTHORING_FORMAT || typeof m.id !== 'string' || !ID.test(m.id) || typeof m.version !== 'string' || !VERSION.test(m.version) || m.runtimeVersion !== 1 || !Number.isInteger(m.tickHz) || m.tickHz < 1 || m.tickHz > 240) throw new TypeError('Invalid manifest version, ID or tick rate');
  assertPackagePath(m.entry);
  if (!Array.isArray(m.capabilities) || m.capabilities.some(c => !CAPABILITIES.has(c)) || new Set(m.capabilities).size !== m.capabilities.length) throw new TypeError('Unknown or duplicate capability');
  if (!Array.isArray(m.files) || !m.files.length || m.files.length > MAX_FILES) throw new TypeError('Invalid file list');
  const paths = new Set(), folded = new Set();
  let total = 0;
  for (const f of m.files) {
    exact(f, ['path', 'kind', 'bytes', 'sha256'], 'manifest file');
    assertPackagePath(f.path);
    if (paths.has(f.path) || folded.has(f.path.toLowerCase()) || !KINDS.has(f.kind) || !Number.isSafeInteger(f.bytes) || f.bytes < 0 || f.bytes > MAX_FILE_BYTES || typeof f.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(f.sha256)) throw new TypeError(`Invalid or duplicate manifest file: ${f.path}`);
    if (f.kind === 'logic' && !/\.(?:js|mjs|ts)$/.test(f.path)) throw new TypeError(`Unsupported logic extension: ${f.path}`);
    if (f.kind !== 'logic' && /\.(?:js|mjs|cjs|ts|tsx|jsx)$/i.test(f.path)) throw new TypeError(`Executable file must be declared as logic: ${f.path}`);
    total += f.bytes; paths.add(f.path); folded.add(f.path.toLowerCase());
  }
  for (const p of folded) {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; ++i) if (folded.has(parts.slice(0, i).join('/'))) throw new TypeError(`Package file/directory conflict: ${p}`);
  }
  if (total > MAX_TOTAL_BYTES) throw new TypeError('Package size exceeds limits');
  if (!m.files.some(f => f.path === m.entry && f.kind === 'logic')) throw new TypeError('Entry must be a declared logic file');
  return m;
}

function getBytes(content) {
  if (typeof content === 'string') {
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) throw new TypeError('File exceeds package size limit');
    return Buffer.from(content, 'utf8');
  }
  if (content instanceof Uint8Array) {
    if (content.byteLength > MAX_FILE_BYTES) throw new TypeError('File exceeds package size limit');
    return Buffer.from(content);
  }
  throw new TypeError('File contents must be UTF-8 text or bytes');
}

/** Build a metadata-only, reproducibly sorted manifest. Files are supplied in memory by the caller. */
export function createManifest({ id, version, entry, tickHz = 60, capabilities = [], files }) {
  if (!Array.isArray(files) || files.length > MAX_FILES) throw new TypeError('Invalid package files');
  return validateManifest({ formatVersion: AUTHORING_FORMAT, id, version, runtimeVersion: 1, entry, tickHz,
    capabilities: [...capabilities].sort(), files: files.map(({ path, kind, content }) => {
      assertPackagePath(path);
      const bytes = getBytes(content);
      return { path, kind, bytes: bytes.length, sha256: sha256(bytes) };
    }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  });
}

/** Validate integrity against supplied file bytes; never interpret an archive path or run script content. */
export function verifyPackage(rawManifest, files) {
  const manifest = validateManifest(rawManifest);
  if (!Array.isArray(files) || files.length !== manifest.files.length) throw new TypeError('Package file count mismatch');
  const byPath = new Map();
  for (const f of files) {
    assertPackagePath(f.path);
    if (byPath.has(f.path)) throw new TypeError(`Duplicate package file: ${f.path}`);
    byPath.set(f.path, f);
  }
  for (const f of manifest.files) {
    const entry = byPath.get(f.path);
    if (!entry || entry.kind !== f.kind) throw new TypeError(`Missing or mismatched file: ${f.path}`);
    const content = getBytes(entry.content);
    if (content.length !== f.bytes || sha256(content) !== f.sha256) throw new TypeError(`File integrity mismatch: ${f.path}`);
  }
  return { manifest, digest: hashJson({ ...manifest, capabilities: [...manifest.capabilities].sort(), files: [...manifest.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0) }) };
}
