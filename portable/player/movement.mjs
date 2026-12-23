import { AXIS_SCALE, normalizeControls } from './input.mjs';
// Fixed-point movement: x/z coordinates and extents are integer world units.
// A game chooses its scale and tick rate; this function never sees a wall clock.
const MAX = 1_000_000_000;
function integer(n, name, min = -MAX, max = MAX) {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new RangeError(`Invalid ${name}`);
  return n;
}
function box(rect) {
  if (!rect || typeof rect !== 'object') throw new TypeError('Expected collision box');
  const b = { minX: integer(rect.minX, 'minX'), maxX: integer(rect.maxX, 'maxX'), minZ: integer(rect.minZ, 'minZ'), maxZ: integer(rect.maxZ, 'maxZ') };
  if (b.minX >= b.maxX || b.minZ >= b.maxZ) throw new RangeError('Collision box must have positive dimensions');
  return b;
}
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const overlap = (a0, a1, b0, b1) => a0 < b1 && b0 < a1;
const ceilSqrt = (n) => {
  let i = Math.floor(Math.sqrt(n));
  while (i * i < n) i++;
  while (i > 0 && (i - 1) * (i - 1) >= n) i--;
  return i;
};
const truncRatio = (n, d) => Math.trunc(n / d) || 0;
/** Axis-order is specified (X then Z). Sweeps cover the entire movement, so
 * even a fast body cannot tunnel through an intervening axis-aligned wall. */
export function stepBody(position, value, settings) {
  const x = integer(position?.x, 'body x'), z = integer(position?.z, 'body z');
  const speed = integer(settings?.speed, 'speed', 0, 1_000_000);
  const hx = integer(settings?.halfWidth, 'halfWidth', 1, MAX);
  const hz = integer(settings?.halfDepth, 'halfDepth', 1, MAX);
  const bounds = box(settings?.bounds);
  if (bounds.minX + hx > bounds.maxX - hx || bounds.minZ + hz > bounds.maxZ - hz)
    throw new RangeError('Body is too large for its bounds');
  const walls = (settings.obstacles ?? []).map(box);
  const minX = bounds.minX + hx, maxX = bounds.maxX - hx;
  const minZ = bounds.minZ + hz, maxZ = bounds.maxZ - hz;
  if (x < minX || x > maxX || z < minZ || z > maxZ || walls.some((w) =>
    overlap(x - hx, x + hx, w.minX, w.maxX) && overlap(z - hz, z + hz, w.minZ, w.maxZ)))
    throw new RangeError('Body starts inside a wall or outside its bounds');
  const c = normalizeControls(value);
  const ax = Math.round(c.moveX * AXIS_SCALE), az = Math.round(c.moveZ * AXIS_SCALE);
  const scale = Math.max(AXIS_SCALE, ceilSqrt(ax * ax + az * az));
  const dx = truncRatio(ax * speed, scale), dz = truncRatio(az * speed, scale);
  let tx = clamp(x + dx, minX, maxX);
  for (const w of walls) if (overlap(z - hz, z + hz, w.minZ, w.maxZ)) {
    if (dx > 0 && x <= w.minX - hx) tx = Math.min(tx, w.minX - hx);
    if (dx < 0 && x >= w.maxX + hx) tx = Math.max(tx, w.maxX + hx);
  }
  let tz = clamp(z + dz, minZ, maxZ);
  for (const w of walls) if (overlap(tx - hx, tx + hx, w.minX, w.maxX)) {
    if (dz > 0 && z <= w.minZ - hz) tz = Math.min(tz, w.minZ - hz);
    if (dz < 0 && z >= w.maxZ + hz) tz = Math.max(tz, w.maxZ + hz);
  }
  return { x: tx, z: tz, dx: tx - x, dz: tz - z, blockedX: tx !== x + dx, blockedZ: tz !== z + dz };
}
