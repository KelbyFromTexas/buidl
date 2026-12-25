// Land beyond the chunks of a large world (WebGPU, for largeWorld.build({ horizon })). Rings of coarser and coarser grids
// around the camera, worked out by the card with the numbers large-world.js uses, so a far hill is the hill one arrives
// at. To look at only: ground, collision and what a game asks for are never read from here.
import * as TSL from 'three/tsl';

const { Fn, uniform, storage, instanceIndex, int, uint, float, ivec2, vec3, vec4, mix, max, length, abs, clamp } = TSL;
const CELLS = 64, FIRST = 64, SIDE = CELLS + 1; // cells of a ring each way; metres of a cell of the first ring

/** Heights as in large-world.js, for whole metres. */
export function landOnCard({ seed, relief, baseHeight, origin }) {
  const hash = (x, z, s) => {
    const h = uint(x).add(uint(0x9e3779b9)).mul(uint(0x85ebca6b)).bitXor(uint(z).add(uint(0x79b9)).mul(uint(0xc2b2ae35))).bitXor(uint(s >>> 0)).toVar();
    h.assign(h.bitXor(h.shiftRight(uint(16))).mul(uint(0x7feb352d))); h.assign(h.bitXor(h.shiftRight(uint(15))).mul(uint(0x846ca68b)));
    return float(h.bitXor(h.shiftRight(uint(16)))).div(4294967296);
  };
  const smooth = (t) => t.mul(t).mul(float(3).sub(t.mul(2)));
  const noise = (p, s, k) => {
    const u = float(p.x).div(s).toVar(), v = float(p.y).div(s).toVar(), i = int(u.floor()).toVar(), j = int(v.floor()).toVar(), a = smooth(u.fract()).toVar(), b = smooth(v.fract()).toVar();
    const at = (x, z) => hash(i.add(x), j.add(z), k);
    return mix(mix(at(0, 0), at(1, 0), a), mix(at(0, 1), at(1, 1), a), b).toVar();
  };
  const height = Fn(([p]) => {
    if (relief === 0) return float(baseHeight);
    const region = noise(p, 4608, seed ^ 0x2994), hill = noise(p, 1024, seed ^ 0x7359), ridge = float(1).sub(abs(noise(p, 2048, seed ^ 0x1211).mul(2).sub(1)));
    const slopes = noise(p, 256, seed ^ 0xaff1), folds = noise(p, 64, seed ^ 0x99df);
    const raw = region.mul(44).add(hill.mul(58)).add(ridge.mul(region).mul(88)).add(slopes.mul(12)).add(folds.mul(2.5)).mul(relief).add(baseHeight);
    return mix(float(origin), raw, smooth(clamp(length(vec3(float(p.x), float(p.y), 0)).sub(16).div(64), 0, 1)));
  });
  const moisture = (p) => noise(p, 1024, seed ^ 0x46a9).mul(0.68).add(noise(p, 256, seed ^ 0x3071).mul(0.32));
  return { noise, height, moisture };
}

