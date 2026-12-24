// Rendering extras on world.fx: water, emitters, lights, level of detail, instancing, pixel
// sprites and tile maps. No DOM and no files, so everything also builds headless.

import { createParticleFx } from './particle-fx.js';
const MAX_INSTANCES = 4000;

export function createFx(world) {
  const { THREE } = world;
  const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const vec = (at = [0, 0, 0]) => (Array.isArray(at) ? new THREE.Vector3(...at) : at.clone());

  const surfaces = new Set();

  function water({ at = [0, 0, 0], size = 40, color = 0x35b6e8, wave = 0.18, opacity = 0.82 } = {}) {
    const edges = world.graphics?.tier === 'low' ? 24 : 48;
    const geometry = new THREE.PlaneGeometry(size, size, edges, edges).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({
      color, transparent: true, opacity, shininess: 90, specular: 0x91b1bd,
    }));
    mesh.position.copy(vec(at)); mesh.receiveShadow = true;
    const p = geometry.attributes.position, normal = geometry.attributes.normal;
    p.setUsage(THREE.DynamicDrawUsage); normal.setUsage(THREE.DynamicDrawUsage);
    const side = edges+1, heights = new Float32Array(side), slopes = new Float32Array(side);
    let still = false;
    function update() {
      const reduced = !!world.graphics?.reducedMotion;
      if (still && (reduced || !wave)) return;
      still = reduced || !wave;
      const t = reduced ? 0 : world.time, amp = wave*.5;
      // Separable waves: evaluate each row and column just once. Analytic normals
      // move the specular glint with the same crest without a face-normal rebuild.
      for (let x=0; x<side; x++) {
        const phase = p.getX(x)*.6+t*1.7;
        heights[x]=Math.sin(phase)*amp; slopes[x]=-Math.cos(phase)*amp*.6;
      }
      for (let z=0; z<side; z++) {
        const phase = p.getZ(z*side)*.8+t*1.3;
        const height = Math.cos(phase)*amp, slope = Math.sin(phase)*amp*.8;
        for (let x=0; x<side; x++) {
          const i=z*side+x, nx=slopes[x], k=1/Math.sqrt(1+nx*nx+slope*slope);
          p.setY(i,heights[x]+height); normal.setXYZ(i,nx*k,k,slope*k);
        }
      }
      p.needsUpdate = normal.needsUpdate = true;
    }
    update();
    const cancel = world.every(.05, update);
    world.add(mesh);
    const stop = () => {
      if (!surfaces.delete(stop)) return;
      cancel(); world.remove(mesh); geometry.dispose(); mesh.material.dispose();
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

  return { water, emitter, impact, trail, light, lod, instances, pixelTexture, sprite, tilemap,
    dispose() { disposeParticles(); for (const stop of surfaces) stop(); },
    /** Screen effects, drawn by the browser only. */
    post({ bloom = 0.35, threshold = 1.1 } = {}) {
      bloom = num(bloom, 0.35);
      threshold = num(threshold, 1.1);
      if (world.postEffects?.bloom !== bloom || world.postEffects?.threshold !== threshold) world.postEffects = { bloom, threshold };
    },
  };
}
