// The cartoon kit behind `world.kit`: toon materials and ready-made cartoon things, all built from code.
// No DOM needed: THREE is passed in, so this runs headless in tests too.
// Every factory takes exactly one number from world.rand() to seed its own details, so each player
// builds the same world. Visual motion runs in onBeforeRender and never touches game state.

import { describe } from './materials.js';
import { createPeople } from './person.js';

const TAU = Math.PI * 2;
const OUTLINE = 0x3a2a4a;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Far enough apart to tell at a glance once person.js has shaded them. SHIRTS below is for made characters.
const PLAYER_SHIRTS = [0xe8353f, 0xff8a1f, 0xffd829, 0x3fbf4a, 0x22c9d6, 0x2f6bff, 0x9b4dff, 0xff77c8];

// Given to whoever has no name (server/rooms.ts and auth.ts, createWorld and addPlayer, a test play), so not a name.
const NO_NAME = new Set(['', 'Guest', 'Player', 'Tester']);

/** What a player's own shirt is picked from: their name, so a friend who comes back wears it again, else their id. */
export function shirtSeed(player) {
  // Cut as cleanText in server/store.ts cuts it (control and direction marks become spaces, trim, 24 UTF-16 units,
  // trim), so your own uncut name and the copy everyone else gets agree. Only then are inner spaces collapsed.
  const name = String(player.name ?? '').replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()
    .slice(0, 24).replace(/\s+/g, ' ').trim();
  return NO_NAME.has(name) ? player.id : 'name:' + name;
}

/** The shirt of a player who chose no look: from shirtSeed alone, so everyone sees the same one. */
export function shirtFor(id) {
  const text = String(id);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); // stir, or ids one letter apart land together
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return PLAYER_SHIRTS[h >>> 29];
}

export function seeded(seed) {
  let a = Math.floor(seed * 4294967296) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function valueNoise(seed) {
  const at = (x, z) => {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  return (x, z) => {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = at(ix, iz), b = at(ix + 1, iz), c = at(ix, iz + 1), d = at(ix + 1, iz + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

// ---------------------------------------------------------------- materials and geometry
const STYLES = new WeakMap();

/** Toon materials, outlines and a merging geometry builder. Shared with engine/genie.js. */
export function toonStyle(THREE) {
  let style = STYLES.get(THREE);
  if (style) return style;

  const ramp = new THREE.DataTexture(new Uint8Array([140, 140, 150, 160, 225, 240, 255, 255]), 8, 1, THREE.RedFormat);
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;

  const toon = (color = 0xffffff, opts = {}) => new THREE.MeshToonMaterial({ color, gradientMap: ramp, toneMapped: false, ...opts });

  const outline = (width = 0.03, color = OUTLINE, deform = null) => {
    const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, toneMapped: false });
    const thickness = { value: width };
    m.userData.thickness = thickness;
    return describe(m, 'outline', { width: thickness, ...deform });
  };

  /** Averages normals of coincident corners, so the outline shell stays closed on hard edges. */
  const hullNormals = (geo) => {
    const p = geo.attributes.position, n = geo.attributes.normal;
    const sums = new Map();
    const keys = [];
    for (let i = 0; i < p.count; i++) {
      const key = `${Math.round(p.getX(i) * 500)},${Math.round(p.getY(i) * 500)},${Math.round(p.getZ(i) * 500)}`;
      keys.push(key);
      const s = sums.get(key) ?? [0, 0, 0];
      s[0] += n.getX(i);
      s[1] += n.getY(i);
      s[2] += n.getZ(i);
      sums.set(key, s);
    }
    const out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const s = sums.get(keys[i]);
      const len = Math.hypot(s[0], s[1], s[2]) || 1;
      out.set([s[0] / len, s[1] / len, s[2] / len], i * 3);
    }
    return out;
  };

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const vPos = new THREE.Vector3();
  const vScale = new THREE.Vector3();

  /** Collects coloured parts and merges them into one geometry (one draw call). */
  const builder = () => {
    const parts = [];
    const b = {
      add(geometry, color, o = {}) {
        const geo = geometry.index ? geometry.toNonIndexed() : geometry.clone();
        const s = o.s ?? 1;
        vScale.set(...(Array.isArray(s) ? s : [s, s, s]));
        vPos.set(...(o.p ?? [0, 0, 0]));
        euler.set(...(o.r ?? [0, 0, 0]));
        matrix.compose(vPos, quat.setFromEuler(euler), vScale);
        geo.applyMatrix4(matrix);
        parts.push({ geo, color: new THREE.Color(color), part: o.part ?? 0, pivot: o.pivot ?? [0, 0, 0], hull: hullNormals(geo), line: o.line !== false });
        geometry.dispose();
        return b;
      },
      box: (w, h, d, color, o) => b.add(new THREE.BoxGeometry(w, h, d), color, o),
      ball: (r, color, o) => b.add(new THREE.SphereGeometry(r, o?.seg ?? 14, o?.rings ?? 10), color, o),
      cyl: (rt, rb, h, color, o) => b.add(new THREE.CylinderGeometry(rt, rb, h, o?.seg ?? 10), color, o),
      cone: (r, h, color, o) => b.add(new THREE.ConeGeometry(r, h, o?.seg ?? 10), color, o),
      pill: (r, len, color, o) => b.add(new THREE.CapsuleGeometry(r, len, 4, o?.seg ?? 10), color, o),
      torus: (r, t, color, o) => b.add(new THREE.TorusGeometry(r, t, 6, o?.seg ?? 16, o?.arc ?? TAU), color, o),
      build() {
        let count = 0;
        for (const p of parts) count += p.geo.attributes.position.count;
        const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), color = new Float32Array(count * 3);
        const onormal = new Float32Array(count * 3), aPart = new Float32Array(count), aPivot = new Float32Array(count * 3);
        let at = 0;
        for (const p of parts) {
          const n = p.geo.attributes.position.count;
          position.set(p.geo.attributes.position.array, at * 3);
          normal.set(p.geo.attributes.normal.array, at * 3);
          if (p.line) onormal.set(p.hull, at * 3);
          for (let i = at; i < at + n; i++) {
            color.set([p.color.r, p.color.g, p.color.b], i * 3);
            aPart[i] = p.part;
            aPivot.set(p.pivot, i * 3);
          }
          at += n;
          p.geo.dispose();
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
        geo.setAttribute('onormal', new THREE.BufferAttribute(onormal, 3));
        geo.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1));
        geo.setAttribute('aPivot', new THREE.BufferAttribute(aPivot, 3));
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
        return geo;
      },
    };
    return b;
  };

  const painted = toon(0xffffff, { vertexColors: true });
  const lines = new Map();
  const line = (width) => {
    if (!lines.has(width)) lines.set(width, outline(width));
    return lines.get(width);
  };
  /** A merged, outlined, shadowed mesh from a built geometry. */
  const mesh = (geo, o = {}) => {
    const m = new THREE.Mesh(geo, o.material ?? painted);
    m.castShadow = o.cast !== false;
    m.receiveShadow = o.receive !== false;
    const width = o.outline ?? 0.03;
    if (width) {
      const shell = new THREE.Mesh(geo, o.line ?? line(width));
      shell.name = 'outline';
      shell.raycast = () => {};
      m.add(shell);
    }
    return m;
  };

  style = { ramp, toon, outline, line, builder, mesh, painted, hull: hullNormals };
  STYLES.set(THREE, style);
  return style;
}

// ---------------------------------------------------------------- 5x7 letters for signs
const FONT = Object.fromEntries(('A:ehhvhhh B:uhhuhhu C:ehggghe D:uhhhhhu E:vgguggv F:vgguggg G:ehgnhhf H:hhhvhhh I:e44444e ' +
  'J:72222ic K:hikokih L:ggggggv M:hrllhhh N:hpljhhh O:ehhhhhe P:uhhuggg Q:ehhhlid R:uhhukih S:fgge11u T:v444444 U:hhhhhhe ' +
  'V:hhhhha4 W:hhhllrh X:hha4ahh Y:hha4444 Z:v1248gv 0:ehjlphe 1:4c4444e 2:eh1248v 3:u11e11u 4:26aiv22 5:vgu11he 6:68guhhe ' +
  '7:v124888 8:ehhehhe 9:ehhf12c !:4444404 ?:eh12404 .:0000004 ,:0000048 -:000e000 ::0400040 +:044v440 /:11248gg *:0avve40')
  .split(' ').map((g) => {
    const i = g.indexOf(':', 1);
    return [g.slice(0, i), [...g.slice(i + 1)].map((c) => parseInt(c, 32))];
  }));
FONT["'"] = [4, 4, 0, 0, 0, 0, 0];

function wrap(text, width, lines) {
  const out = [''];
  for (const word of String(text).toUpperCase().replaceAll('♥', '*').split(/\s+/).filter(Boolean)) {
    const line = out[out.length - 1];
    if (line && line.length + 1 + word.length > width) out.push(word.slice(0, width));
    else out[out.length - 1] = line ? `${line} ${word}` : word.slice(0, width);
  }
  return out.slice(0, lines);
}

