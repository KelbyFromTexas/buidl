import { normalizeCamera, normalizeQuality, normalizeSnapshot, interpolateEntity, inFrustum } from './descriptors.mjs';

/** Snapshot renderer contract: resize({width,height,pixelRatio,quality}), render(frame), dispose().
 * Frame: {tick, alpha, items, liveIds, camera, quality, viewport}. Adapters receive only data.
 */
export function createSnapshotRenderer({ adapter, quality = 'medium', camera = {}, width = 640, height = 360, pixelRatio = 1 } = {}) {
  if (!adapter || typeof adapter.render !== 'function' || typeof adapter.resize !== 'function' || typeof adapter.dispose !== 'function') throw new TypeError('Invalid render adapter');
  let q = normalizeQuality(quality), c = normalizeCamera(camera);
  let current = null, previous = new Map(), closed = false, rawPixelRatio = pixelRatio, viewport;
  let lastStats = null;
  const active = () => { if (closed) throw new Error('Renderer is disposed'); };
  const resize = (w, h, dpr = rawPixelRatio) => {
    active();
    if (![w, h, dpr].every((x) => typeof x === 'number' && Number.isFinite(x) && x > 0)) throw new RangeError('Invalid viewport');
    rawPixelRatio = dpr;
    const next = Object.freeze({ width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)), pixelRatio: Math.min(dpr, q.pixelRatioLimit) });
    adapter.resize({ ...next, quality: q });
    viewport = next;
  };
  resize(width, height, pixelRatio);
  const now = () => globalThis.performance?.now() ?? Date.now();
  return {
    submit(snapshot) {
      active();
      const next = normalizeSnapshot(snapshot);
      if (current && next.tick < current.tick) return false;
      if (!current || next.tick !== current.tick) previous = new Map((current?.entities ?? []).map((entity) => [entity.id, entity]));
      current = next;
      return true;
    },
    setCamera(camera) { active(); c = normalizeCamera(camera); },
    setQuality(quality) { active(); q = normalizeQuality(quality); resize(viewport.width, viewport.height); },
    resize,
    render({ alpha = 1 } = {}) {
      active();
      if (typeof alpha !== 'number' || !Number.isFinite(alpha)) throw new TypeError('alpha must be finite');
      const start = now(), mix = Math.max(0, Math.min(1, alpha));
      const items = [], liveIds = new Set(), aspect = viewport.width / viewport.height;
      let culled = 0, hidden = 0, interpolated = 0;
      for (const entity of current?.entities ?? []) {
        liveIds.add(entity.id);
        if (!entity.visible) { hidden++; continue; }
        const older = previous.get(entity.id);
        const item = interpolateEntity(entity, older, mix);
        if (older && mix < 1) interpolated++;
        if (q.cull && !inFrustum(item, c, aspect)) culled++;
        else items.push(item);
      }
      const backend = adapter.render({ tick: current?.tick ?? 0, alpha: mix, items, liveIds, camera: c, quality: q, viewport }) ?? {};
      lastStats = Object.freeze({ ...backend, tick: current?.tick ?? 0, submitted: liveIds.size, visible: items.length, culled, hidden, interpolated, cpuMs: now() - start, backend: adapter.kind ?? 'custom' });
      return lastStats;
    },
    get stats() { return lastStats; },
    dispose() { if (!closed) { closed = true; previous.clear(); current = null; adapter.dispose(); } },
  };
}
