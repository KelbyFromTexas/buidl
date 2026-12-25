// Shadows for WebGPU. Loaded by webgpu.js only.
//
// The sun: three nested boxes around the viewer instead of one, each with its own map: sharp near by, coarse far away.
// They blend into each other at the edges. A map is drawn again only when something in its box changed.
//
// Lamps: spot lights with a shadow share one texture with a layer each, read by the light grid of lights.js, so a lamp
// that gets or loses its shadow does not change a shader.

import { Vector3, Matrix4, DirectionalLight, DirectionalLightNode, ShadowBaseNode, NodeUpdateType, Object3D, DepthTexture, RenderTarget,
  DataTexture, FloatType, RGBAFormat, LinearFilter, LessEqualCompare, RendererUtils } from 'three/webgpu';
import { Fn, If, Loop, abs, float, int, ivec2, vec2, vec3, vec4, max, min, mix, smoothstep, uniform, uniformArray, texture, textureLoad, shadow, renderGroup,
  shadowPositionWorld, positionWorld, normalWorld, screenCoordinate, interleavedGradientNoise, vogelDiskSample } from 'three/tsl';

/** half: metres from the middle to the edge; ahead: how far before the eye; depth: metres towards the sun; every: frames between looks */
const RINGS = [
  { half: 12, ahead: 9, depth: 70, every: 1, size: 1, step: 0.5 },
  { half: 36, ahead: 26, depth: 110, every: 2, size: 1, step: 3 },
  { half: 130, ahead: 80, depth: 260, every: 8, size: 0.5, step: 12 },
];
const BAKE = [{ half: 45, ahead: 0, depth: 110, every: 1, size: 0.5, step: 3 }]; // for probes.js: one map around the box
const OLDEST = 60; // a map that seems right is still drawn again after this many frames
const LAMPS = { layers: 8, size: 512, perFrame: 2 };
const SOFT = { spread: 0.035, widest: 0.3 }; // metres of blur per metre between the thing and its shadow
const ONE_MATERIAL = { light: {} }; // all maps are drawn with the same material, so with the same shaders

/** Three has one frame object for everything, and drawing a map leaves the light's camera in it for whatever is worked out next. */
function keeping(frame, work) {
  const { renderId, camera, scene, object, material } = frame;
  try { return work(); } finally { Object.assign(frame, { renderId, camera, scene, object, material }); }
}

// ---------------- what changed ----------------
const bits = new Float32Array(16), words = new Int32Array(bits.buffer);
const MOVES = new Set(['animal', 'crowd', 'wave', 'wind', 'sway', 'dissolve']);
const moves = (o, names) => (Array.isArray(o.material) ? o.material : [o.material]).some((m) => m?.gpu && (m.gpu.forming || m.gpu.effects.some((e) => names.has(e.name))));
const WALKS = new Set(['animal', 'crowd']);

/** Everything that casts a shadow, once a frame: where it is, how large, and a number that changes when it does. */
const looks = new WeakMap();
function castersOf(scene, frameId) {
  const look = looks.get(scene);
  if (look?.frameId === frameId) return look.list;
  const list = look?.list ?? []; list.length = 0;
  looks.set(scene, { frameId, list });
  scene.traverseVisible((o) => {
    if (!o.castShadow || !o.geometry) return;
    const e = o.matrixWorld.elements;
    bits.set(e);
    let sum = o.id;
    for (let i = 0; i < 16; i++) sum = Math.imul(sum ^ words[i], 16777619);
    sum = Math.imul(sum ^ o.geometry.id, 16777619) ^ ((o.geometry.attributes.position?.version ?? 0) * 31 + (o.instanceMatrix ? o.instanceMatrix.version * 7 + o.count : 0));
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    const ball = o.geometry.boundingSphere, everywhere = o.isInstancedMesh || o.isBatchedMesh || !o.frustumCulled;
    list.push({ x: e[12], y: e[13], z: e[14], sum, reach: everywhere ? Infinity : (ball.radius + ball.center.length()) * o.matrixWorld.getMaxScaleOnAxis(),
      walks: o.isSkinnedMesh === true || !!o.morphTargetInfluences?.length || moves(o, WALKS), sways: moves(o, MOVES) });
  });
  return list;
}

