// Pump Engine Forge: solid models from a recipe, skeletons for them, and movements for any skeleton.
//   const wolf = world.forge(recipe, { at: [3, 4] })     a connected, skinned, animated mesh made in the game
//   world.forgeEntity({ model: '<library id>', kind: 'enemy', ... })   a model that does something
// The Forge studio (web/src/forge) uses the same functions, so what it shows is what a game gets.
// A recipe is parts made of blended shapes; each part becomes one closed mesh, never a pile of primitives.
// No DOM needed: runs in Node tests too. Models face +z like every glTF file; +x is their own left.
const TAU = Math.PI * 2, RAD = Math.PI / 180;
const num = (v, or, lo = -1e4, hi = 1e4) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);
const vec = (v, or = [0, 0, 0]) => (Array.isArray(v) ? or.map((d, i) => num(v[i], d)) : [...or]);
const word = (v, or = '') => (typeof v === 'string' ? v.replace(/[^\w .-]/g, '').trim().slice(0, 40) : '') || or;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------- recipes
export const SHAPES = ['ball', 'limb', 'tube', 'box', 'cylinder', 'torus', 'lathe', 'extrude'];
export const LIMITS = { parts: 40, shapes: 220, points: 64, triangles: 200_000, joints: 80 };
const hex = (c, or) => {
  if (typeof c === 'number' && Number.isFinite(c)) return `#${(clamp(c, 0, 0xffffff) | 0).toString(16).padStart(6, '0')}`;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(c ?? ''));
  return m ? `#${(m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]).toLowerCase()}` : or;
};
const swapSide = (name) => (/L$/.test(name) ? name.replace(/L$/, 'R') : /R$/.test(name) ? name.replace(/R$/, 'L') : name);

function cleanShape(s) {
  if (!s || typeof s !== 'object' || !SHAPES.includes(s.type)) return null;
  const out = { type: s.type, blend: num(s.blend, 0.02, 0, 2) };
  if (s.cut) out.cut = true;
  if (s.mirror) out.mirror = true;
  if (hex(s.color)) out.color = hex(s.color);
  if (s.at) out.at = vec(s.at);
  if (s.rot) out.rot = vec(s.rot);
  const list = (v, width) => (Array.isArray(v) ? v : []).filter(Array.isArray).slice(0, LIMITS.points).map((p) => Array.from({ length: width }, (_, i) => num(p[i], i === 3 ? 0.05 : 0)));
  if (s.type === 'ball') out.size = Array.isArray(s.size) ? vec(s.size, [1, 1, 1]).map((v) => Math.max(0.004, Math.abs(v))) : Array(3).fill(num(s.size, 1, 0.004));
  else if (s.type === 'box') { out.size = vec(s.size, [1, 1, 1]).map((v) => Math.max(0.004, Math.abs(v))); out.round = num(s.round, 0.02, 0, Math.min(...out.size) / 2); out.taper = num(s.taper, 1, 0.02, 4); }
  else if (s.type === 'limb') { out.a = vec(s.a); out.b = vec(s.b, [0, 1, 0]); out.r = num(s.r, 0.1, 0.002); out.r2 = num(s.r2, out.r, 0.002); }
  else if (s.type === 'cylinder') { out.r = num(s.r, 0.5, 0.002); out.r2 = num(s.r2, out.r, 0); out.h = num(s.h, 1, 0.004); out.round = num(s.round, 0.01, 0, Math.min(out.h / 2, Math.max(out.r, out.r2))); }
  else if (s.type === 'torus') { out.r = num(s.r, 0.5, 0.004); out.r2 = num(s.r2, 0.1, 0.002); }
  else if (s.type === 'tube') { out.points = list(s.points, 4).map((p) => [p[0], p[1], p[2], Math.max(0.002, p[3])]); if (out.points.length < 2) return null; }
  else { out.points = list(s.points, 2); if (out.points.length < 3 && !(s.type === 'lathe' && out.points.length === 2)) return null; out.round = num(s.round, 0, 0, 1); if (s.type === 'extrude') out.depth = num(s.depth, 0.1, 0.004); }
  return out;
}

/** Any object as a recipe that is safe to build: known shapes, bounded numbers, capped lists. */
export function cleanRecipe(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const materials = {};
  for (const [k, m] of Object.entries(r.materials && typeof r.materials === 'object' ? r.materials : {}).slice(0, 24)) {
    const name = word(k);
    if (!name || !m || typeof m !== 'object') continue;
    materials[name] = { color: hex(m.color, '#b9b2a6'), metal: num(m.metal, 0, 0, 1), rough: num(m.rough, 0.8, 0.02, 1), ...(hex(m.glow) ? { glow: hex(m.glow) } : {}), ...(num(m.alpha, 1, 0, 1) < 1 ? { alpha: num(m.alpha, 1, 0.02, 1) } : {}), ...(word(m.surface) ? { surface: word(m.surface).toLowerCase() } : {}) };
  }
  let left = LIMITS.shapes;
  const used = new Set();
  const parts = (Array.isArray(r.parts) ? r.parts : []).slice(0, LIMITS.parts).flatMap((p, i) => {
    const shapes = (Array.isArray(p?.shapes) ? p.shapes : []).map(cleanShape).filter(Boolean).slice(0, left);
    if (!shapes.some((s) => !s.cut)) return [];
    left -= shapes.length;
    let name = word(p.name, `part ${i + 1}`);
    while (used.has(name)) name = `${name.slice(0, 36)} ${used.size}`;
    used.add(name);
    const mat = word(p.mat, 'main');
    materials[mat] ??= { color: '#b9b2a6', metal: 0, rough: 0.8 };
    return [{ name, mat, ...(word(p.bone) ? { bone: word(p.bone) } : {}), ...(p.mirror ? { mirror: true } : {}), shapes }];
  });
  const rig = Object.hasOwn(RIGS, String(r.rig)) ? r.rig : null;
  const joints = {};
  for (const [k, v] of Object.entries(r.joints && typeof r.joints === 'object' ? r.joints : {}).slice(0, LIMITS.joints)) if (Array.isArray(v)) joints[word(k)] = vec(v);
  return { name: word(r.name, 'Model'), rig, triangles: Math.round(num(r.triangles, 5000, 200, LIMITS.triangles)), flat: !!r.flat, materials, parts, ...(Object.keys(joints).length ? { joints } : {}) };
}

// ---------------------------------------------------------------- solids as distances
function turnOf(rot) { // rows of the inverse of an XYZ rotation in degrees
  const [x, y, z] = rot.map((v) => v * RAD), a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  return [c * e, a * f + b * e * d, b * f - a * e * d, -c * f, a * e - b * f * d, b * e + a * f * d, d, -b * c, a * c];
}
const roundCone = (px, py, pz, a, b) => { // a, b: [x, y, z, r]
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], l2 = bx * bx + by * by + bz * bz;
  const ax = px - a[0], ay = py - a[1], az = pz - a[2], rr = a[3] - b[3], a2 = l2 - rr * rr;
  if (a2 <= 1e-9) return Math.min(Math.hypot(ax, ay, az) - a[3], Math.hypot(px - b[0], py - b[1], pz - b[2]) - b[3]);
  const y = ax * bx + ay * by + az * bz, z = y - l2;
  const ex = ax * l2 - bx * y, ey = ay * l2 - by * y, ez = az * l2 - bz * y, x2 = ex * ex + ey * ey + ez * ez;
  const y2 = y * y * l2, z2 = z * z * l2, k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) / l2 - b[3];
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) / l2 - a[3];
  return (Math.sqrt(x2 * a2 / l2) + y * rr) / l2 - a[3];
};
const polygon = (pts, x, y) => {
  let d = Infinity, s = 1;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[j], ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay;
    const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey || 1), 0, 1), dx = wx - ex * t, dy = wy - ey * t;
    d = Math.min(d, dx * dx + dy * dy);
    const c1 = y >= ay, c2 = y < by, c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
};
/** One shape ready to measure: its own distance function, and a ball around it so far shapes are skipped. */
function compile(s, flip) {
  const at = s.at ?? [0, 0, 0], m = s.rot ? turnOf(s.rot) : null;
  let far = 1, mid = [0, 0, 0], f;
  if (s.type === 'ball') {
    const [a, b, c] = s.size; // diameters
    const rx = a / 2, ry = b / 2, rz = c / 2, small = Math.min(rx, ry, rz);
    far = Math.max(rx, ry, rz);
    f = (x, y, z) => { const u = x / rx, v = y / ry, w = z / rz, k = Math.hypot(u, v, w); return k < 1e-6 ? -small : k * (k - 1) / Math.hypot(u / rx, v / ry, w / rz); };
  } else if (s.type === 'limb' || s.type === 'tube') {
    const pts = s.type === 'limb' ? [[...s.a, s.r], [...s.b, s.r2]] : s.points;
    const lo = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i] - p[3]))), hi = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i] + p[3])));
    mid = lo.map((v, i) => (v + hi[i]) / 2); far = Math.hypot(...lo.map((v, i) => (hi[i] - v) / 2));
    f = (x, y, z) => { let d = Infinity; for (let i = 1; i < pts.length; i++) d = Math.min(d, roundCone(x, y, z, pts[i - 1], pts[i])); return d; };
  } else if (s.type === 'box') {
    const [w, h, d] = s.size.map((v) => v / 2), r = s.round, k = s.taper, safe = Math.min(1, 1 / Math.hypot(1, Math.max(w, d) * Math.abs(k - 1) / (2 * h)));
    far = Math.hypot(w * Math.max(1, k), h, d * Math.max(1, k));
    f = (x, y, z) => {
      const t = 1 + (k - 1) * clamp((y + h) / (2 * h), 0, 1), qx = Math.abs(x) - w * t + r, qy = Math.abs(y) - h + r, qz = Math.abs(z) - d * t + r;
      return (Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r) * safe;
    };
  } else if (s.type === 'cylinder') {
    const h = s.h / 2, r1 = s.r, r2 = s.r2, e = s.round, slope = Math.hypot(r2 - r1, s.h);
    far = Math.hypot(Math.max(r1, r2), h);
    f = (x, y, z) => {
      const q = Math.hypot(x, z), side = ((q - r1) * s.h - (y + h) * (r2 - r1)) / slope + e, cap = Math.abs(y) - h + e;
      return Math.hypot(Math.max(side, 0), Math.max(cap, 0)) + Math.min(Math.max(side, cap), 0) - e;
    };
  } else if (s.type === 'torus') { far = s.r + s.r2; f = (x, y, z) => Math.hypot(Math.hypot(x, z) - s.r, y) - s.r2; }
  else if (s.type === 'lathe') {
    const p = s.points.map(([r, y]) => [Math.max(0, r), y]);
    const pts = [[0, p[0][1]], ...p, [0, p.at(-1)[1]]].filter((q, i, l) => !i || q[0] !== l[i - 1][0] || q[1] !== l[i - 1][1]);
    // mirrored over the axis, so the axis itself is inside and not an edge
    const whole = [...pts, ...pts.slice(1, -1).reverse().map(([r, y]) => [-r, y])];
    const lo = Math.min(...p.map((q) => q[1])), hi = Math.max(...p.map((q) => q[1]));
    mid = [0, (lo + hi) / 2, 0]; far = Math.hypot(Math.max(...p.map((q) => q[0])), (hi - lo) / 2) + s.round;
    f = (x, y, z) => polygon(whole, Math.hypot(x, z), y) - s.round;
  } else {
    const h = s.depth / 2;
    const lo = [0, 1].map((i) => Math.min(...s.points.map((p) => p[i]))), hi = [0, 1].map((i) => Math.max(...s.points.map((p) => p[i])));
    mid = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, 0]; far = Math.hypot((hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, h) + s.round;
    f = (x, y, z) => { const a = polygon(s.points, x, y), b = Math.abs(z) - h; return Math.min(Math.max(a, b), 0) + Math.hypot(Math.max(a, 0), Math.max(b, 0)) - s.round; };
  }
  const side = flip ? -1 : 1;
  const distance = (x, y, z) => {
    const px = x * side - at[0], py = y - at[1], pz = z - at[2];
    return m ? f(m[0] * px + m[1] * py + m[2] * pz, m[3] * px + m[4] * py + m[5] * pz, m[6] * px + m[7] * py + m[8] * pz) : f(px, py, pz);
  };
  // the middle back in the model's own space: the rows of the inverse are the columns of the turn
  const c = m ? [m[0] * mid[0] + m[3] * mid[1] + m[6] * mid[2], m[1] * mid[0] + m[4] * mid[1] + m[7] * mid[2], m[2] * mid[0] + m[5] * mid[1] + m[8] * mid[2]] : mid;
  const n = s.color ? parseInt(s.color.slice(1), 16) : -1;
  return { distance, x: (c[0] + at[0]) * side, y: c[1] + at[1], z: c[2] + at[2], far, blend: s.blend, cut: !!s.cut, color: n < 0 ? null : [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255].map((v) => v ** 2.2) };
}

function solid(shapes, flip) {
  const list = shapes.flatMap((s) => [compile(s, flip), ...(s.mirror ? [compile(s, !flip)] : [])]).sort((a, b) => a.cut - b.cut);
  const add = list.filter((s) => !s.cut);
  const min = [0, 1, 2].map((i) => Math.min(...add.map((s) => [s.x, s.y, s.z][i] - s.far))), max = [0, 1, 2].map((i) => Math.max(...add.map((s) => [s.x, s.y, s.z][i] + s.far)));
  const tint = [1, 1, 1];
  const measure = (x, y, z, paint) => {
    let d = Infinity;
    if (paint) tint[0] = tint[1] = tint[2] = 1;
    for (const s of list) {
      const near = Math.hypot(x - s.x, y - s.y, z - s.z) - s.far;
      if (s.cut) {
        if (near > s.blend - d && near > 0) continue;
        const e = -s.distance(x, y, z), k = s.blend, h = k ? clamp(0.5 + 0.5 * (e - d) / k, 0, 1) : +(e > d);
        d = d + (e - d) * h + k * h * (1 - h);
        if (paint && s.color) for (let i = 0; i < 3; i++) tint[i] += (s.color[i] - tint[i]) * h;
      } else {
        if (near > d + s.blend) continue;
        const e = s.distance(x, y, z), k = s.blend;
        if (d === Infinity) { d = e; if (paint) for (let i = 0; i < 3; i++) tint[i] = s.color?.[i] ?? 1; continue; }
        const h = k ? clamp(0.5 + 0.5 * (d - e) / k, 0, 1) : +(e < d);
        d = d + (e - d) * h - k * h * (1 - h);
        if (paint) for (let i = 0; i < 3; i++) tint[i] += ((s.color?.[i] ?? 1) - tint[i]) * h;
      }
    }
    return d;
  };
  return { measure, tint, min, max, painted: list.some((s) => s.color) };
}

