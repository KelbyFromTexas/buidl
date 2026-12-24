import { createTextureStreams } from './texture-stream.js';
// Files from the owner's library: world.model, world.texture, world.picture, and sounds by id.
// Everything returns at once and fills in when the file arrives, so setup stays the same for every player.
const ID = /^[0-9a-f]{32}\.(glb|png|jpg|webp|mp3|ogg|wav)$/;
export const isAsset = (id) => typeof id === 'string' && ID.test(id);
export const assetUrl = (id) => new URL(`/assets/${id}`, import.meta.url).href;

export function installAssets(world) {
  const { THREE } = world;
  const models = new Map(); // id -> promise, then the loaded file
  const textures = new Map();
  let loader = null;
  let cloneSkinned = null;
  const problem = (id, e) => console.warn(`Could not load ${id}: ${e?.message ?? e}`);

  async function fetchModel(id) {
    loader ??= Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/utils/SkeletonUtils.js')])
      .then(([a, b]) => { cloneSkinned = b.clone; return new a.GLTFLoader(); })
      .catch((error) => { loader = null; throw error; });
    return (await loader).loadAsync(assetUrl(id));
  }
  function load(id) {
    if (!isAsset(id) || !id.endsWith('.glb')) return Promise.reject(new Error('not a model in the library'));
    if (!models.has(id)) {
      const wait = fetchModel(id).then((file) => { models.set(id, file); return file; });
      models.set(id, wait);
      // Retry a transient load on the next request instead of caching its rejection
      // for the entire game. The existing callers still receive the original error.
      wait.catch(() => { if (models.get(id) === wait) models.delete(id); });
    }
    return models.get(id);
  }

  /**
   * A model from the library, standing on the ground. `height` in metres; without it the file's own size is kept
   * when that is sensible. `clips`: ids of other files whose animations suit this skeleton.
   */
  world.model = (id, o = {}) => {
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
    root.userData.play = (...args) => { want = args; if (root.parent) mixer?.play(...args); };

    const fill = (files) => {
      const body = cloneSkinned(files[0].scene);
      body.traverse((m) => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; m.frustumCulled = !m.isSkinnedMesh; } });
      body.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(body, true);
      const size = box.getSize(new THREE.Vector3());
      const tall = o.height ?? (size.y < 0.2 || size.y > 30 ? 2 : size.y);
      const k = tall / (size.y || 1);
      inner.scale.setScalar(k);
      inner.position.set(-(box.min.x + box.max.x) / 2 * k, -box.min.y * k, -(box.min.z + box.max.z) / 2 * k);
      inner.add(body);
      root.userData.height = tall;
      if (o.solid !== false) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(size.x * k, tall, size.z * k));
        wall.position.y = tall / 2;
        wall.visible = false;
        root.add(wall);
        if (root.parent) world.addSolid(wall);
        root.addEventListener('added', () => world.addSolid(wall));
        root.addEventListener('removed', () => world.removeSolid(wall));
      }
      const clips = files.flatMap((f) => f.animations);
      if (clips.length) {
        root.userData.clips = clips.map((c) => c.name);
        mixer = world.anim.mixer(body, clips);
        root.addEventListener('removed', () => mixer.stop());
        want ??= [(clips.find((c) => /idle/i.test(c.name)) ?? clips[0]).name];
        root.addEventListener('added', () => mixer.play(...want));
        if (root.parent) mixer.play(...want);
        else mixer.stop();
      }
      o.onLoad?.(root);
    };
    if (o.add !== false) world.add(root);
    if (world.headless) return root;
    const files = [id, ...(o.clips ?? []).slice(0, 12)].map(load);
    if (files.every((f) => typeof f.then !== 'function')) fill(files);
    else Promise.all(files).then(fill).catch((e) => problem(id, e));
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
