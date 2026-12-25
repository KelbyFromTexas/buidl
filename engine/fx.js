// Rendering extras on world.fx: water, emitters, lights, level of detail, instancing, pixel
// sprites and tile maps. No DOM and no files, so everything also builds headless.

import { describe } from './materials.js';
import { createParticleFx } from './particle-fx.js';
import { createWaterEffects } from './water-effects.js';
import { createShallowWater } from './shallow-water.js';
import { createRoomSmoke } from './room-smoke.js';
const MAX_INSTANCES = 4000;

export function createFx(world) {
  world.lightProbes = [];
  world.meadows = []; // grass the card places, see kit.meadow
  world.horizon = null; // far land, see largeWorld.build({ horizon })
  const { THREE } = world;
  const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const vec = (at = [0, 0, 0]) => (Array.isArray(at) ? new THREE.Vector3(...at) : at.clone());

  const surfaces = new Set();
  const waterEffects = createWaterEffects(world);
  const shallowWater = createShallowWater(world);
  const roomSmoke = createRoomSmoke(world);

  const waterTime = { get value() { return world.graphics?.reducedMotion ? 0 : world.time; } };
  /**
   * The waves run on the graphics card. `realistic` adds small ripples, a glossy surface and the sky's colour where the
   * water is seen at a low angle; each can also be set by itself.
   */
  function water({ at = [0, 0, 0], size = 40, color = 0x35b6e8, wave = 0.18, opacity = 0.82, realistic = false,
    ripples = realistic ? 0.8 : 0, mirror = realistic ? 0.85 : 0, sky, surfaceEffects = false } = {}) {
    const edges = world.graphics?.tier === 'low' ? 24 : 48;
    const geometry = new THREE.PlaneGeometry(size, size, edges, edges).rotateX(-Math.PI / 2);
    const material = realistic ? new THREE.MeshStandardMaterial({ color, transparent: true, opacity, roughness: 0.12, metalness: 0 })
      : new THREE.MeshPhongMaterial({ color, transparent: true, opacity, shininess: 90, specular: 0x91b1bd });
    // Same colours as usual, but leaves 0 in the alpha of the picture, which mirror.js takes for water.
    if (THREE.WebGPURenderer) Object.assign(material, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.ZeroFactor });
    const over = world.skyMesh?.material.uniforms;
    const above = sky !== undefined || !over ? new THREE.Color(sky ?? 0xa9cde8) : over.horizon.value.clone().lerp(over.top.value, 0.4);
    describe(material, 'water', { wave: { value: num(wave, 0.18) }, time: waterTime, ripples: { value: num(ripples, 0) }, mirror: { value: num(mirror, 0) }, sky: { value: above } });
    const mesh = new THREE.Mesh(geometry, material);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), size * Math.SQRT1_2 + Math.abs(num(wave, 0.18)));
    mesh.position.copy(vec(at)); mesh.receiveShadow = true;
    world.add(mesh);
    const follow = surfaceEffects && world.me ? waterEffects.track(world.me, { level: () => mesh.position.y, contains: (x,z) => Math.abs(x-mesh.position.x)<=size/2 && Math.abs(z-mesh.position.z)<=size/2 }) : null;
    const stop = () => {
      if (!surfaces.delete(stop)) return;
      follow?.stop();
      world.remove(mesh); geometry.dispose(); mesh.material.dispose();
    };
    surfaces.add(stop);
    return Object.assign(mesh, { stop });
  }

  const { emitter, impact, trail, dispose: disposeParticles } = createParticleFx(world, vec);

  function light({ at = [0, 3, 0], color = 0xffd9a0, intensity = 30, range = 20, kind = 'point', target = [0, 0, 0] } = {}) {
    const l = kind === 'spot' ? new THREE.SpotLight(color, intensity, range, Math.PI / 6, 0.4) : new THREE.PointLight(color, intensity, range);
    l.position.copy(vec(at));
    if (kind === 'spot') { l.target.position.copy(vec(target)); world.add(l.target); }
    return world.add(l);
  }

  /** levels: [[distance, object3d], ...], nearest first. */
  function lod(levels, { at = [0, 0, 0] } = {}) {
    const node = new THREE.LOD();
    for (const [distance, object] of levels) node.addLevel(object, distance);
    node.position.copy(vec(at));
    return world.add(node);
  }

  /** Many copies of one mesh in a single draw call. place(i) -> { at, rot?, scale? } */
  function instances(geometry, material, count, place) {
    const n = Math.min(MAX_INSTANCES, Math.max(0, Math.floor(count)));
    const mesh = new THREE.InstancedMesh(geometry, material, n);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const p = place(i);
      dummy.position.copy(vec(p.at));
      dummy.rotation.set(0, p.rot ?? 0, 0);
      dummy.scale.setScalar(p.scale ?? 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.castShadow = true;
    return world.add(mesh);
  }

  /** Pixel art from strings: each character is a key of palette; anything else is clear. */
  function pixelTexture(rows, palette) {
    const h = Math.min(128, rows.length), w = Math.min(128, Math.max(...rows.map((r) => r.length)));
    const data = new Uint8Array(w * h * 4);
    const color = new THREE.Color();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const key = rows[y][x];
      if (key === undefined || !Object.hasOwn(palette, key)) continue;
      const hex = color.set(palette[key]).getHex(THREE.SRGBColorSpace);
      data.set([hex >> 16, (hex >> 8) & 255, hex & 255, 255], ((h - 1 - y) * w + x) * 4);
    }
    const texture = new THREE.DataTexture(data, w, h);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = texture.minFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
    return texture;
  }

  /** A flat picture that faces the camera. Pass several frames for animation. */
  function sprite(frames, palette, { at = [0, 0, 0], height = 1.5, fps = 6 } = {}) {
    const list = Array.isArray(frames[0]) ? frames : [frames];
    const textures = list.map((rows) => pixelTexture(rows, palette));
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures[0], alphaTest: 0.5 }));
    s.center.set(0.5, 0);
    s.scale.set((height * textures[0].image.width) / textures[0].image.height, height, 1);
    s.position.copy(vec(at));
    let cancel = () => {};
    let stopped = false;
    if (textures.length > 1) cancel = world.every(1 / fps, () => { s.material.map = textures[Math.floor(world.time * fps) % textures.length]; });
    world.add(s);
    return Object.assign(s, { stop: () => {
      if (stopped) return;
      stopped = true;
      cancel();
      world.remove(s);
      for (const texture of textures) texture.dispose();
      s.material.dispose();
    } });
  }

  /** A level from strings. legend: { '#': { color, height, solid } }; other characters are empty. */
  function tilemap(rows, legend, { at = [0, 0, 0], tile = 2 } = {}) {
    const origin = vec(at);
    const group = new THREE.Group();
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cells = new Map();
    rows.forEach((row, z) => [...row].forEach((key, x) => {
      if (!Object.hasOwn(legend, key)) return;
      (cells.get(key) ?? cells.set(key, []).get(key)).push([x, z]);
    }));
    for (const [key, list] of cells) {
      const { color = 0x888888, height = tile, solid = true } = legend[key];
      const mesh = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial({ color }), Math.min(MAX_INSTANCES, list.length));
      const dummy = new THREE.Object3D();
      list.slice(0, mesh.count).forEach(([x, z], i) => {
        dummy.position.set(origin.x + x * tile, origin.y + height / 2, origin.z + z * tile);
        dummy.scale.set(tile, height, tile);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        if (solid) {
          const wall = new THREE.Mesh(box);
          wall.position.copy(dummy.position);
          wall.scale.copy(dummy.scale);
          wall.visible = false;
          group.add(wall);
          world.addSolid(wall);
        }
      });
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    return world.add(group);
  }

  return { water, waterEffects, shallowWater, roomSmoke, emitter, impact, trail, light, lod, instances, pixelTexture, sprite, tilemap,
    dispose() { waterEffects.dispose(); shallowWater.dispose(); roomSmoke.dispose(); disposeParticles(); for (const stop of surfaces) stop(); world.lightProbes.length=0; },
    /** Bounced light for a box of the world, WebGPU only. Call it in setup, after the lamps and walls are there. */
    probes({ at = [0, 1.5, 0], size = [12, 3, 12], spacing = 2, strength = 1 } = {}) {
      if (world.lightProbes.length >= 4) throw new RangeError('At most 4 boxes of light probes');
      const three = (v, or, low, high) => or.map((d, i) => Math.min(high, Math.max(low, num(v?.[i], d))));
      size = three(size, [12, 3, 12], 1, 200); spacing = Math.min(20, Math.max(0.5, num(spacing, 2)));
      while (size.reduce((n, s) => n * Math.max(1, Math.round(s / spacing)), 1) > 1500) spacing *= 1.1;
      const wish = { at: three(at, [0, 1.5, 0], -1e5, 1e5), size, spacing, strength: Math.min(4, Math.max(0, num(strength, 1))), version: 0,
        /** After walls or lamps have changed. */
        bake() { wish.version++; },
        stop() { const i = world.lightProbes.indexOf(wish); if (i >= 0) world.lightProbes.splice(i, 1); } };
      world.lightProbes.push(wish);
      return wish;
    },
    /** Screen effects, drawn by the browser only. */
    post({ bloom = 0.35, threshold = 1.1, occlusion = 0, bounce = 0, reflect = 0, haze = 0, hazeTop = 60 } = {}) {
      bloom = num(bloom, 0.35);
      threshold = num(threshold, 1.1);
      const within = (v, high) => Math.min(high, Math.max(0, num(v, 0)));
      const next = { bloom, threshold, occlusion: within(occlusion, 1), bounce: within(bounce, 3), reflect: within(reflect, 1), haze: within(haze, 1), hazeTop: num(hazeTop, 60) };
      const now = world.postEffects;
      if (!now || Object.keys(next).some((k) => now[k] !== next[k])) world.postEffects = next;
    },
  };
}
