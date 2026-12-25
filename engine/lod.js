// Fewer triangles for what is small on the screen (WebGPU). A geometry with many triangles is cut into pieces that lie
// together, and every piece is made simpler step by step, a few milliseconds a frame: the sandbox has no threads.
// At each step three neighbours become one piece, and only what lies inside it changes: its edge stays as it was, so pieces
// with different detail fit together. All levels use the vertices of the game's own geometry and differ only in their
// index, and the game's objects are never touched.
const LEAST = 1500, MOST = 1_500_000; // triangles
const PIECE = 1000, JOIN = 3, WHOLE = 2500, FEWEST = 60; // triangles of a piece; pieces that become one; triangles that are made simpler in one go; and that are few enough
const BUDGET_MS = 2, PIXELS = 0.35; // work a frame; how far a surface may be off on the screen
const KEEPS = new Set(['ground', 'outline']); // effects that work with any triangles

export const effectsOn = (m) => (m.gpu ? [...(m.gpu.forming ? ['forming'] : []), ...m.gpu.effects.map((e) => e.name)] : []);

/** 10 bits of each coordinate, mixed: numbers that are close belong to places that are close. */
const spread = (n) => { n = (n | (n << 16)) & 0x030000ff; n = (n | (n << 8)) & 0x0300f00f; n = (n | (n << 4)) & 0x030c30c3; return (n | (n << 2)) & 0x09249249; };

/** Finds, for each corner of a shape without an index, the first one that is equal to it. Numbers only: with keys of text
 * this took 40 ms for a wall. `parts` are the other attributes as [attribute, size], alike when they agree in four decimals. */
export function twins(p, parts) {
  const { count } = p, first = new Uint32Array(count); let slots = 16; while (slots < count * 2) slots *= 2;
  const table = new Int32Array(slots).fill(-1), wide = 3 + parts.reduce((s, a) => s + a[1], 0), key = new Float32Array(wide), bits = new Int32Array(key.buffer), keys = new Int32Array(count * wide);
  return {
    first,
    run(from, to) {
      for (let i = from; i < to; i++) {
        key[0] = p.getX(i) + 0; key[1] = p.getY(i) + 0; key[2] = p.getZ(i) + 0; // + 0 turns -0 into 0
        let n = 3; for (const [a, size] of parts) for (let c = 0; c < size; c++) key[n++] = Math.round(a.getComponent(i, c) * 1e4) + 0;
        let hash = 0; for (let k = 0; k < wide; k++) { keys[i * wide + k] = bits[k]; hash = Math.imul(hash ^ bits[k], 0x9e3779b1); hash ^= hash >>> 15; }
        for (let at = hash & (slots - 1); ; at = (at + 1) & (slots - 1)) {
          const other = table[at]; if (other < 0) { table[at] = first[i] = i; break; }
          let k = 0; while (k < wide && keys[other * wide + k] === bits[k]) k++;
          if (k === wide) { first[i] = other; break; }
        }
      }
    },
  };
}

