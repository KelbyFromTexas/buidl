// Where a frame's time goes: the page's thread by part, the graphics card by pass, the frames that took too long and why,
// and what fills the memory. Nothing of it runs until the studio's performance panel or a test turns it on.
const FRAMES = 240, LONG = 50, MOST_LONG = 8, QUERIES = 256, RING = 4, WEIGHT = 0.1;
const EVERY = 4; // frames: a WebGL stopwatch costs the thread some time itself
const COMPUTE = [[/^Meadow/, 'grass'], [/^(Farthest|Choose|Copy|Cull|Pieces)/, 'culling'], [/^Clustered/, 'lamps'], [/^Horizon/, 'far land']];
const middle = (list, share) => (list.length ? list[Math.min(list.length - 1, Math.floor(list.length * share))] : 0);
const round = (n, k = 100) => Math.round(n * k) / k;

/** Milliseconds covered by [begin, end] pairs: passes may overlap on the card, and then their sum is too much. */
export function covered(spans) {
  let sum = 0, until = -Infinity;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) { if (b <= until) continue; sum += b - Math.max(a, until); until = b; }
  return sum;
}

/** What a pass of the WebGPU renderer is for. */
export function passName(context, now) {
  if (Array.isArray(context) || context.isComputeNode) {
    const name = String([context].flat()[0]?.name ?? '');
    return COMPUTE.find(([test]) => test.test(name))?.[1] ?? 'other computing';
  }
  const depth = context.depthTexture?.name ?? '', target = context.textures?.[0]?.name ?? '';
  if (depth === 'Lamp shadows') return 'lamp shadows';
  if (/^Shadow/.test(depth) && !context.textures?.length) return 'shadows';
  if (target === 'Occluders') return 'culling';
  return now ? now.split(':')[0].replace(/^finish .*/, 'finish') : 'scene';
}

const texel = (THREE, t) => ({ [THREE.HalfFloatType]: 8, [THREE.FloatType]: 16 }[t.type] ?? 4);
export function textureBytes(THREE, t) {
  if (t.isCompressedTexture || t.mipmaps?.length > 1) return (t.mipmaps ?? []).reduce((n, m) => n + (m.data?.byteLength ?? 0), 0);
  const image = Array.isArray(t.image) ? t.image[0] : t.image, w = image?.width ?? image?.videoWidth ?? 0, h = image?.height ?? image?.videoHeight ?? 0;
  return Math.round(w * h * (image?.depth || 1) * (t.isCubeTexture ? 6 : 1) * texel(THREE, t) * (t.generateMipmaps ? 4 / 3 : 1));
}
export const geometryBytes = (g) => { const seen = new Set(); for (const a of [...Object.values(g.attributes), g.index]) if (a) seen.add((a.data ?? a).array); let n = 0; for (const a of seen) n += a?.byteLength ?? 0; return n; };
/** The textures and shapes of a scene, the largest first. */
export function contents(THREE, scene) {
  const found = new Map();
  const add = (x, kind, bytes, name) => { if (!found.has(x)) found.set(x, { kind, name: String(name || 'without a name').slice(0, 60), bytes }); };
  const texture = (t, name) => { if (t?.isTexture && !t.isRenderTargetTexture) add(t.source ?? t, 'texture', textureBytes(THREE, t), t.name || name); };
  scene.traverse((o) => {
    const name = o.name || o.parent?.name;
    if (o.geometry?.attributes) add(o.geometry, 'shape', geometryBytes(o.geometry), o.geometry.name || name || o.geometry.type);
    if (o.instanceMatrix) add(o.instanceMatrix, 'copies', o.instanceMatrix.array.byteLength + (o.instanceColor?.array.byteLength ?? 0), name);
    for (const m of o.material ? [o.material].flat() : []) for (const slot in m) if (m[slot]?.isTexture) texture(m[slot], `${m.name || name || 'material'} ${slot}`);
  });
  texture(scene.background, 'background'); texture(scene.environment, 'environment');
  return [...found.values()].sort((a, b) => b.bytes - a.bytes);
}