/** `sum` of what can be seen within `radius` of `at`; `alive`: something there moves in a way only the graphics card knows. */
function lookAround(scene, frameId, at, radius, small) {
  let sum = 0, alive = false;
  for (const c of castersOf(scene, frameId)) {
    const far = radius + c.reach;
    if ((c.x - at.x) ** 2 + (c.y - at.y) ** 2 + (c.z - at.z) ** 2 > far * far) continue;
    sum = (sum + c.sum) | 0;
    if (c.walks || (small && c.sways)) alive = true;
  }
  return { sum, alive };
}

// ---------------- the sun ----------------
/** The further a thing is from its shadow, the softer the edge. `soft` 0 falls back to a small even blur. */
const softEdge = (soft, texel, depth) => Fn(({ depthTexture, shadowCoord, shadow: s }) => {
  const size = uniform(s.mapSize).setGroup(renderGroup), noise = interleavedGradientNoise(screenCoordinate.xy).mul(Math.PI * 2);
  const blur = float(1.2).toVar();
  If(soft.greaterThan(0), () => {
    const wide = float(SOFT.widest).div(texel), sum = float(0).toVar(), hits = float(0).toVar();
    Loop(8, ({ i }) => {
      const at = shadowCoord.xy.mul(size).add(vogelDiskSample(int(i), 8, noise).mul(wide)).clamp(vec2(0), size.sub(1));
      const found = textureLoad(depthTexture, ivec2(at)).x;
      If(found.lessThan(shadowCoord.z), () => { sum.addAssign(shadowCoord.z.sub(found)); hits.addAssign(1); });
    });
    If(hits.greaterThan(0), () => { blur.assign(max(1.2, min(wide, sum.div(hits).mul(depth).mul(SOFT.spread).div(texel)))); });
  });
  const lit = float(0).toVar(), count = 12;
  Loop(count, ({ i }) => {
    lit.addAssign(texture(depthTexture, shadowCoord.xy.add(vogelDiskSample(int(i), count, noise).mul(blur).div(size))).compare(shadowCoord.z));
  });
  return lit.div(count);
});

class RingLight extends Object3D { constructor() { super(); this.target = new Object3D(); this.castShadow = true; } }

const acrossOf = (light, ring) => { const n = Math.max(256, Math.round(light.shadow.mapSize.x * ring.size)); return [n, n]; };

class SunShadowNode extends ShadowBaseNode {
  static get type() { return 'SunShadowNode'; }
  constructor(light, stats) {
    super(light);
    this.stats = stats;
    if (!stats.around) stats.sun = { light, rings: null };
    this.soft = uniform(0).setGroup(renderGroup);
    this.rings = (stats.around ? BAKE : RINGS).map((ring) => {
      const lamp = new RingLight(), s = lamp.shadow = light.shadow.clone(), far = ring.depth + ring.half * 2.5;
      s.autoUpdate = false; s.shadowNode = null;
      Object.assign(s.camera, { left: -ring.half, right: ring.half, top: ring.half, bottom: -ring.half, near: 0.5, far });
      const texel = uniform(1).setGroup(renderGroup);
      if (ring.every < 8) s.filterNode = softEdge(this.soft, texel, far - 0.5);
      s.mapSize.set(...acrossOf(light, ring));
      const node = shadow(lamp, s);
      node.updateBeforeType = NodeUpdateType.NONE; // drawn by updateBefore below: all maps at once, before anything looks at one
      node.getShadowMaterial = () => ShadowBaseNode.prototype.getShadowMaterial.call(ONE_MATERIAL);
      return { ...ring, lamp, shadow: s, node, texel, far, at: new Vector3(), way: new Vector3(), sum: null, drawn: -Infinity, inside: uniform(new Matrix4()).setGroup(renderGroup) };
    });
    if (!stats.around) stats.sun.rings = this.rings;
    this.count = 0; this.frameId = -1;
  }
  build(builder) { builder.addSequentialNode(this); return super.build(builder); }

