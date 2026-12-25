// Light that has bounced, for whole rooms (WebGPU). A box full of points; at each one the light arriving from all sides
// is drawn once and kept, and everything in the box is lit by what its nearest points saw. Loaded by webgpu.js when a
// game calls fx.probes(). Points hold bounced light only: the sky, the environment and flat fill lights are left out,
// since the game has those already.
import { LightProbeGrid } from 'three/addons/lighting/LightProbeGrid.js';

const BATCH = 8, FAR = 40, BOUNCES = 1, SLOW_MS = 6;

export function createProbes({ THREE, renderer, lighting, sun, state, compile }) {
  const known = new Map(), black = new THREE.Color(0), middle = new THREE.Vector3(), stats = { boxes: 0, points: 0, done: 0, slowest: 0 };

  /** What does not belong in the light of a room: things that move, see-through things and the sky. */
  const passing = (o) => {
    if (o.isPoints || o.isLine || o.isSprite || o.isSkinnedMesh) return true;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    return !!m && (m.transparent || m.side === THREE.BackSide || m.isShaderMaterial || !!m.gpu?.effects.some((e) => e.name === 'animal'));
  };
  /** Runs `work` with only lamps and still things in the scene. */
  function still(world, box, work) {
    const { scene } = world, { background, fog } = scene, was = { sky: scene.environmentIntensity, blur: scene.backgroundIntensity, fog: fog && { ...fog } };
    const off = [], hide = (o) => { off.push([o, o.layers.mask]); o.layers.mask = 0; };
    const lamps = world.interiorLighting?.lamps?.() ?? { all: [], pool: [] };
    const walk = (o) => {
      if (!o.visible) return;
      if (o.userData.avatar) return void o.traverse(hide);
      if (o.isAmbientLight || o.isHemisphereLight || lamps.pool.includes(o) || (o.material && passing(o))) hide(o);
      for (const c of o.children) walk(c);
    };
    walk(scene);
    if (background?.isColor) scene.background = black; else scene.backgroundIntensity = 0;
    scene.environmentIntensity = 0;
    if (fog?.isFogExp2) fog.density = 0; else if (fog) { fog.near = 1e6; fog.far = 2e6; }
    lighting.baking = { lamps: lamps.all }; sun.around = middle.copy(box.grid.position);
    try { return work(); } finally {
      lighting.baking = null; sun.around = null;
      scene.background = background; scene.environmentIntensity = was.sky; scene.backgroundIntensity = was.blur;
      if (fog?.isFogExp2) fog.density = was.fog.density; else if (fog) { fog.near = was.fog.near; fog.far = was.fog.far; }
      for (const [o, mask] of off) o.layers.mask = mask;
    }
  }
  const options = (more) => ({ cubemapSize: 8, near: 0.05, far: FAR, ...more });

  /** Builds the shaders of a bake: the grid is asked to draw, and what it would draw is prepared instead. */
  async function prepare(world, box) {
    const work = [], draw = renderer.render;
    still(world, box, () => {
      renderer.render = (scene, camera) => { if (scene === world.scene) work.push(compile(scene, camera)); else draw(scene, camera); };
      try { box.grid.bake(renderer, world.scene, options({ start: 0, count: 1 })); } finally { renderer.render = draw; }
    });
    await Promise.all(work);
  }
  function add(world, wish) {
    const { at, size, spacing } = wish, n = size.map((s) => Math.max(1, Math.round(s / spacing)));
    const grid = new LightProbeGrid(...size, ...n);
    grid.position.set(...at); grid.updateBoundingBox(); grid.updateMatrixWorld(); grid.intensity = 0; grid.name = 'Light that has bounced';
    const box = { grid, total: n[0] * n[1] * n[2], next: 0, pass: 0, version: wish.version, batch: 1, ready: false };
    world.scene.add(grid); known.set(wish, box);
    prepare(world, box).catch((e) => console.warn('Probes were not prepared ahead', e)).finally(() => { box.ready = true; });
    return box;
  }
  const drop = (wish, box) => { box.grid.removeFromParent(); box.grid.dispose(); known.delete(wish); };

  return {
    stats,
    /** Takes over what the game asked for; its lights must be in the scene before the first picture. */
    sync(world) {
      for (const [wish, box] of known) if (!world.lightProbes.includes(wish)) drop(wish, box);
      for (const wish of world.lightProbes) if (!known.has(wish)) add(world, wish);
    },
    /** A few points a frame. */
    step(world) {
      stats.boxes = known.size; stats.points = stats.done = 0;
      let busy = false;
      for (const [wish, box] of known) {
        if (box.version !== wish.version) { box.version = wish.version; box.next = box.pass = 0; box.finished = false; }
        const open = box.ready && !box.finished;
        if (open && !busy) {
          busy = true;
          const count = Math.min(box.batch, box.total - box.next), from = performance.now();
          state.warming = true; // everything must be there at once, not a moment later
          try { still(world, box, () => box.grid.bake(renderer, world.scene, options({ start: box.next, count, pass: box.pass }))); } finally { state.warming = false; }
          const took = performance.now() - from;
          stats.slowest = Math.max(stats.slowest, took);
          box.batch = took > SLOW_MS ? Math.max(1, box.batch >> 1) : took < SLOW_MS / 3 ? Math.min(BATCH, box.batch * 2) : box.batch;
          box.next += count;
          if (box.next >= box.total) { box.next = 0; if (++box.pass > BOUNCES) { box.finished = box.lit = true; } }
        }
        // comes up softly after the first time; later bakes change it point by point
        box.grid.intensity = box.lit ? box.grid.intensity + (wish.strength - box.grid.intensity) * 0.08 : 0;
        stats.points += box.total; stats.done += box.finished ? box.total : 0;
      }
    },
    dispose() { for (const [wish, box] of known) drop(wish, box); },
  };
}