// ---------------------------------------------------------------- the kit
export function createKit(world) {
  const { THREE, scene } = world;
  const style = toonStyle(THREE);
  const { builder, mesh, toon } = style;

  const footprints = new Set(); // {x, z, r, kind}
  const cache = new Map(); // shared geometry per variant
  let terrain = null;
  const ponds = [];
  const pathList = []; // {mesh, lift}
  const clearings = []; // {x, z, r} where plants were taken away
  const plants = new Set(); // {mesh, list: [[x, z]]} instanced grass and flowers
  let skyParts = null;
  let updateSky = null;
  let herds = 0;

  const cached = (key, make) => {
    let v = cache.get(key);
    if (!v) cache.set(key, (v = make()));
    return v;
  };
  const local = () => seeded(world.rand());
  const groundY = (x, z) => {
    const y = world.groundAt(x, z);
    return Number.isFinite(y) ? y : 0;
  };
  const waterAt = (x, z) => {
    for (const p of ponds) if (Math.hypot(x - p.x, z - p.z) < p.r * 0.95) return p.level;
    return -Infinity;
  };

  /** 'area' may be a radius, {at, radius}, {x, z, w, d} or [minX, minZ, maxX, maxZ]. */
  function areaOf(area, at, fallback = 30) {
    if (Array.isArray(area)) {
      const [x0, z0, x1, z1] = area;
      return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: Math.abs(x1 - x0), d: Math.abs(z1 - z0) };
    }
    if (area && typeof area === 'object') {
      const [x, z] = area.at ?? at ?? [area.x ?? 0, area.z ?? 0];
      if (area.w) return { x, z, w: area.w, d: area.d ?? area.w };
      return { x, z, r: area.radius ?? area.r ?? fallback };
    }
    const [x, z] = at ?? [0, 0];
    return { x, z, r: Number(area) || fallback };
  }
  function pick(a, rand) {
    if (a.r === undefined) return [a.x + (rand() - 0.5) * a.w, a.z + (rand() - 0.5) * a.d];
    const t = rand() * TAU, d = Math.sqrt(rand()) * a.r;
    return [a.x + Math.cos(t) * d, a.z + Math.sin(t) * d];
  }
  function circles(avoid) {
    return (avoid ?? []).map((v) => {
      if (Array.isArray(v)) return { x: v[0], z: v[1], r: v[2] ?? 2 };
      if (v?.position) return { x: v.position.x, z: v.position.z, r: v.userData.kit?.radius ?? 2 };
      return { x: v.at?.[0] ?? v.x ?? 0, z: v.at?.[1] ?? v.z ?? 0, r: v.radius ?? v.r ?? 2 };
    });
  }
  function free(x, z, r, extra = []) {
    for (const f of footprints) if (Math.hypot(x - f.x, z - f.z) < f.r + r) return false;
    for (const f of extra) if (Math.hypot(x - f.x, z - f.z) < f.r + r) return false;
    return true;
  }
  function findSpot(a, r, rand, extra) {
    let spot = pick(a, rand);
    for (let i = 0; i < 24 && !free(spot[0], spot[1], r, extra); i++) spot = pick(a, rand);
    return spot;
  }

  /**
   * Collision for part of an object: a footprint [x, z, w, d, h] in its own space, cut into small boxes
   * so that rotated buildings and slanted fences do not get one huge axis aligned box.
   */
  function solid(group, list) {
    const boxes = [];
    const straight = Math.abs(Math.sin(group.rotation.y * 2)) < 0.05;
    const material = cached('hidden', () => new THREE.MeshBasicMaterial({ visible: false }));
    for (const [x, z, w, d, h, turn = 0] of list) {
      const cell = straight && !turn ? Infinity : 1.2;
      const nx = Math.max(1, Math.ceil(w / cell)), nz = Math.max(1, Math.ceil(d / cell));
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < nz; j++) {
          const dx = -w / 2 + (i + 0.5) * (w / nx), dz = -d / 2 + (j + 0.5) * (d / nz);
          if (nx > 2 && nz > 2 && i > 0 && i < nx - 1 && j > 0 && j < nz - 1) continue; // only the shell
          const geo = cached(`solid:${(w / nx).toFixed(2)},${h},${(d / nz).toFixed(2)}`,
            () => new THREE.BoxGeometry(w / nx, h, d / nz).translate(0, h / 2, 0));
          const box = new THREE.Mesh(geo, material);
          box.position.set(x + dx * Math.cos(turn) + dz * Math.sin(turn), 0, z - dx * Math.sin(turn) + dz * Math.cos(turn));
          box.userData.camera = h >= 3; // only tall things are worth pulling the camera in for
          box.raycast = () => {};
          group.add(box);
          boxes.push(box);
        }
      }
    }
    return boxes;
  }

  const settlers = new WeakMap(); // object -> fits its footprint and collision to where it now stands
  /** Puts a finished object into the world: position, ground, footprint, collision. */
  function place(obj, o, spec = {}) {
    const rand = spec.rand ?? Math.random;
    const scale = o.scale ?? 1;
    const radius = (spec.radius ?? 1) * scale;
    obj.userData.kit = { kind: spec.kind, radius };
    obj.scale.setScalar(scale);
    if (o.add === false) {
      obj.rotation.y = o.rot ?? 0;
      return obj;
    }
    const at = o.at ?? (o.position ? [o.position[0], o.position[2] ?? o.position[1]] : findSpot(areaOf(o.area ?? 20), radius, rand));
    obj.position.set(at[0], (o.y ?? groundY(at[0], at[1])) - (spec.sink ?? 0) * scale, at[1]);
    obj.rotation.y = o.rot ?? spec.rot?.(at) ?? rand() * TAU;
    world.add(obj);

    const print = { x: at[0], z: at[1], r: radius, kind: spec.kind };
    let boxes = o.solid === false || !spec.solids ? [] : solid(obj, spec.solids);
    let cut = obj.rotation.y;
    const enter = () => {
      Object.assign(print, { x: obj.position.x, z: obj.position.z, r: (radius / scale) * obj.scale.x });
      if (boxes.length && spec.kind !== 'fence' && cut !== obj.rotation.y) { // boxes are cut to fit how it is turned
        for (const b of boxes) { world.removeSolid(b); obj.remove(b); }
        boxes = solid(obj, spec.solids);
        cut = obj.rotation.y;
      }
      if (spec.footprint !== false) { footprints.add(print); changed(); }
      obj.updateWorldMatrix(true, true);
      for (const b of boxes) world.addSolid(b);
    };
    enter();
    settlers.set(obj, enter);
    obj.addEventListener('added', enter);
    obj.addEventListener('removed', () => {
      footprints.delete(print); changed();
      for (const b of boxes) world.removeSolid(b);
    });
    if (spec.clears) clearPlants(at[0], at[1], radius * spec.clears);
    return obj;
  }
  const faceMiddle = ([x, z]) => Math.atan2(-x, -z);

  /** Removes grass and flowers from a spot that something else has just taken. */
  function clearPlants(x, z, r) {
    clearings.push({ x, z, r }); if (clearings.length > 4000) clearings.shift();
    changed();
    const matrix = new THREE.Matrix4();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const { mesh: m, list } of plants) {
      let changed = false;
      list.forEach(([px, pz], i) => {
        if (Math.hypot(px - x, pz - z) >= r) return;
        m.getMatrixAt(i, matrix);
        zero.setPosition(matrix.elements[12], matrix.elements[13], matrix.elements[14]);
        m.setMatrixAt(i, zero);
        changed = true;
      });
      if (changed) m.instanceMatrix.needsUpdate = true;
    }
  }
  /** Meadows look at the land again. */
  const changed = () => { for (const m of world.meadows ?? []) m.version++; };
  /** Keeps grass and flowers on the ground after the ground changes shape. */
  function reseatPlants() {
    changed();
    const matrix = new THREE.Matrix4();
    for (const { mesh: m, list } of plants) {
      list.forEach(([x, z], i) => {
        m.getMatrixAt(i, matrix);
        matrix.elements[13] = groundY(x, z) - 0.02;
        m.setMatrixAt(i, matrix);
      });
      m.instanceMatrix.needsUpdate = true;
    }
  }

  // ---------------- terrain ----------------
  function makeTerrain(o = {}) {
    if (terrain) {
      world.remove(terrain.mesh);
      terrain.mesh.geometry.dispose();
      terrain.mesh.material.dispose();
      // the far trees share their geometry and material with every other tree; free only their instances
      for (const child of terrain.mesh.children) child.dispose?.();
    }
    const size = o.size ?? 110;
    const hills = o.hills ?? 1;
    const flat = o.flat ?? 16;
    const rand = local();
    const noise = valueNoise(Math.floor(rand() * 1e9));
    const span = size * 1.7;
    const n = Math.min(170, Math.round(span / 1.2));
    const cell = span / n;
    const heights = new Float32Array((n + 1) * (n + 1));
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = -span / 2 + i * cell, z = -span / 2 + j * cell;
        const r = Math.hypot(x, z);
        const roll = (noise(x / 17, z / 17) - 0.45) * 3.2 + (noise(x / 7 + 31, z / 7) - 0.5) * 0.7;
        const far = smooth(size * 0.4, size * 0.68, r) * (5 + noise(x / 22 + 7, z / 22 + 3) * 13);
        heights[j * (n + 1) + i] = hills * (roll * smooth(flat * 0.5, flat * 1.9, r) + far);
      }
    }
    const height = (x, z) => {
      const gx = clamp((x + span / 2) / cell, 0, n - 1e-4), gz = clamp((z + span / 2) / cell, 0, n - 1e-4);
      const i = Math.floor(gx), j = Math.floor(gz);
      const fx = gx - i, fz = gz - j;
      const a = heights[j * (n + 1) + i], b = heights[j * (n + 1) + i + 1];
      const c = heights[(j + 1) * (n + 1) + i], d = heights[(j + 1) * (n + 1) + i + 1];
      // the same two triangles the mesh draws, so feet meet the grass exactly
      return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
    };

    const geo = new THREE.PlaneGeometry(span, span, n, n);
    geo.rotateX(-Math.PI / 2);
    const base = new THREE.Color(o.color ?? 0x7fce45);
    const light = base.clone().offsetHSL(-0.035, 0.03, 0.07);
    const dark = base.clone().offsetHSL(0.03, 0, -0.05);
    const c = new THREE.Color();
    const colors = new Float32Array((n + 1) * (n + 1) * 3);
    for (let k = 0; k < heights.length; k++) {
      const x = geo.attributes.position.getX(k), z = geo.attributes.position.getZ(k);
      const a = noise(x / 11 + 90, z / 11 + 40), b = noise(x / 4.5, z / 4.5 + 70);
      // Broad meadow patches plus fine mottling: visual only, never alter the collision grid.
      c.copy(base).lerp(light, smooth(0.34, 0.76, a) * 0.7).lerp(dark, smooth(0.32, 0.82, b) * 0.65);
      const row = Math.floor(k / (n + 1)), col = k % (n + 1);
      const dx = heights[row * (n + 1) + Math.min(n, col + 1)] - heights[row * (n + 1) + Math.max(0, col - 1)];
      const dz = heights[Math.min(n, row + 1) * (n + 1) + col] - heights[Math.max(0, row - 1) * (n + 1) + col];
      c.lerp(dark, smooth(0.25, 1.5, Math.hypot(dx, dz) / (2 * cell)) * 0.35);
      c.multiplyScalar(0.94 + noise(x * 0.65 + 7, z * 0.65 - 9) * 0.12);
      colors.set([c.r, c.g, c.b], k * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = toon(0xffffff, { vertexColors: true });
    // World-sized, derivative-filtered detail. No texture downloads, extra geometry or draw calls.
    // Legacy low tier retains baked color patches without fragment-noise hashes; preserveArt keeps the authored grain.
    const grain = { value: world.graphics?.tier === 'low' && !world.graphics?.preserveArt ? 0 : 1 };
    describe(material, 'ground', { grain });
    const land = new THREE.Mesh(geo, material);
    land.receiveShadow = true;
    land.name = 'terrain';
    land.userData.scenery = true;
    terrain = { mesh: land, size, span, n, cell, heights, height, paint: colors, grain };
    shape();
    scene.add(land);
    world.ground(height);
    for (const p of o.paths ?? []) paths(p.points ?? p, p);
    if (o.woods !== false && hills > 0) woods(size, rand);
    return land;
  }
  /** Writes the height grid into the mesh. */
  function shape() {
    const geo = terrain.mesh.geometry;
    for (let k = 0; k < terrain.heights.length; k++) geo.attributes.position.setY(k, terrain.heights[k]);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
  }
  /** Levels (or dishes out) the land around a spot, for buildings and ponds. */
  function level(x, z, r, depth = 0, tint) {
    const y = groundY(x, z);
    if (!terrain) return y;
    const { n, cell, span, heights, paint } = terrain;
    const reach = r * 1.7 + 1;
    const colour = tint === undefined ? null : new THREE.Color(tint);
    for (let j = Math.max(0, Math.floor((z - reach + span / 2) / cell)); j <= Math.min(n, Math.ceil((z + reach + span / 2) / cell)); j++) {
      for (let i = Math.max(0, Math.floor((x - reach + span / 2) / cell)); i <= Math.min(n, Math.ceil((x + reach + span / 2) / cell)); i++) {
        const d = Math.hypot(-span / 2 + i * cell - x, -span / 2 + j * cell - z);
        const k = j * (n + 1) + i;
        const w = 1 - smooth(r * 1.1, reach, d);
        heights[k] += (y - heights[k]) * w;
        if (depth && d < r) heights[k] = y - depth * (1 - (d / r) ** 2);
        if (colour && d < r * 1.22) {
          const t = 1 - smooth(r * 1.02, r * 1.22, d);
          paint[k * 3] += (colour.r - paint[k * 3]) * t;
          paint[k * 3 + 1] += (colour.g - paint[k * 3 + 1]) * t;
          paint[k * 3 + 2] += (colour.b - paint[k * 3 + 2]) * t;
        }
      }
    }
    shape();
    for (const p of pathList) drape(p);
    reseatPlants();
    return y;
  }

  /** Shapes the land by strokes of [x, z, radius, rise]; a rise of 0 flattens. False when there is no land. */
  function sculpt(strokes) {
    if (!terrain) return false;
    const { n, cell, span, heights } = terrain;
    for (const [x, z, r, d] of strokes) {
      const y = groundY(x, z);
      const range = (v) => [Math.max(0, Math.floor((v - r + span / 2) / cell)), Math.min(n, Math.ceil((v + r + span / 2) / cell))];
      const [i0, i1] = range(x), [j0, j1] = range(z);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const w = 1 - smooth(d ? 0 : r * 0.7, r, Math.hypot(-span / 2 + i * cell - x, -span / 2 + j * cell - z));
          const k = j * (n + 1) + i;
          heights[k] += d ? d * w : (y - heights[k]) * w;
        }
      }
    }
    relay();
    return true;
  }
  function relay() {
    shape();
    for (const p of pathList) drape(p);
    reseatPlants();
  }

  // One set of shader uniforms per world, with no CPU pose updates and no
  // coupling to the fixed trunk collider. Geometry bounds include the bend.
  let stillTreeTime=0;
  const treeTime={get value(){if(!world.graphics?.reducedMotion)stillTreeTime=Number.isFinite(world.time)?world.time:0;return stillTreeTime;}};
  const treeAmount={get value(){return world.graphics?.tier==='low'?.025:world.graphics?.tier==='balanced'?.055:.085;}};
  const treeWindMaterial=instanced=>cached('tree-wind:'+instanced,()=>describe(toon(0xffffff,{vertexColors:true}),'treeWind',{time:treeTime,amount:treeAmount,instanced}));
  const treeWindLine=()=>cached('tree-wind-line',()=>describe(style.outline(.045),'treeWind',{time:treeTime,amount:treeAmount,instanced:false}));

  /** A far ring of trees on the outer hills, instanced so it costs two draw calls. */
  function woods(size, rand) {
    const dummy = new THREE.Object3D();
    for (const kind of ['round', 'pine']) {
      const count = 90;
      const trees = new THREE.InstancedMesh(treeGeometry(kind, 0), treeWindMaterial(true), count);
      for (let i = 0; i < count; i++) {
        const a = ((i + rand()) / count) * TAU, d = size * (0.47 + rand() * 0.3);
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        dummy.position.set(x, groundY(x, z) - 0.2, z);
        dummy.rotation.set(0, rand() * TAU, 0);
        dummy.scale.setScalar(0.8 + rand() * 0.9);
        dummy.updateMatrix();
        trees.setMatrixAt(i, dummy.matrix);
      }
      trees.computeBoundingSphere();
      terrain.mesh.add(trees);
    }
  }

  // ---------------- paths ----------------
  function drape(p) {
    const pos = p.mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, Math.max(groundY(pos.getX(i), pos.getZ(i)), waterAt(pos.getX(i), pos.getZ(i))) + p.lift[i]);
    pos.needsUpdate = true;
    p.mesh.geometry.computeVertexNormals();
  }
  function paths(points, o = {}) {
    if (!Array.isArray(points) || points.length < 2) return null;
    const rand = local();
    const width = o.width ?? 2.4;
    const inner = new THREE.Color(o.color ?? 0xf6d892);
    const edge = inner.clone().offsetHSL(-0.01, 0, -0.1);
    const position = [], color = [], index = [], lift = [];
    const vert = (x, z, c, up) => {
      position.push(x, 0, z);
      color.push(c.r, c.g, c.b);
      lift.push(up);
      return lift.length - 1;
    };
    // a soft curve through the points
    const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const steps = Math.max(2, Math.ceil(curve.getLength() / 0.7));
    const at = new THREE.Vector3(), dir = new THREE.Vector3();
    let row = null;
    const prints = [];
    for (let i = 0; i <= steps; i++) {
      curve.getPointAt(i / steps, at);
      curve.getTangentAt(i / steps, dir);
      const sx = -dir.z, sz = dir.x;
      const half = (width / 2) * (0.88 + rand() * 0.24);
      const next = [-1, -0.68, 0, 0.68, 1].map((s) => vert(at.x + sx * half * s, at.z + sz * half * s, Math.abs(s) === 1 ? edge : inner, Math.abs(s) === 1 ? 0.025 : 0.06));
      if (row) for (let k = 0; k < 4; k++) index.push(row[k], row[k + 1], next[k], row[k + 1], next[k + 1], next[k]);
      row = next;
      if (i % 3 === 0) prints.push({ x: at.x, z: at.z, r: width / 2, kind: 'path' });
    }
    for (const end of [points[0], points[points.length - 1]]) {
      const c = vert(end[0], end[1], inner, 0.062);
      const ring = [];
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * TAU;
        ring.push(vert(end[0] + Math.cos(a) * width * 0.55, end[1] + Math.sin(a) * width * 0.55, edge, 0.027));
      }
      for (let k = 0; k < 16; k++) index.push(c, ring[(k + 1) % 16], ring[k]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    geo.setIndex(index);
    const ribbon = new THREE.Mesh(geo, toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    ribbon.receiveShadow = true;
    const entry = { mesh: ribbon, lift };
    pathList.push(entry);
    drape(entry);
    ribbon.userData.scenery = true;
    scene.add(ribbon);
    for (const f of prints) {
      footprints.add(f);
      clearPlants(f.x, f.z, f.r);
    }
    ribbon.addEventListener('removed', () => {
      for (const f of prints) footprints.delete(f);
      pathList.splice(pathList.indexOf(entry), 1);
    });
    return ribbon;
  }

  // ---------------- sky ----------------
  function cloudGeometry(rand) {
    const b = builder();
    const puffs = [[0, 0, 0, 1], [-1.05, -0.25, 0.1, 0.72], [1.1, -0.2, -0.1, 0.78], [-0.45, 0.45, 0, 0.7], [0.55, 0.38, 0.1, 0.62], [-1.85, -0.45, 0, 0.45], [1.9, -0.45, 0.05, 0.46]];
    for (const [x, y, z, r] of puffs) b.ball(r * (0.9 + rand() * 0.25), 0xffffff, { p: [x, y, z], seg: 12, rings: 8 });
    const geo = b.build();
    const pos = geo.attributes.position, col = geo.attributes.color;
    const low = new THREE.Color(0xc3e2ff), high = new THREE.Color(0xffffff), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      // flat bottoms, white tops
      if (pos.getY(i) < -0.55) pos.setY(i, -0.55 + (pos.getY(i) + 0.55) * 0.15);
      c.copy(low).lerp(high, smooth(-0.6, 0.45, pos.getY(i)));
      col.setXYZ(i, c.r, c.g, c.b);
    }
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
  function sky(o = {}) {
    const top = o.top ?? 0x3f9dff, bottom = o.bottom ?? 0xd4f1ff;
    world.sky(top, bottom);
    scene.fog = new THREE.Fog(bottom, o.fog?.[0] ?? 80, o.fog?.[1] ?? 290);
    if (skyParts) {
      const disposed = new Set();
      for (const part of skyParts) {
        world.remove(part);
        part.traverse((o) => {
          if (o.isLight) return o.dispose(); // the shadow map
          if (o.isInstancedMesh) o.dispose();
          for (const resource of [o.geometry, ...(Array.isArray(o.material) ? o.material : [o.material])]) {
            if (resource && !disposed.has(resource)) { resource.dispose(); disposed.add(resource); }
          }
        });
      }
    }
    const rand = local();
    const count = o.clouds === false ? 0 : typeof o.clouds === 'number' ? (Number.isFinite(o.clouds) ? clamp(Math.floor(o.clouds), 0, 60) : 22) : 22;

    const light = o.light ?? 1;
    const hemi = new THREE.HemisphereLight(o.fill ?? 0xdcefff, o.ground ?? 0x8fae5a, (o.fillLight ?? 1.25) * light);
    const sun = new THREE.DirectionalLight(o.sun ?? 0xfff0d2, (o.sunLight ?? 2.15) * light);
    const from = new THREE.Vector3(22, 34, 18); // where the light comes from
    if (o.sunFrom) { const far = from.length(); from.fromArray(o.sunFrom); from.y = Math.max(from.y, 1); from.setLength(far); }
    sun.position.copy(from);
    sun.castShadow = true;
    sun.userData.graphicsShadow = true;
    const shadowSize = world.graphics?.tier === 'balanced' ? 1024 : 2048;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.05;
    Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 110 });

    // the clouds, a fat round sun, and the job of keeping shadows around whoever is looking
    const heaven = new THREE.Group();
    const glow = new THREE.Mesh(new THREE.CircleGeometry(13, 32), new THREE.MeshBasicMaterial({ color: 0xfff3a8, fog: false, toneMapped: false }));
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(72, 72), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, toneMapped: false,
      uniforms: { color: { value: new THREE.Color(0xfff6c4) } },
      vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: 'uniform vec3 color; varying vec2 vUv; void main(){float d=length(vUv-0.5)*2.0;float a=pow(max(0.0,1.0-d),3.0)*0.42;gl_FragColor=vec4(color,a);\n#include <colorspace_fragment>\n}',
    }));
    describe(halo.material, 'halo', halo.material.uniforms);
    // The visible sun and its directional light share a direction, so shadows agree with the sky.
    glow.position.copy(sun.position).normalize().multiplyScalar(330);
    glow.lookAt(0, 0, 0);
    halo.position.copy(glow.position);
    halo.quaternion.copy(glow.quaternion);
    if (o.disk === false) glow.scale.setScalar(1e-4); // still drawn: it moves the sky along
    heaven.add(glow);
    if (o.disk !== false) heaven.add(halo);

    const drift = new THREE.Group();
    const cloudMat = count ? new THREE.MeshBasicMaterial({ color: o.cloud ?? 0xffffff, vertexColors: true, fog: false, toneMapped: false }) : null;
    const dummy = new THREE.Object3D();
    for (let v = 0; v < Math.min(2, count); v++) {
      const clouds = new THREE.InstancedMesh(cloudGeometry(rand), cloudMat, Math.floor((count + 1 - v) / 2));
      clouds.name = 'kit-clouds';
      clouds.frustumCulled = false;
      for (let i = 0; i < clouds.count; i++) {
        const a = ((i * 2 + v + rand() * 0.7) / count) * TAU, d = 190 + rand() * 110;
        dummy.position.set(Math.cos(a) * d, 26 + rand() * 62, Math.sin(a) * d);
        dummy.lookAt(0, dummy.position.y, 0);
        dummy.scale.setScalar(7 + rand() * 9);
        dummy.updateMatrix();
        clouds.setMatrixAt(i, dummy.matrix);
      }
      drift.add(clouds);
    }
    heaven.add(drift);
    const eye = new THREE.Vector3(), ahead = new THREE.Vector3();
    glow.frustumCulled = false;
    updateSky = (camera) => {
      camera.getWorldPosition(eye);
      heaven.position.set(eye.x, 0, eye.z);
      if (!world.graphics?.reducedMotion) drift.rotation.y = world.time * 0.004;
      // keep the shadow box just ahead of the view
      camera.getWorldDirection(ahead);
      const texel = 64 / sun.shadow.mapSize.x;
      const x = Math.round((eye.x + ahead.x * 14) / texel) * texel, z = Math.round((eye.z + ahead.z * 14) / texel) * texel;
      sun.target.position.set(x, 0, z);
      sun.position.set(x + from.x, from.y, z + from.z);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
      heaven.updateMatrixWorld(true);
    };
    glow.onBeforeRender = (renderer, s, camera) => updateSky(camera);
    skyParts = [hemi, sun, sun.target, heaven];
    for (const part of skyParts) part.userData.scenery = true;
    scene.add(...skyParts);
    return heaven;
  }

  // Soft baked ambient depth beneath foliage and at the foot of stones, retaining their palette.
  function shadeNature(geo) {
    geo.computeBoundingBox();
    const { min, max } = geo.boundingBox;
    const span = Math.max(0.01, max.y - min.y);
    const p = geo.attributes.position, n = geo.attributes.normal, c = geo.attributes.color;
    for (let i = 0; i < p.count; i++) {
      const height = (p.getY(i) - min.y) / span;
      const light = 0.82 + 0.12 * smooth(0, 0.8, height) + 0.06 * (n.getY(i) * 0.5 + 0.5);
      c.setXYZ(i, c.getX(i) * light, c.getY(i) * light, c.getZ(i) * light);
    }
    return geo;
  }

  // ---------------- plants and stones ----------------
  function treeGeometry(kind, variant) {
    return cached(`tree:${kind}:${variant}`, () => {
      const rand = seeded((variant + 1) * 0.1373 + kind.length * 0.0517);
      const b = builder();
      if (kind === 'pine') {
        b.cyl(0.2, 0.32, 1.1, 0x8d5a32, { p: [0, 0.5, 0] });
        const greens = [0x23935a, 0x2ca862, 0x3bbc6a];
        for (let i = 0; i < 3; i++) b.cone(1.55 - i * 0.36, 1.6 - i * 0.18, greens[i], { p: [0, 1.6 + i * 0.85, 0], r: [0, i, 0], seg: 11 });
      } else {
        const leaf = kind === 'blossom' ? [0xff9ec4, 0xffb6d5, 0xf884b4] : kind === 'autumn' ? [0xffa13d, 0xffbb45, 0xf0792f] : [0x45b83f, 0x5cca46, 0x72d64f];
        b.cyl(0.22, 0.38, 1.9, 0x9b6437, { p: [0, 0.9, 0] });
        b.cyl(0.08, 0.14, 0.8, 0x9b6437, { p: [0.3, 1.65, 0], r: [0, 0, -0.8] });
        const blobs = [[0, 2.85, 0, 1.25], [-0.95, 2.45, 0.15, 0.8], [0.98, 2.55, -0.1, 0.85], [0.1, 3.75, 0.1, 0.82], [0.15, 2.4, 0.85, 0.75], [-0.2, 2.5, -0.85, 0.78]];
        blobs.forEach(([x, y, z, r], i) => b.ball(r * (0.92 + rand() * 0.2), leaf[i % 3], { p: [x, y, z], s: [1, 0.9, 1] }));
        if (kind === 'apple') {
          for (let i = 0; i < 11; i++) {
            const [x, y, z, r] = blobs[i % blobs.length];
            const a = rand() * TAU, up = rand() * 0.9 - 0.45;
            b.ball(0.16, 0xf23b3b, { p: [x + Math.cos(a) * r * 0.93, y + up * r, z + Math.sin(a) * r * 0.93], seg: 8, rings: 6 });
          }
        }
      }
      const geo=shadeNature(b.build());
      // Maximum wind bend < 0.25m on the tallest kit canopy. Keep GPU/CPU
      // culling conservative at screen edges; collisions use the trunk box.
      geo.boundingBox.expandByScalar(.35);geo.boundingSphere.radius+=.35;
      return geo;
    });
  }
  function tree(o = {}) {
    const rand = local();
    const kinds = ['round', 'round', 'apple', 'pine', 'blossom'];
    const kind = o.kind ?? kinds[Math.floor(rand() * kinds.length)];
    const variant = Math.floor(rand() * 3);
    const g = new THREE.Group();
    const m = mesh(treeGeometry(kind, variant), o.wind===false ? {outline:.045} : {outline:.045,material:treeWindMaterial(false),line:treeWindLine()});
    g.add(m);
    const size = 0.88 + rand() * 0.3;
    m.scale.setScalar(size);
    return place(g, o, { rand, kind: 'tree', radius: 1.3 * size, sink: 0.08, solids: [[0, 0, 0.7, 0.7, 2.2]] });
  }
  function bush(o = {}) {
    const rand = local();
    const variant = Math.floor(rand() * 3);
    const geo = cached(`bush:${variant}:${o.berries ?? ''}`, () => {
      const r = seeded(0.31 + variant * 0.2);
      const b = builder();
      const greens = [0x3fae44, 0x55c04a, 0x6bcf4c];
      [[0, 0.45, 0, 0.62], [-0.55, 0.3, 0.1, 0.44], [0.58, 0.32, -0.05, 0.46], [0.1, 0.28, 0.45, 0.4]].forEach(([x, y, z, s], i) => b.ball(s, greens[i % 3], { p: [x, y, z], s: [1, 0.85, 1] }));
      const dots = o.berries ?? [0xff5d8f, 0xffffff, 0xffd23f][variant];
      for (let i = 0; i < 9; i++) {
        const a = r() * TAU, h = 0.35 + r() * 0.5;
        const d = Math.sqrt(Math.max(0.05, 0.4 - (h - 0.45) ** 2));
        b.ball(0.08, dots, { p: [Math.cos(a) * d, h, Math.sin(a) * d], seg: 7, rings: 5, line: false });
      }
      return shadeNature(b.build());
    });
    const g = new THREE.Group();
    g.add(mesh(geo));
    return place(g, o, { rand, kind: 'bush', radius: 0.9, sink: 0.05, solids: o.solid === true ? [[0, 0, 1.2, 1.2, 0.8]] : null });
  }
  function rock(o = {}) {
    const rand = local();
    const variant = Math.floor(rand() * 4);
    const geo = cached(`rock:${variant}`, () => {
      const r = seeded(0.57 + variant * 0.11);
      const stone = (s) => {
        const g = new THREE.IcosahedronGeometry(s, 0);
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          // corners repeat per face, so jitter by position to keep the stone closed
          const k = 1 + 0.28 * Math.sin(p.getX(i) * 9.1 + p.getY(i) * 5.3 + p.getZ(i) * 7.7 + variant);
          p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
        }
        g.computeVertexNormals();
        return g;
      };
      const b = builder();
      b.add(stone(0.7), 0xaab4c8, { p: [0, 0.35, 0], r: [r(), r() * TAU, 0], s: [1.15, 0.75, 1] });
      b.add(stone(0.36), 0x98a2b8, { p: [0.75, 0.15, 0.3], r: [r(), r() * TAU, 0] });
      return shadeNature(b.build());
    });
    const g = new THREE.Group();
    g.add(mesh(geo));
    return place(g, o, { rand, kind: 'rock', radius: 1, sink: 0.08, solids: [[0, 0, 1.3, 1.1, 0.7]] });
  }

  // ---------------- flowers and grass ----------------
  function spots(count, o, rand, gap) {
    const a = areaOf(o.area, o.at, 30);
    const avoid = circles(o.avoid);
    const out = [];
    for (let i = 0; i < count * 3 && out.length < count; i++) {
      const [x, z] = pick(a, rand);
      if (free(x, z, gap, avoid)) out.push([x, z]);
    }
    return out;
  }
  /** Sways the tops of instanced plants in the vertex shader. */
  function swaying(material, amount, upright = false) {
    const time = { value: 0 };
    describe(material, 'sway', { time, amount: { value: amount }, upright });
    return time;
  }
  function instanced(geo, material, list, rand, o) {
    const time = swaying(material, o.sway, o.upright);
    const m = new THREE.InstancedMesh(geo, material, list.length);
    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    list.forEach(([x, z], i) => {
      dummy.position.set(x, groundY(x, z) - 0.02, z);
      dummy.rotation.set(0, rand() * TAU, 0);
      dummy.scale.setScalar((o.scale ?? 1) * (0.7 + rand() * 0.7));
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      if (o.tints) m.setColorAt(i, tint.set(o.tints[Math.floor(rand() * o.tints.length)]));
    });
    m.computeBoundingSphere();
    m.receiveShadow = true;
    m.onBeforeRender = () => { if (!world.graphics?.reducedMotion) time.value = world.time; };
    const entry = { mesh: m, list };
    plants.add(entry);
    m.addEventListener('removed', () => plants.delete(entry));
    m.addEventListener('added', () => plants.add(entry));
    return m;
  }
  function flowers(o = {}) {
    const rand = local();
    const count = clamp(o.count ?? 150, 1, 1500);
    const colors = o.colors ?? (o.color !== undefined ? [o.color] : [0xff6fae, 0xffd93d, 0xffffff, 0xa77bff, 0xff7a59]);
    const list = spots(count, o, rand, 0.3);
    const g = new THREE.Group();
    const per = Math.ceil(list.length / colors.length);
    colors.forEach((color, c) => {
      const mine = list.slice(c * per, (c + 1) * per);
      if (!mine.length) return;
      const geo = cached(`flower:${color}`, () => {
        const b = builder();
        b.cyl(0.018, 0.025, 0.32, 0x3f9b3a, { p: [0, 0.16, 0], seg: 4 });
        b.ball(0.09, 0x4fb845, { p: [0.08, 0.06, 0], s: [1, 0.25, 0.5], seg: 5, rings: 3 });
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * TAU;
          b.ball(0.085, color, { p: [Math.cos(a) * 0.085, 0.34, Math.sin(a) * 0.085], s: [1, 0.4, 1], seg: 6, rings: 3 });
        }
        b.ball(0.055, color === 0xffd93d ? 0xff8a3d : 0xffc62e, { p: [0, 0.365, 0], seg: 6, rings: 3 });
        return b.build();
      });
      g.add(instanced(geo, toon(0xffffff, { vertexColors: true }), mine, rand, { sway: 0.12, scale: o.scale }));
    });
    g.addEventListener('removed', () => {
      for (const e of [...plants]) if (e.mesh.parent === g) plants.delete(e);
    });
    g.userData.scenery = true; // spread over the land: not a thing to pick up in the editor
    world.add(g);
    return g;
  }
  function grass(o = {}) {
    const rand = local();
    const count = clamp(o.count ?? 900, 1, 5000);
    const m = instanced(tuft(), toon(o.color ?? 0xffffff, { vertexColors: true, side: THREE.DoubleSide }), spots(count, o, rand, 0.15), rand, { sway: 0.22, scale: o.scale, upright: true });
    m.userData.scenery = true; // spread over the land: not a thing to pick up in the editor
    world.add(m);
    return m;
  }
  function tuft() {
    return cached('grass', () => {
      const position = [], normal = [], color = [];
      const low = new THREE.Color(0x66bb38), high = new THREE.Color(0xb4ea5c);
      const mid = low.clone().lerp(high, 0.6);
      [[0, 0, 0.34, 0], [0.11, 0.05, 0.25, 0.3], [-0.1, -0.04, 0.27, -0.28], [0.02, -0.12, 0.2, 0.12], [-0.04, 0.12, 0.22, -0.1]].forEach(([x, z, h, lean]) => {
        const foot = [x - 0.045, 0, low], heel = [x + 0.045, 0, low];
        const left = [x + lean * h * 0.3 - 0.032, h * 0.6, mid], right = [x + lean * h * 0.3 + 0.032, h * 0.6, mid];
        const tip = [x + lean * h * 1.3, h, high];
        for (const [px, py, c] of [foot, heel, right, foot, right, left, left, right, tip]) {
          position.push(px, py, z);
          normal.push(0, 1, 0); // lit like the ground it grows from
          color.push(c.r, c.g, c.b);
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
      return g;
    });
  }
  /** Dense grass around the camera, wherever it goes. Needs WebGPU; otherwise it is ordinary grass. */
  function meadow(o = {}) {
    const g = new THREE.Group();
    g.name = 'Meadow'; g.userData.scenery = true;
    const density = clamp(Number(o.density) || 6, 0.2, 30), reach = clamp(Number(o.reach) || 45, 10, 120);
    const all = o.area === undefined, a = all ? { x: 0, z: 0, w: terrain?.span ?? 60, d: terrain?.span ?? 60 } : areaOf(o.area, o.at, 30);
    if (world.renderer?.backend?.isWebGPUBackend !== true) {
      // fewer, near the middle, where they do most
      const w = Math.min(a.w ?? Infinity, 80), d = Math.min(a.d ?? Infinity, 80), land = a.r === undefined ? w * d : Math.PI * a.r ** 2;
      const m = grass({ ...o, area: a.r === undefined ? { x: a.x, z: a.z, w, d } : a, count: Math.min(4000, Math.round(land * density * 0.4)) });
      g.add(m); world.add(g);
      return g;
    }
    const from = { value: new THREE.Vector2() }, time = { value: 0 };
    const material = toon(o.color ?? 0xffffff, { vertexColors: true, side: THREE.DoubleSide });
    describe(material, 'meadow', { time, from, amount: { value: 0.22 } });
    const avoid = circles(o.avoid), whole = all && !terrain; // a streamed world has no end here
    const wish = { object: g, geometry: tuft(), material, density, reach, scale: clamp(Number(o.scale) || 1, 0.1, 5), seed: Math.floor(local()() * 1e9), from, version: 0, height: groundY,
      /** How far a spot is from what keeps grass away; below zero there is none. */
      clear(X, Z, half) {
        const near = [...footprints, ...avoid].map((f) => ({ x: f.x, z: f.z, r: f.r + 0.15 })).concat(clearings, ponds.map((p) => ({ x: p.x, z: p.z, r: p.r })))
          .filter((f) => Math.abs(f.x - X) < half + f.r + 1 && Math.abs(f.z - Z) < half + f.r + 1);
        return (x, z) => {
          let d = whole ? 1 : a.r === undefined ? Math.min(a.w / 2 - Math.abs(x - a.x), a.d / 2 - Math.abs(z - a.z)) : a.r - Math.hypot(x - a.x, z - a.z);
          for (const f of near) d = Math.min(d, Math.hypot(x - f.x, z - f.z) - f.r);
          return clamp(d, -1, 1);
        };
      } };
    // on the group, and before its tufts: those are made by the renderer
    const tick = () => { if (!world.graphics?.reducedMotion) time.value = world.time; };
    wish.tick = tick;
    g.addEventListener('removed', () => { const i = world.meadows.indexOf(wish); if (i >= 0) world.meadows.splice(i, 1); });
    g.addEventListener('added', () => { if (!world.meadows.includes(wish)) world.meadows.push(wish); });
    world.add(g);
    return g;
  }

  // ---------------- built things ----------------
  function fence(points, o = {}) {
    if (!Array.isArray(points) || points.length < 2) throw new Error('kit.fence(points): give at least two [x,z] points');
    local();
    const color = o.color ?? 0xfdf3dc;
    const h = o.height ?? 1;
    const all = o.closed ? [...points, points[0]] : points;
    const b = builder();
    const segments = [];
    const [ox, oz] = all[0];
    const oy = groundY(ox, oz);
    const post = (x, z) => {
      const y = groundY(x, z) - oy;
      b.box(0.17, h + 0.1, 0.17, color, { p: [x - ox, y + (h + 0.1) / 2 - 0.05, z - oz] });
      b.cone(0.15, 0.16, color, { p: [x - ox, y + h + 0.11, z - oz], r: [0, Math.PI / 4, 0], seg: 4 });
    };
    for (let s = 0; s < all.length - 1; s++) {
      const [ax, az] = all[s], [bx, bz] = all[s + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const parts = Math.max(1, Math.round(len / 1.7));
      const turn = Math.atan2(-(bz - az), bx - ax);
      for (let i = 0; i < parts; i++) {
        const x0 = ax + ((bx - ax) * i) / parts, z0 = az + ((bz - az) * i) / parts;
        const x1 = ax + ((bx - ax) * (i + 1)) / parts, z1 = az + ((bz - az) * (i + 1)) / parts;
        const y0 = groundY(x0, z0) - oy, y1 = groundY(x1, z1) - oy;
        post(x0, z0);
        const run = len / parts;
        for (const up of [0.38, 0.76]) {
          b.box(Math.hypot(run, y1 - y0), 0.13, 0.08, color, { p: [(x0 + x1) / 2 - ox, (y0 + y1) / 2 + up * h, (z0 + z1) / 2 - oz], r: [0, turn, Math.atan2(y1 - y0, run)] });
        }
      }
      segments.push([(ax + bx) / 2 - ox, (az + bz) / 2 - oz, len, 0.3, h, turn]);
    }
    if (!o.closed) post(...all[all.length - 1]);
    const g = new THREE.Group();
    g.add(mesh(b.build(), { outline: 0.025 }));
    // the rails follow the ground, so collision has to as well
    const solids = [];
    for (const [x, z, len, d, high, turn] of segments) {
      const n = Math.ceil(len / 1.2);
      for (let i = 0; i < n; i++) {
        const t = -len / 2 + (i + 0.5) * (len / n);
        solids.push([x + t * Math.cos(turn), z - t * Math.sin(turn), len / n, d, high, turn]);
      }
    }
    place(g, { at: [ox, oz], rot: 0, solid: o.solid }, { kind: 'fence', footprint: false, solids });
    for (const box of g.children.slice(1)) {
      box.position.y = groundY(ox + box.position.x, oz + box.position.z) - oy;
      if (o.solid !== false) world.addSolid(box);
    }
    return g;
  }

  /** Levels the land under a building before it is placed. */
  function foundation(o, r, fallback) {
    const at = o.at ?? fallback;
    if (o.add !== false) level(at[0], at[1], r * (o.scale ?? 1));
    return { ...o, at };
  }
  const windowPane = (b, x, y, z, w = 0.8, h = 0.8) => {
    b.box(w + 0.18, h + 0.18, 0.1, 0xfff6e2, { p: [x, y, z] });
    b.box(w, h, 0.12, 0x8fd8ff, { p: [x, y, z + 0.01], line: false });
    b.box(0.07, h, 0.14, 0xfff6e2, { p: [x, y, z + 0.01], line: false });
    b.box(w, 0.07, 0.14, 0xfff6e2, { p: [x, y, z + 0.01], line: false });
  };
  /** A flat panel between two points of a roof profile, running along z. */
  const roofSlab = (b, x0, y0, x1, y1, depth, color) => {
    b.box(Math.hypot(x1 - x0, y1 - y0) + 0.22, 0.22, depth, color, { p: [(x0 + x1) / 2, (y0 + y1) / 2 + 0.06, 0], r: [0, 0, Math.atan2(y1 - y0, x1 - x0)] });
  };
  const gable = (b, outline, depth, color) => {
    const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    b.add(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), color, { p: [0, 0, -depth / 2] });
  };

  function barn(o = {}) {
    const rand = local();
    const geo = cached(`barn:${o.color ?? ''}`, () => {
      const red = o.color ?? 0xe8503f, trim = 0xfff4dd, roof = 0x7a4a68;
      const b = builder();
      gable(b, [[-3.6, 0], [3.6, 0], [3.6, 3.4], [2.5, 5.2], [0, 6.1], [-2.5, 5.2], [-3.6, 3.4]], 6.6, red);
      for (const s of [-1, 1]) {
        roofSlab(b, s * 4, 3.05, s * 2.5, 5.3, 7.3, roof);
        roofSlab(b, s * 2.5, 5.3, 0, 6.22, 7.3, roof);
        b.box(0.22, 3.4, 0.22, trim, { p: [s * 3.6, 1.7, 3.3] });
        windowPane(b, s * 2.45, 1.9, 3.33, 0.7, 0.8);
      }
      b.box(2.9, 3, 0.14, 0xb83a35, { p: [0, 1.5, 3.33] });
      for (const s of [-1, 1]) {
        b.box(0.16, 3.1, 0.14, trim, { p: [s * 1.45, 1.55, 3.4] });
        b.box(0.14, 3.95, 0.1, trim, { p: [0, 1.5, 3.42], r: [0, 0, s * 0.76], line: false });
      }
      b.box(3.06, 0.18, 0.16, trim, { p: [0, 3.05, 3.4] });
      b.box(0.1, 3, 0.16, trim, { p: [0, 1.5, 3.42], line: false });
      b.box(1.4, 1.3, 0.14, trim, { p: [0, 4.3, 3.33] });
      b.box(1.14, 1.04, 0.16, 0x6b3a2a, { p: [0, 4.3, 3.35], line: false });
      for (let i = 0; i < 6; i++) b.cyl(0.05, 0.05, 0.8, 0xffd14d, { p: [-0.45 + i * 0.18, 3.95, 3.45], r: [0.2, 0, (i - 2.5) * 0.25], seg: 5, line: false });
      // hay bales by the door
      for (const [x, y, z, r] of [[2.7, 0.35, 3.85, 0.2], [3.55, 0.35, 3.55, -0.4], [3.05, 1.0, 3.7, 0]]) {
        b.box(0.95, 0.65, 0.65, 0xf5cb4f, { p: [x, y, z], r: [0, r, 0] });
        b.box(0.1, 0.68, 0.68, 0xd99f35, { p: [x, y, z], r: [0, r, 0], line: false });
      }
      // weathervane
      b.cyl(0.04, 0.04, 0.9, 0x4a3550, { p: [0, 6.7, 0], seg: 6 });
      b.ball(0.2, 0xffc62e, { p: [0, 7.2, 0] });
      return b.build();
    });
    const g = new THREE.Group();
    g.add(mesh(geo, { outline: 0.06 }));
    return place(g, foundation(o, 5, [0, -20]), { rand, kind: 'barn', radius: 5.2, clears: 0.85, rot: faceMiddle, solids: [[0, 0, 7.2, 6.6, 5]] });
  }

  function house(o = {}) {
    const rand = local();
    const walls = o.color ?? [0xfff0c9, 0xbfe4ff, 0xffd3df, 0xd6f5c0][Math.floor(rand() * 4)];
    const roof = o.roof ?? [0xe8624a, 0x5b7fd6, 0x8e5bb5][Math.floor(rand() * 3)];
    const geo = cached(`house:${walls}:${roof}`, () => {
      const b = builder();
      gable(b, [[-2.5, 0], [2.5, 0], [2.5, 2.7], [0, 4.5], [-2.5, 2.7]], 4, walls);
      for (const s of [-1, 1]) roofSlab(b, s * 3, 2.4, 0, 4.6, 4.7, roof);
      b.box(5.15, 0.35, 4.15, 0xb8a892, { p: [0, 0.12, 0] });
      b.box(0.7, 1.7, 0.7, 0xb8614f, { p: [1.4, 4.1, -0.8] });
      b.box(0.86, 0.22, 0.86, 0x8a463c, { p: [1.4, 5, -0.8] });
      b.box(1.2, 1.9, 0.12, 0x9b5d34, { p: [0, 1.15, 2.02] });
      b.cyl(0.6, 0.6, 0.12, 0x9b5d34, { p: [0, 2.1, 2.02], r: [Math.PI / 2, 0, 0], seg: 18 });
      b.ball(0.09, 0xffd14d, { p: [0.36, 1.15, 2.12], line: false });
      b.box(1.7, 0.16, 0.7, 0xc9bba6, { p: [0, 0.2, 2.3] });
      for (const s of [-1, 1]) {
        windowPane(b, s * 1.55, 1.65, 2.02);
        b.box(1.1, 0.24, 0.3, 0x9b5d34, { p: [s * 1.55, 1.05, 2.15] });
        for (let i = 0; i < 4; i++) b.ball(0.13, [0xff6fae, 0xffd93d, 0xff7a59][i % 3], { p: [s * 1.55 - 0.39 + i * 0.26, 1.23, 2.18], seg: 8, rings: 6 });
      }
      windowPane(b, 0, 3.35, 2.02, 0.55, 0.55);
      return b.build();
    });
    const g = new THREE.Group();
    g.add(mesh(geo, { outline: 0.05 }));
    const puffs = new THREE.InstancedMesh(cached('puff', () => new THREE.SphereGeometry(0.3, 10, 8)), cached('smoke', () => toon(0xffffff)), 6);
    puffs.position.set(1.4, 5.2, -0.8);
    puffs.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const puff = () => {
      for (let i = 0; i < 6; i++) {
        const t = (world.time * 0.22 + i / 6) % 1;
        dummy.position.set(t * t * 1.5 + Math.sin(t * 9 + i) * 0.1, t * 3, 0);
        dummy.scale.setScalar(Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.08)) * (0.5 + t * 0.7));
        dummy.updateMatrix();
        puffs.setMatrixAt(i, dummy.matrix);
      }
      puffs.instanceMatrix.needsUpdate = true;
    };
    puff();
    puffs.onBeforeRender = puff;
    g.add(puffs);
    return place(g, foundation(o, 3.6, [14, -14]), { rand, kind: 'house', radius: 3.6, clears: 0.85, rot: faceMiddle, solids: [[0, 0, 5, 4, 3.5]] });
  }

  function windmill(o = {}) {
    const rand = local();
    const tower = cached('windmill', () => {
      const b = builder();
      b.cyl(1.35, 2.25, 7, 0xfff3da, { p: [0, 3.5, 0], seg: 12 });
      b.cyl(2.35, 2.45, 0.7, 0xc6b39a, { p: [0, 0.3, 0], seg: 12 });
      b.cyl(1.55, 1.55, 0.3, 0x9b5d34, { p: [0, 7.05, 0], seg: 12 });
      b.cone(1.75, 1.9, 0xe8503f, { p: [0, 8.1, 0], seg: 12 });
      b.ball(0.22, 0xffc62e, { p: [0, 9.15, 0] });
      b.box(1.1, 1.8, 0.3, 0x9b5d34, { p: [0, 1.2, 2.02], r: [-0.12, 0, 0] });
      b.cyl(0.55, 0.55, 0.3, 0x9b5d34, { p: [0, 2.1, 1.91], r: [Math.PI / 2 - 0.12, 0, 0], seg: 16 });
      windowPane(b, 0, 4.1, 1.72, 0.6, 0.7);
      return b.build();
    });
    const sails = cached('sails', () => {
      const b = builder();
      b.cyl(0.32, 0.32, 0.6, 0x7a4b2c, { r: [Math.PI / 2, 0, 0] });
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU;
        const along = (d, side) => [Math.cos(a) * d - Math.sin(a) * side, Math.sin(a) * d + Math.cos(a) * side, 0.18];
        b.box(3.9, 0.16, 0.14, 0x9b5d34, { p: along(1.95, 0), r: [0, 0, a] });
        b.box(2.9, 0.85, 0.07, 0xfffaf0, { p: along(2.35, 0.48), r: [0, 0, a] });
        for (let k = 0; k < 4; k++) b.box(0.08, 0.95, 0.11, 0xd9a86a, { p: along(1 + k * 0.92, 0.48), r: [0, 0, a], line: false });
      }
      b.ball(0.26, 0xe8503f, { p: [0, 0, 0.35] });
      return b.build();
    });
    const g = new THREE.Group();
    g.add(mesh(tower, { outline: 0.06 }));
    const wheel = mesh(sails, { outline: 0.035 });
    wheel.position.set(0, 6.2, 2);
    const speed = o.speed ?? 0.7;
    wheel.onBeforeRender = () => {
      wheel.rotation.z = world.time * speed;
      wheel.updateMatrixWorld();
    };
    g.add(wheel);
    g.userData.sails = wheel;
    return place(g, foundation(o, 3, [-18, -16]), { rand, kind: 'windmill', radius: 3.2, clears: 0.85, rot: faceMiddle, solids: [[0, 0, 3.8, 3.8, 6]] });
  }

  function sign(text = 'HELLO', o = {}) {
    if (text && typeof text === 'object') { o = text; text = o.text ?? 'HELLO'; }
    const rand = local();
    const lines = wrap(text, 12, 4);
    const px = 0.042;
    const wide = Math.max(1.3, Math.max(1, ...lines.map((l) => l.length)) * 6 * px + 0.3);
    const tall = lines.length * 9 * px + 0.22;
    const b = builder();
    for (const s of [-1, 1]) b.box(0.14, 0.9, 0.14, 0x8d5a32, { p: [s * (wide / 2 - 0.15), 0.4, 0] });
    const mid = 0.9 + tall / 2;
    b.box(wide + 0.14, tall + 0.14, 0.1, 0x9b5d34, { p: [0, mid, 0] });
    b.box(wide, tall, 0.12, o.color ?? 0xf8d9a0, { p: [0, mid, 0], line: false });
    lines.forEach((line, row) => {
      const top = mid + (tall - 0.22) / 2 - row * 9 * px - px / 2;
      const left = -((line.length * 6 - 1) * px) / 2;
      [...line].forEach((ch, i) => {
        FONT[ch]?.forEach((bits, y) => {
          // one box per run of lit dots
          for (let x = 0; x < 5; x++) {
            if (!(bits & (16 >> x))) continue;
            let end = x;
            while (end < 4 && bits & (16 >> (end + 1))) end++;
            const across = left + (i * 6 + (x + end) / 2 + 0.5) * px;
            for (const face of [1, -1]) b.box((end - x + 1) * px, px, 0.03, o.ink ?? 0x5a2f22, { p: [face * across, top - y * px, face * 0.066], line: false });
            x = end;
          }
        });
      });
    });
    const g = new THREE.Group();
    g.add(mesh(b.build(), { outline: 0.025 }));
    return place(g, o, { rand, kind: 'sign', radius: 0.8, sink: 0.05, rot: faceMiddle, solids: [[0, 0, wide, 0.25, 0.9 + tall]] });
  }

  function pond(o = {}) {
    const rand = local();
    const r = o.radius ?? 6;
    const at = o.at ?? findSpot(areaOf(30), r, rand);
    const ground = level(at[0], at[1], r, terrain ? (o.depth ?? 0.75) : 0, 0xf1dc9c);
    const water = ground + (terrain ? -0.14 : 0.03);
    const entry = { x: at[0], z: at[1], r, level: water };
    ponds.push(entry);
    for (const p of pathList) drape(p);
    clearPlants(at[0], at[1], r * 1.08);
    const g = new THREE.Group();
    g.position.set(at[0], water, at[1]);

    const disc = new THREE.CircleGeometry(r * 0.99, 48);
    disc.rotateX(-Math.PI / 2);
    const deep = new THREE.Color(o.color ?? 0x2fa6ee), shallow = deep.clone().lerp(new THREE.Color(0xbdf3ff), 0.55);
    const colors = [];
    for (let i = 0; i < disc.attributes.position.count; i++) {
      const c = Math.hypot(disc.attributes.position.getX(i), disc.attributes.position.getZ(i)) < r * 0.2 ? deep : shallow;
      colors.push(c.r, c.g, c.b);
    }
    disc.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const surface = new THREE.Mesh(disc, toon(0xffffff, { vertexColors: true, transparent: true, opacity: 0.88 }));
    surface.receiveShadow = true;
    g.add(surface);

    const ringGeo = cached('ripple', () => new THREE.RingGeometry(0.9, 1, 28).rotateX(-Math.PI / 2));
    const ripples = [];
    for (let i = 0; i < 5; i++) {
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false }));
      const a = rand() * TAU, d = rand() * r * 0.6;
      ring.position.set(Math.cos(a) * d, 0.012, Math.sin(a) * d);
      g.add(ring);
      ripples.push({ ring, phase: rand() });
    }
    surface.onBeforeRender = () => {
      for (const { ring, phase } of ripples) {
        const t = (world.time * 0.28 + phase) % 1;
        ring.scale.setScalar(0.15 + t * r * 0.28);
        ring.material.opacity = 0.65 * (1 - t);
        ring.updateMatrixWorld();
      }
    };

    // lily pads, reeds and stones round the edge
    const b = builder();
    for (let i = 0; i < 6; i++) {
      const a = rand() * TAU, d = r * (0.35 + rand() * 0.45), s = 0.28 + rand() * 0.22;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      b.add(new THREE.CylinderGeometry(s, s, 0.04, 14, 1, false, rand() * TAU, TAU - 0.6), 0x3fb45a, { p: [x, 0.04, z] });
      if (i % 2 === 0) {
        for (let k = 0; k < 5; k++) b.ball(0.09, 0xff9ec4, { p: [x + Math.cos((k / 5) * TAU) * 0.09, 0.11, z + Math.sin((k / 5) * TAU) * 0.09], s: [1, 0.55, 1], seg: 7, rings: 5 });
        b.ball(0.06, 0xffd93d, { p: [x, 0.15, z], seg: 7, rings: 5 });
      }
    }
    for (let c = 0; c < 4; c++) {
      const a = rand() * TAU;
      for (let k = 0; k < 6; k++) {
        const x = Math.cos(a + (rand() - 0.5) * 0.3) * (r * 0.9 + rand() * 0.5), z = Math.sin(a + (rand() - 0.5) * 0.3) * (r * 0.9 + rand() * 0.5);
        const h = 0.7 + rand() * 0.6;
        b.cyl(0.025, 0.04, h, 0x4a9e3a, { p: [x, h / 2 - 0.1, z], r: [(rand() - 0.5) * 0.3, 0, (rand() - 0.5) * 0.3], seg: 5, line: false });
        if (k % 2 === 0) b.pill(0.07, 0.2, 0x8a5230, { p: [x, h - 0.05, z], seg: 8 });
      }
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU + rand() * 0.25, s = 0.18 + rand() * 0.24;
      const x = Math.cos(a) * r * 1.02, z = Math.sin(a) * r * 1.02;
      b.ball(s, i % 3 ? 0xbcc3d4 : 0xa4adc2, { p: [x, groundY(at[0] + x, at[1] + z) - water + s * 0.2, z], s: [1.2, 0.65, 1], seg: 8, rings: 6 });
    }
    g.add(mesh(b.build(), { outline: 0.02, cast: false }));
    world.add(g);
    const print = { x: at[0], z: at[1], r: r * 1.15, kind: 'pond' };
    footprints.add(print);
    g.userData.kit = { kind: 'pond', radius: r, level: water };
    g.addEventListener('removed', () => {
      footprints.delete(print);
      ponds.splice(ponds.indexOf(entry), 1);
    });
    return g;
  }

  // ---------------- creatures ----------------
  function eyes(b, x, y, z, r, part, pivot) {
    for (const s of [-1, 1]) {
      b.ball(r, 0xffffff, { p: [s * x, y, z], s: [1, 1.15, 0.7], part, pivot, line: false });
      b.ball(r * 0.62, 0x231a33, { p: [s * x * 0.97, y - r * 0.08, z - r * 0.55], s: [1, 1.15, 0.6], part, pivot, line: false });
      b.ball(r * 0.22, 0xffffff, { p: [s * x * 0.97 + r * 0.18, y + r * 0.28, z - r * 0.92], part, pivot, seg: 8, rings: 6, line: false });
    }
  }
  function legs(b, x, zf, zb, h, r, color, hoof) {
    [[-x, zf], [x, zf], [-x, zb], [x, zb]].forEach(([lx, lz], i) => {
      const o = { part: i + 1, pivot: [lx, h, lz] };
      b.cyl(r, r * 0.9, h, color, { ...o, p: [lx, h / 2, lz], seg: 8 });
      b.cyl(r * 1.15, r * 1.3, h * 0.22, hoof, { ...o, p: [lx, h * 0.11, lz - r * 0.15], seg: 8 });
    });
  }
  /** Builds an animal facing -z with its feet at y = 0. */
  const ANIMALS = {
    sheep(b, color = 0xfffaf0) {
      const face = 0x5a4763;
      legs(b, 0.25, -0.26, 0.3, 0.42, 0.085, face, 0x33273d);
      b.ball(0.5, color, { p: [0, 0.72, 0.03], s: [1, 0.92, 1.18] });
      for (const [x, y, z, r] of [[0.3, 0.98, -0.2, 0.25], [-0.3, 0.98, -0.15, 0.24], [0, 1.1, 0.1, 0.29], [0.32, 0.92, 0.3, 0.25], [-0.32, 0.92, 0.32, 0.26],
        [0.42, 0.66, -0.12, 0.23], [-0.42, 0.66, -0.12, 0.23], [0.4, 0.64, 0.32, 0.22], [-0.4, 0.64, 0.32, 0.22], [0, 0.86, 0.55, 0.26]]) b.ball(r, color, { p: [x, y, z] });
      b.ball(0.15, color, { p: [0, 0.8, 0.68], part: 6, pivot: [0, 0.8, 0.55] });
      const head = { part: 5, pivot: [0, 0.82, -0.35] };
      b.ball(0.27, face, { p: [0, 0.94, -0.62], s: [0.95, 1.08, 0.95], ...head });
      for (const s of [-1, 1]) b.ball(0.13, face, { p: [s * 0.33, 1, -0.55], s: [1.35, 0.55, 0.7], r: [0, 0, s * -0.45], ...head });
      for (const [x, y] of [[0, 1.23], [0.14, 1.18], [-0.14, 1.18]]) b.ball(0.13, color, { p: [x, y, -0.6], ...head });
      eyes(b, 0.11, 0.99, -0.85, 0.085, 5, head.pivot);
      b.ball(0.045, 0xffa3b5, { p: [0, 0.84, -0.89], s: [1.4, 0.9, 0.6], ...head, line: false });
      return { radius: 0.7, gait: 9, graze: 0.55, height: 1.35 };
    },
    cow(b, color = 0xfffdf6) {
      const spot = 0x43354f, pink = 0xffb3bd;
      legs(b, 0.34, -0.45, 0.5, 0.6, 0.11, color, 0x43354f);
      b.pill(0.55, 0.7, color, { p: [0, 1.05, 0.05], r: [Math.PI / 2, 0, 0], seg: 18 });
      for (const [x, y, z, s] of [[0.46, 1.25, 0.2, [0.28, 0.6, 0.75]], [-0.47, 1.0, -0.2, [0.25, 0.55, 0.6]], [0.1, 1.55, -0.2, [0.65, 0.25, 0.6]], [-0.4, 1.25, 0.5, [0.35, 0.55, 0.5]]]) b.ball(0.5, spot, { p: [x, y, z], s, line: false });
      b.ball(0.22, pink, { p: [0, 0.55, 0.32], s: [1.1, 0.8, 1] });
      const tail = { part: 6, pivot: [0, 1.3, 0.9] };
      b.cyl(0.035, 0.035, 0.75, color, { p: [0, 0.98, 1.03], r: [-0.3, 0, 0], ...tail });
      b.ball(0.1, spot, { p: [0, 0.62, 1.14], s: [1, 1.5, 1], ...tail });
      const head = { part: 5, pivot: [0, 1.35, -0.75] };
      b.ball(0.38, color, { p: [0, 1.55, -1.05], s: [1, 1.05, 0.95], ...head });
      b.ball(0.27, pink, { p: [0, 1.38, -1.33], s: [1.15, 0.75, 0.8], ...head });
      for (const s of [-1, 1]) {
        b.ball(0.05, 0x9c5566, { p: [s * 0.1, 1.41, -1.55], ...head, line: false });
        b.cone(0.07, 0.26, 0xf4d49a, { p: [s * 0.2, 1.97, -0.98], r: [0, 0, s * -0.45], ...head });
        b.ball(0.16, s < 0 ? spot : color, { p: [s * 0.46, 1.66, -0.96], s: [1.4, 0.65, 0.5], r: [0, 0, s * 0.25], ...head });
      }
      b.ball(0.2, spot, { p: [0.2, 1.75, -1.18], s: [1, 0.9, 0.75], ...head, line: false });
      eyes(b, 0.16, 1.68, -1.39, 0.1, 5, head.pivot);
      return { radius: 1.1, gait: 7, graze: 0.7, height: 2.05 };
    },
    pig(b, color = 0xffa9bd) {
      const dark = 0xf2849f;
      legs(b, 0.24, -0.27, 0.3, 0.3, 0.1, color, dark);
      b.ball(0.5, color, { p: [0, 0.62, 0.05], s: [1, 0.95, 1.2] });
      b.torus(0.11, 0.035, dark, { p: [0, 0.76, 0.68], r: [0, Math.PI / 2, 0], arc: TAU * 0.8, part: 6, pivot: [0, 0.7, 0.6] });
      const head = { part: 5, pivot: [0, 0.72, -0.35] };
      b.ball(0.34, color, { p: [0, 0.82, -0.55], ...head });
      b.cyl(0.16, 0.17, 0.16, dark, { p: [0, 0.76, -0.9], r: [Math.PI / 2, 0, 0], seg: 14, ...head });
      for (const s of [-1, 1]) {
        b.ball(0.035, 0x8a3b55, { p: [s * 0.065, 0.76, -0.99], s: [0.8, 1.3, 0.6], ...head, line: false });
        b.cone(0.13, 0.24, dark, { p: [s * 0.22, 1.16, -0.5], r: [-0.35, 0, s * -0.5], seg: 4, ...head });
      }
      eyes(b, 0.13, 0.95, -0.83, 0.08, 5, head.pivot);
      return { radius: 0.75, gait: 10, graze: 0.4, height: 1.2 };
    },
    chicken(b, color = 0xfffdf7) {
      const orange = 0xffa024, red = 0xf4453f;
      for (const [i, s] of [[1, -1], [2, 1]]) {
        const o = { part: i, pivot: [s * 0.1, 0.24, 0] };
        b.cyl(0.025, 0.025, 0.22, orange, { p: [s * 0.1, 0.12, 0], seg: 6, ...o });
        b.box(0.11, 0.04, 0.16, orange, { p: [s * 0.1, 0.02, -0.04], ...o });
        b.ball(0.16, color, { p: [s * 0.25, 0.43, 0.03], s: [0.45, 0.85, 1.25], part: s < 0 ? 7 : 8, pivot: [s * 0.22, 0.52, 0] });
      }
      b.ball(0.27, color, { p: [0, 0.42, 0.02], s: [1, 0.95, 1.12] });
      for (const [x, a] of [[0, 0.7], [-0.09, 0.9], [0.09, 0.9]]) b.cone(0.1, 0.3, color, { p: [x, 0.6, 0.29], r: [a, 0, x * 3], part: 6, pivot: [0, 0.5, 0.2] });
      const head = { part: 5, pivot: [0, 0.5, -0.12] };
      b.ball(0.18, color, { p: [0, 0.73, -0.22], ...head });
      b.cone(0.07, 0.16, orange, { p: [0, 0.7, -0.44], r: [-Math.PI / 2, 0, 0], seg: 8, ...head });
      for (const [y, z, r] of [[0.93, -0.25, 0.06], [0.95, -0.17, 0.07], [0.91, -0.09, 0.055]]) b.ball(r, red, { p: [0, y, z], seg: 8, rings: 6, ...head });
      b.ball(0.045, red, { p: [0, 0.6, -0.37], s: [1, 1.6, 1], seg: 8, rings: 6, ...head });
      eyes(b, 0.085, 0.78, -0.36, 0.055, 5, head.pivot);
      return { radius: 0.4, gait: 14, graze: 0.9, height: 1 };
    },
    duck(b, color = 0xffd93d) {
      const orange = 0xff8c1a;
      for (const [i, s] of [[1, -1], [2, 1]]) {
        const o = { part: i, pivot: [s * 0.11, 0.2, 0] };
        b.cyl(0.03, 0.03, 0.18, orange, { p: [s * 0.11, 0.1, 0], seg: 6, ...o });
        b.box(0.13, 0.035, 0.18, orange, { p: [s * 0.11, 0.02, -0.05], ...o });
        b.ball(0.18, 0xf6c623, { p: [s * 0.27, 0.36, 0.05], s: [0.4, 0.75, 1.3], part: s < 0 ? 7 : 8, pivot: [s * 0.24, 0.44, 0] });
      }
      b.ball(0.28, color, { p: [0, 0.34, 0.04], s: [1, 0.82, 1.28] });
      b.cone(0.13, 0.3, color, { p: [0, 0.48, 0.37], r: [0.95, 0, 0], part: 6, pivot: [0, 0.4, 0.25] });
      const head = { part: 5, pivot: [0, 0.45, -0.18] };
      b.ball(0.2, color, { p: [0, 0.7, -0.26], ...head });
      b.ball(0.11, orange, { p: [0, 0.66, -0.47], s: [1.05, 0.38, 1.25], ...head });
      eyes(b, 0.09, 0.76, -0.41, 0.058, 5, head.pivot);
      return { radius: 0.45, gait: 12, graze: 0.25, height: 0.95 };
    },
  };
  const VOICE = { sheep: 'Baa!', cow: 'Moo!', pig: 'Oink!', chicken: 'Cluck!', duck: 'Quack!' };

  /** An animal that is not yet in the world. It walks when something moves it. */
  function creature(kind, o = {}, rand = local()) {
    const make = ANIMALS[kind] ?? ANIMALS.sheep;
    const { geo, info } = cached(`animal:${kind}:${o.color ?? ''}`, () => {
      const b = builder();
      const info = make(b, o.color);
      return { geo: b.build(), info };
    });
    const uniforms = { uGait: { value: 0 }, uSwing: { value: 0 }, uHead: { value: 0 }, uWag: { value: 0 }, uFlap: { value: 0 } };
    const skin = toon(0xffffff, { vertexColors: true });
    describe(skin, 'animal', uniforms);
    const line = style.outline(0.028, OUTLINE, uniforms);
    const body = mesh(geo, { material: skin, line, receive: false });
    body.frustumCulled = false; // legs and head move outside the resting bounds
    body.children[0].frustumCulled = false;

    const g = new THREE.Group();
    g.add(body);
    let last = null, speed = 0, phase = rand() * TAU, then = 0, hop = -9;
    const offset = rand() * 20;
    const here = new THREE.Vector3();
    body.onBeforeRender = () => {
      const t = world.time;
      const dt = Math.min(0.1, t - then);
      if (dt > 0) {
        then = t;
        here.setFromMatrixPosition(g.matrixWorld);
        const moved = last ? Math.hypot(here.x - last.x, here.z - last.z) / dt : 0;
        (last ??= new THREE.Vector3()).copy(here);
        speed += (Math.min(moved, 8) - speed) * Math.min(1, dt * 8);
        const walk = Math.min(1, speed / 1.2);
        phase += dt * info.gait * (0.4 + walk * Math.min(2, speed / 1.5));
        uniforms.uGait.value = phase;
        uniforms.uSwing.value = walk * 0.65;
        const peck = Math.sin((t + offset) * 0.55);
        uniforms.uHead.value = walk > 0.2 ? Math.sin(phase * 2) * 0.05 : -info.graze * smooth(0.35, 0.75, peck) + Math.sin(t * 1.7 + offset) * 0.04;
        uniforms.uWag.value = Math.sin((t + offset) * 4) * (0.15 + walk * 0.25 + Math.max(0, 1 - (t - hop)) * 0.6);
        uniforms.uFlap.value = Math.max(0, Math.sin(t * 22)) * Math.max(walk * 0.5 * Number(speed > 2), Math.max(0, 1 - (t - hop))) * 0.9;
      }
      // squash and stretch, and a jump for joy when petted
      const jump = t - hop < 0.55 ? Math.sin(((t - hop) / 0.55) * Math.PI) : 0;
      const bounce = Math.min(1, speed) * Math.abs(Math.sin(phase));
      body.position.y = jump * 0.6 + bounce * 0.07;
      const squash = jump * 0.14 + (bounce - 0.5 * Math.min(1, speed)) * 0.08 + Math.sin(t * 2.3 + offset) * 0.018;
      body.scale.set(1 - squash * 0.5, 1 + squash, 1 - squash * 0.5);
      body.updateMatrixWorld();
    };
    g.userData.hop = () => { hop = world.time; };
    g.userData.height = info.height;
    return { g, info, rand };
  }
  function animal(kind = 'sheep', o = {}) {
    const { g, info, rand } = creature(kind, o);
    return place(g, o, { rand, kind: ANIMALS[kind] ? kind : 'sheep', radius: info.radius, solids: o.solid === true ? [[0, 0, info.radius, info.radius * 1.6, info.height]] : null });
  }

  // ---------------- people ----------------
  const SHIRTS = [0x3fa9f5, 0xff5d8f, 0xffb62e, 0x54c95a, 0xa77bff, 0xff7a45, 0x22c1b6, 0xf2505f];
  function hatShape(b, hat, shirt) {
    if (hat === 'straw') {
      b.cyl(0.56, 0.58, 0.05, 0xffd76a, { p: [0, 0.27, 0.03], r: [0.12, 0, 0], seg: 22 });
      b.add(new THREE.SphereGeometry(0.31, 18, 10, 0, TAU, 0, Math.PI / 2), 0xffd76a, { p: [0, 0.28, 0.03], r: [0.12, 0, 0], s: [1, 0.85, 1] });
      b.torus(0.308, 0.035, 0xf2505f, { p: [0, 0.32, 0.035], r: [Math.PI / 2 + 0.12, 0, 0], seg: 24, line: false });
    } else if (hat === 'cap') {
      b.add(new THREE.SphereGeometry(0.4, 20, 10, 0, TAU, 0, Math.PI * 0.4), shirt, { p: [0, 0.07, 0], r: [0.1, 0, 0] });
      b.cyl(0.2, 0.2, 0.04, shirt, { p: [0, 0.23, -0.36], s: [1.1, 1, 1], r: [0.1, 0, 0] });
      b.ball(0.06, 0xffffff, { p: [0, 0.47, 0.02], seg: 8, rings: 6 });
    } else if (hat === 'bow') {
      for (const s of [-1, 1]) b.cone(0.13, 0.24, 0xff5d8f, { p: [s * 0.13, 0.4, 0], r: [0, 0, s * Math.PI / 2], seg: 8 });
      b.ball(0.07, 0xff5d8f, { p: [0, 0.4, 0] });
    }
  }
  function character(o = {}) {
    const rand = o.seed === undefined ? local() : seeded(((o.seed >>> 0) % 100003) / 100003);
    const shirt = o.color ?? SHIRTS[Math.floor(rand() * SHIRTS.length)];
    const skin = o.skin ?? [0xffd2ac, 0xf2b98a, 0xc98a5e, 0x8e5a3c, 0xffe0c4][Math.floor(rand() * 5)];
    const hair = o.hair ?? [0x4a2e22, 0x8a5230, 0xf2b13c, 0x2b2233, 0xd8562e][Math.floor(rand() * 5)];
    const hat = o.hat ?? ['straw', 'cap', 'none', 'straw', 'bow'][Math.floor(rand() * 5)];
    const pants = o.pants ?? 0x4a6fc4;
    const part = (key, fill, line = 0.028) => mesh(cached(key, () => {
      const b = builder();
      fill(b);
      return b.build();
    }), { outline: line, receive: false });

    const g = new THREE.Group();
    const torso = part(`torso:${shirt}:${pants}`, (b) => {
      b.pill(0.3, 0.22, shirt, { p: [0, 0.86, 0], s: [1, 1, 0.85], seg: 16 });
      b.cyl(0.31, 0.29, 0.26, pants, { p: [0, 0.66, 0], s: [1, 1, 0.85], seg: 16 });
      b.box(0.3, 0.24, 0.06, pants, { p: [0, 0.9, -0.245] });
      for (const s of [-1, 1]) {
        b.box(0.07, 0.34, 0.05, pants, { p: [s * 0.15, 1.08, -0.215], r: [-0.3, 0, 0], line: false });
        b.ball(0.035, 0xffd93d, { p: [s * 0.11, 0.98, -0.285], seg: 8, rings: 6, line: false });
      }
    });
    const head = part(`head:${skin}:${hair}:${hat}:${shirt}`, (b) => {
      b.ball(0.37, skin, { p: [0, 0, 0], s: [1.02, 0.96, 0.98], seg: 22, rings: 16 });
      eyes(b, 0.13, 0.03, -0.33, 0.085, 0, [0, 0, 0]);
      for (const s of [-1, 1]) {
        b.ball(0.06, 0xff8f9d, { p: [s * 0.23, -0.1, -0.28], s: [1, 0.6, 0.4], line: false });
        b.ball(0.075, skin, { p: [s * 0.37, -0.02, 0], s: [0.6, 1, 0.8] });
      }
      b.torus(0.075, 0.017, 0x7a2f3f, { p: [0, -0.09, -0.352], r: [0, 0, Math.PI * 1.15], arc: Math.PI * 0.7, line: false });
      // hair covers the top and back, leaving the face clear
      b.add(new THREE.SphereGeometry(0.39, 20, 12, 0, TAU, 0, Math.PI * 0.42), hair, { p: [0, 0.02, 0.02], r: [0.35, 0, 0] });
      b.ball(0.33, hair, { p: [0, 0.02, 0.1], s: [1.08, 1, 0.95] });
      hatShape(b, hat, shirt);
    });
    head.position.y = 1.42;
    g.add(torso, head);
    const limbs = [];
    for (const s of [-1, 1]) {
      const leg = part(`leg:${pants}`, (b) => {
        b.pill(0.12, 0.22, pants, { p: [0, -0.24, 0] });
        b.ball(0.16, 0x7a4b2c, { p: [0, -0.47, -0.05], s: [0.95, 0.65, 1.3] });
      });
      leg.position.set(s * 0.155, 0.57, 0);
      const arm = part(`arm:${shirt}:${skin}`, (b) => {
        b.pill(0.095, 0.24, shirt, { p: [0, -0.16, 0] });
        b.ball(0.11, skin, { p: [0, -0.42, 0] });
      });
      arm.position.set(s * 0.4, 1.05, 0);
      arm.rotation.z = s * 0.3;
      g.add(leg, arm);
      limbs.push({ leg, arm, side: s });
    }
    g.userData.limbs = limbs;
    g.userData.head = head;
    const offset = rand() * 9;
    head.onBeforeRender = () => {
      head.rotation.z = Math.sin(world.time * 1.3 + offset) * 0.04;
      torso.scale.y = 1 + Math.sin(world.time * 2.6 + offset) * 0.012;
      head.updateMatrixWorld();
    };
    return place(g, o, { rand, kind: 'character', radius: 0.5, rot: faceMiddle, solids: o.solid === true ? [[0, 0, 0.6, 0.6, 1.8]] : null });
  }
  const person = createPeople(world, style, (hat, shirt) => mesh(cached(`hat:${hat}:${shirt}`, () => {
    const b = builder();
    hatShape(b, hat, shirt);
    return b.build();
  }), { outline: 0.02, receive: false }));
  /** The body a player has unless the game gives them another: skinned, with `userData.rig` to move it. */
  function avatar(player = {}) {
    const look = player.avatar;
    const chosen = ['color', 'skin', 'hair', 'pants'].some((k) => look?.[k] != null) || (look?.hat && look.hat !== 'none');
    // nothing picked on the profile page: a shirt of their own, only to draw with (never saved or sent)
    return person(chosen || player.id == null ? look : { color: shirtFor(shirtSeed(player)) });
  }

  function ball(o = {}) {
    const rand = local();
    const r = o.radius ?? 0.55;
    const geo = cached(`ball:${r}`, () => {
      const b = builder();
      const colors = [0xf4453f, 0xffffff, 0x2f9bff, 0xffffff, 0xffd93d, 0xffffff];
      colors.forEach((c, i) => b.add(new THREE.SphereGeometry(r, 5, 14, (i / 6) * TAU, TAU / 6), c, { line: true }));
      b.ball(r * 0.2, 0xffffff, { p: [0, r * 0.93, 0], s: [1, 0.4, 1] });
      return b.build();
    });
    const g = new THREE.Group();
    const skin = mesh(geo, { outline: 0.022 });
    skin.position.y = r; // the group stands on its feet; the runtime rolls the skin
    const stretch = new THREE.Group(); // squashes on a bounce without tumbling with the skin
    stretch.add(skin);
    g.add(stretch);
    const at = new THREE.Vector3();
    let y = 0, vy = 0, time = -1, squash = 0;
    skin.onBeforeRender = () => {
      const dt = world.time - time;
      if (dt <= 0) return;
      g.getWorldPosition(at);
      const v = time < 0 ? 0 : (at.y - y) / dt;
      if (vy < -2 && v >= 0) squash = 1; // it just hit something
      y = at.y;
      vy = v;
      time = world.time;
      squash = Math.max(0, squash - dt * 5);
      const s = 1 - Math.sin(squash * Math.PI) * 0.22;
      stretch.scale.set(2 - s, s, 2 - s);
    };
    g.userData.radius = r;
    g.userData.skin = skin;
    return place(g, { rot: 0, ...o }, { rand, kind: 'ball', radius: r, footprint: false });
  }

  function butterflies(o = {}) {
    const rand = local();
    const count = clamp(o.count ?? 14, 1, 80);
    const area = areaOf(o.area, o.at, 22);
    const colors = o.colors ?? [0xff8ad8, 0xffd93d, 0x8fd3ff, 0xffa25c, 0xc59bff];
    const wing = cached('wing', () => {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0.02);
      shape.bezierCurveTo(0.08, 0.2, 0.26, 0.2, 0.22, 0.06);
      shape.bezierCurveTo(0.2, 0, 0.1, 0, 0.1, -0.02);
      shape.bezierCurveTo(0.22, -0.08, 0.14, -0.18, 0.02, -0.08);
      return new THREE.ShapeGeometry(shape, 6).rotateX(-Math.PI / 2);
    });
    const wings = new THREE.InstancedMesh(wing, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), count * 2);
    wings.frustumCulled = false;
    const tint = new THREE.Color();
    const list = [];
    for (let i = 0; i < count; i++) {
      const [x, z] = pick(area, rand);
      list.push({ x, z, y: groundY(x, z) + 0.7 + rand() * 1.1, r: 0.8 + rand() * 2.2, speed: 0.4 + rand() * 0.6, phase: rand() * TAU });
      const c = colors[Math.floor(rand() * colors.length)];
      wings.setColorAt(i * 2, tint.set(c));
      wings.setColorAt(i * 2 + 1, tint.set(c));
    }
    const dummy = new THREE.Object3D();
    dummy.rotation.order = 'YXZ';
    const fly = () => {
      list.forEach((f, i) => {
        const t = world.time * f.speed + f.phase;
        const x = f.x + Math.sin(t) * f.r, z = f.z + Math.sin(t * 1.7) * f.r * 0.6;
        const heading = Math.atan2(-Math.cos(t) * f.r, -Math.cos(t * 1.7) * 1.7 * f.r * 0.6);
        const flap = 0.3 + Math.sin(world.time * 14 + f.phase) * 0.9;
        for (const s of [1, -1]) {
          dummy.position.set(x, f.y + Math.sin(t * 3.1) * 0.25, z);
          dummy.rotation.set(0, heading, s * flap);
          dummy.scale.set(s * 1.2, 1.2, 1.2);
          dummy.updateMatrix();
          wings.setMatrixAt(i * 2 + (s > 0 ? 0 : 1), dummy.matrix);
        }
      });
      wings.instanceMatrix.needsUpdate = true;
    };
    fly();
    wings.onBeforeRender = fly;
    wings.userData.scenery = true; // spread over the land: not a thing to pick up in the editor
    world.add(wings);
    return wings;
  }

  function scatter(factory, o = {}) {
    const rand = local();
    const make = typeof factory === 'function' ? factory : api[factory];
    if (typeof make !== 'function') throw new Error(`kit.scatter: "${factory}" is not a kit factory`);
    const a = areaOf(o.area, o.at, 35);
    const avoid = circles(o.avoid);
    const made = [];
    for (let i = 0; i < clamp(o.count ?? 10, 0, 200); i++) {
      const at = findSpot(a, o.gap ?? 1.6, rand, avoid);
      if (!free(at[0], at[1], o.gap ?? 1.6, avoid)) continue;
      const obj = make({ ...o.opts, at, i });
      if (obj) made.push(obj);
    }
    return made;
  }

  // ---------------- herds ----------------
  function herd(kind = 'sheep', o = {}) {
    if (typeof world.thing !== 'function') throw new Error('kit.herd needs world.thing');
    const rand = local();
    const count = clamp(o.count ?? 5, 1, 24);
    const area = areaOf(o.area, o.at, 10);
    const name = o.id ?? `${kind}${++herds}`;
    const inside = (x, z) => (area.r === undefined ? [clamp(x, area.x - area.w / 2, area.x + area.w / 2), clamp(z, area.z - area.d / 2, area.z + area.d / 2)]
      : ((d) => (d > area.r ? [area.x + ((x - area.x) / d) * area.r, area.z + ((z - area.z) / d) * area.r] : [x, z]))(Math.hypot(x - area.x, z - area.z)));
    const heightAt = (x, z) => Math.max(groundY(x, z), waterAt(x, z) - 0.2);
    const ids = [];
    world.on(`kit:pet:${name}`, (data) => {
      const obj = world.things?.get?.(data?.id)?.object;
      obj?.userData.hop?.();
      if (obj) world.burst(obj.position.clone().setY(obj.position.y + (obj.userData.height ?? 1) + 0.2), { color: 0xff5d8f, count: 14, speed: 2.2, gravity: -1.5, size: 0.14 });
      world.sound('coin');
      if (data?.by === world.me.id) world.hud.toast(VOICE[kind] ?? 'Squeak!');
    });
    for (let i = 0; i < count; i++) {
      const [x, z] = pick(area, rand);
      const id = `${name}:${i}`;
      ids.push(id);
      const start = { x: round(x), y: round(heightAt(x, z)), z: round(z), yaw: round(rand() * TAU) };
      // Where it is heading stays with the host, so that a resting animal sends nothing.
      let tx = null, tz = null, wait = rand() * 4, love = o.followFor ?? 12, petted = -Infinity;
      const skin = seeded(rand());
      world.thing(id, {
        state: start,
        make: () => {
          const { g } = creature(kind, o, skin);
          if (o.scale) g.scale.setScalar(o.scale);
          return g;
        },
        update(thing, dt) {
          const s = thing.state;
          let speed = kind === 'chicken' ? 1.3 : kind === 'cow' ? 0.7 : 0.9;
          // flee from a player rushing in, or follow whoever petted it
          let near = null, best = 3.2;
          for (const p of [world.me, ...world.players.values()]) {
            const d = Math.hypot(p.pos.x - s.x, p.pos.z - s.z);
            if (p.id === s.friend && d < 30) { near = p; best = -1; break; }
            if (d < best) { best = d; near = p; }
          }
          tx ??= s.x;
          tz ??= s.z;
          if (s.friend && (love -= dt) <= 0) s.friend = null;
          if (s.friend && near?.id === s.friend) {
            const d = Math.hypot(near.pos.x - s.x, near.pos.z - s.z);
            tx = d > 2 ? near.pos.x : s.x;
            tz = d > 2 ? near.pos.z : s.z;
            speed = Math.min(6, d);
          } else if (near && o.flee !== false) {
            const d = Math.max(0.1, best);
            [tx, tz] = inside(s.x + ((s.x - near.pos.x) / d) * 4, s.z + ((s.z - near.pos.z) / d) * 4);
            speed *= 2.6 * smooth(3.2, 1.2, best);
          } else if ((wait -= dt) <= 0) {
            [tx, tz] = pick(area, Math.random);
            wait = 3 + Math.random() * 7;
          }
          const dx = tx - s.x, dz = tz - s.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.15 && speed > 0.05) {
            const step = Math.min(d, speed * dt);
            const nx = s.x + (dx / d) * step, nz = s.z + (dz / d) * step;
            if (!blocked(nx, nz)) { s.x = nx; s.z = nz; } else { wait = 0; tx = s.x; tz = s.z; }
            const turn = Math.atan2(-dx, -dz) - s.yaw;
            s.yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 7);
          }
          s.y = heightAt(s.x, s.z);
        },
        onAct(thing, action, data, from) {
          if (action !== 'pet') return;
          // only from close by, and not many times a second: any player can send this
          const p = from === world.me.id ? world.me : world.players.get(from);
          if (!p || Math.hypot((p.target ?? p.pos).x - thing.state.x, (p.target ?? p.pos).z - thing.state.z) > 4.5 || world.time - petted < 1) return;
          petted = world.time;
          thing.state.friend = o.follow === false ? null : from;
          love = o.followFor ?? 12;
          world.send(`kit:pet:${name}`, { id, by: from });
        },
      });
      world.interact?.(id, { label: `Pet ${kind}`, range: 2.6, onUse: () => world.act(id, 'pet') });
    }
    return ids;
  }
  const round = (v) => Math.round(v * 100) / 100;
  /** Herd animals must not walk through fences and walls. */
  function blocked(x, z) {
    for (const box of world.solids.values()) {
      if (x > box.min.x - 0.3 && x < box.max.x + 0.3 && z > box.min.z - 0.3 && z < box.max.z + 0.3) return true;
    }
    return false;
  }

  const api = {
    toon: (color, opts) => toon(color, opts),
    sky,
    updateGraphics(camera) {
      if (terrain) terrain.grain.value = world.graphics?.tier === 'low' && !world.graphics?.preserveArt ? 0 : 1;
      updateSky?.(camera);
    },
    terrain: makeTerrain,
    path: paths,
    tree,
    bush,
    rock,
    flowers,
    grass,
    meadow,
    fence,
    barn,
    house,
    windmill,
    pond,
    sign,
    animal,
    character,
    avatar,
    ball,
    butterflies,
    scatter,
    herd,
    waterAt,
    sculpt,
    saveLand: () => terrain?.heights.slice() ?? null,
    restoreLand(heights) {
      if (terrain?.heights.length !== heights.length) return;
      terrain.heights.set(heights);
      relay();
    },
    /** Call after moving, turning or resizing something the kit placed. */
    settle: (obj) => settlers.get(obj)?.(),
    /** True when nothing the kit placed is within `radius` of the spot. */
    isFree: (x, z, radius = 1) => free(x, z, radius),
  };
  return api;
}