/** The closed surface of a solid with cells of size [x, y, z]: dual contouring, so hard edges stay hard. */
function surface(body, [hx, hy, hz]) {
  const { measure, min, max } = body, size = [hx, hy, hz], h = Math.min(hx, hy, hz);
  const n = size.map((s, i) => Math.ceil((max[i] - min[i]) / s) + 5), o = min.map((v, i) => v - 2 * size[i]);
  const [nx, ny, nz] = n, row = nx, slab = nx * ny;
  const grid = new Float32Array(slab * nz);
  const B = 6, reach = B * Math.hypot(hx, hy, hz) * 0.5 * 1.7; // far blocks take the sign of their middle; 1.7 for shapes that understate distance
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const c = measure(o[0] + (i + B / 2) * hx, o[1] + (j + B / 2) * hy, o[2] + (k + B / 2) * hz), skip = Math.abs(c) > reach;
    for (let z = k; z < Math.min(nz, k + B); z++) for (let y = j; y < Math.min(ny, j + B); y++) for (let x = i; x < Math.min(nx, i + B); x++) {
      grid[x + y * row + z * slab] = skip ? c : measure(o[0] + x * hx, o[1] + y * hy, o[2] + z * hz);
    }
  }
  const e = h * 0.01, slope = [0, 0, 0];
  const normal = (x, y, z) => {
    const a = measure(x + e, y - e, z - e), b = measure(x - e, y - e, z + e), c = measure(x - e, y + e, z - e), d = measure(x + e, y + e, z + e);
    slope[0] = a - b - c + d; slope[1] = -a - b + c + d; slope[2] = -a + b - c + d;
    const l = Math.hypot(...slope) || 1; slope[0] /= l; slope[1] /= l; slope[2] /= l;
  };
  const at = new Int32Array(slab * nz).fill(-1), position = [], index = [];
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8), P = new Float64Array(36), N = new Float64Array(36);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const c = i + j * row + k * slab;
    let inside = 0;
    for (let q = 0; q < 8; q++) { v[q] = grid[c + (q & 1) + (q >> 1 & 1) * row + (q >> 2) * slab]; if (v[q] < 0) inside++; }
    if (!inside || inside === 8) continue;
    let count = 0, sx = 0, sy = 0, sz = 0;
    for (const [a, b] of EDGES) {
      if (v[a] < 0 === v[b] < 0) continue;
      // where the edge really crosses the skin: distance is not a straight line near a corner
      let x, y, z, lo = 0, hi = 1, dl = v[a], dh = v[b];
      for (let go = 0; go < 6; go++) {
        const t = lo + (hi - lo) * clamp(dl / (dl - dh), 0.05, 0.95);
        x = o[0] + (i + (a & 1) + ((b & 1) - (a & 1)) * t) * hx; y = o[1] + (j + (a >> 1 & 1) + ((b >> 1 & 1) - (a >> 1 & 1)) * t) * hy; z = o[2] + (k + (a >> 2) + ((b >> 2) - (a >> 2)) * t) * hz;
        const d = measure(x, y, z);
        if (Math.abs(d) < h * 0.004) break;
        if (d < 0 === dl < 0) { lo = t; dl = d; } else { hi = t; dh = d; }
      }
      normal(x, y, z);
      P[count * 3] = x; P[count * 3 + 1] = y; P[count * 3 + 2] = z; N[count * 3] = slope[0]; N[count * 3 + 1] = slope[1]; N[count * 3 + 2] = slope[2];
      sx += x; sy += y; sz += z; count++;
    }
    let x = sx / count, y = sy / count, z = sz / count;
    for (let step = 0; step < 24; step++) { // toward the planes through the crossings
      let mx = 0, my = 0, mz = 0;
      for (let q = 0; q < count; q++) { const g = N[q * 3] * (P[q * 3] - x) + N[q * 3 + 1] * (P[q * 3 + 1] - y) + N[q * 3 + 2] * (P[q * 3 + 2] - z); mx += N[q * 3] * g; my += N[q * 3 + 1] * g; mz += N[q * 3 + 2] * g; }
      x += mx / count * 1.4; y += my / count * 1.4; z += mz / count * 1.4;
    }
    const cx = o[0] + i * hx, cy = o[1] + j * hy, cz = o[2] + k * hz; // never out of its own cell, so nothing folds over
    at[c] = position.length / 3;
    position.push(clamp(x, cx, cx + hx), clamp(y, cy, cy + hy), clamp(z, cz, cz + hz));
  }
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    const p = (q, w) => position[q * 3 + w], gap = (q, w) => (p(q, 0) - p(w, 0)) ** 2 + (p(q, 1) - p(w, 1)) ** 2 + (p(q, 2) - p(w, 2)) ** 2;
    const t = gap(a, c) <= gap(b, d) ? [a, b, c, a, c, d] : [b, c, d, b, d, a];
    for (let q = 0; q < 6; q += 3) index.push(t[q], flip ? t[q + 2] : t[q + 1], flip ? t[q + 1] : t[q + 2]);
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const c = i + j * row + k * slab, s = grid[c] < 0;
    if (s !== grid[c + 1] < 0) quad(at[c - row - slab], at[c - slab], at[c], at[c - row], !s);
    if (s !== grid[c + row] < 0) quad(at[c - 1 - slab], at[c - 1], at[c], at[c - slab], !s);
    if (s !== grid[c + slab] < 0) quad(at[c - 1 - row], at[c - row], at[c], at[c - 1], !s);
  }
  return { position, index };
}

/** Collapses the edges whose loss shows least (quadric error) until `target` triangles are left. Closed stays closed. */
export function simplify(position, index, target) {
  const n = position.length / 3, P = Float64Array.from(position), Q = new Float64Array(n * 10), T = Uint32Array.from(index);
  const faces = Array.from({ length: n }, () => []), dead = new Uint8Array(T.length / 3), gone = new Uint8Array(n), stamp = new Uint32Array(n);
  let left = T.length / 3;
  const cross = (a, b, c) => { const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2]; return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; };
  for (let f = 0; f < left; f++) {
    const a = T[f * 3], b = T[f * 3 + 1], c = T[f * 3 + 2], m = cross(a, b, c), l = Math.hypot(...m);
    for (const v of [a, b, c]) faces[v].push(f);
    if (!l) continue;
    const [x, y, z] = m.map((v) => v / l), d = -(x * P[a * 3] + y * P[a * 3 + 1] + z * P[a * 3 + 2]), q = [x * x, x * y, x * z, x * d, y * y, y * z, y * d, z * z, z * d, d * d];
    for (const v of [a, b, c]) for (let i = 0; i < 10; i++) Q[v * 10 + i] += q[i] * l;
  }
  const loss = (a, b, x, y, z) => { const q = (i) => Q[a * 10 + i] + Q[b * 10 + i]; return q(0) * x * x + 2 * q(1) * x * y + 2 * q(2) * x * z + 2 * q(3) * x + q(4) * y * y + 2 * q(5) * y * z + 2 * q(6) * y + q(7) * z * z + 2 * q(8) * z + q(9); };
  const heap = [];
  const push = (e) => { let i = heap.push(e) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= e[0]) break; heap[i] = heap[p]; i = p; } heap[i] = e; };
  const pop = () => { const top = heap[0], e = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= e[0]) break; heap[i] = heap[c]; i = c; } heap[i] = e; } return top; };
  const edge = (a, b) => {
    let best = null;
    for (const k of [0.5, 0, 1]) { const x = P[a * 3] + (P[b * 3] - P[a * 3]) * k, y = P[a * 3 + 1] + (P[b * 3 + 1] - P[a * 3 + 1]) * k, z = P[a * 3 + 2] + (P[b * 3 + 2] - P[a * 3 + 2]) * k, e = loss(a, b, x, y, z); if (!best || e < best[0]) best = [e, a, b, x, y, z, stamp[a], stamp[b]]; }
    best[0] = Math.max(0, best[0]) + 1e-9 * ((P[a * 3] - P[b * 3]) ** 2 + (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[b * 3 + 2]) ** 2); // flat places: short edges first
    push(best);
  };
  const around = (v) => { const s = new Set(); for (const f of faces[v]) for (let q = 0; q < 3; q++) if (T[f * 3 + q] !== v) s.add(T[f * 3 + q]); return s; };
  for (let v = 0; v < n; v++) for (const w of around(v)) if (v < w) edge(v, w);
  while (left > target && heap.length) {
    const [, a, b, x, y, z, sa, sb] = pop();
    if (gone[a] || gone[b] || stamp[a] !== sa || stamp[b] !== sb) continue;
    const na = around(a), nb = around(b);
    let shared = 0;
    for (const v of na) if (nb.has(v)) shared++;
    if (shared !== 2 || na.size + nb.size > 26) continue; // would pinch the surface, or make a fan
    let bad = false;
    for (const v of [a, b]) for (const f of faces[v]) {
      const t = [T[f * 3], T[f * 3 + 1], T[f * 3 + 2]];
      if (t.includes(a) && t.includes(b)) continue;
      const was = cross(...t), i = v * 3, keep = [P[i], P[i + 1], P[i + 2]];
      P[i] = x; P[i + 1] = y; P[i + 2] = z;
      const now = cross(...t);
      [P[i], P[i + 1], P[i + 2]] = keep;
      if (was[0] * now[0] + was[1] * now[1] + was[2] * now[2] < 0.2 * Math.hypot(...was) * Math.hypot(...now)) { bad = true; break; }
    }
    if (bad) continue;
    P[a * 3] = x; P[a * 3 + 1] = y; P[a * 3 + 2] = z;
    for (let i = 0; i < 10; i++) Q[a * 10 + i] += Q[b * 10 + i];
    for (const f of faces[b]) {
      const t = f * 3;
      if (T[t] === a || T[t + 1] === a || T[t + 2] === a) { dead[f] = 1; left--; for (const v of [T[t], T[t + 1], T[t + 2]]) if (v !== b) faces[v] = faces[v].filter((g) => g !== f); } else { for (let q = 0; q < 3; q++) if (T[t + q] === b) T[t + q] = a; faces[a].push(f); }
    }
    gone[b] = 1; faces[b] = []; stamp[a]++;
    for (const v of around(a)) edge(a, v);
  }
  const to = new Int32Array(n).fill(-1), outP = [], outI = [];
  for (let f = 0; f < dead.length; f++) if (!dead[f]) for (let q = 0; q < 3; q++) { const v = T[f * 3 + q]; if (to[v] < 0) { to[v] = outP.length / 3; outP.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); } outI.push(to[v]); }
  return { position: outP, index: outI };
}

/** Splits corners where faces meet at more than `angle` degrees, so hard edges shade hard and round ones stay round. */
export function crease(position, index, angle = 38, extra = []) {
  const faces = index.length / 3, face = new Float32Array(index.length), limit = Math.cos(angle * RAD);
  const start = new Uint32Array(position.length / 3 + 1);
  for (const i of index) start[i + 1]++;
  for (let i = 1; i < start.length; i++) start[i] += start[i - 1];
  const fill = start.slice(), corners = new Uint32Array(index.length);
  for (let f = 0; f < faces; f++) {
    const [a, b, c] = [index[f * 3] * 3, index[f * 3 + 1] * 3, index[f * 3 + 2] * 3];
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2], vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    face[f * 3] = uy * vz - uz * vy; face[f * 3 + 1] = uz * vx - ux * vz; face[f * 3 + 2] = ux * vy - uy * vx;
    for (let q = 0; q < 3; q++) corners[fill[index[f * 3 + q]]++] = f;
  }
  const size = (f) => Math.hypot(face[f * 3], face[f * 3 + 1], face[f * 3 + 2]);
  const outP = [], outN = [], outI = new Uint32Array(index.length), outE = extra.map(() => []);
  const made = new Map();
  for (let f = 0; f < faces; f++) for (let q = 0; q < 3; q++) {
    const i = index[f * 3 + q], lf = size(f) || 1;
    let x = 0, y = 0, z = 0;
    for (let c = start[i]; c < start[i + 1]; c++) {
      const g = corners[c], lg = size(g);
      if (!lg) continue;
      if (g !== f && (face[f * 3] * face[g * 3] + face[f * 3 + 1] * face[g * 3 + 1] + face[f * 3 + 2] * face[g * 3 + 2]) / (lf * lg) < limit) continue;
      x += face[g * 3]; y += face[g * 3 + 1]; z += face[g * 3 + 2];
    }
    const l = Math.hypot(x, y, z) || 1;
    x /= l; y /= l; z /= l;
    const key = `${i}|${Math.round(x * 50)}|${Math.round(y * 50)}|${Math.round(z * 50)}`;
    let to = made.get(key);
    if (to === undefined) {
      made.set(key, to = outP.length / 3);
      outP.push(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]); outN.push(x, y, z);
      extra.forEach((e, k) => { for (let w = 0; w < e.width; w++) outE[k].push(e.data[i * e.width + w]); });
    }
    outI[f * 3 + q] = to;
  }
  return { position: new Float32Array(outP), normal: new Float32Array(outN), index: outI, extra: outE };
}

/** The sides of a part made of straight boxes and outlines, where the ball around a shape says too much. */
function tight(shapes) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const s of shapes) {
    if (s.cut) continue;
    if (s.rot || !['box', 'extrude', 'ball', 'cylinder'].includes(s.type)) return null;
    const at = s.at ?? [0, 0, 0], k = Math.max(1, s.taper ?? 1), r = Math.max(s.r ?? 0, s.r2 ?? 0);
    const e = s.type === 'extrude' ? [0, 1].map((i) => [Math.min(...s.points.map((p) => p[i])) - s.round, Math.max(...s.points.map((p) => p[i])) + s.round]).concat([[-s.depth / 2 - s.round, s.depth / 2 + s.round]])
      : (s.type === 'cylinder' ? [2 * r, s.h, 2 * r] : [s.size[0] * k, s.size[1], s.size[2] * k]).map((v) => [-v / 2, v / 2]);
    e.forEach(([a, b], i) => { lo[i] = Math.min(lo[i], at[i] + a, s.mirror && !i ? -at[i] - b : Infinity); hi[i] = Math.max(hi[i], at[i] + b, s.mirror && !i ? -at[i] - a : -Infinity); });
  }
  return hi.map((v, i) => v - lo[i]);
}

