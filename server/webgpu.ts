// Which renderer a game's page gets. Three has a WebGL build and a WebGPU build, and one page must use one of them
// for the engine, the game and every add-on, so it is settled here by the page's import map.

const ADDONS = 'loaders|utils|geometries|math|curves|controls|animation|libs|modifiers|environments|cameras';
const EFFECTS = 'use world.materials.effect (wave, wind, rim, dissolve) on an ordinary material';
/** What only the WebGL build has, or draws differently in the other: such games keep WebGL. And what to do instead. */
const WEBGL_ONLY: [pattern: string, instead: string][] = [
  [String.raw`ShaderMaterial\b`, EFFECTS], ['onBeforeCompile', EFFECTS], [String.raw`\bShader(?:Chunk|Lib)\b`, EFFECTS], [String.raw`\bUniforms(?:Lib|Utils)\b`, EFFECTS],
  // These opt-in premium extensions still use legacy shader hooks or depth targets.
  // Keep the known-compatible renderer instead of silently dropping effects.
  [String.raw`\b(?:atmospherics|terrainBlend|ambientOcclusion|spatialUpscale)\b`, 'retain the compatible WebGL path for this legacy premium extension until a native port is validated'],
  [String.raw`\.lighting\.(?:configure|bakedIrradiance|bakeStatic|applyLightmap|reflectionZone)\b`, 'retain the compatible WebGL path for this legacy lighting extension'],
  [String.raw`\bWebGL\w+`, 'let the engine draw; world.kit has mirrors and screens'], [String.raw`\bgl_[A-Z]\w*`, EFFECTS], ['EffectComposer', 'use world.fx.post'],
  ['PMREMGenerator', 'use world.interiorLighting or world.kit.sky'], ['clippingPlanes', 'hide or cut the mesh itself'], ['transmission', 'use transparent with opacity (or another word, if this is not a material)'],
  [String.raw`\bcustom(?:Depth|Distance)Material\b`, 'use alphaTest with a map'], [String.raw`\bPoints\s*\(`, 'use world.fx.emitter or an InstancedMesh'], ['PointsMaterial', 'use world.fx.emitter or an InstancedMesh'],
  [String.raw`\bLineLoop\b`, 'use Line and repeat the first point'], [String.raw`\brenderer\b(?!\??\.domElement)`, 'the engine draws; leave it out, or give a variable of yours another name'],
  [String.raw`three/(?!addons/(?:${ADDONS})/)[^'"\s]*`, 'import only three and three/addons'],
];
const ANY = new RegExp(WEBGL_ONLY.map(([p]) => p).join('|')), EACH = WEBGL_ONLY.map(([p, instead]) => [new RegExp(p, 'g'), instead] as const);

export const needsWebGL = (code: string): boolean => ANY.test(code);

export type WebglReason = { found: string; line: number; instead: string; wanted?: true };
/** Why a game keeps WebGL, each thing once, in the order of the file. `renderer: 'webgl'` in the default export asks for it. */
export function webglReasons(code: string): WebglReason[] {
  const out: (WebglReason & { at: number })[] = [];
  for (const [pattern, instead] of EACH) {
    const m = code.matchAll(pattern).next().value; if (!m) continue;
    const wanted = m[0] === 'renderer' && /^\s*:\s*['"]webgl['"]/.test(code.slice(m.index + 8));
    out.push({ found: m[0].slice(0, 60), line: code.slice(0, m.index).split('\n').length, instead, at: m.index, ...(wanted && { wanted }) });
  }
  return out.sort((a, b) => a.at - b.at).map(({ at: _, ...r }) => r);
}

const IMPORTS = {
  three: '/vendor/three/build/three.webgpu.js',
  'three/webgpu': '/vendor/three/build/three.webgpu.js',
  'three/tsl': '/vendor/three/build/three.tsl.js',
  'three/addons/': '/vendor/three/examples/jsm/',
};

/** The same page, with Three's WebGPU build behind the name 'three'. */
export const webgpuPage = (html: string): string =>
  html.replace(/(<script type="importmap">)[\s\S]*?(<\/script>)/, (_, open: string, close: string) => open + JSON.stringify({ imports: IMPORTS }) + close);
