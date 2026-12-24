// Same-origin, hash-pinned, engine-owned visual assets. No request is made until a game uses an ID.
import { CURATED_ASSETS } from './curated-assets-catalog.js';
import { assetUrl } from './assets.js';

const entries = new Map(CURATED_ASSETS.map(e => [e.id, e]));
const MAX_INSTANCES = 128;
const MAX_TEXTURES = 32;
const MAX_RIGGED_INSTANCES = 16; // GPU skinning/mixer budget, separate from static props
const LOAD_DEADLINE_MS = 15_000;
// Bound even a stalled network request from the caller's perspective. Late model
// deliveries are released, never attached after timeout or shutdown.
function boundedLoad(promise,onLate=()=>{}) {
  return new Promise((resolve,reject)=>{
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;reject(new Error('Curated asset load timed out'));},LOAD_DEADLINE_MS);
    promise.then(value=>{clearTimeout(timer);if(timedOut)onLate(value);else resolve(value);},error=>{clearTimeout(timer);if(!timedOut)reject(error);});
  });
}
const finite = (v, fallback) => Number.isFinite(v) ? v : fallback;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function requireEntry(id, kind) {
  const entry = entries.get(id);
  if (!entry || entry.kind !== kind) throw new Error('Unknown curated '+kind+' ID: '+String(id).slice(0,64));
  return entry;
}