  setup() {
    return Fn((builder) => {
      this.setupShadowPosition(builder);
      const lit = float(1).toVar('sunLit'), left = float(1).toVar('sunLeft');
      for (const ring of this.rings) {
        If(left.greaterThan(0), () => {
          const at = ring.inside.mul(vec4(shadowPositionWorld, 1)).xy.sub(0.5).abs().mul(2), edge = max(at.x, at.y);
          const share = float(1).sub(smoothstep(0.85, 0.97, edge)).toVar();
          If(share.greaterThan(0), () => {
            lit.subAssign(float(1).sub(ring.node).mul(share).mul(left));
            left.mulAssign(share.oneMinus());
          });
        });
      }
      return lit;
    })();
  }

  updateBefore(frame) {
    const { renderer, camera, scene, frameId } = frame;
    if (renderer._precompilationState || !renderer.shadowMap.enabled || frameId === this.frameId || !this.rings[0].node.shadowMap) return;
    this.frameId = frameId;
    const n = this.count++, { light } = this, size = light.shadow.mapSize.x;
    this.soft.value = size >= 2048 ? 1 : 0;
    toSun.setFromMatrixPosition(light.matrixWorld).sub(v.setFromMatrixPosition(light.target.matrixWorld)).normalize();
    right.set(0, 1, 0); if (Math.abs(toSun.y) > 0.99) right.set(0, 0, 1);
    right.cross(toSun).normalize(); up.crossVectors(toSun, right);
    if (this.stats.around) { eye.copy(this.stats.around); ahead.set(0, 0, 0); } else { eye.setFromMatrixPosition(camera.matrixWorld); camera.getWorldDirection(ahead); }
    for (const [i, ring] of this.rings.entries()) {
      // Three renews every link to a shadow map in the frame in which the sun's map gets another size, so all maps follow at once
      const s = ring.shadow, [across] = acrossOf(light, ring), texel = (ring.half * 2) / across;
      const first = ring.sum === null || s.mapSize.x !== across;
      if (!first && (n + i) % ring.every) continue;
      // whole texels in the plane of the map, so that standing shadows do not crawl when the viewer moves
      v.copy(eye).addScaledVector(ahead, ring.ahead);
      const step = Math.max(1, Math.round(ring.step / texel)) * texel;
      const x = Math.round(v.dot(right) / step) * step, y = Math.round(v.dot(up) / step) * step, z = Math.round(v.dot(toSun) / 2) * 2;
      v.set(0, 0, 0).addScaledVector(right, x).addScaledVector(up, y).addScaledVector(toSun, z);
      // a thing outside the box can throw its shadow into it, but only from the side of the sun
      const { sum, alive } = lookAround(scene, frameId, middle.copy(v).addScaledVector(toSun, ring.depth / 2), ring.half * 1.5 + ring.depth / 2, i === 0);
      const moved = first || !v.equals(ring.at) || !ring.way.equals(toSun);
      if (!moved && !alive && sum === ring.sum && n - ring.drawn < OLDEST) { this.stats.kept++; continue; }
      ring.at.copy(v); ring.way.copy(toSun); ring.sum = sum; ring.drawn = n;
      ring.texel.value = texel; s.mapSize.set(across, across);
      s.normalBias = texel * 1.6; s.bias = -(texel * 1.2) / ring.far;
      s.intensity = light.shadow.intensity;
      ring.lamp.target.position.copy(v); ring.lamp.position.copy(v).addScaledVector(toSun, ring.depth);
      ring.lamp.updateMatrixWorld(); ring.lamp.target.updateMatrixWorld();
      const missing = this.stats.missing();
      keeping(frame, () => ring.node.updateShadow(frame)); ring.inside.value.copy(s.matrix);
      if (this.stats.missing() !== missing) ring.drawn = -Infinity; // a new thing was not ready to be drawn: once more, soon
      s.needsUpdate = false; this.stats.drawn++;
    }
  }
  dispose() { for (const ring of this.rings) { ring.node.dispose(); ring.shadow.dispose(); } super.dispose(); }
}
const toSun = new Vector3(), right = new Vector3(), up = new Vector3(), eye = new Vector3(), ahead = new Vector3(), v = new Vector3(), middle = new Vector3();

