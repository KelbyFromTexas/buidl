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

export function deviceTier({ coarse = false, memory = 0, cores = 0, textureLimit = 0, software = false } = {}) {
  if (software || (memory > 0 && memory <= 2) || (textureLimit > 0 && textureLimit < 4096)) return 'low';
  return coarse || (memory > 0 && memory <= 4) || (cores > 0 && cores <= 4) ? 'balanced' : 'high';
}

export function bufferRatio(tier, width, height, dpr, staged) {
  const b = budgets[tier];
  return Math.min(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, b.ratio, staged ? 1 : Infinity,
    Math.sqrt(b.pixels / Math.max(1, width * height)));
}

// Seed capabilities once; never query WebGL extensions or traverse the scene per frame.
export function rendererDevice(renderer, nav, coarse) {
  let software = false;
  try {
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    software = !!ext && /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)));
  } catch { /* optional browser privacy boundary; sustained frame times still govern auto */ }
  return deviceTier({ coarse, memory: nav?.deviceMemory, cores: nav?.hardwareConcurrency,
    textureLimit: renderer.capabilities.maxTextureSize, software });
}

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
export function createGraphics() {
  const state = { quality: 'auto', playerQuality: 'auto', tier: 'high', pixelRatio: 1, shadows: true, bloom: true,
    exposure: 1, adaptive: true, reducedMotion: false, preserveArt: false, resolutionScale: 1,
    occlusionRequested: false, ambientOcclusion: false, occlusionActive: false, occlusionTaps:0,
    occlusionRadius:0.75, occlusionStrength:0.4,
    upscaleRequested:false, spatialUpscale:false, upscaleActive:false, upscaleStrength:.28,
    renderScale:1, displayPixelRatio:1 };
  const lod = lodRegistry();
  const decor=decorOptimizations(lod),compression=compressedRegistry();
  let resolutionStep = 0;
  let observed = { calls: 0, triangles: 0, textures: 0, geometries: 0, averageMs: null };
  let measured = false;
  let device = 'high', auto = 'high', width = 1, height = 1, dpr = 1, staged = false, hdr = true, apply;
  let count = 0, sum = 0, slow = 0, fast = 0;
  const resetSamples = () => { count = sum = slow = fast = 0; };
  const diagnostics = () => {
    const b = budgets[state.tier];
    const limits = { calls: b.draws, triangles: b.triangles, textures: b.textures, bufferPixels: state.ambientOcclusion ? b.aoPixels : b.pixels, displayPixels:b.pixels };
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
    const shadow = state.preserveArt ? Math.max(512, b.shadow) : b.shadow;
    state.shadows = shadow > 0; state.bloom = (state.preserveArt || b.bloom) && hdr;
    const resolutionFirst=state.preserveArt||state.upscaleRequested;
    state.resolutionScale = resolutionFirst&&state.adaptive ? RESOLUTION_STEPS[resolutionStep] : 1;
    // Depth-based contact shadows are visual only, deliberately opt-in and
    // never allocate targets on low, staged or unsupported contexts.
    state.ambientOcclusion = state.occlusionRequested && state.occlusionStrength>0 && hdr && !staged && b.aoTaps>0;
    state.occlusionTaps = state.ambientOcclusion ? b.aoTaps : 0;
    if (!state.ambientOcclusion) state.occlusionActive = false;
    const baseRatio = bufferRatio(state.tier, width, height, dpr, staged);
    const aoRatio = state.ambientOcclusion ? Math.sqrt(b.aoPixels / Math.max(1,width*height)) : Infinity;
    const renderScale=state.upscaleRequested&&hdr&&!staged&&state.tier!=='low'?state.renderScale:1;
    state.pixelRatio = Math.min(baseRatio,aoRatio) * state.resolutionScale * renderScale;
    state.spatialUpscale=state.upscaleRequested&&hdr&&!staged&&state.tier!=='low'&&baseRatio>state.pixelRatio*1.04;
    state.displayPixelRatio=state.spatialUpscale?baseRatio:state.pixelRatio;
    if(!state.spatialUpscale)state.upscaleActive=false;
    lod.markDirty();
    apply?.(state, shadow);
  };
  const api = Object.freeze({
    get tier() { return state.tier; },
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
        state.preserveArt = options.preserveArt; resolutionStep = 0; resetSamples(); change = true;
      }
      if (validQuality(options.quality) && options.quality !== state.quality) {
        state.quality = options.quality; resolutionStep = 0; resetSamples(); change = true;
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
    bind(initial, cb, supportsHdr = true) { hdr = !!supportsHdr; device = auto = tiers.includes(initial) ? initial : 'balanced'; apply = cb; resolutionStep = 0; resetSamples(); update(); },
    unbind() { apply=undefined;try{decor.dispose();}finally{try{lod.dispose();}finally{compression.dispose();}} },
    textureCapabilities(renderer){compression.configure(renderer);},
    setPlayer(q) { if (validQuality(q) && q !== state.playerQuality) { state.playerQuality = q; resolutionStep=0; resetSamples(); update(); } },
    reduced(value) { state.reducedMotion = !!value; },
    viewport(w, h, ratio, staging) {
      width = w; height = h; dpr = ratio; staged = staging; resetSamples(); update();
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
    sample(ms) {
      if (staged || !(ms >= 2 && ms <= (state.preserveArt ? 1000 : 250))) return;
      if (!state.adaptive && !state.preserveArt) return;
      sum += ms; count++;
      if (count < 30) return;
      const avg = sum / count; sum = count = 0;
      observed.averageMs = Math.round(avg * 10) / 10;
      if (!state.adaptive) return;
      // Geometry pressure is an observation, not a hard GPU guarantee. Only
      // lower resolution / visual LOD when actual sustained frame times agree.
      slow = avg > 26 ? slow + 1 : 0;
      fast = avg < 18.5 ? fast + 1 : 0;
      const i = tiers.indexOf(auto);
      if (slow >= 2) {
        if ((state.preserveArt||state.upscaleRequested) && resolutionStep < RESOLUTION_STEPS.length - 1) {
          resolutionStep++; resetSamples(); update();
        } else if (i > 0) {
          auto = tiers[i - 1];
          // Leave the current scale in place; this never jumps resolution up
          // while stepping down and avoids an expensive change every frame.
          resetSamples(); update();
        }
      } else if (fast >= 16) {
        if ((state.preserveArt||state.upscaleRequested) && i < tiers.indexOf(device)) {
          auto = tiers[i + 1]; resetSamples(); update();
        } else if ((state.preserveArt||state.upscaleRequested) && resolutionStep > 0) {
          resolutionStep--; resetSamples(); update();
        } else if (i < tiers.indexOf(device)) {
          auto = tiers[i + 1]; resetSamples(); update();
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
