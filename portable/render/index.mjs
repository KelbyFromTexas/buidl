export { RENDER_VERSION, SHAPES, QUALITY, DEFAULT_CAMERA, normalizeSnapshot, normalizeQuality, normalizeCamera, interpolateEntity, inFrustum } from './descriptors.mjs';
export { createAssetCache } from './cache.mjs';
export { createSnapshotRenderer } from './core.mjs';
export { createThreeAdapter } from './three-adapter.mjs';
export { createWebGPUAdapter, WebGPUUnavailableError, PRIMITIVE_WGSL } from './webgpu-adapter.mjs';
import { createThreeAdapter } from './three-adapter.mjs';
import { createWebGPUAdapter, WebGPUUnavailableError } from './webgpu-adapter.mjs';

/** Select a native backend. If WebGPU claims the canvas then fails, WebGL
 * requires a different canvas (canvas context mode cannot change). Provide a
 * replacement through fallbackCanvas so the host retains DOM ownership.
 */
export async function createBestAdapter({ prefer = 'webgpu', fallbackCanvas, ...options } = {}) {
  if (prefer !== 'webgpu' && prefer !== 'three') throw new RangeError('Unknown preferred adapter');
  if (prefer === 'three') return createThreeAdapter(options);
  try { return await createWebGPUAdapter(options); }
  catch (error) {
    if (!(error instanceof WebGPUUnavailableError)) throw error;
    let canvas = options.canvas;
    if (error.contextClaimed) {
      if (typeof fallbackCanvas !== 'function') throw new WebGPUUnavailableError(`${error.message}; supply a new canvas for WebGL fallback`, { contextClaimed: true, cause: error });
      canvas = fallbackCanvas(canvas);
    }
    const fallback = createThreeAdapter({ ...options, canvas });
    return Object.assign(fallback, { fallbackReason: error.message });
  }
}
