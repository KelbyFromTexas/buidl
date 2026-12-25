// The material contract: what a surface does is a name and some values, never shader code. Each name has a GLSL recipe
// here for WebGL and a TSL recipe in webgpu.js for WebGPU, so whatever is described this way outlives the renderer.
export const CONTRACT_VERSION = 1;

// Animals are one mesh each; legs, head, tail and wings move in the vertex shader.
const LIMBS_HEAD = `
attribute float aPart; attribute vec3 aPivot;
uniform float uGait, uSwing, uHead, uWag, uFlap;
vec3 kitTurn(vec3 v, vec3 axis, float a) { return v * cos(a) + cross(axis, v) * sin(a) + axis * dot(axis, v) * (1.0 - cos(a)); }
`;
const LIMBS = (v, n) => `
if (aPart > 0.5) {
  vec3 axis = vec3(1.0, 0.0, 0.0); float a = 0.0;
  if (aPart < 2.5) a = sin(uGait + (aPart - 1.0) * 3.14159) * uSwing;
  else if (aPart < 4.5) a = sin(uGait + (4.0 - aPart) * 3.14159) * uSwing;
  else if (aPart < 5.5) a = uHead;
  else if (aPart < 6.5) { axis = vec3(0.0, 1.0, 0.0); a = uWag; }
  else { axis = vec3(0.0, 0.0, 1.0); a = (aPart < 7.5 ? -1.0 : 1.0) * uFlap; }
  ${v} = kitTurn(${v} - aPivot, axis, a) + aPivot;
  ${n} = kitTurn(${n}, axis, a);
}
`;

/**
 * `glsl` gives the pieces to put into Three's own shaders: vertexHead, normal (may change objectNormal), position (may
 * change transformed), fragmentHead, colour (may change diffuseColor), shading (may change normal), light (may change
 * totalEmissiveRadiance). `uniforms` maps a value to its name in that code. `options`, for the effects a game may use,
 * are [default, least, most], or a colour.
 */