/** From here on the sun of `kit.sky` gets the three boxes; a game's own light keeps the one box the game gave it. */
export function sunShadows() {
  const stats = { drawn: 0, kept: 0, lamps: 0 };
  for (const k of ['sun', 'atlas']) Object.defineProperty(stats, k, { value: null, writable: true }); // for air.js
  Object.defineProperty(stats, 'missing', { value: () => 0, writable: true }); // how many things have been left out so far, see webgpu.js
  Object.defineProperty(stats, 'around', { value: null, writable: true }); // the middle of a box that is being baked
  class SunLightNode extends DirectionalLightNode {
    static get type() { return 'SunLightNode'; }
    setupShadowNode() { return this.light.userData.graphicsShadow ? new SunShadowNode(this.light, stats) : super.setupShadowNode(); }
  }
  DirectionalLight.registerNode(SunLightNode);
  return stats;
}

// ---------------- lamps ----------------
export class LampShadows {
  constructor(most, stats) {
    const { layers, size } = LAMPS;
    this.stats = stats; stats.atlas = this; this.slots = new Array(layers).fill(null); this.known = new WeakMap();
    this.depth = new DepthTexture(size, size, undefined, undefined, undefined, undefined, LinearFilter, LinearFilter, undefined, undefined, layers);
    this.depth.compareFunction = LessEqualCompare; this.depth.name = 'Lamp shadows';
    this.target = new RenderTarget(size, size, { count: 0, depth: layers, useArrayDepthTexture: true });
    this.target.depthTexture = this.depth;
    this.matrices = this.slots.map(() => new Matrix4());
    this.matrixNode = uniformArray(this.matrices, 'mat4').setGroup(renderGroup);
    this.table = new DataTexture(new Float32Array(most * 4), most, 1, RGBAFormat, FloatType); // slot or -1, normal offset per metre, bias, strength
    this.helper = new ShadowBaseNode(ONE_MATERIAL.light, null);
  }
  /** Which lamps get a layer: the nearest. One that has a layer keeps it while it is among them. */
  choose(lights, camera) {
    eye.setFromMatrixPosition(camera.matrixWorld);
    const near = lights.filter((l) => l.castShadow).map((l) => [l, v.setFromMatrixPosition(l.matrixWorld).distanceToSquared(eye)])
      .sort((a, b) => a[1] - b[1] || a[0].id - b[0].id).slice(0, this.slots.length).map((x) => x[0]);
    for (const [i, l] of this.slots.entries()) if (l && !near.includes(l)) this.slots[i] = null;
    for (const l of near) if (!this.slots.includes(l)) { const i = this.slots.indexOf(null); this.slots[i] = l; this.known.delete(l); }
    this.stats.lamps = near.length;
  }
  /** One row of the table for each light, in the order the grid has them. */
  write(lights, order, count) {
    const data = this.table.image.data;
    for (let i = 0; i < count; i++) {
      const light = lights[order[i]], slot = light.castShadow ? this.slots.indexOf(light) : -1;
      data[i * 4] = slot;
      if (slot < 0) continue;
      data[i * 4 + 1] = Math.max(light.shadow.normalBias / 10, (Math.tan(Math.min(1.5, light.angle)) * 4) / LAMPS.size);
      data[i * 4 + 2] = light.shadow.bias; data[i * 4 + 3] = light.shadow.intensity;
    }
    this.table.needsUpdate = true;
  }
  render(frame) {
    const { renderer, scene, frameId } = frame;
    if (renderer._precompilationState || !renderer.shadowMap.enabled) return;
    let left = LAMPS.perFrame;
    for (let k = 0; k < this.slots.length; k++) {
      const slot = (k + frameId) % this.slots.length, light = this.slots[slot];
      if (!light) continue;
      const was = this.known.get(light), reach = light.distance || 30;
      v.setFromMatrixPosition(light.matrixWorld); middle.setFromMatrixPosition(light.target.matrixWorld);
      const place = `${v.x} ${v.y} ${v.z} ${middle.x} ${middle.y} ${middle.z} ${light.angle} ${reach}`;
      const { sum, alive } = lookAround(scene, frameId, v, reach, true);
      if (was && was.place === place && was.sum === sum && !alive && frameId - was.frameId < OLDEST) continue;
      if (was && left <= 0) continue; // it shows what it saw a frame ago; a new one cannot wait
      left--;
      const missing = this.stats.missing();
      keeping(frame, () => this.draw(renderer, scene, frame.camera, light, slot));
      // without a new thing that was not ready to be drawn, the map is only good for this frame
      this.known.set(light, { place, sum, frameId: this.stats.missing() === missing ? frameId : -Infinity });
      this.stats.drawn++;
    }
  }
  draw(renderer, scene, camera, light, slot) {
    const s = light.shadow, own = renderer.getRenderObjectFunction(), mask = s.camera.layers.mask, auto = scene.matrixWorldAutoUpdate;
    if (s.camera.coordinateSystem !== renderer.coordinateSystem) { s.camera.coordinateSystem = renderer.coordinateSystem; s.camera.updateProjectionMatrix(); }
    s.updateMatrices(light); this.matrices[slot].copy(s.matrix);
    saved = RendererUtils.resetRendererAndSceneState(renderer, scene, saved);
    try {
      scene.overrideMaterial = this.helper.getShadowMaterial();
      renderer.setRenderObjectFunction(this.helper.getShadowRenderObjectFunction(renderer, s));
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(this.target, slot);
      scene.matrixWorldAutoUpdate = false; s.camera.layers.mask = camera.layers.mask;
      renderer.render(scene, s.camera);
    } finally {
      s.camera.layers.mask = mask; scene.matrixWorldAutoUpdate = auto;
      renderer.setRenderObjectFunction(own); RendererUtils.restoreRendererAndSceneState(renderer, scene, saved);
    }
  }
  /** 0 in the shadow of light number `index` of the grid, 1 outside it. */
  lit(index, distance) {
    return Fn(() => {
      const row = textureLoad(this.table, ivec2(int(index), 0)).toVar(), lit = float(1).toVar();
      If(row.x.greaterThanEqual(0), () => {
        const slot = int(row.x), at = this.matrixNode.element(slot).mul(vec4(positionWorld.add(normalWorld.mul(row.y).mul(distance)), 1)).toVar();
        const p = vec3(at.x.div(at.w), at.y.div(at.w).oneMinus(), at.z.div(at.w).add(row.z)).toVar(), edge = abs(p.xy.sub(0.5));
        If(max(edge.x, edge.y).lessThan(0.5).and(p.z.lessThan(1)).and(at.w.greaterThan(0)), () => {
          const noise = interleavedGradientNoise(screenCoordinate.xy).mul(Math.PI * 2), sum = float(0).toVar();
          Loop(5, ({ i }) => { sum.addAssign(texture(this.depth, p.xy.add(vogelDiskSample(int(i), 5, noise).mul(1.6 / LAMPS.size))).depth(slot).compare(p.z)); });
          lit.assign(mix(1, sum.div(5), row.w));
        });
      });
      return lit;
    })();
  }
  dispose() { this.target.dispose(); this.depth.dispose(); this.table.dispose(); }
}
let saved;
