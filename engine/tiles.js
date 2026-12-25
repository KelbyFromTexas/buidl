// The pictures of surfaces, painted in WebAssembly: the same recipes as in industrial-surfaces.js and outdoor-surfaces.js and
// the same bytes, about three times faster. Until it has started, and where it cannot, those files paint them themselves.
import { CODE } from './tiles-wasm.js';

const SIZE = 256, BYTES = SIZE * SIZE * 4;
export const tileStats = { quick: 0 };
let machine = null;
/** Started as soon as the engine is read, long before a game asks for a surface. */
export const tilesReady = (async () => {
  if (!CODE || typeof WebAssembly !== 'object') return false;
  const { instance } = await WebAssembly.instantiate(Uint8Array.from(atob(CODE), (c) => c.charCodeAt(0)), {});
  machine = instance.exports;
  return true;
})().catch(() => false);

/** { albedo, normal, orm }, or null. */
export function quickTile(family, index, wear) {
  if (!machine || index < 0) return null;
  let at;
  try { at = machine[family](index, wear); } catch (e) { console.warn('Surfaces are painted without WebAssembly', e); machine = null; return null; }
  const copy = (k) => new Uint8Array(machine.memory.buffer, at + k * BYTES, BYTES).slice();
  tileStats.quick++;
  return { albedo: copy(0), normal: copy(1), orm: copy(2) };
}