/** A recipe as plain meshes, close to its number of triangles. */
export function sculpt(raw, o = {}) {
  const recipe = cleanRecipe(raw), want = Math.round(num(o.triangles, recipe.triangles, 200, LIMITS.triangles));
  if (!recipe.parts.length) throw new Error('The recipe has no shapes in it');
  const jobs = recipe.parts.flatMap((p) => [{ ...p, body: solid(p.shapes, false) }, ...(p.mirror ? [{ ...p, name: /L$/.test(p.name) ? swapSide(p.name) : `${p.name} R`, ...(p.bone ? { bone: swapSide(p.bone) } : {}), body: solid(p.shapes, true) }] : [])]);
  const span = (b) => Math.hypot(...b.max.map((v, i) => v - b.min[i]));
  // how many cells the skin of each part crosses at a rough size tells its area, and so the size to use
  // A side of a part thinner than a cell would vanish, so cells are flattened along the part's own thin sides, and made
  // smaller where one shape is much thinner than the part it belongs to.
  const thin = (s, wide) => s.cut ? Infinity : s.type === 'limb' ? Math.max(s.r, s.r2) * 1.2 : s.type === 'tube' ? Math.max(...s.points.map((p) => p[3])) * 1.2 : s.type === 'torus' ? s.r2 * 1.6 : s.type === 'cylinder' ? Math.min(Math.max(s.r, s.r2) * 1.4, s.h > wide[1] / 2 ? Infinity : s.h * 0.8)
    : Math.min(...(s.type === 'extrude' ? [Infinity, Infinity, s.depth] : s.type === 'lathe' ? [Infinity] : s.size).map((v, i) => (!s.rot && v > wide[i] / 2 ? Infinity : v * 0.8)));
  for (const j of jobs) { j.wide = j.body.max.map((v, i) => v - j.body.min[i]); const w = tight(j.shapes); if (w) w.forEach((v, i) => { j.wide[i] = Math.min(j.wide[i], v); }); j.thin = Math.min(...j.shapes.map((s) => thin(s, j.wide))); }
  const cell = (j, size) => { const d = Math.hypot(...j.wide), h = Math.max(Math.min(size, d / 9, j.thin), d / 560, Math.cbrt(j.wide[0] * j.wide[1] * j.wide[2] / 12e6)); return j.wide.map((w) => Math.max(Math.min(h, w / 3), d / 1500)); };
  let area = 0;
  for (const j of jobs) { const c = cell(j, span(j.body) / 22); area += surface(j.body, c).index.length / 3 * (c[0] * c[1] * c[2]) ** (2 / 3); }
  // a little finer than asked, then the edges that matter least go: that leaves more where the shape bends
  const aim = want < 40_000 ? want * 1.6 : want;
  let h = Math.sqrt(area / aim), best = null;
  for (let go = 0; go < 3; go++) {
    const made = jobs.map((j) => surface(j.body, cell(j, h)));
    const got = made.reduce((s, m) => s + m.index.length / 3, 0);
    const floor = best && Math.abs(best.got - got) < got * 0.01; // small features hold the cells small
    if (!best || Math.abs(got - aim) < Math.abs(best.got - aim)) best = { made, got };
    if (floor || Math.abs(got - aim) < aim * 0.12) break;
    h *= Math.sqrt(got / aim);
  }
  if (best.got > want * 1.03) best.made = best.made.map((m) => { const t = m.index.length / 3; return simplify(m.position, m.index, Math.max(Math.min(t, 24), Math.round(t * want / best.got))); });
  const parts = jobs.flatMap((j, i) => {
    const m = best.made[i];
    if (!m.index.length) return [];
    let color = null;
    if (j.body.painted) {
      color = new Float32Array(m.position.length);
      for (let q = 0; q < m.position.length; q += 3) { j.body.measure(m.position[q], m.position[q + 1], m.position[q + 2], true); color.set(j.body.tint, q); }
    }
    const c = crease(m.position, m.index, recipe.flat ? 1 : 38, color ? [{ data: color, width: 3 }] : []);
    return [{ name: j.name, mat: j.mat, bone: j.bone ?? null, position: c.position, normal: c.normal, index: c.index, color: color ? new Float32Array(c.extra[0]) : null }];
  });
  if (!parts.length) throw new Error('The recipe left nothing after its cuts');
  const min = [0, 1, 2].map(() => Infinity), max = [0, 1, 2].map(() => -Infinity);
  for (const p of parts) for (let i = 0; i < p.position.length; i++) { const a = i % 3; if (p.position[i] < min[a]) min[a] = p.position[i]; if (p.position[i] > max[a]) max[a] = p.position[i]; }
  return { recipe, parts, box: { min, max }, triangles: parts.reduce((s, p) => s + p.index.length / 3, 0) };
}

// ---------------------------------------------------------------- skeletons
// [joint, parent, x, y, z] in heights, for a body of the given half width and half depth.
// hang: which way a joint's limb points before a movement turns it; others are taken as they stand.
const both = (list) => list.flatMap(([n, p, x, y, z]) => [[`${n}L`, /^[a-z]+\d*$/.test(p) && list.some((q) => q[0] === p) ? `${p}L` : p, x, y, z], [`${n}R`, list.some((q) => q[0] === p) ? `${p}R` : p, -x, y, z]]);
const BIPED = [['hips', null, 0, 0.53, 0], ['spine', 'hips', 0, 0.6, 0], ['chest', 'spine', 0, 0.69, 0], ['neck', 'chest', 0, 0.82, 0], ['head', 'neck', 0, 0.87, 0.01], ['jaw', 'head', 0, 0.89, 0.03],
  ...both([['eye', 'head', 0.02, 0.93, 0.055], ['shoulder', 'chest', 0.03, 0.8, 0], ['arm', 'shoulder', 0.1, 0.8, 0], ['fore', 'arm', 0.205, 0.67, 0], ['hand', 'fore', 0.3, 0.545, 0.01], ['grip', 'hand', 0.335, 0.5, 0.02],
    ['thigh', 'hips', 0.055, 0.51, 0], ['shin', 'thigh', 0.06, 0.28, 0.005], ['foot', 'shin', 0.06, 0.05, -0.01], ['toe', 'foot', 0.06, 0.015, 0.07]])];
const beast = ({ tail = 4, ears = true, neck = [0.98, 0.62], head = [1.0, 0.78], leg = 0.15, wing = false }) => [['hips', null, 0, 0.68, -0.42], ['spine', 'hips', 0, 0.71, -0.08], ['chest', 'spine', 0, 0.7, 0.28], ['neck', 'chest', 0, (0.78 + neck[0]) / 2, neck[1] - 0.14], ['head', 'neck', 0, head[0], head[1]], ['jaw', 'head', 0, head[0] - 0.08, head[1] + 0.06], ['saddle', 'spine', 0, 0.86, 0],
  ...both([...(ears ? [['ear', 'head', 0.06, head[0] + 0.08, head[1] - 0.04]] : []), ['eye', 'head', 0.05, head[0] + 0.02, head[1] + 0.08],
    ['foreleg', 'chest', leg, 0.58, 0.32], ['forearm', 'foreleg', leg, 0.32, 0.3], ['forepaw', 'forearm', leg, 0.06, 0.32], ['thigh', 'hips', leg, 0.6, -0.42], ['shin', 'thigh', leg, 0.34, -0.36], ['foot', 'shin', leg, 0.06, -0.46],
    ...(wing ? [['wing', 'chest', 0.16, 0.86, 0.18], ['wingmid', 'wing', 0.62, 1.02, 0.1], ['wingtip', 'wingmid', 1.15, 0.94, -0.05]] : [])]),
  ...Array.from({ length: tail }, (_, i) => [`tail${i + 1}`, i ? `tail${i}` : 'hips', 0, 0.68 - 0.03 * i, -0.56 - 0.62 * (i / tail)])];
export const RIGS = {
  humanoid: { half: [0.36, 0.1], moves: 'biped', joints: BIPED },
  robot: { half: [0.36, 0.12], moves: 'biped', rigid: true, joints: BIPED.filter(([n]) => !/^(jaw|eye)/.test(n)) },
  quadruped: { half: [0.24, 1.05], top: 1.16, mid: -0.08, moves: 'beast', joints: beast({}) },
  feline: { half: [0.21, 1.05], top: 1.12, mid: -0.08, moves: 'beast', joints: beast({ tail: 6, neck: [0.9, 0.6], head: [0.93, 0.78], leg: 0.13 }) },
  canine: { half: [0.21, 1.05], top: 1.18, mid: -0.08, moves: 'beast', joints: beast({ tail: 4, leg: 0.13 }) },
  dragon: { half: [1.3, 1.25], moves: 'beast', wings: true, joints: beast({ tail: 7, ears: false, neck: [1.05, 0.7], head: [1.2, 0.98], leg: 0.2, wing: true }) },
  bird: { half: [0.75, 0.45], moves: 'bird', joints: [['hips', null, 0, 0.5, -0.06], ['chest', 'hips', 0, 0.58, 0.1], ['neck', 'chest', 0, 0.74, 0.2], ['head', 'neck', 0, 0.88, 0.26], ['jaw', 'head', 0, 0.86, 0.36], ['tail1', 'hips', 0, 0.48, -0.26], ['tail2', 'tail1', 0, 0.46, -0.42],
    ...both([['wing', 'chest', 0.12, 0.64, 0.08], ['wingmid', 'wing', 0.36, 0.66, 0.04], ['wingtip', 'wingmid', 0.6, 0.62, -0.06], ['thigh', 'hips', 0.08, 0.4, 0], ['shin', 'thigh', 0.08, 0.24, 0.03], ['foot', 'shin', 0.08, 0.04, 0]])] },
  insect: { half: [0.9, 0.95], moves: 'insect', joints: [['hips', null, 0, 0.55, 0], ['chest', 'hips', 0, 0.58, 0.3], ['head', 'chest', 0, 0.58, 0.62], ['jaw', 'head', 0, 0.5, 0.8], ['tail1', 'hips', 0, 0.6, -0.35], ['tail2', 'tail1', 0, 0.58, -0.7],
    ...both([['feeler', 'head', 0.1, 0.75, 0.75], ...[['a', 0.35], ['b', 0.05], ['c', -0.25]].flatMap(([k, z]) => [[`leg${k}`, 'hips', 0.16, 0.52, z], [`knee${k}`, `leg${k}`, 0.5, 0.75, z * 1.5], [`foot${k}`, `knee${k}`, 0.82, 0.03, z * 2]])])] },
  serpent: { half: [0.3, 4], moves: 'serpent', joints: Array.from({ length: 12 }, (_, i) => [i === 0 ? 'hips' : i === 11 ? 'head' : `body${i}`, i === 0 ? null : i === 1 ? 'hips' : `body${i - 1}`, 0, i > 9 ? 0.6 : 0.4, -3.6 + i * 0.63]).concat([['jaw', 'head', 0, 0.5, 3.6]]) },
  vehicle: { half: [0.6, 1.35], moves: 'vehicle', rigid: true, joints: [['hips', null, 0, 0.3, 0], ['body', 'hips', 0, 0.55, 0], ['seat', 'body', 0, 0.5, -0.1], ...both([['wheelF', 'hips', 0.52, 0.24, 0.85], ['wheelB', 'hips', 0.52, 0.24, -0.85]])] },
  custom: { half: [0.5, 0.5], moves: 'custom', joints: [['hips', null, 0, 0.02, 0], ['spine', 'hips', 0, 0.35, 0], ['chest', 'spine', 0, 0.65, 0], ['head', 'chest', 0, 0.92, 0]] },
};

/** A skeleton's joints fitted to a body: [{ name, parent, at: [x, y, z] }]. `moved` puts some of them elsewhere. */
export function fitRig(rig, box, moved = {}) {
  const spec = RIGS[rig] ?? RIGS.custom, h = Math.max(1e-3, box.max[1] - box.min[1]);
  const mx = (box.min[0] + box.max[0]) / 2, mz = (box.min[2] + box.max[2]) / 2;
  const kx = (box.max[0] - box.min[0]) / 2 / spec.half[0], kz = (box.max[2] - box.min[2]) / 2 / spec.half[1];
  return spec.joints.map(([name, parent, x, y, z]) => ({ name, parent, at: Array.isArray(moved[name]) ? vec(moved[name]) : [mx + x * kx, box.min[1] + y * h / (spec.top ?? 1), mz + (z - (spec.mid ?? 0)) * kz] }));
}

/** The line each joint moves: from it to its children, or a little further on for the last of a chain. */
export function boneLines(joints) {
  const by = new Map(joints.map((j) => [j.name, j]));
  return joints.map((j, i) => {
    const kids = joints.filter((k) => k.parent === j.name);
    const parent = by.get(j.parent);
    const ends = kids.length ? kids.map((k) => k.at) : [parent ? j.at.map((v, q) => v + (v - parent.at[q]) * 0.5) : j.at];
    return ends.map((to) => ({ joint: i, from: j.at, to }));
  }).flat();
}

