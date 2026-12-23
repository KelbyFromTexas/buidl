import { ServiceError, assertId, hexBytes, jsonCopy, limit, plainRecord } from './data.mjs';

const MIME_TYPES = new Set([
  'model/gltf-binary', 'image/png', 'image/jpeg', 'image/webp', 'audio/mpeg', 'audio/wav', 'video/mp4',
]);
const CONTENT_ID = /^sha256:[a-f0-9]{64}$/;

function nameOf(name) { return assertId(name, 'asset name'); }
function mimeOf(mime) {
  if (!MIME_TYPES.has(mime)) throw new ServiceError('invalid_asset', 'Unsupported asset media type');
  return mime;
}

/** Validate metadata only. The renderer/asset service must also verify media bytes before decoding. */
export function validateAssetManifest(manifest, options = {}) {
  const maxAssets = limit(options.maxAssets, 'maxAssets', 256, 4096);
  const maxAssetBytes = limit(options.maxAssetBytes, 'maxAssetBytes', 8 * 1024 * 1024);
  const maxTotalBytes = limit(options.maxTotalBytes, 'maxTotalBytes', 64 * 1024 * 1024, 1024 * 1024 * 1024);
  const input = jsonCopy(manifest, { maxBytes: 2 * 1024 * 1024 });
  if (!plainRecord(input) || input.version !== 1 || !Array.isArray(input.assets) || input.assets.length > maxAssets) {
    throw new ServiceError('invalid_asset', 'Expected a bounded version 1 asset manifest');
  }
  const names = new Set(), contents = new Map();
  let uniqueContentBytes = 0;
  for (const item of input.assets) {
    if (!plainRecord(item) || !CONTENT_ID.test(item.id ?? '') || !Number.isSafeInteger(item.size) || item.size < 1 || item.size > maxAssetBytes) {
      throw new ServiceError('invalid_asset', 'Invalid asset descriptor');
    }
    nameOf(item.name);
    mimeOf(item.mime);
    if (names.has(item.name)) throw new ServiceError('invalid_asset', 'Duplicate asset name');
    names.add(item.name);
    const prior = contents.get(item.id);
    if (prior && (prior.size !== item.size || prior.mime !== item.mime)) throw new ServiceError('invalid_asset', 'Inconsistent content metadata');
    if (!prior) {
      uniqueContentBytes += item.size;
      if (uniqueContentBytes > maxTotalBytes) throw new ServiceError('size_limit', 'Asset manifest exceeds its unique byte budget');
      contents.set(item.id, item);
    }
  }
  const assets = input.assets.map(({ name, id, mime, size }) => ({ name, id, mime, size })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { version: 1, assets, uniqueContentBytes };
}

/** Content-addressed metadata registry; it does not retain or upload binary payloads. */
export function createAssetManifest(options = {}) {
  const maxAssets = limit(options.maxAssets, 'maxAssets', 256, 4096);
  const maxAssetBytes = limit(options.maxAssetBytes, 'maxAssetBytes', 8 * 1024 * 1024);
  const maxTotalBytes = limit(options.maxTotalBytes, 'maxTotalBytes', 64 * 1024 * 1024, 1024 * 1024 * 1024);
  const allOptions = { maxAssets, maxAssetBytes, maxTotalBytes };
  const initial = validateAssetManifest(options.initial ?? { version: 1, assets: [] }, allOptions);
  const entries = new Map(initial.assets.map(item => [item.name, item]));
  function snapshot() { return validateAssetManifest({ version: 1, assets: [...entries.values()] }, allOptions); }
  return Object.freeze({
    async add({ name, mime, bytes } = {}) {
      nameOf(name); mimeOf(mime);
      if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > maxAssetBytes) throw new ServiceError('size_limit', 'Asset must contain bounded binary bytes');
      if (!globalThis.crypto?.subtle) throw new ServiceError('unsupported_crypto', 'This host does not expose SHA-256');
      const immutable = new Uint8Array(bytes);
      const hash = await globalThis.crypto.subtle.digest('SHA-256', immutable);
      const item = { name, id: `sha256:${hexBytes(new Uint8Array(hash))}`, mime, size: immutable.byteLength };
      const existing = entries.get(name);
      if (existing) {
        if (existing.id !== item.id || existing.mime !== item.mime || existing.size !== item.size) throw new ServiceError('asset_conflict', 'An immutable asset name already points to other content');
        return { ...existing };
      }
      validateAssetManifest({ version: 1, assets: [...entries.values(), item] }, allOptions);
      entries.set(name, item);
      return { ...item };
    },
    get(name) { const item = entries.get(nameOf(name)); return item ? { ...item } : null; },
    snapshot,
  });
}