export const EFFECTS = {
  // ---- the engine's own ----
  outline: {
    variant: (v) => (v.uGait ? 'limbs' : ''),
    uniforms: { width: 'outlineWidth' },
    glsl: (v) => ({
      vertexHead: 'attribute vec3 onormal;\nuniform float outlineWidth;\n' + (v.uGait ? LIMBS_HEAD : ''),
      position: ` vec3 kitN = onormal;\n ${v.uGait ? LIMBS('transformed', 'kitN') : ''}\n transformed += kitN * outlineWidth;`,
    }),
  },
  animal: {
    glsl: () => ({
      vertexHead: LIMBS_HEAD,
      normal: ` vec3 kitP = position;\n ${LIMBS('kitP', 'objectNormal')}`,
      position: ' transformed = kitP;',
    }),
  },
  crowd: { // bodies whose bones are read from a picture: a row for each moment, three numbers of four for each bone
    uniforms: { table: 'crowdTable', time: 'crowdTime' },
    glsl: () => ({
      vertexHead: `attribute vec4 crowdBone, crowdWeight, crowdState; uniform highp sampler2D crowdTable; uniform float crowdTime;
vec4 crowdA, crowdB, crowdC; float crowdKnown = 0.0;
void crowdPose() {
  if (crowdKnown > 0.5) return; crowdKnown = 1.0;
  float rows = abs(crowdState.y), at = max(0.0, (crowdTime - crowdState.z) * crowdState.w);
  at = crowdState.y < 0.0 ? min(at, rows - 1.001) : mod(at, rows);
  int first = int(crowdState.x), a = int(at), b = (a + 1) % int(rows); float k = at - float(a);
  crowdA = crowdB = crowdC = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    float w = crowdWeight[i]; if (w <= 0.0) continue; int x = int(crowdBone[i] + 0.5) * 3;
    crowdA += w * mix(texelFetch(crowdTable, ivec2(x, first + a), 0), texelFetch(crowdTable, ivec2(x, first + b), 0), k);
    crowdB += w * mix(texelFetch(crowdTable, ivec2(x + 1, first + a), 0), texelFetch(crowdTable, ivec2(x + 1, first + b), 0), k);
    crowdC += w * mix(texelFetch(crowdTable, ivec2(x + 2, first + a), 0), texelFetch(crowdTable, ivec2(x + 2, first + b), 0), k);
  }
}
`,
      normal: ' crowdPose(); objectNormal = normalize(vec3(dot(crowdA.xyz, objectNormal), dot(crowdB.xyz, objectNormal), dot(crowdC.xyz, objectNormal)));',
      position: ' crowdPose(); vec4 crowdP = vec4(transformed, 1.0); transformed = vec3(dot(crowdA, crowdP), dot(crowdB, crowdP), dot(crowdC, crowdP));',
    }),
  },
  sway: { // instanced plants
    variant: (v) => (v.upright ? 'upright' : ''),
    uniforms: { time: 'kitTime', amount: 'kitSway' },
    glsl: (v) => ({
      vertexHead: 'uniform float kitTime, kitSway;\n',
      position: `
        vec3 root = instanceMatrix[3].xyz;
        float w = sin(kitTime * 1.9 + root.x * 0.45 + root.z * 0.3) + 0.4 * sin(kitTime * 3.7 + root.z);
        transformed.xz += w * kitSway * position.y;`,
      // blades seen from behind would flip their up normal and go dark
      shading: v.upright ? ' normal = normalize(vNormal);' : '',
    }),
  },
  treeWind: {
    variant: v => v.instanced ? 'instanced' : '',
    uniforms: { time: 'treeWindTime', amount: 'treeWindAmount' },
    glsl: () => ({
      vertexHead: 'uniform float treeWindTime, treeWindAmount;\n',
      position: `
        vec3 treeRoot=modelMatrix[3].xyz;
        #ifdef USE_INSTANCING
          treeRoot=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz;
        #endif
        // Bend from the trunk root, with different phase per tree.
        float treeTop=max(0.,position.y-0.25);
        float gust=sin(treeWindTime*1.1+treeRoot.x*.17+treeRoot.z*.21)+.3*sin(treeWindTime*2.7+treeRoot.z*.31);
        float bend=gust*treeWindAmount*treeTop*treeTop*.1;
        transformed.xz+=vec2(bend,bend*.4);`,
    }),
  },
  streamedGrass: { // streamed visual cells; no simulation/collision mutation
    uniforms: { focusX: 'grassFocusX', focusZ: 'grassFocusZ', range: 'grassRange', time: 'grassTime', amplitude: 'grassAmplitude', speed: 'grassSpeed' },
    glsl: () => ({
      vertexHead: 'uniform float grassFocusX, grassFocusZ, grassRange, grassTime, grassAmplitude, grassSpeed;\n',
      position: `
        #ifdef USE_INSTANCING
          vec2 center=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xz;
          float dist=length(center-vec2(grassFocusX,grassFocusZ));
          float fade=1.-smoothstep(grassRange*.70,grassRange,dist);
          float motion=1.-smoothstep(grassRange*.38,grassRange*.75,dist);
          float w=(sin(grassTime*grassSpeed*1.9+center.x*.45+center.y*.3)+.4*sin(grassTime*grassSpeed*3.7+center.y))
            *grassAmplitude*position.y*position.y*motion;
          transformed.xz+=vec2(w,w*.45);
          transformed*=fade;
        #endif`,
    }),
  },
  ground: {
    uniforms: { grain: 'kitGroundGrain' },
    glsl: () => ({
      vertexHead: 'varying vec2 kitGroundUV;\n',
      position: ' kitGroundUV = position.xz;',
      fragmentHead: `varying vec2 kitGroundUV;
uniform float kitGroundGrain;
float kitGrain(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  float a = fract(sin(dot(i,vec2(127.1,311.7)))*43758.5453);
  float b = fract(sin(dot(i+vec2(1,0),vec2(127.1,311.7)))*43758.5453);
  float c = fract(sin(dot(i+vec2(0,1),vec2(127.1,311.7)))*43758.5453);
  float d = fract(sin(dot(i+vec2(1,1),vec2(127.1,311.7)))*43758.5453);
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
`,
      colour: `
  if (kitGroundGrain > 0.5) {
    float detailFade = 1.0 - smoothstep(0.2, 0.9, max(fwidth(kitGroundUV.x), fwidth(kitGroundUV.y)) * 5.0);
    if (detailFade > 0.0) diffuseColor.rgb *= 1.0 + (kitGrain(kitGroundUV * 5.0) - 0.5) * 0.13 * detailFade;
  }`,
    }),
  },
  water: { // two crossing waves, small ripples in the light only, and the sky at grazing angles
    uniforms: { wave: 'waterWave', time: 'waterTime', ripples: 'waterRipples', mirror: 'waterMirror', sky: 'waterSky' },
    glsl: () => ({
      vertexHead: 'uniform float waterWave, waterTime; varying vec2 waterAt;\n',
      normal: ` float waterX = position.x * 0.6 + waterTime * 1.7, waterZ = position.z * 0.8 + waterTime * 1.3;
 objectNormal = normalize(vec3(-cos(waterX) * waterWave * 0.3, 1.0, sin(waterZ) * waterWave * 0.4));`,
      position: ' transformed.y += (sin(waterX) + cos(waterZ)) * waterWave * 0.5; waterAt = (modelMatrix * vec4(position, 1.0)).xz;',
      fragmentHead: `varying vec2 waterAt; uniform float waterTime, waterRipples, waterMirror; uniform vec3 waterSky;
vec2 pumpRipple(vec2 p, vec2 way, float speed) { return way * cos(dot(p, way) + waterTime * speed) / length(way); }
`,
      shading: `
  float waterFade = waterRipples * (1.0 - smoothstep(0.05, 0.6, max(length(dFdx(waterAt)), length(dFdy(waterAt)))));
  // bending the lines the ripples run along keeps them from looking like cloth
  vec2 waterP = waterAt + vec2(sin(waterAt.y * 0.83 + waterTime * 0.4) + 0.5 * sin(waterAt.x * 1.9 + waterAt.y), cos(waterAt.x * 0.71 - waterTime * 0.3) + 0.5 * sin(waterAt.y * 2.3 - waterAt.x)) * 0.6;
  vec2 waterSlope = (pumpRipple(waterP, vec2(2.3, 1.1), 1.3) + pumpRipple(waterP, vec2(-2.9, 4.1), 2.1) * 0.8 + pumpRipple(waterP, vec2(5.7, -3.9), 2.9) * 0.6 + pumpRipple(waterP, vec2(9.1, 7.3), 4.3) * 0.4) * 0.1 * waterFade;
  normal = normalize(normal - (viewMatrix * vec4(waterSlope.x, 0.0, waterSlope.y, 0.0)).xyz);`,
      light: `
  float waterEdge = waterMirror * pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 4.0);
  diffuseColor = vec4(diffuseColor.rgb * (1.0 - waterEdge), mix(diffuseColor.a, 1.0, waterEdge));
  totalEmissiveRadiance += waterSky * waterEdge;`,
    }),
  },
  // Whole shaders of the engine: the ShaderMaterial that carries the name is the WebGL recipe.
  sky: { whole: true },
  halo: { whole: true },
  points: { whole: true }, // WebGL draws these with PointsMaterial
  pointsCPU: { whole: true }, // Bounded collision-aware WebGPU billboards use CPU-updated positions
  hole: { whole: true }, // only on WebGPU, for the far land of large worlds
  meadow: { whole: true }, // only on WebGPU; WebGL gets kit.grass

  // ---- for games: world.materials.effect(material, name, options) ----
  wave: {
    options: { height: [0.15, 0, 10], length: [6, 0.1, 500], speed: [1, 0, 20] },
    uniforms: { height: 'waveHeight', length: 'waveLength', speed: 'waveSpeed', time: 'waveTime' },
    glsl: () => ({
      vertexHead: `uniform float waveHeight, waveLength, waveSpeed, waveTime;
vec4 pumpWave(vec3 p) { // xyz: slope, w: height
  float k = 6.28318 / waveLength, t = waveTime * waveSpeed;
  vec3 a = vec3(0.8, 0.5, 0.6) * k, b = vec3(-0.5, 0.9, 0.8) * k * 1.7;
  float x = dot(p, a) + t, y = dot(p, b) + t * 1.3;
  return vec4((a * cos(x) + b * cos(y) * 0.4) * waveHeight, (sin(x) + 0.4 * sin(y)) * waveHeight);
}
`,
      normal: ' vec4 pumpW = pumpWave(position); objectNormal = normalize(objectNormal - (pumpW.xyz - objectNormal * dot(pumpW.xyz, objectNormal)));',
      position: ' transformed += normal * pumpWave(position).w;',
    }),
  },
  wind: {
    options: { strength: [0.1, 0, 5], speed: [1, 0, 20] },
    uniforms: { strength: 'windStrength', speed: 'windSpeed', time: 'windTime' },
    glsl: () => ({
      vertexHead: 'uniform float windStrength, windSpeed, windTime;\n',
      position: ' transformed.xz += sin(windTime * windSpeed * 1.9 + position.x * 0.45 + position.z * 0.3) * windStrength * max(position.y, 0.0);',
    }),
  },
  rim: {
    options: { color: 0x9fd8ff, strength: [1, 0, 20], power: [3, 0.5, 12] },
    uniforms: { color: 'rimColor', strength: 'rimStrength', power: 'rimPower' },
    glsl: () => ({
      fragmentHead: 'uniform vec3 rimColor; uniform float rimStrength, rimPower;\n',
      light: ' totalEmissiveRadiance += rimColor * rimStrength * pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), rimPower);',
    }),
  },
  dissolve: {
    options: { amount: [0, 0, 1], color: 0xffa040, scale: [4, 0.05, 100] },
    uniforms: { amount: 'dissolveAmount', color: 'dissolveColor', scale: 'dissolveScale' },
    glsl: () => ({
      vertexHead: 'varying vec3 dissolveAt;\n',
      position: ' dissolveAt = position;',
      fragmentHead: `varying vec3 dissolveAt; uniform float dissolveAmount, dissolveScale; uniform vec3 dissolveColor;
float pumpCell(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float pumpNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  vec4 z = vec4(mix(pumpCell(i), pumpCell(i + vec3(1,0,0)), f.x), mix(pumpCell(i + vec3(0,1,0)), pumpCell(i + vec3(1,1,0)), f.x),
    mix(pumpCell(i + vec3(0,0,1)), pumpCell(i + vec3(1,0,1)), f.x), mix(pumpCell(i + vec3(0,1,1)), pumpCell(i + vec3(1,1,1)), f.x));
  return mix(mix(z.x, z.y, f.y), mix(z.z, z.w, f.y), f.z);
}
`,
      colour: ' float dissolveLeft = pumpNoise(dissolveAt * dissolveScale) - dissolveAmount * 1.001; if (dissolveLeft < 0.0) discard;',
      light: ' totalEmissiveRadiance += dissolveColor * 2.0 * (1.0 - smoothstep(0.0, 0.08, dissolveLeft)) * step(0.0001, dissolveAmount);',
    }),
  },
};

