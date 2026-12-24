// Which renderer a game's page gets. Three has a WebGL build and a WebGPU build, and one page must use one of them
// for the engine, the game and every add-on, so it is settled here by the page's import map.

const ADDONS = 'loaders|utils|geometries|math|curves|controls|animation|libs|modifiers|environments|cameras';
/** What only the WebGL build has, or draws differently in the other: such games keep WebGL. */
const WEBGL_ONLY = new RegExp([
  String.raw`ShaderMaterial\b`, 'onBeforeCompile', String.raw`\bShader(?:Chunk|Lib)\b`, String.raw`\bUniforms(?:Lib|Utils)\b`,
  String.raw`\bWebGL\w`,
  // The premium extension still uses legacy shader hooks/depth targets. Preserve visuals rather than silently downgrade.
  String.raw`\b(?:atmospherics|terrainBlend|ambientOcclusion|spatialUpscale)\b`, String.raw`\.lighting\.(?:configure|bakedIrradiance|bakeStatic|applyLightmap|reflectionZone)\b`, String.raw`\bgl_[A-Z]`, 'EffectComposer', 'PMREMGenerator', 'clippingPlanes', 'transmission',
  String.raw`\bcustom(?:Depth|Distance)Material\b`, String.raw`\bPoints\s*\(`, 'PointsMaterial', String.raw`\bLineLoop\b`,
  String.raw`\brenderer\b(?!\??\.domElement)`, String.raw`three/(?!addons/(?:${ADDONS})/)`,
].join('|'));

export const needsWebGL = (code: string): boolean => WEBGL_ONLY.test(code);

const IMPORTS = {
  three: '/vendor/three/build/three.webgpu.js',
  'three/webgpu': '/vendor/three/build/three.webgpu.js',
  'three/tsl': '/vendor/three/build/three.tsl.js',
  'three/addons/': '/vendor/three/examples/jsm/',
};

/** The same page, with Three's WebGPU build behind the name 'three'. */
export const webgpuPage = (html: string): string =>
  html.replace(/(<script type="importmap">)[\s\S]*?(<\/script>)/, (_, open: string, close: string) => open + JSON.stringify({ imports: IMPORTS }) + close);
