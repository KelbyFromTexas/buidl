// Surfaces made from rules: every texel asks what the material looks like at its own place on the model, in 3D. So there
// are no seams, edges wear where the shape is sharp, dirt gathers in hollows, and one area can be repainted alone.
// No DOM: runs in a worker, and in tests.
import type { Mesh } from './mesh.ts';
import { faceCount, placeNormals, placesOf, pointCount } from './mesh.ts';

export const SURFACES = ['metal', 'skin', 'scales', 'fur', 'leather', 'fabric', 'wood', 'stone', 'concrete', 'plastic', 'glass', 'rubber', 'organic'] as const;
export type Surface = (typeof SURFACES)[number];
export const WEAR = ['dirt', 'rust', 'scratches', 'edges', 'cracks', 'fading', 'water', 'spots'] as const;
export type Wear = Record<(typeof WEAR)[number], number>;
export const NO_WEAR: Wear = { dirt: 0, rust: 0, scratches: 0, edges: 0, cracks: 0, fading: 0, water: 0, spots: 0 };
/** scale: how many patterns to a metre. bump: how deep. */
export type Paint = { surface: Surface | null; color: string; second?: string; metal: number; rough: number; scale: number; bump: number; wear: Wear; seed: number };
export const DEFAULTS: Record<Surface, { metal: number; rough: number; scale: number; bump: number }> = {
  metal: { metal: 1, rough: 0.35, scale: 6, bump: 0.15 }, skin: { metal: 0, rough: 0.55, scale: 40, bump: 0.25 }, scales: { metal: 0.05, rough: 0.45, scale: 18, bump: 0.9 }, fur: { metal: 0, rough: 0.95, scale: 30, bump: 0.7 },
  leather: { metal: 0, rough: 0.6, scale: 30, bump: 0.45 }, fabric: { metal: 0, rough: 0.92, scale: 90, bump: 0.4 }, wood: { metal: 0, rough: 0.75, scale: 5, bump: 0.4 }, stone: { metal: 0, rough: 0.9, scale: 5, bump: 0.8 },
  concrete: { metal: 0, rough: 0.92, scale: 6, bump: 0.35 }, plastic: { metal: 0, rough: 0.35, scale: 60, bump: 0.05 }, glass: { metal: 0, rough: 0.05, scale: 3, bump: 0.02 }, rubber: { metal: 0, rough: 0.85, scale: 50, bump: 0.2 }, organic: { metal: 0, rough: 0.6, scale: 10, bump: 0.7 },
};

// ---------------------------------------------------------------- noise in 3D
const hash = (x: number, y: number, z: number, s: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(s, 144665); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const S = (t: number) => t * t * (3 - 2 * t), mix = (a: number, b: number, t: number) => a + (b - a) * t, sat = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v), step = (a: number, b: number, v: number) => S(sat((v - a) / (b - a)));
function noise(x: number, y: number, z: number, s: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = S(x - i), v = S(y - j), w = S(z - k);
  return mix(mix(mix(hash(i, j, k, s), hash(i + 1, j, k, s), u), mix(hash(i, j + 1, k, s), hash(i + 1, j + 1, k, s), u), v), mix(mix(hash(i, j, k + 1, s), hash(i + 1, j, k + 1, s), u), mix(hash(i, j + 1, k + 1, s), hash(i + 1, j + 1, k + 1, s), u), v), w);
}
function fbm(x: number, y: number, z: number, s: number, n: number): number { let a = 0.5, v = 0, t = 0; for (let i = 0; i < n; i++) { v += noise(x, y, z, s + i) * a; t += a; a /= 2; x *= 2.03; y *= 2.03; z *= 2.03; } return v / t; }
const cells = [0, 0, 0]; // nearest, second nearest, which one
function worley(x: number, y: number, z: number, s: number): void {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let a = 9, b = 9, id = 0;
  for (let c = -1; c < 2; c++) for (let q = -1; q < 2; q++) for (let p = -1; p < 2; p++) {
    const X = i + p, Y = j + q, Z = k + c, d = (X + hash(X, Y, Z, s) - x) ** 2 + (Y + hash(X, Y, Z, s + 7) - y) ** 2 + (Z + hash(X, Y, Z, s + 13) - z) ** 2;
    if (d < a) { b = a; a = d; id = hash(X, Y, Z, s + 29); } else if (d < b) b = d;
  }
  cells[0] = Math.sqrt(a); cells[1] = Math.sqrt(b); cells[2] = id;
}