export function createHorizon({ THREE, renderer, describe }) {
  let now = null;
  const stats = { rings: 0, made: 0 };

  function open(wish) {
    const { bounds: b, seed } = wish, land = landOnCard(wish), rings = [], indices = [];
    for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) { const a = j * SIDE + i; indices.push(a, a + SIDE, a + 1, a + 1, a + SIDE, a + SIDE + 1); }
    const index = new THREE.BufferAttribute(new Uint16Array(indices), 1), group = new THREE.Group();
    group.name = 'Horizon';
    const colour = (c) => vec3(c.r, c.g, c.b), { palette: { dry, grass, dark, rock } } = wish;
    for (let step = FIRST; rings.length < 4 && (rings.length === 0 || rings.at(-1).half < wish.reach); step *= 2) {
      const n = SIDE * SIDE, make = () => new THREE.StorageBufferAttribute(new Float32Array(n * 4), 4), position = make(), normal = make(), color = make();
      const centre = uniform(new THREE.Vector2(), 'ivec2'), P = storage(position, 'vec4', n), N = storage(normal, 'vec4', n), C = storage(color, 'vec4', n);
      const work = Fn(() => {
        const cell = ivec2(int(instanceIndex.mod(uint(SIDE))), int(instanceIndex.div(uint(SIDE)))).sub(CELLS / 2).mul(step).toVar();
        const p = cell.add(centre).clamp(ivec2(b.minX, b.minZ), ivec2(b.maxX, b.maxZ)).toVar(), y = land.height(p).toVar();
        const dx = land.height(p.add(ivec2(step, 0))).sub(land.height(p.sub(ivec2(step, 0)))).div(2 * step).toVar(), dz = land.height(p.add(ivec2(0, step))).sub(land.height(p.sub(ivec2(0, step)))).div(2 * step).toVar();
        const m = land.moisture(p).toVar(), slope = clamp(length(vec3(dx, dz, 0)).sub(0.18).div(0.75), 0, 1), stone = clamp(y.sub(110).div(90), 0, 1).mul(0.3).add(slope.mul(0.65));
        const tint = mix(mix(mix(colour(dry), colour(grass), clamp(m.mul(1.65).sub(0.21), 0, 1)), colour(dark), clamp(m.sub(0.56).mul(1.75), 0, 0.62)), colour(rock), stone).mul(land.noise(p, 128, seed ^ 0x9301).mul(0.2).add(0.9));
        P.element(instanceIndex).assign(vec4(float(p.x.sub(centre.x)), y, float(p.y.sub(centre.y)), 1));
        N.element(instanceIndex).assign(vec4(vec3(dx.negate(), 1, dz.negate()).normalize(), 0));
        C.element(instanceIndex).assign(vec4(tint, 1));
      })().compute(n).setName('Horizon');
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', position); geometry.setAttribute('normal', normal); geometry.setAttribute('color', color); geometry.setIndex(index);
      const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }), hole = { value: new THREE.Vector4() };
      describe(material, 'hole', { hole, step: { value: step } });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'Horizon'; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.raycast = () => {}; mesh.userData.whole = true;
      group.add(mesh); rings.push({ step, half: step * CELLS / 2, centre, work, mesh, material, geometry, hole, x: NaN, z: NaN });
    }
    wish.root.add(group);
    return { wish, group, rings, far: null, seen: null };
  }
  function close() {
    const { rings, group, far, camera } = now;
    for (const r of rings) { r.work.dispose(); r.geometry.dispose(); r.material.dispose(); }
    group.removeFromParent();
    if (far !== null && camera.far === now.set) { camera.far = far; camera.updateProjectionMatrix(); }
    now = null; stats.rings = 0;
  }
  return {
    stats,
    /** Before the main picture. */
    update(wish, camera) {
      if (now && now.wish !== wish) close();
      if (!wish) return;
      now ??= open(wish);
      if (now.far === null && camera.isPerspectiveCamera) { now.far = camera.far; now.camera = camera; now.set = camera.far = Math.max(camera.far, wish.reach * 1.5); camera.updateProjectionMatrix(); }
      const e = camera.matrixWorld.elements, jobs = [];
      let inner = wish.near();
      for (const r of now.rings) {
        const grid = r.step * 2, x = Math.round(e[12] / grid) * grid, z = Math.round(e[14] / grid) * grid;
        if (x !== r.x || z !== r.z) { r.x = x; r.z = z; r.centre.value.set(x, z); r.mesh.matrix.makeTranslation(x, 0, z); r.mesh.matrixWorldNeedsUpdate = true; jobs.push(r.work); }
        // what is nearer is drawn by something finer; a little is drawn twice, so that no gap shows
        if (inner) r.hole.value.set(inner[0] - x, inner[1] - z, inner[2] - x, inner[3] - z); else r.hole.value.set(1e7, 1e7, -1e7, -1e7);
        const edge = r.half - r.step;
        inner = [x - edge, z - edge, x + edge, z + edge];
      }
      stats.rings = now.rings.length; stats.made += jobs.length;
      if (jobs.length) renderer.compute(jobs);
    },
    /** For tests: what the card made of one ring. */
    async read(k) { const r = now.rings[k]; return { x: r.x, z: r.z, positions: [...new Float32Array(await renderer.getArrayBufferAsync(r.geometry.attributes.position))] }; },
    dispose() { if (now) close(); },
  };
}