/** Four joints and weights for every point. rigid: one joint each, for machines. `only`: a joint that takes the whole mesh. */
export function skinWeights(position, joints, { rigid = false, only = null, index = null, smooth = 2 } = {}) {
  const n = position.length / 3, skinIndex = new Uint16Array(n * 4), skinWeight = new Float32Array(n * 4);
  const fixed = only ? joints.findIndex((j) => j.name === only) : -1;
  if (fixed >= 0) { for (let i = 0; i < n; i++) { skinIndex[i * 4] = fixed; skinWeight[i * 4] = 1; } return { skinIndex, skinWeight }; }
  const lines = boneLines(joints).filter((l) => !/^(grip|saddle|seat|eye)/.test(joints[l.joint].name)), J = joints.length;
  let table = new Float32Array(n * J);
  for (let i = 0; i < n; i++) {
    const x = position[i * 3], y = position[i * 3 + 1], z = position[i * 3 + 2];
    let near = Infinity;
    const d = new Float64Array(J).fill(Infinity);
    for (const { joint, from: a, to: b } of lines) {
      const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2], t = clamp(((x - a[0]) * ex + (y - a[1]) * ey + (z - a[2]) * ez) / (ex * ex + ey * ey + ez * ez || 1), 0, 1);
      const g = Math.hypot(x - a[0] - ex * t, y - a[1] - ey * t, z - a[2] - ez * t);
      if (g < d[joint]) d[joint] = g;
      if (g < near) near = g;
    }
    let sum = 0;
    for (let j = 0; j < J; j++) if (d[j] < Infinity) { const w = rigid ? +(d[j] === near && !sum) : ((near + 1e-5) / (d[j] + 1e-5)) ** 5; table[i * J + j] = w; sum += w; }
    for (let j = 0; j < J; j++) table[i * J + j] /= sum || 1;
  }
  if (!rigid && index && n * J < 12e6) for (let go = 0; go < smooth; go++) { // points at one place share their weights, so seams stay shut
    const same = new Map(), id = new Uint32Array(n);
    for (let i = 0; i < n; i++) { const k = `${Math.round(position[i * 3] * 1e4)},${Math.round(position[i * 3 + 1] * 1e4)},${Math.round(position[i * 3 + 2] * 1e4)}`; if (!same.has(k)) same.set(k, same.size); id[i] = same.get(k); }
    const m = same.size, total = new Float32Array(m * J), count = new Float32Array(m);
    const give = (to, i) => { count[to]++; for (let j = 0; j < J; j++) total[to * J + j] += table[i * J + j]; };
    for (let i = 0; i < n; i++) give(id[i], i);
    for (let f = 0; f < index.length; f += 3) for (let q = 0; q < 3; q++) { give(id[index[f + q]], index[f + (q + 1) % 3]); give(id[index[f + q]], index[f + (q + 2) % 3]); }
    table = new Float32Array(n * J);
    for (let i = 0; i < n; i++) for (let j = 0; j < J; j++) table[i * J + j] = total[id[i] * J + j] / count[id[i]];
  }
  for (let i = 0; i < n; i++) {
    const top = [];
    for (let j = 0; j < J; j++) { const w = table[i * J + j]; if (w > 0.01) top.push([w, j]); }
    top.sort((a, b) => b[0] - a[0]).length = Math.min(4, top.length);
    const sum = top.reduce((s, [w]) => s + w, 0) || 1;
    top.forEach(([w, j], q) => { skinIndex[i * 4 + q] = j; skinWeight[i * 4 + q] = w / sum; });
    if (!top.length) skinWeight[i * 4] = 1;
  }
  return { skinIndex, skinWeight };
}

