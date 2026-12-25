import { createTextureStreams } from './texture-stream.js';
// Files from the owner's library: world.model, world.texture, world.picture, and sounds by id.
// Everything returns at once and fills in when the file arrives, so setup stays the same for every player.
const ID = /^[0-9a-f]{32}\.(glb|png|jpg|webp|mp3|ogg|wav)$/;
export const isAsset = (id) => typeof id === 'string' && ID.test(id);
const AT_ONCE = 4, PATIENCE_MS = 120; // files on their way; how long before a rough one is asked for
export const assetUrl = (id) => new URL(`/assets/${id}`, import.meta.url).href;

// The sandbox has no threads, and a model may hold hundreds of packed pieces. Unpacking them in one go is short here but
// several frames on a phone, so after a few milliseconds the page gets a turn. All models being loaded share that time.
const UNPACK_MS = 4;
let since = 0, last = -Infinity, line = Promise.resolve();
const turn = () => new Promise((done) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); done(); }; c.port2.postMessage(0); });
export function patient(decoder) {
  const piece = async (count, size, source, mode, filter) => {
    if (since > UNPACK_MS && performance.now() - last < UNPACK_MS) await turn();
    const from = performance.now(); if (from - last > UNPACK_MS || since > UNPACK_MS) since = 0;
    const out = new Uint8Array(count * size); decoder.decodeGltfBuffer(out, count, size, source, mode, filter);
    last = performance.now(); since += last - from;
    return out;
  };
  return { supported: decoder.supported, ready: decoder.ready, decodeGltfBufferAsync: (...a) => { const got = line.then(() => decoder.ready).then(() => piece(...a)); line = got.catch(() => {}); return got; } };
}

// How much memory the pictures of models may take before the rest come in their light version, for each kind of device.
const ROOM_MB = { desktop: 512, integrated: 0, mobile: 0, software: 0 };