const PLACES = [ // piece, shader, the part of Three's shader it follows
  ['normal', 'vertexShader', '#include <beginnormal_vertex>'], ['position', 'vertexShader', '#include <begin_vertex>'],
  ['colour', 'fragmentShader', '#include <color_fragment>'], ['shading', 'fragmentShader', '#include <normal_fragment_begin>'],
  ['light', 'fragmentShader', '#include <emissivemap_fragment>'],
];

function compile(effects, shader) {
  const parts = effects.map(({ name, values }) => {
    const { uniforms = {}, glsl } = EFFECTS[name];
    for (const key of Object.keys(values)) if (typeof values[key] === 'object') shader.uniforms[uniforms[key] ?? key] = values[key];
    return glsl(values);
  });
  const all = (piece) => parts.map((p) => p[piece]).filter(Boolean).join('\n');
  for (const [piece, stage, after] of PLACES) {
    const code = all(piece);
    if (code) shader[stage] = shader[stage].replace(after, () => `${after}\n${code}`);
  }
  shader.vertexShader = all('vertexHead') + shader.vertexShader;
  shader.fragmentShader = all('fragmentHead') + shader.fragmentShader;
}

/**
 * Gives a material an effect, for both renderers. `values` are { value } boxes, read again for every drawing, or plain
 * switches that never change. More than one effect may be described on one material.
 */
