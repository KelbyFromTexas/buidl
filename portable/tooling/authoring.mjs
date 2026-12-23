import { validatePortablePackage } from './script-validator.mjs';
import { cloneJson } from './canonical.mjs';

export const PORTABLE_AUTHORING_CONTRACT = `Author against BUIDL Portable Runtime v1. Return a new versioned manifest and explicit changed files, not a deployment.
Use named, synchronous ECMAScript/TypeScript exports and deterministic fixed-tick systems: (world, {tick, dt, inputs, random}) updates validated components through world.spawn/get/set/remove and consumes explicit input.
Keep simulation state and scene descriptors JSON-serializable; declare component/schema versions. Use seeded random() and tick for randomness and time. Replay must restore the same state and tick checksums with the same input.
Do not import Three.js or use the DOM, browser globals, process, clocks, network, wallets, file I/O, async logic, external libraries, or unlisted modules inside portable systems. Renderer, audio, storage, identity, payments, and networking are host adapters; any needed capability is declared in manifest, with no implicit access. Do not embed credentials.
Use only the explicitly provided host portable modules and package-relative imports of other listed logic files. Keep existing save data and migration compatibility; version new schema changes. Never execute or publish unreviewed generated files. Produce a preview and a deterministic test/replay report, state unavailable device gates honestly, and wait for explicit promotion. Preserve the last accepted version for rollback.`;

const detached = files => {
  if (!Array.isArray(files) || files.length > 500) throw new TypeError('Invalid preview file list');
  let bytes = 0;
  return files.map(f => {
    const content = f.content;
    if (typeof content !== 'string' && !(content instanceof Uint8Array)) throw new TypeError('File contents must be UTF-8 text or bytes');
    const size = typeof content === 'string' ? Buffer.byteLength(content, 'utf8') : content.byteLength;
    if (size > 64 * 1024 * 1024 || (bytes += size) > 256 * 1024 * 1024) throw new TypeError('Package size exceeds limits');
    return { path: f.path, kind: f.kind, content: typeof content === 'string' ? content : Buffer.from(content) };
  });
};

/** A deliberately in-memory authoring transaction. Persistence and authentication belong to the host store.
 * Validation is static. The check callback is a trusted host implementation, not arbitrary package JavaScript.
 */
export class AuthoringWorkspace {
  #history = new Map();
  #previews = new Map();
  #versions = new Map();
  #current = null;
  #serial = 0;
  #id = null;
  #runtimeModules;
  constructor({ runtimeModules = [] } = {}) { this.#runtimeModules = [...runtimeModules]; }
  get currentDigest() { return this.#current; }
  /** Stage a fresh copy, run static checks and an optional trusted deterministic test gate. */
  async preview(manifest, files, { check } = {}) {
    const copy = detached(files);
    const report = validatePortablePackage(manifest, copy, { runtimeModules: this.#runtimeModules });
    const { digest, ok: staticOk, issues } = report;
    if (this.#id && report.manifest.id !== this.#id) throw new Error('Package ID changed');
    const prior = this.#versions.get(report.manifest.version);
    if (prior && prior !== digest) throw new Error('Accepted version cannot be overwritten');
    const baseDigest = this.#current;
    const previewId = `preview-${++this.#serial}`;
    if (this.#previews.size >= 16) throw new Error('Too many authoring previews; discard one before retrying');
    // Check receives its own detached copy; it cannot mutate stored preview bytes.
    let result = { ok: false, evidence: 'Deterministic check not supplied' };
    if (staticOk && typeof check === 'function') {
      try {
        result = cloneJson(await check({ manifest: cloneJson(report.manifest), digest, files: detached(copy) }));
        if (!result || typeof result.ok !== 'boolean' || typeof result.evidence !== 'string' || result.evidence.trim().length === 0 || result.evidence.length > 2000) throw new Error('Invalid check report');
      } catch (error) { result = { ok: false, evidence: String(error?.message ?? 'Check failed').slice(0, 2000) }; }
    }
    const status = { ok: staticOk && result.ok, previewId, baseDigest, digest, version: report.manifest.version, issues, check: result };
    this.#previews.set(previewId, { status: cloneJson(status), manifest: report.manifest, files: copy });
    return cloneJson(status);
  }
  discard(previewId) { return this.#previews.delete(previewId); }
  /** The caller is responsible for explicit approval; promotion itself never deploys or executes. */
  promote(previewId) {
    const p = this.#previews.get(previewId);
    if (!p || !p.status.ok) throw new Error('A successful preview is required');
    if (p.status.baseDigest !== this.#current) throw new Error('Preview is stale; run checks against the current revision');
    if (this.#id && p.manifest.id !== this.#id) throw new Error('Package ID changed');
    const prior = this.#versions.get(p.manifest.version);
    if (prior && prior !== p.status.digest) throw new Error('Version already accepted with different content');
    this.#id = p.manifest.id;
    this.#history.set(p.status.digest, { manifest: p.manifest, files: p.files });
    this.#versions.set(p.manifest.version, p.status.digest);
    this.#current = p.status.digest;
    this.#previews.clear();
    return this.current();
  }
  current() {
    const item = this.#history.get(this.#current);
    return item ? { digest: this.#current, manifest: cloneJson(item.manifest), files: detached(item.files) } : null;
  }
  history() { return [...this.#history].map(([digest, r]) => ({ digest, id: r.manifest.id, version: r.manifest.version, current: digest === this.#current })); }
  rollback(digest) {
    if (!this.#history.has(digest)) throw new Error('Only an accepted revision can be restored');
    this.#current = digest;
    this.#previews.clear();
    return this.current();
  }
}
