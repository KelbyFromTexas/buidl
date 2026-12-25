// Probe the browser once, before selecting the first game iframe. WebGPU's API
// can exist even when no usable native adapter is available.
type Adapter = { isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean } } | null;
const gpu = (globalThis.navigator as { gpu?: { requestAdapter(): Promise<Adapter> } } | undefined)?.gpu;

let usable = false, failed = false, settled = !gpu;
const askedRenderer = () => new URLSearchParams(location.search).get('renderer');

// A stalled driver cannot hold game startup indefinitely. Once the bounded probe
// ends, ignore late answers; a live iframe must not change renderer on its own.
export const gpuReady = gpu ? new Promise<void>((resolve) => {
  const finish = (adapter: Adapter) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    usable = !failed && !!adapter && !(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter);
    resolve();
  };
  const timer = setTimeout(() => finish(null), 1000);
  Promise.resolve().then(() => gpu.requestAdapter()).then(finish, () => finish(null));
}) : Promise.resolve();

/** Manual renderer overrides don't need to wait for automatic selection. */
export function gpuSelectionReady(): boolean {
  const asked = askedRenderer();
  return settled || asked === 'webgl' || asked === 'webgpu';
}

/** After WebGPU failed for good in a game, everything opened from this page uses WebGL. */
export function gpuFailed(): void { usable = false; failed = true; }

/** A manual WebGPU comparison still allows Three's explicit WebGL2 fallback. */
export function gpuQuery(): string {
  const asked = askedRenderer();
  return (asked === 'webgpu' && !failed) || (usable && asked !== 'webgl') ? '&gpu=1' : '';
}