/** What a place looks like: height, how much of the second colour, how light, how rough. Written into `o`. */
const o = { h: 0, two: 0, light: 1, rough: 0 };
function look(kind: Surface | null, x: number, y: number, z: number, s: number): void {
  o.h = 0; o.two = 0; o.light = 1; o.rough = 0;
  switch (kind) {
    case 'metal': { const g = noise(x * 1.5, y * 30, z * 1.5, s), f = fbm(x, y, z, s, 3); o.h = g * 0.2; o.light = 0.92 + f * 0.16; o.rough = (g - 0.5) * 0.18 + (f - 0.5) * 0.2; break; }
    case 'skin': { worley(x, y, z, s); const b = fbm(x * 0.08, y * 0.08, z * 0.08, s + 3, 3); o.h = Math.min(1, cells[0]! * 1.2); o.two = step(0.45, 0.75, b) * 0.35; o.light = 0.94 + b * 0.12; o.rough = (b - 0.5) * 0.2; break; }
    case 'scales': { worley(x, y * 0.8, z, s); const e = cells[1]! - cells[0]!; o.h = step(0, 0.35, e) * (1 - cells[0]! * 0.5); o.two = 1 - step(0.02, 0.2, e); o.light = 0.82 + cells[2]! * 0.3; o.rough = -0.12 * step(0.1, 0.4, e); break; }
    case 'fur': { const w = fbm(x * 0.12, y * 0.12, z * 0.12, s, 2) * 6, g = noise(x * 2.2 + w, y * 0.35, z * 2.2 + w, s + 1), t = noise(x * 0.35 + w, y * 0.2, z * 0.35, s + 2); o.h = g * 0.7 + t * 0.5; o.two = step(0.4, 0.8, t) * 0.7; o.light = 0.7 + g * 0.5; break; }
    case 'leather': { worley(x, y, z, s); const f = fbm(x * 0.15, y * 0.15, z * 0.15, s + 5, 3); o.h = step(0, 0.3, cells[1]! - cells[0]!); o.two = step(0.5, 0.8, f) * 0.5; o.light = 0.8 + f * 0.3 + o.h * 0.06; o.rough = (f - 0.5) * 0.25; break; }
    case 'fabric': { const a = Math.sin((x + z) * Math.PI), b = Math.sin(y * Math.PI * 1.6), f = noise(x * 0.2, y * 0.2, z * 0.2, s); o.h = a * b > 0 ? Math.abs(a) : Math.abs(b); o.light = 0.8 + o.h * 0.2 + f * 0.1; o.two = a * b > 0 ? 0.15 : 0; break; }
    case 'wood': { const w = fbm(x * 0.6, y * 0.12, z * 0.6, s, 3), r = Math.sin((Math.hypot(x, z) * 2.2 + w * 5) * Math.PI), g = noise(x * 9, y * 0.8, z * 9, s + 3); o.two = step(-0.2, 0.9, r) * 0.75; o.h = 0.6 - o.two * 0.4 + g * 0.35; o.light = 0.86 + g * 0.2; o.rough = (g - 0.5) * 0.2; break; }
    case 'stone': { const f = fbm(x, y, z, s, 5); worley(x * 0.8, y * 0.8, z * 0.8, s + 4); o.h = f * 0.8 + step(0, 0.12, cells[1]! - cells[0]!) * 0.3; o.two = step(0.42, 0.7, f) * 0.6; o.light = 0.72 + f * 0.45 + (cells[2]! - 0.5) * 0.12; break; }
    case 'concrete': { const f = fbm(x, y, z, s, 5), p = noise(x * 7, y * 7, z * 7, s + 6); o.h = f * 0.4 - step(0.78, 0.86, p) * 0.7 + 0.5; o.light = 0.84 + f * 0.28; o.two = step(0.55, 0.8, f) * 0.3; break; }
    case 'plastic': o.h = noise(x, y, z, s) * 0.4; break;
    case 'glass': o.h = fbm(x, y, z, s, 2); break;
    case 'rubber': { const f = fbm(x, y, z, s, 2); o.h = f; o.light = 0.92 + f * 0.12; break; }
    case 'organic': { const w = fbm(x * 0.5, y * 0.5, z * 0.5, s, 3) * 2; worley(x + w, y + w, z, s + 1); o.h = 1 - cells[0]!; o.two = step(0.35, 0.8, cells[0]!); o.light = 0.75 + (1 - cells[0]!) * 0.35; o.rough = -0.25 * (1 - cells[0]!); break; }
  }
}
export const toLinear = (v: number) => v ** 2.2, toScreen = (v: number) => 255 * sat(v) ** (1 / 2.2);
export const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255].map((v) => toLinear(v / 255)) as [number, number, number]; };

