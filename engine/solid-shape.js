// Walls that follow a model: its surface is put on a grid, closed insides are filled, and what is left is covered with a
// few boxes. An arch can be walked through and a house entered, where one box around all of it would block the way.
const CELLS = 40, SMALLEST = 0.12, MOST = 32;

/** `points`: x, y, z of the three corners of every triangle. Returns boxes [minX, minY, minZ, maxX, maxY, maxZ]. */
export function boxesFor(points, { most = MOST } = {}) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i++) { const c = i % 3, v = points[i]; if (v < low[c]) low[c] = v; if (v > high[c]) high[c] = v; }
  const long = Math.max(high[0] - low[0], high[1] - low[1], high[2] - low[2]);
  if (!(long > 0) || !Number.isFinite(long)) return [];
  let boxes = [], marks = null; // after the first look the finest grid stands for the triangles
  for (let cell = Math.max(SMALLEST, long / CELLS); ; cell *= 1.35) {
    boxes = cover(points, low, high, cell, marks);
    marks ??= boxes.marks;
    if (boxes.length <= most || cell > long) return boxes.slice(0, most);
  }
}

function cover(points, low, high, cell, marks) {
  // an empty layer all around, so that the outside is one piece
  const n = [0, 1, 2].map((c) => Math.max(1, Math.ceil((high[c] - low[c]) / cell - 1e-6)) + 2), [w, h, d] = n, all = w * h * d;
  const full = new Uint8Array(all), reach = new Float32Array(all * 6);
  for (let i = 0; i < all; i++) reach.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], i * 6);
  const put = (x, y, z) => {
    const i = Math.min(w - 2, 1 + Math.floor((x - low[0]) / cell)), j = Math.min(h - 2, 1 + Math.floor((y - low[1]) / cell)), k = Math.min(d - 2, 1 + Math.floor((z - low[2]) / cell));
    const at = i + w * (j + h * k), r = at * 6;
    full[at] = 1;
    if (x < reach[r]) reach[r] = x; if (y < reach[r + 1]) reach[r + 1] = y; if (z < reach[r + 2]) reach[r + 2] = z;
    if (x > reach[r + 3]) reach[r + 3] = x; if (y > reach[r + 4]) reach[r + 4] = y; if (z > reach[r + 5]) reach[r + 5] = z;
  };
  if (marks) for (let i = 0; i < marks.length; i += 6) {
    // a mark is no larger than a cell, so its corners say which cells it touches
    for (let c = 0; c < 8; c++) put(marks[i + (c & 1 ? 3 : 0)], marks[i + (c & 2 ? 4 : 1)], marks[i + (c & 4 ? 5 : 2)]);
  } else for (let t = 0; t < points.length; t += 9) {
    const ax = points[t], ay = points[t + 1], az = points[t + 2], bx = points[t + 3], by = points[t + 4], bz = points[t + 5], cx = points[t + 6], cy = points[t + 7], cz = points[t + 8];
    if (Math.abs(ax - bx) + Math.abs(ay - by) + Math.abs(az - bz) + Math.abs(ax - cx) + Math.abs(ay - cy) + Math.abs(az - cz) < cell * 0.5) { put(ax, ay, az); put(bx, by, bz); put(cx, cy, cz); continue; }
    const side = Math.max(Math.hypot(bx - ax, by - ay, bz - az), Math.hypot(cx - bx, cy - by, cz - bz), Math.hypot(ax - cx, ay - cy, az - cz));
    const steps = Math.min(400, Math.ceil(side / (cell * 0.5)) || 1);
    for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps - i; j++) {
      const u = i / steps, v = j / steps, o = 1 - u - v;
      put(ax * o + bx * u + cx * v, ay * o + by * u + cy * v, az * o + bz * u + cz * v);
    }
  }
  // what the outside cannot reach is inside
  const open = new Uint8Array(all), queue = [0], near = [1, -1, w, -w, w * h, -w * h];
  open[0] = 1;
  while (queue.length) {
    const at = queue.pop(), x = at % w, y = Math.floor(at / w) % h, z = Math.floor(at / (w * h));
    for (let q = 0; q < 6; q++) {
      if ((q === 0 && x === w - 1) || (q === 1 && x === 0) || (q === 2 && y === h - 1) || (q === 3 && y === 0) || (q === 4 && z === d - 1) || (q === 5 && z === 0)) continue;
      const to = at + near[q];
      if (!open[to] && !full[to]) { open[to] = 1; queue.push(to); }
    }
  }
  const left = new Uint8Array(all), boxes = [];
  if (!marks) { marks = []; for (let i = 0; i < all; i++) if (full[i]) for (let c = 0; c < 6; c++) marks.push(reach[i * 6 + c]); }
  for (let i = 0; i < all; i++) left[i] = open[i] ? 0 : 1;
  const solid = (x0, y0, z0, x1, y1, z1) => { for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!left[x + w * (y + h * z)]) return false; return true; };
  for (let z = 1; z < d - 1; z++) for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (!left[x + w * (y + h * z)]) continue;
    // grown in each order of directions; the largest wins
    let best = null, volume = 0;
    for (const order of ['xyz', 'xzy', 'yxz', 'yzx', 'zxy', 'zyx']) {
      const e = { x, y, z };
      for (const c of order) for (;;) {
        const f = { ...e, [c]: e[c] + 1 };
        if (!solid(c === 'x' ? f.x : x, c === 'y' ? f.y : y, c === 'z' ? f.z : z, f.x, f.y, f.z)) break;
        e[c]++;
      }
      const v = (e.x - x + 1) * (e.y - y + 1) * (e.z - z + 1);
      if (v > volume) { volume = v; best = e; }
    }
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let k = z; k <= best.z; k++) for (let j = y; j <= best.y; j++) for (let i = x; i <= best.x; i++) {
      const at = i + w * (j + h * k), r = at * 6;
      left[at] = 0;
      if (full[at]) for (let c = 0; c < 3; c++) { box[c] = Math.min(box[c], reach[r + c]); box[c + 3] = Math.max(box[c + 3], reach[r + 3 + c]); }
    }
    if (box[0] <= box[3]) boxes.push(box);
  }
  boxes.marks = marks;
  return boxes.sort((a, b) => (b[3] - b[0]) * (b[4] - b[1]) * (b[5] - b[2]) - (a[3] - a[0]) * (a[4] - a[1]) * (a[5] - a[2]));
}

/** The triangles of a model as `boxesFor` wants them, seen from `space`. Bent bodies are left out. */
export function trianglesOf(THREE, body, space) {
  const parts = [], into = new THREE.Matrix4().copy(space).invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
  let n = 0;
  body.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && o.visible) { const g = o.geometry; parts.push(o); n += Math.floor((g.index ?? g.attributes.position).count / 3) * 9; } });
  const out = new Float32Array(n);
  let k = 0;
  for (const o of parts) {
    const p = o.geometry.attributes.position, index = o.geometry.index, count = Math.floor((index ?? p).count / 3) * 3;
    m.multiplyMatrices(into, o.matrixWorld);
    for (let i = 0; i < count; i++) { v.fromBufferAttribute(p, index ? index.getX(i) : i).applyMatrix4(m); out[k++] = v.x; out[k++] = v.y; out[k++] = v.z; }
  }
  return out;
}