// ---------------------------------------------------------------- movements
// A movement gives, for a time 0..1, turns in degrees [x, y, z] by joint, and where the whole body is (heights).
// Facing +z: a hanging leg swings forward with -x, a knee bends with +x, an elbow with -x, a back leans forward with +x.
const sin = (t, s = 0) => Math.sin((t + s) * TAU), up = (v) => Math.max(0, v);
const ease = (k) => k * k * (3 - 2 * k);
/** Eased between poses: [[time, pose], ...]. */
const poses = (t, list) => {
  let i = 1;
  while (i < list.length - 1 && t > list[i][0]) i++;
  const [a, p] = list[i - 1], [b, q] = list[i], k = ease(clamp((t - a) / (b - a || 1), 0, 1)), out = {};
  for (const j of new Set([...Object.keys(p), ...Object.keys(q)])) { const x = p[j] ?? [0, 0, 0], y = q[j] ?? [0, 0, 0]; out[j] = x.map((v, w) => v + (y[w] - v) * k); }
  return out;
};
const sides = (l, r = l) => Object.fromEntries([...Object.entries(l).map(([k, v]) => [`${k}L`, v]), ...Object.entries(r).map(([k, [x, y, z]]) => [`${k}R`, [x, -y, -z]])]);
const REST = { ...sides({ arm: [4, 0, 9], fore: [-12, 0, 0] }) };
const step = (t, a, knee, arm, elbow, lean, twist) => ({
  thighL: [-a * sin(t) - lean * 0.3, 0, 0], thighR: [a * sin(t) - lean * 0.3, 0, 0], shinL: [6 + knee * up(sin(t, 0.25)), 0, 0], shinR: [6 + knee * up(sin(t, 0.75)), 0, 0],
  footL: [a * 0.4 * sin(t) - knee * 0.12 * up(sin(t, 0.25)), 0, 0], footR: [-a * 0.4 * sin(t) - knee * 0.12 * up(sin(t, 0.75)), 0, 0],
  armL: [arm * sin(t), 0, 8], armR: [-arm * sin(t), 0, -8], foreL: [-elbow - arm * 0.3 * up(-sin(t)), 0, 0], foreR: [-elbow - arm * 0.3 * up(sin(t)), 0, 0],
  hips: [0, -twist * 0.5 * sin(t), 0], spine: [lean * 0.5, twist * 0.5 * sin(t), 0], chest: [lean * 0.5, twist * sin(t) * 0.7, 0], head: [-lean * 0.8, -twist * 0.6 * sin(t), 0],
});
const crouchPose = { thighL: [-72, 0, 8], thighR: [-72, 0, -8], shinL: [98, 0, 0], shinR: [98, 0, 0], footL: [-26, 0, 0], footR: [-26, 0, 0], spine: [18, 0, 0], chest: [10, 0, 0], head: [-22, 0, 0], ...sides({ arm: [-24, 0, 12], fore: [-62, 0, 0] }) };
const guard = { spine: [6, 10, 0], ...sides({ arm: [-34, 0, 14], fore: [-92, 0, 0] }), thighL: [-22, 0, 4], thighR: [12, 0, -6], shinL: [20, 0, 0], shinR: [16, 0, 0] };
const BIPED_MOVES = {
  idle: [3, 1, (t) => ({ ...REST, chest: [1.6 * sin(t), 0, 0], spine: [0.8 * sin(t), 0.8 * sin(t, 0.1), 0], head: [-1.4 * sin(t), 2 * sin(t, 0.2), 0], armL: [4 + sin(t), 0, 9 + 1.2 * sin(t)], armR: [4 + sin(t), 0, -9 - 1.2 * sin(t)], shinL: [3, 0, 0], shinR: [3, 0, 0], thighL: [-1.5, 0, 0], thighR: [-1.5, 0, 0] })],
  walk: [1.05, 1, (t) => step(t, 27, 48, 24, 16, 4, 9)],
  run: [0.68, 1, (t) => step(t, 46, 92, 46, 78, 14, 14), 0.035],
  sprint: [0.52, 1, (t) => step(t, 58, 112, 66, 88, 24, 18), 0.05],
  jump: [0.9, 0, (t) => poses(t, [[0, REST], [0.25, crouchPose], [0.5, { ...sides({ arm: [-150, 0, 14], fore: [-20, 0, 0], thigh: [4, 0, 0], shin: [8, 0, 0], foot: [38, 0, 0] }), chest: [-8, 0, 0] }], [1, { ...sides({ arm: [-110, 0, 30], fore: [-30, 0, 0], thigh: [-42, 0, 4], shin: [64, 0, 0], foot: [20, 0, 0] }), spine: [8, 0, 0] }]]), (t) => 0.22 * up(Math.sin((t - 0.35) / 0.65 * Math.PI * 0.75))],
  fall: [0.8, 1, (t) => ({ ...sides({ arm: [-20, 0, 96 + 8 * sin(t)], fore: [-26 + 6 * sin(t, 0.2), 0, 0], thigh: [-26 + 7 * sin(t), 0, 6], shin: [44 + 8 * sin(t, 0.3), 0, 0], foot: [22, 0, 0] }), chest: [10, 0, 0], head: [14, 0, 0] }), 0.12],
  land: [0.5, 0, (t) => poses(t, [[0, { ...sides({ arm: [-60, 0, 50], fore: [-30, 0, 0], thigh: [-20, 0, 4], shin: [26, 0, 0] }) }], [0.35, crouchPose], [1, REST]])],
  climb: [1.1, 1, (t) => ({ armL: [-150 + 32 * sin(t), 0, 10], armR: [-150 - 32 * sin(t), 0, -10], foreL: [-34 - 30 * sin(t), 0, 0], foreR: [-34 + 30 * sin(t), 0, 0], thighL: [-52 - 30 * sin(t, 0.5), 0, 14], thighR: [-52 + 30 * sin(t, 0.5), 0, -14], shinL: [70 + 26 * sin(t, 0.5), 0, 0], shinR: [70 - 26 * sin(t, 0.5), 0, 0], spine: [6, 0, 5 * sin(t)], head: [-24, 0, 0] })],
  crouch: [2.4, 1, (t) => ({ ...crouchPose, chest: [10 + 1.5 * sin(t), 0, 0] })],
  dodge: [0.6, 0, (t) => poses(t, [[0, REST], [0.3, { ...crouchPose, hips: [0, 0, 24], spine: [16, 0, 16], armL: [-30, 0, 60], armR: [-30, 0, -20] }], [0.7, { ...crouchPose, hips: [0, 0, 12] }], [1, REST]])],
  attack: [0.75, 0, (t) => poses(t, [[0, guard], [0.32, { ...guard, chest: [-6, 44, 0], spine: [0, 20, 0], armR: [-165, 0, -26], foreR: [-78, 0, 0] }], [0.52, { ...guard, chest: [24, -42, 0], spine: [16, -22, 0], armR: [-46, 0, 26], foreR: [-8, 0, 0], thighL: [-40, 0, 4], shinL: [34, 0, 0], thighR: [26, 0, -4] }], [0.68, { ...guard, chest: [22, -46, 0], spine: [14, -24, 0], armR: [-26, 0, 34], foreR: [-14, 0, 0], thighL: [-38, 0, 4], shinL: [34, 0, 0], thighR: [24, 0, -4] }], [1, guard]])],
  block: [1.6, 1, (t) => ({ ...guard, armL: [-72 + sin(t), 0, -14], armR: [-68 + sin(t), 0, 14], foreL: [-104, 0, 0], foreR: [-108, 0, 0], head: [8, 0, 0] })],
  hit: [0.45, 0, (t) => poses(t, [[0, REST], [0.25, { spine: [-14, 12, 0], chest: [-16, 10, 0], head: [-20, 0, 0], ...sides({ arm: [-20, 0, 36], fore: [-44, 0, 0] }), thighL: [-14, 0, 0], shinL: [24, 0, 0], thighR: [10, 0, 0], shinR: [12, 0, 0] }], [1, REST]])],
  death: [1.4, 0, (t) => poses(t, [[0, REST], [0.3, { ...crouchPose, spine: [-10, 0, 0], head: [-20, 0, 0] }], [0.75, { hips: [-88, 0, 0], ...sides({ arm: [-30, 0, 70], fore: [-24, 0, 0], thigh: [-6, 0, 8], shin: [18, 0, 0] }), head: [8, 10, 0] }], [1, { hips: [-88, 0, 0], ...sides({ arm: [-6, 0, 76], fore: [-16, 0, 0], thigh: [-2, 0, 10], shin: [8, 0, 0] }), head: [4, 14, 0] }]]), 'lie'],
  swim: [1.3, 1, (t) => ({ hips: [76, 0, 0], head: [-54, 0, 0], armL: [-180 + 80 * up(sin(t)), 0, 20 + 60 * up(sin(t, 0.15))], armR: [-180 + 80 * up(sin(t)), 0, -20 - 60 * up(sin(t, 0.15))], foreL: [-30 * up(sin(t)), 0, 0], foreR: [-30 * up(sin(t)), 0, 0], thighL: [18 * sin(t * 2), 0, 0], thighR: [-18 * sin(t * 2), 0, 0], shinL: [16 + 12 * sin(t * 2, 0.3), 0, 0], shinR: [16 - 12 * sin(t * 2, 0.3), 0, 0], footL: [40, 0, 0], footR: [40, 0, 0] }), 'float'],
  interact: [1, 0, (t) => poses(t, [[0, REST], [0.4, { ...REST, spine: [14, -10, 0], armR: [-72, 0, 4], foreR: [-16, 0, 0], head: [8, 0, 0] }], [0.6, { ...REST, spine: [16, -12, 0], armR: [-64, 0, 4], foreR: [-28, 0, 0], head: [8, 0, 0] }], [1, REST]])],
  celebrate: [1.1, 1, (t) => ({ ...sides({ arm: [-160 + 12 * sin(t * 2), 0, 22], fore: [-24 - 16 * sin(t * 2), 0, 0], thigh: [-10 - 10 * up(sin(t * 2)), 0, 5], shin: [18 + 20 * up(sin(t * 2)), 0, 0] }), chest: [-8, 8 * sin(t), 0], head: [-10, 0, 6 * sin(t)] }), (t) => 0.06 * up(-sin(t * 2))],
};
const tail = (t, amp, lift = 0) => Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`tail${i + 1}`, [lift, amp * sin(t, -i * 0.09), 0]]));
const gait = (t, a, bend, off) => { // off: when each foot starts, as a share of the cycle
  const out = {};
  for (const [k, u, l, p, s] of [['L', 'foreleg', 'forearm', 'forepaw', off[0]], ['R', 'foreleg', 'forearm', 'forepaw', off[1]], ['L', 'thigh', 'shin', 'foot', off[2]], ['R', 'thigh', 'shin', 'foot', off[3]]]) {
    const front = u === 'foreleg', lift = up(sin(t + s, 0.25));
    out[u + k] = [-a * sin(t + s) + (front ? -bend * 0.25 * lift : 0), 0, 0]; out[l + k] = [front ? bend * lift : bend * 0.9 * lift, 0, 0]; out[p + k] = [front ? bend * 0.4 * lift : -bend * 0.5 * lift, 0, 0];
  }
  return out;
};
const flat4 = { forelegL: [-60, 0, 14], forelegR: [-60, 0, -14], thighL: [-50, 0, 14], thighR: [-50, 0, -14], forearmL: [30, 0, 0], forearmR: [30, 0, 0], shinL: [40, 0, 0], shinR: [40, 0, 0] };
const flap = (t, a, fold = 0) => ({ wingL: [0, 0, a * sin(t) - fold], wingR: [0, 0, -a * sin(t) + fold], wingmidL: [0, 0, a * 0.7 * sin(t, -0.12) + fold * 0.8], wingmidR: [0, 0, -a * 0.7 * sin(t, -0.12) - fold * 0.8], wingtipL: [0, 0, a * 0.6 * sin(t, -0.22)], wingtipR: [0, 0, -a * 0.6 * sin(t, -0.22)] });
const BEAST_MOVES = {
  idle: [3.2, 1, (t) => ({ chest: [1.2 * sin(t), 0, 0], neck: [2 * sin(t, 0.1), 3 * sin(t), 0], head: [-2 * sin(t, 0.1), 4 * sin(t, 0.15), 0], earL: [6 * up(sin(t * 3)), 0, 0], earR: [6 * up(sin(t * 3, 0.4)), 0, 0], ...tail(t, 12), ...flap(t, 2, 0) })],
  walk: [1.1, 1, (t) => ({ ...gait(t, 22, 42, [0, 0.5, 0.25, 0.75]), neck: [3 * sin(t * 2), 0, 0], head: [-3 * sin(t * 2), 0, 0], spine: [0, 3 * sin(t), 0], ...tail(t, 10), ...flap(t, 3) })],
  run: [0.62, 1, (t) => ({ ...gait(t, 34, 66, [0, 0.5, 0.5, 0]), neck: [8, 0, 0], head: [-8, 0, 0], spine: [3 * sin(t * 2), 0, 0], ...tail(t, 8, 8), ...flap(t, 4) }), 0.03],
  sprint: [0.46, 1, (t) => ({ ...gait(t, 48, 84, [0, 0.12, 0.55, 0.67]), hips: [-6 * sin(t), 0, 0], spine: [11 * sin(t), 0, 0], chest: [5 * sin(t), 0, 0], neck: [12 - 6 * sin(t), 0, 0], head: [-10, 0, 0], ...tail(t, 5, 14), ...flap(t, 4) }), 0.05],
  jump: [0.85, 0, (t) => poses(t, [[0, {}], [0.25, { hips: [-4, 0, 0], ...sides({ foreleg: [-30, 0, 0], forearm: [44, 0, 0], thigh: [-34, 0, 0], shin: [46, 0, 0] }) }], [0.6, { hips: [-14, 0, 0], ...sides({ foreleg: [-64, 0, 0], forearm: [40, 0, 0], thigh: [50, 0, 0], shin: [6, 0, 0] }), neck: [-10, 0, 0] }], [1, { hips: [10, 0, 0], ...sides({ foreleg: [-40, 0, 0], forearm: [8, 0, 0], thigh: [-10, 0, 0], shin: [30, 0, 0] }) }]]), (t) => 0.4 * up(Math.sin((t - 0.28) / 0.72 * Math.PI))],
  attack: [0.8, 0, (t) => poses(t, [[0, {}], [0.3, { ...sides({ foreleg: [-24, 0, 0], forearm: [40, 0, 0], thigh: [-24, 0, 0], shin: [32, 0, 0] }), neck: [-20, 0, 0], head: [-10, 0, 0], jaw: [24, 0, 0] }], [0.5, { chest: [10, 0, 0], neck: [32, 0, 0], head: [-14, 0, 0], jaw: [34, 0, 0], ...sides({ foreleg: [-34, 0, 0], forearm: [10, 0, 0], thigh: [28, 0, 0], shin: [4, 0, 0] }) }], [0.62, { neck: [34, 0, 0], head: [-8, 0, 0], jaw: [0, 0, 0], ...sides({ foreleg: [-30, 0, 0], thigh: [22, 0, 0] }) }], [1, {}]])],
  hit: [0.45, 0, (t) => poses(t, [[0, {}], [0.3, { spine: [0, 14, 0], neck: [-24, 18, 0], head: [-10, 0, 0], ...sides({ foreleg: [14, 0, 0], forearm: [20, 0, 0], thigh: [-14, 0, 0], shin: [22, 0, 0] }) }], [1, {}]])],
  crouch: [2.4, 1, (t) => ({ ...sides({ foreleg: [-46, 0, 0], forearm: [84, 0, 0], thigh: [-46, 0, 0], shin: [78, 0, 0], foot: [-30, 0, 0], forepaw: [-34, 0, 0] }), neck: [18, 0, 0], head: [-14, 3 * sin(t), 0], ...tail(t, 8) })],
  death: [1.3, 0, (t) => poses(t, [[0, {}], [0.35, { ...flat4, neck: [20, 0, 0] }], [0.8, { hips: [0, 0, 86], ...sides({ foreleg: [-20, 0, 0], forearm: [26, 0, 0], thigh: [-14, 0, 0], shin: [22, 0, 0] }), neck: [12, 0, 6] }], [1, { hips: [0, 0, 88], ...sides({ foreleg: [-14, 0, 0], forearm: [18, 0, 0], thigh: [-8, 0, 0], shin: [16, 0, 0] }), neck: [18, 0, 8] }]]), 'lie'],
  swim: [0.9, 1, (t) => ({ ...gait(t, 40, 60, [0, 0.5, 0.5, 0]), neck: [-18, 0, 0], head: [10, 0, 0], ...tail(t, 16) }), 'float'],
  interact: [1.4, 0, (t) => poses(t, [[0, {}], [0.4, { neck: [52, 0, 0], head: [16, 0, 0] }], [0.7, { neck: [50, 6, 0], head: [20, 0, 0], jaw: [12, 0, 0] }], [1, {}]])],
  celebrate: [0.9, 1, (t) => ({ neck: [-12 + 6 * sin(t * 2), 0, 0], ...sides({ foreleg: [-12 - 12 * up(sin(t * 2)), 0, 0], forearm: [20 * up(sin(t * 2)), 0, 0] }), ...tail(t * 2, 26) })],
};
const WING_MOVES = {
  fly: [0.9, 1, (t) => ({ ...flap(t, 42), ...sides({ thigh: [40, 0, 0], shin: [30, 0, 0], foreleg: [30, 0, 0], forearm: [50, 0, 0] }), chest: [3 * sin(t, 0.25), 0, 0], ...tail(t, 6) }), (t) => 0.5 - 0.06 * sin(t, 0.1)],
  glide: [2.6, 1, (t) => ({ ...flap(t, 4), ...sides({ thigh: [50, 0, 0], shin: [34, 0, 0], foreleg: [40, 0, 0], forearm: [40, 0, 0] }), hips: [0, 0, 5 * sin(t)], ...tail(t, 5) }), 0.5],
};
const folded = (t = 0, k = 1) => ({ wingL: [0, 62 * k, -34 * k + 2 * sin(t)], wingR: [0, -62 * k, 34 * k - 2 * sin(t)], wingmidL: [0, 40 * k, 0], wingmidR: [0, -40 * k, 0] });
const hop = (t, a, b) => ({ thighL: [-a * sin(t), 0, 0], thighR: [a * sin(t), 0, 0], shinL: [b * up(sin(t, 0.25)), 0, 0], shinR: [b * up(sin(t, 0.75)), 0, 0], footL: [a * sin(t) - b * up(sin(t, 0.25)), 0, 0], footR: [-a * sin(t) - b * up(sin(t, 0.75)), 0, 0] });
const BIRD_MOVES = {
  idle: [2.6, 1, (t) => ({ ...folded(t), neck: [2 * sin(t), 0, 0], head: [0, 18 * Math.tanh(3 * sin(t)), 0], tail1: [4 * sin(t * 2), 0, 0] })],
  walk: [0.8, 1, (t) => ({ ...folded(t), ...hop(t, 28, 44), neck: [12 * sin(t * 2), 0, 0], head: [-12 * sin(t * 2), 0, 0] })],
  run: [0.5, 1, (t) => ({ ...folded(t, 0.7), ...hop(t, 40, 66), chest: [10, 0, 0], neck: [10 * sin(t * 2), 0, 0] }), 0.02],
  ...WING_MOVES,
  attack: [0.6, 0, (t) => poses(t, [[0, folded()], [0.35, { ...folded(0, 0.3), neck: [-28, 0, 0], jaw: [20, 0, 0] }], [0.55, { ...folded(0, 0.2), chest: [16, 0, 0], neck: [44, 0, 0], jaw: [26, 0, 0] }], [1, folded()]])],
  hit: [0.4, 0, (t) => poses(t, [[0, folded()], [0.3, { ...folded(0, 0.2), chest: [-16, 0, 0], neck: [-20, 12, 0] }], [1, folded()]])],
  death: [1.1, 0, (t) => poses(t, [[0, folded()], [0.7, { hips: [0, 0, 92], ...sides({ thigh: [-30, 0, 0], shin: [50, 0, 0] }), neck: [24, 0, 0] }], [1, { hips: [0, 0, 94], ...sides({ thigh: [-20, 0, 0], shin: [40, 0, 0] }), neck: [30, 0, 0] }]]), 'lie'],
};
const legs6 = (t, a, lift) => Object.fromEntries(['a', 'b', 'c'].flatMap((k, i) => ['L', 'R'].flatMap((s, j) => { const p = ((i + j) % 2) / 2, m = j ? -1 : 1; return [[`leg${k}${s}`, [0, m * -a * sin(t, p), m * lift * up(sin(t, p + 0.25))]], [`knee${k}${s}`, [0, 0, m * -lift * 0.5 * up(sin(t, p + 0.25))]]]; })));
const INSECT_MOVES = {
  idle: [2, 1, (t) => ({ ...legs6(0, 0, 0), feelerL: [10 * sin(t), 8 * sin(t, 0.2), 0], feelerR: [10 * sin(t, 0.3), 8 * sin(t, 0.6), 0], tail1: [3 * sin(t), 0, 0] })],
  walk: [0.6, 1, (t) => ({ ...legs6(t, 18, 22), feelerL: [10 * sin(t), 0, 0], feelerR: [-10 * sin(t), 0, 0], tail1: [0, 3 * sin(t), 0] })],
  run: [0.32, 1, (t) => ({ ...legs6(t, 26, 28), tail1: [0, 4 * sin(t), 0] })],
  attack: [0.6, 0, (t) => poses(t, [[0, {}], [0.35, { hips: [-16, 0, 0], jaw: [-30, 0, 0] }], [0.55, { hips: [12, 0, 0], head: [20, 0, 0], jaw: [26, 0, 0] }], [1, {}]])],
  hit: [0.35, 0, (t) => poses(t, [[0, {}], [0.3, { hips: [-10, 12, 0] }], [1, {}]])],
  death: [1, 0, (t) => poses(t, [[0, {}], [0.6, { hips: [0, 0, 178], ...Object.fromEntries(['a', 'b', 'c'].flatMap((k) => [[`knee${k}L`, [0, 0, -70]], [`knee${k}R`, [0, 0, 70]]])) }], [1, { hips: [0, 0, 180], ...Object.fromEntries(['a', 'b', 'c'].flatMap((k) => [[`knee${k}L`, [0, 0, -84]], [`knee${k}R`, [0, 0, 84]]])) }]]), 'lie'],
};
const wave = (t, a, turns = 1.4) => Object.fromEntries([['hips', [0, a * 0.6 * sin(t), 0]], ...Array.from({ length: 10 }, (_, i) => [`body${i + 1}`, [0, a * sin(t, -(i + 1) / 11 * turns), 0]]), ['head', [0, -a * 0.8 * sin(t, -turns), 0]]]);
const rear = { body7: [-14, 0, 0], body8: [-20, 0, 0], body9: [-20, 0, 0], body10: [16, 0, 0], head: [34, 0, 0] };
const SERPENT_MOVES = {
  idle: [3.4, 1, (t) => wave(t, 7)], walk: [1.5, 1, (t) => wave(t, 24)], run: [0.8, 1, (t) => wave(t, 30)], swim: [1.2, 1, (t) => wave(t, 28, 1.8), 'float'],
  attack: [0.7, 0, (t) => poses(t, [[0, {}], [0.4, { ...rear, jaw: [30, 0, 0] }], [0.58, { body8: [-6, 0, 0], body9: [4, 0, 0], head: [2, 0, 0], jaw: [44, 0, 0] }], [0.7, { body8: [-4, 0, 0], body9: [4, 0, 0] }], [1, {}]])],
  block: [2, 1, (t) => ({ ...wave(t, 5), ...rear, jaw: [10 + 6 * sin(t * 2), 0, 0] })],
  hit: [0.4, 0, (t) => poses(t, [[0, {}], [0.3, { body6: [0, 26, 0], body8: [-12, -30, 0] }], [1, {}]])],
  death: [1.2, 0, (t) => poses(t, [[0, {}], [0.6, { hips: [0, 0, 120], body4: [0, 40, 0], body7: [0, -44, 0] }], [1, { hips: [0, 0, 176], body4: [0, 44, 0], body7: [0, -48, 0] }]]), 'lie'],
};
const wheels = (v) => ({ wheelFL: [v, 0, 0], wheelFR: [v, 0, 0], wheelBL: [v, 0, 0], wheelBR: [v, 0, 0] });
const VEHICLE_MOVES = {
  idle: [0.5, 1, (t) => ({ body: [0.3 * sin(t * 2), 0, 0.35 * sin(t)] })],
  walk: [1.2, 1, (t) => ({ ...wheels(360 * t), body: [0.4 * sin(t * 2), 0, 0.4 * sin(t)] })],
  run: [0.4, 1, (t) => ({ ...wheels(360 * t), body: [0.8 * sin(t * 2), 0, 0.5 * sin(t)] })],
  hit: [0.4, 0, (t) => poses(t, [[0, {}], [0.3, { body: [-5, 0, 4] }], [1, {}]])],
  interact: [0.7, 0, (t) => poses(t, [[0, {}], [0.4, { body: [4, 0, 0] }], [1, {}]])],
};
const CUSTOM_MOVES = {
  idle: [2.8, 1, (t) => ({ spine: [2 * sin(t), 0, 2 * sin(t, 0.2)], chest: [2 * sin(t, 0.1), 0, 2 * sin(t, 0.3)], head: [2 * sin(t, 0.2), 3 * sin(t), 0] })],
  interact: [0.8, 0, (t) => poses(t, [[0, {}], [0.4, { spine: [12, 0, 0], chest: [10, 0, 0] }], [1, {}]])],
  hit: [0.4, 0, (t) => poses(t, [[0, {}], [0.3, { spine: [-10, 0, 0], chest: [-8, 0, 0] }], [1, {}]])],
  death: [1, 0, (t) => poses(t, [[0, {}], [1, { hips: [84, 0, 0] }]])],
  celebrate: [0.8, 1, (t) => ({ spine: [0, 14 * sin(t), 0], chest: [0, 0, 8 * sin(t * 2)] })],
};
const MOVES = { biped: BIPED_MOVES, beast: BEAST_MOVES, bird: BIRD_MOVES, insect: INSECT_MOVES, serpent: SERPENT_MOVES, vehicle: VEHICLE_MOVES, custom: CUSTOM_MOVES };
const movesOf = (rig) => { const r = RIGS[rig] ?? RIGS.custom; return r.wings ? { ...MOVES[r.moves], ...WING_MOVES } : MOVES[r.moves]; };
export const clipNames = (rig) => Object.keys(movesOf(rig));
export const FEET = /^(foot|toe|forepaw)|^(footLeft|footRight)$/;

