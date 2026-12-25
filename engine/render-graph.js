// A frame as a list of passes that say what they read and write. From that alone the plan drops passes nobody needs,
// puts the rest in order, and lets pictures that are never needed at the same time share one texture.
//
// A pass: { name, reads: ['scene', 'light@last'], writes: { light: { scale: 0.5 } }, every: 1, run(frame) }
// A picture: scale (of the screen), type 'half' | 'byte' | 'float', samples, depth, count (colour attachments).
// 'x@last' is the picture x of the frame before; a pass with `every: n` runs each n-th frame and its pictures are kept.
export const SCREEN = 'screen';

const DEFAULTS = { scale: 1, type: 'half', samples: 0, depth: false, count: 1 };
const BYTES = { byte: 4, half: 8, float: 16 };
const kind = (d) => [d.scale, d.type, d.samples, d.depth, d.count].join('/');
const split = (name) => (name.endsWith('@last') ? [name.slice(0, -5), true] : [name, false]);

/** Pure: which passes run, in what order, and which texture each picture lives in. */
export function planGraph(passes, output = SCREEN) {
  const maker = new Map(), pictures = new Map(), names = new Set();
  for (const pass of passes) {
    if (names.has(pass.name)) throw new Error(`Two passes are called "${pass.name}"`);
    names.add(pass.name);
    for (const [name, d] of Object.entries(pass.writes ?? {})) {
      if (maker.has(name)) throw new Error(`"${name}" is written by both ${maker.get(name).name} and ${pass.name}`);
      maker.set(name, pass); pictures.set(name, { ...DEFAULTS, ...d });
    }
  }
  if (!maker.has(output)) throw new Error(`No pass writes "${output}"`);
  const order = [], state = new Map(), last = new Set();
  const need = (name, by) => {
    const pass = maker.get(name);
    if (!pass) throw new Error(`${by} reads "${name}", which no pass writes`);
    if (state.get(pass) === 'done') return;
    if (state.get(pass) === 'open') throw new Error(`Passes wait for each other: ${pass.name} and ${by}`);
    state.set(pass, 'open');
    const later = [];
    for (const r of pass.reads ?? []) { const [n, old] = split(r); if (old) { last.add(n); later.push(n); } else need(n, pass.name); }
    state.set(pass, 'done'); order.push(pass);
    for (const n of later) need(n, pass.name); // must run in this frame too, but any time
  };
  need(output, 'the screen');

  const until = new Map(); // picture → the last pass that needs it
  order.forEach((pass, i) => {
    for (const n of Object.keys(pass.writes ?? {})) until.set(n, i);
    for (const r of pass.reads ?? []) { const [n, old] = split(r); if (!old) until.set(n, i); }
  });
  const slots = [], slotOf = new Map();
  order.forEach((pass, i) => {
    const free = slots.filter((s) => s.until < i);
    for (const name of Object.keys(pass.writes ?? {})) {
      if (name === SCREEN) continue;
      const d = pictures.get(name), kept = last.has(name) || pass.every > 1;
      const at = kept ? -1 : free.findIndex((s) => s.kind === kind(d));
      const slot = at < 0 ? { kind: kind(d), description: d, holds: [], twin: last.has(name) } : free.splice(at, 1)[0];
      if (at < 0) slots.push(slot);
      slot.until = kept ? Infinity : until.get(name);
      slot.holds.push(name); slotOf.set(name, slot);
    }
  });
  return { order, dropped: passes.filter((p) => !order.includes(p)).map((p) => p.name), slots, slotOf, last };
}

const sized = (d, w, h) => [Math.max(1, Math.floor(w * d.scale)), Math.max(1, Math.floor(h * d.scale))];
export function bytesOf(d, w, h) {
  const [x, y] = sized(d, w, h), many = Math.max(1, d.samples);
  // several samples are kept beside the finished picture; depth has 4 bytes a sample
  return x * y * (BYTES[d.type] * d.count * (d.samples ? d.samples + 1 : 1) + (d.depth ? 4 * many : 0));
}

