// Houses, offices and halls one can walk into: walls with real openings, stairs, rooms and furniture, from code.
// Walls that stop a player are boxes along the axes, whatever is drawn; so a building turns by quarters only.
const T_WALL = 0.28, LINING = 0.15, SLAB = 0.24, STEP_RUN = 0.27, STAIR = 1.15, DOOR_W = 1.2, DOOR_H = 2.15, BASE = 0.16, LAMPS = 3, INSIDE_SEEN = 45;
const STYLES = Object.freeze({
  cottage: { floor: 2.7, bay: 2.6, window: [1.15, 1.15, 0.95], floors: 1, size: [9, 7.5], roof: 'gable', rooms: ['living', 'bedroom', 'kitchen', 'bedroom'],
    looks: [['plaster', 0xffffff], ['plaster', 0xf3dfb8], ['cobblestone', 0xe8e2d6], ['plaster', 0xdfe6e4]], roofs: [['roofTile', 0xffffff], ['roofTile', 0xb8b0a8]], trim: 0x5b4632, frame: 0xf2efe6 },
  townhouse: { floor: 3, bay: 2.4, window: [1.1, 1.55, 0.85], floors: 3, size: [9.6, 9], roof: 'gable', rooms: ['kitchen', 'living', 'bedroom', 'study', 'bedroom', 'study'],
    looks: [['brick', 0xffffff], ['brick', 0xe0c4b0], ['plaster', 0xe9d3b0], ['brick', 0xc9b6ae], ['plaster', 0xc4d0cc]], roofs: [['roofTile', 0xa8a4a4], ['roofTile', 0xffffff]], trim: 0xd9d3c6, frame: 0xf4f2ec },
  office: { floor: 3.3, bay: 2.8, window: [2.35, 2.1, 0.6], floors: 4, size: [16.8, 12], roof: 'flat', rooms: ['office'], inside: 'carpet',
    looks: [['concrete', 0xffffff], ['brick', 0xd8c8bc], ['plaster', 0xd5dade]], roofs: [['gravel', 0xffffff]], trim: 0x4a5054, frame: 0x33393d },
  warehouse: { floor: 5.2, bay: 4, window: [2.2, 1.1, 3.3], floors: 1, size: [20, 14], roof: 'flat', rooms: ['storage'], gate: [3.4, 3.2], inside: 'concreteStained',
    looks: [['brick', 0xffffff], ['paintedSteel', 0xffffff], ['concrete', 0xffffff]], roofs: [['gravel', 0xffffff]], trim: 0x555b5c, frame: 0x3d4446 },
});
export const buildingStyles = Object.freeze(Object.keys(STYLES));
const bounded = (v, lo, hi, or, what) => { if (v === undefined) return or; if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw new RangeError(`Building ${what} must be ${lo} to ${hi}`); return v; };

/** Collects boxes and slopes by material. A place on a wall has one texture coordinate in metres, so patterns run on from piece to piece. */
function pieces(T, turn) {
  const lists = new Map(), state = { inner: false }, tone = new T.Color(), c = [1, 0, -1, 0][turn], s = [0, 1, 0, -1][turn];
  const spin = (x, z) => [x * c + z * s, -x * s + z * c];
  // paint and metal of any colour share a mesh; what is inside has meshes of its own, left out from far away
  const listOf = (key) => {
    const plain = /^(paint|metal)#/.test(key), id = (state.inner ? 'in ' : '') + (plain ? key.slice(0, 5) : key);
    let l = lists.get(id); if (!l) lists.set(id, l = { key: plain ? key.slice(0, 5) : key, inner: state.inner, p: [], n: [], u: [], c: plain ? [] : null });
    l.tint = plain ? Number(key.slice(6)) : 0; return l;
  };
  function face(key, corners, normal, uvs) {
    const l = listOf(key), [nx, nz] = spin(normal[0], normal[2]);
    if (l.c) tone.setHex(l.tint);
    for (const k of corners.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]) { const [x, y, z] = corners[k], [a, b] = spin(x, z); l.p.push(a, y, b); l.n.push(nx, normal[1], nz); l.u.push(...uvs[k]); if (l.c) l.c.push(tone.r, tone.g, tone.b); }
  }
  /** Any flat piece, seen from the side its corners run round against the clock. */
  function flat(key, corners, along) {
    const [a, b, d] = corners, e = b.map((v, i) => v - a[i]), f = d.map((v, i) => v - a[i]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...n) || 1;
    n.forEach((v, i) => { n[i] = v / l; });
    const w = Math.hypot(...e) || 1, t = along ?? e.map((v) => v / w), o = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]], dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    face(key, corners, n, corners.map((p) => [dot(p, t), dot(p, o)]));
  }
  function box(key, x0, x1, y0, y1, z0, z1, skip = '') {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4 || z1 - z0 < 1e-4) return;
    const put = (id, corners, normal, uv) => { if (!skip.includes(id)) face(key, corners, normal, corners.map(uv)); };
    put('R', [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], ([, y, z]) => [-z, y]);
    put('L', [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], ([, y, z]) => [z, y]);
    put('F', [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], ([x, y]) => [x, y]);
    put('B', [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], ([x, y]) => [-x, y]);
    put('T', [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], ([x, , z]) => [x, -z]);
    put('D', [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], ([x, , z]) => [x, z]);
  }
  return { lists, spin, box, flat, state };
}

