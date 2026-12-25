// The graphics card decides which instances of an InstancedMesh are drawn (WebGPU): not those outside the view, and not
// those behind something large. It also picks how detailed each one is, and which pieces of a very large mesh are drawn
// (levels of lod.js). For the main camera only: shadows still see every instance.
import * as TSL from 'three/tsl';
import { effectsOn } from './lod.js';

const { Fn, If, Loop, Break, Return, float, int, uint, vec2, vec3, vec4, ivec2, max, min, floor, dot, length, uniform, uniformArray, storage, instanceIndex, textureLoad, positionView, atomicAdd, atomicStore } = TSL;
const LEAST = 48, LEAST_TRIANGLES = 150_000, MOST = 256; // instances, triangles in all of them, draws
const LARGE_MESH = 40_000, LARGE_MESHES = 24, BLOCK = 192, STEPS = 4, NEAR_BY = 2.5; // triangles, meshes, corners that are copied together, levels of an instance, radiuses from the middle
const WIDE = 384, OCCLUDERS = 24, LOOK_EVERY = 30, LARGE = 0.12, LEVELS = 3;
const AS_IS = new Set(['ground']); // effects that leave a thing's outline alone

const solid = (m) => m && !Array.isArray(m) && m.visible && !m.transparent && !m.alphaTest && !m.alphaMap && !m.alphaHash && m.depthTest && m.depthWrite && m.colorWrite !== false
  && !m.wireframe && !m.clippingPlanes?.length && !m.displacementMap && !m.positionNode && !m.vertexNode && !m.opacityNode && !m.maskNode && !m.isShaderMaterial;
const triangles = (g) => Math.min(g.drawRange.count, (g.index ?? g.attributes.position)?.count ?? 0) / 3;