/** Runs a plan with real textures. The same names keep their textures when the plan changes. */
export function createRenderGraph({ THREE, renderer }) {
  const TYPES = { half: THREE.HalfFloatType, byte: THREE.UnsignedByteType, float: THREE.FloatType };
  const size = new THREE.Vector2(), black = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  black.needsUpdate = true;
  let plan = null, width = 0, height = 0, count = 0, flip = 0, fresh = new Set();

  const make = (d, name) => {
    const [w, h] = sized(d, width, height);
    const t = new THREE.RenderTarget(w, h, { type: TYPES[d.type], samples: d.samples, depthBuffer: !!d.depth, count: d.count });
    if (d.depth) { t.depthTexture = new THREE.DepthTexture(w, h); t.depthTexture.type = THREE.FloatType; }
    for (const x of t.textures) {
      x.name = name; x.generateMipmaps = false;
      if (d.type === 'float') x.minFilter = x.magFilter = THREE.NearestFilter; // not every card can blend these
    }
    return t;
  };
  const free = (slot) => { for (const t of slot.targets ?? []) t.dispose(); slot.targets = null; };
  const texture = (slot, now) => slot.targets[slot.twin ? (now ? flip : 1 - flip) : 0];
  const target = (read) => {
    const [name, old] = split(read), slot = plan.slotOf.get(name);
    return old && fresh.has(name) ? null : texture(slot, !old); // nothing was drawn before the first frame
  };

  const frame = {
    renderer, THREE,
    get width() { return width; }, get height() { return height; }, get count() { return count; },
    /** The texture of a picture this pass reads; `part` picks one of several attachments, or 'depth'. */
    read: (name, part = 0) => { const t = target(name); return !t ? black : part === 'depth' ? t.depthTexture : t.textures[part]; },
    size: (name) => sized(plan.slotOf.get(split(name)[0]).description, width, height),
    target: null, pass: null,
  };

  const allocate = () => {
    renderer.getDrawingBufferSize(size);
    const resized = size.x !== width || size.y !== height;
    width = size.x; height = size.y;
    if (resized) { plan.slots.forEach(free); fresh = new Set(plan.last); for (const p of plan.order) p.stale = true; }
    for (const slot of plan.slots) slot.targets ??= Array.from({ length: slot.twin ? 2 : 1 }, () => make(slot.description, slot.holds.join(' + ')));
  };
  const aim = (pass, screen) => {
    const out = Object.keys(pass.writes)[0];
    frame.pass = renderer.passName = pass.name; frame.target = out === SCREEN ? screen : texture(plan.slotOf.get(out), true);
    renderer.setRenderTarget(frame.target);
  };

  return {
    /** Takes a new list of passes. Textures of a kind that is still wanted are reused, the others freed. */
    set(passes) {
      const next = planGraph(passes), spare = plan?.slots ?? [];
      for (const slot of next.slots) {
        const i = spare.findIndex((s) => s.targets && s.kind === slot.kind && s.twin === slot.twin);
        if (i >= 0) { slot.targets = spare[i].targets; spare[i].targets = null; }
      }
      spare.forEach(free);
      plan = next; fresh = new Set([...plan.last]);
      for (const p of plan.order) p.stale = true;
      return plan;
    },
    /** Builds the shaders of every pass that has a `prepare`, while the game goes on drawing in its old way. */
    async prepare() {
      if (!plan) return;
      allocate();
      const before = renderer.getRenderTarget(), work = [];
      try {
        for (const pass of plan.order) {
          aim(pass, before); work.push(pass.prepare?.(frame));
        }
      } finally { renderer.setRenderTarget(before); frame.target = null; }
      await Promise.all(work);
    },
    render() {
      if (!plan) return;
      allocate();
      flip = 1 - flip;
      const before = renderer.getRenderTarget(), auto = renderer.autoClear;
      renderer.autoClear = true;
      try {
        plan.order.forEach((pass, i) => {
          if (pass.every > 1 && !pass.stale && (count + i) % pass.every) return;
          aim(pass, before);
          pass.run(frame); pass.stale = false;
        });
        fresh.clear();
      } finally { renderer.setRenderTarget(before); renderer.autoClear = auto; renderer.passName = ''; frame.target = null; }
      count++;
    },
    /** What the plan came to, for status and tests. `apart` is what it would hold with a texture for every picture. */
    stats() {
      if (!plan) return null;
      const bytes = (s) => bytesOf(s.description, width, height) * (s.twin ? 2 : 1);
      return { passes: plan.order.map((p) => p.name), dropped: plan.dropped, textures: plan.slots.length,
        pictures: plan.slotOf.size, bytes: plan.slots.reduce((n, s) => n + bytes(s), 0),
        apart: plan.slots.reduce((n, s) => n + bytes(s) * s.holds.length, 0) };
    },
    dispose() { plan?.slots.forEach(free); black.dispose(); plan = null; },
  };
}
