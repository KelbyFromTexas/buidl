// Equal things drawn together on WebGL, with the choosing of flock.js. Three lists what one camera sees by walking the
// scene; a group that hangs in the scene only while it draws comes last in that walk, takes the equal things out of the
// list and has their stand-ins listed instead. Shadow maps are still drawn thing by thing.
import { createFlocks } from './flock.js';

export function flocksOnWebgl({ THREE, renderer, world, eye }) {
  const waiting = new WeakMap(); // stand-in -> true once its shader is there
  const flocks = createFlocks({ THREE, plain: true, known() {}, ready: (s) => waiting.get(s) === true });
  const prepare = (items) => {
    for (const { object: s } of items) {
      if (waiting.has(s)) continue;
      s.castShadow = false; s.boundingSphere = new THREE.Sphere(); // only for the order from near to far
      waiting.set(s, !renderer.prepare);
      renderer.prepare?.(s).catch(() => {}).finally(() => waiting.set(s, true));
    }
  };
  const last = new THREE.Group(); last.name = 'Flocks'; last.matrixAutoUpdate = last.matrixWorldAutoUpdate = false;
  let wish = null, now = null, watched = null, depth = 0;
  /** Three opens its list right before the walk that fills it; walks of others before that must not count. */
  const watch = () => {
    const lists = renderer.renderLists; if (lists === watched) return; // a card that came back has new ones
    watched = lists; const get = lists.get;
    lists.get = (scene, level) => { const list = get(scene, level); if (wish?.scene === scene) { now = { ...wish, list }; wish = null; } return list; };
  };
  Object.defineProperty(last, 'visible', { configurable: true, get() {
    if (!now) return false; // another walk, such as the one for shadow maps
    const { scene, camera, list } = now; now = null; last.children = [];
    const { opaque } = list, out = flocks.gather(opaque, camera, scene, false, prepare);
    if (out === opaque) return false;
    const own = out.filter((i) => !i.object.userData.flock);
    if (own.length === out.length) return false;
    for (const i of out) if (i.object.userData.flock) { i.object.boundingSphere.center.setFromMatrixPosition(new THREE.Matrix4().fromArray(i.object.instanceMatrix.array)); last.children.push(i.object); }
    opaque.length = 0; for (const i of own) opaque.push(i);
    return true;
  } });
  const render = renderer.render;
  renderer.render = function (scene, camera) {
    const outer = depth++, mine = !flocks.off && scene === world() && camera.isPerspectiveCamera && !camera.isArrayCamera;
    if (mine) {
      if (camera === eye?.() && !outer) flocks.newFrame();
      watch(); wish = { scene, camera }; scene.children.push(last);
    }
    try { return render.call(renderer, scene, camera); } finally {
      depth--;
      if (mine) { wish = now = null; const at = scene.children.lastIndexOf(last); if (at >= 0) scene.children.splice(at, 1); }
    }
  };
  return flocks;
}
