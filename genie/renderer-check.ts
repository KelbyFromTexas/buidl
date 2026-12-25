// Most players get WebGPU and the rest WebGL, so a game is looked at with both: the same errors, and about the same picture.
import { webglReasons, type WebglReason } from '../server/webgpu.ts';
import { pngPixels } from './visual-review.ts';

export type RendererReport = {
  /** 'same': fine on both. 'webgl': always gets WebGL, see `because`. 'unchecked': no WebGPU here, or it took too long. */
  webgpu: 'same' | 'differs' | 'webgl' | 'unchecked';
  because?: WebglReason[]; difference?: number; errors?: string[];
};
export type Look = { renderer: string; errors: string[]; picture?: Buffer };

const ACROSS = 8, DOWN = 5;
// Of 31 real games none was over 8: characters stand elsewhere, waves are at another height.
const TOO_FAR = 40;
/** The average colour of each part of a picture. */
function parts(png: Buffer): number[] {
  const { width, height, data, channels } = pngPixels(png), sum = Array.from({ length: ACROSS * DOWN * 3 }, () => 0), count = Array.from({ length: ACROSS * DOWN }, () => 0);
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    const c = Math.floor(y * DOWN / height) * ACROSS + Math.floor(x * ACROSS / width), at = (y * width + x) * channels;
    count[c]!++; for (let k = 0; k < 3; k++) sum[c * 3 + k]! += data[at + k]!;
  }
  return sum.map((v, i) => v / count[Math.floor(i / 3)]!);
}
export function pictureDifference(a: Buffer, b: Buffer): number {
  const x = parts(a), y = parts(b); return Math.round(x.reduce((n, v, i) => n + Math.abs(v - y[i]!), 0) / x.length * 10) / 10;
}

/** `open` shows the game with one renderer for a moment. A failure of the check itself never counts against the game. */
export async function checkRenderers(code: string, open: (renderer: 'webgl' | 'webgpu') => Promise<Look>): Promise<RendererReport> {
  const because = webglReasons(code);
  if (because.length) return { webgpu: 'webgl', because };
  try {
    const [gl, gpu] = await Promise.all([open('webgl'), open('webgpu')]);
    if (gpu.renderer !== 'webgpu') return { webgpu: 'unchecked' };
    const errors = gpu.errors.filter((e) => !gl.errors.includes(e)).slice(0, 3);
    if (errors.length) return { webgpu: 'differs', errors };
    if (!gl.picture || !gpu.picture) return { webgpu: 'unchecked' };
    const difference = pictureDifference(gl.picture, gpu.picture);
    return { webgpu: difference > TOO_FAR ? 'differs' : 'same', difference };
  } catch { return { webgpu: 'unchecked' }; }
}

const WAY_OUT = "Fix it with ordinary three.js materials and world.fx; if that cannot be, add renderer: 'webgl' to the game's default export, and everyone gets WebGL.";
/** What stops a game from being published, in words for the genie. */
export function rendererFaults(r: RendererReport): string[] {
  if (r.webgpu !== 'differs') return [];
  if (r.errors?.length) return r.errors.map((e) => `Only on WebGPU, which most players get: ${e.slice(0, 400)}\n${WAY_OUT}`);
  return [`On WebGPU, which most players get, the picture is a very different one than on WebGL (${r.difference} of 255 apart on average). ${WAY_OUT}`];
}
export function describeRenderers(r?: RendererReport): string {
  if (r?.webgpu !== 'webgl') return '';
  if (r.because!.every((b) => b.wanted)) return 'Renderer: the game asks for WebGL, so nobody gets WebGPU.';
  return ['Renderer: this game always gets WebGL, so without its many lamps, bounced light, reflections, haze and dense grass. Fine if it needs these lines; otherwise:',
    ...r.because!.slice(0, 6).map((b) => `- line ${b.line}, \`${b.found}\`: ${b.instead}`)].join('\n');
}
