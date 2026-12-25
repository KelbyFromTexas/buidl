// What houses, streets and land are made of. Each tile is worked out once from periodic noise: colour, relief,
// roughness and shade belong together, nothing is downloaded, and edges meet. A tile covers `size` metres.
import { blend, dataTexture, dim, hash, mix, noise, step } from './industrial-surfaces.js';
import { quickTile } from './tiles.js';

const SIZE = 256, MASK = SIZE - 1, TAU = Math.PI * 2, MOST_REPEATS = 96;
const fraction = (x) => x - Math.floor(x), clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const wrap = (n, m) => ((n % m) + m) % m;

/** Cells of uneven stones: distance to the nearest middle, to the edge between two, and which one it is. */
function stones(u, v, n, seed, loose = 0.8) {
  const x = u * n, y = v * n, X = Math.floor(x), Y = Math.floor(y);
  let a = 9, b = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = wrap(X + i, n), cy = wrap(Y + j, n);
    const d = Math.hypot(X + i + 0.5 + (hash(cx, cy, seed) - 0.5) * loose - x, Y + j + 0.5 + (hash(cx, cy, seed + 1) - 0.5) * loose - y);
    if (d < a) { b = a; a = d; id = cy * n + cx; } else if (d < b) b = d;
  }
  return { near: a, edge: b - a, id };
}
const fbm = (u, v, n, seed) => 0.5 * noise(u, v, n, n, seed) + 0.27 * noise(u, v, n * 2, n * 2, seed + 1) + 0.15 * noise(u, v, n * 4, n * 4, seed + 2) + 0.08 * noise(u, v, n * 8, n * 8, seed + 3);

