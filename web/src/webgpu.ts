// Asks for the WebGPU renderer when this browser has one. The server still gives WebGL to games that need it.
type Adapter = { isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean } } | null;
const gpu = (globalThis.navigator as { gpu?: { requestAdapter(): Promise<Adapter> } } | undefined)?.gpu;

let usable = !!gpu;
// A browser can have the feature without a graphics card behind it. The answer is normally in long before a game opens.
gpu?.requestAdapter().then((a) => { usable = !!a && !(a.info?.isFallbackAdapter ?? a.isFallbackAdapter); }, () => { usable = false; });

/** `?renderer=webgl` or `?renderer=webgpu` in the address picks one by hand, for comparing. */
export function gpuQuery(): string {
  const asked = new URLSearchParams(location.search).get('renderer');
  return asked === 'webgpu' || (usable && asked !== 'webgl') ? '&gpu=1' : '';
}
