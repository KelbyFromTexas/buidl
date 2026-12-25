// Lifelike trees, bushes, ferns, rocks and dead wood, grown from code. Every kind has a few shapes, each in a full and
// a light version. All plants of a shape are drawn together; which version a plant gets follows from its distance.
import { describe } from './materials.js';
import { hash, noise } from './industrial-surfaces.js';

const TAU = Math.PI * 2, LEAF = 256, SHAPES = 3, MOST = 6000, MOVE = 3, NEAR = { low: 14, balanced: 26, high: 40 };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function dice(seed) { let s = (Math.imul(seed + 1, 2654435761) ^ 0x5bd1e995) >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---- vectors as arrays ----
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const beside = (d) => { const s = unit(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])); return [s, cross(d, s)]; };
/** Bends a direction away by an angle, towards a side. */
const lean = (d, angle, round) => { const [s, t] = beside(d), c = Math.cos(round), q = Math.sin(round), k = Math.sin(angle); return unit(add(add([d[0] * Math.cos(angle), d[1] * Math.cos(angle), d[2] * Math.cos(angle)], s, c * k), t, q * k)); };

function part() { return { p: [], n: [], u: [], c: [], i: [] }; }
/** A tapering round piece along points [x, y, z, radius]. */
function tube(g, points, sides, tint = [1, 1, 1], closed = false) {
  let along = 0, [s, t] = beside(unit(add(points[1], points[0], -1)));
  const first = g.p.length / 3, wide = Math.max(1, Math.round(TAU * points[0][3]));
  points.forEach((q, k) => {
    const d = unit(add(points[Math.min(k + 1, points.length - 1)], points[Math.max(k - 1, 0)], -1));
    s = unit(add(s, d, -(s[0] * d[0] + s[1] * d[1] + s[2] * d[2]))); t = cross(d, s);
    if (k) along += Math.hypot(...add(q, points[k - 1], -1).slice(0, 3));
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * TAU, n = add([s[0] * Math.cos(a), s[1] * Math.cos(a), s[2] * Math.cos(a)], t, Math.sin(a));
      g.p.push(...add(q, n, q[3])); g.n.push(...n); g.u.push((j / sides) * wide, along); g.c.push(...tint);
      if (k && j) { const b = first + k * (sides + 1) + j, e = b - sides - 1; g.i.push(e - 1, b, b - 1, e - 1, e, b); }
    }
  });
  if (closed) for (const end of [0, points.length - 1]) {
    const q = points[end], d = unit(add(points[end ? end - 1 : 1], q, -1)).map((v) => -v), b = g.p.length / 3, r = first + end * (sides + 1);
    g.p.push(q[0], q[1], q[2]); g.n.push(...d); g.u.push(0, 0); g.c.push(1.5, 1.35, 1.1);
    for (let j = 0; j <= sides; j++) { g.p.push(...g.p.slice((r + j) * 3, (r + j) * 3 + 3)); g.n.push(...d); g.u.push(0.2 * Math.cos((j / sides) * TAU), 0.2 * Math.sin((j / sides) * TAU)); g.c.push(1.5, 1.35, 1.1); if (j) g.i.push(...(end ? [b, b + j, b + j + 1] : [b, b + j + 1, b + j])); }
  }
}
/** A leafy card: from its foot along `d`, lit as part of a crown and not as a flat thing. */
function card(g, foot, d, side, long, wide, middle, tint, droop = 0) {
  const parts = droop ? 3 : 1, b = g.p.length / 3;
  for (let k = 0; k <= parts; k++) {
    const f = k / parts, at = add(add(foot, d, long * f), [0, -1, 0], droop * long * f * f);
    for (const e of [-1, 1]) {
      const q = add(at, side, (e * wide) / 2), away = unit(add(q, middle, -1));
      g.p.push(...q); g.n.push(...unit([away[0], away[1] + 0.55, away[2]])); g.u.push((e + 1) / 2, f); g.c.push(...tint);
    }
    if (k) { const i = b + k * 2; g.i.push(i - 2, i - 1, i + 1, i - 2, i + 1, i); }
  }
}

