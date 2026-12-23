// Symbolic actions, independent of the host that produced them. Snapshots are
// plain JSON and axes are quantized once, before entering the simulation.
export const AXIS_SCALE = 1000;
const axis = (n) => {
  const value = typeof n === 'number' && Number.isFinite(n) ? n : 0;
  return Math.sign(value) * Math.round(Math.min(1, Math.abs(value)) * AXIS_SCALE) / AXIS_SCALE || 0;
};
export function normalizeControls(value = {}) {
  const v = value && typeof value === 'object' ? value : {};
  return { moveX: axis(v.moveX), moveZ: axis(v.moveZ), interact: v.interact === true };
}
export const DEFAULT_BINDINGS = Object.freeze({
  left: Object.freeze(['KeyA', 'ArrowLeft']), right: Object.freeze(['KeyD', 'ArrowRight']),
  forward: Object.freeze(['KeyW', 'ArrowUp']), back: Object.freeze(['KeyS', 'ArrowDown']),
  interact: Object.freeze(['KeyE', 'Space', 'Enter']),
});
/** The core never sees a KeyboardEvent, DOM target, gamepad shape, or touch event. */
export class InputState {
  #keys = new Set();
  #sources = new Map();
  #pressed = false;
  #bindings;
  constructor(bindings = DEFAULT_BINDINGS) {
    this.#bindings = Object.fromEntries(Object.keys(DEFAULT_BINDINGS).map((action) => [action,
      Array.isArray(bindings[action]) ? [...bindings[action]] : [...DEFAULT_BINDINGS[action]],
    ]));
  }
  #down(action) { return this.#bindings[action].some((key) => this.#keys.has(key)); }
  #set(update) {
    const before = this.peek().interact;
    update();
    if (!before && this.peek().interact) this.#pressed = true;
  }
  setKey(code, down) {
    if (typeof code !== 'string') return;
    this.#set(() => down ? this.#keys.add(code) : this.#keys.delete(code));
  }
  /** Stable host-chosen source IDs let a stick and a separate interact button coexist. */
  setSource(id, controls) {
    if (typeof id !== 'string' || !id) throw new TypeError('Input source ID required');
    this.#set(() => this.#sources.set(id, normalizeControls(controls)));
  }
  clearSource(id) { this.#set(() => this.#sources.delete(id)); }
  setTouch(id, controls) { this.setSource(`touch:${id}`, controls); }
  clearTouch(id) { this.clearSource(`touch:${id}`); }
  clear() { this.#keys.clear(); this.#sources.clear(); this.#pressed = false; }
  peek() {
    let moveX = AXIS_SCALE * (Number(this.#down('right')) - Number(this.#down('left')));
    let moveZ = AXIS_SCALE * (Number(this.#down('back')) - Number(this.#down('forward')));
    let interact = this.#down('interact');
    for (const source of this.#sources.values()) {
      moveX += Math.round(source.moveX * AXIS_SCALE); moveZ += Math.round(source.moveZ * AXIS_SCALE); interact ||= source.interact;
    }
    return normalizeControls({ moveX: moveX / AXIS_SCALE, moveZ: moveZ / AXIS_SCALE, interact });
  }
  /** A tap between simulation ticks is reported once, not lost between samples. */
  sample() {
    const controls = this.peek();
    controls.interact ||= this.#pressed;
    this.#pressed = false;
    return controls;
  }
}
/** Adapter helper for a conventional two-axis stick. Rescale the dead zone. */
export function stickControls(x, y, pressed = false, deadZone = 0.15) {
  const raw = normalizeControls({ moveX: x, moveZ: y, interact: pressed });
  const zone = typeof deadZone === 'number' && Number.isFinite(deadZone) ? Math.max(0, Math.min(0.9, deadZone)) : 0.15;
  const magnitude = Math.hypot(raw.moveX, raw.moveZ);
  if (magnitude <= zone) return normalizeControls({ interact: raw.interact });
  const scale = Math.min(1, (magnitude - zone) / (1 - zone)) / magnitude;
  return normalizeControls({ moveX: raw.moveX * scale, moveZ: raw.moveZ * scale, interact: raw.interact });
}
