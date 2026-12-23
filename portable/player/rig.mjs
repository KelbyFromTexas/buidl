// Serializable player presentation contract. Hosts map these descriptions to
// native/WebGL cameras, skeletons and clips; simulation owns ticks, not a mixer.
const finite = (v, label) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`Invalid ${label}`);
  return v;
};
const whole = (v, name, min, max) => {
  if (!Number.isSafeInteger(v) || v < min || v > max) throw new RangeError(`Invalid ${name}`);
  return v;
};
const triple = (v, label) => {
  if (!Array.isArray(v) || v.length !== 3) throw new TypeError(`Invalid ${label}`);
  return v.map((x) => finite(x, label));
};
const word = (v, label) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_.:-]{1,96}$/.test(v)) throw new TypeError(`Invalid ${label}`);
  return v;
};
/** Angles are radians, positions use world units; FOV in degrees and clipping range is positive. */
export function cameraState({ mode = 'third-person', position = [0, 2, 5], target = [0, 0, 0], fov = 60, near = 0.05, far = 200 } = {}) {
  if (!['first-person', 'third-person', 'orbit', 'fixed'].includes(mode)) throw new TypeError('Invalid camera mode');
  finite(fov, 'field of view'); finite(near, 'near plane'); finite(far, 'far plane');
  if (fov <= 0 || fov >= 180 || near <= 0 || far <= near) throw new RangeError('Invalid camera lens');
  return { mode, position: triple(position, 'camera position'), target: triple(target, 'camera target'), fov, near, far };
}
/** A rig is a topologically ordered joint list; host can construct it without discovery or scene graph traversal. */
export function rigState({ joints = [] } = {}) {
  if (!Array.isArray(joints) || joints.length > 256) throw new RangeError('Invalid rig joint count');
  const seen = new Set();
  return { joints: joints.map((j) => {
    const id = word(j.id, 'joint ID');
    if (seen.has(id) || (j.parent != null && !seen.has(j.parent))) throw new Error('Joint IDs must be unique; parents must precede children');
    seen.add(id);
    return { id, parent: j.parent ?? null, position: triple(j.position ?? [0, 0, 0], 'joint position'),
      rotation: triple(j.rotation ?? [0, 0, 0], 'joint rotation'), scale: triple(j.scale ?? [1, 1, 1], 'joint scale') };
  }) };
}
/** Time is a clip-local integer tick plus fractional thousandths of a tick. */
export function animationState({ clip = 'idle', tick = 0, fraction = 0, length = 60, loop = true, speed = 1000 } = {}) {
  word(clip, 'clip');
  whole(length, 'clip length', 1, 1_000_000);
  whole(tick, 'clip tick', 0, length);
  whole(fraction, 'fraction', 0, 999);
  whole(speed, 'speed', 0, 8_000);
  if (tick === length && (loop || fraction)) throw new RangeError('Invalid clip endpoint');
  return { clip, tick, fraction, length, loop: loop === true, speed };
}
export function advanceAnimation(value, ticks = 1) {
  const a = animationState(value);
  whole(ticks, 'advance ticks', 0, 1_000_000);
  const length = a.length * 1000;
  const total = a.tick * 1000 + a.fraction + ticks * a.speed;
  const next = a.loop ? total % length : Math.min(total, length);
  return { ...a, tick: Math.floor(next / 1000), fraction: next % 1000 };
}
/** Minimal demo animation choice. Clips remain stable while the same action continues. */
export function playerAnimation(previous, motion, interacting = false) {
  const clip = interacting ? 'interact' : motion?.dx || motion?.dz ? 'walk' : 'idle';
  if (previous?.clip === clip) return advanceAnimation(previous);
  return animationState({ clip, length: clip === 'interact' ? 20 : 60, loop: clip !== 'interact' });
}
