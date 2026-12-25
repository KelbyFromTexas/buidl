// Structured, bounded observations crossing the untrusted game-frame boundary.
// Only geometry, collider dimensions and short object references are copied.
export const SPATIAL_LIMIT = 16;
export const SPATIAL_SCAN_LIMIT = 512;
const KINDS = ['thing', 'mesh', 'solid', 'rigid', 'sensor'];
const MEASUREMENTS = ['vertices', 'geometry-envelope', 'stored-solid', 'rapier-shape'];
const finite = n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7;
const vec = (a,n) => Array.isArray(a) && a.length === n && Array.from(a).every(finite);
const obj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const integer = n => Number.isSafeInteger(n) && n >= 0;
export function spatialRef(value, fallback) {
  // No object state, player names, arbitrary prose, URLs, or long credential-like IDs.
  return typeof value === 'string' && /^[a-zA-Z0-9_.: -]{1,40}$/.test(value)
    && value.trim() === value && !/(?:secret|password|token|bearer|authorization|sk-ant|sk-[a-z0-9]{12}|api[_-]?key|credential)/i.test(value)
    && !/[a-zA-Z0-9]{25}/.test(value) ? value : fallback;
}
export function validateSpatial(value) {
  if (!obj(value) || value.version !== 1 || !integer(value.frame) || !vec(value.center,3)
    || typeof value.truncated !== 'boolean' || !Array.isArray(value.objects) || value.objects.length > SPATIAL_LIMIT) return null;
  const objects = [];
  for (const r of value.objects) {
    if (!obj(r) || !KINDS.includes(r.kind) || !MEASUREMENTS.includes(r.measured)
      || typeof r.ref !== 'string' || spatialRef(r.ref, '') !== r.ref
      || !vec(r.min,3) || !vec(r.max,3) || r.max.some((v,i) => v < r.min[i])
      || typeof r.hidden !== 'boolean' || (r.matrix !== undefined && !vec(r.matrix,16))) return null;
    if ((r.kind === 'mesh' || r.kind === 'thing') !== (r.measured === 'vertices' || r.measured === 'geometry-envelope')) return null;
    if ((r.kind === 'mesh' || r.kind === 'thing') !== (r.matrix !== undefined)) return null;
    if (r.kind === 'solid' && r.measured !== 'stored-solid') return null;
    if ((r.kind === 'rigid' || r.kind === 'sensor') && r.measured !== 'rapier-shape') return null;
    objects.push({kind:r.kind, ref:r.ref, measured:r.measured, min:[...r.min], max:[...r.max], hidden:r.hidden,
      ...(r.matrix !== undefined ? {matrix:[...r.matrix]} : {})});
  }
  return {version:1,frame:value.frame,center:[...value.center],truncated:value.truncated,objects};
}