export function describe(material, name, values = {}) {
  const effect = EFFECTS[name];
  if (!effect) throw new Error(`Unknown material effect: ${name}`);
  const first = !material.gpu;
  const { effects } = material.gpu ??= { version: CONTRACT_VERSION, effects: [] };
  if (effects.some((e) => e.name === name)) throw new Error(`This material already has the effect "${name}"`);
  effects.push({ name, values });
  if (effect.whole) return material;
  if (first) {
    const before = material.onBeforeCompile, key = Object.hasOwn(material, 'onBeforeCompile') ? material.customProgramCacheKey() : '';
    material.onBeforeCompile = (shader, renderer) => { before?.call(material, shader, renderer); compile(effects, shader); };
    material.customProgramCacheKey = () => `${key}pump${CONTRACT_VERSION}:` +
      effects.map((e) => e.name + (EFFECTS[e.name].variant?.(e.values) || '')).join('+');
  }
  material.needsUpdate = true;
  return material;
}

const LIT = /^Mesh(Standard|Physical|Toon|Lambert|Phong)Material$/;
/** What in a scene one of the renderers could not draw, in plain words. Empty when it is all portable. */
export function unportable(scene) {
  const out = new Map();
  const add = (o, why) => { if (!out.has(why)) out.set(why, o.name || o.type); };
  scene.traverse((o) => {
    if (o.isLineLoop) add(o, 'LineLoop has no WebGPU form: use Line and repeat the first point');
    if (o.isPoints && o.geometry.attributes.position?.count) add(o, 'Points are one pixel wide on WebGPU: use world.fx.emitter or an InstancedMesh');
    if ((o.customDepthMaterial && !o.customDepthMaterial.gpu) || (o.customDistanceMaterial && !o.customDistanceMaterial.gpu)) add(o, 'custom shadow materials are WebGL only');
    for (const m of [o.material].flat()) {
      if (!m || m.gpu) continue;
      if (m.isShaderMaterial) add(o, `${m.type} is GLSL, which WebGPU cannot run: use world.materials.effect`);
      else if (Object.hasOwn(m, 'onBeforeCompile')) add(o, 'onBeforeCompile is ignored on WebGPU: use world.materials.effect');
      if (m.clippingPlanes?.length) add(o, 'clippingPlanes on a material are ignored on WebGPU');
    }
  });
  return [...out].map(([why, where]) => ({ where, why }));
}