// ---- pictures of leaves ----
const LEAVES = {
  broad: (r, put) => { for (let i = 0; i < 9; i++) { const y = 0.05 + 0.78 * (i / 9), side = i % 2 ? 1 : -1, a = side * (1 - 0.5 * (i / 9)), long = 0.4 - 0.2 * (i / 9); put(0.5, y, a, long, 0.01, 0.42); for (let k = 0; k < 9; k++) { const f = 0.12 + (0.88 * k) / 8, e = k % 2 ? 1 : -1; put(0.5 + Math.sin(a) * long * f, y + Math.cos(a) * long * f, a + e * (0.9 - 0.4 * f) + (r() - 0.5) * 0.6, 0.12 + 0.05 * r(), 0.062, 0.66 + 0.5 * r()); } } put(0.5, 0, 0, 0.92, 0.012, 0.45); },
  small: (r, put) => { for (let i = 0; i < 44; i++) { const y = 0.05 + 0.86 * (i / 44), side = i % 2 ? 1 : -1; put(0.5 + side * r() * 0.22, y, side * 1.1 + (r() - 0.5) * 1.4, 0.13 + 0.06 * r(), 0.075, 0.7 + 0.45 * r()); } put(0.5, 0, 0, 0.92, 0.01, 0.4); },
  needles: (r, put) => { for (let i = 0; i < 15; i++) { const y = 0.02 + 0.82 * (i / 15), long = 0.44 * (1 - 0.72 * (i / 15)) + 0.05; for (const s of [-1, 1]) { const a = s * (1.02 + 0.12 * r()); for (let k = 0; k < 13; k++) { const f = k / 13; put(0.5 + Math.sin(a) * long * f, y + Math.cos(a) * long * f, a + (k % 2 ? 0.75 : -0.75), 0.075 * (1.2 - 0.5 * f), 0.017, 0.62 + 0.5 * r()); } put(0.5, y, a, long, 0.012, 0.42); } } put(0.5, 0, 0, 0.97, 0.018, 0.4); },
  fern: (r, put) => { for (let i = 0; i < 26; i++) { const f = i / 26, long = 0.46 * Math.sin(Math.PI * (0.18 + 0.8 * f)) + 0.02; for (const s of [-1, 1]) { const a = s * 1.25; put(0.5, 0.03 + 0.92 * f, a, long, 0.032, 0.72 + 0.3 * r()); } } put(0.5, 0, 0, 0.98, 0.012, 0.5); },
};
const GREENS = { broad: [88, 112, 42], small: [118, 134, 58], needles: [66, 92, 50], fern: [88, 124, 48] };
function leafPicture(T, kind) {
  const [R, G, B] = GREENS[kind], data = new Uint8Array(LEAF * LEAF * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = R * 0.8; data[i + 1] = G * 0.8; data[i + 2] = B * 0.8; } // no dark rim where a card is seen through
  // foot, angle from upright, length, width, brightness
  LEAVES[kind](dice(7), (x, y, a, long, wide, bright) => {
    const dx = Math.sin(a), dy = Math.cos(a), n = Math.ceil(long * LEAF);
    const reach = Math.ceil((wide * LEAF) / 2) + 1, cx = x * LEAF, cy = y * LEAF;
    const [x0, x1, y0, y1] = [Math.min(cx, cx + dx * n) - reach, Math.max(cx, cx + dx * n) + reach, Math.min(cy, cy + dy * n) - reach, Math.max(cy, cy + dy * n) + reach].map((v, i) => clamp(i % 2 ? Math.ceil(v) : Math.floor(v), 0, LEAF - 1));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const f = ((i - cx) * dx + (j - cy) * dy) / n, off = Math.abs((i - cx) * dy - (j - cy) * dx);
      if (f < 0 || f > 1 || off > (wide * LEAF * 0.5) * Math.pow(Math.sin(Math.PI * Math.min(1, 0.06 + f * 0.94)), 0.75) + 0.35) continue;
      const k = (j * LEAF + i) * 4, vein = wide > 0.05 && (off < 0.8 || (f * n * 0.17 + off * 0.12) % 1 < 0.12) ? 1.16 : 1, l = bright * vein * (0.84 + 0.24 * f);
      data[k] = clamp(R * l * 1.04, 0, 255); data[k + 1] = clamp(G * l, 0, 255); data[k + 2] = clamp(B * l, 0, 255); data[k + 3] = 255;
    }
  });
  // smaller sizes keep as much leaf as the full one, or crowns would thin out with distance
  const share = (d) => { let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] >= 128) n++; return n / (d.length / 4); }, want = share(data), sizes = [{ data, width: LEAF, height: LEAF }];
  for (let from = data, size = LEAF / 2; size >= 1; size /= 2) {
    const to = new Uint8Array(size * size * 4);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) for (let c = 0; c < 4; c++) { const at = (x, y) => from[((j * 2 + y) * size * 2 + i * 2 + x) * 4 + c]; to[(j * size + i) * 4 + c] = (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4; }
    from = to.slice();
    const alphas = []; for (let i = 3; i < to.length; i += 4) alphas.push(to[i]);
    alphas.sort((a, b) => b - a); const edge = Math.max(8, alphas[Math.min(alphas.length - 1, Math.floor(alphas.length * want))]);
    for (let i = 3; i < to.length; i += 4) to[i] = clamp((to[i] * 128) / edge, 0, 255);
    sizes.push({ data: to, width: size, height: size });
  }
  const t = new T.DataTexture(data, LEAF, LEAF); t.mipmaps = sizes; t.generateMipmaps = false; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.anisotropy = 4; t.colorSpace = T.SRGBColorSpace; t.name = 'leaves: ' + kind; t.needsUpdate = true;
  return t;
}

