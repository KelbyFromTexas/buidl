// The genie's clothes: a tunic with elbow sleeves, a sash and full-length trousers, cut from the body's own triangles
// so they bend with every movement. The cloth is let out until it hangs loose, and the skin under it is not drawn.
// This is a change to "Dancing Genie" by pierson3972 (CC-BY-4.0, credit in bodies/genie.js): clothes were added.
// No DOM and no pictures: runs in Node tests too.
const TUNIC = 0x8b55d9, TROUSERS = 0x6b3fb5, SASH = 0xffc62e, TRIM = 0xff5d8f;
const COVERED = ['hips', 'spine', 'chest', 'thighL', 'thighR']; // never shown as skin
const DRESSED = [...COVERED, 'shinL', 'shinR', 'armL', 'armR'];
const BINS = 48, STEP = 0.02, ROWS = 100, TURN = Math.PI * 2;

const smooth = (a, b, v) => { const k = Math.max(0, Math.min(1, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** How far out cloth must be, by height and direction, to hang loose around these points. */
function drape(points, cx, cz, fall, rise) {
  const reach = Array.from({ length: ROWS }, () => new Float32Array(BINS));
  for (const [x, y, z] of points) {
    const row = Math.round(y / STEP);
    for (let b = 0; b < BINS; b++) {
      const far = (x - cx) * Math.cos((b / BINS) * TURN) + (z - cz) * Math.sin((b / BINS) * TURN);
      for (let r = Math.max(0, row - 1); r <= Math.min(ROWS - 1, row + 1); r++) reach[r][b] = Math.max(reach[r][b], far);
    }
  }
  // stretched flat over hollows, as cloth is
  const out = reach.map((far) => far.map((_, b) => {
    let near = Infinity;
    for (let k = -BINS / 6; k <= BINS / 6; k++) near = Math.min(near, far[(b + k + BINS) % BINS] / Math.cos((k / BINS) * TURN));
    return near;
  }));
  // it hangs from whatever sticks out above, and slopes up to it from below
  for (let r = ROWS - 2; r >= 0; r--) for (let b = 0; b < BINS; b++) out[r][b] = Math.max(out[r][b], out[r + 1][b] - fall * STEP);
  for (let r = 1; r < ROWS; r++) for (let b = 0; b < BINS; b++) out[r][b] = Math.max(out[r][b], out[r - 1][b] - rise * STEP);
  return (y, angle) => {
    const h = Math.max(0, Math.min(ROWS - 1.001, y / STEP)), a = ((angle / TURN + 1) % 1) * BINS;
    const r = Math.floor(h), b = Math.floor(a) % BINS, j = (b + 1) % BINS, k = a - Math.floor(a);
    const at = (row) => out[row][b] + (out[row][j] - out[row][b]) * k;
    return at(r) + (at(r + 1) - at(r)) * (h - r);
  };
}

/** `p` moved away from an upright axis, to at least `ease` past where it was and at least `least` from the axis. */
function letOut([x, y, z], cx, cz, ease, least) {
  const dx = x - cx, dz = z - cz, was = Math.hypot(dx, dz) || 1e-6;
  const far = Math.max(was + ease, least(y, Math.atan2(dz, dx))) / was;
  return [cx + dx * far, y, cz + dz * far];
}

/**
 * Clothes for a body as readBody gives it. Returns `cloth`, a skinned geometry for the same skeleton, and `skin`,
 * the body's triangles that still show; `from` says which of the body's corners each of the cloth's was cut from.
 * Changes nothing it is given.
 */
export function dress(THREE, { geometry, shape, inverses }) {
  const names = Object.keys(shape);
  for (const name of [...COVERED, 'armL', 'armR']) if (!shape[name]) throw new Error(`no ${name} to dress`);
  const { position, normal, uv, skinIndex, skinWeight } = geometry.attributes;
  const index = geometry.index.array, count = position.count;

  // corners that share a place are one point of cloth, so seams in the body's picture do not open into gaps
  const places = new Map(), of = new Int32Array(count), first = [];
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(position.getX(i) * 2000)},${Math.round(position.getY(i) * 2000)},${Math.round(position.getZ(i) * 2000)}`;
    if (!places.has(key)) { places.set(key, first.length); first.push(i); }
    of[i] = places.get(key);
  }
  const total = first.length;

  const weightOn = (i, wanted) => {
    let sum = 0;
    for (let k = 0; k < 4; k++) if (wanted.includes(names[skinIndex.getComponent(i, k)])) sum += skinWeight.getComponent(i, k);
    return sum;
  };
  const mostly = (t, wanted) => weightOn(index[t], wanted) + weightOn(index[t + 1], wanted) + weightOn(index[t + 2], wanted) > 1.5;

  // the garment is what the list says and one ring more; the ring hides the edge of the skin that is left
  const near = new Uint8Array(total), worn = [];
  for (let t = 0; t < index.length; t += 3) if (mostly(t, DRESSED)) for (let k = 0; k < 3; k++) near[of[index[t + k]]] = 1;
  const open = new Uint8Array(total); // on an edge: also touches something bare
  for (let t = 0; t < index.length; t += 3) {
    if (near[of[index[t]]] || near[of[index[t + 1]]] || near[of[index[t + 2]]]) worn.push(t);
    else for (let k = 0; k < 3; k++) open[of[index[t + k]]] = 1;
  }
  const under = open.slice();
  for (let t = 0; t < index.length; t += 3) {
    if (open[of[index[t]]] || open[of[index[t + 1]]] || open[of[index[t + 2]]]) for (let k = 0; k < 3; k++) under[of[index[t + k]]] = 1;
  }
  const skin = [];
  for (let t = 0; t < index.length; t += 3) {
    const hidden = mostly(t, COVERED) || (!under[of[index[t]]] && !under[of[index[t + 1]]] && !under[of[index[t + 2]]]);
    if (!hidden) skin.push(index[t], index[t + 1], index[t + 2]);
  }

  // shape the cloth on the body standing straight, then carry it back to the pose the body is stored in
  const upright = names.map((name, b) => new THREE.Matrix4().makeTranslation(shape[name][1], shape[name][2], shape[name][3]).multiply(inverses[b]));
  const poses = [], was = [], out = [];
  const v = new THREE.Vector3(), face = new THREE.Matrix3();
  for (let id = 0; id < total; id++) {
    const i = first[id], m = new THREE.Matrix4();
    m.elements.fill(0);
    for (let k = 0; k < 4; k++) {
      const from = upright[skinIndex.getComponent(i, k)].elements, w = skinWeight.getComponent(i, k);
      for (let e = 0; e < 16; e++) m.elements[e] += from[e] * w;
    }
    m.elements[15] = 1; // the stored weights add up to only about one
    poses.push(m);
    was.push(v.fromBufferAttribute(position, i).applyMatrix4(m).toArray());
    out.push([0, 0, 0]);
  }
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(normal, i).applyMatrix3(face.setFromMatrix4(poses[of[i]]));
    const sum = out[of[i]];
    sum[0] += v.x; sum[1] += v.y; sum[2] += v.z;
  }
  for (const n of out) { const len = Math.hypot(...n) || 1; n[0] /= len; n[1] /= len; n[2] /= len; }

  const armOf = first.map((i) => Math.min(1, weightOn(i, ['armL', 'foreL', 'handL', 'armR', 'foreR', 'handR'])));
  const trunk = was.filter((p, id) => near[id] && armOf[id] < 0.4);
  const depth = trunk.filter((p) => p[1] > 0.9 && p[1] < 1.5).map((p) => p[2]);
  const middle = (Math.min(...depth) + Math.max(...depth)) / 2;
  const tunic = drape(trunk.filter((p) => p[1] > 0.76), 0, middle, 0.02, 0.12);
  const legs = [shape.thighL, shape.thighR].map(([, x, , z]) => ({ x, z, hangs: drape(trunk.filter((p) => p[1] < 1.02 && p[0] * x > 0), x, z, 0.06, 0.35) }));
  const ankle = shape.footL[2], knee = shape.shinL[2], crotch = shape.thighL[2] - 0.13;

  const ease = [], round = []; // round: which way the cloth faces, as if it were a plain tube
  const away = (p, cx, cz) => { const dx = p[0] - cx, dz = p[2] - cz, l = Math.hypot(dx, dz) || 1; return [dx / l, 0, dz / l]; };
  let cloth = was.map((p, id) => {
    const [x, y] = p, n = out[id];
    const hem = smooth(ankle, ankle + 0.1, y); // ankles and neck stay close, so feet and chin are clear
    const collar = smooth(shape.neck[2] - 0.11, shape.neck[2] - 0.01, y);
    const snug = [p[0] + n[0] * 0.01, p[1] + n[1] * 0.01, p[2] + n[2] * 0.01];
    const give = 0.012 + 0.014 * smooth(knee, crotch, y) * (1 - collar);
    ease.push(give + (0.012 - give) * armOf[id]);
    const leg = legs[x < 0 ? 0 : 1];
    const wide = keysAt(y, [[ankle, 0.052], [ankle + 0.12, 0.092], [knee, 0.1], [crotch, 0.118]]);
    let worn = letOut(p, leg.x, leg.z, give, (h, a) => Math.max(wide, leg.hangs(h, a) + 0.012));
    worn = mix(worn, letOut(p, 0, middle, give, (h, a) => tunic(h, a) + 0.024), smooth(crotch - 0.13, crotch - 0.03, y));
    worn = mix(snug, worn, hem * (1 - collar));
    const arm = x < 0 ? shape.armL : shape.armR;
    const tube = mix(away(p, leg.x, leg.z), away(p, 0, middle), smooth(crotch - 0.13, crotch - 0.03, y));
    round.push(mix(mix(n, tube, hem * (1 - collar)), away(p, arm[1], arm[3]), armOf[id]));
    return mix(worn, letOut(p, arm[1], arm[3], 0.012, () => 0.056), armOf[id]);
  });

  /** `q` pushed out again, if need be, until it is `ease` clear of the body. */
  const clear = (q, id) => {
    const n = out[id], o = was[id];
    const short = ease[id] - ((q[0] - o[0]) * n[0] + (q[1] - o[1]) * n[1] + (q[2] - o[2]) * n[2]);
    return short > 0 ? [q[0] + n[0] * short, q[1] + n[1] * short, q[2] + n[2] * short] : q;
  };

  // smooth it, never letting it back inside the body
  const next = Array.from({ length: total }, () => new Set());
  for (const t of worn) for (let k = 0; k < 3; k++) {
    const a = of[index[t + k]], b = of[index[t + ((k + 1) % 3)]];
    if (a !== b) { next[a].add(b); next[b].add(a); }
  }
  for (let pass = 0; pass < 24; pass++) {
    cloth = cloth.map((p, id) => {
      if (!next[id].size || open[id]) return clear(p, id); // edges stay put, so they cover the edge of the skin
      const sum = [0, 0, 0];
      for (const j of next[id]) { sum[0] += cloth[j][0]; sum[1] += cloth[j][1]; sum[2] += cloth[j][2]; }
      return clear(mix(p, sum.map((s) => s / next[id].size), 0.6), id);
    });
  }
  // the colours meet on level lines: the nearer corner of an edge that crosses one is moved onto it
  const hipHeight = shape.hips[2];
  const hemline = hipHeight - 0.2, lines = [ankle + 0.05, hemline, hemline + 0.04, hipHeight + 0.01, hipHeight + 0.08];
  const cuff = shape.foreL[2] + 0.035;
  const level = cloth.map((p) => p[1]);
  for (let id = 0; id < total; id++) {
    let move = Infinity;
    for (const line of armOf[id] > 0.5 ? [cuff] : lines) for (const j of next[id]) {
      const d = line - level[id];
      if (d * (line - level[j]) <= 0 && Math.abs(d) <= Math.abs(line - level[j]) && Math.abs(d) < Math.abs(move)) move = d;
    }
    if (Number.isFinite(move)) cloth[id] = [cloth[id][0], level[id] + move, cloth[id][2]];
  }
  cloth = cloth.map(clear);
  const colorOf = (ids) => {
    const y = (cloth[ids[0]][1] + cloth[ids[1]][1] + cloth[ids[2]][1]) / 3;
    if ((armOf[ids[0]] + armOf[ids[1]] + armOf[ids[2]]) / 3 > 0.5) return y < cuff ? TRIM : TUNIC;
    if (y > lines[3] && y < lines[4]) return SASH;
    if (y < lines[0] || (y > lines[1] && y < lines[2])) return TRIM;
    return y < hemline ? TROUSERS : TUNIC;
  };
  const stored = cloth.map((p, id) => new THREE.Vector3(...p).applyMatrix4(poses[id].clone().invert()));

  // lit and outlined as plain round cloth, so nothing of the body under it is drawn on it
  let faces = round;
  for (let pass = 0; pass < 6; pass++) {
    faces = faces.map((n, id) => {
      const sum = [...n];
      for (const j of next[id]) { sum[0] += faces[j][0]; sum[1] += faces[j][1]; sum[2] += faces[j][2]; }
      const len = Math.hypot(...sum) || 1;
      return sum.map((c) => c / len);
    });
  }
  const lit = faces.map((n, id) => new THREE.Vector3(...n).applyMatrix3(face.setFromMatrix4(poses[id]).transpose()).normalize());

  // an outline drawn from a fold would show as a stray line
  const folded = new Uint8Array(total), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (const t of worn) {
    const [i, j, k] = [of[index[t]], of[index[t + 1]], of[index[t + 2]]];
    a.subVectors(stored[j], stored[i]).cross(b.subVectors(stored[k], stored[i])).normalize();
    if (a.dot(lit[i]) + a.dot(lit[j]) + a.dot(lit[k]) < 0.6) folded[i] = folded[j] = folded[k] = 1;
  }

  // a corner is stored once for each colour it has
  const used = new Map(), list = [], corners = [];
  for (const t of worn) {
    const fill = colorOf([of[index[t]], of[index[t + 1]], of[index[t + 2]]]);
    for (let k = 0; k < 3; k++) {
      const i = index[t + k], key = `${i} ${fill}`;
      if (!used.has(key)) { used.set(key, list.length); list.push([i, fill]); }
      corners.push(used.get(key));
    }
  }
  const size = list.length;
  const at = new Float32Array(size * 3), ns = new Float32Array(size * 3), colors = new Float32Array(size * 3), hull = new Float32Array(size * 3), uvs = new Float32Array(size * 2);
  const bones = new skinIndex.array.constructor(size * 4), weights = new Float32Array(size * 4);
  const paint = Object.fromEntries([TUNIC, TROUSERS, SASH, TRIM].map((c) => [c, new THREE.Color(c)]));
  list.forEach(([i, fill], to) => {
    const id = of[i];
    stored[id].toArray(at, to * 3);
    lit[id].toArray(ns, to * 3);
    if (!folded[id]) lit[id].toArray(hull, to * 3);
    paint[fill].toArray(colors, to * 3);
    uvs.set([uv.getX(i), uv.getY(i)], to * 2);
    for (let k = 0; k < 4; k++) {
      bones[to * 4 + k] = skinIndex.getComponent(i, k);
      weights[to * 4 + k] = skinWeight.getComponent(i, k);
    }
  });
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.BufferAttribute(at, 3));
  result.setAttribute('normal', new THREE.BufferAttribute(ns, 3));
  result.setAttribute('onormal', new THREE.BufferAttribute(hull, 3));
  result.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  result.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  result.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
  result.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
  result.setIndex(corners);
  return { cloth: result, from: Uint16Array.from(list, ([i]) => i), skin: new THREE.BufferAttribute(new geometry.index.array.constructor(skin), 1) };
}

/** Straight lines between [height, width] pairs. */
function keysAt(y, list) {
  if (y <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    if (y <= list[i][0]) return list[i - 1][1] + ((list[i][1] - list[i - 1][1]) * (y - list[i - 1][0])) / (list[i][0] - list[i - 1][0]);
  }
  return list[list.length - 1][1];
}
