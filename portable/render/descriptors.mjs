// Versioned, renderer-neutral data. All transforms use right-handed XYZ coordinates,
// radians for Euler rotation (XYZ order), and world units. A plane lies in local XY.
export const RENDER_VERSION = 1;
export const SHAPES = Object.freeze(['box', 'sphere', 'plane']);
const MAX_ENTITIES = 100_000;
const COLOR = /^#[\da-f]{6}$/i;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const vec3 = (value, label, predicate = finite) => {
  if (!Array.isArray(value) || value.length !== 3 || !Array.from(value).every(predicate)) throw new TypeError(`${label} must be a valid three-number array`);
  return Object.freeze(Array.from(value));
};
const freeze = Object.freeze;
export const DEFAULT_CAMERA = freeze({ position: freeze([0, 4, 8]), target: freeze([0, 0, 0]), up: freeze([0, 1, 0]), fov: 60, near: 0.1, far: 1000 });
export const QUALITY = freeze({
  low: freeze({ sphereSegments: 12, pixelRatioLimit: 1, cull: true }),
  medium: freeze({ sphereSegments: 24, pixelRatioLimit: 1.5, cull: true }),
  high: freeze({ sphereSegments: 32, pixelRatioLimit: 2, cull: true }),
});

export function normalizeQuality(value = 'medium') {
  if (typeof value === 'string') {
    if (!Object.hasOwn(QUALITY, value)) throw new RangeError(`Unknown quality preset: ${value}`);
    return QUALITY[value];
  }
  if (!record(value)) throw new TypeError('quality must be a preset or descriptor');
  const q = { ...QUALITY.medium, ...value };
  if (!Number.isInteger(q.sphereSegments) || q.sphereSegments < 8 || q.sphereSegments > 64) throw new RangeError('sphereSegments must be an integer from 8 to 64');
  if (!finite(q.pixelRatioLimit) || q.pixelRatioLimit < 0.25 || q.pixelRatioLimit > 3 || typeof q.cull !== 'boolean') throw new RangeError('Invalid quality settings');
  return freeze({ sphereSegments: q.sphereSegments, pixelRatioLimit: q.pixelRatioLimit, cull: q.cull });
}

export function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function cross(a, b) { return [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]]; }
export function unit(v) {
  const length = Math.hypot(...v);
  if (!Number.isFinite(length) || length < 1e-8) throw new RangeError('Degenerate camera direction');
  return v.map((x) => x / length);
}

export function normalizeCamera(value = {}) {
  if (!record(value)) throw new TypeError('camera must be a descriptor');
  const c = { ...DEFAULT_CAMERA, ...value };
  const position = vec3(c.position, 'camera.position'), target = vec3(c.target, 'camera.target'), up = vec3(c.up, 'camera.up');
  const forward = unit(sub(target, position)), right = unit(cross(forward, up)), vertical = cross(right, forward);
  if (!finite(c.fov) || c.fov <= 1 || c.fov >= 179 || !finite(c.near) || c.near <= 0 || !finite(c.far) || c.far <= c.near) throw new RangeError('Invalid camera projection');
  return freeze({ position, target, up, fov: c.fov, near: c.near, far: c.far, forward: freeze(forward), right: freeze(right), vertical: freeze(vertical) });
}

export function normalizeSnapshot(snapshot) {
  if (!record(snapshot) || snapshot.version !== RENDER_VERSION || !Number.isSafeInteger(snapshot.tick) || snapshot.tick < 0 || !Array.isArray(snapshot.entities) || snapshot.entities.length > MAX_ENTITIES) throw new TypeError('Invalid version 1 render snapshot');
  const ids = new Set(), entities = [];
  for (const entity of snapshot.entities) {
    if (!record(entity) || typeof entity.id !== 'string' || entity.id.length < 1 || entity.id.length > 256 || ids.has(entity.id) || !record(entity.components)) throw new TypeError('Each entity needs a unique string id and components');
    ids.add(entity.id);
    const { transform, render } = entity.components;
    if (render == null) continue; // non-visual simulation entities stay out of the renderer
    if (!record(render) || !SHAPES.includes(render.shape) || typeof render.color !== 'string' || !COLOR.test(render.color)) throw new TypeError(`Invalid primitive render descriptor: ${entity.id}`);
    if (!record(transform)) throw new TypeError(`Missing transform: ${entity.id}`);
    if (render.visible !== undefined && typeof render.visible !== 'boolean') throw new TypeError(`Invalid visibility: ${entity.id}`);
    const size = vec3(render.size, `${entity.id}.render.size`, (n) => finite(n) && n > 0);
    entities.push(freeze({
      id: entity.id,
      transform: freeze({ position: vec3(transform.position, `${entity.id}.position`), rotation: vec3(transform.rotation, `${entity.id}.rotation`), scale: vec3(transform.scale, `${entity.id}.scale`) }),
      shape: render.shape, size, material: freeze({ type: 'unlit', color: render.color.toLowerCase() }), visible: render.visible !== false,
    }));
  }
  return freeze({ version: RENDER_VERSION, tick: snapshot.tick, entities: freeze(entities) });
}

export function boundsRadius(entity) {
  const [x, y, z] = entity.size.map((n, i) => Math.abs(n * entity.transform.scale[i]) * 0.5);
  return entity.shape === 'sphere' ? Math.max(x, y, z) : entity.shape === 'plane' ? Math.hypot(x, y) : Math.hypot(x, y, z);
}

/** Conservative sphere-vs-frustum test. Keep boundary objects rather than popping them. */
export function inFrustum(entity, camera, aspect) {
  const radius = boundsRadius(entity), rel = sub(entity.transform.position, camera.position);
  const depth = dot(rel, camera.forward);
  if (depth + radius < camera.near || depth - radius > camera.far) return false;
  const ty = Math.tan(camera.fov * Math.PI / 360), tx = ty * aspect;
  return Math.abs(dot(rel, camera.right)) - depth * tx <= radius * Math.hypot(1, tx)
      && Math.abs(dot(rel, camera.vertical)) - depth * ty <= radius * Math.hypot(1, ty);
}

const lerp = (a, b, alpha) => a + (b - a) * alpha;
const angle = (a, b, alpha) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * alpha;
export function interpolateEntity(entity, previous, alpha) {
  if (!previous || alpha === 1) return entity;
  const a = previous.transform, b = entity.transform;
  return { ...entity, transform: {
    position: b.position.map((n, i) => lerp(a.position[i], n, alpha)),
    rotation: b.rotation.map((n, i) => angle(a.rotation[i], n, alpha)),
    scale: b.scale.map((n, i) => lerp(a.scale[i], n, alpha)),
  } };
}