// ---- how things grow: (chance, light version) -> { wood, leaves } ----
function broadleaf({ high, trunk, bare, spread, leaf, tint, wide, bend }) {
  return (r, light) => {
    const wood = part(), leaves = part(), tips = [], h = high * (0.88 + 0.24 * r()), middle = [0, h * 0.66, 0];
    const grow = (from, d, long, radius, depth) => {
      const n = depth ? 3 : 5, points = [[...from, radius]]; let at = from, dir = d;
      for (let i = 1; i <= n; i++) { dir = unit(add(lean(dir, bend * r(), r() * TAU), [0, 1, 0], depth ? 0.1 : 0.05)); at = add(at, dir, long / n); points.push([...at, radius * (1 - (0.5 * i) / n)]); if (depth >= 2 || (depth === 1 && i === n)) tips.push([at, dir]); }
      if (!depth) points.unshift([from[0], from[1] - 0.4, from[2], radius * 1.6]), points[1][3] = radius * 1.12;
      if (!light || depth < 1) tube(wood, points, light ? 5 : depth ? (depth > 1 ? 4 : 6) : 9);
      if (depth === 3) return;
      const kids = depth === 0 ? 7 : depth === 1 ? 4 : 2, turn = r() * TAU;
      for (let i = 0; i < kids; i++) { const f = depth === 0 ? 0.34 + (0.66 * i) / (kids - 1) : 0.4 + (0.6 * i) / (kids - 1), k = clamp(f * n, 0, n), a = points[Math.min(points.length - 1, Math.floor(k) + (depth ? 0 : 1))], b = points[Math.min(points.length - 1, Math.floor(k) + (depth ? 1 : 2))], q = k % 1; grow([0, 1, 2].map((c) => a[c] + (b[c] - a[c]) * q), lean(dir, (spread + 0.3 * r()) * (depth === 0 ? 1.15 - 0.5 * f : 0.8), turn + i * 2.4), long * (depth === 0 ? 0.62 - 0.22 * f : 0.6), a[3] * 0.55, depth + 1); }
    };
    grow([0, 0, 0], lean([0, 1, 0], 0.05, r() * TAU), h * 0.78, trunk, 0);
    if (!bare) tips.forEach(([at, d], i) => { // each version throws the same dice
      const a = [r(), r(), r(), r(), r()], out = unit(add(add(d, unit(add(at, middle, -1)), 0.7), [a[0] - 0.5, a[1] - 0.4, a[2] - 0.5], 0.9)), side = beside(out)[0], deep = clamp(Math.hypot(...add(at, middle, -1)) / (h * 0.34), 0, 1), b = 0.62 + 0.42 * deep + 0.14 * (a[3] - 0.5);
      if (light && i % 4) return;
      const big = leaf * (0.8 + 0.5 * a[4]) * (light ? 1.95 : 1), s = unit(add(side, cross(out, side), (a[3] - 0.5) * 2));
      card(leaves, add(at, out, -big * 0.25), out, s, big, big * wide, middle, tint.map((c) => c * b));
      if (!light) card(leaves, add(at, out, -big * 0.3), lean(out, 0.9, a[2] * TAU), cross(out, s), big * 0.9, big * wide * 0.9, middle, tint.map((c) => c * b * 0.94)), card(leaves, at, lean(out, 1.1, a[3] * TAU + 2), s, big * 0.8, big * wide * 0.8, middle, tint.map((c) => c * b * 1.05));
    });
    return { wood, leaves, high: h, trunk };
  };
}
function conifer(r, light) {
  const wood = part(), leaves = part(), h = 11 * (0.85 + 0.35 * r()), trunk = 0.2, floors = light ? 13 : 19, tilt = (r() - 0.5) * 0.3;
  tube(wood, [[0, -0.4, 0, trunk * 1.5], [0, 0.2, 0, trunk], [tilt * 0.5, h * 0.5, 0, trunk * 0.6], [tilt, h, 0, 0.02]], light ? 5 : 8);
  for (let k = 0; k < floors; k++) {
    const f = k / (floors - 1), y = h * (0.12 + 0.86 * f), long = (0.3 * h * (1 - f) ** 0.85 + 0.35) * (0.85 + 0.3 * r()), n = light ? 6 : 8, turn = r() * TAU;
    for (let i = 0; i < n; i++) { const a = turn + (i / n) * TAU + 0.35 * r(), up = 0.1 + 0.75 * f * f + 0.15 * (r() - 0.5), d = unit([Math.cos(a), up, Math.sin(a)]), s = unit(add(cross(d, [0, 1, 0]), [0, 1, 0], light ? (i % 2 ? 0.9 : -0.9) : 0.15)), b = 0.74 + 0.4 * r(), l = long * (0.8 + 0.35 * r()), foot = [tilt * f, y, 0]; card(leaves, foot, d, s, l, l * (light ? 1 : 0.8), [0, y - long * 0.7, 0], [b, b, b], 0.12 + 0.24 * (1 - f)); if (!light && l > 0.6) card(leaves, add(foot, d, l * 0.12), lean(d, 0.12, r() * TAU), unit(add(s, [0, 1, 0], i % 2 ? 1.1 : -1.1)), l * 0.85, l * 0.6, [0, y - long * 0.7, 0], [b * 0.85, b * 0.85, b * 0.85], 0.2); }
  }
  card(leaves, [tilt, h * 0.93, 0], [0, 1, 0], [1, 0, 0], 0.9, 0.5, [0, h * 0.8, 0], [1, 1, 1]);
  return { wood, leaves, high: h, trunk };
}
function shrub(r, light) {
  const wood = part(), leaves = part(), high = 1.1 + 0.5 * r(), middle = [0, high * 0.3, 0];
  for (let i = 0; i < 26; i++) { const a = r() * TAU, up = 0.25 + 1.2 * r(), d = unit([Math.cos(a), up, Math.sin(a)]), l = high * (0.45 + 0.35 * r()), at = add([0, 0.02, 0], d, l * 0.55), b = 0.72 + 0.4 * r(), t = r(); if (!light && i % 3 === 0) tube(wood, [[0, -0.05, 0, 0.025], [...at, 0.01]], 4); if (light && i % 3) continue; const s = light ? 1.6 : 1; card(leaves, at, d, unit(add(beside(d)[0], beside(d)[1], t * 2 - 1)), l * s, l * 0.9 * s, middle, [b, b, b], 0.15); if (!light) card(leaves, add(at, d, -l * 0.2), lean(d, 0.8, t * TAU), beside(d)[1], l * 0.9, l * 0.8, middle, [b * 0.85, b * 0.85, b * 0.85], 0.1); }
  return { wood, leaves, high };
}
function fern(r, light) {
  const leaves = part(), n = light ? 5 : 10, turn = r() * TAU;
  for (let i = 0; i < 10; i++) { const a = turn + (i / 10) * TAU + 0.4 * r(), d = unit([Math.cos(a), 0.75 + 0.7 * r(), Math.sin(a)]), l = 0.6 + 0.35 * r(), b = 0.8 + 0.3 * r(); if (i < n * 2 && (!light || i % 2 === 0)) card(leaves, [0, 0, 0], d, unit(cross(d, [0, 1, 0])), l, l * (light ? 0.55 : 0.4), [0, -0.3, 0], [b, b, b], 0.75); }
  return { wood: null, leaves, high: 0.7 };
}
/** A stone: a ball pushed about by noise, cut flat in places, with moss on top. */
function stone(size, squat, cuts) {
  return (r, light, T) => {
    const g = part(), ball = new T.IcosahedronGeometry(1, light ? 3 : 9), p = ball.attributes.position, seed = Math.floor(r() * 1000), planes = Array.from({ length: cuts }, () => [unit([r() - 0.5, r() * 0.9 - 0.25, r() - 0.5]), 0.62 + 0.25 * r()]), s = size * (0.8 + 0.4 * r()), made = new Map(), spots = [];
    const soft = (x, y, z) => (noise(x * 0.13 + 0.5, y * 0.13 + 0.5, 11, 11, seed) + noise(y * 0.13 + 0.5, z * 0.13 + 0.5, 11, 11, seed + 1) + noise(z * 0.13 + 0.5, x * 0.13 + 0.5, 11, 11, seed + 2)) / 3 - 0.5;
    for (let i = 0; i < p.count; i++) {
      let v = unit([p.getX(i), p.getY(i), p.getZ(i)]); const id = v.map((c) => c.toFixed(4)).join();
      if (!made.has(id)) {
        const k = 1 + 0.75 * soft(...v) + 0.3 * soft(...v.map((c) => c * 2.7)) + 0.12 * soft(...v.map((c) => c * 7)); v = v.map((c) => c * k);
        for (const [n, d] of planes) { const over = v[0] * n[0] + v[1] * n[1] + v[2] * n[2] - d; if (over > 0) v = add(v, n, -over * 0.88); }
        made.set(id, spots.length); spots.push({ at: [v[0] * s, v[1] * s * squat + s * squat * 0.45, v[2] * s * 0.85], n: [0, 0, 0] });
      }
      g.i.push(made.get(id));
    }
    const faces = g.i; g.i = [];
    const normals = []; for (let i = 0; i < faces.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => spots[faces[i + k]]), n = cross(add(b.at, a.at, -1), add(c.at, a.at, -1)); normals.push(n); for (const q of [a, b, c]) q.n = add(q.n, n); }
    for (let i = 0; i < faces.length; i++) { // the picture is laid on from the side a face looks to
      const q = spots[faces[i]], f = normals[Math.floor(i / 3)], n = unit(q.n), m = f.map(Math.abs), [x, y, z] = q.at, moss = clamp((n[1] - 0.45) * 2.2 + 1.6 * soft(x, y, z), 0, 1) * 0.7;
      g.p.push(x, y, z); g.n.push(...n); g.u.push(...(m[1] > m[0] && m[1] > m[2] ? [x, z] : m[0] > m[2] ? [z, y] : [x, y])); g.c.push(1 - 0.42 * moss, 1 - 0.18 * moss, 1 - 0.62 * moss);
    }
    ball.dispose();
    return { wood: g, leaves: null, high: s * squat * 1.3, trunk: 0 };
  };
}
const log = (r, light) => { const g = part(), l = 2 + 2.2 * r(), t = 0.2 + 0.13 * r(), n = light ? 2 : 5; tube(g, Array.from({ length: n }, (_, i) => [(i / (n - 1) - 0.5) * l, t * 0.8 + 0.05 * Math.sin(i * 1.7), 0.06 * Math.sin(i * 2.1), t * (1 - 0.18 * (i / (n - 1)))]), light ? 6 : 12, [0.92, 0.94, 0.86], true); if (!light) tube(g, [[0.1 * l, t, 0, 0.07], [0.14 * l, t * 2.4, 0.25, 0.045]], 6, [1, 1, 1], true); return { wood: g, leaves: null, high: t * 2 }; };
const stump = (r, light) => { const g = part(), t = 0.28 + 0.12 * r(), h = 0.4 + 0.3 * r(); tube(g, [[0, -0.2, 0, t * 1.6], [0, 0.1, 0, t * 1.15], [0, h, 0, t]], light ? 7 : 14, [1, 1, 1], true); return { wood: g, leaves: null, high: h }; };

