// After a live update, what the new version added is built in front of you instead of popping in:
// it rises from the ground behind a glowing edge while blocks fly over and settle into place.
// Only looks: collisions, rules and the room never wait for it.
export const MAX_LOOK = 24_000; // characters: 8 for each of up to 3000 things
const MAX_CLUSTERS = 40, MAX_BLOCKS = 900, WAIT_FOR_MODEL = 8;

const hash = (text) => {
  let a = 2166136261;
  for (let i = 0; i < text.length; i++) a = Math.imul(a ^ text.charCodeAt(i), 16777619);
  a ^= a >>> 15;
  return ((a >>> 0) % 1679616).toString(36).padStart(4, '0'); // 4 characters
};
const isModel = (o) => typeof o.name === 'string' && o.name.startsWith('model:'); // fills in when its file arrives

/** Everything solid in the world, without the players, the sky and the loose effects. */
function pieces(world) {
  const skip = new Set([world.skyMesh, ...[world.me.id, ...world.players.keys()].map((id) => world.avatar(id))]);
  const out = [];
  const visit = (o) => {
    if (skip.has(o) || o.userData.forming) return;
    if (isModel(o)) { out.push(o); return; }
    if (o.isMesh && o.geometry?.attributes?.position) out.push(o);
    for (const c of o.children) visit(c);
  };
  world.scene.updateMatrixWorld(true);
  visit(world.scene);
  return out.map((o) => {
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    const g = o.geometry;
    // no size here: seeded games give the same rock another size when anything is added before it
    const shape = isModel(o) ? o.name
      : [g.attributes.position.count, g.index?.count ?? 0, m?.type, m?.color?.getHex?.() ?? 0, !!o.isInstancedMesh].join();
    const e = o.matrixWorld.elements;
    return { object: o, shape: hash(shape), place: hash([e[12], e[13], e[14]].map((v) => Math.round(v * 20)).join()) };
  });
}

/** What the world is made of right after setup, as short text. Undefined when there is too much of it. */
export function lookOf(world) {
  const text = pieces(world).map((p) => p.shape + p.place).join('');
  return text.length <= MAX_LOOK ? text : undefined;
}
export const isLook = (v) => typeof v === 'string' && v.length <= MAX_LOOK && v.length % 8 === 0 && /^[0-9a-z]*$/.test(v);

/** The objects here that the other version did not have. Something that only moved is not new. */
export function addedSince(world, look) {
  if (!isLook(look)) return [];
  const old = new Map(); // shape -> how often each place was taken
  for (let i = 0; i < look.length; i += 8) {
    const shape = look.slice(i, i + 4), place = look.slice(i + 4, i + 8);
    if (!old.has(shape)) old.set(shape, []);
    old.get(shape).push(place);
  }
  const now = new Map();
  for (const p of pieces(world)) {
    if (!now.has(p.shape)) now.set(p.shape, []);
    now.get(p.shape).push(p);
  }
  const added = [];
  for (const [shape, list] of now) {
    const places = [...(old.get(shape) ?? [])];
    const more = list.length - places.length;
    if (more <= 0) continue;
    const elsewhere = list.filter((p) => {
      const i = places.indexOf(p.place);
      if (i < 0) return true;
      places.splice(i, 1);
      return false;
    });
    added.push(...elsewhere.slice(-more).map((p) => p.object));
  }
  return added;
}

/** Parts of one new thing are built together: the highest objects in the tree that are new all through. */
function clusters(world, added) {
  const fresh = new Set(added);
  const out = [];
  const count = (o) => {
    if (fresh.has(o) && isModel(o)) return [1, 0];
    let n = fresh.has(o) ? 1 : 0, old = o.isMesh && !n ? 1 : 0;
    for (const c of o.children) { const [a, b] = count(c); n += a; old += b; }
    return [n, old];
  };
  const visit = (o) => {
    const [n, old] = count(o);
    if (!n) return;
    if (o !== world.scene && !old) { out.push(o); return; }
    if (fresh.has(o)) out.push(o);
    for (const c of o.children) visit(c);
  };
  visit(world.scene);
  return out;
}

