import { decorOptimizations } from './decor-optimization.js';
import { compressedRegistry } from './compressed-textures.js';
// Graphics settings are local to a display, never part of gameplay, saves or room state.
const tiers = ['low', 'balanced', 'high'];
const budgets = {
  low:      { ratio: 1,   pixels: 1_048_576, shadow: 0,    bloom: false, aoPixels:0, aoTaps:0, draws: 180, triangles: 180_000, textures: 48 },
  balanced: { ratio: 1.5, pixels: 2_359_296, shadow: 1024, bloom: true, aoPixels:1_572_864, aoTaps:6, draws: 300, triangles: 450_000, textures: 96 },
  high:     { ratio: 2,   pixels: 5_242_880, shadow: 2048, bloom: true, aoPixels:3_145_728, aoTaps:12, draws: 500, triangles: 950_000, textures: 160 },
};
export const validQuality = q => q === 'auto' || tiers.includes(q);
const internals = new WeakMap();
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

// What kind of device it is, apart from the quality it runs at now. `start`: the first quality; `most`: how far auto
// may rise when frames come easily. `floor`: the frame time from which quality goes down: 60 a second on a desktop, 30 elsewhere. Pixels are what graphics built into a processor lacks most: it shares the memory.
const profiles = {
  desktop:    { start: 'high',     most: 'high',     floor: 20.5 },
  integrated: { start: 'balanced', most: 'high',     floor: 38, pixels: { low: 921_600, balanced: 1_600_000, high: 3_110_400 }, shadow: 1024, share: 0.8 },
  mobile:     { start: 'balanced', most: 'balanced', floor: 38, pixels: { low: 786_432, balanced: 1_600_000, high: 2_600_000 }, shadow: 1024, share: 0.6 },
  software:   { start: 'low',      most: 'low',      floor: 38, pixels: { low: 518_400, balanced: 921_600,   high: 2_073_600 }, shadow: 512,  share: 0.4 },
};

/** What a graphics card is, from the name a browser gives it: 'software', 'phone', 'integrated', 'discrete', or '' if it does not say. */
export function cardKind(name) {
  const n = String(name ?? '').toLowerCase().replace(/\((r|tm)\)/g, '').replace(/\s+/g, ' ');
  if (/swiftshader|llvmpipe|softpipe|software rasterizer|basic render/.test(n)) return 'software';
  if (/adreno|qualcomm|mali|immortalis|\bvalhall|\bbifrost|powervr|img-tec|xclipse|samsung|apple a\d/.test(n)) return 'phone';
  if (/nvidia|geforce|quadro|\brtx\b/.test(n)) return /\bmx ?\d{3}|\bgt ?\d{3,4}\b|geforce \d{3}m\b/.test(n) ? 'integrated' : 'discrete'; // the small ones are no faster
  if (/intel/.test(n)) return /\barc (pro )?[ab]\d{2,3}|gen-12hp|xe-?2?-hpg/.test(n) ? 'discrete' : 'integrated';
  if (/\bamd\b|radeon|\bati\b/.test(n)) return /graphics/.test(n) ? 'integrated' : /radeon|\bpro\b/.test(n) ? 'discrete' : ''; // only the built-in ones end in "Graphics"
  if (/apple/.test(n)) return 'integrated'; // it may well rise to high
  return '';
}

/** The profile of a device: { name, start, most }. What is not known counts as strong, as frames soon tell. */
export function deviceProfile({ coarse = false, memory = 0, cores = 0, textureLimit = 0, software = false, card = '' } = {}) {
  const kind = software ? 'software' : cardKind(card);
  const name = kind === 'software' ? kind : coarse ? 'mobile' : kind === 'integrated' || kind === 'phone' ? 'integrated' : 'desktop';
  let { start, most } = profiles[name];
  if ((memory > 0 && memory <= 2) || (textureLimit > 0 && textureLimit < 4096)) start = most = 'low';
  else if ((memory > 0 && memory <= 4) || (cores > 0 && cores <= 4)) { if (start === 'high') start = 'balanced'; if (most === 'high') most = 'balanced'; }
  return { name, start, most };
}
export const deviceTier = (facts) => deviceProfile(facts).start;

