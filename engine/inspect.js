import { captureSpatial } from './spatial-inspect.js';
// Feeds the studio's inspector: console lines, speed and the shared things. Silent until the studio asks.
const LEVELS = ['log', 'info', 'warn', 'error'];
const LINES = 60; // kept from before the panel opened
const PER_TICK = 30;

export function show(v) {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return v.stack || v.message;
  try { return JSON.stringify(v) ?? String(v); } catch { return Object.prototype.toString.call(v); }
}

export function createInspector(post) {
  let on = false;
  let lines = [];
  let dropped = 0;
  let from = performance.now(), frames = 0, busy = 0, peak=0, update=0, draw=0, ui=0;
  const reset=()=>{from=performance.now();frames=busy=peak=update=draw=ui=0;};
  for (const level of LEVELS) {
    const real = console[level].bind(console);
    console[level] = (...args) => {
      real(...args);
      // only strings are built here, and only a few: a game may log every frame
      if (lines.length >= LINES) { lines.shift(); dropped++; }
      let text = '';
      try { text = args.slice(0, 8).map(show).join(' ').slice(0, 500); } catch { text = '(unprintable)'; }
      lines.push({ level, text });
    };
  }
  return {
    get on() { return on; },
    set(value) { on = value; reset(); },
    /** One frame drawn; `ms` is how long the game and the drawing took. */
    frame(ms,timings) {
      if(!on)return;
      frames++;busy+=ms;peak=Math.max(peak,ms);
      update+=timings?.update??0;draw+=timings?.draw??0;ui+=timings?.ui??0;
    },
    tick(world, renderer, status, profiler) {
      if (!on) return;
      const now = performance.now();
      const info = renderer.info;
      const things = [];
      let count = 0;
      for (const [id, t] of world?.things ?? []) {
        if (++count > 100) continue;
        const p = t.object?.position;
        things.push({ id: String(id).slice(0, 60), x: p?.x ?? 0, y: p?.y ?? 0, z: p?.z ?? 0, state: show(t.state).slice(0, 300) });
      }
      let objects = 0;
      world?.scene.traverse(() => objects++);
      const round=v=>Math.round(v*1000)/1000, avg=v=>round(frames?v/frames:0);
      const measured={frames,windowMs:round(now-from),averageMs:avg(busy),peakMs:round(peak),updateMs:avg(update),drawSubmitMs:avg(draw),uiMs:avg(ui),
        calls:status.calls??0,triangles:status.triangles??0,textures:info.memory.textures??0,geometries:info.memory.geometries??0};
      let spatial = null;
      try { spatial = captureSpatial(world,frames?measured:undefined); } catch { /* diagnostic failure never interrupts gameplay */ }
      post('inspect', {
        spatial,
        lines: lines.splice(0, PER_TICK), dropped, count, things,
        stats: {
          fps: Math.round(frames * 1000 / Math.max(1, now - from)), ms: frames ? Math.round(busy / frames * 10) / 10 : 0,
          calls: status.calls ?? 0, triangles: status.triangles ?? 0, objects,
          geometries: info.memory.geometries, textures: info.memory.textures,
        },
        profile: profiler?.report(world?.scene) ?? null,
      });
      dropped = 0; reset();
    },
  };
}