// which way a limb points when a movement says "no turn"
const HANG = /^(arm|fore|hand|thigh|shin|foreleg|forearm)[LR]$/;
/** Names other tools give the same joints (Mixamo, Meshy, Tripo, Blender), as ours. */
export function roleOf(name) {
  const plain = String(name).replace(/^.*[:|]/, '').replace(/^(mixamorig|bip0?1?|def|org)[-_. ]*/i, '');
  if (/^(hips|spine|chest|neck|head|jaw|saddle|seat|body|tail\d+|body\d+)$|^(shoulder|arm|fore|hand|grip|thigh|shin|foot|toe|eye|ear|foreleg|forearm|forepaw|wing|wingmid|wingtip|feeler|leg[abc]|knee[abc]|foot[abc]|wheel[FB])[LR]$/.test(plain)) return plain;
  const low = plain.toLowerCase(), side = /(^|[^a-z])l(eft)?([^a-z]|$)|left/.test(low) ? 'L' : /(^|[^a-z])r(ight)?([^a-z]|$)|right/.test(low) ? 'R' : '';
  const s = low.replace(/left|right/g, '').replace(/(^|[^a-z])[lr]([^a-z]|$)/g, '$1$2').replace(/[^a-z0-9]/g, '');
  if (side) {
    if (/^(shoulder|clavicle)/.test(s)) return `shoulder${side}`;
    if (/^(forearm|lowerarm|elbow)/.test(s)) return `fore${side}`;
    if (/^(arm|upperarm)(1|01)?$/.test(s)) return `arm${side}`;
    if (/^(hand|wrist)$/.test(s)) return `hand${side}`;
    if (/^(upleg|upperleg|thigh)/.test(s)) return `thigh${side}`;
    if (/^(leg|lowerleg|shin|calf|knee)$/.test(s)) return `shin${side}`;
    if (/^(foot|ankle)$/.test(s)) return `foot${side}`;
    if (/^(toe|toebase|ball)$/.test(s)) return `toe${side}`;
    return null;
  }
  if (/^(hips?|pelvis|root)$/.test(s)) return 'hips';
  if (/^(spine|spine0?1?|waist)$/.test(s)) return s === 'spine' || s === 'waist' ? 'spine' : 'chest';
  if (/^(spine0?[2-9]|chest|upperchest|torso)$/.test(s)) return 'chest';
  if (/^neck/.test(s)) return 'neck';
  if (/^head$/.test(s)) return 'head';
  if (/^jaw/.test(s)) return 'jaw';
  return null;
}

/**
 * How a skeleton stands at rest, by role: what makes one movement fit any body.
 * list: [{ name, parent (index or -1), position: [x,y,z], quaternion: [x,y,z,w] }] in the model's space.
 */
export function readSkeleton(THREE, list, roles = {}) {
  const bones = list.map((b, i) => ({ ...b, index: i, role: roles[b.name] ?? roleOf(b.name), at: new THREE.Vector3(...b.position), rest: new THREE.Quaternion(...b.quaternion), lean: new THREE.Quaternion() }));
  const seen = new Set();
  for (const b of bones) { if (seen.has(b.role)) b.role = null; if (b.role) seen.add(b.role); }
  const by = new Map(bones.filter((b) => b.role).map((b) => [b.role, b]));
  for (const b of bones) {
    let up = bones[b.parent];
    while (up && !up.role) up = bones[up.parent];
    b.above = up ?? null;
    if (!b.role || !HANG.test(b.role)) continue;
    const kid = bones.find((k) => k.parent === b.index && k.role && !/^(eye|jaw)/.test(k.role)) ?? bones.find((k) => k.parent === b.index);
    const from = kid ? kid.at.clone().sub(b.at) : b.above ? b.at.clone().sub(b.above.at) : new THREE.Vector3(0, -1, 0);
    // legs of animals are bent at rest and should stay so; arms are held out only for skinning
    if (from.lengthSq() > 1e-10 && /^(arm|fore|hand)[LR]$/.test(b.role)) b.lean.setFromUnitVectors(from.normalize(), new THREE.Vector3(0, -1, 0));
  }
  const ys = bones.map((b) => b.at.y);
  return { bones, by, height: Math.max(1e-3, Math.max(...ys) - Math.min(...ys)) };
}

/** One frame: turns by role into the local rotation of every bone, and where each bone then is. */
function poseSkeleton(THREE, sk, turns, q) {
  const e = new THREE.Euler(), want = new THREE.Quaternion();
  const local = [], world = [], at = [];
  for (const b of sk.bones) {
    const p = sk.bones[b.parent], rest = p ? p.rest.clone().invert().multiply(b.rest) : b.rest.clone();
    if (b.role && (turns[b.role] || b.lean.w < 0.9999 || (b.above && b.above.lean.w < 0.9999))) {
      const t = turns[b.role] ?? [0, 0, 0];
      want.setFromEuler(e.set(t[0] * RAD, t[1] * RAD, t[2] * RAD, 'YXZ'));
      // a bone with no role between two that have one moves with the upper one
      const l = (p ? p.rest.clone().invert() : new THREE.Quaternion());
      if (b.above) l.multiply(b.above.lean.clone().invert());
      local.push(l.multiply(want).multiply(b.lean).multiply(b.rest));
    } else local.push(rest);
    world.push(p ? world[b.parent].clone().multiply(local.at(-1)) : local.at(-1).clone());
    at.push(p ? at[b.parent].clone().add(b.at.clone().sub(p.at).applyQuaternion(p.rest.clone().invert()).applyQuaternion(world[b.parent])) : b.at.clone());
  }
  return { local, world, at, q };
}

/** The share of a step for which a foot stands still on the ground. */
const STANDS = { walk: 0.6, run: 0.4, sprint: 0.32 };
/**
 * Plans the steps of a walk or run: a foot stays where it was put while it stands, then swings over to the next place,
 * and hip and knee bend to follow it. The drawn movement gives the rhythm, the length of the step and how high feet go.
 * With no share of standing (0) every foot stays where it is: for blows and hits taken on the spot.
 * Changes the frames and how far the body is lowered; returns how fast the body travels, or 0 when there are no such legs.
 */
function steps(THREE, sk, frames, shift, time, stand) {
  const n = frames.length - 1, V = THREE.Vector3, Q = THREE.Quaternion, legs = [];
  for (const [a, b, c] of [['thigh', 'shin', 'foot'], ['foreleg', 'forearm', 'forepaw']]) for (const s of ['L', 'R']) {
    const [hip, knee, foot] = [a, b, c].map((r) => sk.by.get(r + s)); if (!hip || !knee || !foot) continue;
    const z = frames.map((f) => f.at[foot.index].z), y = frames.map((f, i) => f.at[foot.index].y + shift[i]); let first = 0, side = 0;
    for (let i = 0; i < n; i++) { if (z[i] > z[first]) first = i; const f = frames[i], x = f.at[knee.index].clone().sub(f.at[hip.index]).cross(f.at[foot.index].clone().sub(f.at[knee.index])).x; if (Math.abs(x) > Math.abs(side)) side = x; }
    legs.push({ hip, knee, foot, first: first / n, side: Math.sign(side) || 1, span: Math.max(...z) - Math.min(...z), rise: Math.max(...y) - foot.at.y, thigh: hip.at.distanceTo(knee.at), shin: knee.at.distanceTo(foot.at) });
  }
  if (legs.length < 2) return 0;
  const long = Math.min(...legs.map((l) => l.thigh + l.shin)), span = Math.min(legs.reduce((s, l) => s + l.span, 0) / legs.length, long * 1.1);
  if (stand && !(span > long * 0.05)) return 0;
  const plan = legs.map((l) => Array.from({ length: n + 1 }, (_, i) => {
    const u = (((i % n) / n - l.first) % 1 + 1) % 1, at = l.foot.at.clone(); if (!stand) return { at, flat: 1 }; if (u <= stand) { at.z += span * (0.5 - u / stand); return { at, flat: 1 }; }
    const s = (u - stand) / (1 - stand), m = -Math.min(0.6, (1 - stand) / stand) * span; // leaves and lands with the ground's own pace
    at.z += span * (-0.5 + s * s * (3 - 2 * s)) + m * (s ** 3 - 2 * s * s + s) + m * (s ** 3 - s * s); at.y += clamp(l.rise, long * 0.2, long * 0.45) * Math.sin(Math.PI * s) ** 0.7;
    return { at, flat: 1 - ease(clamp(Math.min(s, 1 - s) / 0.25, 0, 1)) };
  }));
  // the body comes down as far as the standing legs need, smoothly
  const most = frames.map((f, i) => Math.min(shift[i], ...legs.map((l, k) => { if (plan[k][i].at.y > l.foot.at.y + 1e-6) return Infinity; const g = plan[k][i].at, h = f.at[l.hip.index]; return g.y + Math.sqrt(Math.max(0, ((l.thigh + l.shin) * 0.995) ** 2 - (g.z - h.z) ** 2 - (g.x - h.x) ** 2)) - h.y; })));
  const W = Math.max(1, Math.round(n / 14)), near = (list, i, how) => how(Array.from({ length: 2 * W + 1 }, (_, k) => list[stand ? ((i + k - W) % n + n) % n : clamp(i + k - W, 0, n)]));
  const least = most.map((_, i) => near(most, i, (l) => Math.min(...l)));
  least.forEach((_, i) => { shift[i] = near(least, i, (l) => l.reduce((s, v) => s + v, 0) / l.length); });
  const follow = (f) => sk.bones.forEach((b, i) => { const p = sk.bones[b.parent]; if (!p) return; f.world[i] = f.world[b.parent].clone().multiply(f.local[i]); f.at[i] = f.at[b.parent].clone().add(b.at.clone().sub(p.at).applyQuaternion(p.rest.clone().invert()).applyQuaternion(f.world[b.parent])); });
  const face = (f, b, world) => { const p = sk.bones[b.parent]; f.local[b.index] = p ? f.world[b.parent].clone().invert().multiply(world) : world.clone(); if (!p) f.world[b.index] = world.clone(); follow(f); };
  const aim = (f, b, end, to) => { const o = f.at[b.index]; face(f, b, new Q().setFromUnitVectors(f.at[end.index].clone().sub(o).normalize(), to.clone().sub(o).normalize()).multiply(f.world[b.index])); };
  frames.forEach((f, i) => legs.forEach((l, k) => {
    const goal = plan[k][i].at.clone(); goal.y -= shift[i]; const drawn = f.world[l.foot.index].clone(), o = f.at[l.hip.index].clone(), way = goal.clone().sub(o), far = clamp(way.length(), Math.abs(l.thigh - l.shin) + 1e-4, (l.thigh + l.shin) * 0.9995); way.normalize();
    const along = (l.thigh ** 2 - l.shin ** 2 + far ** 2) / (2 * far), out = Math.sqrt(Math.max(0, l.thigh ** 2 - along ** 2));
    aim(f, l.hip, l.knee, o.clone().addScaledVector(way, along).addScaledVector(way.clone().cross(new V(l.side, 0, 0)).normalize(), out));
    aim(f, l.knee, l.foot, o.clone().addScaledVector(way, far));
    face(f, l.foot, drawn.slerp(l.foot.rest, plan[k][i].flat));
  }));
  return stand ? span / (stand * time) : 0;
}

/**
 * A ready-made movement for a skeleton, as an AnimationClip. userData.speed is how fast the body must travel for its feet
 * not to slide (in the model's own units a second); `rootMotion` puts that travel in the clip.
 * `turns(t)`: use a movement of your own instead, e.g. frames written by the genie.
 */
export function makeClip(THREE, sk, rig, name, { turns, seconds, loop, rootMotion = false, title, lift: raise } = {}) {
  const [length, cycles, shape, lift] = turns ? [seconds ?? 1, loop ?? true, turns, raise] : movesOf(rig)[name] ?? movesOf(rig).idle;
  const time = seconds ?? length, loops = loop ?? !!cycles, count = Math.max(STANDS[name] ? 16 : 8, Math.min(48, Math.round(time * 24)));
  const feet = sk.bones.filter((b) => b.role && FEET.test(b.role));
  const low = (at) => Math.min(...feet.map((b) => at[b.index].y - b.at.y));
  const root = sk.by.get('hips') ?? sk.bones[0];
  const times = [], frames = [], shift = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count, f = poseSkeleton(THREE, sk, shape(loops && i === count ? 0 : t));
    if (loops && i === count && Object.keys(shape(1)).some((k) => /^wheel/.test(k))) Object.assign(f, poseSkeleton(THREE, sk, shape(1)));
    let y = 0;
    if (lift === 'lie') { // the body comes down until its lowest joint rests a little above the floor
      const floor = Math.min(...sk.bones.map((b) => b.at.y)), body = Math.min(...f.at.map((p) => p.y));
      y = (floor + sk.height * 0.05 * ease(t)) - body; if (t < 0.3 && feet.length) y = y * (t / 0.3) - low(f.at) * (1 - t / 0.3);
    } else if (lift === 'float' || !feet.length) y = 0;
    else y = -low(f.at) + (typeof lift === 'function' ? lift(t) : typeof lift === 'number' ? lift * Math.abs(sin(t)) : 0) * sk.height;
    times.push(t * time); frames.push(f); shift.push(y);
  }
  // the foot on the ground goes backward as fast as the body should go forward
  let gone = 0, spent = 0;
  if (loops && feet.length && /^(walk|run|sprint)$/.test(name)) for (let i = 1; i <= count; i++) {
    const g = feet.reduce((a, b) => (frames[i].at[a.index].y - a.at.y <= frames[i].at[b.index].y - b.at.y ? a : b));
    const dz = frames[i - 1].at[g.index].z - frames[i].at[g.index].z;
    if (dz > 0) { gone += dz; spent += time / count; }
  }
  let speed = spent ? gone / spent : 0;
  if (!turns && (name === 'hit' || (name === 'attack' && sk.by.has('forelegL')))) steps(THREE, sk, frames, shift, time, 0);
  if (!turns && loops && STANDS[name]) speed = steps(THREE, sk, frames, shift, time, STANDS[name]) || speed;
  const tracks = [];
  for (const b of sk.bones) {
    const rest = frames[0].local[b.index];
    if (!b.role && frames.every((f) => f.local[b.index].angleTo(rest) < 1e-4)) continue;
    const values = [];
    let last = null;
    for (const f of frames) { const q = f.local[b.index]; if (last && last.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w); last = q; values.push(q.x, q.y, q.z, q.w); }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, values));
  }
  const parent = sk.bones[root.parent], turn = parent ? parent.rest.clone().invert() : new THREE.Quaternion();
  const base = root.at.clone().sub(parent?.at ?? new THREE.Vector3());
  tracks.push(new THREE.VectorKeyframeTrack(`${root.name}.position`, times, frames.flatMap((_, i) => base.clone().add(new THREE.Vector3(0, shift[i], rootMotion ? speed * times[i] : 0)).applyQuaternion(turn).toArray())));
  const clip = new THREE.AnimationClip(title ?? name, time, tracks);
  clip.userData = { speed: Math.round(speed * 1000) / 1000, loop: loops, ...(rootMotion ? { rootMotion: true } : {}) };
  return clip;
}

