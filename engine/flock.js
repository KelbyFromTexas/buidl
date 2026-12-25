// Equal things that a game places one by one are drawn together (WebGPU; flock-webgl.js for WebGL). It works on the list Three has made for one
// camera, so what is out of view is already gone, moving things are fine, and the game's own objects are never touched.
// Equal means the same geometry and material, or separate ones with exactly the same content.
const LEAST = 6, ROOMS = [64, 256, 1024]; // things that are worth it; how many the first, second and later stand-ins hold
const MOST = 400, LARGEST = 20_000, NUMBERS_A_FRAME = 60_000; // stand-ins in all; numbers in a geometry that is compared; and looked at in a frame
const BOUND = new Set(['water', 'sky', 'halo', 'points', 'sway', 'treeWind']); // effects that ask where the object itself stands
const NOT_LOOKS = new Set(['uuid', 'name', 'version', 'userData', '_listeners', 'id', '_id']);
const CELL = 512; // metres

/** `plain`: only for materials without effects or shader code of their own. */
export function createFlocks({ THREE, ready, known, plain = false }) {
  const cameras = new Map(), before = THREE.Object3D.prototype.onBeforeRender, after = THREE.Object3D.prototype.onAfterRender;
  const stats = { groups: 0, things: 0 };
  let made = 0, frame = 0, budget = NUMBERS_A_FRAME;

  // ---- equal geometries ----
  const shapes = new WeakMap(), byShape = new Map(); // geometry -> what is known of it; content -> the first with it
  const age = (g) => { let n = g.index ? g.index.version * 31 + 1 : 0; for (const k in g.attributes) n += g.attributes[k].version ?? g.attributes[k].data?.version ?? 0; return n; };
  const sameNumbers = (a, b) => { if (a === b) return true; if (!a || !b || a.itemSize !== b.itemSize || a.normalized !== b.normalized || a.array.constructor !== b.array.constructor || a.array.length !== b.array.length) return false;
    const x = a.array, y = b.array; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true; };
  const sameShape = (a, b) => { const k = Object.keys(a.attributes); return k.length === Object.keys(b.attributes).length && k.every((n) => sameNumbers(a.attributes[n], b.attributes[n])) && sameNumbers(a.index, b.index)
    && a.drawRange.start === b.drawRange.start && a.drawRange.count === b.drawRange.count; };
  function shapeOf(g) {
    const now = age(g), had = shapes.get(g);
    if (had && had.age === now && had.attributes === g.attributes && had.index === g.index && (had.first === g || age(had.first) === had.firstAge)) return had;
    const all = Object.values(g.attributes);
    const own = { age: now, attributes: g.attributes, index: g.index, first: g, firstAge: now, changes: had ? had.changes + 1 : 0,
      fits: g.isInstancedBufferGeometry !== true && !g.indirect && !!g.attributes.position && all.length <= 7 && !all.some((a) => a.isInstancedBufferAttribute) };
    const numbers = all.reduce((n, a) => n + (a.array?.length ?? LARGEST + 1), g.index?.array.length ?? 0);
    if (own.fits && numbers <= LARGEST && own.changes < 4 && !all.some((a) => a.isInterleavedBufferAttribute || a.isStorageBufferAttribute)) {
      if (budget < numbers) return own; // not remembered, so another frame looks at it
      budget -= numbers;
      let h = numbers;
      for (const v of g.attributes.position.array) h = Math.imul(h ^ (v * 8192), 16777619);
      const twin = byShape.get(h)?.deref(), info = twin && shapes.get(twin);
      if (twin && twin !== g && info && age(twin) === info.age && sameShape(twin, g)) { own.first = twin; own.firstAge = info.age; } else byShape.set(h, new WeakRef(g));
    }
    shapes.set(g, own);
    return own;
  }

  // ---- equal materials ----
  const looks = new WeakMap(), byLook = new Map();
  const plainObject = (a) => Object.getPrototypeOf(a) === Object.prototype;
  const sameValue = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || a.constructor !== b.constructor || a.isTexture) return false;
    if (typeof a.equals === 'function') return a.equals(b);
    if (!plainObject(a)) return false;
    const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((n) => a[n] === b[n]); // `defines`
  };
  const sameLook = (a, b, keys) => { for (const k of keys) if (!sameValue(a[k], b[k])) return false; return true; };
  const sameColour = (a, b) => a === b || (!!a && !!b && a.r === b.r && a.g === b.g && a.b === b.b);
  /** What games change while they run. All the rest is compared every eighth frame, or when a material says it has changed. */
  const sameNow = (a, b) => sameColour(a.color, b.color) && sameColour(a.emissive, b.emissive) && a.emissiveIntensity === b.emissiveIntensity && a.roughness === b.roughness && a.metalness === b.metalness
    && a.opacity === b.opacity && a.map === b.map && a.visible === b.visible && a.side === b.side && a.transparent === b.transparent && a.wireframe === b.wireframe && a.envMapIntensity === b.envMapIntensity;
  function lookOf(m) {
    let l = looks.get(m);
    if (!l) looks.set(m, l = { first: m, frame: -1, fits: true, own: false, keys: null, next: 0, version: 0, theirs: 0 });
    if (l.frame === frame) return l;
    l.frame = frame;
    if (l.first !== m && (frame + m.id) % 8 && l.version === m.version && l.theirs === l.first.version && sameNow(l.first, m)) return l;
    l.version = m.version;
    // a material with effects or shader code of its own is only equal to itself
    l.own = !!m.gpu || Object.hasOwn(m, 'onBeforeCompile') || m.isShaderMaterial === true;
    l.fits = !m.isNodeMaterial && !m.isShaderMaterial && !m.displacementMap && !m.clippingPlanes?.length && !(m.gpu?.effects.some((e) => BOUND.has(e.name)));
    if (plain && l.own) l.fits = false;
    if (!l.fits || l.own) { l.first = m; return l; }
    l.keys ??= Object.keys(m).filter((k) => !NOT_LOOKS.has(k));
    if (l.first !== m) { l.theirs = l.first.version; if (sameLook(l.first, m, l.keys)) return l; } else if (frame < l.next) return l; // found nothing equal a moment ago
    l.next = frame + 30 + (m.id % 30);
    const key = `${m.type} ${m.color?.getHex()} ${m.roughness} ${m.metalness} ${m.emissive?.getHex()} ${m.map?.id} ${m.side}`, twin = byLook.get(key)?.deref();
    if (twin && twin !== m && twin.constructor === m.constructor && sameLook(twin, m, l.keys)) { l.first = twin; l.theirs = twin.version; }
    else { l.first = m; byLook.set(key, new WeakRef(m)); }
    return l;
  }

  /** Not mirrored, and not slanted by its parents, since instances cannot light those rightly. */
  function straight(e) {
    const ab = e[0] * e[4] + e[1] * e[5] + e[2] * e[6], ac = e[0] * e[8] + e[1] * e[9] + e[2] * e[10], bc = e[4] * e[8] + e[5] * e[9] + e[6] * e[10];
    const a = e[0] ** 2 + e[1] ** 2 + e[2] ** 2, b = e[4] ** 2 + e[5] ** 2 + e[6] ** 2, c = e[8] ** 2 + e[9] ** 2 + e[10] ** 2;
    if (ab * ab > a * b * 1e-6 || ac * ac > a * c * 1e-6 || bc * bc > b * c * 1e-6) return false;
    return e[0] * (e[5] * e[10] - e[6] * e[9]) - e[4] * (e[1] * e[10] - e[2] * e[9]) + e[8] * (e[1] * e[6] - e[2] * e[5]) > 0;
  }
  /** A number for all that must be equal; 0: draw it by itself. */
  function keyOf(item) {
    const o = item.object, m = item.material;
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh || o.morphTargetInfluences?.length || item.group || item.clippingContext?.unionPlanes.length || item.clippingContext?.intersectionPlanes.length || o.renderOrder || o.layers.mask !== 1
      || o.onBeforeRender !== before || o.onAfterRender !== after || o.customDepthMaterial || m.transparent || !m.depthWrite || !m.depthTest || !straight(o.matrixWorld.elements)) return 0;
    const look = lookOf(m); if (!look.fits) return 0;
    const shape = shapeOf(o.geometry); if (!shape.fits) return 0;
    item.shape = shape.first; item.look = look.first;
    return (shape.first.id * 2 ** 24 + look.first.id) * 4 + (o.receiveShadow ? 2 : 0) + (o.castShadow ? 1 : 0);
  }

  function standIn(item, room) {
    const o = item.object, s = new THREE.InstancedMesh(item.shape, item.look, room);
    s.instanceMatrix.setUsage(THREE.DynamicDrawUsage); s.matrixAutoUpdate = s.matrixWorldAutoUpdate = false; s.frustumCulled = false; s.name = 'Flock';
    s.castShadow = o.castShadow; s.receiveShadow = o.receiveShadow; s.userData.flock = true;
    made++;
    return s;
  }
  /** Writes where the things are; the card is told only if something changed. */
  function place(s, list, from, n) {
    const to = s.instanceMatrix.array, first = list[from].object.matrixWorld.elements, own = s.matrixWorld.elements;
    // counted from a corner nearby, or the card's numbers would be too coarse far from the middle of a world
    const off = [Math.round(first[12] / CELL) * CELL, Math.round(first[13] / CELL) * CELL, Math.round(first[14] / CELL) * CELL];
    let changed = false;
    for (let k = 0; k < 3; k++) own[12 + k] = off[k];
    for (let i = 0, k = 0; i < n; i++) {
      const e = list[from + i].object.matrixWorld.elements;
      for (let j = 0; j < 16; j++, k++) { const v = Math.fround(j > 11 && j < 15 ? e[j] - off[j - 12] : e[j]); if (to[k] !== v) { to[k] = v; changed = true; } }
    }
    s.count = n;
    if (changed) { const a = s.instanceMatrix; a.clearUpdateRanges(); a.addUpdateRange(0, n * 16); a.needsUpdate = true; }
  }

  /**
   * What to draw instead of `list`. `draw(items)` draws some at once, which tells whether a stand-in's shaders are there;
   * with `sure` they are waited for anyway. May be called again while it draws, for shadows.
   */
  function gather(list, camera, scene, sure, draw) {
    if (list.length < LEAST || list[0].material.transparent) return list;
    const groups = new Map(), of = new Array(list.length);
    let kept = cameras.get(camera), any = false;
    for (let i = 0; i < list.length; i++) {
      const key = keyOf(list[i]);
      if (!key) continue;
      let g = groups.get(key); if (!g) groups.set(key, g = { key, items: [], done: false });
      g.items.push(list[i]); of[i] = g;
      if (g.items.length === LEAST || kept?.has(key)) any = true;
    }
    if (!any) return list;
    if (!kept) cameras.set(camera, kept = new Map());
    kept.used = frame;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i], g = of[i], things = g?.items;
      if (!g) { out.push(item); continue; }
      if (things[0] !== item) { if (!g.done) out.push(item); continue; } // drawn with the first of them, or each by itself
      let stands = kept.get(g.key);
      // once there is a stand-in it draws even a single one, or that would have to wait for shaders of its own
      if (!stands && (things.length < LEAST || made >= MOST)) { out.push(item); continue; }
      if (!stands) kept.set(g.key, stands = []);
      stands.used = frame;
      const mine = [];
      for (let from = 0, k = 0; from < things.length; k++) {
        const room = ROOMS[Math.min(k, ROOMS.length - 1)], s = stands[k] ??= standIn(item, room), n = Math.min(room, things.length - from);
        place(s, things, from, n); from += n;
        mine.push({ ...item, id: s.id, object: s, geometry: s.geometry, material: s.material });
      }
      const there = () => mine.every((m) => ready(m.object, scene));
      if (sure || there()) out.push(...mine);
      else { draw(mine); if (!there()) { out.push(item); continue; } } // one or the other, never a gap
      g.done = true; stats.groups += mine.length; stats.things += things.length;
      if (!sure) for (const t of things) known(t.object, scene);
    }
    return out;
  }
  const drop = (stands) => { for (const s of stands) { s.dispose(); made--; } };
  return {
    stats, gather,
    newFrame() {
      frame++; budget = NUMBERS_A_FRAME; stats.groups = stats.things = 0;
      if (frame % 120) return;
      for (const [camera, kept] of cameras) {
        for (const [key, stands] of kept) if (frame - stands.used > 600) { drop(stands); kept.delete(key); }
        if (!kept.size && frame - kept.used > 600) cameras.delete(camera);
      }
      if (byShape.size > 4000) byShape.clear(); if (byLook.size > 4000) byLook.clear();
    },
  };
}