export function createBuildingKit(world) {
  const { THREE: T } = world, builds = new Set(), shared = new Map();
  let lights = null, looked = 0;
  const known = (key) => {
    if (shared.has(key)) return shared.get(key);
    const [kind, tint] = key.split('#'), color = tint === undefined ? undefined : Number(tint);
    let m;
    if (kind === 'paint') m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
    else if (kind === 'metal') m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.85 });
    else if (kind === 'lamp') m = new T.MeshStandardMaterial({ color: 0xfff3dc, emissive: 0xffd9a0, emissiveIntensity: 1.6, roughness: 0.5 });
    else if (kind === 'screen') m = new T.MeshStandardMaterial({ color: 0x0c1114, emissive: 0x2c5a78, emissiveIntensity: 0.7, roughness: 0.2 });
    else if (kind === 'pane') m = new T.MeshStandardMaterial({ color: 0x9fb8c0, roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.3, depthWrite: false });
    else m = world.surfaces.material(kind === 'lining' ? 'plaster' : kind, { color, wear: kind === 'lining' ? 0 : undefined });
    m.name = 'building ' + key; shared.set(key, m); return m;
  };

  function build(options = {}) {
    if (!options || typeof options !== 'object') throw new TypeError('A building expects a settings object');
    const style = options.style ?? 'townhouse', S = Object.hasOwn(STYLES, style) ? STYLES[style] : null;
    if (!S) throw new RangeError(`Unknown building style: ${style} (${buildingStyles.join(', ')})`);
    const at = options.at ?? [0, 0], size = options.size ?? S.size, turn = options.turn ?? 0, seed = options.seed ?? 1;
    if (!Array.isArray(at) || at.length !== 2 || !at.every((v) => Number.isFinite(v))) throw new RangeError('Building at must be [x, z]');
    if (!Array.isArray(size) || size.length !== 2) throw new RangeError('Building size must be [width, depth]');
    if (![0, 1, 2, 3].includes(turn)) throw new RangeError('Building turn must be 0, 1, 2 or 3 quarters');
    if (!Number.isInteger(seed)) throw new RangeError('Building seed must be a whole number');
    const W = bounded(size[0], 5, 40, 0, 'width'), D = bounded(size[1], 5, 40, 0, 'depth'), floors = bounded(options.floors, 1, 8, S.floors, 'floors'), H = S.floor;
    if (!Number.isInteger(floors)) throw new RangeError('Building floors must be a whole number');
    const inside = options.interior !== false, furnish = inside && options.furnish !== false, y = Number.isFinite(options.y) ? options.y : world.groundAt(...at), base = (Number.isFinite(y) ? y : 0) + BASE;
    let state = (seed * 2654435761) >>> 0; // its own numbers: the game's chance is left alone
    const rand = () => { state = (state + 0x6d2b79f5) >>> 0; let t = Math.imul(state ^ (state >>> 15), state | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const pick = (l) => l[Math.floor(rand() * l.length)];
    const look = pick(S.looks), roofLook = pick(S.roofs);
    const skin = `${options.walls ?? look[0]}#${options.color ?? (options.walls ? 0xffffff : look[1])}`, tiles = `${roofLook[0]}#${roofLook[1]}`;
    if (options.walls !== undefined && !world.surfaces.kinds.includes(options.walls)) throw new RangeError('Unknown surface: ' + options.walls);
    const trim = `paint#${S.trim}`, frame = `paint#${S.frame}`, lining = `lining#${pick([0xffffff, 0xf4ecdc, 0xe6ebe8])}`, boards = `${S.inside ?? 'floorboards'}#${S.inside === 'carpet' ? 0x7f8d9b : 0xffffff}`, wood = 'wood#' + pick([0xb98a5c, 0x8a5f3e, 0xc9a77c, 0x5e4330]), doorPaint = 'paint#' + pick([0x2f4a43, 0x6e2f2a, 0x2d3d58, 0x4b3a2c]);
    const { lists, spin, box, flat, state: drawing } = pieces(T, turn), blocks = [], lamps = [];
    const block = (x0, x1, y0, y1, z0, z1, small = false) => { if (x1 > x0 && y1 > y0 && z1 > z0) blocks.push([x0, x1, y0, y1, z0, z1, small]); };
    const X = W / 2, Z = D / 2, xi = X - T_WALL, zi = Z - T_WALL, top = base + floors * H, steps = Math.ceil(H / 0.19), run = steps * STEP_RUN;
    const climbs = inside && floors > 1 && 2 * zi >= run + 2;
    const levels = inside ? (climbs ? floors : 1) : 0;

    // ---- where the door, the hall and the rooms are ----
    const gate = S.gate, doorW = gate?.[0] ?? DOOR_W, doorH = gate?.[1] ?? DOOR_H;
    const bays = Math.max(1, Math.round(W / S.bay)), bay = W / bays, hallFrom = -xi + (climbs ? STAIR : 0);
    let doorBay = gate ? Math.floor(bays / 2) : 0;
    if (!gate) while (doorBay < bays - 1 && -X + (doorBay + 0.5) * bay - doorW / 2 < hallFrom + 0.25) doorBay++;
    const doorX = -X + (doorBay + 0.5) * bay, split = doorX + Math.max(doorW / 2 + 0.35, 1.05), divided = inside && !gate && xi - split >= 3, twice = divided && style !== 'office' && 2 * zi >= 7;
    const rooms = [];
    for (let k = 0; k < levels; k++) {
      const floor = base + k * H;
      if (divided) {
        rooms.push({ kind: 'hall', floor: k, y: floor, x0: hallFrom, x1: split - 0.06, z0: -zi, z1: zi });
        if (twice) rooms.push({ floor: k, y: floor, x0: split + 0.06, x1: xi, z0: 0.06, z1: zi }, { floor: k, y: floor, x0: split + 0.06, x1: xi, z0: -zi, z1: -0.06 });
        else rooms.push({ floor: k, y: floor, x0: split + 0.06, x1: xi, z0: -zi, z1: zi });
      } else rooms.push({ floor: k, y: floor, x0: hallFrom, x1: xi, z0: -zi, z1: zi });
    }
    let named = 0;
    for (const r of rooms) r.kind ??= S.rooms[named++ % S.rooms.length];

    // ---- outer walls ----
    for (const side of [0, 1, 2, 3]) {
      const long = side % 2 ? D - 2 * T_WALL : W, n = side % 2 ? Math.max(1, Math.round(long / S.bay)) : bays, b = long / n, ww = Math.min(S.window[0], b - 0.6);
      // u along the wall as seen from outside, d inwards from its face
      const wall = (fn) => (u0, u1, y0, y1, d0, d1, ...more) => (side === 0 ? fn(u0, u1, y0, y1, Z - d1, Z - d0, ...more) : side === 2 ? fn(-u1, -u0, y0, y1, -Z + d0, -Z + d1, ...more) : side === 1 ? fn(X - d1, X - d0, y0, y1, -u1, -u0, ...more) : fn(-X + d0, -X + d1, y0, y1, u0, u1, ...more));
      const put = (key, ...a) => wall((...q) => box(key, ...q))(...a), stop = wall(block);
      const both = (...a) => { put(skin, ...a, 0, inside ? T_WALL - LINING : T_WALL); if (inside) put(lining, ...a, T_WALL - LINING, T_WALL); };
      put(side % 2 ? trim : trim, -long / 2 - (side % 2 ? 0 : 0.05), long / 2 + (side % 2 ? 0 : 0.05), base - 0.9, base + 0.28, -0.05, 0.02);
      for (let k = 0; k < floors; k++) {
        const y0 = base + k * H, y1 = y0 + H, sill = y0 + S.window[2], head = Math.min(y1 - 0.3, sill + S.window[1]);
        for (let i = 0; i < n; i++) {
          const u = -long / 2 + (i + 0.5) * b, l = u - b / 2, r = u + b / 2;
          if (side === 0 && k === 0 && i === doorBay) {
            const a = u - doorW / 2, c = u + doorW / 2;
            both(l, a, y0, y1); both(c, r, y0, y1); both(a, c, y0 + doorH, y1);
            for (const [p, q] of [[a - 0.09, a + 0.03], [c - 0.03, c + 0.09]]) put(frame, p, q, y0, y0 + doorH + 0.09, -0.04, T_WALL + 0.02);
            put(frame, a - 0.09, c + 0.09, y0 + doorH - 0.03, y0 + doorH + 0.09, -0.04, T_WALL + 0.02);
            if (gate) for (let s = 0; s < 5; s++) put('metal#0x8b9294', a, c, y0 + doorH - 0.12 + s * 0.1, y0 + doorH - 0.04 + s * 0.1, 0.02 + (s % 2) * 0.03, 0.09);
            else {
              if (inside) { // the door stands open, against the wall beside it
                box(doorPaint, a + 0.02, a + 0.07, y0 + 0.02, y0 + doorH - 0.05, zi - doorW + 0.06, zi - 0.02); box('metal#0xb9a05c', a + 0.07, a + 0.13, y0 + 1, y0 + 1.05, zi - doorW + 0.12, zi - doorW + 0.24);
              } else { put(doorPaint, a, c, y0, y0 + doorH, 0.1, 0.16); put('metal#0xb9a05c', c - 0.2, c - 0.08, y0 + 1, y0 + 1.05, 0.04, 0.1); }
              put(trim, a - 0.35, c + 0.35, y0 + doorH + 0.22, y0 + doorH + 0.32, -0.75, 0); // a roof over it
              for (const p of [a - 0.27, c + 0.21]) put(trim, p, p + 0.06, y0 + doorH - 0.2, y0 + doorH + 0.22, -0.4, 0);
            }
            put('cobblestone#0xffffff', a - 0.3, c + 0.3, base - 0.9, y0 - 0.005, -0.85, 0); stop(a - 0.3, c + 0.3, base - 0.9, y0 - 0.005, -0.85, 0);
            stop(-long / 2, a, y0, y1, 0, T_WALL); stop(c, long / 2, y0, y1, 0, T_WALL); stop(a, c, y0 + doorH, y1, 0, T_WALL);
            if (!inside) stop(a, c, y0, y0 + doorH, 0.1, T_WALL);
            continue;
          }
          const a = u - ww / 2, c = u + ww / 2;
          both(l, a, y0, y1); both(c, r, y0, y1); both(a, c, y0, sill); both(a, c, head, y1);
          put('pane#0', a, c, sill, head, 0.13, 0.145);
          if (!inside) put('paint#0x1c2226', a, c, sill, head, 0.24, 0.26); // dark behind the glass
          for (const [p, q, e, f] of [[a, a + 0.06, sill, head], [c - 0.06, c, sill, head], [a, c, sill, sill + 0.06], [a, c, head - 0.06, head], ...(ww > 0.9 ? [[u - 0.025, u + 0.025, sill, head]] : []), ...(head - sill > 1.3 ? [[a, c, sill + (head - sill) * 0.66, sill + (head - sill) * 0.66 + 0.045]] : [])]) put(frame, p, q, e, f, 0.1, 0.17);
          put(trim, a - 0.1, c + 0.1, sill - 0.09, sill, -0.09, 0.12); if (style !== 'office') put(trim, a - 0.1, c + 0.1, head, head + 0.13, -0.035, 0.05);
        }
        if (!(side === 0 && k === 0)) stop(-long / 2, long / 2, y0, y1, 0, T_WALL);
        if (k && style !== 'cottage') put(trim, -long / 2 - (side % 2 ? 0 : 0.06), long / 2 + (side % 2 ? 0 : 0.06), y0 - 0.1, y0 + 0.06, -0.06, 0.01);
      }
    }
    if (style !== 'office') for (const sx of [-1, 1]) { const px = sx * (X + 0.09); box('metal#0x5d6467', px - 0.045, px + 0.045, base, top, Z - 0.35, Z - 0.26); } // rain pipes

    // ---- floors, stairs and inner walls ----
    box(inside ? boards : trim, -xi, xi, base - 0.2, base, -zi, zi, 'D'); block(-X, X, base - 0.9, base, -Z, Z);
    const hole = climbs ? [-xi, -xi + STAIR, -run / 2, run / 2] : null;
    for (let k = 1; k <= floors; k++) {
      const y1 = base + k * H, y0 = y1 - SLAB, open = hole && k < floors, parts = open ? [[hole[1], xi, -zi, zi], [-xi, hole[1], -zi, hole[2]], [-xi, hole[1], hole[3], zi]] : [[-xi, xi, -zi, zi]];
      if (!inside && k < floors) continue;
      for (const [a, b, c, d] of parts) { box(lining, a, b, y0, y1 - 0.03, c, d); box(k < floors ? boards : lining, a, b, y1 - 0.03, y1, c, d, 'D'); block(a, b, y0, y1, c, d); }
      if (!open) continue;
      drawing.inner = true;
      const foot = y1 - H, rise = H / steps;
      for (let i = 0; i < steps; i++) { // up from the front to the back
        const z1 = run / 2 - i * STEP_RUN, h = foot + (i + 1) * rise;
        box(wood, hole[0], hole[1], h - 0.045, h, z1 - STEP_RUN - 0.02, z1 + 0.02); box(frame, hole[0], hole[1] - 0.03, h - rise, h - 0.045, z1 - 0.02, z1);
        block(hole[0], hole[1], h - 0.2, h, z1 - STEP_RUN, z1);
        box(frame, hole[1] - 0.06, hole[1] - 0.03, h, h + 0.86, z1 - STEP_RUN / 2 - 0.015, z1 - STEP_RUN / 2 + 0.015);
      }
      const p = [hole[1] - 0.075, hole[1] - 0.015], from = foot + 0.88 + rise, to = y1 + 0.88; // the rail along it
      flat(wood, [[p[0], from + 0.05, run / 2], [p[1], from + 0.05, run / 2], [p[1], to + 0.05, -run / 2], [p[0], to + 0.05, -run / 2]]);
      flat(wood, [[p[1], from, run / 2], [p[1], to, -run / 2], [p[1], to + 0.05, -run / 2], [p[1], from + 0.05, run / 2]]); flat(wood, [[p[0], from, run / 2], [p[0], from + 0.05, run / 2], [p[0], to + 0.05, -run / 2], [p[0], to, -run / 2]]);
      const guard = (x0, x1, z0, z1) => { box(wood, x0, x1, y1 + 0.95, y1 + 1, z0, z1); const len = Math.max(x1 - x0, z1 - z0), n = Math.ceil(len / 0.16), wide = x1 - x0 > z1 - z0; for (let i = 0; i <= n; i++) { const t = i / n, cx = wide ? x0 + t * len : (x0 + x1) / 2, cz = wide ? (z0 + z1) / 2 : z0 + t * len; box(frame, cx - 0.015, cx + 0.015, y1, y1 + 0.95, cz - 0.015, cz + 0.015, 'TD'); } block(x0, x1, y1, y1 + 1, z0, z1, true); };
      guard(hole[1], hole[1] + 0.06, hole[2] + 0.1, hole[3]); if (k === floors - 1) guard(hole[0], hole[1], hole[3], hole[3] + 0.06);
      drawing.inner = false;
    }
    for (let k = 0; divided && k < levels; k++) {
      const y0 = base + k * H, y1 = y0 + H - SLAB, holes = (twice ? [zi / 2, -zi / 2] : [0]).map((z) => [z - 0.5, z + 0.5]).sort((a, b) => a[0] - b[0]);
      let z = -zi;
      for (const [a, b] of holes) {
        box(lining, split - 0.06, split + 0.06, y0, y1, z, a, 'TD'); block(split - 0.06, split + 0.06, y0, y1, z, a);
        box(lining, split - 0.06, split + 0.06, y0 + 2.1, y1, a, b); block(split - 0.06, split + 0.06, y0 + 2.1, y1, a, b);
        for (const [p, q] of [[a - 0.07, a + 0.02], [b - 0.02, b + 0.07]]) box(frame, split - 0.08, split + 0.08, y0, y0 + 2.17, p, q); box(frame, split - 0.08, split + 0.08, y0 + 2.08, y0 + 2.17, a, b);
        z = b;
      }
      box(lining, split - 0.06, split + 0.06, y0, y1, z, zi, 'TD'); block(split - 0.06, split + 0.06, y0, y1, z, zi);
      if (twice) { box(lining, split + 0.06, xi, y0, y1, -0.06, 0.06, 'TD'); block(split + 0.06, xi, y0, y1, -0.06, 0.06); }
    }
    for (const r of rooms) {
      for (const [a, b, c, d] of [[r.x0, r.x1, r.z1 - 0.015, r.z1], [r.x0, r.x1, r.z0, r.z0 + 0.015], [r.x1 - 0.015, r.x1, r.z0, r.z1]]) if (!(r.floor === 0 && c > zi - 0.1 && !divided) && !(r.kind === 'hall')) box(frame, a, b, r.y, r.y + 0.11, c, d, 'D');
      const x = (r.x0 + r.x1) / 2, z = (r.z0 + r.z1) / 2, ceiling = r.y + H - SLAB, wide = r.x1 - r.x0, deep = r.z1 - r.z0;
      if (style === 'office' || gate) { const n = Math.max(1, Math.round(wide / 4)), m = Math.max(1, Math.round(deep / 4)); for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const lx = r.x0 + (i + 0.5) * wide / n, lz = r.z0 + (j + 0.5) * deep / m; box('lamp', lx - 0.6, lx + 0.6, ceiling - 0.05, ceiling - 0.01, lz - 0.15, lz + 0.15); lamps.push([lx, ceiling - 0.35, lz]); } }
      else { box('metal#0x4d4a45', x - 0.012, x + 0.012, ceiling - 0.35, ceiling, z - 0.012, z + 0.012, 'TD'); box('lamp', x - 0.16, x + 0.16, ceiling - 0.5, ceiling - 0.35, z - 0.16, z + 0.16); lamps.push([x, ceiling - 0.6, z]); }
      if (furnish) { drawing.inner = true; fill(r); drawing.inner = false; }
    }

    // ---- furniture: along the walls that have no door ----
    function fill(r) {
      const f = r.y, cloth = 'cloth#' + pick([0x5f7285, 0x86584a, 0x6a7a5a, 0x8c7a62]), z = (r.z0 + r.z1) / 2, deep = r.z1 - r.z0, wide = r.x1 - r.x0, back = r.x1 - 0.04;
      const solid = (x0, x1, h, z0, z1) => block(x0, x1, f, f + h, z0, z1, true);
      const legs = (key, x0, x1, h, z0, z1) => { for (const a of [x0, x1 - 0.06]) for (const b of [z0, z1 - 0.06]) box(key, a, a + 0.06, f, f + h, b, b + 0.06, 'TD'); };
      const table = (x0, x1, h, z0, z1, key = wood) => { box(key, x0, x1, f + h - 0.05, f + h, z0, z1); legs(key, x0 + 0.05, x1 - 0.05, h - 0.05, z0 + 0.05, z1 - 0.05); solid(x0, x1, h, z0, z1); };
      const chair = (x, cz, dx, dz) => { box(wood, x - 0.21, x + 0.21, f + 0.42, f + 0.46, cz - 0.21, cz + 0.21); legs(wood, x - 0.2, x + 0.2, 0.42, cz - 0.2, cz + 0.2); box(wood, x + dx * 0.2 - (dx ? 0.02 : 0.2), x + dx * 0.2 + (dx ? 0.02 : 0.2), f + 0.46, f + 0.92, cz + dz * 0.2 - (dz ? 0.02 : 0.2), cz + dz * 0.2 + (dz ? 0.02 : 0.2)); };
      const shelf = (x0, x1, h, z0, z1, filled) => {
        for (const x of [x0, x1 - 0.03]) box(wood, x, x + 0.03, f, f + h, z0, z1); const n = Math.round(h / 0.38), front = z0 > z ? -1 : 1;
        box(wood, x0, x1, f, f + h, front > 0 ? z0 : z1 - 0.02, front > 0 ? z0 + 0.02 : z1);
        for (let i = 0; i <= n; i++) { const s = f + (i * (h - 0.03)) / n; box(wood, x0 + 0.03, x1 - 0.03, s, s + 0.03, z0, z1); if (i === n) break; for (let x = x0 + 0.05; x < x1 - 0.12;) { const w = 0.03 + rand() * 0.04, t = 0.2 + rand() * 0.1; if (rand() < filled) box('paint#' + pick([0x7c3b34, 0x36506a, 0xb99a5b, 0x4d6349, 0xcfc5ae, 0x433c50]), x, x + w, s + 0.03, s + 0.03 + t, z0 + 0.05, z1 - 0.05, 'D'); x += w + 0.004; } }
        solid(x0, x1, h, z0, z1);
      };
      const cut = r.z1 > zi - 0.1 && r.z0 > -zi + 0.1 ? r.z0 : r.z0 < -zi + 0.1 && r.z1 < zi - 0.1 ? r.z1 : null; // the wall to the next room: no window in it
      const low = (depth) => (cut === null ? null : cut === r.z0 ? [cut + 0.02, cut + 0.02 + depth] : [cut - 0.02 - depth, cut - 0.02]);
      if (r.kind === 'hall') {
        const x = r.x1 - 0.36; if (deep > 6 && twice) { box(wood, x, r.x1, f + 0.12, f + 0.82, -0.55, 0.55); legs(wood, x, r.x1, 0.12, -0.55, 0.55); solid(x, r.x1, 0.82, -0.55, 0.55); box('metal#0xd8dcdd', r.x1 - 0.03, r.x1 - 0.01, f + 1.1, f + 1.9, -0.35, 0.35); }
      } else if (r.kind === 'living') {
        const l = Math.min(1.05, deep / 2 - 0.4); box('carpet#' + pick([0xb0564e, 0x6f86a8, 0xd8caa6, 0x7c8f6d]), back - 3, back - 0.9, f, f + 0.012, z - 1.1, z + 1.1, 'D');
        box(cloth, back - 0.92, back, f + 0.1, f + 0.42, z - l, z + l); box(cloth, back - 0.24, back, f + 0.42, f + 0.85, z - l, z + l); for (const s of [-1, 1]) box(cloth, back - 0.92, back, f + 0.42, f + 0.62, s > 0 ? z + l - 0.2 : z - l, s > 0 ? z + l : z - l + 0.2); solid(back - 0.92, back, 0.62, z - l, z + l);
        for (const s of [-1, 1]) box(cloth, back - 0.9, back - 0.26, f + 0.42, f + 0.52, z + (s < 0 ? -l + 0.22 : 0.01), z + (s < 0 ? -0.01 : l - 0.22));
        if (wide > 3) table(back - 2, back - 1.4, 0.42, z - 0.5, z + 0.5); const s = low(0.32); if (s) shelf(r.x0 + 0.5, Math.min(r.x0 + 2, r.x1 - 1), 2, ...s, 0.85);
      } else if (r.kind === 'kitchen') {
        const a = r.z0 + 0.1, b = r.z1 - 0.1; box('paint#' + pick([0xdfe3dc, 0x7f958d, 0x51616e]), back - 0.6, back, f + 0.1, f + 0.86, a, b); box('paint#0x24282a', back - 0.54, back, f, f + 0.1, a, b, 'T'); box('marble#0xffffff', back - 0.64, back, f + 0.86, f + 0.9, a, b); solid(back - 0.64, back, 0.9, a, b);
        const n = Math.max(2, Math.round((b - a) / 0.6)); for (let i = 0; i < n; i++) { const c = a + ((i + 0.5) * (b - a)) / n; box('metal#0xb8bcbd', back - 0.63, back - 0.6, f + 0.76, f + 0.78, c - 0.12, c + 0.12); if (i) box('paint#0x3a4145', back - 0.603, back - 0.6, f + 0.12, f + 0.84, c - 0.5 * (b - a) / n - 0.004, c - 0.5 * (b - a) / n + 0.004); }
        box('metal#0x9aa0a2', back - 0.5, back - 0.12, f + 0.9, f + 0.905, z - 0.3, z + 0.3); box('metal#0xc7cccd', back - 0.12, back - 0.09, f + 0.9, f + 1.15, z - 0.015, z + 0.015); box('metal#0xc7cccd', back - 0.3, back - 0.09, f + 1.13, f + 1.15, z - 0.015, z + 0.015);
        if (wide > 3.4 && deep > 2.8) { const x = r.x0 + (wide - 0.64) * 0.55; table(x - 0.42, x + 0.42, 0.75, z - 0.65, z + 0.65); for (const s of [-1, 1]) { chair(x + s * 0.6, z - 0.3, s, 0); chair(x + s * 0.6, z + 0.3, s, 0); } }
      } else if (r.kind === 'bedroom') {
        const w = Math.min(0.8, deep / 2 - 0.7); box(wood, back - 2.05, back, f + 0.12, f + 0.32, z - w, z + w); legs(wood, back - 2.05, back, 0.12, z - w, z + w); box(wood, back - 0.06, back, f + 0.12, f + 1, z - w, z + w); box('cloth#0xf0ece2', back - 2, back - 0.06, f + 0.32, f + 0.5, z - w + 0.03, z + w - 0.03); box(cloth, back - 2.03, back - 0.75, f + 0.34, f + 0.54, z - w - 0.01, z + w + 0.01); for (const s of [-1, 1]) box('cloth#0xffffff', back - 0.55, back - 0.12, f + 0.5, f + 0.6, z + s * w * 0.5 - 0.27, z + s * w * 0.5 + 0.27);
        solid(back - 2.05, back, 0.54, z - w, z + w); const n = cut === r.z1 ? -1 : 1; if (deep > 3) { const c = z + n * (w + 0.3); box(wood, back - 0.4, back, f, f + 0.48, c - 0.2, c + 0.2); box('lamp', back - 0.26, back - 0.14, f + 0.55, f + 0.72, c - 0.06, c + 0.06); solid(back - 0.4, back, 0.48, c - 0.2, c + 0.2); }
        const s = low(0.58); if (s && wide > 3.4) { const x = r.x0 + 0.4, e = s[0] > z ? s[0] : s[1]; box(wood, x, x + 1.1, f, f + 2.05, ...s); box('paint#0x2a221b', x + 0.546, x + 0.554, f + 0.05, f + 2, e - 0.004, e + 0.004); for (const h of [0.5, 0.6]) box('metal#0xb9a05c', x + h - 0.012, x + h + 0.012, f + 0.95, f + 1.1, e - 0.025, e + 0.025); solid(x, x + 1.1, 2.05, ...s); }
      } else if (r.kind === 'study') {
        table(back - 0.75, back, 0.75, z - 0.75, z + 0.75); box('screen', back - 0.24, back - 0.21, f + 0.88, f + 1.22, z - 0.3, z + 0.3); box('metal#0x33383a', back - 0.24, back - 0.2, f + 0.75, f + 0.9, z - 0.03, z + 0.03); chair(back - 1.05, z, -1, 0);
        const s = low(0.32); if (s) shelf(r.x0 + 0.4, Math.min(r.x0 + 2.4, r.x1 - 1), 2.1, ...s, 0.95);
      } else if (r.kind === 'office') {
        const n = Math.max(1, Math.floor((wide - 1.6) / 2.6)), m = Math.max(1, Math.floor(deep / 2.9));
        for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
          const x = r.x1 - 1.1 - i * 2.6, c = r.z0 + (j + 0.5) * (deep / m); table(x - 0.4, x + 0.4, 0.74, c - 0.8, c + 0.8, 'paint#0xe4e2dc'); box('screen', x + 0.2, x + 0.22, f + 0.88, f + 1.2, c - 0.28, c + 0.28); box('metal#0x33383a', x + 0.2, x + 0.25, f + 0.74, f + 0.9, c - 0.03, c + 0.03); box('paint#0x24282a', x - 0.2, x - 0.05, f + 0.74, f + 0.755, c - 0.22, c + 0.22); box('cloth#0x59646e', x + 0.42, x + 0.46, f + 0.3, f + 1.25, c - 0.85, c + 0.85);
          box('cloth#0x3d464d', x - 0.95, x - 0.5, f + 0.42, f + 0.5, c - 0.23, c + 0.23); box('cloth#0x3d464d', x - 0.99, x - 0.93, f + 0.5, f + 1, c - 0.21, c + 0.21); box('metal#0x33383a', x - 0.75, x - 0.7, f + 0.05, f + 0.42, c - 0.025, c + 0.025); box('metal#0x33383a', x - 0.97, x - 0.48, f + 0.02, f + 0.05, c - 0.03, c + 0.03); box('metal#0x33383a', x - 0.755, x - 0.695, f + 0.02, f + 0.05, c - 0.24, c + 0.24);
        }
      } else if (r.kind === 'storage') { // racks along the back and sides, the middle is free
        const rack = (x0, x1, z0, z1) => { for (const x of [x0, x1 - 0.08]) for (const c of [z0, z1 - 0.08]) box('paint#0x2e5a86', x, x + 0.08, f, f + 3.2, c, c + 0.08); for (const h of [0.15, 1.2, 2.25]) { box('paint#0xc4692a', x0, x1, f + h - 0.1, f + h, z0, z0 + 0.05); box('paint#0xc4692a', x0, x1, f + h - 0.1, f + h, z1 - 0.05, z1); box('planks#0xffffff', x0, x1, f + h, f + h + 0.03, z0, z1); for (let x = x0 + 0.15; x < x1 - 0.7;) { const w = 0.5 + rand() * 0.45, t = 0.35 + rand() * 0.4; if (rand() < 0.8) box(pick(['cloth#0xb08a5a', 'cloth#0xa07b4e', 'planks#0xe0c49a']), x, Math.min(x + w, x1 - 0.1), f + h + 0.03, f + h + 0.03 + t, z0 + 0.12, z1 - 0.12, 'D'); x += w + 0.08; } } block(x0, x1, f, f + 3.2, z0, z1); };
        for (let x = r.x0 + 0.4; x + 2.7 < r.x1; x += 3) { rack(x, x + 2.7, r.z0 + 0.15, r.z0 + 1.25); if (deep > 9) rack(x, x + 2.7, z - 0.55, z + 0.55); }
        for (const s of [-1, 1]) { const x = s < 0 ? r.x0 + 0.9 : r.x1 - 0.9, c = r.z1 - 1.3, h = 0.8 + rand() * 0.3; box('planks#0xffffff', x - 0.5, x + 0.5, f + 0.12, f + 0.12 + h, c - 0.5, c + 0.5); for (const p of [-0.45, -0.05, 0.35]) box('planks#0xc9b79c', x - 0.55, x + 0.55, f, f + 0.12, c + p, c + p + 0.1); solid(x - 0.5, x + 0.5, 0.12 + h, c - 0.5, c + 0.5); }
      }
    }

    // ---- roof ----
    const eave = 0.45;
    block(-X, X, top - SLAB, top, -Z, Z);
    if (S.roof === 'gable') {
      const alongX = W >= D, half = alongX ? Z : X, len = alongX ? X : Z, rise = half * (style === 'cottage' ? 0.95 : 0.75), slope = rise / half, over = half + eave, end = len + 0.3, y0 = top - eave * slope, peak = top + rise, thick = 0.14;
      const at3 = (l, a, h) => (alongX ? [l, h, a] : [a, h, -l]);
      for (const s of [-1, 1]) {
        const quad = (key, a, b, c, d) => flat(key, s > 0 ? [a, b, c, d] : [b, a, d, c], alongX ? [s, 0, 0] : [0, 0, -s]);
        quad(tiles, at3(-end, s * over, y0 + thick), at3(end, s * over, y0 + thick), at3(end, 0, peak + thick), at3(-end, 0, peak + thick));
        quad(trim, at3(end, s * over, y0), at3(-end, s * over, y0), at3(-end, 0, peak), at3(end, 0, peak));
        quad(trim, at3(-end, s * over, y0), at3(end, s * over, y0), at3(end, s * over, y0 + thick), at3(-end, s * over, y0 + thick));
        for (const e of [-1, 1]) { const c = [at3(e * end, s * over, y0), at3(e * end, 0, peak), at3(e * end, 0, peak + thick), at3(e * end, s * over, y0 + thick)]; flat(trim, s * e < 0 ? c : c.reverse()); }
        const g = [at3(s * len, -half, top), at3(s * len, half, top), at3(s * len, 0, peak)]; flat(skin, s < 0 ? g : [g[1], g[0], g[2]]);
      }
      const r = 0.1; if (alongX) box(tiles, -end, end, peak + thick - r, peak + thick + 0.06, -r, r); else box(tiles, -r, r, peak + thick - r, peak + thick + 0.06, -end, end);
      const cx = alongX ? len * 0.55 : half * 0.4, cz = alongX ? -half * 0.4 : -len * 0.55; box('brick#0xe2cdbf', cx - 0.35, cx + 0.35, top, peak + 0.7, cz - 0.3, cz + 0.3); box(trim, cx - 0.42, cx + 0.42, peak + 0.7, peak + 0.8, cz - 0.37, cz + 0.37); box('roofTile#0xffffff', cx - 0.12, cx + 0.12, peak + 0.8, peak + 1.1, cz - 0.12, cz + 0.12);
    } else {
      box(tiles, -X + 0.2, X - 0.2, top - 0.02, top + 0.03, -Z + 0.2, Z - 0.2, 'D');
      for (const [a, b, c, d] of [[-X, X, Z - 0.22, Z], [-X, X, -Z, -Z + 0.22], [-X, -X + 0.22, -Z + 0.22, Z - 0.22], [X - 0.22, X, -Z + 0.22, Z - 0.22]]) { box(skin, a, b, top, top + 0.75, c, d); box(trim, a - 0.04, b + 0.04, top + 0.75, top + 0.83, c - 0.04, d + 0.04); block(a, b, top, top + 0.83, c, d); }
      for (let i = 0; i < 2; i++) { const cx = (i ? 0.45 : -0.4) * X, cz = (rand() - 0.5) * Z; box('metal#0xa9afb0', cx - 0.8, cx + 0.8, top + 0.12, top + 1.05, cz - 0.55, cz + 0.55); for (let s = 0; s < 6; s++) box('paint#0x3f4648', cx - 0.7, cx + 0.7, top + 0.25 + s * 0.12, top + 0.3 + s * 0.12, cz + 0.55, cz + 0.57); block(cx - 0.8, cx + 0.8, top, top + 1.05, cz - 0.55, cz + 0.55); }
    }

    // ---- into the world ----
    const root = new T.Group(); root.name = 'building'; root.position.set(at[0], 0, at[1]);
    let triangles = 0;
    const geometries = [];
    const furniture = new T.Group(); furniture.name = 'building inside';
    for (const l of lists.values()) {
      const { key } = l;
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(l.p, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(l.n, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(l.u, 2)); if (l.c) g.setAttribute('color', new T.Float32BufferAttribute(l.c, 3)); g.computeBoundingSphere(); g.computeBoundingBox();
      const m = new T.Mesh(g, known(key)); m.name = 'building ' + key; m.castShadow = key !== 'pane#0' && key !== 'lamp'; m.receiveShadow = true; (l.inner ? furniture : root).add(m); geometries.push(g); triangles += l.p.length / 9;
    }
    root.add(furniture);
    const cube = new T.BoxGeometry(1, 1, 1), unseen = new T.MeshBasicMaterial({ visible: false }), solids = [];
    for (const [x0, x1, y0, y1, z0, z1, small] of blocks) {
      const m = new T.Mesh(cube, unseen), [cx, cz] = spin((x0 + x1) / 2, (z0 + z1) / 2), odd = turn % 2;
      m.name = 'building wall'; m.position.set(cx, (y0 + y1) / 2, cz); m.scale.set(odd ? z1 - z0 : x1 - x0, y1 - y0, odd ? x1 - x0 : z1 - z0); m.visible = false; m.raycast = () => {}; m.userData.camera = !small; root.add(m); solids.push(m);
    }
    const place = (x, z) => { const [a, b] = spin(x, z); return [at[0] + a, at[1] + b]; };
    const [ox, oz] = place(doorX, Z + 1.4), [ix, iz] = place(doorX, zi - 0.7);
    let gone = false;
    const release = () => { if (gone) return; gone = true; builds.delete(record); for (const m of solids) world.removeSolid(m); for (const g of geometries) g.dispose(); cube.dispose(); unseen.dispose(); if (!builds.size) tidy(); };
    const handle = Object.freeze({
      root, style, door: Object.freeze({ outside: Object.freeze({ x: ox, y: base - BASE, z: oz }), inside: Object.freeze({ x: ix, y: base, z: iz }) }),
      rooms: Object.freeze(rooms.map((r) => { const [x, z] = place((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2), odd = turn % 2; return Object.freeze({ kind: r.kind, floor: r.floor, x, y: r.y, z, w: odd ? r.z1 - r.z0 : r.x1 - r.x0, d: odd ? r.x1 - r.x0 : r.z1 - r.z0 }); })),
      footprint: Object.freeze({ x: at[0], z: at[1], w: turn % 2 ? D : W, d: turn % 2 ? W : D, r: Math.hypot(W, D) / 2 }),
      contains: (x, z, h) => Math.abs(x - at[0]) <= (turn % 2 ? zi : xi) && Math.abs(z - at[1]) <= (turn % 2 ? xi : zi) && (h === undefined || (h >= base - 0.1 && h <= top)),
      remove: () => { if (!gone) { world.remove(root); release(); } },
      stats: Object.freeze({ triangles, draws: lists.size, solids: solids.length, floors: levels, rooms: rooms.length }),
    });
    const record = { handle, furniture, lamps: options.lights === false ? [] : lamps.map(([x, h, z]) => { const [a, b] = place(x, z); return new T.Vector3(a, h, b); }) };
    builds.add(record); root.addEventListener('removed', release); world.add(root);
    for (const m of solids) world.addSolid(m);
    if (record.lamps.length && !world.headless) light();
    looked = 0;
    return handle;
  }

  /** A few real lights stand in for all lamps: those nearest to the player, in the building the player is in or beside. */
  function light() {
    if (lights) return;
    lights = Array.from({ length: LAMPS }, () => { const l = new T.PointLight(0xffdcae, 0, 9, 1.8); l.name = 'building lamp'; world.scene.add(l); return l; });
  }
  function update(camera) {
    if (!builds.size || performance.now() - looked < 200) return;
    looked = performance.now();
    const e = camera.matrixWorld.elements, eye = { x: e[12], y: e[13], z: e[14] }, near = [];
    for (const b of builds) { const f = b.handle.footprint; b.furniture.visible = Math.hypot(eye.x - f.x, eye.z - f.z) < f.r + INSIDE_SEEN; if (Math.abs(eye.x - f.x) > f.w / 2 + 10 || Math.abs(eye.z - f.z) > f.d / 2 + 10) continue; for (const p of b.lamps) near.push([(p.x - eye.x) ** 2 + 4 * (p.y - eye.y) ** 2 + (p.z - eye.z) ** 2, p]); }
    near.sort((a, b) => a[0] - b[0]);
    lights?.forEach((l, i) => { l.intensity = near[i] ? 9 : 0; if (near[i]) l.position.copy(near[i][1]); });
  }
  function tidy() { for (const m of shared.values()) m.dispose(); shared.clear(); for (const l of lights ?? []) { l.removeFromParent(); l.dispose(); } lights = null; }
  return Object.freeze({ styles: buildingStyles, build, update, dispose() { for (const b of [...builds]) b.handle.remove(); tidy(); } });
}