/** Movement written as key poses, e.g. by the genie: { seconds, loop, keys: [{ at: 0..1, turns: { armL: [x,y,z] }, lift }] }. */
export function clipFromKeys(THREE, sk, raw, title) {
  const keys = (Array.isArray(raw?.keys) ? raw.keys : []).slice(0, 40).map((k) => ({ at: num(k?.at, 0, 0, 1), lift: num(k?.lift, 0, -1, 3),
    turns: Object.fromEntries(Object.entries(k?.turns && typeof k.turns === 'object' ? k.turns : {}).slice(0, LIMITS.joints).filter(([j]) => sk.by.has(j)).map(([j, v]) => [j, vec(v).map((x) => clamp(x, -360, 360))])) })).sort((a, b) => a.at - b.at);
  if (!keys.length || !keys.some((k) => Object.keys(k.turns).length)) throw new Error('That movement moves no joint of this skeleton');
  if (keys[0].at > 0) keys.unshift({ ...keys[0], at: 0 });
  const loop = raw.loop !== false;
  if (keys.at(-1).at < 1) keys.push({ ...(loop ? keys[0] : keys.at(-1)), at: 1 });
  const list = keys.map((k) => [k.at, { ...k.turns, '^': [k.lift, 0, 0] }]);
  const grounded = raw.grounded !== false;
  return makeClip(THREE, sk, 'custom', 'keys', { title, seconds: num(raw.seconds, 1, 0.1, 12), loop, turns: (t) => poses(t, list), lift: grounded ? (t) => poses(t, list)['^'][0] : 'float' });
}

// ---------------------------------------------------------------- a model from a recipe
/** Skeleton, skin and movements for sculpted parts, or plain meshes when the recipe has no rig. */
export function buildModel(THREE, raw, o = {}) {
  const made = sculpt(raw, o), { recipe } = made;
  const root = new THREE.Group();
  root.name = recipe.name;
  const materials = Object.fromEntries(Object.entries(recipe.materials).map(([name, m]) => {
    const mat = new THREE.MeshStandardMaterial({ color: m.color, metalness: m.metal, roughness: m.rough, flatShading: recipe.flat, ...(m.glow ? { emissive: m.glow, emissiveIntensity: 1 } : {}), ...(m.alpha ? { transparent: true, opacity: m.alpha } : {}) });
    mat.name = name;
    if (m.surface) mat.userData.surface = m.surface;
    return [name, mat];
  }));
  const joints = recipe.rig ? fitRig(recipe.rig, made.box, recipe.joints) : null;
  const bones = joints?.map((j) => { const b = new THREE.Bone(); b.name = j.name; return b; }) ?? [];
  joints?.forEach((j, i) => {
    const p = joints.findIndex((k) => k.name === j.parent);
    bones[i].position.set(...(p < 0 ? j.at : j.at.map((v, q) => v - joints[p].at[q])));
    (p < 0 ? root : bones[p]).add(bones[i]);
  });
  root.updateMatrixWorld(true);
  const skeleton = joints ? new THREE.Skeleton(bones) : null;
  for (const p of made.parts) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(p.normal, 3));
    if (p.color) g.setAttribute('color', new THREE.BufferAttribute(p.color, 3));
    g.setIndex(new THREE.BufferAttribute(p.index, 1));
    let mat = materials[p.mat];
    if (p.color) { const key = `${p.mat} painted`; mat = materials[key] ??= Object.assign(mat.clone(), { vertexColors: true, name: key }); mat.color.set(0xffffff); if (!recipe.parts.some((q) => q.shapes.every((s) => s.color))) mat.color.set(materials[p.mat].color); }
    let mesh;
    if (skeleton) {
      const w = skinWeights(p.position, joints, { rigid: RIGS[recipe.rig].rigid, only: p.bone, index: p.index });
      g.setAttribute('skinIndex', new THREE.BufferAttribute(w.skinIndex, 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(w.skinWeight, 4));
      mesh = new THREE.SkinnedMesh(g, mat);
      mesh.frustumCulled = false;
    } else mesh = new THREE.Mesh(g, mat);
    mesh.name = p.name;
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    if (skeleton) mesh.bind(skeleton, new THREE.Matrix4());
  }
  let clips = [];
  if (joints && o.clips !== false) {
    const sk = readSkeleton(THREE, joints.map((j) => ({ name: j.name, parent: joints.findIndex((k) => k.name === j.parent), position: j.at, quaternion: [0, 0, 0, 1] })));
    clips = (Array.isArray(o.clips) ? o.clips : clipNames(recipe.rig)).map((n) => makeClip(THREE, sk, recipe.rig, n));
  }
  return { object: root, clips, joints, box: made.box, triangles: made.triangles, recipe };
}

// ---------------------------------------------------------------- what a model does in a game
export const KINDS = ['static', 'physics', 'player', 'enemy', 'npc', 'wildlife', 'companion', 'vehicle', 'weapon', 'collectible', 'destructible', 'platform', 'machine'];
const FACTS = ['speed', 'ground', 'near', 'health', 'time', 'attack', 'hurt', 'dead', 'use', 'jump'];
/** "speed > 2 and near < 5" as a test. Null when it is not that. */
export function readRule(text) {
  const parts = String(text ?? '').split(/\s+and\s+/i).map((p) => /^\s*(\w+)\s*(<=|>=|<|>|=|!=)\s*(-?\d+(?:\.\d+)?)\s*$/.exec(p) ?? /^\s*(\w+)\s*$/.exec(p));
  if (!parts.length || parts.some((p) => !p || !FACTS.includes(p[1]))) return null;
  const tests = parts.map(([, k, op = '>', v = '0']) => [k, op, Number(v)]);
  return (f) => tests.every(([k, op, v]) => { const x = f[k] ?? 0; return op === '<' ? x < v : op === '>' ? x > v : op === '<=' ? x <= v : op === '>=' ? x >= v : op === '=' ? x === v : x !== v; });
}
/** The usual states for a kind of thing, from the clips it has. */
export function defaultStates(clips, kind = 'static') {
  const find = (...names) => names.map((n) => clips.find((c) => c.toLowerCase() === n) ?? clips.find((c) => c.toLowerCase().replace(/[^a-z]+/g, ' ').split(' ').some((w) => w.startsWith(n)))).find(Boolean);
  const states = {}, rules = [];
  const add = (state, clip, o = {}) => { if (clip) states[state] = { clip, ...o }; };
  add('idle', find('idle') ?? (kind === 'static' ? undefined : clips[0]), { loop: true });
  add('walk', find('walk', 'slither'), { loop: true });
  add('run', find('run', 'sprint'), { loop: true });
  add('jump', find('jump')); add('fall', find('fall'), { loop: true });
  add('attack', find('attack', 'swing', 'bite')); add('hit', find('hit', 'hurt')); add('death', find('death', 'die')); add('use', find('interact', 'open', 'use'));
  const rule = (to, when, priority, blend = 0.2) => { if (states[to]) rules.push({ from: '*', to, when, priority, blend }); };
  rule('death', 'dead', 100, 0.15); rule('hit', 'hurt', 60, 0.08); rule('attack', 'attack', 50, 0.1); rule('use', 'use', 40);
  rule('jump', 'ground < 1 and jump', 32, 0.1); rule('fall', 'ground < 1', 30, 0.25); rule('run', 'speed > 4.2', 20); rule('walk', 'speed > 0.3', 10); rule('idle', 'speed <= 0.3', 0, 0.25);
  return { states, rules };
}

/** Moves between clips by rules: the highest priority that holds wins; a clip played once is finished first unless a higher one comes. */
export function stateMachine(spec, play, fire = () => {}) {
  const rules = (spec.rules ?? []).map((r) => ({ ...r, test: readRule(r.when), priority: num(r.priority, 0) })).filter((r) => r.test && spec.states?.[r.to]).sort((a, b) => b.priority - a.priority);
  const m = { state: null, time: 0, priority: -1,
    go(name, blend = 0.2, priority = 0) {
      const s = spec.states?.[name];
      if (!s || name === m.state) return;
      m.state = name; m.time = 0; m.priority = priority; m.fired = new Set();
      play(s.clip, blend, { loop: !!s.loop });
    },
    update(dt, facts) {
      const s = spec.states?.[m.state], length = num(s?.seconds, 0.7);
      m.time += dt;
      (s?.events ?? []).forEach((e, i) => { if (m.time >= num(e.at, 0) && !m.fired.has(i)) { m.fired.add(i); fire(e); } });
      const busy = s && !s.loop && m.time < length;
      const r = rules.find((r) => (r.from === '*' || r.from === m.state) && r.test({ ...facts, time: m.time }));
      if (r && (!busy || r.priority > m.priority)) m.go(r.to, num(r.blend, 0.2, 0, 3), r.priority);
      return m.state;
    } };
  return m;
}