// (u, v, wear, grit) -> [colour, height, roughness, shade]. scripts/build-tiles.mjs turns these functions into WebAssembly:
// only numbers, colours and the helpers above in here, and run it after a change.
export const KINDS = {
  brick: { size: 1, bump: 1.5, color: [150, 82, 62], wear: 0.35, paint(u, v, wear, grit) {
    const row = Math.floor(v * 12), x = u * 4 + (row % 2) * 0.5, col = wrap(Math.floor(x), 4), fx = fraction(x), fy = fraction(v * 12), rough = noise(u, v, 48, 48, 4);
    const inside = step(0.012, 0.04, Math.min(fx, 1 - fx) + (rough - 0.5) * 0.018) * step(0.04, 0.13, Math.min(fy, 1 - fy) + (rough - 0.5) * 0.05), one = hash(col, row, 7);
    const stain = step(0.5, 0.85, fbm(u, v, 3, 21)) * wear;
    const c = dim(blend(blend([150, 82, 62], [118, 58, 48], one), [176, 112, 84], step(0.72, 1, hash(col, row, 9))), 0.86 + 0.2 * rough + 0.1 * (grit - 0.5) - 0.32 * stain);
    return [blend(dim([170, 163, 150], 0.82 + 0.2 * grit - 0.3 * stain), c, inside), inside * (0.75 + 0.12 * one) + 0.12 * rough + 0.06 * grit, mix(0.95, 0.82, inside), mix(0.66, 1, inside)];
  } },
  plaster: { size: 2, bump: 0.5, color: [214, 205, 188], wear: 0.3, paint(u, v, wear, grit) {
    const f = fbm(u, v, 6, 31), fine = noise(u, v, 90, 90, 33), dirt = step(0.52, 0.8, fbm(u, v, 3, 35)) * wear, crack = (1 - step(0, 0.035, stones(u + 0.03 * noise(u, v, 12, 12, 37), v, 3, 39).edge)) * step(0.6, 0.75, noise(u, v, 4, 4, 41)) * wear;
    return [dim([214, 205, 188], 0.95 + 0.07 * f + 0.04 * (grit - 0.5) - 0.2 * dirt - 0.45 * crack), 0.5 * f + 0.28 * fine + 0.1 * grit - 0.5 * crack, 0.9, 1 - 0.3 * crack];
  } },
  roofTile: { size: 1.2, bump: 2.2, color: [156, 84, 60], wear: 0.45, paint(u, v, wear, grit) {
    const x = u * 6, y = v * 4, col = Math.floor(x), row = Math.floor(y), fx = fraction(x), fy = fraction(y), arch = Math.sqrt(Math.max(0, 1 - (2 * fx - 1) ** 2)), one = hash(col, row, 51);
    const under = step(0.86, 0.99, fy), gap = 1 - step(0.02, 0.09, Math.min(fx, 1 - fx)), moss = step(0.6, 0.82, fbm(u, v, 5, 53)) * wear;
    const c = blend(dim(blend([160, 86, 60], [122, 62, 50], one), 0.88 + 0.16 * noise(u, v, 32, 32, 55) + 0.1 * (grit - 0.5)), [92, 98, 62], moss * 0.65);
    return [dim(c, 1 - 0.45 * under - 0.4 * gap), 1.5 * arch + 0.9 * (1 - fy) - 0.5 * gap + 0.08 * grit, 0.84 + 0.1 * moss, 1 - 0.4 * under - 0.3 * gap];
  } },
  asphalt: { size: 2, bump: 0.9, color: [66, 67, 69], wear: 0.4, paint(u, v, wear, grit) {
    const s = stones(u, v, 90, 61), pale = hash(s.id, 3, 63), patch = fbm(u, v, 3, 65), crack = (1 - step(0, 0.03, stones(u + 0.05 * noise(u, v, 9, 9, 67), v + 0.05 * noise(u, v, 9, 9, 68), 3, 69).edge)) * step(0.45, 0.6, noise(u, v, 3, 3, 71)) * wear;
    return [dim([66, 67, 69], 0.78 + 0.34 * patch + 0.32 * (pale - 0.4) * step(0, 0.3, s.edge) + 0.08 * (grit - 0.5) - 0.5 * crack), 0.5 * step(0, 0.4, s.edge) - 0.9 * crack, 0.93 - 0.1 * pale, 1 - 0.35 * crack];
  } },
  cobblestone: { size: 1, bump: 2, color: [126, 122, 116], wear: 0.4, paint(u, v, wear, grit) {
    const s = stones(u, v, 8, 81, 0.5), top = step(0.03, 0.34, s.edge), one = hash(s.id, 1, 83), f = noise(u, v, 40, 40, 85);
    return [blend(dim([78, 72, 60], 0.75 + 0.35 * grit), dim(blend([134, 130, 124], [104, 103, 106], one), 0.85 + 0.2 * f + 0.06 * (grit - 0.5) - 0.12 * wear), step(0.02, 0.1, s.edge)), 1.9 * top + 0.16 * f + 0.05 * grit, mix(0.96, 0.72, top), mix(0.55, 1, top)];
  } },
  planks: { size: 1, bump: 1, color: [134, 104, 74], wear: 0.5, paint(u, v, wear, grit) {
    const y = v * 8, row = Math.floor(y), fy = fraction(y), end = fraction(u + hash(row, 2, 91)), gap = 1 - step(0.02, 0.06, Math.min(fy, 1 - fy)) * step(0.001, 0.006, Math.min(end, 1 - end));
    const grain = noise(u, v, 5, 128, 93 + (row % 3)), knot = step(0.86, 0.97, noise(u, v, 9, 24, 95)), grey = clamp(wear * (0.5 + 0.6 * fbm(u, v, 4, 97)));
    const c = blend(dim(blend([142, 106, 72], [112, 80, 54], hash(row, 5, 99)), 0.78 + 0.36 * grain - 0.35 * knot), [128, 122, 112], grey * 0.7);
    return [dim(c, (1 - 0.7 * gap) * (0.96 + 0.08 * grit)), 0.55 * grain - 1.4 * gap - 0.15 * knot, 0.86, 1 - 0.45 * gap];
  } },
  floorboards: { size: 1.2, bump: 0.35, color: [156, 112, 70], wear: 0.2, paint(u, v, wear, grit) {
    const y = v * 10, row = Math.floor(y), fy = fraction(y), end = fraction(u + hash(row, 2, 111)), gap = 1 - step(0.008, 0.03, Math.min(fy, 1 - fy)) * step(0.0006, 0.004, Math.min(end, 1 - end));
    const grain = noise(u, v, 4, 128, 113), dull = step(0.5, 0.8, fbm(u, v, 3, 115)) * wear;
    return [dim(blend([166, 120, 76], [134, 90, 54], hash(row + Math.floor(u + hash(row, 2, 111)) * 10, 5, 117)), 0.86 + 0.22 * grain - 0.55 * gap + 0.03 * grit), 0.2 * grain - 0.9 * gap, 0.42 + 0.25 * dull + 0.1 * grain, 1 - 0.3 * gap];
  } },
  marble: { size: 2, bump: 0.12, color: [226, 224, 218], wear: 0, paint(u, v) {
    const w = fbm(u, v, 4, 121), vein = 1 - step(0, 0.09, Math.abs(noise(u + 0.18 * w, v + 0.12 * w, 4, 4, 123) - 0.5)), thin = 1 - step(0, 0.03, Math.abs(noise(u + 0.1 * w, v, 11, 11, 125) - 0.5));
    return [dim(blend([230, 228, 222], [146, 148, 152], 0.55 * vein * w + 0.28 * thin * vein), 0.96 + 0.06 * w), 0.05 * w, 0.18 + 0.06 * vein, 1];
  } },
  bark: { size: 1, bump: 2.6, color: [96, 80, 64], wear: 0.3, paint(u, v, wear, grit) {
    const w = 0.09 * (noise(u, v, 5, 4, 131) - 0.5) + 0.03 * (noise(u, v, 18, 14, 132) - 0.5), a = Math.abs(noise(u + w, v, 13, 3, 133) - 0.5), b = Math.abs(noise(u + w, v, 24, 7, 135) - 0.5), r = clamp(0.62 * step(0.02, 0.2, a) + 0.38 * step(0.01, 0.18, b)) * (0.8 + 0.2 * noise(u, v, 30, 60, 136)), moss = step(0.62, 0.85, fbm(u, v, 4, 137)) * wear;
    return [blend(dim(blend([52, 42, 34], [128, 110, 90], r), 0.88 + 0.22 * grit), [86, 98, 58], moss * 0.6), 1.7 * r + 0.18 * grit, 0.95, mix(0.55, 1, r)];
  } },
  rock: { size: 3, bump: 2.2, color: [128, 124, 116], wear: 0.35, paint(u, v, wear, grit) {
    const f = fbm(u, v, 5, 141), layer = noise(u + 0.12 * f, v, 4, 18, 143), fine = fbm(u, v, 24, 144), crack = (1 - step(0, 0.03, Math.abs(noise(u + 0.2 * f, v + 0.1 * f, 5, 7, 145) - 0.5))) * step(0.45, 0.65, noise(u, v, 4, 4, 146)), lichen = step(0.6, 0.78, fbm(u, v, 7, 147)) * wear;
    return [blend(dim(blend([104, 101, 97], [152, 146, 135], 0.45 * f + 0.25 * layer + 0.4 * fine), 0.66 + 0.5 * fine + 0.16 * (grit - 0.5) - 0.35 * crack), [142, 146, 104], lichen * 0.55), 1.5 * f + 0.5 * layer + 1.5 * fine - 0.6 * crack + 0.12 * grit, 0.9, 1 - 0.4 * crack];
  } },
  soil: { size: 2, bump: 1.6, color: [104, 80, 58], wear: 0.4, paint(u, v, wear, grit) {
    const f = fbm(u, v, 7, 151), s = stones(u, v, 22, 153), stone = step(0.78, 0.8, hash(s.id, 1, 155)) * step(0.06, 0.2, s.edge);
    return [blend(dim(blend([84, 63, 45], [126, 99, 72], f), 0.84 + 0.3 * grit), [134, 126, 114], stone * 0.8), 1.2 * f + 0.3 * grit + 0.8 * stone, 0.96, 0.8 + 0.2 * f];
  } },
  gravel: { size: 1, bump: 2.4, color: [142, 136, 126], wear: 0.3, paint(u, v, wear, grit) {
    const s = stones(u, v, 26, 161, 1), top = step(0.02, 0.4, s.edge), one = hash(s.id, 1, 163), warm = hash(s.id, 2, 165);
    return [dim(blend([116, 113, 110], [174, 164, 146], one * 0.6 + warm * 0.4), (0.42 + 0.58 * top) * (0.92 + 0.14 * grit)), 1.8 * top * (0.6 + 0.4 * one), 0.9, mix(0.5, 1, top)];
  } },
  sand: { size: 2, bump: 1, color: [206, 180, 136], wear: 0, paint(u, v, wear, grit) {
    const f = fbm(u, v, 4, 171), wave = 0.5 + 0.5 * Math.sin(TAU * (v * 14 + 1.1 * f + 0.5 * Math.sin(u * TAU)));
    return [dim(blend([190, 162, 118], [218, 194, 150], 0.5 * wave + 0.5 * f), 0.93 + 0.13 * grit), 1.3 * wave * (0.5 + f) + 0.16 * grit, 0.95, 0.9 + 0.1 * wave];
  } },
  snow: { size: 3, bump: 0.8, color: [236, 240, 246], wear: 0, paint(u, v, wear, grit) {
    const f = fbm(u, v, 4, 181);
    return [dim(blend([218, 227, 240], [246, 248, 251], f), 0.97 + 0.05 * grit), 1.6 * f + 0.12 * grit, 0.62 + 0.2 * f - 0.12 * step(0.96, 1, grit), 0.94 + 0.06 * f];
  } },
  turf: { size: 2, bump: 1.8, color: [84, 104, 50], wear: 0.3, paint(u, v, wear, grit) {
    const f = fbm(u, v, 5, 191), blade = noise(u + 0.02 * f, v, 128, 34, 193) * 0.5 + noise(u, v + 0.02 * f, 40, 128, 195) * 0.5, bare = step(0.62, 0.8, fbm(u, v, 4, 197)) * wear;
    return [blend(dim(blend([58, 78, 34], [116, 134, 66], 0.35 * f + 0.65 * blade), 0.8 + 0.34 * grit), [112, 90, 64], bare * 0.75), 1.5 * blade + 0.5 * f + 0.2 * grit, 0.95, 0.62 + 0.38 * blade];
  } },
  leafLitter: { size: 1.6, bump: 1.8, color: [116, 84, 50], wear: 0.5, paint(u, v, wear, grit) {
    const a = stones(u, v, 17, 201, 1), b = stones(u + 0.37, v + 0.21, 23, 203, 1), top = hash(a.id, 4, 205) > 0.42 ? a : b, one = hash(top.id, 1, 207), leaf = step(0.02, 0.16, top.edge), rib = 1 - step(0, 0.04, Math.abs(top.near - 0.22));
    return [dim(blend(blend([88, 62, 40], [164, 112, 58], one), [122, 112, 58], step(0.8, 0.9, hash(top.id, 2, 209))), (0.4 + 0.6 * leaf) * (0.88 + 0.2 * grit) - 0.06 * rib), 1.1 * leaf + 0.7 * one, 0.88, mix(0.5, 1, leaf)];
  } },
  carpet: { size: 1, bump: 0.8, color: [186, 182, 174], wear: 0.2, paint(u, v, wear, grit) {
    const pile = noise(u, v, 110, 110, 211), f = fbm(u, v, 4, 213);
    return [dim([186, 182, 174], 0.78 + 0.32 * pile + 0.14 * f - 0.1 * wear + 0.06 * grit), 0.9 * pile, 0.98, 0.8 + 0.2 * pile];
  } },
};
// Without pictures: colour, roughness, metalness.
const PLAIN = { gold: [0xe8b64c, 0.24, 1], copper: [0xc4764f, 0.32, 1], chrome: [0xdfe3e6, 0.07, 1], glass: [0xb9d3d6, 0.05, 0] };

