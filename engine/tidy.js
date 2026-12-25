// Frees the graphics memory of what a game took out of its scene. Games make bullets, coins and signs without end and
// rarely let go of them. Whatever was removed waits here, since games also bring things back; only when too much is
// waiting do the oldest go. Three uploads a shape or a picture again if it is drawn after all, so this never breaks a game.
import { geometryBytes, textureBytes } from './profile.js';

const MOST = 400, MOST_BYTES = 64 * 1048576, EVERY = 30; // things, bytes, frames

const each = (root, found) => root.traverse((o) => {
  if (o.isBatchedMesh) return; // cannot come back once it is freed
  if (o.geometry?.isBufferGeometry && !o.isSprite) found(o.geometry); // all sprites share one
  if (o.isMesh || o.isPoints || o.isLine || o.isSprite) found(o); // the WebGPU renderer keeps a record of each
  if (o.isSkinnedMesh && o.skeleton) found(o.skeleton);
  for (const m of o.material ? [o.material].flat() : []) {
    for (const slot in m) if (m[slot]?.isTexture) found(m[slot]);
    for (const name in m.uniforms ?? {}) if (m.uniforms[name]?.value?.isTexture) found(m.uniforms[name].value);
  }
});
const bytesOf = (THREE, x) => (x.isTexture ? textureBytes(THREE, x) : x.isBufferGeometry ? geometryBytes(x) : x.isInstancedMesh ? x.instanceMatrix.array.byteLength : x.isObject3D ? 0 : (x.boneMatrices?.byteLength ?? 0));

export function createTidy({ THREE, scene, most = MOST, mostBytes = MOST_BYTES }) {
  const waiting = new Map(); // what -> bytes, the longest gone first
  const stats = { waiting: 0, bytes: 0, freed: 0 };
  let frame = 0;
  const drop = (x) => { stats.bytes -= waiting.get(x) ?? 0; waiting.delete(x); };
  const gone = ({ child }) => each(child, (x) => {
    if (x.isRenderTargetTexture || x.isVideoTexture) return;
    drop(x); const bytes = bytesOf(THREE, x); waiting.set(x, bytes); stats.bytes += bytes;
  });
  scene.addEventListener('childremoved', gone);
  return {
    stats,
    /** Once a frame. */
    update() {
      stats.waiting = waiting.size;
      if (++frame % EVERY || (waiting.size <= most && stats.bytes <= mostBytes)) return;
      const used = new Set(); each(scene, (x) => used.add(x));
      for (const t of [scene.background, scene.environment]) if (t?.isTexture) used.add(t);
      for (const x of [...waiting.keys()]) {
        if (used.has(x)) { drop(x); continue; } // it came back, or something else still shows it
        if (waiting.size <= most / 2 && stats.bytes <= mostBytes / 2) break;
        drop(x); stats.freed++;
        if (x.dispose) x.dispose(); else x.dispatchEvent({ type: 'dispose' });
      }
      stats.waiting = waiting.size;
    },
    dispose() { scene.removeEventListener('childremoved', gone); waiting.clear(); stats.bytes = 0; },
  };
}