export function installCuratedAssets(world) {
  const T = world.THREE;
  const resolvedModels = new Set();
  const loadedModels = new Map(); // fixed catalog, only requested model files
  const images = new Map(); // fixed catalog, max 32 requested variants
  const variants = new Map(); // bounded repeat/sampling variants
  const instances = new Set();
  const cleanup = new Map();
  const statuses = new WeakMap();
  const rigs = new Map(); // only opt-in animated curated instances; never shared bones or mixer state
  const mark = (object,status) => { statuses.set(object,status);object.userData.curatedStatus=status; };
  const pending = new Set();
  const ownedGeometry = new Set();
  const ownedMaterial = new Set();
  let disposed = false;
  let loader, cloneRig;

  function tracked(promise) {
    pending.add(promise);
    promise.then(() => pending.delete(promise), () => pending.delete(promise));
    return promise;
  }

  function releaseGLTF(file) {
    const geometry = new Set(), materials = new Set(), textures = new Set(), bitmaps = new Set(), skeletons = new Set();
    file.scene.traverse(obj => {
      if (obj.geometry) geometry.add(obj.geometry);
      if (obj.isSkinnedMesh && obj.skeleton) skeletons.add(obj.skeleton);
      for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
        if (!mat) continue;
        materials.add(mat);
        for (const value of Object.values(mat)) if (value?.isTexture) textures.add(value);
      }
    });
    for (const skeleton of skeletons) skeleton.dispose();
    for (const g of geometry) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) { if (t.image?.close) bitmaps.add(t.image); t.dispose(); }
    for (const image of bitmaps) image.close();
  }

  async function requestModel(entry) {
    if (!loader) {
      loader = import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) => new GLTFLoader());
      loader.catch(() => { loader = undefined; });
    }
    const gltf = await boundedLoad((await loader).loadAsync(assetUrl(entry.assetId)),releaseGLTF);
    if (disposed) { releaseGLTF(gltf); throw new Error('Curated asset world disposed'); }
    resolvedModels.add(gltf);
    return gltf;
  }

  function cachedModel(entry) {
    let wait = loadedModels.get(entry.id);
    if (!wait) {
      wait = tracked(requestModel(entry));
      loadedModels.set(entry.id, wait);
      wait.catch(() => { if (loadedModels.get(entry.id) === wait) loadedModels.delete(entry.id); });
    }
    return wait;
  }

  function stopRig(state) {
    state.queued = null;
    if (state.mixer) {
      state.mixer.stopAllAction();
      state.mixer.uncacheRoot(state.body);
      state.mixer = null;
    }
  }

  function startRig(state) {
    if (!state.body || !state.queued) return;
    const { name, loop, speed } = state.queued;
    // Clips themselves are immutable cached resources. Bindings/mixers belong to one cloned body.
    const clip = state.clips.find(c => c.name === name);
    if (!clip) return;
    state.mixer ??= new T.AnimationMixer(state.body);
    state.mixer.stopAllAction();
    const action = state.mixer.clipAction(clip);
    action.reset();
    action.setLoop(loop ? T.LoopRepeat : T.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = !loop;
    action.setEffectiveTimeScale(speed).play();
    state.mixer.update(0);
  }

  function play(root, name, { loop = true, speed = 1 } = {}) {
    const state = rigs.get(root);
    if (!state || statuses.get(root) === 'failed' || !state.entry.clips.includes(name)) return false;
    stopRig(state);
    state.queued = { name, loop: loop !== false, speed: clamp(finite(speed, 1), 0.05, 4) };
    startRig(state);
    return true;
  }

  // Appearance only: no bone/timing data is gameplay authority. The world owns frame lifecycle.
  world.onFrame?.(dt => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    for (const state of rigs.values()) state.mixer?.update(Math.min(dt, 0.1));
  });

  function model(id, options = {}) {
    const entry = requireEntry(id, 'model');
    if (disposed || instances.size >= MAX_INSTANCES) throw new Error('Curated model instance limit reached');
    if (entry.rigged && rigs.size >= MAX_RIGGED_INSTANCES) throw new Error('Curated rigged model instance limit reached');
    const root = new T.Group(), inner = new T.Group();
    root.add(inner);
    root.name = 'curated:' + id;
    const x = finite(options.at?.[0],0), z = finite(options.at?.[1],0), ground = world.groundAt(x,z);
    const target = clamp(finite(options.height,entry.dimensions[1]),0.05,30);
    const scale = clamp(finite(options.scale,1),0.05,20);
    root.position.set(x, finite(options.y, finite(ground,0)),z);
    root.rotation.y = finite(options.rot,0);
    root.scale.setScalar(scale);
    root.userData.curatedId = id;
    mark(root,world.headless ? 'headless' : 'loading');
    root.userData.height = target;
    const rig = entry.rigged && Array.isArray(entry.clips) && entry.clips.length ? { entry, queued: null, body: null, clips: [], mixer: null, skeletons: new Set() } : null;
    if (rig) rigs.set(root, rig);
    let proxy;
    // Collision is deliberately independent of network timing, and opt-in.
    if (options.solid === true) {
      const k = target/entry.dimensions[1];
      const geometry=new T.BoxGeometry(entry.dimensions[0]*k,target,entry.dimensions[2]*k);
      const material=new T.MeshBasicMaterial({visible:false});
      ownedGeometry.add(geometry); ownedMaterial.add(material);
      proxy=new T.Mesh(geometry,material); proxy.visible=false; proxy.position.y=target/2;
      root.add(proxy);
      root.addEventListener('added',()=>world.addSolid(proxy));
      root.addEventListener('removed',()=>world.removeSolid(proxy));
    }
    if (options.add !== false) world.add(root);
    instances.add(root);
    cleanup.set(root,() => {
      if (!instances.delete(root)) return;
      cleanup.delete(root);
      root.removeFromParent();
      if (proxy) {
        world.removeSolid(proxy);
        ownedGeometry.delete(proxy.geometry); proxy.geometry.dispose();
        ownedMaterial.delete(proxy.material); proxy.material.dispose();
      }
      if (rig) {
        stopRig(rig);
        for (const skeleton of rig.skeletons) skeleton.dispose();
        rig.skeletons.clear();
        rigs.delete(root);
      }
      inner.clear();
      mark(root,'released');
    });
    if (!world.headless) tracked(cachedModel(entry).then(async file => {
      if (disposed || !instances.has(root)) return;
      let skinned = false;
      file.scene.traverse(obj => { if (obj.isSkinnedMesh) skinned = true; });
      if (skinned !== !!rig) throw new Error('Curated skeleton metadata mismatch');
      let body;
      if (rig) {
        if (!cloneRig) {
          cloneRig = import('three/addons/utils/SkeletonUtils.js').then(({clone}) => clone);
          cloneRig.catch(() => { cloneRig = undefined; });
        }
        const clone = await cloneRig;
        if (disposed || !instances.has(root)) return;
        if (rig.entry.clips.some(name => !file.animations.some(c => c.name === name && c.duration > 0))) throw new Error('Curated clip metadata mismatch');
        body = clone(file.scene);
        rig.body = body;
        rig.clips = file.animations;
        body.traverse(obj => { if (obj.isSkinnedMesh) rig.skeletons.add(obj.skeleton); });
      } else {
        // Static assets retain the existing cheap shared mesh clone.
        body = file.scene.clone(true);
      }
      body.traverse(obj=>{if(obj.isMesh){obj.castShadow=true;obj.receiveShadow=true;}});
      body.updateMatrixWorld(true);
      const box=new T.Box3().setFromObject(body,true);
      const size=box.getSize(new T.Vector3());
      if (!(size.y > 0) || !Number.isFinite(size.y)) throw new Error('Invalid curated model bounds');
      const factor=target/size.y;
      inner.scale.setScalar(factor);
      inner.position.set(-(box.min.x+box.max.x)*factor/2,-box.min.y*factor,-(box.min.z+box.max.z)*factor/2);
      inner.add(body);
      mark(root,'ready');
      if (rig) startRig(rig);
      // Exceptions in creator callbacks must not be disguised as asset failures.
      if (typeof options.onLoad === 'function') {
        try { options.onLoad(root); } catch(e) { console.error(e); }
      }
    })).catch(error=>{
      if (!disposed && instances.has(root)) {
        mark(root,'failed');
        console.warn('Curated asset load failed: '+id, error);
      }
    });
    return root;
  }

  function getImage(entry) {
    let wait=images.get(entry.id);
    if (!wait) {
      wait=tracked(boundedLoad(new Promise((resolve,reject)=>new T.ImageLoader().setCrossOrigin('anonymous').load(assetUrl(entry.assetId),resolve,undefined,reject))));
      images.set(entry.id,wait);
      wait.catch(()=>{if(images.get(entry.id)===wait)images.delete(entry.id);});
    }
    return wait;
  }
  function loadTexture(t,entry) {
    mark(t,'loading');
    tracked(getImage(entry).then(image=>{
      if (disposed) return;
      t.image=image; t.needsUpdate=true; mark(t,'ready');
    })).catch(error=>{
      if (!disposed) {
        mark(t,'failed');
        console.warn('Curated texture load failed: '+entry.id,error);
      }
    });
  }

  function texture(id,{repeat=1,pixels=false}={}) {
    const entry=requireEntry(id,'texture');
    if (disposed) throw new Error('Curated asset world disposed');
    repeat=Math.round(clamp(finite(repeat,1),0.02,64)*100)/100;
    pixels=!!pixels;
    const key=id+'|'+repeat+'|'+pixels;
    let t=variants.get(key);
    if (t) {
      if (statuses.get(t)==='failed') loadTexture(t,entry);
      return t;
    }
    if (variants.size>=MAX_TEXTURES) throw new Error('Curated texture variant limit reached');
    t=new T.Texture();
    t.name='curated:'+id;
    t.colorSpace=entry.role==='color'?T.SRGBColorSpace:T.NoColorSpace;
    t.wrapS=t.wrapT=T.RepeatWrapping; t.repeat.setScalar(repeat);
    t.minFilter=T.LinearMipmapLinearFilter;
    if (pixels) t.magFilter=T.NearestFilter;
    t.userData.curatedId=id;
    mark(t,world.headless?'headless':'loading');
    variants.set(key,t);
    if (!world.headless) loadTexture(t,entry);
    return t;
  }
  function status() {
    const counts={ready:0,loading:0,failed:0,headless:0};
    for(const obj of [...instances,...variants.values()]) {
      const status=statuses.get(obj);
      if (Object.hasOwn(counts,status)) counts[status]++;
    }
    return counts;
  }
  const api = Object.freeze({
    list: () => CURATED_ASSETS,
    model, texture, status, play,
    stop(root){const rig=rigs.get(root);if(!rig)return false;stopRig(rig);return true;},
    release(root){cleanup.get(root)?.();},
    async ready(){while(pending.size) await Promise.allSettled([...pending]);return status();},
    dispose(){
      if (disposed) return;
      disposed=true;
      for (const root of [...instances]) cleanup.get(root)?.();
      for (const file of resolvedModels) releaseGLTF(file);
      resolvedModels.clear();loadedModels.clear();
      for (const t of variants.values()) t.dispose();
      variants.clear();images.clear();
      for(const g of ownedGeometry)g.dispose();for(const m of ownedMaterial)m.dispose();
      ownedGeometry.clear();ownedMaterial.clear();
    },
  });
  world.curated=api;
  return api;
}
