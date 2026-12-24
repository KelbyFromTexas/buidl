// Graphics settings are local to a display, never part of gameplay, saves or room state.
const tiers = ['low', 'balanced', 'high'];
const budgets = {
  low:      { ratio: 1,   pixels: 1_048_576, shadow: 0,    bloom: false },
  balanced: { ratio: 1.5, pixels: 2_359_296, shadow: 1024, bloom: true },
  high:     { ratio: 2,   pixels: 5_242_880, shadow: 2048, bloom: true },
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

export function createGraphics() {
  const state = { quality: 'auto', playerQuality: 'auto', tier: 'high', pixelRatio: 1, shadows: true, bloom: true,
    exposure: 1, adaptive: true, reducedMotion: false };
  let device = 'high', auto = 'high', width = 1, height = 1, dpr = 1, staged = false, hdr = true, apply;
  let count = 0, sum = 0, slow = 0, fast = 0;
  const resetSamples = () => { count = sum = slow = fast = 0; };
  const update = () => {
    const quality = state.playerQuality === 'auto' ? state.quality : state.playerQuality;
    state.adaptive = quality === 'auto';
    state.tier = state.adaptive ? auto : quality;
    const b = budgets[state.tier];
    state.shadows = b.shadow > 0; state.bloom = b.bloom && hdr;
    state.pixelRatio = bufferRatio(state.tier, width, height, dpr, staged);
    apply?.(state, b.shadow);
  };
  const api = Object.freeze({
    get tier() { return state.tier; },
    get reducedMotion() { return state.reducedMotion; },
    get: () => ({ ...state }),
    configure(options) {
      if (!options || typeof options !== 'object') return;
      let change = false;
      if (validQuality(options.quality) && options.quality !== state.quality) {
        state.quality = options.quality; resetSamples(); change = true;
      }
      if (Number.isFinite(options.exposure)) {
        const e = clamp(options.exposure, 0.25, 4);
        if (e !== state.exposure) { state.exposure = e; change = true; }
      }
      if (change) update();
    },
  });
  internals.set(api, {
    bind(initial, cb, supportsHdr = true) { hdr = !!supportsHdr; device = auto = tiers.includes(initial) ? initial : 'balanced'; apply = cb; resetSamples(); update(); },
    unbind() { apply = undefined; },
    setPlayer(q) { if (validQuality(q) && q !== state.playerQuality) { state.playerQuality = q; resetSamples(); update(); } },
    reduced(value) { state.reducedMotion = !!value; },
    viewport(w, h, ratio, staging) {
      width = w; height = h; dpr = ratio; staged = staging; resetSamples(); update();
    },
    // Ignore long pauses and avoid reacting to a single loading hitch.
    // Slow down after ~2s at 30Hz; step back up only after ~8s of smooth frames.
    sample(ms) {
      if (!state.adaptive || staged || !(ms >= 2 && ms <= 250)) return;
      sum += ms; count++;
      if (count < 30) return;
      const avg = sum / count; sum = count = 0;
      slow = avg > 26 ? slow + 1 : 0;
      fast = avg < 18.5 ? fast + 1 : 0;
      const i = tiers.indexOf(auto);
      if (slow >= 2 && i > 0) { auto = tiers[i - 1]; resetSamples(); update(); }
      else if (fast >= 16 && i < tiers.indexOf(device)) { auto = tiers[i + 1]; resetSamples(); update(); }
    },
  });
  return api;
}

export const graphicsDriver = api => internals.get(api);

// Only kit-owned shadow maps follow the quality budget; never resize user-owned textures.
export function syncKitShadows(scene, size) {
  scene.traverse(object => {
    const s = object.userData?.graphicsShadow === true && object.shadow;
    if (!s) return;
    if (size && s.mapSize.x === size && s.mapSize.y === size) return;
    if (s.map) { s.map.dispose(); s.map = null; }
    if (s.mapPass) { s.mapPass.dispose(); s.mapPass = null; }
    if (size) s.mapSize.set(size, size);
    s.needsUpdate = true;
  });
}