export function bufferRatio(tier, width, height, dpr, staged, pixels = budgets[tier].pixels) {
  const b = budgets[tier];
  return Math.min(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, b.ratio, staged ? 1 : Infinity,
    Math.sqrt(pixels / Math.max(1, width * height)));
}

// Seed capabilities once; never query WebGL extensions or traverse the scene per frame.
export function rendererProfile(renderer, nav, coarse) {
  let card = '';
  try {
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    card = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''); // Firefox gives the name without asking
  } catch { /* optional browser privacy boundary; sustained frame times still govern auto */ }
  return deviceProfile({ coarse, memory: nav?.deviceMemory, cores: nav?.hardwareConcurrency,
    textureLimit: renderer.capabilities.maxTextureSize, card });
}
export const rendererDevice = (...of) => rendererProfile(...of).start;

// Author-owned decorative LOD groups only. The collision root, game visibility,
// world transforms, materials and lights are never altered. The caller opts in
// explicit silhouette-equivalent levels (no distant disappearance).
const MAX_LODS = 128;
const MAX_LEVELS = 4;
function lodRegistry() {
  const entries = new Map();
  let frame = 0, dirty = false;
  let scratch, cameraAt, viewAt, scale;
  const clear = root => {
    const e = entries.get(root);
    if (!e) return;
    for (const level of e.levels) level.object.visible = level.wasVisible;
    entries.delete(root); dirty = true;
  };
  return {
    track(root, options) {
      const levels = options?.levels;
      if (!root?.isObject3D || typeof root.getWorldPosition !== 'function' ||
          !Array.isArray(levels) || levels.length < 2 || levels.length > MAX_LEVELS ||
          (entries.size >= MAX_LODS && !entries.has(root))) return false;
      const projected=Number.isFinite(options.radius)&&options.radius>0&&options.radius<=500;
      if(projected&&levels[0]?.pixels!==Infinity)return false;
      const objects = new Set();
      let prev = projected?Infinity:-1;
      for (const level of levels) {
        if (!level?.object?.isObject3D || level.object.parent !== root || objects.has(level.object) ||
            (projected
              ? (objects.size>0&&(!Number.isFinite(level.pixels)||level.pixels>=prev||level.pixels<12||level.pixels>4096))
              : (!Number.isFinite(level.distance)||level.distance<=prev||level.distance>10000||
                (!objects.size&&level.distance!==0)||(objects.size&&level.distance<12))))return false;
        objects.add(level.object);prev=projected?level.pixels:level.distance;
      }
      clear(root);
      const h = Number.isFinite(options.hysteresis) ? clamp(options.hysteresis, .05, .4) : .15;
      entries.set(root, { current:0, h, radius:projected?options.radius:0, center:projected&&options.center?.isVector3?options.center.clone():null, levels: levels.map(l => ({...l, wasVisible:l.object.visible})) });
      // Play with one visual representation, even before the first rendering frame.
      for (const [i, l] of levels.entries()) l.object.visible = i === 0;
      dirty = true;
      return true;
    },
    untrack: clear, has:root=>entries.has(root),
    markDirty() { dirty = true; },
    update(camera, tier, viewportHeight) {
      if (!entries.size || !camera?.isCamera || (!dirty && ++frame % 4 !== 0)) return;
      dirty = false;
      scratch ??= camera.position.clone();
      cameraAt ??= camera.position.clone();
      viewAt ??= camera.position.clone();scale ??= camera.position.clone();
      camera.getWorldPosition(cameraAt);
      const factor = tier === 'low' ? .65 : tier === 'balanced' ? .82 : 1;
      for (const [root, e] of entries) {
        // Don't retain a destroyed child or attach visibility to a replacement.
        if (e.levels.some(l => l.object.parent !== root)) { clear(root); continue; }
        if (!root.parent) continue;
        let next=e.current;
        if(e.radius){
          root.updateWorldMatrix(true,false);
          if(e.center)scratch.copy(e.center).applyMatrix4(root.matrixWorld);else root.getWorldPosition(scratch);
          root.getWorldScale(scale);
          viewAt.copy(scratch).applyMatrix4(camera.matrixWorldInverse);
          const r=e.radius*Math.max(Math.abs(scale.x),Math.abs(scale.y),Math.abs(scale.z));
          // Screen-space diameter bound. Near/intersecting-camera meshes stay
          // at full detail; orthographic and zoom changes are respected.
          const d=camera.isOrthographicCamera?1:Math.max(.01,-viewAt.z-r);
          const px=r*Math.abs(camera.projectionMatrix.elements[5])*viewportHeight/d;
          const limit=i=>e.levels[i].pixels/factor;
          while(next<e.levels.length-1&&px<limit(next+1)*(1-e.h))next++;
          while(next>0&&px>limit(next)*(1+e.h))next--;
        }else{
          const distance=cameraAt.distanceTo(root.getWorldPosition(scratch));
          const limit=i=>Math.max(12,e.levels[i].distance*factor);
          while(next<e.levels.length-1&&distance>=limit(next+1)*(1+e.h))next++;
          while(next>0&&distance<Math.max(12,limit(next)*(1-e.h)))next--;
        }
        if (next === e.current) continue;
        e.current = next;
        for (const [i, level] of e.levels.entries()) level.object.visible = i === next;
      }
    },
    count: () => entries.size,
    simplified() { let n=0; for (const entry of entries.values()) if (entry.current > 0) n++; return n; },
    dispose() { for (const root of entries.keys()) clear(root); },
  };
}