export function installAssets(world) {
  const { THREE } = world;
  const models = new Map(); // id -> promise, then the loaded file
  const textures = new Map();
  const roughs = new Map(); // id -> promise of a rough model, or of null
  const queue = []; // models still to be asked for: { id, near: [groups], go }
  let busy = 0;
  const stats = world.modelStats = { loaded: 0, rough: 0, light: 0, pictures: 0, textures: 0, bytes: 0, before: 0 };
  let loader = null;
  let cloneSkinned = null;
  const problem = (id, e) => console.warn(`Could not load ${id}: ${e?.message ?? e}`);

  const ready = () => (loader ??= Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/utils/SkeletonUtils.js'), import('three/addons/libs/meshopt_decoder.module.js')])
    .then(([a, b, c]) => { cloneSkinned = b.clone; return new a.GLTFLoader().setMeshoptDecoder(patient(c.MeshoptDecoder)); })
    .catch((error) => { loader = null; throw error; }));
  /** Packed numbers become the plain ones that games and the rest of the engine expect. */
  function plain(scene) {
    const done = new Map();
    scene.traverse((o) => {
      if (!o.geometry) return;
      for (const [name, a] of Object.entries(o.geometry.attributes)) {
        if (!a.isInterleavedBufferAttribute) continue;
        if (!done.has(a)) {
          const v = new Float32Array(a.count * a.itemSize);
          for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) v[i * a.itemSize + c] = a.getComponent(i, c);
          done.set(a, new THREE.BufferAttribute(v, a.itemSize));
        }
        o.geometry.setAttribute(name, done.get(a));
      }
    });
  }
  const full = new Set(); // ids a game wants whole on every device
  const pictures = (scene) => { const seen = new Set(); let n = 0; scene.traverse((o) => { for (const m of o.material ? [o.material].flat() : []) for (const k in m) { const t = m[k]; if (t?.isTexture && !seen.has(t.source)) { seen.add(t.source); n += (t.image?.width ?? 0) * (t.image?.height ?? 0) * 16 / 3; } } }); return n; };
  /** Weak devices get the light version; strong ones once the scene holds a lot. The nearest models are fetched first, so those stay whole. */
  const wants = (id) => (!full.has(id) && stats.pictures >= (ROOM_MB[world.graphics?.profile] ?? ROOM_MB.desktop) * 2 ** 20 ? 'light' : 'small');
  async function fetchModel(id) {
    const as = wants(id), file = await (await ready()).loadAsync(`${assetUrl(id)}?as=${as}`);
    plain(file.scene); stats.pictures += pictures(file.scene); if (as === 'light') stats.light++;
    if (world.renderer?.isWebGPURenderer) await import('./squeeze.js').then((m) => m.squeezeTextures(THREE, world.renderer, file.scene, stats)).catch((e) => console.warn('Textures stay as they are', e));
    stats.loaded++;
    return file;
  }
  /** What is nearest to the player comes first, and only a few files travel at once. */
  function next() {
    while (busy < AT_ONCE && queue.length) {
      const eye = world.camera?.position, spot = new THREE.Vector3();
      const far = (q) => Math.min(...q.near.map((g) => (eye ? g.getWorldPosition(spot).distanceToSquared(eye) : 0)), Infinity);
      let best = 0, low = Infinity;
      queue.forEach((q, i) => { const d = far(q); if (d < low) { low = d; best = i; } });
      const [q] = queue.splice(best, 1);
      busy++;
      q.go().finally(() => { busy--; next(); });
    }
  }
  function rough(id) {
    if (!roughs.has(id)) roughs.set(id, (async () => {
      const answer = await fetch(`${assetUrl(id)}?as=rough`);
      if (answer.status !== 200) return null;
      const file = await (await ready()).parseAsync(await answer.arrayBuffer(), '');
      plain(file.scene);
      return file;
    })().catch(() => null));
    return roughs.get(id);
  }
  function load(id, root) {
    if (!isAsset(id) || !id.endsWith('.glb')) return Promise.reject(new Error('not a model in the library'));
    if (!models.has(id)) {
      const wait = new Promise((resolve, reject) => queue.push({ id, near: root ? [root] : [], go: () => fetchModel(id).then((file) => { models.set(id, file); resolve(file); }, reject) }));
      models.set(id, wait);
      queueMicrotask(next); // after setup has named all it wants
      // Retry a transient load on the next request instead of caching its rejection
      // for the entire game. The existing callers still receive the original error.
      wait.catch(() => { if (models.get(id) === wait) models.delete(id); });
    }
    else if (root) queue.find((q) => q.id === id)?.near.push(root);
    return models.get(id);
  }

  /**
   * A model from the library, standing on the ground. `height` in metres; without it the file's own size is kept
   * when that is sensible. `clips`: ids of other files whose animations suit this skeleton. `turn` and `up` set the
   * body straight inside its group; `pivot: 'file'` keeps the origin of the file, for doors and wheels.
   * `solid: 'shape'` gives walls that follow the model instead of one box.
   */
  world.model = (id, o = {}) => {
    if (o.detail === 'full') full.add(id);
    const root = new THREE.Group();
    const inner = new THREE.Group();
    root.add(inner);
    root.name = `model:${String(id).slice(0, 8)}`;
    const [x, z] = o.at ?? [0, 0];
    const ground = world.groundAt(x, z);
    root.position.set(x, o.y ?? (Number.isFinite(ground) ? ground : 0), z);
    root.rotation.y = o.rot ?? 0;
    root.scale.setScalar(o.scale ?? 1);
    let mixer = null;
    let want = o.play ? [o.play] : null;
    root.userData.clips = [];
    root.userData.play = (...args) => { want = args; if (mixer) lend(args[0]); if (root.parent) mixer?.play(...args); };
    // a movement the file does not have: the engine's own, made for this body, if it is one with arms and legs
    let lend = () => {};

    let guest = null; // the rough one, until the real one is here
    /** A body stood up, turned, sized and put on the ground inside `holder`. */
    const settle = (body, holder) => {
      body.traverse((m) => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; m.frustumCulled = !m.isSkinnedMesh; } });
      const upright = new THREE.Group();
      upright.rotation.order = 'YXZ'; // first stood up, then turned
      upright.rotation.y = Number(o.turn) || 0;
      if (o.up === 'z') upright.rotation.x = -Math.PI / 2;
      else if (o.up === '-z') upright.rotation.x = Math.PI / 2;
      upright.add(body);
      upright.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(upright, true);
      const size = box.getSize(new THREE.Vector3());
      const tall = o.height ?? (size.y < 0.2 || size.y > 30 ? 2 : size.y);
      const k = tall / (size.y || 1);
      holder.scale.setScalar(k);
      if (o.pivot !== 'file') holder.position.set(-(box.min.x + box.max.x) / 2 * k, -box.min.y * k, -(box.min.z + box.max.z) / 2 * k);
      holder.add(upright);
      return { box, size, tall, k };
    };
    const fill = (files) => {
      const body = cloneSkinned(files[0].scene), { box, size, tall, k } = settle(body, inner);
      if (guest) {
        // its shaders may take a moment: the rough one stays until every part of the real one is in the picture
        const rough = guest, parts = new Set(), awaited = world.renderer?.awaited;
        guest = null;
        body.traverse((m) => { if (m.isMesh && m.visible) parts.add(m); });
        const away = () => { rough.removeFromParent(); for (const m of parts) forget(m); };
        const forget = (m) => { parts.delete(m); if (awaited) awaited.delete(m); else delete m.onAfterRender; };
        for (const m of [...parts]) {
          const here = () => { forget(m); if (!parts.size) away(); };
          if (awaited) awaited.set(m, here); else m.onAfterRender = here;
        }
        setTimeout(away, 3000); // some of it may be out of sight
      }
      root.userData.height = tall;
      if (o.solid === 'shape') void follow(body).catch((e) => problem(id, e));
      else if (o.solid !== false) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(size.x * k, tall, size.z * k));
        wall.position.y = tall / 2;
        if (o.pivot === 'file') wall.position.set((box.min.x + box.max.x) / 2 * k, (box.min.y + box.max.y) / 2 * k, (box.min.z + box.max.z) / 2 * k);
        wall.visible = false;
        root.add(wall);
        if (root.parent) world.addSolid(wall);
        root.addEventListener('added', () => world.addSolid(wall));
        root.addEventListener('removed', () => world.removeSolid(wall));
      }
      const clips = files.flatMap((f) => f.animations);
      for (const f of files.slice(1)) {
        const parts = new Set(f.animations.flatMap((c) => c.tracks.map((t) => t.name.split('.')[0])));
        let found = 0;
        for (const p of parts) if (THREE.PropertyBinding.findNode(body, p)) found++;
        if (found < parts.size / 2) console.warn(`The animations of ${files[0].name ?? id} were borrowed from a file with another skeleton: ${found} of ${parts.size} bones match`);
      }
      const { motion } = world.anim;
      mixer = world.anim.mixer(body, clips);
      motion.adopt(root, body, mixer);
      lend = (name) => { if (typeof name === 'string' && !mixer.clip(name)) { const c = motion.lent(root, name); if (c) mixer.add(c); } };
      if (clips.length || want) {
        root.userData.clips = clips.map((c) => c.name);
        if (want) lend(want[0]);
        root.addEventListener('removed', () => mixer.stop());
        want ??= [(clips.find((c) => /idle/i.test(c.name)) ?? clips[0]).name];
        root.addEventListener('added', () => mixer.play(...want));
        if (root.parent) mixer.play(...want);
        else mixer.stop();
      }
      o.onLoad?.(root);
    };
    /** Walls that follow the model. Boxes in the world are never turned, so they are cut for the way it stands now. */
    async function follow(body) {
      const { boxesFor, trianglesOf } = await import('./solid-shape.js');
      const holder = new THREE.Group(), walls = [];
      const hidden = new THREE.MeshBasicMaterial({ visible: false });
      let cut = null;
      const enter = () => {
        root.updateWorldMatrix(true, true);
        const yaw = new THREE.Euler().setFromQuaternion(root.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y;
        if (cut === null || Math.abs(yaw - cut) > 0.02) {
          for (const w of walls.splice(0)) { world.removeSolid(w); w.geometry.dispose(); w.removeFromParent(); }
          cut = yaw; holder.rotation.y = -yaw; holder.updateWorldMatrix(true, false);
          for (const [x0, y0, z0, x1, y1, z1] of boxesFor(trianglesOf(THREE, body, holder.matrixWorld))) {
            const w = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.02, x1 - x0), Math.max(0.02, y1 - y0), Math.max(0.02, z1 - z0)), hidden);
            w.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
            w.raycast = () => {};
            holder.add(w); walls.push(w);
          }
        }
        for (const w of walls) world.addSolid(w);
      };
      root.add(holder);
      root.addEventListener('added', enter);
      root.addEventListener('removed', () => { for (const w of walls) world.removeSolid(w); });
      if (root.parent) enter();
    }
    if (o.add !== false) world.add(root);
    if (world.headless) return root;
    const files = [id, ...(o.clips ?? []).slice(0, 12)].map((f) => load(f, root));
    if (files.every((f) => typeof f.then !== 'function')) fill(files);
    else {
      let here = false;
      Promise.all(files).then(async (f) => {
        here = true;
        if (world.renderer?.prepare) {
          // on WebGL a new material stops the game while its shader is built, so that happens before the model is shown
          f[0].scene.traverse((m) => { if (m.isMesh) m.castShadow = m.receiveShadow = true; }); // as in the game, or it is another shader
          await world.renderer.prepare(f[0].scene).catch(() => {});
        }
        fill(f);
      }).catch((e) => { here = true; problem(id, e); });
      // only to look at: no walls, no clips, and no onLoad before the real one
      if (typeof files[0].then === 'function' && isAsset(id)) setTimeout(() => {
        if (!here) void rough(id).then((file) => {
          if (here || !file) return;
          const holder = new THREE.Group();
          settle(cloneSkinned(file.scene), holder);
          holder.name = 'rough'; holder.traverse((m) => { m.raycast = () => {}; });
          root.add(guest = holder); stats.rough++;
        });
      }, PATIENCE_MS);
    }
    return root;
  };

  const streams=createTextureStreams(THREE,{
    validAsset:id=>isAsset(id)&&/\.(png|jpg|webp)$/.test(id),
    loadImage:id=>new Promise((resolve,reject)=>new THREE.ImageLoader().setCrossOrigin('anonymous').load(assetUrl(id),resolve,undefined,reject)),
    headless:world.headless,
  });
  world.streamTexture=options=>streams.texture(options);
  world.textureStreamStatus=()=>streams.status();
  world.updateTextureStreams=tier=>streams.setTier(tier);
  world.disposeTextureStreams=()=>streams.dispose();

  /** A picture as a texture for a material's `map`; `repeat` tiles it. */
  world.texture = (id, { repeat = 1, pixels = false } = {}) => {
    const key = `${id}|${repeat}|${pixels}`;
    if (textures.has(key)) return textures.get(key);
    const t = new THREE.Texture();
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.setScalar(repeat);
    if (pixels) t.magFilter = THREE.NearestFilter;
    textures.set(key, t);
    if (world.headless) return t;
    const fail = (e) => {
      t.userData.failed = true;
      delete t.userData.waiting;
      problem(id, e);
    };
    if (!isAsset(id) || !/\.(png|jpg|webp)$/.test(id)) { fail('not a picture in the library'); return t; }
    new THREE.ImageLoader().setCrossOrigin('anonymous').load(assetUrl(id), (image) => {
      t.image = image;
      t.needsUpdate = true;
      const waiting = t.userData.waiting ?? [];
      delete t.userData.waiting;
      for (const fn of waiting) fn(image);
    }, undefined, () => fail('the file did not arrive'));
    return t;
  };

  /** A picture standing in the world, always facing the camera. */
  world.picture = (id, { at = [0, 0], y, height = 1.5, add = true } = {}) => {
    const map = world.texture(id);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, alphaTest: 0.05 }));
    sprite.name = `picture:${String(id).slice(0, 8)}`;
    const fit = (image) => sprite.scale.set((height * image.width) / image.height, height, 1);
    if (map.image?.width) fit(map.image);
    else {
      sprite.scale.set(height, height, 1);
      if (!world.headless && !map.userData.failed) (map.userData.waiting ??= []).push(fit);
    }
    const ground = world.groundAt(at[0], at[1]);
    sprite.position.set(at[0], (y ?? (Number.isFinite(ground) ? ground : 0)) + height / 2, at[1]);
    if (add) world.add(sprite);
    return sprite;
  };
}
