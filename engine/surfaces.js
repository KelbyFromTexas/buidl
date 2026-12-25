// Optional, world-local physically based surfaces. No renderer, network, animation loop or game RNG needed.
import { createScannedSurfaces, scanKinds } from './scanned-surfaces.js';
import { createIndustrialSurfaces, isIndustrialKind, industrialKinds } from './industrial-surfaces.js';
import { createOutdoorSurfaces, isOutdoorKind, outdoorKinds } from './outdoor-surfaces.js';
const PRESETS = {
  stone:        [0x8d8982, 0.87, 0,    'grain', 0.35],
  wood:         [0xb57b4c, 0.67, 0,    'wood',  0.34],
  ceramic:      [0xe2e3dc, 0.22, 0,    null,   0],
  brushedMetal: [0xc1c6ca, 0.33, 0.96, 'brush', 0.12],
  paintedMetal: [0x316e70, 0.39, 0.06, null,   0], // a dielectric coat, not bare metal
  rubber:       [0x32373c, 0.9,  0,    'grain', 0.14],
  cloth:        [0xa49478, 0.94, 0,    'weave', 0.20],
};
const TAU = Math.PI * 2;
const bounded = (n, fallback) => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;

// Periodic height fields. The normal is computed with wrapped neighbours so a repeated UV has no seam.
const height = {
  grain: (x, y) => {
    let h = Math.imul(x + 47, 374761393) ^ Math.imul(y + 13, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  },
  brush: (x, y) => Math.sin(y * TAU * 15 / 64 + 0.4 * Math.sin(x * TAU / 64)) +
    0.26 * Math.sin(y * TAU * 21 / 64),
  wood: (x, y) => Math.sin(x * TAU * 6 / 64 + 1.4 * Math.sin(y * TAU / 64) + 0.3 * Math.sin(y * TAU * 3 / 64)),
  weave: (x, y) => Math.cos(x * TAU * 8 / 64) * Math.cos(y * TAU * 8 / 64) +
    0.38 * Math.cos((x - y) * TAU * 16 / 64),
};
function makeNormal(T, kind) {
  const size = 64, samples = new Float32Array(size * size);
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) samples[y * size + x] = height[kind](x, y);
  const at = (x, y) => samples[(y & 63) * size + (x & 63)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const nx = (at(x - 1, y) - at(x + 1, y)) * 0.5, ny = (at(x, y - 1) - at(x, y + 1)) * 0.5;
    const inv = 1 / Math.hypot(nx, ny, 1), i = (y * size + x) * 4;
    bytes[i] = Math.round((nx * inv * 0.5 + 0.5) * 255);
    bytes[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
    bytes[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
    bytes[i + 3] = 255;
  }
  const normal = new T.DataTexture(bytes, size, size);
  normal.name = 'surface normal: ' + kind;
  normal.wrapS = normal.wrapT = T.RepeatWrapping;
  normal.repeat.set(kind === 'brush' ? 3 : 2, kind === 'brush' ? 4 : 2);
  normal.magFilter = T.LinearFilter;
  normal.minFilter = T.LinearMipmapLinearFilter;
  normal.generateMipmaps = true;
  normal.needsUpdate = true;
  return normal;
}

// Pigment and relief are separate: darker latewood bands still read under diffuse lighting.
function woodTint(T) {
  const size = 128, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x * TAU / size, v = y * TAU / size;
    const phase = u * 12 + 1.4 * Math.sin(v * 2) + 0.3 * Math.sin(v * 6);
    const band = Math.pow(0.5 + 0.5 * Math.cos(phase), 6);
    const fiber = 0.5 + 0.5 * Math.sin(phase * 3 + 0.3 * Math.sin(v));
    const i = (y * size + x) * 4;
    data[i] = 253 - 22 * band - 6 * fiber;
    data[i + 1] = 251 - 32 * band - 7 * fiber;
    data[i + 2] = 246 - 40 * band - 9 * fiber;
    data[i + 3] = 255;
  }
  const t = new T.DataTexture(data, size, size);
  t.name = 'wood grain'; t.colorSpace = T.SRGBColorSpace;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

// Linear sky, floor and key radiance. Broad/tight lobes supply legible silhouettes and reflected highlights.
const PROBES = {
  daylight: { sky: [0.36, 0.53, 0.82], floor: [0.17, 0.13, 0.08], key: [4.8, 4.0, 2.8], dir: [0.50, 0.76, 0.42] },
  studio:   { sky: [0.32, 0.35, 0.42], floor: [0.07, 0.075, 0.085], key: [5.1, 5.1, 5.1], dir: [-0.60, 0.70, 0.39] },
  dusk:     { sky: [0.12, 0.16, 0.37], floor: [0.08, 0.055, 0.07], key: [4.6, 1.45, 0.48], dir: [0.84, 0.24, 0.49] },
  facility: { sky: [0.19, 0.24, 0.26], floor: [0.06, 0.054, 0.045], key: [1.1, 1.18, 1.2], dir: [0.15, 0.94, 0.21], spread: 0.24 },
};
const faceDir = [
  (u,v) => [1,-v,-u], (u,v) => [-1,-v,u], (u,v) => [u,1,v],
  (u,v) => [u,-1,-v], (u,v) => [u,-v,1], (u,v) => [-u,-v,-1],
];
function makeProbe(T, name) {
  const {sky, floor, key, dir, spread = 1} = PROBES[name];
  const length = Math.hypot(...dir), kx = dir[0] / length, ky = dir[1] / length, kz = dir[2] / length;
  const base = 32, maxLod = 3;
  const faces = faceDir.map((direction) => {
    const mipmaps = [];
    for (let lod = 0; lod <= maxLod; lod++) {
      const size = base >> lod, data = new Uint16Array(size * size * 4);
      // Approximate roughness convolution analytically; widen the lobe and spread its integrated energy.
      const roughness = 1 - Math.sqrt(1 - lod / maxLod), power = 38 * spread / (1 + roughness * roughness * 23);
      for (let i = 0; i < size * size; i++) {
        const [u, v, w] = direction(((i % size) + 0.5) * 2 / size - 1, (Math.floor(i / size) + 0.5) * 2 / size - 1);
        const inv = 1 / Math.hypot(u, v, w), y = v * inv;
        // The material shader flips X for externally supplied cube maps.
        const dot = (-u * kx + v * ky + w * kz) * inv;
        const lobe = Math.pow(Math.max(0, dot), power) * (power + 1) / 39;
        const t = Math.max(0, Math.min(1, 0.5 + y * (1.6 - roughness * 1.05)));
        for (let c = 0; c < 3; c++) {
          data[i * 4 + c] = T.DataUtils.toHalfFloat(floor[c] + (sky[c] - floor[c]) * t + key[c] * lobe);
        }
        data[i * 4 + 3] = 0x3c00; // half float 1
      }
      mipmaps.push({width: size, height: size, data});
    }
    return {width: base, height: base, mipmaps};
  });
  // Three's explicit cube-mip container (also used by its KTX loader) accepts uncompressed RGBA.
  // Mark it prefiltered: never allocate a room capture, runtime convolution pass or floating render target.
  const texture = new T.CompressedCubeTexture(faces, T.RGBAFormat, T.HalfFloatType);
  texture.name = 'surface probe: ' + name;
  texture.isPMREMTexture = true;
  texture.colorSpace = T.LinearSRGBColorSpace;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createSurfaces(world) {
  const { THREE: T, scene } = world, normals = new Map(), probes = new Map();
  let installed = null, previous = null, woodColor = null;
  const industrial = createIndustrialSurfaces(T), scanned = createScannedSurfaces(world), outdoor = createOutdoorSurfaces(T);
  let epoch = 0;
  function withCuratedScan(kind, options, mat) {
    if (kind !== 'concreteStained' || options.detail === false || options.curated === false ||
      options.maps || !world.curated || world.headless) return mat;
    const scale = options.meters ?? options.repeat ?? 1;
    // Curated reader shares uniform repeat views. Prefer metre UVs for non-square faces.
    if (Array.isArray(scale) || !Number.isFinite(scale) || scale <= 0 || scale > 64) return mat;
    let disposed = false;
    const release = () => { disposed = true; };
    const generation = epoch;
    const repeat = scale / 5; // the vetted scan covers 5 × 5 physical metres
    mat.addEventListener('dispose', release);
    mat.userData.curatedMaterialStatus = 'loading';
    try {
      const maps = {
        map: world.curated.texture('concrete-damaged-color', {repeat}),
        normalMap: world.curated.texture('concrete-damaged-normal', {repeat}),
        roughnessMap: world.curated.texture('concrete-damaged-roughness', {repeat}),
        aoMap: world.curated.texture('concrete-damaged-ao', {repeat}),
      };
      Promise.resolve(world.curated.ready()).then(() => {
        if (disposed || generation !== epoch) return;
        if (Object.values(maps).every(texture => texture.userData.curatedStatus === 'ready')) {
          Object.assign(mat, maps);
          mat.metalness = 0;
          mat.metalnessMap = null;
          mat.normalScale.setScalar(.8);
          mat.needsUpdate = true;
          mat.userData.curatedMaterialStatus = 'ready';
        } else mat.userData.curatedMaterialStatus = 'fallback';
      }).catch(() => {
        if (!disposed && generation === epoch) mat.userData.curatedMaterialStatus = 'fallback';
      }).finally(() => mat.removeEventListener('dispose', release));
    } catch {
      mat.removeEventListener('dispose', release);
      mat.userData.curatedMaterialStatus = 'fallback';
    }
    return mat;
  }
  const clear = () => {
    if (installed && scene.environment === installed) scene.environment = previous;
    installed = previous = null;
  };
  function probe(name) {
    if (!Object.hasOwn(PROBES, name)) throw new RangeError('Unknown lighting environment: ' + name);
    if (!probes.has(name)) probes.set(name, makeProbe(T, name));
    return probes.get(name);
  }
  return {
    probe,
    industrialKinds, scanKinds, scan: scanned.scan,
    kinds: Object.freeze([...Object.keys(PRESETS), ...industrialKinds, ...outdoorKinds]),
    outdoorStats: outdoor.stats,
    meterUV: industrial.meterUV,
    industrialStats: industrial.stats,
    /** Returns a fresh material. Reuse it across matching meshes; the world owns only shared textures. */
    material(kind = 'stone', options = {}) {
      if (isIndustrialKind(kind)) return withCuratedScan(kind, options, industrial.material(kind, options));
      if (isOutdoorKind(kind)) return outdoor.material(kind, options);
      if (!Object.hasOwn(PRESETS, kind)) throw new RangeError('Unknown surface: ' + kind);
      const [color, roughness, metalness, detail, strength] = PRESETS[kind];
      const mat = new T.MeshStandardMaterial({
        color: options.color ?? color, roughness: bounded(options.roughness, roughness),
        metalness: bounded(options.metalness, metalness),
      });
      mat.name = 'surface: ' + kind;
      if (detail && options.detail !== false) {
        if (!normals.has(detail)) normals.set(detail, makeNormal(T, detail));
        mat.normalMap = normals.get(detail);
        mat.normalScale.setScalar(strength);
        if (kind === 'wood') mat.map = (woodColor ??= woodTint(T));
      }
      return mat;
    },
    /** Install indirect lighting only. Pass null to restore the original environment. */
    environment(name) {
      if (name === null) { clear(); return null; }
      const texture = probe(name);
      if (!installed || scene.environment !== installed) previous = scene.environment;
      return scene.environment = installed = texture;
    },
    /** Call after releasing meshes/materials at scene teardown; never free caller-supplied textures. */
    dispose() {
      clear();
      for (const texture of [...normals.values(), ...probes.values()]) texture.dispose();
      epoch++;
      industrial.dispose();scanned.dispose();
      outdoor.dispose();
      woodColor?.dispose();
      woodColor = null;
      normals.clear();
      probes.clear();
    },
  };
}