export function createLevels({ THREE, renderer }) {
  const known = new WeakMap(), queue = [], proxies = new WeakMap();
  const stats = { geometries: 0, waiting: 0, drawn: 0, saved: 0, slowest: 0 }; // slowest: the most milliseconds one piece of work has taken
  let tool = null, off = false;
  const v = new THREE.Vector3();

  const versions = (g) => { let n = g.index?.version ?? 0; for (const k in g.attributes) n += (g.attributes[k].version ?? g.attributes[k].data?.version ?? 0) * 7; return n; };
  const fits = (g) => {
    const p = g.attributes.position, all = p && g.drawRange.start === 0 && g.drawRange.count === Infinity && !g.indirect && !g.isInstancedBufferGeometry && !Object.keys(g.morphAttributes).length;
    const n = all ? (g.index ?? p).count / 3 : 0;
    return n >= LEAST && n <= MOST && Number.isInteger(n) && g.groups.length < 2 && !p.isStorageBufferAttribute && !g.index?.isStorageBufferAttribute && !Object.values(g.attributes).some((a) => a.isInstancedBufferAttribute);
  };
  const right = (m) => m && !Array.isArray(m) && !m.wireframe && !m.flatShading && !m.displacementMap && !m.isShaderMaterial && !m.positionNode && !m.vertexNode && effectsOn(m).every((e) => KEEPS.has(e));

  /** The work for one geometry; stops wherever it says `yield`. */
  function* make(info, g) {
    const p = g.attributes.position, { normal, uv, color } = g.attributes, count = (g.index ?? p).count, n = count / 3;
    const corner = g.index ? (i) => g.index.getX(i) : (i) => i;
    // the game may have moved vertices without saying so to the geometry's own box
    const box = new THREE.Box3(), { min } = box;
    for (let i = 0; i < p.count; i++) { box.expandByPoint(v.fromBufferAttribute(p, i)); if (i % 8000 === 7999) yield; }
    const ball = box.getBoundingSphere(new THREE.Sphere()), size = box.getSize(v), sx = 1023 / (size.x || 1), sy = 1023 / (size.y || 1), sz = 1023 / (size.z || 1), ox = min.x, oy = min.y, oz = min.z;
    const codes = new Uint32Array(n);
    for (let t = 0; t < n; t++) {
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 3; k++) { const i = corner(t * 3 + k); x += p.getX(i); y += p.getY(i); z += p.getZ(i); }
      codes[t] = spread((x / 3 - ox) * sx) | (spread((y / 3 - oy) * sy) << 1) | (spread((z / 3 - oz) * sz) << 2);
      if (t % 4000 === 3999) yield;
    }
    let order = new Uint32Array(n), other = new Uint32Array(n);
    for (let t = 0; t < n; t++) order[t] = t;
    for (let shift = 0; shift < 30; shift += 10) {
      const first = new Uint32Array(1025);
      for (let t = 0; t < n; t++) { first[((codes[t] >>> shift) & 1023) + 1]++; if (t % 200_000 === 199_999) yield; }
      for (let i = 0; i < 1024; i++) first[i + 1] += first[i];
      for (let t = 0; t < n; t++) { other[first[(codes[order[t]] >>> shift) & 1023]++] = order[t]; if (t % 50_000 === 49_999) yield; }
      [order, other] = [other, order];
      yield;
    }
    // Straight limbs look simple until they bend. So a body with bones is also judged in a pose in which each bone is turned its own way.
    const { skinIndex, skinWeight } = g.attributes, pose = skinIndex && skinWeight && new THREE.BufferAttribute(new Float32Array(p.count * 3), 3), turns = [], u = new THREE.Vector3(), sum = new THREE.Vector3();
    for (let i = 0; pose && i < p.count; i++) {
      v.fromBufferAttribute(p, i).sub(ball.center); sum.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const b = skinIndex.getComponent(i, k), w = skinWeight.getComponent(i, k); if (!w) continue;
        turns[b] ??= new THREE.Quaternion().setFromAxisAngle(u.set(Math.sin(b * 2.4), Math.cos(b * 2.4), Math.sin(b * 1.7 + 1)).normalize(), 1.2 + (b % 3) * 0.5);
        sum.addScaledVector(u.copy(v).applyQuaternion(turns[b]), w);
      }
      pose.setXYZ(i, sum.x, sum.y, sum.z);
      if (i % 2000 === 1999) yield;
    }
    const attributes = [normal && [normal, 3, 0.5], uv && [uv, 2, 0.5], color && [color, 3, 0.5], pose && [pose, 3, 0]].filter(Boolean), wide = attributes.reduce((s, a) => s + a[1], 0);
    const { radius } = ball;
    // corners that do not know of each other but are equal
    const alike = g.index ? null : twins(p, attributes);
    for (let i = 0; alike && i < p.count; i += 1000) { alike.run(i, Math.min(p.count, i + 1000)); yield; }
    /** Simpler triangles for these corners, or null if there is little to gain. */
    const simpler = (corners, goal, locked) => {
      const local = new Map(), from = [], index = new Uint32Array(corners.length);
      for (let i = 0; i < corners.length; i++) {
        const corner = alike ? alike.first[corners[i]] : corners[i]; let at = local.get(corner);
        if (at === undefined) { local.set(corner, at = from.length); from.push(corner); }
        index[i] = at;
      }
      const places = new Float32Array(from.length * 3), looks = new Float32Array(from.length * Math.max(1, wide));
      from.forEach((c, i) => {
        places[i * 3] = p.getX(c); places[i * 3 + 1] = p.getY(c); places[i * 3 + 2] = p.getZ(c);
        let at = i * wide; for (const [a, k] of attributes) for (let j = 0; j < k; j++) looks[at++] = a.getComponent(c, j);
      });
      const scale = tool.getScale(places, 3), weights = attributes.flatMap(([a, k, w]) => Array(k).fill(a === pose ? 1 / (scale || 1) : w)); // the pose counts in metres, as places do
      const flags = locked ? ['LockBorder'] : [], target = Math.ceil(goal / 3) * 3, bend = locked ? 0.02 : 0.06; // at most, of the size of these triangles
      const [out, error] = wide ? tool.simplifyWithAttributes(index, places, 3, looks, wide, weights, null, target, bend, flags) : tool.simplify(index, places, 3, target, bend, flags);
      if (!out.length || out.length > corners.length * 0.85) return null;
      return { corners: Uint32Array.from(out, (i) => from[i]), error: error * scale };
    };
    let nodes = [];
    for (let t = 0; t < n; t += PIECE) {
      const m = Math.min(PIECE, n - t), full = new Uint32Array(m * 3);
      for (let i = 0; i < m; i++) for (let k = 0; k < 3; k++) full[i * 3 + k] = corner(order[t + i] * 3 + k);
      const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
      for (const c of full) for (let k = 0; k < 3; k++) { const x = p.getComponent(c, k); if (x < low[k]) low[k] = x; if (x > high[k]) high[k] = x; }
      const middle = low.map((x, k) => (x + high[k]) / 2);
      let far = 0; for (const c of full) far = Math.max(far, (p.getX(c) - middle[0]) ** 2 + (p.getY(c) - middle[1]) ** 2 + (p.getZ(c) - middle[2]) ** 2);
      nodes.push({ corners: full, sphere: new THREE.Sphere(new THREE.Vector3(...middle), Math.sqrt(far)), error: 0, parent: null });
      yield;
    }
    const steps = [nodes], much = (list) => list.reduce((s, x) => s + x.corners.length, 0) / 3;
    while (much(nodes) > FEWEST && steps.length < 9) {
      const next = [], whole = much(nodes) <= WHOLE, join = whole ? nodes.length : JOIN, before = much(nodes);
      for (let i = 0; i < nodes.length; i += join) {
        const group = nodes.slice(i, i + join), corners = new Uint32Array(group.reduce((s, x) => s + x.corners.length, 0));
        let at = 0, error = 0; const sphere = group[0].sphere.clone();
        for (const x of group) { corners.set(x.corners, at); at += x.corners.length; error = Math.max(error, x.error); sphere.union(x.sphere); }
        const s = simpler(corners, corners.length * 0.35, !whole);
        // a parent is never better than its parts and lies around them, so that of each line exactly one is right for a view
        const node = { corners: s ? s.corners : corners, sphere, error: error + (s ? Math.max(s.error, 1e-9) : 1e-9), parent: null };
        for (const x of group) x.parent = node;
        next.push(node);
        yield;
      }
      if (whole && much(next) > before * 0.85) { for (const x of nodes) x.parent = null; break; }
      steps.push(nodes = next);
    }
    const total = steps.reduce((s, x) => s + much(x) * 3, 0), index = p.count > 65535 ? new Uint32Array(total) : new Uint16Array(total);
    yield;
    let at = 0;
    const made = [];
    for (const step of steps) {
      const start = at;
      for (const [i, x] of step.entries()) { x.start = at; x.count = x.corners.length; index.set(x.corners, at); at += x.count; x.corners = null; if (i % 100 === 99) yield; }
      made.push({ start, count: at - start, error: step.reduce((e, x) => Math.max(e, x.error), 0) });
      yield;
    }
    // one that saves little compared with the one before is not worth having
    const useful = made.filter((l, i) => i === 0 || l.count < made[0].count * 0.75);
    if (useful.length < 2 || useful[1].error > radius) { info.state = 'never'; return; }
    const twin = new THREE.BufferGeometry();
    twin.name = g.name; twin.attributes = g.attributes; twin.boundingSphere = ball; twin.boundingBox = box;
    twin.setIndex(new THREE.BufferAttribute(index, 1));
    Object.assign(info, { state: 'ready', levels: useful, twin, index, nodes: steps.flat() });
    stats.geometries++;
  }

  function forget(g) {
    const info = known.get(g); if (!info) return;
    known.delete(g); g.removeEventListener('dispose', info.gone);
    if (info.state === 'ready') { stats.geometries--; info.twin.dispose(); }
    info.state = 'gone';
  }
  /** What is known of a geometry, once its levels are there. The first question starts the work. */
  function of(g) {
    let info = known.get(g);
    if (info) {
      if (info.version !== versions(g) || info.attributes !== g.attributes || info.of !== g.index) { const { changes } = info; forget(g); known.set(g, info = { state: changes > 2 ? 'never' : 'new', changes: changes + 1 }); }
      else return info.state === 'ready' ? info : null;
    } else known.set(g, info = { state: 'new', changes: 0 });
    Object.assign(info, { version: versions(g), attributes: g.attributes, of: g.index, gone: () => forget(g) });
    g.addEventListener('dispose', info.gone);
    if (info.state === 'never') return null;
    if (!fits(g)) { info.state = 'never'; return null; }
    info.state = 'waiting'; queue.push({ info, g: new WeakRef(g), steps: null });
    return null;
  }
  /** Goes on with the work, for a moment. */
  function work() {
    stats.waiting = queue.length;
    if (!queue.length || off) return;
    if (tool === null) {
      tool = false;
      import('three/addons/libs/meshopt_simplifier.module.js').then(async ({ MeshoptSimplifier: M }) => { if (M.supported) { await M.ready; tool = M; } }).catch((e) => console.warn('No levels of detail', e));
    }
    if (!tool) return;
    const until = performance.now() + BUDGET_MS;
    while (queue.length && performance.now() < until) {
      const job = queue[0], g = job.g.deref();
      if (!g || job.info.state !== 'waiting') { queue.shift(); continue; }
      try {
        job.steps ??= make(job.info, g);
        const from = performance.now(), { done } = job.steps.next();
        stats.slowest = Math.max(stats.slowest, performance.now() - from);
        if (done) queue.shift();
      } catch (e) { console.warn('No levels of detail for a geometry', e); job.info.state = 'never'; queue.shift(); }
    }
  }

  const tall = () => renderer.getRenderTarget()?.height ?? renderer.domElement.height;
  /** Metres a surface may be off, for each metre of distance; without perspective: at any distance. */
  const allowed = (camera) => (PIXELS * 2) / (Math.abs(camera.projectionMatrix.elements[5]) * tall());
  const levelFor = (info, room) => { let k = 0; while (k + 1 < info.levels.length && info.levels[k + 1].error <= room) k++; return k; };
  /** `object` with fewer triangles, if that looks the same to this camera. */
  function instead(object, camera) {
    if (off || !object.isMesh || object.isBatchedMesh || object.morphTargetInfluences?.length || object.userData.whole || !right(object.material)) return null;
    const g = object.geometry, had = known.get(g);
    if (had?.state === 'never' && had.version === versions(g)) return null;
    if (!had && !fits(g)) return null;
    const info = of(g); if (!info) return null;
    let sphere = info.twin.boundingSphere, scale = object.matrixWorld.getMaxScaleOnAxis();
    if (object.isInstancedMesh) {
      if (!object.boundingSphere) object.computeBoundingSphere();
      sphere = object.boundingSphere;
      let most = 0; const e = object.instanceMatrix.array, n = Math.min(object.count, 64) * 16; // things of one kind are of a similar size
      for (let i = 0; i < n; i += 16) most = Math.max(most, e[i] ** 2 + e[i + 1] ** 2 + e[i + 2] ** 2, e[i + 4] ** 2 + e[i + 5] ** 2 + e[i + 6] ** 2, e[i + 8] ** 2 + e[i + 9] ** 2 + e[i + 10] ** 2);
      scale *= Math.sqrt(most) * 1.5;
    }
    let room = allowed(camera);
    if (!camera.isOrthographicCamera) {
      const at = camera.matrixWorld.elements; v.copy(sphere.center).applyMatrix4(object.matrixWorld);
      room *= Math.max(camera.near, Math.hypot(v.x - at[12], v.y - at[13], v.z - at[14]) - sphere.radius * object.matrixWorld.getMaxScaleOnAxis() * (object.isSkinnedMesh ? 1.5 : 1));
    }
    const k = levelFor(info, room / scale);
    if (!k) return null;
    let own = proxies.get(object);
    if (own?.info !== info) {
      // everything but the geometry is read from the game's object, whatever it does to it
      proxies.set(object, own = { info, range: { start: 0, count: 0 }, proxy: Object.create(object, { geometry: { value: null, writable: true } }) });
      const shape = own.proxy.geometry = new THREE.BufferGeometry(); // the numbers are shared, only which of them to draw is its own
      shape.name = g.name; shape.attributes = g.attributes; shape.index = info.twin.index; shape.boundingSphere = info.twin.boundingSphere; shape.drawRange = own.range;
    }
    const { start, count } = info.levels[k];
    own.range.start = start; own.range.count = count;
    stats.drawn++; stats.saved += (info.levels[0].count - count) / 3 * (object.isInstancedMesh ? object.count : 1);
    return own.proxy;
  }
  const api = { stats, of, work, instead, right, allowed, newFrame() { stats.drawn = stats.saved = 0; work(); }, get off() { return off; }, set off(x) { off = x; }, info: (g) => known.get(g) };
  return Object.defineProperty(stats, 'control', { value: api }).control; // for tests, and not copied along with the numbers
}
