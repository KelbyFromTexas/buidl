// Grass without end (WebGPU, for kit.meadow). The card decides each frame where tufts stand: on a grid around the
// camera, moved about by numbers that belong to the place, so they stay where they are when one comes back. Script only
// describes the land nearby: how high it is, and how far each spot is from a path, a house or water.
import * as TSL from 'three/tsl';

const { Fn, If, Return, uniform, storage, instanceIndex, atomicAdd, atomicStore, int, uint, float, ivec2, vec2, vec3, vec4, mat4, mix, smoothstep, max, sin, cos, fract } = TSL;
const GRID = 256, SLICE_MS = 1.5, MOVE = 16; // points of the description each way; script a frame for a new one; metres the camera moves before that
const MOST = 160_000; // places looked at

export function createMeadows({ THREE, renderer }) {
  const known = new Map(), view = new THREE.Matrix4(), frustum = new THREE.Frustum();
  const stats = { meadows: 0, places: 0, waiting: 0 };

  function grow(wish) {
    const { reach } = wish, spacing = Math.max(1 / Math.sqrt(wish.density), (2 * reach) / Math.floor(Math.sqrt(MOST))), side = Math.floor((2 * reach) / spacing), n = side * side;
    const span = 2 * (reach + MOVE * 1.5), cell = span / (GRID - 1);
    const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array(5), 5), kept = new THREE.StorageInstancedBufferAttribute(new Float32Array(n * 16), 16);
    const land = new THREE.StorageBufferAttribute(new Float32Array(GRID * GRID * 2), 2), next = new Float32Array(GRID * GRID * 2);
    const geometry = new THREE.BufferGeometry(), g = wish.geometry;
    geometry.name = 'meadow'; geometry.attributes = g.attributes; geometry.index = g.index; geometry.setIndirect(args);
    const mesh = new THREE.InstancedMesh(geometry, wish.material, 0);
    mesh.instanceMatrix = kept; mesh.count = n; mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.raycast = () => {}; mesh.name = 'Meadow'; mesh.userData.whole = true;
    mesh.visible = false;
    // everything on the card is counted from the middle of the description
    const eye = uniform(new THREE.Vector3()), corner = uniform(new THREE.Vector2(), 'ivec2'), middle = uniform(new THREE.Vector2(), 'ivec2'), planes = TSL.uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()));
    const share = uniform(1), size = uniform(wish.scale);
    const heights = storage(land, 'vec2', GRID * GRID).toReadOnly(), to = storage(kept, 'mat4', n), draws = storage(args, 'uint', 5).toAtomic();
    const begin = Fn(() => { atomicStore(draws.element(uint(1)), uint(0)); })().compute(1).setName('Meadow: begin');
    const chance = (p, k) => { // the same for a place, wherever the camera is
      const h = uint(p.x).mul(uint(0x85ebca6b)).bitXor(uint(p.y).mul(uint(0xc2b2ae35))).bitXor(uint(k * 7919 + wish.seed)).toVar();
      h.assign(h.bitXor(h.shiftRight(uint(16))).mul(uint(0x7feb352d))); h.assign(h.bitXor(h.shiftRight(uint(15))).mul(uint(0x846ca68b)));
      return float(h.bitXor(h.shiftRight(uint(16)))).div(4294967296);
    };
    const place = Fn(() => {
      const at = ivec2(int(instanceIndex.mod(uint(side))), int(instanceIndex.div(uint(side)))).add(corner).toVar();
      const from = vec2(at.sub(middle)).add(vec2(chance(at, 1), chance(at, 2))).mul(spacing).toVar();
      const away = from.sub(eye.xz).length().toVar(), far = away.div(reach).toVar();
      If(far.greaterThan(1), () => { Return(); });
      // fewer but wider with distance, and lower towards the end, so that no edge shows
      const keep = mix(1, 0.3, smoothstep(0.25, 0.9, far)).mul(share).toVar(), mine = chance(at, 3).toVar();
      If(mine.greaterThan(keep), () => { Return(); });
      const spot = from.add(span / 2).div(cell).toVar(), low = spot.floor().clamp(0, GRID - 2).toVar(), f = spot.sub(low).toVar();
      const read = (x, y) => heights.element(uint(low.x.add(x)).add(uint(low.y.add(y)).mul(uint(GRID))));
      const here = mix(mix(read(0, 0), read(1, 0), f.x), mix(read(0, 1), read(1, 1), f.x), f.y).toVar();
      If(here.y.lessThan(0), () => { Return(); });
      const tall = size.mul(chance(at, 4).mul(0.7).add(0.7)).mul(smoothstep(0, 0.25, keep.sub(mine))).mul(float(1).sub(smoothstep(0.8, 1, far))).mul(smoothstep(0, 0.4, here.y).mul(0.6).add(0.4)).toVar();
      const wide = tall.mul(mix(1, 1.7, smoothstep(0.25, 0.9, far))).toVar();
      const centre = vec3(from.x, here.x, from.y).toVar();
      for (let i = 0; i < 6; i++) { const p = planes.element(i); If(p.xyz.dot(centre).add(p.w).lessThan(max(wide, tall).mul(-0.8)), () => { Return(); }); }
      const a = chance(at, 5).mul(6.28318).toVar(), c = cos(a).mul(wide).toVar(), s = sin(a).mul(wide).toVar();
      const slot = atomicAdd(draws.element(uint(1)), uint(1));
      to.element(slot).assign(mat4(vec4(c, 0, s.negate(), 0), vec4(0, tall, 0, 0), vec4(s, 0, c, 0), vec4(centre.x, centre.y.sub(0.02), centre.z, 1)));
    })().compute(n).setName('Meadow: place');
    args.array.set([(g.index ?? g.attributes.position).count, 0, 0, 0, 0]);
    const box = { wish, mesh, n, spacing, side, next, at: null, job: null, version: -1 };
    wish.object.add(mesh);
    /** Describes the land around a place, some rows at a time. */
    box.describe = function* (mx, mz) {
      const X = mx * spacing, Z = mz * spacing, version = wish.version, clear = wish.clear(X, Z, span / 2);
      for (let j = 0; j < GRID; j++) {
        for (let i = 0; i < GRID; i++) {
          const x = X - span / 2 + i * cell, z = Z - span / 2 + j * cell, k = (j * GRID + i) * 2;
          next[k] = wish.height(x, z); next[k + 1] = clear(x, z);
        }
        yield;
      }
      land.array.set(next); land.needsUpdate = true;
      box.at = { mx, mz, X, Z }; box.version = version;
      middle.value.set(mx, mz); wish.from.value.set(X, Z);
      mesh.matrix.makeTranslation(X, 0, Z); mesh.matrixWorldNeedsUpdate = true; mesh.visible = true;
    };
    box.ask = (camera, tier) => {
      const { X, Z } = box.at, e = camera.matrixWorld.elements;
      eye.value.set(e[12] - X, e[13], e[14] - Z);
      corner.value.set(Math.round(e[12] / spacing) - (side >> 1), Math.round(e[14] / spacing) - (side >> 1));
      share.value = tier === 'low' ? 0.4 : tier === 'balanced' ? 0.7 : 1; size.value = wish.scale;
      // in 64 bits first, then counted from the middle
      frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), renderer.coordinateSystem);
      frustum.planes.forEach((p, i) => planes.array[i].set(p.normal.x, p.normal.y, p.normal.z, p.constant + p.normal.x * X + p.normal.z * Z));
      return [begin, place];
    };
    box.close = () => {
      known.delete(wish); mesh.removeFromParent(); begin.dispose(); place.dispose(); mesh.dispose(); args.dispose?.(); land.dispose?.(); kept.dispose?.();
    };
    known.set(wish, box);
    return box;
  }

  return {
    stats,
    /** Before the main picture. `sure`: the game is not running yet, so there is time to finish. */
    update(wishes, camera, tier, sure) {
      for (const [wish, box] of known) if (!wishes.includes(wish)) box.close();
      stats.meadows = wishes.length; stats.places = stats.waiting = 0;
      const jobs = [];
      let until = performance.now() + SLICE_MS;
      for (const wish of wishes) {
        wish.tick();
        const box = known.get(wish) ?? grow(wish), e = camera.matrixWorld.elements, mx = Math.round(e[12] / box.spacing), mz = Math.round(e[14] / box.spacing);
        const moved = !box.at || Math.hypot(e[12] - box.at.X, e[14] - box.at.Z) > MOVE;
        if (!box.job && (moved || box.version !== wish.version)) box.job = box.describe(mx, mz);
        while (box.job && (sure || !box.at || performance.now() < until)) if (box.job.next().done) box.job = null;
        if (box.job) stats.waiting++;
        stats.places += box.n;
        let shown = wish.object.visible;
        for (let o = wish.object.parent; o; o = o.parent) shown &&= o.visible;
        if (shown && box.at) jobs.push(...box.ask(camera, tier));
      }
      if (jobs.length) renderer.compute(jobs);
    },
    /** For tests: how many tufts were drawn last. */
    async drawn() { const out = []; for (const box of known.values()) out.push(new Uint32Array(await renderer.getArrayBufferAsync(box.mesh.geometry.indirect))[1]); return out; },
    dispose() { for (const box of [...known.values()]) box.close(); },
  };
}