// solid: [half width, height] in metres of the grown size; sway: metres to the side per metre of height
const KINDS = {
  oak: { grow: broadleaf({ high: 9, trunk: 0.34, spread: 0.72, leaf: 1.35, wide: 1, bend: 0.3, tint: [1, 1, 1] }), leaves: 'broad', gap: 3.2, solid: [0.38, 3.5], sway: 0.006, tints: [0xffffff, 0xe8f0cc, 0xd8e6c0, 0xf6ecc4] },
  birch: { grow: broadleaf({ high: 10, trunk: 0.17, spread: 0.45, leaf: 1, wide: 1, bend: 0.2, tint: [1.08, 1.08, 1] }), leaves: 'small', gap: 2.2, solid: [0.22, 3.5], sway: 0.012, bark: 0xe9e5da, tints: [0xffffff, 0xf4f3cc, 0xe6f2d0] },
  pine: { grow: conifer, leaves: 'needles', gap: 2.4, solid: [0.26, 3.5], sway: 0.007, tints: [0xffffff, 0xdfeadd, 0xeef0d4, 0xcfe0dc] },
  deadTree: { grow: broadleaf({ high: 8, trunk: 0.26, bare: true, spread: 0.65, leaf: 0, wide: 0, bend: 0.42, tint: [1, 1, 1] }), gap: 2, solid: [0.3, 3.5], sway: 0.003, bark: 0xbdb6ac },
  bush: { grow: shrub, leaves: 'small', gap: 0.9, sway: 0.03, tints: [0xffffff, 0xd9e6c4, 0xf2eebc] },
  fern: { grow: fern, leaves: 'fern', gap: 0.5, sway: 0.05, tints: [0xffffff, 0xe2ecc8, 0xf0eab8] },
  rock: { grow: stone(0.55, 0.7, 5), gap: 0.7, solid: [0.42, 0.6], rock: true },
  boulder: { grow: stone(1.7, 0.85, 7), gap: 1.9, solid: [1.25, 2.1], rock: true },
  log: { grow: log, gap: 3 },
  stump: { grow: stump, gap: 0.6, solid: [0.32, 0.5] },
};
export const natureKinds = Object.freeze(Object.keys(KINDS));