export const outdoorKinds = Object.freeze([...Object.keys(KINDS), ...Object.keys(PLAIN)]);
export const isOutdoorKind = (kind) => Object.hasOwn(KINDS, kind) || Object.hasOwn(PLAIN, kind);
const wearOf = (p, w) => Math.round(clamp(Number.isFinite(w) ? w : p.wear) * 4) / 4;

export function outdoorTile(kind, wear, plain = false) {
  const quick = plain ? null : quickTile('outdoor', Object.keys(KINDS).indexOf(kind), wearOf(KINDS[kind], wear));
  if (quick) return quick;
  const p = KINDS[kind], n = SIZE * SIZE, albedo = new Uint8Array(n * 4), normal = new Uint8Array(n * 4), orm = new Uint8Array(n * 4), high = new Float32Array(n);
  const w = wearOf(p, wear);
  for (let y = 0, k = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, k++) {
    const [c, h, rough, shade] = p.paint(x / SIZE, y / SIZE, w, hash(x, y, 5)), i = k * 4;
    high[k] = h;
    for (let j = 0; j < 3; j++) albedo[i + j] = Math.round(clamp(c[j], 0, 255));
    orm[i] = Math.round(255 * clamp(shade)); orm[i + 1] = Math.round(255 * clamp(rough, 0.05, 1)); albedo[i + 3] = orm[i + 3] = 255;
  }
  for (let y = 0, i = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, i += 4) {
    const nx = (high[y * SIZE + ((x - 1) & MASK)] - high[y * SIZE + ((x + 1) & MASK)]) * 0.5 * p.bump, ny = (high[((y - 1) & MASK) * SIZE + x] - high[((y + 1) & MASK) * SIZE + x]) * 0.5 * p.bump, inv = 127.5 / Math.hypot(nx, ny, 1);
    normal[i] = Math.round(nx * inv + 127.5); normal[i + 1] = Math.round(ny * inv + 127.5); normal[i + 2] = Math.round(inv + 127.5); normal[i + 3] = 255;
  }
  return { albedo, normal, orm };
}

