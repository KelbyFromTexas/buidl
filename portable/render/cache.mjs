// Reference-counted resource handles. A factory runs at most once for one live key.
// Handles may be independently released; the resource is disposed after the last
// reference (or cache.dispose()). The asset value can be a geometry, a material,
// a GPU buffer, or a promise; async resolution after release still disposes.
export function createAssetCache({ dispose = (asset) => asset?.dispose?.(), onError = () => {} } = {}) {
  const entries = new Map();
  let closed = false, created = 0, disposed = 0;
  const discard = (entry) => {
    if (entry.dead) return;
    entry.dead = true;
    if (entries.get(entry.key) === entry) entries.delete(entry.key);
    const cleanup = (resource) => {
      disposed++;
      try { dispose(resource); } catch (error) { onError(error); }
    };
    if (entry.asset && typeof entry.asset.then === 'function') void Promise.resolve(entry.asset).then(cleanup, () => {});
    else cleanup(entry.asset);
  };
  return {
    acquire(key, create) {
      if (closed) throw new Error('Asset cache is disposed');
      let entry = entries.get(key);
      if (!entry) {
        entry = { key, asset: create(key), refs: 0, dead: false };
        entries.set(key, entry);
        created++;
        // Failed asynchronous entries can be retried; they have no resource to clean up.
        if (entry.asset && typeof entry.asset.then === 'function') {
          void Promise.resolve(entry.asset).catch(() => { if (entries.get(key) === entry) entries.delete(key); entry.dead = true; });
        }
      }
      entry.refs++;
      let released = false;
      return Object.freeze({
        key, value: entry.asset,
        release() {
          if (released) return;
          released = true;
          if (!entry.dead && --entry.refs === 0) discard(entry);
        },
      });
    },
    stats() { return { entries: entries.size, references: [...entries.values()].reduce((n, e) => n + e.refs, 0), created, disposed }; },
    dispose() {
      if (closed) return;
      closed = true;
      for (const entry of entries.values()) discard(entry);
    },
  };
}