export function createNatureKit(world) {
  const { THREE: T } = world, grown = new Map(), looks = new Map(), sets = new Set(), time = { value: 0 }, seen = new T.Vector3(Infinity, 0, 0);
  let tier = '';
  const geometry = (g) => {
    if (!g?.p.length) return null;
    const out = new T.BufferGeometry(); out.setAttribute('position', new T.Float32BufferAttribute(g.p, 3)); out.setAttribute('normal', new T.Float32BufferAttribute(g.n, 3)); out.setAttribute('uv', new T.Float32BufferAttribute(g.u, 2)); out.setAttribute('color', new T.Float32BufferAttribute(g.c, 3));
    if (g.i.length) out.setIndex(g.i); out.computeBoundingSphere(); out.computeBoundingBox(); return out;
  };
  const shape = (kind, n) => {
    const id = kind + n; let s = grown.get(id);
    if (!s) { const seed = natureKinds.indexOf(kind) * 97 + n * 31 + 5, [full, light] = [false, true].map((l) => { const g = KINDS[kind].grow(dice(seed), l, T); return { wood: geometry(g.wood), leaves: geometry(g.leaves), high: g.high }; }); grown.set(id, s = { full, light, high: full.high }); }
    return s;
  };
  function material(kind, what) {
    const K = KINDS[kind], id = what === 'leaves' ? `leaves ${K.leaves} ${K.sway}` : K.rock ? 'rock' : `bark ${K.bark ?? 0xffffff} ${K.sway ?? 0}`;
    if (looks.has(id)) return looks.get(id);
    let m;
    if (what === 'leaves') { m = new T.MeshStandardMaterial({ map: leafPicture(T, K.leaves), alphaTest: 0.5, side: T.DoubleSide, roughness: 0.78, vertexColors: true }); m.name = id; } else { m = world.surfaces.material(K.rock ? 'rock' : 'bark', { color: K.bark }); m.vertexColors = true; }
    if (K.sway) describe(m, 'sway', { time, amount: { value: K.sway }, upright: what === 'leaves' });
    looks.set(id, m); return m;
  }

  /** Spreads plants and stones over a piece of land. The same seed gives the same place on every device. */
  function scatter(o = {}) {
    const kinds = [o.kinds ?? o.kind ?? 'oak'].flat(), area = o.area ?? { x: 0, z: 0, r: 30 }, rand = dice(Number.isInteger(o.seed) ? o.seed : 1), [small, large] = o.scale === undefined ? [0.8, 1.2] : [o.scale].flat().length === 2 ? o.scale : [o.scale, o.scale].flat();
    for (const k of kinds) if (!Object.hasOwn(KINDS, k)) throw new RangeError(`Unknown plant or stone: ${k} (${natureKinds.join(', ')})`);
    if (!(small > 0 && large >= small && large <= 10)) throw new RangeError('Nature scale must be a size or [least, most], up to 10');
    const cx = area.x ?? 0, cz = area.z ?? 0, round = area.r !== undefined, land = round ? Math.PI * area.r ** 2 : area.w * area.d;
    if (![cx, cz, land].every(Number.isFinite) || land <= 0) throw new RangeError('Nature area must be {x, z, r} or {x, z, w, d}');
    const count = Math.round(clamp(o.count ?? land * (o.density ?? 0.02), 0, MOST)), avoid = [o.avoid ?? []].flat().map((a) => a.footprint ?? a), spots = [], cells = new Map(), cell = 4;
    const taken = (x, z, gap) => { const n = Math.ceil(gap / cell), i = Math.floor(x / cell), j = Math.floor(z / cell); for (let a = i - n; a <= i + n; a++) for (let b = j - n; b <= j + n; b++) for (const s of cells.get(a + ':' + b) ?? []) if (Math.hypot(s.x - x, s.z - z) < (gap + s.gap) / 2) return true; return false; };
    for (let tries = 0; tries < count * 6 && spots.length < count; tries++) {
      const kind = kinds[Math.floor(rand() * kinds.length)], a = rand() * TAU, d = Math.sqrt(rand()), q = rand(), x = round ? cx + Math.cos(a) * d * area.r : cx + (d * d - 0.5) * area.w, z = round ? cz + Math.sin(a) * d * area.r : cz + (q - 0.5) * area.d, scale = small + (large - small) * rand(), turn = rand() * TAU, n = Math.floor(rand() * SHAPES), tone = rand(), gap = (o.gap ?? KINDS[kind].gap) * scale;
      if (avoid.some((v) => (v.w !== undefined ? Math.abs(x - v.x) < v.w / 2 + gap / 2 && Math.abs(z - v.z) < v.d / 2 + gap / 2 : Math.hypot(x - v.x, z - v.z) < v.r + gap / 2)) || taken(x, z, gap)) continue;
      const y = world.groundAt(x, z); if (!Number.isFinite(y)) continue;
      const s = { kind, n, x, y, z, scale, turn, tone, gap }, id = Math.floor(x / cell) + ':' + Math.floor(z / cell);
      spots.push(s); cells.set(id, [...(cells.get(id) ?? []), s]);
    }
    const root = new T.Group(), groups = new Map(), solids = [], cube = new T.BoxGeometry(1, 1, 1), unseen = new T.MeshBasicMaterial({ visible: false }), hint = new T.Object3D(), tint = new T.Color();
    root.name = 'nature'; root.userData.scenery = true;
    for (const s of spots) { const id = s.kind + s.n; if (!groups.has(id)) groups.set(id, []); groups.get(id).push(s); }
    const drawn = [];
    for (const list of groups.values()) {
      const { kind, n } = list[0], K = KINDS[kind], made = shape(kind, n), box = new T.Box3();
      list.forEach((s) => {
        hint.position.set(s.x, s.y - 0.03, s.z); hint.rotation.set(0, s.turn, 0); hint.scale.setScalar(s.scale); hint.updateMatrix(); s.m = hint.matrix.clone();
        tint.setHex(K.tints ? K.tints[Math.floor(s.tone * K.tints.length)] : 0xffffff).multiplyScalar(0.88 + 0.2 * ((s.tone * 7) % 1)); s.tint = [tint.r, tint.g, tint.b];
        box.expandByPoint(hint.position); box.expandByPoint(tint.set(0) && new T.Vector3(s.x, s.y + made.high * s.scale, s.z));
        if (K.solid && o.solid !== false) { const m = new T.Mesh(cube, unseen), [w, h] = K.solid, tall = h * s.scale; m.name = 'nature solid'; m.visible = false; m.raycast = () => {}; m.userData.camera = !!K.rock; m.position.set(s.x, s.y + tall / 2 - 0.2, s.z); m.scale.set(w * 2 * s.scale, tall + 0.4, w * 2 * s.scale); root.add(m); solids.push(m); }
      });
      const ball = box.getBoundingSphere(new T.Sphere()); ball.radius += made.high * 1.2 * large;
      for (const level of ['full', 'light']) for (const what of ['wood', 'leaves']) {
        const g = made[level][what]; if (!g) continue;
        const m = new T.InstancedMesh(g, material(kind, what), list.length); m.name = `nature ${kind} ${level} ${what}`; m.instanceColor = new T.InstancedBufferAttribute(new Float32Array(list.length * 3).fill(1), 3); m.boundingSphere = ball; m.castShadow = m.receiveShadow = true; m.raycast = () => {}; root.add(m); drawn.push({ m, list, level, what, count: -1 });
      }
    }
    const set = { drawn, sort(eye, reach) {
      for (const d of drawn) {
        let k = 0, same = true; d.was ??= [];
        d.list.forEach((s, i) => { const near = Math.hypot(s.x - eye.x, s.z - eye.z) < reach * Math.max(1, s.gap / 2.5); if (near !== (d.level === 'full')) return; if (d.was[k] !== i) { d.was[k] = i; same = false; d.m.setMatrixAt(k, s.m); if (d.what === 'leaves' || KINDS[s.kind].rock) d.m.instanceColor.setXYZ(k, ...s.tint); } k++; });
        if (!same) d.m.instanceMatrix.needsUpdate = d.m.instanceColor.needsUpdate = true;
        d.m.count = k; d.m.visible = k > 0; d.was.length = k;
      }
    } };
    sets.add(set); set.sort(Number.isFinite(seen.x) ? seen : world.camera.position, NEAR[world.graphics?.tier] ?? NEAR.balanced);
    let gone = false;
    const release = () => { if (gone) return; gone = true; sets.delete(set); for (const m of solids) world.removeSolid(m); for (const d of drawn) d.m.dispose(); cube.dispose(); unseen.dispose(); };
    root.addEventListener('removed', release); world.add(root);
    for (const m of solids) world.addSolid(m);
    const triangles = (level) => drawn.filter((d) => d.level === level).reduce((n, d) => n + ((d.m.geometry.index?.count ?? d.m.geometry.attributes.position.count) / 3) * d.list.length, 0);
    return Object.freeze({ root, count: spots.length, spots: Object.freeze(spots.map((s) => Object.freeze({ kind: s.kind, x: s.x, y: s.y, z: s.z, scale: s.scale }))), stats: Object.freeze({ draws: drawn.length, solids: solids.length, full: triangles('full'), light: triangles('light') }), remove: () => { if (!gone) { world.remove(root); release(); } } });
  }
  return Object.freeze({
    kinds: natureKinds, scatter,
    /** Before each picture: the wind, and which plants are near enough for their full version. */
    update(camera) {
      if (!sets.size) return;
      time.value = world.graphics?.reducedMotion ? 0 : world.time;
      const e = camera.matrixWorld.elements, now = world.graphics?.tier ?? 'balanced';
      if (now === tier && Math.hypot(e[12] - seen.x, e[14] - seen.z) < MOVE) return;
      tier = now; seen.set(e[12], e[13], e[14]);
      for (const s of sets) s.sort(seen, NEAR[now] ?? NEAR.balanced);
    },
    dispose() { for (const s of grown.values()) for (const l of [s.full, s.light]) { l.wood?.dispose(); l.leaves?.dispose(); } for (const m of looks.values()) { if (m.alphaTest) m.map.dispose(); m.dispose(); } grown.clear(); looks.clear(); sets.clear(); },
  });
}