/** How sharp the shape is at each vertex: above 0 at edges, below 0 in hollows. */
export function curvature(m: Mesh): Float32Array {
  const { of, count, at } = placesOf(m), n = placeNormals(m), sum = new Float32Array(count), k = new Float32Array(count);
  for (let f = 0; f < faceCount(m); f++) for (let q = 0; q < 3; q++) for (const w of [1, 2]) {
    const a = of[m.index[f * 3 + q]!]!, b = of[m.index[f * 3 + (q + w) % 3]!]!, d = [0, 1, 2].map((i) => at[b * 3 + i]! - at[a * 3 + i]!), l = Math.hypot(...d);
    if (l < 1e-9) continue;
    sum[a]! -= (d[0]! * n[a * 3]! + d[1]! * n[a * 3 + 1]! + d[2]! * n[a * 3 + 2]!) / l; k[a]!++;
  }
  return Float32Array.from({ length: pointCount(m) }, (_, i) => sum[of[i]!]! / (k[of[i]!] || 1));
}

export type Baked = { size: number; base: Uint8ClampedArray; normal: Uint8ClampedArray; orm: Uint8ClampedArray; height: Uint8ClampedArray; texels: number };
export type BakeInput = {
  /** uv must be an atlas, 0 to 1, without overlaps. */
  mesh: Mesh; size: number; paint: Paint;
  /** 0 (dark) to 1 at each vertex. */
  shade?: Float32Array;
  /** Pictures already on the model: what they show stays under the wear. Same size as `size`. */
  under?: { base?: Uint8ClampedArray; normal?: Uint8ClampedArray; orm?: Uint8ClampedArray; height?: Uint8ClampedArray };
  /** Repaint only these triangles. Needs `under`. */
  faces?: number[];
  /** Vertex colours tint the paint. */
  tint?: boolean;
};
/** Base colour, normal, occlusion-roughness-metal and height for one mesh. */
export function bake(input: BakeInput, progress: (share: number) => void = () => {}): Baked {
  const { mesh: m, size, paint: p, shade, under } = input, only = input.faces && new Set(input.faces);
  if (!m.uv || !m.normal) throw new Error('Unwrap the model first');
  const n = size * size, base = new Uint8ClampedArray(n * 4), normal = new Uint8ClampedArray(n * 4), orm = new Uint8ClampedArray(n * 4), height = new Uint8ClampedArray(n * 4), done = new Uint8Array(n);
  if (under) for (const [to, from] of [[base, under.base], [normal, under.normal], [orm, under.orm], [height, under.height]] as const) if (from) to.set(from);
  const kept = !!(under?.base && !only), one = rgb(p.color), two = p.second ? rgb(p.second) : one.map((v) => v * 0.45) as typeof one, curve = curvature(m), w = p.wear, s = p.seed | 0, k = p.scale;
  const rust = rgb('#7a3a18'), dirt = rgb('#3a2f22'), bare = p.metal > 0.5 ? rgb('#d6d3cc') : one.map((v) => Math.min(1, v * 1.8 + 0.08)) as typeof one;
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < m.position.length; i += 3) { lo = Math.min(lo, m.position[i]!); hi = Math.max(hi, m.position[i]!); }
  const tall = Math.max(1e-6, hi - lo);
  /** The height of the surface at a place: pattern, then damage. */
  const depth = (x: number, y: number, z: number): number => {
    let h = 0;
    if (!kept) { look(p.surface, x * k, y * k, z * k, s); h = o.h * p.bump; }
    if (w.scratches) h -= scratch(x, y, z) * w.scratches * 0.6;
    if (w.cracks) h -= crack(x, y, z) * w.cracks;
    if (w.rust) h += step(0.62 - w.rust * 0.35, 0.8, fbm(x * 6, y * 6, z * 6, s + 41, 4)) * fbm(x * 60, y * 60, z * 60, s + 43, 2) * 0.35;
    return h;
  };
  const scratch = (x: number, y: number, z: number) => { let v = 0; for (let i = 0; i < 3; i++) { const a = i * 1.1 + 0.4, u = (x + z) * Math.cos(a) + y * Math.sin(a), t = (x - z) * Math.cos(a) - y * Math.sin(a) + noise(u * 2, i, 0, s + 50) * 0.08, line = Math.abs(noise(t * 55, u * 1.3, i * 9, s + 51 + i) - 0.5); v = Math.max(v, (1 - step(0.004, 0.028, line)) * step(0.45, 0.65, noise(u * 3, t * 5, i, s + 60))); } return v; };
  const crack = (x: number, y: number, z: number) => { const j = fbm(x * 5, y * 5, z * 5, s + 71, 2) * 0.5; worley(x * 4 + j, y * 4 + j, z * 4 + j, s + 70); return (1 - step(0.01, 0.055, cells[1]! - cells[0]!)) * step(0.3, 0.55, noise(x * 2, y * 2, z * 2, s + 72)); };
  let texels = 0;
  const total = faceCount(m), v = (a: ArrayLike<number>, i: number, q: number, wide = 3) => a[i * wide + q]!;
  for (let f = 0; f < total; f++) {
    if (!(f & 511)) progress(f / total);
    if (only && !only.has(f)) continue;
    const [a, b, c] = [m.index[f * 3]!, m.index[f * 3 + 1]!, m.index[f * 3 + 2]!];
    const ax = v(m.uv, a, 0, 2) * size, ay = v(m.uv, a, 1, 2) * size, bx = v(m.uv, b, 0, 2) * size, by = v(m.uv, b, 1, 2) * size, cx = v(m.uv, c, 0, 2) * size, cy = v(m.uv, c, 1, 2) * size;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-9) continue;
    // which way the picture's right and up run over the model
    const e1 = [0, 1, 2].map((q) => v(m.position, b, q) - v(m.position, a, q)), e2 = [0, 1, 2].map((q) => v(m.position, c, q) - v(m.position, a, q)), r = 1 / area;
    const T = [0, 1, 2].map((q) => (e1[q]! * (cy - ay) - e2[q]! * (by - ay)) * r), B = [0, 1, 2].map((q) => (e2[q]! * (bx - ax) - e1[q]! * (cx - ax)) * r);
    const texel = Math.max(1e-5, Math.hypot(...T)); // metres to a texel
    for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy) - 0.5)); y <= Math.min(size - 1, Math.ceil(Math.max(ay, by, cy) - 0.5)); y++) for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 0.5)); x <= Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx) - 0.5)); x++) {
      let u1 = ((x + 0.5 - ax) * (cy - ay) - (cx - ax) * (y + 0.5 - ay)) * r, u2 = ((bx - ax) * (y + 0.5 - ay) - (x + 0.5 - ax) * (by - ay)) * r;
      const out = Math.min(u1, u2, 1 - u1 - u2), at = x + y * size;
      if (out < 0 && (done[at] === 1 || out < -0.5 / Math.sqrt(Math.abs(area)) - 0.02)) continue; // a little over the edge, unless a face is there
      done[at] = out >= 0 ? 1 : 2; texels++;
      u1 = sat(u1); u2 = Math.min(sat(u2), 1 - u1);
      const u0 = 1 - u1 - u2, lerp = (arr: ArrayLike<number>, q: number, wide = 3) => arr[a * wide + q]! * u0 + arr[b * wide + q]! * u1 + arr[c * wide + q]! * u2;
      const X = lerp(m.position, 0), Y = lerp(m.position, 1), Z = lerp(m.position, 2), cu = lerp(curve, 0, 1), ao = shade ? lerp(shade, 0, 1) : sat(1 + Math.min(0, cu) * 1.4), i = at * 4;
      const h = depth(X, Y, Z), eps = Math.max(texel, 0.0004), slope = 0.02;
      const dT = [0, 1, 2].map((q) => T[q]! / texel), lb = Math.hypot(...B) || 1, dB = [0, 1, 2].map((q) => B[q]! / lb);
      const nx = (depth(X + dT[0]! * eps, Y + dT[1]! * eps, Z + dT[2]! * eps) - h) * slope / eps * -1, ny = (depth(X + dB[0]! * eps, Y + dB[1]! * eps, Z + dB[2]! * eps) - h) * slope / eps * -1;
      let R: number, G: number, Bl: number, rough: number, metal: number;
      if (kept) { R = toLinear(base[i]! / 255); G = toLinear(base[i + 1]! / 255); Bl = toLinear(base[i + 2]! / 255); rough = under?.orm ? orm[i + 1]! / 255 : p.rough; metal = under?.orm ? orm[i + 2]! / 255 : p.metal; } else {
        look(p.surface, X * k, Y * k, Z * k, s);
        const t = o.two, g = o.light; R = mix(one[0], two[0], t) * g; G = mix(one[1], two[1], t) * g; Bl = mix(one[2], two[2], t) * g;
        if (input.tint && m.color) { R *= lerp(m.color, 0); G *= lerp(m.color, 1); Bl *= lerp(m.color, 2); }
        rough = p.rough + o.rough; metal = p.metal;
      }
      const cover = (c3: readonly number[], t: number) => { R = mix(R, c3[0]!, t); G = mix(G, c3[1]!, t); Bl = mix(Bl, c3[2]!, t); };
      const cloud = fbm(X * 7, Y * 7, Z * 7, s + 31, 4), low = 1 - sat((Y - lo) / tall);
      if (w.fading) { const t = w.fading * (0.35 + 0.65 * step(0.35, 0.7, cloud)), grey = R * 0.3 + G * 0.59 + Bl * 0.11; cover([mix(grey, 0.6, 0.25), mix(grey, 0.6, 0.25), mix(grey, 0.58, 0.25)], t * 0.7); rough += t * 0.15; }
      if (w.spots) cover([R * 0.55, G * 0.55, Bl * 0.55], step(0.62, 0.72, noise(X * 28, Y * 28, Z * 28, s + 33)) * w.spots);
      if (w.edges) { const t = step(0.62 - w.edges * 0.5, 0.75 - w.edges * 0.3, cu * 1.6 + cloud * 0.45); cover(bare, t); metal = mix(metal, p.metal > 0.5 ? 1 : metal, t); rough = mix(rough, p.metal > 0.5 ? 0.3 : rough * 0.8, t); }
      if (w.scratches) { const t = scratch(X, Y, Z) * w.scratches; cover(bare, t * 0.7); rough = mix(rough, 0.35, t * 0.5); }
      if (w.rust) { const t = step(0.62 - w.rust * 0.35, 0.8 - w.rust * 0.2, cloud + (1 - ao) * 0.25 + low * 0.08), g = noise(X * 90, Y * 90, Z * 90, s + 45); cover(rust.map((q) => q * (0.6 + g * 0.9)), t); metal = mix(metal, 0.05, t); rough = mix(rough, 0.95, t); }
      if (w.water) { const run = step(0.5, 0.75, noise(X * 14, Y * 1.1, Z * 14, s + 35)) * w.water; cover([R * 0.55, G * 0.58, Bl * 0.6], run * 0.7); rough = mix(rough, 0.35, run * 0.4); }
      if (w.cracks) cover([R * 0.12, G * 0.12, Bl * 0.12], crack(X, Y, Z) * w.cracks);
      if (w.dirt) { const t = sat(w.dirt * (step(0.35, 0.75, cloud * 0.6 + (1 - ao) * 0.7 + low * 0.35 - Math.max(0, cu) * 0.5))); cover(dirt, t * 0.85); rough = mix(rough, 0.95, t); metal = mix(metal, 0, t * 0.8); }
      base[i] = toScreen(R); base[i + 1] = toScreen(G); base[i + 2] = toScreen(Bl); base[i + 3] = kept || only ? base[i + 3] || 255 : 255;
      let px = nx, py = -ny; // glTF counts up the picture as positive
      if (kept && under?.normal) { px += normal[i]! / 127.5 - 1; py += normal[i + 1]! / 127.5 - 1; }
      const l = Math.hypot(px, py, 1); normal[i] = (px / l * 0.5 + 0.5) * 255; normal[i + 1] = (py / l * 0.5 + 0.5) * 255; normal[i + 2] = (1 / l * 0.5 + 0.5) * 255; normal[i + 3] = 255;
      orm[i] = ao * 255; orm[i + 1] = Math.max(0.03, sat(rough)) * 255; orm[i + 2] = sat(metal) * 255; orm[i + 3] = 255;
      height[i] = height[i + 1] = height[i + 2] = sat(0.5 + h * 0.4) * 255; height[i + 3] = 255;
    }
  }
  if (!only) spread([base, normal, orm, height], done, size, Math.max(2, size >> 7));
  progress(1);
  return { size, base, normal, orm, height, texels };
}
/** Colours run over the edges of each island, so smaller versions of the picture show no seams. */
function spread(maps: Uint8ClampedArray[], done: Uint8Array, size: number, times: number): void {
  let edge: number[] = [];
  for (let i = 0; i < done.length; i++) if (done[i]) edge.push(i);
  for (let go = 0; go < times && edge.length; go++) {
    const next: number[] = [];
    for (const i of edge) { const x = i % size, y = (i / size) | 0; for (const j of [x ? i - 1 : -1, x < size - 1 ? i + 1 : -1, y ? i - size : -1, y < size - 1 ? i + size : -1]) if (j >= 0 && !done[j]) { done[j] = 3; for (const m of maps) for (let q = 0; q < 4; q++) m[j * 4 + q] = m[i * 4 + q]!; next.push(j); } }
    edge = next;
  }
}