/** Loose pieces that touch are one building: a castle rises as a whole, not brick by brick in any order. */
function buildings(THREE, roots) {
  const list = roots.map((root) => ({ roots: [root], box: new THREE.Box3().setFromObject(root) }));
  const loose = list.filter((b) => !b.box.isEmpty() && Math.max(b.box.max.x - b.box.min.x, b.box.max.z - b.box.min.z) < 40)
    .sort((a, b) => a.box.min.x - b.box.min.x);
  const group = new Map(loose.map((b) => [b, b]));
  const top = (b) => { while (group.get(b) !== b) b = group.get(b); return b; };
  const near = new THREE.Box3();
  loose.forEach((a, i) => {
    near.copy(a.box).expandByScalar(0.4);
    for (let j = i + 1; j < loose.length && loose[j].box.min.x <= near.max.x; j++) {
      if (near.intersectsBox(loose[j].box)) group.set(top(loose[j]), top(a));
    }
  });
  const out = new Set(list);
  for (const b of loose) {
    const t = top(b);
    if (t === b) continue;
    t.roots.push(...b.roots);
    out.delete(b);
  }
  for (const b of out) if (b.roots.length > 1) for (const o of b.roots) b.box.union(near.setFromObject(o));
  return [...out];
}

const ease = (t) => t * t * (3 - 2 * t);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function createForming({ THREE, world, renderer }) {
  let jobs = [], blocks = null, clock = 0, clippingBefore = false;
  const glow = new THREE.Color(0xffd977);
  const box = new THREE.Box3(), part = new THREE.Box3(), size = new THREE.Vector3(), mid = new THREE.Vector3();
  const point = new THREE.Vector3(), dummy = new THREE.Object3D(), color = new THREE.Color(), tint = new THREE.Color();
  const corners = [0, 1, 2].map(() => new THREE.Vector3()), side = new THREE.Vector3();

  /** The same material, cut off at the job's plane, with light along the cut. */
  function cut(material, plane) {
    const m = material.clone();
    m.clippingPlanes = [...(material.clippingPlanes ?? []), plane];
    m.clipShadows = true;
    m.gpu = { effects: [], ...material.gpu, forming: { plane, glow, at: new THREE.Vector4() } };
    const key = material.customProgramCacheKey();
    m.customProgramCacheKey = () => 'forming ' + key;
    m.onBeforeCompile = (shader, r) => {
      material.onBeforeCompile(shader, r);
      shader.uniforms.formingGlow = { value: glow };
      shader.fragmentShader = 'uniform vec3 formingGlow;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `#include <opaque_fragment>
        #if NUM_CLIPPING_PLANES > 0
          vec4 formingPlane = clippingPlanes[NUM_CLIPPING_PLANES - 1];
          float formingLeft = formingPlane.w - dot(vClipPosition, formingPlane.xyz);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, formingGlow, 0.9 * (1.0 - smoothstep(0.0, 0.45, formingLeft)));
        #endif`);
    };
    return m;
  }

  function start(job) {
    box.makeEmpty();
    for (const root of job.roots) { root.updateWorldMatrix(true, true); box.union(part.setFromObject(root)); }
    if (box.isEmpty()) return false;
    box.getSize(size);
    box.getCenter(mid);
    const wide = Math.max(size.x, size.z);
    if (![wide, size.y].every(Number.isFinite)) return false;
    // flat things roll out sideways, everything else rises
    job.flat = size.y < 0.25;
    job.plane = new THREE.Plane(job.flat ? new THREE.Vector3(-1, 0, 0) : new THREE.Vector3(0, -1, 0), 0);
    job.axis = job.flat ? 'x' : 'y';
    job.roots[0].getWorldPosition(point);
    job.from = box.min[job.axis] - point[job.axis] - 0.05;
    job.length = size[job.axis] + 0.3;
    job.time = clamp(1.2 + (job.flat ? wide * 0.08 : size.y * 0.4), 1.5, 7);
    job.materials = new Map();
    job.meshes = [];
    for (const root of job.roots) root.traverseVisible((o) => { // kit houses hold an unseen box for collisions
      const was = o.material;
      if (!o.isMesh || !was || [was].flat().every((m) => !m.visible || !m.colorWrite || (m.transparent && !m.opacity))) return;
      const swap = (m) => {
        if (m.isShaderMaterial) return m; // a shader of the game's own may not know about clipping
        if (!job.materials.has(m)) job.materials.set(m, cut(m, job.plane));
        return job.materials.get(m);
      };
      const mine = Array.isArray(was) ? was.map(swap) : swap(was);
      o.material = mine;
      job.meshes.push({ o, was, mine });
    });
    if (!job.meshes.length) return false;
    addBlocks(job, wide);
    return true;
  }

  function addBlocks(job, wide) {
    const solid = job.meshes.filter(({ was }) => (Array.isArray(was) ? was[0] : was).side !== THREE.BackSide); // not the outlines
    if (!solid.length || !blocks) return;
    const n = Math.min(MAX_BLOCKS - blocks.list.length, Math.round(clamp(wide * 10 + size.y * 14, 24, 300)));
    const big = clamp(Math.cbrt(Math.max(0.01, size.x * size.y * size.z)) * 0.07, 0.07, 0.4);
    const reach = Math.min(wide, 30) * 0.6 + 2;
    const instance = new THREE.Matrix4();
    const triangles = ({ o }) => Math.floor((o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3);
    const total = solid.reduce((sum, s) => sum + triangles(s), 0);
    if (!total) return;
    // Blocks go where the surface is: walls and roofs, rather than the many small triangles of the trim.
    const spots = [];
    let surface = 0;
    for (let i = 0; i < 600; i++) {
      let f = Math.floor(Math.random() * total), k = 0; // any triangle of any part
      while (f >= triangles(solid[k])) f -= triangles(solid[k++]);
      const { o, was } = solid[k];
      const g = o.geometry, at = g.attributes.position;
      const v = [0, 1, 2].map((j) => (g.index ? g.index.getX(f * 3 + j) : f * 3 + j));
      corners.forEach((c, j) => (o.getVertexPosition ? o.getVertexPosition(v[j], c) : c.fromBufferAttribute(at, v[j])));
      if (o.isInstancedMesh && o.count) { o.getMatrixAt(Math.floor(Math.random() * o.count), instance); for (const c of corners) c.applyMatrix4(instance); }
      for (const c of corners) c.applyMatrix4(o.matrixWorld);
      const area = side.subVectors(corners[1], corners[0]).cross(mid.subVectors(corners[2], corners[0])).length();
      if (!Number.isFinite(area)) continue;
      surface += area;
      spots.push({ upTo: surface, corners: corners.map((c) => c.clone()), v: v[0], m: Array.isArray(was) ? was[0] : was, tints: g.attributes.color });
    }
    if (!surface) return;
    for (let i = 0; i < n; i++) {
      const pick = Math.random() * surface;
      const spot = spots.find((s) => s.upTo >= pick);
      let r = Math.random(), q = Math.random(); // anywhere on that triangle
      if (r + q > 1) [r, q] = [1 - r, 1 - q];
      point.copy(spot.corners[0]).multiplyScalar(1 - r - q).addScaledVector(spot.corners[1], r).addScaledVector(spot.corners[2], q);
      color.copy(spot.m.color ?? glow);
      if (spot.m.vertexColors && spot.tints) color.multiply(tint.fromBufferAttribute(spot.tints, spot.v));
      blocks.mesh.setColorAt(blocks.list.length, color);
      const a = Math.random() * Math.PI * 2, d = reach * (0.7 + Math.random() * 0.6);
      const height = clamp((point[job.axis] - box.min[job.axis]) / job.length, 0, 1);
      blocks.list.push({
        to: point.clone(), from: new THREE.Vector3(point.x + Math.cos(a) * d, box.min.y + 0.2, point.z + Math.sin(a) * d),
        land: clock + settle(height) * job.time, fly: 0.7 + Math.random() * 0.5, size: big * (0.6 + Math.random() * 0.8),
        lift: 1 + Math.random() * 2.5, spin: Math.random() * 8 - 4,
      });
    }
    blocks.mesh.instanceColor.needsUpdate = true;
  }
  // when the edge, which eases in and out, passes a height: halving finds it closely enough
  const settle = (part) => {
    let a = 0, b = 1;
    for (let i = 0; i < 12; i++) { const m = (a + b) / 2; if (ease(m) < part) a = m; else b = m; }
    return b;
  };

  const show = (job, on) => { for (const o of job.roots) o.visible = on; };
  function release(job) {
    for (const { o, was, mine } of job.meshes ?? []) if (o.material === mine) o.material = was; // unless the game changed it
    for (const m of job.materials?.values() ?? []) m.dispose();
    job.meshes = null;
    job.materials = null;
  }
  function finish() {
    for (const job of jobs) { release(job); if (job.hidden) show(job, true); }
    jobs = [];
    if (!blocks) return;
    world.scene.remove(blocks.mesh);
    blocks.mesh.geometry.dispose();
    blocks.mesh.material.dispose();
    blocks.mesh.dispose();
    blocks = null;
    renderer.localClippingEnabled = clippingBefore;
  }

  /** Puts a job in the state it has at this moment. False when it is over. */
  function pose(job) {
    const t = clock - job.at;
    if (t < 0) return true;
    if (job.hidden) { job.hidden = false; show(job, true); }
    if (!job.meshes) {
      let any = false;
      for (const root of job.roots) root.traverse((o) => { any ||= !!o.isMesh; });
      if (!any) return t < WAIT_FOR_MODEL; // its file is still on the way
      job.at = clock;
      if (!start(job)) return false;
    }
    const k = (clock - job.at) / job.time;
    if (k >= 1 || !job.roots.some((o) => o.parent)) { release(job); return false; }
    job.roots[0].getWorldPosition(point); // new things may walk or fly while they are built
    job.plane.constant = point[job.axis] + job.from + ease(k) * job.length;
    return true;
  }

  return {
    get busy() { return !!blocks; },
    finish,
    /** `added`: objects from addedSince. The nearest are built first. */
    begin(added) {
      finish();
      if (!added.length) return 0;
      const me = world.me.pos;
      // Land, sea and paths across the map are simply there: nobody may stand on nothing.
      const small = added.filter((o) => {
        if (isModel(o)) return true;
        box.setFromObject(o).getSize(size);
        const wide = Math.max(size.x, size.z);
        return wide < 600 && !(size.y < 0.6 && wide > 40) && !(wide > 80 && !o.isInstancedMesh);
      });
      const list = buildings(THREE, clusters(world, small).filter((o) => o.visible))
        .map(({ roots, box: b }) => ({ roots, d: b.isEmpty() ? roots[0].getWorldPosition(mid).distanceTo(me) : b.distanceToPoint(me) }))
        .sort((a, b) => a.d - b.d).slice(0, MAX_CLUSTERS);
      if (!list.length) return 0;
      clock = 0;
      clippingBefore = renderer.localClippingEnabled;
      renderer.localClippingEnabled = true;
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), MAX_BLOCKS);
      mesh.setColorAt(0, glow);
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      mesh.userData.forming = mesh.userData.scenery = true;
      world.scene.add(mesh);
      blocks = { mesh, list: [] };
      const gap = Math.min(0.35, 2.5 / list.length);
      jobs = list.map(({ roots }, i) => ({ roots, at: i * gap, hidden: true }));
      for (const job of jobs) show(job, false);
      this.update(0);
      return jobs.length;
    },
    update(dt) {
      if (!blocks) return;
      clock += dt;
      jobs = jobs.filter(pose);
      let flying = 0;
      blocks.list.forEach((b, i) => {
        const t = 1 + (clock - b.land) / b.fly; // 0 leaves the ground, 1 lands
        const after = clock - b.land;
        const s = t <= 0 ? 0 : after > 0 ? Math.max(0, 1 - after / 0.3) : Math.min(1, t * 4);
        if (after < 0.3) flying++;
        const k = ease(clamp(t, 0, 1));
        dummy.position.lerpVectors(b.from, b.to, k);
        dummy.position.y += Math.sin(k * Math.PI) * b.lift;
        dummy.rotation.set((1 - k) * b.spin, (1 - k) * b.spin * 1.3, 0);
        dummy.scale.setScalar(Math.max(1e-4, s * b.size));
        dummy.updateMatrix();
        blocks.mesh.setMatrixAt(i, dummy.matrix);
      });
      blocks.mesh.count = blocks.list.length;
      blocks.mesh.instanceMatrix.needsUpdate = true;
      if (!jobs.length && !flying) finish();
    },
  };
}
