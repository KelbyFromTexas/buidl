// Rendering extras on world.fx: water, emitters, lights, level of detail, instancing, pixel
// sprites and tile maps. No DOM and no files, so everything also builds headless.

const MAX_PARTICLES = 600;
const MAX_INSTANCES = 4000;

export function createFx(world) {
  const { THREE } = world;
  const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const vec = (at = [0, 0, 0]) => (Array.isArray(at) ? new THREE.Vector3(...at) : at.clone());

  function water({ at = [0, 0, 0], size = 40, color = 0x35b6e8, wave = 0.18, opacity = 0.82 } = {}) {
    const geometry = new THREE.PlaneGeometry(size, size, 48, 48).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({ color, transparent: true, opacity, shininess: 90, flatShading: true }));
    mesh.position.copy(vec(at));
    mesh.receiveShadow = true;
    const base = geometry.attributes.position.array.slice();
    const cancel = world.every(0.05, () => {
      const p = geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = base[i * 3], z = base[i * 3 + 2];
        p.setY(i, (Math.sin(x * 0.6 + world.time * 1.7) + Math.cos(z * 0.8 + world.time * 1.3)) * wave * 0.5);
      }
      p.needsUpdate = true;
    });
    world.add(mesh);
    return Object.assign(mesh, { stop: () => { cancel(); world.remove(mesh); geometry.dispose(); mesh.material.dispose(); } });
  }

  // a soft round dot, so particles are not squares
  const dot = new THREE.DataTexture(new Uint8Array(32 * 32 * 4), 32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const d = Math.hypot(x - 15.5, y - 15.5) / 15.5;
    dot.image.data.set([255, 255, 255, Math.round(255 * Math.max(0, Math.min(1, (1 - d) * 2.5)))], (y * 32 + x) * 4);
  }
  dot.needsUpdate = true;

  // Fire, smoke, snow, sparkles, rain: one draw call per emitter.
  const PRESETS = {
    fire: { color: 0xff8a2a, rate: 60, life: 0.9, speed: 2.2, spread: 0.5, gravity: -1.5, size: 0.35, glow: true },
    smoke: { color: 0x9a9aa6, rate: 14, life: 3, speed: 1.2, spread: 0.4, gravity: -0.3, size: 0.9 },
    snow: { color: 0xffffff, rate: 90, life: 6, speed: 0.2, spread: 18, gravity: 1, size: 0.14 },
    rain: { color: 0x9fc9ff, rate: 200, life: 1.2, speed: 0.1, spread: 18, gravity: 26, size: 0.08 },
    sparkle: { color: 0xffe27a, rate: 24, life: 1.4, speed: 1, spread: 1.2, gravity: 0, size: 0.16, glow: true },
  };
  function emitter(kind = 'sparkle', options = {}) {
    const o = { ...(Object.hasOwn(PRESETS, kind) ? PRESETS[kind] : PRESETS.sparkle), ...options };
    const at = vec(o.at);
    const rate = Math.min(400, Math.max(1, num(o.rate, 20)));
    const count = Math.min(MAX_PARTICLES, Math.ceil(rate * o.life));
    const position = new Float32Array(count * 3).fill(-1e4);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    const material = new THREE.PointsMaterial({ color: o.color, size: o.size, map: dot, transparent: true, opacity: 0.85, depthWrite: false,
      blending: o.glow ? THREE.AdditiveBlending : THREE.NormalBlending });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    const parts = Array.from({ length: count }, () => ({ age: Infinity, v: [0, 0, 0] }));
    let owed = 0, next = 0, last = world.time;
    const cancel = world.every(0.05, () => {
      const dt = Math.min(0.1, world.time - last);
      last = world.time;
      for (owed += rate * dt; owed >= 1; owed--) {
        const i = next++ % count;
        // Math.random on purpose: particles are decoration and must not move world.rand()
        const r = () => Math.random() - 0.5;
        parts[i].age = 0;
        parts[i].v = [r() * o.speed, o.speed * (0.5 + Math.random()), r() * o.speed];
        position.set([at.x + r() * o.spread, at.y + (o.spread > 5 ? 10 : 0), at.z + r() * o.spread], i * 3);
      }
      parts.forEach((p, i) => {
        if ((p.age += dt) > o.life) { position[i * 3 + 1] = -1e4; return; }
        p.v[1] -= o.gravity * dt;
        for (let k = 0; k < 3; k++) position[i * 3 + k] += p.v[k] * dt;
      });
      geometry.attributes.position.needsUpdate = true;
    });
    world.add(points);
    return { object: points, at, stop: () => { cancel(); world.remove(points); geometry.dispose(); material.dispose(); } };
  }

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

  return { water, emitter, light, lod, instances, pixelTexture, sprite, tilemap,
    /** Screen effects, drawn by the browser only. */
    post({ bloom = 0.35, threshold = 1.1 } = {}) {
      bloom = num(bloom, 0.35);
      threshold = num(threshold, 1.1);
      if (world.postEffects?.bloom !== bloom || world.postEffects?.threshold !== threshold) world.postEffects = { bloom, threshold };
    },
  };
}