export function createOutdoorSurfaces(T) {
  const sets = new Map(), views = new Map();
  function maps(kind, wear, meters) {
    const key = kind + ':' + wear, p = KINDS[kind];
    if (!sets.has(key)) {
      const t = outdoorTile(kind, wear), set = { map: dataTexture(T, t.albedo, key + ' albedo', true), normalMap: dataTexture(T, t.normal, key + ' normal', false), orm: dataTexture(T, t.orm, key + ' ORM', false) };
      for (const x of Object.values(set)) x.anisotropy = 4;
      sets.set(key, set);
    }
    const id = key + '@' + meters.join();
    if (!views.has(id)) {
      if (views.size >= MOST_REPEATS) throw new RangeError('Too many sizes of surfaces: use world.surfaces.meterUV on the geometry instead of meters');
      const view = {};
      for (const [slot, from] of Object.entries(sets.get(key))) { view[slot] = from.clone(); view[slot].repeat.set(meters[0] / p.size, meters[1] / p.size); view[slot].needsUpdate = true; }
      views.set(id, view);
    }
    return views.get(id);
  }
  return {
    material(kind, options = {}) {
      if (Object.hasOwn(PLAIN, kind)) {
        const [color, roughness, metalness] = PLAIN[kind];
        const m = new T.MeshStandardMaterial({ color: options.color ?? color, roughness: clamp(Number.isFinite(options.roughness) ? options.roughness : roughness), metalness: clamp(Number.isFinite(options.metalness) ? options.metalness : metalness) });
        if (kind === 'glass') { m.transparent = true; m.opacity = 0.28; m.depthWrite = false; }
        m.name = 'surface: ' + kind; return m;
      }
      if (!Object.hasOwn(KINDS, kind)) throw new RangeError('Unknown surface: ' + kind);
      const p = KINDS[kind], each = (n) => (Number.isFinite(n) && n > 0 ? Math.round(clamp(n, 1 / 16, 512) * 16) / 16 : 1), raw = options.meters ?? options.repeat ?? 1;
      const m = options.detail === false ? null : maps(kind, wearOf(p, options.wear), Array.isArray(raw) ? [each(raw[0]), each(raw[1])] : [each(raw), each(raw)]);
      // the pictures hold the colour itself; `color` tints them
      const mat = new T.MeshStandardMaterial({ color: options.color ?? (m ? 0xffffff : new T.Color().setRGB(...p.color.map((c) => c / 255), T.SRGBColorSpace)), roughness: Number.isFinite(options.roughness) ? clamp(options.roughness) : m ? 1 : 0.85, metalness: 0 });
      mat.name = 'surface: ' + kind;
      if (m) { mat.map = m.map; mat.normalMap = m.normalMap; mat.roughnessMap = mat.aoMap = m.orm; mat.aoMapIntensity = 0.8; }
      return mat;
    },
    stats: () => ({ tileSets: sets.size, views: views.size, bytes: sets.size * SIZE * SIZE * 12 }),
    dispose() { for (const g of [...sets.values(), ...views.values()]) for (const t of Object.values(g)) t.dispose(); sets.clear(); views.clear(); },
  };
}