const VERSION = 1;
export function installForge(world) {
  const { THREE } = world;
  const cache = new Map(), entities = new Map();

  /** A model from a recipe, standing on the ground. userData.play('walk') changes its movement. */
  world.forge = (recipe, o = {}) => {
    const key = JSON.stringify([recipe, o.triangles, o.clips]);
    let made = cache.get(key);
    const fresh = !made;
    if (fresh) { made = buildModel(THREE, recipe, { triangles: Math.min(num(o.triangles, num(recipe?.triangles, 4000)), 30_000), clips: o.clips }); cache.set(key, made); }
    const body = fresh ? made.object : again(made);
    const root = new THREE.Group(), inner = new THREE.Group();
    root.name = `forge:${made.recipe.name}`;
    const tall = made.box.max[1] - made.box.min[1], k = o.height ? o.height / (tall || 1) : 1;
    inner.scale.setScalar(k); inner.position.y = -made.box.min[1] * k;
    inner.add(body); root.add(inner);
    const [x, z] = o.at ?? [0, 0], ground = world.groundAt(x, z);
    root.position.set(x, o.y ?? (Number.isFinite(ground) ? ground : 0), z);
    root.rotation.y = o.rot ?? 0; root.scale.setScalar(o.scale ?? 1);
    root.userData.height = tall * k; root.userData.triangles = made.triangles; root.userData.clips = made.clips.map((c) => c.name);
    root.userData.pace = Object.fromEntries(made.clips.map((c) => [c.name, (c.userData?.speed ?? 0) * k]));
    root.userData.bone = (name) => body.getObjectByName(name) ?? null;
    root.userData.play = () => {};
    if (made.clips.length) {
      const mixer = world.anim.mixer(body, made.clips);
      root.userData.play = (...a) => mixer.play(...a);
      mixer.play(o.play ?? (made.clips.find((c) => c.name === 'idle') ?? made.clips[0]).name);
      root.addEventListener('removed', () => mixer.stop());
    }
    if (o.solid !== false) {
      const s = made.box.max.map((v, i) => (v - made.box.min[i]) * k);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(...s));
      wall.position.set((made.box.min[0] + made.box.max[0]) / 2 * k, s[1] / 2, (made.box.min[2] + made.box.max[2]) / 2 * k);
      wall.visible = false; root.add(wall);
      root.addEventListener('added', () => world.addSolid(wall)); root.addEventListener('removed', () => world.removeSolid(wall));
    }
    if (o.add !== false) world.add(root);
    return root;
  };
  /** The same shape again with a skeleton of its own, sharing geometry and materials. */
  function again(made) {
    const copy = new THREE.Group(), bones = new Map();
    copy.name = made.object.name;
    made.object.traverse((b) => { if (b.isBone) { const c = new THREE.Bone(); c.name = b.name; c.position.copy(b.position); bones.set(b, c); } });
    // at rest: the original may be in the middle of a movement
    made.joints?.forEach((j) => { const p = made.joints.find((k) => k.name === j.parent), own = [...bones].find(([b]) => b.name === j.name)[1]; own.position.set(...(p ? j.at.map((v, q) => v - p.at[q]) : j.at)); });
    for (const [b, c] of bones) (bones.get(b.parent) ?? copy).add(c);
    copy.updateMatrixWorld(true);
    let skeleton = null;
    for (const m of made.object.children) {
      if (!m.isMesh) continue;
      const c = m.isSkinnedMesh ? new THREE.SkinnedMesh(m.geometry, m.material) : new THREE.Mesh(m.geometry, m.material);
      c.name = m.name; c.castShadow = c.receiveShadow = true; copy.add(c);
      if (m.isSkinnedMesh) { c.frustumCulled = false; skeleton ??= new THREE.Skeleton(m.skeleton.bones.map((b) => bones.get(b))); c.bind(skeleton, new THREE.Matrix4()); }
    }
    return copy;
  }

  // turned round, because models face +z and everything that walks here faces -z
  const look = (o, extra = {}) => {
    const holder = new THREE.Group();
    const opts = { add: false, solid: false, height: o.height, ...extra };
    const model = o.recipe ? world.forge(o.recipe, opts) : world.model(o.model, { ...opts, clips: o.borrow });
    model.position.set(0, 0, 0); model.rotation.y = Math.PI + num(o.face, 0) * RAD;
    holder.add(model); holder.name = `forge:${o.name ?? o.kind}`;
    holder.userData.model = model;
    return holder;
  };
  const driver = (o, holder, fire) => {
    const model = holder.userData.model, start = (spec) => stateMachine(spec, (...a) => model.userData.play?.(...a), fire);
    if (o.states) return start({ states: o.states, rules: o.rules ?? [] });
    let known = '', machine = start({ states: {}, rules: [] });
    return { update(dt, facts) { // a file says which movements it has only when it has arrived
      const names = o.clips ?? model.userData.clips ?? [], now = names.join();
      if (now !== known) { known = now; machine = start(defaultStates(names, o.kind)); }
      return machine.update(dt, facts);
    } };
  };
  const near = (p) => { let best = null, gap = Infinity; for (const q of [world.me, ...world.players.values()]) { const d = Math.hypot(q.pos.x - p.x, q.pos.z - p.z); if (d < gap && Math.abs(q.pos.y - (p.y ?? q.pos.y)) < 6) { gap = d; best = q; } } return [best, gap]; };
  const place = (o) => ({ x: num(o.at?.[0], 0), z: num(o.at?.[1], 0) });
  /** Upright boxes, the only shape players bump into here; the studio fits round and hollow shapes with several. */
  const walls = (o, root) => {
    const list = Array.isArray(o.boxes) ? o.boxes.slice(0, 40) : [], k = num(o.scale, 1), turn = num(o.rot, 0), c = Math.cos(turn), s = Math.sin(turn);
    const made = list.map(([x, y, z, w, h, d]) => { // turned with the model, then the box around that
      const m = new THREE.Mesh(new THREE.BoxGeometry((Math.abs(w * c) + Math.abs(d * s)) * k, h * k, (Math.abs(w * s) + Math.abs(d * c)) * k));
      m.visible = false; m.position.set((x * c + z * s) * k, y * k, (-x * s + z * c) * k);
      return m;
    });
    return { list: made, put(p) { made.forEach((m) => { m.userData.off ??= m.position.clone(); m.position.copy(p).add(m.userData.off); m.updateMatrixWorld(true); world.addSolid(m); }); }, clear() { made.forEach((m) => world.removeSolid(m)); }, root };
  };

  /**
   * A model that does something: { id, kind, model or recipe, at: [x, z], rot, scale, height, boxes, clips, states, rules, ... }.
   * Call it in setup, the same on every player.
   */
  world.forgeEntity = (raw) => {
    const o = { ...raw, kind: KINDS.includes(raw?.kind) ? raw.kind : 'static' };
    const id = `forge-${word(o.id ?? o.name, `e${entities.size}`).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (entities.has(id)) return entities.get(id);
    const spot = place(o), size = num(o.scale, 1, 0.01, 100), entity = { id, kind: o.kind, options: o, object: null };
    entities.set(id, entity);
    const fire = (at) => (e) => { if (e.sound) world.sound(e.sound, { at: at() }); if (e.burst) world.burst(at().clone().add(new THREE.Vector3(0, 1, 0)), { color: e.burst }); if (e.send) world.send?.(String(e.send).slice(0, 40), { id }); };
    const full = num(o.health, 3, 1, 1e4);
    const died = (thing) => { entity.onDeath?.(thing); };

    if (o.kind === 'static') {
      const h = look(o), g = world.groundAt(spot.x, spot.z);
      h.userData.model.rotation.y = num(o.face, 0) * RAD;
      h.position.set(spot.x, num(o.y, Number.isFinite(g) ? g : 0), spot.z); h.rotation.y = num(o.rot, 0); h.scale.setScalar(size);
      world.add(h); entity.object = h;
      const w = walls(o, h); w.put(h.position);
      return entity;
    }
    if (o.kind === 'player') {
      const bodies = new Map();
      world.avatarFactory = (player) => { const h = look(o), k = new THREE.Group(); h.scale.setScalar(size); k.add(h); bodies.set(player.id, { h, m: driver(o, h, fire(() => k.getWorldPosition(new THREE.Vector3()))), k, last: null, speed: 0 }); entity.object = k; return k; };
      world.onFrame((dt) => {
        for (const [pid, b] of bodies) {
          const p = pid === world.me.id ? world.me : world.players.get(pid) ?? (bodies.size === 1 ? world.me : null);
          if (!p || dt <= 0) continue;
          const gone = b.last ? Math.hypot(p.pos.x - b.last.x, p.pos.z - b.last.z) / dt : 0, rise = b.last ? (p.pos.y - b.last.y) / dt : 0;
          b.speed += ((gone < 60 ? gone : 0) - b.speed) * Math.min(1, dt * 10); b.last = p.pos.clone();
          const air = p === world.me ? !p.onGround : Math.abs(rise) > 1.5;
          const click = p === world.me && world.input?.mouse?.clicked;
          b.m.update(dt, { speed: b.speed, ground: air ? 0 : 1, jump: air && rise > 0 ? 1 : 0, attack: click ? 1 : 0, health: num(p.data?.hp, 1), dead: p.data?.hp === 0 ? 1 : 0 });
        }
      });
      return entity;
    }
    if (o.kind === 'vehicle') {
      world.defineRide(id, { make: () => { const h = look(o); h.scale.setScalar(size); return h; }, pose: o.pose ?? 'drive', seat: vec(o.seat, [0, 0.6, 0.2]), speed: num(o.speed, 2.4, 0.2, 8), turn: num(o.turn, 2, 0.2, 6), ...(o.fly ? { fly: true } : {}), ...(o.water ? { water: true } : {}) });
      entity.thing = world.vehicle(id, { kind: id, at: [spot.x, spot.z], rot: num(o.rot, 0), label: o.label ?? 'Drive' });
      return entity;
    }

    const alive = ['enemy', 'npc', 'wildlife', 'companion'].includes(o.kind);
    const carry = o.kind === 'physics' ? { label: o.label ?? 'Pick up', bounce: num(o.bounce, 0.4, 0, 1), radius: num(o.radius, 0.4, 0.05, 5), power: num(o.power, 9, 1, 40) } : undefined;
    const pace = num(o.speed, o.kind === 'wildlife' ? 3 : 3.5, 0, 30), sight = num(o.sight, 12, 0, 200), reach = num(o.reach, 1.8, 0.3, 20), roam = num(o.roam, 8, 0, 200);
    const path = (Array.isArray(o.path) ? o.path : [[0, 0, 0], [0, 3, 0]]).slice(0, 12).map((p) => vec(p));
    let proxy = null, agent = null, cool = 0, back = 0, solids = null, machine = null, past = null, speed = 0, beat = { a: 0, h: full, u: 0 }, wait = 0, taken = 0;
    const base = num(o.y, 0);
    const thing = world.thing(id, {
      make: () => { const h = look(o); h.scale.setScalar(size); entity.object = h; return h; },
      state: { ...spot, yaw: num(o.rot, 0), ...(alive || o.kind === 'destructible' ? { hp: full } : {}), a: 0, u: 0, ...(o.kind === 'platform' ? { y: base, n: 0 } : {}) },
      ...(carry ? { carry } : {}),
      update(t, dt) { // host only
        const s = t.state;
        if (alive) {
          if (s.hp <= 0) { if ((back += dt) > num(o.respawn, 8, 0.5, 600) && o.respawn !== 0) { back = 0; Object.assign(s, spot, { hp: full }); proxy?.position.set(spot.x, 0, spot.z); } return; }
          if (!proxy) { proxy = new THREE.Object3D(); proxy.position.set(s.x, world.groundAt(s.x, s.z) || 0, s.z); agent = world.ai.agent(proxy, { speed: pace }); }
          const [who, gap] = near(s);
          cool -= dt; wait -= dt;
          if (o.kind === 'enemy' && who && gap < sight) {
            if (gap > reach * 0.8) { if (wait <= 0) { agent.goTo(who.pos); wait = 0.3; } } else {
              agent.stop(); s.yaw = Math.atan2(s.x - who.pos.x, s.z - who.pos.z);
              if (cool <= 0) { cool = num(o.rate, 1.2, 0.2, 20); s.a++; world.send(`${id}:hit`, { to: who.id, x: s.x, z: s.z }); }
              return;
            }
          } else if (o.kind === 'companion' && who) { if (gap > num(o.gap, 3)) { if (wait <= 0) { agent.goTo(who.pos); wait = 0.4; } } else agent.stop(); }
          else if (o.kind === 'wildlife' && who && gap < num(o.shy, 5, 0, 100)) { if (wait <= 0) { const k = 8 / (gap || 1); agent.goTo(new THREE.Vector3(s.x + (s.x - who.pos.x) * k, 0, s.z + (s.z - who.pos.z) * k)); wait = 0.8; } }
          else if (roam && wait <= 0 && !agent.moving) { agent.goTo(new THREE.Vector3(spot.x + (Math.random() - 0.5) * 2 * roam, 0, spot.z + (Math.random() - 0.5) * 2 * roam)); wait = 2 + Math.random() * 4; }
          const dx = proxy.position.x - s.x, dz = proxy.position.z - s.z;
          if (dx * dx + dz * dz > 1e-7) s.yaw = Math.atan2(-dx, -dz);
          s.x = proxy.position.x; s.z = proxy.position.z;
        } else if (o.kind === 'platform') { s.n = (s.n + dt / num(o.seconds, 6, 0.5, 600)) % 1; const f = (s.n < 0.5 ? s.n * 2 : 2 - s.n * 2) * (path.length - 1), i = Math.min(path.length - 2, Math.floor(f)), k = ease(f - i), p = path[Math.max(0, i)], q = path[i + 1] ?? p; s.x = spot.x + p[0] + (q[0] - p[0]) * k; s.y = base + p[1] + (q[1] - p[1]) * k; s.z = spot.z + p[2] + (q[2] - p[2]) * k; }
        else if ((o.kind === 'collectible' || o.kind === 'destructible') && s.hidden && num(o.respawn, 0) > 0 && (back += dt) > o.respawn) { back = 0; s.hidden = false; if (o.kind === 'destructible') s.hp = full; }
      },
      onAct(t, action, data, from) { // host only
        const who = from === world.me.id ? world.me : world.players.get(from), s = t.state;
        if (!who || Math.hypot(who.pos.x - s.x, who.pos.z - s.z) > num(data?.reach, 0, 0, 12) + 4) return;
        if (action === 'hurt' && s.hp > 0) { s.hp = Math.max(0, s.hp - num(data?.n, 1, 0, 1000)); if (!s.hp) { died(t); if (o.kind === 'destructible') { s.hidden = true; back = 0; } if (o.points) world.shared.score = num(world.shared.score, 0) + num(o.points, 0); } }
        else if (action === 'take' && !s.hidden) { s.hidden = true; back = 0; world.shared.score = num(world.shared.score, 0) + num(o.points, 1); }
        else if (action === 'use') s.u++;
        else if (action === 'hold' && (!s.by || s.by === from)) s.by = s.by ? null : from;
      },
      draw(t, dt) { // everybody
        const s = t.state, p = t.object.position;
        machine ??= driver(o, t.object, fire(() => t.object.position));
        if (dt > 0) { const v = past ? Math.hypot(p.x - past.x, p.z - past.z) / dt : 0; speed += ((v < 60 ? v : 0) - speed) * Math.min(1, dt * 8); }
        const [, gap] = near(p);
        machine.update(dt, { speed, ground: 1, near: gap, health: s.hp ?? 1, attack: s.a !== beat.a ? 1 : 0, hurt: s.hp < beat.h && s.hp > 0 ? 1 : 0, dead: s.hp === 0 ? 1 : 0, use: s.u !== beat.u ? 1 : 0 });
        if (s.hp < beat.h) world.burst(p.clone().add(new THREE.Vector3(0, 0.8, 0)), { color: o.burst ?? 0xffb14a, count: s.hp ? 8 : 24 });
        beat = { a: s.a, h: s.hp ?? full, u: s.u };
        if (o.kind === 'collectible') { t.object.userData.model.rotation.y += dt * 1.8; taken -= dt; if (!s.hidden && taken <= 0 && Math.hypot(world.me.pos.x - p.x, world.me.pos.z - p.z) < num(o.reach, 1.4) && Math.abs(world.me.pos.y - p.y) < 2.5) { taken = 1; world.act(id, 'take'); world.sound('coin'); world.burst(p.clone().add(new THREE.Vector3(0, 0.6, 0)), { color: o.burst ?? 0xffd84a }); } }
        if (o.kind === 'platform' || o.kind === 'machine' || o.kind === 'destructible') {
          solids ??= walls(o, t.object);
          if (s.hidden) { if (solids.on) { solids.clear(); solids.on = false; } } else if (!solids.on || o.kind === 'platform') {
            if (o.kind === 'platform' && past && solids.list.length) { // the ground does not carry anyone by itself
              const top = Math.max(...solids.list.map((m) => m.position.y + m.geometry.parameters.height / 2)), me = world.me.pos, half = Math.max(...solids.list.map((m) => Math.max(m.geometry.parameters.width, m.geometry.parameters.depth) / 2));
              if (Math.abs(me.y - top) < 0.35 && Math.abs(me.x - p.x) < half && Math.abs(me.z - p.z) < half) { me.x += p.x - past.x; me.z += p.z - past.z; if (world.me.vel.y <= 0.1) me.y = Math.max(me.y, top + (p.y - past.y)); }
            }
            solids.put(p); solids.on = true;
          }
        }
        if (o.kind === 'weapon') {
          const hand = s.by ? world.bone?.('handR', s.by) : null, model = t.object.userData.model;
          if (hand && model.parent !== hand) { hand.add(model); model.position.set(...vec(o.grip, [0, -0.08, 0])); model.rotation.set(...vec(o.hold, [90, 0, 0]).map((v) => v * RAD)); }
          if (!hand && model.parent !== t.object) { t.object.add(model); model.position.set(0, 0, 0); model.rotation.set(0, Math.PI, 0); }
          cool -= dt;
          if (s.by === world.me.id && world.input?.mouse?.clicked && cool <= 0) {
            cool = num(o.rate, 0.5, 0.1, 10); world.action?.('swing'); world.sound('hit');
            for (const e of entities.values()) { const q = e.thing?.state; if (q?.hp > 0 && !q.hidden && Math.hypot(q.x - world.me.pos.x, q.z - world.me.pos.z) < reach + 0.6) world.act(e.id, 'hurt', { n: num(o.damage, 1), reach }); }
          }
        }
        past = p.clone();
      },
    });
    entity.thing = thing;
    if (o.kind === 'enemy') {
      world.on(`${id}:hit`, (d) => {
        if (d?.to !== world.me.id) return;
        const away = world.me.pos.clone().sub(new THREE.Vector3(num(d.x, 0), world.me.pos.y, num(d.z, 0))).normalize();
        world.me.vel.addScaledVector(away, 9); world.me.vel.y = Math.max(world.me.vel.y, 4); world.shake(0.4); world.sound('hit');
        if (typeof world.me.data.hp === 'number') world.me.data.hp = Math.max(0, world.me.data.hp - num(o.damage, 1));
      });
    }
    const ask = { enemy: 'Hit', destructible: 'Break', machine: 'Use', weapon: 'Take / drop' }[o.kind] ?? (o.kind === 'npc' ? 'Talk' : null);
    if (ask) world.interact(id, { label: o.label ?? ask, range: num(o.range, 2.6, 0.5, 20), onUse: () => {
      if (o.kind === 'npc') { world.hud.toast(String(o.says ?? 'Hello!').slice(0, 200)); world.act(id, 'use'); }
      else if (o.kind === 'machine') world.act(id, 'use');
      else if (o.kind === 'weapon') world.act(id, 'hold');
      else { world.action?.('punch'); world.act(id, 'hurt', { n: 1 }); }
    } });
    return entity;
  };
  world.forgeVersion = VERSION;

}
