// Audio and VFX are portable semantic events. The host chooses an actual
// audio mixer or renderer; the game never receives a host object or a clock.
const LEVELS = Object.freeze({ low: 4, medium: 12, high: 24 });
const CHANNELS = ['audio', 'vfx'];
// Reserve room for all currently active effects to stop. If the host has not
// drained its queue, refuse additional starts rather than lose stop events.
const MAX_PENDING_START = 960;
function whole(v, label, min, max) {
  if (!Number.isSafeInteger(v) || v < min || v > max) throw new RangeError(`Invalid ${label}`);
  return v;
}
function name(v, label) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_.:-]{1,96}$/.test(v)) throw new TypeError(`Invalid ${label}`);
  return v;
}
function position(v) {
  if (v === undefined) return null;
  if (!Array.isArray(v) || v.length !== 3 || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new TypeError('Invalid effect position');
  return [...v];
}
const copy = (e) => ({ ...e, position: e.position && [...e.position] });
export class EffectBus {
  #tick = 0; #serial = 0; #quality = 'medium'; #audio = true; #reducedMotion = false;
  #active = new Map(); #messages = [];
  constructor(options = {}) { this.configure(options); }
  #cap(channel) { return channel === 'audio' ? (this.#audio ? 8 : 0) : LEVELS[this.#quality]; }
  #permitted(e) {
    return e.channel === 'audio' ? this.#audio : !(this.#reducedMotion && e.motion);
  }
  #rank(channel) {
    return [...this.#active.values()].filter((e) => e.channel === channel)
      .sort((a, b) => a.priority - b.priority || a.startTick - b.startTick || a.serial - b.serial);
  }
  #trim(channel) {
    const ranked = this.#rank(channel);
    while (ranked.length > this.#cap(channel)) this.stop(ranked.shift().id, 'quality');
  }
  configure({ quality = this.#quality, audio = this.#audio, reducedMotion = this.#reducedMotion } = {}) {
    if (!Object.hasOwn(LEVELS, quality) || typeof audio !== 'boolean' || typeof reducedMotion !== 'boolean') throw new TypeError('Invalid effect options');
    this.#quality = quality; this.#audio = audio; this.#reducedMotion = reducedMotion;
    for (const e of this.#active.values()) if (!this.#permitted(e)) this.stop(e.id, 'quality');
    for (const channel of CHANNELS) this.#trim(channel);
  }
  /** Duration uses ticks. Even looping sounds need an explicit lifecycle or an expiry. */
  start({ channel, asset, duration = 60, priority = 0, motion = false, loop = false, gain = 1, at } = {}) {
    if (!CHANNELS.includes(channel)) throw new TypeError('Invalid effect channel');
    name(asset, 'effect asset');
    whole(duration, 'duration', 1, 1_000_000);
    whole(priority, 'priority', 0, 100);
    if (typeof gain !== 'number' || !Number.isFinite(gain) || gain < 0 || gain > 1) throw new RangeError('Invalid gain');
    const p = position(at);
    if (this.#tick + duration > Number.MAX_SAFE_INTEGER) throw new RangeError('Effect expiry overflow');
    if (this.#serial === Number.MAX_SAFE_INTEGER) throw new RangeError('Effect serial overflow');
    const serial = ++this.#serial;
    const e = { id: `effect-${serial}`, serial, channel, asset, startTick: this.#tick, endTick: this.#tick + duration,
      priority, motion: motion === true, loop: loop === true, gain, position: p };
    if (!this.#permitted(e) || this.#cap(channel) === 0 || this.#messages.length >= MAX_PENDING_START) return null;
    const ranked = this.#rank(channel);
    if (ranked.length >= this.#cap(channel)) {
      if (ranked[0].priority > e.priority) return null;
      this.stop(ranked[0].id, 'capacity');
    }
    this.#active.set(e.id, e);
    this.#messages.push({ type: 'start', effect: copy(e) });
    return e.id;
  }
  stop(id, reason = 'stopped') {
    if (!this.#active.delete(id)) return false;
    this.#messages.push({ type: 'stop', id, tick: this.#tick, reason });
    return true;
  }
  advance(tick) {
    this.#tick = whole(tick, 'effect tick', this.#tick, Number.MAX_SAFE_INTEGER);
    for (const e of this.#active.values()) if (e.endTick <= tick) this.stop(e.id, 'expired');
  }
  clear() { for (const id of this.#active.keys()) this.stop(id, 'clear'); }
  snapshot() { return { tick: this.#tick, quality: this.#quality, audio: this.#audio, reducedMotion: this.#reducedMotion, active: [...this.#active.values()].map(copy) }; }
  /** Drain each frame in the host; ordered starts/stops are never silently dropped. */
  drain() { const events = this.#messages; this.#messages = []; return events; }
}