/** world.materials */
export function createMaterials(world) {
  const { THREE } = world;
  let frozen = 0;
  const time = { get value() { return world.graphics?.reducedMotion ? frozen : (frozen = world.time); } };
  return {
    effects: Object.freeze(Object.keys(EFFECTS).filter((n) => EFFECTS[n].options)),
    effect(material, name, options = {}) {
      const known = Object.hasOwn(EFFECTS, name) && EFFECTS[name].options;
      if (!known) throw new Error(`Unknown effect "${name}". There are: ${this.effects.join(', ')}`);
      if (!LIT.test(material?.type)) throw new Error(`"${name}" needs a lit material such as MeshStandardMaterial`);
      const values = {}, bindings = new Map();
      for (const [key, rule] of Object.entries(known)) {
        if (!Array.isArray(rule)) { values[key] = { value: new THREE.Color(rule) }; continue; }
        let constant = rule[0], reading = false;
        const bounded = (v) => Math.min(rule[2], Math.max(rule[1], v));
        // A render-only read. Both GLSL uniforms and TSL recipes consume this same cell.
        // A broken source (or accidental recursive binding) retains the configured value.
        values[key] = {
          get value() {
            const source = bindings.get(key);
            if (!source || reading) return constant;
            reading = true;
            try { const value = source(); return Number.isFinite(value) ? bounded(value) : constant; }
            catch { return constant; }
            finally { reading = false; }
          },
          set value(v) { if (Number.isFinite(v)) constant = bounded(v); },
        };
      }
      const set = (next) => {
        for (const [key, v] of Object.entries(next ?? {})) {
          const rule = Object.hasOwn(known, key) && known[key];
          if (Array.isArray(rule)) { if (Number.isFinite(v)) values[key].value = Math.min(rule[2], Math.max(rule[1], v)); }
          else if (rule !== false && v !== undefined) values[key].value.set(v);
        }
      };
      set(options);
      if (EFFECTS[name].uniforms.time) values.time = time;
      describe(material, name, values);
      const get = (key) => Object.hasOwn(values, key) ? values[key].value : undefined;
      function bind(key, read) {
        if (!Object.hasOwn(known, key) || !Array.isArray(known[key])) throw new Error(`Unknown numeric effect option "${key}"`);
        if (typeof read !== 'function') throw new TypeError('A material binding requires a read function');
        const source = () => read();
        bindings.set(key, source);
        // An old disposer must not clear a replacement binding.
        return () => { if (bindings.get(key) === source) bindings.delete(key); };
      }
      return { material, set, get, bind, unbind: (key) => bindings.delete(key) };
    },
    /** For authors: what would not look the same in both renderers. */
    check: (scene = world.scene) => unportable(scene),
  };
}
