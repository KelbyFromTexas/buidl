// Large-world local presentation interest. This changes neither membership nor
// the network/host authority graph. All room state and events still arrive,
// including a distant player's actions on a globally simulated thing.
const MIN_DISTANCE = 16;
const MAX_DISTANCE = 10_000;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const finite = Number.isFinite;

export function createLargeWorldInterest(world) {
  const state = {
    enabled: false, avatarDistance: 300, thingDistance: 250, hysteresis: .15,
  };
  let avatars = new WeakMap();
  let things = new WeakMap();

  // The engine's authoritative me.pos and player.pos / thing.state remain
  // absolute metre coordinates, even when the renderer rebases its origin.
  // Caller may explicitly supply an absolute spectator-camera center.
  function inRange(memory, object, center, pose, distance) {
    if (!state.enabled || !object || typeof object !== 'object') return true;
    if (!center || !pose || !finite(center.x) || !finite(center.z) || !finite(pose.x) || !finite(pose.z)) return true;
    const dx = pose.x - center.x, dz = pose.z - center.z;
    // Some decorative things store only x/z, letting runtime choose terrain
    // height. In that case horizontal distance is sufficient and no expensive
    // ground or scene query is made merely to decide visibility.
    const dy = finite(center.y) && finite(pose.y) ? pose.y - center.y : 0;
    const previous = memory.get(object);
    const margin = previous === undefined ? 1 : previous ? 1 + state.hysteresis : 1 - state.hysteresis;
    const radius = distance * margin;
    const visible = dx * dx + dy * dy + dz * dz <= radius * radius;
    memory.set(object, visible);
    return visible;
  }

  return Object.freeze({
    configure(options) {
      if (!options || typeof options !== 'object') return;
      const next = { ...state };
      if (typeof options.enabled === 'boolean') next.enabled = options.enabled;
      for (const key of ['avatarDistance','thingDistance']) {
        if (finite(options[key])) next[key] = clamp(options[key], MIN_DISTANCE, MAX_DISTANCE);
      }
      if (finite(options.hysteresis)) next.hysteresis = clamp(options.hysteresis, 0, .4);
      if (Object.keys(next).some(k => next[k] !== state[k])) {
        Object.assign(state, next);
        // Reset deadband on a deliberate setting change. Weak keys never
        // retain a player or thing after leave/removal or a rejoin.
        avatars = new WeakMap(); things = new WeakMap();
      }
    },
    get: () => ({ ...state }),
    avatarVisible(player, center = world.me.pos) {
      if (!player || player === world.me || player.id === world.me.id) return true;
      return inRange(avatars, player, center, player.pos, state.avatarDistance);
    },
    /** Opt in only non-blocking, non-interactive decorations; never carrying
     * or action targets. Their state and authored draw/update still run. */
    thingVisible(thing, center = world.me.pos) {
      if (!state.enabled || thing?.spec?.interest !== 'decorative' || thing.spec.carry ||
          typeof thing.spec.onAct === 'function' ||
          world.solids?.has(thing.object)) return true;
      return inRange(things, thing, center, thing.state, state.thingDistance);
    },
  });
}