export function createProfiler({ THREE, renderer: current, world, now = () => performance.now() }) {
  let on = false, renderer = null, card = null, part = null, since = 0, parts = {}, counts = null, spent = 0;
  let cpu = {}, gpu = {}, gpuTotal = null, gpuFrames = 0, times = [], long = [], frames = 0;
  const smooth = (into, got, first) => { for (const k of new Set([...Object.keys(into), ...Object.keys(got)])) into[k] = first ? got[k] ?? 0 : (into[k] ?? 0) * (1 - WEIGHT) + (got[k] ?? 0) * WEIGHT; };
  /** `spans`: name -> [[begin, end], ...] in ms. */
  const measured = (spans) => {
    const got = {}; for (const [k, list] of Object.entries(spans)) got[k] = list.reduce((n, [a, b]) => n + b - a, 0);
    const all = covered(Object.values(spans).flat()); smooth(gpu, got, gpuFrames === 0);
    gpuTotal = gpuFrames++ ? gpuTotal * (1 - WEIGHT) + all * WEIGHT : all;
  };

  // ---- WebGPU: every pass writes when it began and ended ----
  function webgpu(r) {
    const { backend } = r, { device } = backend, B = globalThis.GPUBufferUsage;
    const queries = device.createQuerySet({ label: 'Profiler', type: 'timestamp', count: QUERIES }), resolved = device.createBuffer({ size: QUERIES * 8, usage: B.QUERY_RESOLVE | B.COPY_SRC });
    const ring = Array.from({ length: RING }, () => ({ buffer: device.createBuffer({ size: QUERIES * 8, usage: B.COPY_DST | B.MAP_READ }), busy: false }));
    let names = [], open = false, closed = false;
    backend.initTimestampQuery = (context, descriptor) => {
      descriptor.timestampWrites = undefined;
      if (!open || names.length * 2 >= QUERIES) return;
      const at = names.length * 2; names.push(passName(context, r.passName));
      descriptor.timestampWrites = { querySet: queries, beginningOfPassWriteIndex: at, endOfPassWriteIndex: at + 1 };
    };
    return {
      begin() { names = []; open = ring.some((b) => !b.busy); },
      end() {
        const list = names, free = ring.find((b) => !b.busy); names = [];
        if (!open || !list.length || !free) { open = false; return; }
        open = false; free.busy = true;
        const commands = device.createCommandEncoder(), size = list.length * 16;
        commands.resolveQuerySet(queries, 0, list.length * 2, resolved, 0); commands.copyBufferToBuffer(resolved, 0, free.buffer, 0, size); device.queue.submit([commands.finish()]);
        free.buffer.mapAsync(globalThis.GPUMapMode.READ, 0, size).then(() => {
          const t = new BigInt64Array(free.buffer.getMappedRange(0, size)), spans = {}, zero = t[0];
          let sound = true;
          list.forEach((name, i) => { const a = Number(t[i * 2] - zero) / 1e6, b = Number(t[i * 2 + 1] - zero) / 1e6; if (b < a || b - a > 1000) sound = false; (spans[name] ??= []).push([a, b]); });
          free.buffer.unmap(); free.busy = false;
          if (sound && !closed) measured(spans); // a card may set its clock back between two frames
        }).catch(() => { free.busy = false; });
      },
      lap() {},
      close() { closed = true; delete backend.initTimestampQuery; queries.destroy(); resolved.destroy(); for (const b of ring) b.buffer.destroy(); },
    };
  }
  // ---- WebGL: one stopwatch, so the parts of a frame come one after the other ----
  function webgl(r) {
    const gl = r.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); if (!ext) return null;
    const waiting = [], shadows = r.shadowMap, real = shadows.render, wrapped = new Map(); let frame = null, name = null, count = 0;
    const stop = () => { if (name) { gl.endQuery(ext.TIME_ELAPSED_EXT); name = null; } };
    const lap = (next) => { if (!frame || next === name) return; stop(); const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); frame.push([next, q]); name = next; };
    shadows.render = function (...a) { const was = name; if (a[0]?.length) lap('shadows'); try { return real.apply(this, a); } finally { if (was && a[0]?.length) lap(was); } };
    return {
      begin() { stop(); for (const [, q] of frame ?? []) gl.deleteQuery(q); frame = count++ % EVERY === 0 && waiting.length < RING ? [] : null; lap('scene'); }, // the last one may not have been finished
      end() {
        stop(); if (frame?.length) waiting.push(frame); frame = null;
        while (waiting.length && waiting[0].every(([, q]) => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE))) {
          const list = waiting.shift(), lost = gl.getParameter(ext.GPU_DISJOINT_EXT), spans = {}; let at = 0;
          for (const [k, q] of list) { const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; (spans[k] ??= []).push([at, at += ms]); gl.deleteQuery(q); }
          if (!lost) measured(spans);
        }
      },
      lap,
      /** The passes of the composer, by what they do. */
      watch(composer) {
        for (const pass of composer?.passes ?? []) {
          if (wrapped.has(pass)) continue;
          const own = pass.render, what = { RenderPass: 'scene', UnrealBloomPass: 'glow' }[pass.constructor.name] ?? 'finish';
          wrapped.set(pass, own); pass.render = function (...a) { lap(what); return own.apply(this, a); };
        }
      },
      close() { stop(); shadows.render = real; for (const [pass, own] of wrapped) pass.render = own; for (const [, q] of waiting.flat()) gl.deleteQuery(q); },
    };
  }

  const open = () => {
    renderer = current(); card = null;
    try { card = renderer.isWebGPURenderer ? (renderer.backend.isWebGPUBackend && renderer.backend.device.features.has('timestamp-query') ? webgpu(renderer) : null) : webgl(renderer); }
    catch (e) { console.warn('The graphics card cannot be timed', e); }
  };
  const close = () => { try { card?.close(); } catch { /* went with its renderer */ } card = null; renderer = null; };
  const made = () => { const { info } = renderer; return { shaders: info.programs?.length ?? info.memory.programs ?? 0, textures: info.memory.textures }; };

  const api = {
    get on() { return on; },
    set(value) {
      if (on === value) return;
      on = value; cpu = {}; gpu = {}; gpuTotal = null; gpuFrames = 0; times = []; long = []; frames = 0; part = null; parts = {}; counts = null;
      if (world) world.timing = on ? api : null;
      if (on) open(); else close();
    },
    /** From here on the thread's time belongs to `name`. */
    lap(name) { if (!on) return; const t = now(); if (part) parts[part] = (parts[part] ?? 0) + t - since; part = name; since = t; },
    /** From here on the card's time belongs to `name` (WebGL; WebGPU passes are asked). */
    pass(name) { if (on) card?.lap(name); },
    begin(interval) {
      if (!on) return;
      if (renderer !== current()) { close(); open(); } // the card came back with a new renderer
      if (counts && interval > LONG) {
        // how long a frame took is only known when the next one starts
        const [most, ms] = Object.entries(parts).sort((a, b) => b[1] - a[1])[0] ?? ['waiting', 0], c = made();
        long.push({ ms: Math.round(interval), part: spent < interval / 2 ? 'waiting' : most, partMs: round(ms, 10), shaders: Math.max(0, c.shaders - counts.shaders), textures: Math.max(0, c.textures - counts.textures) });
        if (long.length > MOST_LONG) long.shift();
      }
      if (counts) { times.push(interval); if (times.length > FRAMES) times.shift(); smooth(cpu, parts, frames++ === 0); }
      parts = {}; part = null; counts = made(); spent = 0;
    },
    draw(composer) { if (on) { card?.begin(); card?.watch?.(composer); } },
    drawn() { if (on) card?.end(); },
    end(ms) { if (!on) return; api.lap(null); spent = ms; },
    /** Everything known now, in plain numbers. */
    report(scene) {
      if (!on) return null;
      const sorted = [...times].sort((a, b) => a - b), tidy = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v >= 0.005).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, round(v)]));
      const all = scene ? contents(THREE, scene) : [], sum = (kind) => all.reduce((n, x) => n + (x.kind === kind ? x.bytes : 0), 0), { memory } = (renderer ?? current()).info;
      return {
        frame: { middle: round(middle(sorted, 0.5), 10), slow: round(middle(sorted, 0.95), 10), worst: round(sorted.at(-1) ?? 0, 10), count: sorted.length }, long: long.map((x) => ({ ...x })),
        cpu: tidy(cpu), gpu: gpuFrames ? tidy(gpu) : null, gpuTotal: gpuFrames ? round(gpuTotal) : null,
        memory: {
          exact: memory.total > 0, total: memory.total > 0 ? memory.total : sum('texture') + sum('shape') + sum('copies'), // WebGL does not count, so there it is worked out from the scene
          textures: memory.texturesSize > 0 ? memory.texturesSize : sum('texture'), shapes: memory.total > 0 ? (memory.attributesSize ?? 0) + (memory.indexAttributesSize ?? 0) : sum('shape') + sum('copies'),
          page: globalThis.performance?.memory?.usedJSHeapSize ?? 0, largest: all.slice(0, 6),
        },
      };
    },
  };
  return api;
}