const RESOLUTION_STEPS = [1, .85, .7, .6];
// Frame times in ms. Above SMOOTH a device misses 60 a second too often, below EASY it could do more. A decision takes two windows.
const SMOOTH = 20.5, EASY = 18.5, WINDOW_MS = 400;
export function createGraphics() {
  const state = { profile: 'desktop', quality: 'auto', playerQuality: 'auto', tier: 'high', pixelRatio: 1, shadows: true, bloom: true,
    exposure: 1, adaptive: true, reducedMotion: false, preserveArt: false, resolutionScale: 1,
    occlusionRequested: false, ambientOcclusion: false, occlusionActive: false, occlusionTaps:0,
    occlusionRadius:0.75, occlusionStrength:0.4,
    upscaleRequested:false, spatialUpscale:false, upscaleActive:false, upscaleStrength:.28,
    renderScale:1, displayPixelRatio:1 };
  const lod = lodRegistry();
  const decor=decorOptimizations(lod),compression=compressedRegistry();
  let resolutionStep = 0;
  let observed = { calls: 0, triangles: 0, textures: 0, geometries: 0, averageMs: null, limitedBy: null };
  let measured = false;
  let atFull = 0, sizeHelps = true; // the frame time that led to a smaller size, and whether sizes made a difference
  let upscale = false; // the renderer can draw small and add frames up to the full size, so resolution goes before quality
  let device = 'high', auto = 'high', kind = profiles.desktop, failures = 0, rose = false, width = 1, height = 1, dpr = 1, staged = false, hdr = true, apply;
  let first = 'high', sum = 0, played = 0, slow = 0, fast = 0, start = null, pace = 0; // where a way down began; the frame time that no quality changes
  const took = [];
  const resetSamples = () => { took.length = sum = played = slow = fast = 0; };
  /** Whether fewer pixels are tried before less of everything. */
  const canSize = () => state.preserveArt || state.upscaleRequested || upscale || kind.floor > SMOOTH;
  const forget = () => { resolutionStep = 0; sizeHelps = true; start = null; pace = 0; resetSamples(); };
  // a player who chooses a quality gets all of it; what an author chose, and auto, fits the device
  const pixelsFor = () => (state.playerQuality === 'auto' && kind.pixels?.[state.tier]) || budgets[state.tier].pixels;
  const diagnostics = () => {
    const b = budgets[state.tier];
    const share = kind.share ?? 1, limits = { calls: Math.round(b.draws * share), triangles: Math.round(b.triangles * share), textures: Math.round(b.textures * share), bufferPixels: state.ambientOcclusion ? Math.min(pixelsFor(), b.aoPixels) : pixelsFor(), displayPixels: pixelsFor() };
    const over = ['calls','triangles','textures'].filter(k => observed[k] > limits[k]);
    return { measured, ...observed, limits, over, trackedLODs:lod.count(), simplifiedLODs:lod.simplified(),...decor.metrics(),compressedTextureBytes:compression.bytes,textureCompression:compression.capabilities() };
  };
  const update = () => {
    const quality = state.playerQuality === 'auto' ? state.quality : state.playerQuality;
    state.adaptive = quality === 'auto';
    state.tier = state.adaptive ? auto : quality;
    const b = budgets[state.tier];
    // Preserve authored lighting and tone mapping; only sample density changes.
    // Bloom remains opt-in to the game and may be unsupported by the renderer.
    const mapSize = Math.min(b.shadow, state.playerQuality === 'auto' ? kind.shadow ?? Infinity : Infinity), shadow = state.preserveArt ? Math.max(512, mapSize) : mapSize;
    state.shadows = shadow > 0; state.bloom = (state.preserveArt || b.bloom) && hdr;
    const resolutionFirst=canSize();
    state.resolutionScale = resolutionFirst&&state.adaptive ? RESOLUTION_STEPS[resolutionStep] : 1;
    // Depth-based contact shadows are visual only, deliberately opt-in and
    // never allocate targets on low, staged or unsupported contexts.
    state.ambientOcclusion = !upscale && state.occlusionRequested && state.occlusionStrength>0 && hdr && !staged && b.aoTaps>0;
    state.occlusionTaps = state.ambientOcclusion ? b.aoTaps : 0;
    if (!state.ambientOcclusion) state.occlusionActive = false;
    const baseRatio = bufferRatio(state.tier, width, height, dpr, staged,pixelsFor());
    const aoRatio = state.ambientOcclusion ? Math.sqrt(b.aoPixels / Math.max(1,width*height)) : Infinity;
    const renderScale=!upscale&&state.upscaleRequested&&hdr&&!staged&&state.tier!=='low'?state.renderScale:1;
    state.pixelRatio = Math.min(baseRatio,aoRatio) * (upscale?1:state.resolutionScale) * renderScale;
    state.spatialUpscale=!upscale&&state.upscaleRequested&&hdr&&!staged&&state.tier!=='low'&&baseRatio>state.pixelRatio*1.04;
    state.displayPixelRatio=state.spatialUpscale?baseRatio:state.pixelRatio;
    if(!state.spatialUpscale)state.upscaleActive=false;
    lod.markDirty();
    apply?.(state, shadow);
  };
  const api = Object.freeze({
    get tier() { return state.tier; },
    get profile() { return state.profile; },
    get reducedMotion() { return state.reducedMotion; },
    get preserveArt() { return state.preserveArt; },
    get: () => ({ ...state, diagnostics: diagnostics() }),
    trackLOD: (root,options)=>!decor.has(root)&&lod.track(root,options),
    untrackLOD: root=>{decor.clearPrimitive(root);lod.untrack(root);},
    trackPrimitiveLOD: (root,mesh,options)=>decor.primitive(root,mesh,options),
    batchStaticDecor: (root,meshes,options)=>decor.batch(root,meshes,options),
    releaseStaticDecor: root=>decor.releaseBatch(root),
    compressedTexture:options=>compression.create(options),
    releaseCompressedTexture:texture=>compression.release(texture),
    configure(options) {
      if (!options || typeof options !== 'object') return;
      let change = false;
      if (typeof options.preserveArt === 'boolean' && options.preserveArt !== state.preserveArt) {
        state.preserveArt = options.preserveArt; forget(); change = true;
      }
      if (validQuality(options.quality) && options.quality !== state.quality) {
        state.quality = options.quality; forget(); change = true;
      }
      if (typeof options.ambientOcclusion === 'boolean' && options.ambientOcclusion !== state.occlusionRequested) {
        state.occlusionRequested = options.ambientOcclusion; resetSamples(); change = true;
      }
      if(typeof options.spatialUpscale==='boolean'&&options.spatialUpscale!==state.upscaleRequested){
        state.upscaleRequested=options.spatialUpscale;resolutionStep=0;resetSamples();change=true;
      }
      for (const [key,min,max] of [['occlusionRadius',0.15,2.5],['occlusionStrength',0,0.7],['renderScale',.6,1],['upscaleStrength',0,.5]]) {
        if (Number.isFinite(options[key])) {
          const v=clamp(options[key],min,max);
          if (v!==state[key]) { state[key]=v; change=true; }
        }
      }
      if (Number.isFinite(options.exposure)) {
        const e = clamp(options.exposure, 0.25, 4);
        if (e !== state.exposure) { state.exposure = e; change = true; }
      }
      if (change) update();
    },
  });
  internals.set(api, {
    bind(initial, cb, supportsHdr = true, canUpscale = false) { hdr = !!supportsHdr; upscale = canUpscale;
      const p = typeof initial === 'object' && Object.hasOwn(profiles, initial?.name) ? initial : { name: 'desktop', start: initial, most: initial }; // a plain quality: that and no more
      state.profile = p.name; kind = profiles[p.name]; auto = tiers.includes(p.start) ? p.start : 'balanced'; device = tiers.includes(p.most) ? p.most : auto; first = auto; failures = 0; rose = false; apply = cb; forget(); update(); },
    unbind() { apply=undefined;try{decor.dispose();}finally{try{lod.dispose();}finally{compression.dispose();}} },
    textureCapabilities(renderer){compression.configure(renderer);},
    setPlayer(q) { if (validQuality(q) && q !== state.playerQuality) { state.playerQuality = q; forget(); update(); } },
    reduced(value) { state.reducedMotion = !!value; },
    viewport(w, h, ratio, staging) {
      width = w; height = h; dpr = ratio; staged = staging; sizeHelps = true; start = null; pace = 0; resetSamples(); update();
    },
    // Ignore long pauses and avoid reacting to a single loading hitch.
    // Slow down after ~2s at 30Hz; step back up only after ~8s of smooth frames.
    updateLOD(camera) { decor.update();if(lod.count())camera?.updateMatrixWorld?.();lod.update(camera,state.tier,height*state.pixelRatio); },
    occlusionRendered(value) { state.occlusionActive = state.ambientOcclusion && !!value; },
    upscaleRendered(value) { state.upscaleActive=state.spatialUpscale&&!!value; },
    observe(metrics) {
      if (!metrics) return;
      for (const k of ['calls','triangles','textures','geometries']) {
        if (Number.isFinite(metrics[k]) && metrics[k] >= 0) { observed[k] = metrics[k]; measured = true; }
      }
    },
    /** One frame: how long it took, and how much of that was the game's own work, which no quality makes shorter. */
    sample(ms, game = 0) {
      if (staged || !(ms > 0 && ms <= (state.preserveArt ? 1000 : 250))) return;
      if (!state.adaptive && !state.preserveArt) return;
      took.push(ms); sum += ms; played += Math.min(ms, game);
      if (took.length < 30 || sum < WINDOW_MS) return;
      // the longest tenth is loading, shaders and other programs, not the scene
      took.sort((x, y) => x - y);
      const n = Math.ceil(took.length * 0.9); let avg = 0; for (let k = 0; k < n; k++) avg += took[k] / n;
      const own = played / took.length;
      took.length = sum = played = 0;
      observed.averageMs = Math.round(avg * 10) / 10;
      observed.limitedBy = avg > SMOOTH && own > avg * 0.6 ? 'game' : pace && avg < pace * 1.2 ? 'other' : null;
      if (!state.adaptive) return;
      const i = tiers.indexOf(auto), weak = kind.floor > SMOOTH && i <= tiers.indexOf(first);
      if (pace && avg < pace * 0.8) pace = 0; // whatever held it back is gone
      // Weak devices also try for 60, but only with fewer pixels. They give up shadows and detail only below 30.
      const poor = avg > Math.max(kind.floor, pace * 1.2), bad = poor || avg > Math.max(SMOOTH, pace * 1.2);
      slow = observed.limitedBy !== 'game' && (weak ? poor || (bad && canSize() && sizeHelps) : bad) ? slow + 1 : 0;
      fast = avg < EASY ? fast + 1 : 0;
      if (fast >= 8) rose = false; // it holds what it rose to
      if (fast) start = null;
      if (slow >= 2) {
        if (rose) { failures = Math.min(3, failures + 1); rose = false; } // it was too much: the next try waits longer
        start ??= { avg, auto, resolutionStep };
        const smallest = resolutionStep >= (weak && !poor && !upscale ? 2 : RESOLUTION_STEPS.length - 1);
        // Where even the smallest size did not help, pixels are not what takes the time: full size again, and less of
        // everything else. Not judged sooner, since displays show times in steps of 1/60 s.
        if (!state.preserveArt && canSize() && smallest && sizeHelps && avg > atFull * 0.93) {
          sizeHelps = false; resolutionStep = 0;
          if (weak && !poor) { start = null; resetSamples(); update(); return; }
        }
        if (canSize() && (state.preserveArt || sizeHelps) && !smallest) {
          if (!resolutionStep) atFull = avg;
          resolutionStep++; resetSamples(); update();
        } else if (i > 0 && !(weak && !poor)) {
          auto = tiers[i - 1];
          // Leave the current scale in place; this never jumps resolution up
          // while stepping down and avoids an expensive change every frame.
          resetSamples(); update();
        } else if (start.avg > 0 && avg > start.avg * 0.93 && (auto !== start.auto || resolutionStep !== start.resolutionStep)) {
          // Nothing helped: a display or a browser that saves power sets the pace, or the processor does. Then the picture may as well be good.
          pace = avg; ({ auto, resolutionStep } = start); start = null; observed.limitedBy = 'other'; resetSamples(); update();
        } else slow = 0;
      } else if (fast >= 16 << failures) {
        if ((state.preserveArt || canSize()) && i < tiers.indexOf(device)) {
          auto = tiers[i + 1]; rose = true; resetSamples(); update();
        } else if (canSize() && resolutionStep > 0) {
          resolutionStep--; rose = true; resetSamples(); update();
        } else if (i < tiers.indexOf(device)) {
          auto = tiers[i + 1]; rose = true; resetSamples(); update();
        }
      }
    },
  });
  return api;
}

export const graphicsDriver = api => internals.get(api);

// Only kit-owned shadow maps follow the quality budget; never resize user-owned textures.
export function syncKitShadows(scene, size, selfSizing = false) {
  scene.traverse(object => {
    const s = object.userData?.graphicsShadow === true && object.shadow;
    if (!s) return;
    if (size && s.mapSize.x === size && s.mapSize.y === size) return;
    // Three's WebGPU shadows own their map and resize it themselves
    if (s.map && !selfSizing) { s.map.dispose(); s.map = null; }
    if (s.mapPass) { s.mapPass.dispose(); s.mapPass = null; }
    if (size) s.mapSize.set(size, size);
    s.needsUpdate = true;
  });
}