export function createCulling({ THREE, renderer, levels = null }) {
  const records = new Map(), large = new Map(), args = new THREE.IndirectStorageBufferAttribute(new Uint32Array(MOST * 5), 5), free = Array.from({ length: MOST }, (_, i) => MOST - 1 - i);
  args.name = 'Culled draws';
  const planes = uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4())), view = uniform(new THREE.Matrix4()), lens = uniform(new THREE.Vector4());
  const near = uniform(0.1), covers = uniform(0), allow = uniform(0), cells = uniform(new THREE.Vector2(1, 1));
  const frustum = new THREE.Frustum(), m = new THREE.Matrix4(), at = new THREE.Vector3();
  const stats = { meshes: 0, instances: 0, occluders: 0, large: 0 };
  let frame = 0, main = null, viewer = null, off = false, wanted = 0; // the frame in which a flock was last large enough

  // ---- what hides other things: the largest solid things, drawn small ----
  const stage = new THREE.Scene(); stage.matrixWorldAutoUpdate = false; stage.name = 'Occluders'; stage.background = new THREE.Color(1e9, 1e9, 1e9);
  const paint = [THREE.FrontSide, THREE.BackSide, THREE.DoubleSide].map((side) => {
    const p = new THREE.NodeMaterial(); p.name = 'Occluders'; p.side = side; p.fragmentNode = vec4(positionView.z.negate(), 0, 0, 1); return [side, p];
  });
  const paints = new Map(paint);
  const target = new THREE.RenderTarget(WIDE, 1, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }); target.texture.name = 'Occluders';
  // the farthest distance in blocks of 4, 16 and 64 pixels, one after the other
  const size = (n, level) => Math.ceil(n / 4 ** (level + 1)), HIGH = WIDE; // room for any shape of the screen
  const starts = []; let room = 0;
  for (let l = 0; l < LEVELS; l++) { starts.push(room); room += size(WIDE, l) * size(HIGH, l); }
  const far = storage(new THREE.StorageBufferAttribute(new Float32Array(room), 1), 'float', room), farRead = storage(far.value, 'float', room).toReadOnly();
  const down = starts.map((start, level) => {
    const w = size(WIDE, level), before = size(WIDE, level - 1);
    return Fn(() => {
      const x = instanceIndex.mod(uint(w)).toVar(), y = instanceIndex.div(uint(w)).toVar(), most = float(0).toVar();
      Loop({ start: uint(0), end: uint(4), name: 'j' }, { start: uint(0), end: uint(4), name: 'i' }, ({ i, j }) => {
        const cx = x.mul(4).add(i).min(uint(before - 1)), cy = y.mul(4).add(j);
        if (level === 0) most.assign(max(most, textureLoad(target.texture, ivec2(int(cx), int(cy).min(int(cells.y).sub(1)))).x));
        else most.assign(max(most, far.element(uint(starts[level - 1]).add(cy.min(uint(size(HIGH, level - 1) - 1)).mul(before)).add(cx))));
      });
      far.element(uint(start).add(y.mul(w)).add(x)).assign(most);
    })().compute(w * size(HIGH, level)).setName(`Farthest ${4 ** (level + 1)}`);
  });
  let candidates = [];
  function look(scene) {
    candidates = [];
    scene.traverseVisible((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh || o.morphTargetInfluences?.length || !solid(o.material) || !o.geometry?.attributes.position) return;
      if (effectsOn(o.material).some((e) => !AS_IS.has(e))) return;
      const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
      const r = g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis();
      if (r > 1.5 && triangles(g) <= 60000) candidates.push({ o, r, proxy: null, share: 0 });
    });
  }
  const shown = (o, scene) => { for (; o; o = o.parent) { if (!o.visible) return false; if (o === scene) return true; } return false; };
  function occluders(scene, camera) {
    if (frame % LOOK_EVERY === 1 || !candidates.length) look(scene);
    const eye = camera.matrixWorld.elements, list = stage.children; list.length = 0;
    for (const c of candidates) {
      at.copy(c.o.geometry.boundingSphere?.center ?? at.set(0, 0, 0)).applyMatrix4(c.o.matrixWorld);
      c.share = frustum.intersectsSphere(ball.set(at, c.r)) ? c.r / Math.max(0.1, Math.hypot(at.x - eye[12], at.y - eye[13], at.z - eye[14])) : 0;
    }
    for (const c of candidates.filter((c) => c.share > LARGE).sort((a, b) => b.share - a.share)) {
      if (list.length >= OCCLUDERS) break;
      if (!shown(c.o, scene) || !solid(c.o.material) || !c.o.layers.test(camera.layers)) continue;
      const p = c.proxy ??= new THREE.Mesh(c.o.geometry, paint[0][1]);
      p.matrixAutoUpdate = p.matrixWorldAutoUpdate = false; p.frustumCulled = false;
      p.geometry = c.o.geometry; p.material = paints.get(c.o.material.side); p.matrixWorld.copy(c.o.matrixWorld);
      list.push(p);
    }
    stats.occluders = list.length;
    return list.length > 0;
  }
  const ball = new THREE.Sphere();

  // ---- the instances ----
  function fits(o) {
    const g = o.geometry, mat = o.material;
    return o.count >= LEAST && o.count <= o.instanceMatrix.count && o.frustumCulled && !o.morphTexture && !Array.isArray(mat) && !mat.transparent && !g.morphAttributes?.position
      && !g.indirect && g.attributes.position && !Object.values(g.attributes).some((a) => a.isInstancedBufferAttribute || a.isInterleavedBufferAttribute) && triangles(g) * o.count >= LEAST_TRIANGLES
      && !mat.positionNode && !mat.vertexNode && !mat.displacementMap && effectsOn(mat).every((e) => AS_IS.has(e) || e === 'sway');
  }
  /** Ends the running shader for what lies outside the view or behind something. */
  const onlyVisible = (centre, r) => {
    Loop({ start: int(0), end: int(6), type: 'int' }, ({ i }) => {
      const p = planes.element(i); If(dot(p.xyz, centre).add(p.w).lessThan(r.negate()), () => { Return(); });
    });
    If(covers.greaterThan(0), () => {
      const c = view.mul(vec4(centre, 1)).xyz.toVar(), d = c.z.negate().toVar(), front = d.sub(r).toVar(), back = d.add(r).toVar();
      If(front.greaterThan(near), () => {
        const a = c.xy.sub(r).toVar(), b = c.xy.add(r).toVar();
        const low = min(a.div(front), a.div(back)).mul(lens.xy).add(lens.zw), high = max(b.div(front), b.div(back)).mul(lens.xy).add(lens.zw);
        // in pixels of the small picture, one more on each side since its pixels only know their middle
        const left = low.x.mul(0.5).add(0.5).mul(cells.x).sub(1).clamp(0, cells.x.sub(1)).toVar(), right = high.x.mul(0.5).add(0.5).mul(cells.x).add(1).clamp(0, cells.x.sub(1)).toVar();
        const top = float(0.5).sub(high.y.mul(0.5)).mul(cells.y).sub(1).clamp(0, cells.y.sub(1)).toVar(), foot = float(0.5).sub(low.y.mul(0.5)).mul(cells.y).add(1).clamp(0, cells.y.sub(1)).toVar();
        const wide = max(right.sub(left), foot.sub(top)).toVar(), hidden = uint(0).toVar();
        for (let l = 0; l < LEVELS; l++) {
          const step = 4 ** (l + 1), fitsHere = wide.lessThanEqual(step * 3);
          If(l ? fitsHere.and(wide.greaterThan(step / 4 * 3)) : fitsHere, () => {
            const x0 = uint(floor(left.div(step))), x1 = uint(floor(right.div(step))), y0 = uint(floor(top.div(step))), y1 = uint(floor(foot.div(step)));
            const most = float(0).toVar();
            Loop({ start: y0, end: y1, type: 'uint', condition: '<=', name: 'y' }, { start: x0, end: x1, type: 'uint', condition: '<=', name: 'x' }, ({ x, y }) => {
              most.assign(max(most, farRead.element(uint(starts[l]).add(y.mul(size(WIDE, l))).add(x))));
            });
            If(front.greaterThan(most), () => { hidden.assign(1); });
          });
        }
        If(hidden.equal(1), () => { Return(); });
      });
    });
  };
  /** How far a surface there may be off without anyone seeing it, in metres. */
  const roomAt = (centre, r) => allow.mul(max(near, length(view.mul(vec4(centre, 1)).xyz).sub(r)));
  const longest = (w) => max(length(w.element(0).xyz), max(length(w.element(1).xyz), length(w.element(2).xyz)));
  const levelsOf = (o) => (levels && levels.right(o.material) ? levels.of(o.geometry) : null);

  function open(o) {
    const n = o.instanceMatrix.count, info = levelsOf(o);
    const all = new THREE.StorageBufferAttribute(o.instanceMatrix.array, 16);
    const colour = o.instanceColor, rgb = colour && new Float32Array(n * 4);
    const tints = colour && new THREE.StorageBufferAttribute(rgb, 4);
    const world = uniform(new THREE.Matrix4()), middle = uniform(new THREE.Vector4()), count = uniform(0, 'uint');
    // a draw for each level: the first, the last and some between
    let steps = [null];
    if (info) { steps = info.levels.slice(0, STEPS); if (info.levels.length > STEPS) steps[STEPS - 1] = info.levels.at(-1); if (free.length < steps.length) steps = [null]; }
    const parts = steps.map((step, k) => {
      const slot = free.pop(), kept = new THREE.StorageInstancedBufferAttribute(new Float32Array(n * 16), 16), keptTints = colour && new THREE.StorageInstancedBufferAttribute(new Float32Array(n * 4), 4);
      const geometry = new THREE.BufferGeometry();
      geometry.name = o.geometry.name; geometry.index = step ? info.twin.index : o.geometry.index; geometry.attributes = o.geometry.attributes; if (!step) geometry.drawRange = o.geometry.drawRange;
      geometry.boundingSphere = o.geometry.boundingSphere; geometry.setIndirect(args, slot * 20);
      const proxy = new THREE.InstancedMesh(geometry, o.material, 0);
      proxy.instanceMatrix = kept; proxy.instanceColor = keptTints; proxy.matrixAutoUpdate = proxy.matrixWorldAutoUpdate = false; proxy.name = o.name;
      if (!k) { proxy.onBeforeRender = (...a) => o.onBeforeRender(...a); proxy.onAfterRender = (...a) => o.onAfterRender(...a); }
      const lowest = step && uniform(k ? step.error : -1), highest = step && uniform(steps[k + 1]?.error ?? 1e30);
      return { slot, kept, keptTints, proxy, step, lowest, highest, test: choose({ slot, kept, keptTints, lowest, highest }) };
    });
    function choose({ slot, kept, keptTints, lowest, highest }) {
    const from = storage(all, 'mat4', n).toReadOnly(), to = storage(kept, 'mat4', n), fromTint = tints && storage(tints, 'vec4', n).toReadOnly(), toTint = tints && storage(keptTints, 'vec4', n);
    const draws = storage(args, 'uint', MOST * 5).toAtomic(), offset = uniform(slot * 5, 'uint');
    return Fn(() => {
      If(instanceIndex.greaterThanEqual(count), () => { Return(); });
      const one = from.element(instanceIndex).toVar(), whole = world.mul(one).toVar(), size = longest(whole).toVar();
      const centre = whole.mul(vec4(middle.xyz, 1)).xyz.toVar(), r = middle.w.mul(size).toVar();
      onlyVisible(centre, r);
      if (lowest) {
        const room = roomAt(centre, r).div(size).toVar();
        If(room.lessThan(lowest).or(room.greaterThanEqual(highest)), () => { Return(); });
      }
      const place = atomicAdd(draws.element(offset.add(1)), uint(1)).toVar();
      to.element(place).assign(one);
      if (tints) toTint.element(place).assign(fromTint.element(instanceIndex));
    })().compute(n).setName('Cull instances');
    }
    const r = { o, info, parts, proxies: parts.map((p) => p.proxy), all, tints, rgb, world, middle, count, matrixVersion: -1, colourVersion: -1, geometry: o.geometry, matrices: o.instanceMatrix, colour, changes: 0, since: frame, seen: frame };
    r.close = () => {
      records.delete(o); all.dispose?.(); tints?.dispose?.();
      for (const p of parts) { free.push(p.slot); p.test.dispose(); p.kept.dispose?.(); p.keptTints?.dispose?.(); p.proxy.dispose(); }
      o.removeEventListener('dispose', r.close); r.geometry.removeEventListener('dispose', r.close);
    };
    o.addEventListener('dispose', r.close); r.geometry.addEventListener('dispose', r.close);
    records.set(o, r);
    return r;
  }
  /** Numbers for the draws of a mesh; the card fills in how many instances. */
  function askFor(r, g) {
    const list = args.array, whole = g.index?.count ?? g.attributes.position.count, apart = r.info && !levels.off;
    for (const [k, p] of r.parts.entries()) {
      const b = p.slot * 5;
      list[b] = p.step ? p.step.count : Math.min(g.drawRange.count, whole - g.drawRange.start); list[b + 1] = 0; list[b + 2] = p.step ? p.step.start : g.drawRange.start; list[b + 3] = 0; list[b + 4] = 0;
      if (p.step) { p.highest.value = apart ? r.parts[k + 1]?.step.error ?? 1e30 : k ? -1 : 1e30; p.lowest.value = k ? p.step.error : -1; }
      args.addUpdateRange(b, 5);
    }
  }

  // ---- very large meshes, piece by piece ----
  const pieced = (o) => o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && !o.isBatchedMesh && !o.morphTargetInfluences?.length && o.frustumCulled && !o.userData.whole && levels.right(o.material)
    && !o.material.transparent && o.geometry?.attributes.position && (o.geometry.index ?? o.geometry.attributes.position).count / 3 >= LARGE_MESH;
  function split(o, info) {
    const { nodes, index } = info, slot = free.pop(), n = nodes.length, id = new Map(nodes.map((x, i) => [x, i]));
    const near4 = new Float32Array(n * 4), around = new Float32Array(n * 4), errors = new Float32Array(n * 4), ranges = new Uint32Array(n * 2), blocks = [];
    for (const [i, x] of nodes.entries()) {
      near4.set([...x.sphere.center.toArray(), x.sphere.radius], i * 4); around.set(x.parent ? [...x.parent.sphere.center.toArray(), x.parent.sphere.radius] : [0, 0, 0, 0], i * 4);
      errors.set([x.error, x.parent ? x.parent.error : 1e30, x.count, 0], i * 4); ranges.set([x.start, x.count], i * 2);
      for (let c = 0; c < x.count; c += BLOCK) blocks.push(id.get(x), c);
    }
    const buffer = (array, size, type) => { const a = new THREE.StorageBufferAttribute(array, size); bufs.push(a); return storage(a, type, array.length / size); }, bufs = [];
    const spheres = buffer(near4, 4, 'vec4').toReadOnly(), parents = buffer(around, 4, 'vec4').toReadOnly(), errs = buffer(errors, 4, 'vec4').toReadOnly(), range = buffer(ranges, 2, 'uvec2').toReadOnly();
    const source = buffer(index instanceof Uint32Array ? index : new Uint32Array(index), 1, 'uint').toReadOnly(), block = buffer(new Uint32Array(blocks), 2, 'uvec2').toReadOnly();
    const plan = buffer(new Uint32Array(n), 1, 'uint'), planned = storage(plan.value, 'uint', n).toReadOnly();
    const out = new THREE.StorageBufferAttribute(new Uint32Array(info.levels[0].count), 1); out.name = 'Pieces';
    renderer._attributes.update(out, 2); // made as an index, or the card would not take it for one
    const world = uniform(new THREE.Matrix4()), draws = storage(args, 'uint', MOST * 5).toAtomic(), offset = uniform(slot * 5, 'uint'), NONE = 0xffffffff;
    const pick = Fn(() => {
      plan.element(instanceIndex).assign(uint(NONE));
      const size = longest(world).toVar(), one = spheres.element(instanceIndex).toVar(), err = errs.element(instanceIndex).toVar();
      const centre = world.mul(vec4(one.xyz, 1)).xyz.toVar(), r = one.w.mul(size).toVar();
      If(err.x.mul(size).greaterThan(roomAt(centre, r)), () => { Return(); }); // too coarse: its parts are drawn
      If(err.y.lessThan(1e29), () => {
        const p = parents.element(instanceIndex).toVar();
        If(err.y.mul(size).lessThanEqual(roomAt(world.mul(vec4(p.xyz, 1)).xyz, p.w.mul(size))), () => { Return(); }); // what it is part of will do
      });
      onlyVisible(centre, r);
      plan.element(instanceIndex).assign(atomicAdd(draws.element(offset), uint(err.z)));
    })().compute(n).setName('Choose pieces');
    const to = storage(out, 'uint', out.count);
    const copy = Fn(() => {
      const b = block.element(instanceIndex.div(uint(BLOCK))).toVar(), start = planned.element(b.x).toVar(), at = b.y.add(instanceIndex.mod(uint(BLOCK))).toVar(), mine = range.element(b.x).toVar();
      If(start.equal(uint(NONE)).or(at.greaterThanEqual(mine.y)), () => { Return(); });
      to.element(start.add(at)).assign(source.element(mine.x.add(at)));
    })().compute(blocks.length / 2 * BLOCK).setName('Copy pieces');
    const g = o.geometry, geometry = new THREE.BufferGeometry();
    geometry.name = g.name; geometry.attributes = g.attributes; geometry.index = out; geometry.boundingSphere = g.boundingSphere; geometry.setIndirect(args, slot * 20);
    const r = { o, info, geometry: g, slot, world, jobs: [pick, copy], on: false, seen: frame, proxies: [Object.create(o, { geometry: { value: geometry } })] };
    r.close = () => {
      large.delete(o); free.push(slot); pick.dispose(); copy.dispose(); for (const a of bufs) a.dispose?.(); out.dispose?.();
      g.removeEventListener('dispose', r.close);
    };
    g.addEventListener('dispose', r.close);
    large.set(o, r);
  }

  const refused = new WeakMap(); // meshes whose instances move all the time

  const jobs = [];
  /** Before the main camera draws `scene`: which instances will it need? */
  function begin(scene, camera) {
    main = viewer = null;
    if (off) return;
    frame++; viewer = camera;
    if (frame % LOOK_EVERY === 1 || frame < 4) {
      let opened = 0;
      scene.traverseVisible((o) => {
        if (o.isInstancedMesh && !records.has(o) && !refused.has(o) && opened < 8 && free.length && fits(o)) { open(o); opened++; }
        else if (levels && !large.has(o) && opened < 8 && large.size < LARGE_MESHES && free.length && pieced(o)) { const info = levels.of(o.geometry); if (info) { split(o, info); opened++; } }
      });
    }
    if (!records.size && !large.size && frame - wanted > 60) { stats.meshes = stats.instances = stats.occluders = stats.large = 0; return; }
    args.clearUpdateRanges();
    m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(m, camera.coordinateSystem, camera.reversedDepth);
    jobs.length = 0; stats.meshes = stats.instances = stats.large = 0;
    for (let r of records.values()) {
      const { o } = r;
      r.on = false;
      if (r.flock) { if (frame - r.seen > 600) r.close(); continue; }
      if (o.geometry !== r.geometry || o.instanceMatrix !== r.matrices || o.instanceColor !== r.colour || !fits(o) || r.info?.state === 'gone') { r.close(); continue; }
      if (r.info !== levelsOf(o)) { r.close(); if (!free.length) continue; r = open(o); r.seen = frame; r.on = false; }
      if (!shown(o, scene)) { if (frame - r.seen > 600) r.close(); continue; }
      r.seen = frame;
      if (!o.boundingSphere) o.computeBoundingSphere();
      if (!frustum.intersectsObject(o)) continue;
      if (o.instanceMatrix.version !== r.matrixVersion) {
        if (r.matrixVersion >= 0 && ++r.changes > 20) {
          if (r.changes > (frame - r.since) / 4) { refused.set(o, true); r.close(); continue; }
          r.changes = 0; r.since = frame;
        }
        r.matrixVersion = o.instanceMatrix.version; r.all.needsUpdate = true;
      }
      if (r.tints && o.instanceColor.version !== r.colourVersion) {
        const c = o.instanceColor; r.colourVersion = c.version;
        for (let i = 0; i < c.count; i++) { r.rgb[i * 4] = c.getX(i); r.rgb[i * 4 + 1] = c.getY(i); r.rgb[i * 4 + 2] = c.getZ(i); r.rgb[i * 4 + 3] = 1; }
        r.tints.needsUpdate = true;
      }
      const g = o.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      r.world.value.copy(o.matrixWorld); r.count.value = o.count;
      const sways = effectsOn(o.material).includes('sway');
      r.middle.value.set(...g.boundingSphere.center.toArray(), g.boundingSphere.radius * (sways ? 1.6 : 1.02));
      askFor(r, g);
      for (const { proxy: p, step } of r.parts) {
        p.material = o.material; p.matrixWorld.copy(o.matrixWorld); p.count = o.count; p.receiveShadow = o.receiveShadow; p.castShadow = o.castShadow; p.renderOrder = o.renderOrder; p.layers.mask = o.layers.mask;
        if (!step) { p.geometry.drawRange = g.drawRange; p.geometry.index = g.index; } p.geometry.attributes = g.attributes; p.userData = o.userData;
      }
      for (const p of r.parts) jobs.push(p.test);
      stats.instances += o.count; r.on = true; stats.meshes++;
    }
    for (const r of large.values()) {
      const { o } = r; r.on = false;
      if (o.geometry !== r.geometry || r.info.state === 'gone' || levels.of(o.geometry) !== r.info || !pieced(o)) { r.close(); continue; }
      if (levels.off || !shown(o, scene)) { if (frame - r.seen > 600) r.close(); continue; }
      r.seen = frame;
      if (!frustum.intersectsObject(o)) continue;
      // from further away one level fits all of it, and choosing among pieces costs more than it saves
      const eye = camera.matrixWorld.elements, whole = r.info.twin.boundingSphere;
      at.copy(whole.center).applyMatrix4(o.matrixWorld);
      if (Math.hypot(at.x - eye[12], at.y - eye[13], at.z - eye[14]) > whole.radius * o.matrixWorld.getMaxScaleOnAxis() * NEAR_BY) continue;
      const b = r.slot * 5; args.array.set([0, 1, 0, 0, 0], b); args.addUpdateRange(b, 5);
      r.world.value.copy(o.matrixWorld); jobs.push(...r.jobs); r.on = true; stats.large++;
    }
    if (!jobs.length && frame - wanted > 60) return;
    frustum.planes.forEach((p, i) => planes.array[i].set(p.normal.x, p.normal.y, p.normal.z, p.constant));
    const e = camera.projectionMatrix.elements, high = Math.min(HIGH, Math.max(8, Math.round(WIDE * e[0] / e[5])));
    view.value.copy(camera.matrixWorldInverse); allow.value = levels?.allowed(camera) ?? 0; near.value = camera.near; lens.value.set(e[0], e[5], -e[8], -e[9]);
    const hides = camera.isPerspectiveCamera && occluders(scene, camera);
    covers.value = hides ? 1 : 0;
    if (hides) {
      if (target.height !== high) target.setSize(WIDE, high);
      cells.value.set(WIDE, high);
      const was = renderer.getRenderTarget(), auto = renderer.autoClear;
      renderer.autoClear = true; renderer.setRenderTarget(target);
      try { renderer.render(stage, camera); } finally { renderer.setRenderTarget(was); renderer.autoClear = auto; }
    }
    if (jobs.length) args.needsUpdate = true;
    if (hides || jobs.length) renderer.compute(hides ? [...down, ...jobs] : jobs);
    main = camera;
  }
  /** The same for equal things gathered while the camera draws (flock.js). */
  function pick(o) {
    const g = o.geometry, n = o.count;
    if (n < LEAST || triangles(g) * n < LEAST_TRIANGLES || !effectsOn(o.material).every((e) => AS_IS.has(e) || e === 'outline')) return null;
    const first = frame - wanted > 60;
    wanted = frame;
    if (first || !main) return null; // the picture of what hides is made from the next frame on
    let r = records.get(o);
    if (r && r.info !== levelsOf(o)) { r.close(); r = null; }
    if (!r) { if (!free.length) return null; r = open(o); r.flock = true; }
    if (r.seen === frame && r.on) return r.proxies;
    r.seen = frame; r.on = true;
    if (o.instanceMatrix.version !== r.matrixVersion) { r.matrixVersion = o.instanceMatrix.version; r.all.needsUpdate = true; }
    if (!g.boundingSphere) g.computeBoundingSphere();
    r.world.value.copy(o.matrixWorld); r.count.value = n; r.middle.value.set(...g.boundingSphere.center.toArray(), g.boundingSphere.radius * 1.1);
    args.clearUpdateRanges(); askFor(r, g); args.needsUpdate = true; // only its own numbers: the card has already filled in the others
    for (const { proxy } of r.parts) { proxy.count = n; proxy.receiveShadow = o.receiveShadow; proxy.castShadow = o.castShadow; }
    renderer.compute(r.parts.map((p) => p.test));
    return r.proxies;
  }
  const api = {
    stats, begin,
    end() { main = viewer = null; },
    set off(v) { off = v; }, get off() { return off; },
    /** What to draw in place of `object`, if the card has chosen among its instances for this camera. */
    instead(object, scene, camera) {
      if (viewer !== camera || scene.overrideMaterial) return null;
      if (!object.isInstancedMesh) { const r = main && large.get(object); return r?.on ? r.proxies : null; }
      if (object.userData.flock) return pick(object); // also when there was nothing to choose from until now
      if (!main) return null;
      const r = records.get(object); return r?.on ? r.proxies : null;
    },
    /** How many instances, or triangles of a large mesh, were drawn last, by mesh name; asks the card, so for tests and reports only. */
    async drawn() {
      const got = new Uint32Array(await renderer.getArrayBufferAsync(args));
      return Object.fromEntries([...[...records.values()].map((r) => [r.o.name || r.o.id, r.on ? [r.parts.reduce((n, p) => n + got[p.slot * 5 + 1], 0), r.o.count, ...(r.info ? [r.parts.map((p) => got[p.slot * 5 + 1])] : [])] : null]),
        ...[...large.values()].map((r) => [r.o.name || r.o.id, r.on ? [got[r.slot * 5] / 3, r.info.levels[0].count / 3] : null])]);
    },
    dispose() { for (const r of [...records.values(), ...large.values()]) r.close(); target.dispose(); for (const [, p] of paint) p.dispose(); for (const d of down) d.dispose(); },
  };
  return Object.defineProperty(stats, 'control', { value: api }).control; // for tests, and not copied along with the numbers
}
