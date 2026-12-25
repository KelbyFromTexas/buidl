// The WebGPU half of the renderer. Loaded only when the page's import map points 'three' at Three's WebGPU
// build (see server/webgpu.ts); the WebGL path in client.js never imports this file.
//
// Colours are finished inside each material, as WebGLRenderer does, instead of in Three's extra full-screen
// output pass. That pass tone-maps everything, and the kit's toon materials opt out with toneMapped: false.
import * as TSL from 'three/tsl';

const { Fn, uniform, attribute, vec3, vec4, float, mix, select, sin, cos, cross, dot, max, pow, floor, fract, fwidth,
  smoothstep, step, normalize, length, uv, output, positionLocal, positionGeometry, normalLocal, normalViewGeometry,
  positionWorld, materialColor, modelViewMatrix, cameraProjectionMatrix, renderGroup, toneMappingExposure,
  acesFilmicToneMapping, sRGBTransferOETF } = TSL;

// Shader programs are shared between materials of one kind, so values are read from the material being drawn.
const own = (first, read) => uniform(first).onObjectUpdate(({ material }) => read(material.gpu));
/** A reader for the values of one effect, wherever it stands among a material's effects. */
const reader = (name) => (key, first = 0) => own(first, (g) => g.effects.find((e) => e.name === name).values[key].value);

const turn = (v, axis, a) => v.mul(cos(a)).add(cross(axis, v).mul(sin(a))).add(axis.mul(dot(axis, v)).mul(float(1).sub(cos(a))));

/** The kit's animals: legs, head, tail and wings turn about their pivots. The same maths as DEFORM in kit.js. */
function limbs(of) {
  const part = attribute('aPart', 'float'), pivot = attribute('aPivot', 'vec3');
  const gait = of('uGait'), swing = of('uSwing'), head = of('uHead'), wag = of('uWag'), flap = of('uFlap');
  const angle = select(part.lessThan(2.5), sin(gait.add(part.sub(1).mul(3.14159))).mul(swing),
    select(part.lessThan(4.5), sin(gait.add(float(4).sub(part).mul(3.14159))).mul(swing),
      select(part.lessThan(5.5), head, select(part.lessThan(6.5), wag, select(part.lessThan(7.5), flap.negate(), flap)))))
    .mul(step(0.5, part)).toVar();
  const axis = select(part.lessThan(5.5), vec3(1, 0, 0), select(part.lessThan(6.5), vec3(0, 1, 0), vec3(0, 0, 1))).toVar();
  return { point: (p) => turn(p.sub(pivot), axis, angle).add(pivot), way: (n) => turn(n, axis, angle) };
}

const grain = Fn(([p]) => {
  const i = floor(p), t = fract(p), f = t.mul(t).mul(float(3).sub(t.mul(2)));
  const hash = (x, y) => fract(sin(dot(i.add(TSL.vec2(x, y)), TSL.vec2(127.1, 311.7))).mul(43758.5453));
  return mix(mix(hash(0, 0), hash(1, 0), f.x), mix(hash(0, 1), hash(1, 1), f.x), f.y);
});

const cell = Fn(([p]) => fract(sin(dot(p, vec3(127.1, 311.7, 74.7))).mul(43758.5453)));
const noise = Fn(([p]) => {
  const i = floor(p), t = fract(p), f = t.mul(t).mul(float(3).sub(t.mul(2))), at = (x, y, z) => cell(i.add(vec3(x, y, z)));
  const row = (y, z) => mix(at(0, y, z), at(1, y, z), f.x);
  return mix(mix(row(0, 0), row(1, 0), f.y), mix(row(0, 1), row(1, 1), f.y), f.z);
});

/**
 * The TSL recipe of every effect in materials.js, given the node material, a reader of its values and the plain values.
 * `m.before` holds what runs where the WebGL shaders have <begin_vertex>: ahead of skinning and instancing.
 */
export const RECIPES = {
  outline(m, of, values) {
    m.before.push(() => {
      let n = attribute('onormal', 'vec3');
      if (values.uGait) {
        const l = limbs(of);
        positionLocal.assign(l.point(positionLocal));
        n = l.way(n);
      }
      positionLocal.addAssign(n.mul(of('width')));
    });
  },
  animal(m, of) {
    m.before.push(() => {
      const l = limbs(of);
      positionLocal.assign(l.point(positionLocal));
      normalLocal.assign(l.way(normalLocal));
    });
  },
  sway(m, of, values) {
    m.before.push(() => {
      const time = of('time'), root = TSL.referenceAttribute('instanceMatrix', 'mat4').element(3);
      const w = sin(time.mul(1.9).add(root.x.mul(0.45)).add(root.z.mul(0.3))).add(sin(time.mul(3.7).add(root.z)).mul(0.4))
        .mul(of('amount')).mul(positionGeometry.y);
      positionLocal.addAssign(vec3(w, 0, w));
    });
    if (values.upright) m.normalNode = normalViewGeometry; // blades seen from behind stay lit like the ground
  },
  treeWind(m, of, values) {
    m.before.push(() => {
      const root = values.instanced ? TSL.modelWorldMatrix.mul(TSL.referenceAttribute('instanceMatrix', 'mat4').element(3)) : TSL.modelWorldMatrix.element(3);
      const t = of('time'), top = max(0, positionGeometry.y.sub(.25));
      const gust = sin(t.mul(1.1).add(root.x.mul(.17)).add(root.z.mul(.21))).add(sin(t.mul(2.7).add(root.z.mul(.31))).mul(.3));
      const bend = gust.mul(of('amount')).mul(top).mul(top).mul(.1);
      positionLocal.addAssign(vec3(bend,0,bend.mul(.4)));
    });
  },
  streamedGrass(m, of) {
    m.before.push(() => {
      const root = TSL.referenceAttribute('instanceMatrix', 'mat4').element(3);
      const center = TSL.modelWorldMatrix.mul(root).xz;
      const dist = length(center.sub(TSL.vec2(of('focusX'), of('focusZ'))));
      const range = of('range', 16), t = of('time').mul(of('speed', 1));
      const fade = float(1).sub(smoothstep(range.mul(.7), range, dist));
      const motion = float(1).sub(smoothstep(range.mul(.38), range.mul(.75), dist));
      const w = sin(t.mul(1.9).add(center.x.mul(.45)).add(center.y.mul(.3))).add(sin(t.mul(3.7).add(center.y)).mul(.4))
        .mul(of('amplitude')).mul(positionGeometry.y.mul(positionGeometry.y)).mul(motion);
      positionLocal.addAssign(vec3(w, 0, w.mul(.45)));
      positionLocal.mulAssign(fade);
    });
  },
  ground(m, of) {
    const at = positionGeometry.xz.toVarying();
    const fade = float(1).sub(smoothstep(0.2, 0.9, max(fwidth(at.x), fwidth(at.y)).mul(5)));
    const tone = grain(at.mul(5)).sub(0.5).mul(0.13).mul(fade).mul(of('grain', 1)).add(1);
    m.colorNode = vec4(materialColor.rgb.mul(tone), materialColor.a);
  },
  water(m, of) {
    const wave = of('wave'), time = of('time');
    m.before.push(() => {
      const x = positionGeometry.x.mul(0.6).add(time.mul(1.7)), z = positionGeometry.z.mul(0.8).add(time.mul(1.3));
      normalLocal.assign(normalize(vec3(cos(x).mul(wave).mul(-0.3), 1, sin(z).mul(wave).mul(0.4))));
      positionLocal.addAssign(vec3(0, sin(x).add(cos(z)).mul(wave).mul(0.5), 0));
    });
    const at = TSL.modelWorldMatrix.mul(vec4(positionGeometry, 1)).xz.toVarying();
    // bending the lines the ripples run along keeps them from looking like cloth
    const p = at.add(TSL.vec2(sin(at.y.mul(0.83).add(time.mul(0.4))).add(sin(at.x.mul(1.9).add(at.y)).mul(0.5)),
      cos(at.x.mul(0.71).sub(time.mul(0.3))).add(sin(at.y.mul(2.3).sub(at.x)).mul(0.5))).mul(0.6));
    const ripple = (x, y, speed) => TSL.vec2(x, y).mul(cos(p.x.mul(x).add(p.y.mul(y)).add(time.mul(speed)))).div(Math.hypot(x, y));
    const fade = of('ripples').mul(float(1).sub(smoothstep(0.05, 0.6, max(length(TSL.dFdx(at)), length(TSL.dFdy(at))))));
    const slope = ripple(2.3, 1.1, 1.3).add(ripple(-2.9, 4.1, 2.1).mul(0.8)).add(ripple(5.7, -3.9, 2.9).mul(0.6)).add(ripple(9.1, 7.3, 4.3).mul(0.4)).mul(0.1).mul(fade);
    m.normalNode = normalize(TSL.negateOnBackSide(normalViewGeometry).sub(TSL.cameraViewMatrix.mul(vec4(slope.x, 0, slope.y, 0)).xyz));
    const edge = of('mirror').mul(pow(float(1).sub(dot(TSL.normalView, TSL.positionViewDirection).abs().clamp(0, 1)), 4));
    m.colorNode = vec4(materialColor.rgb.mul(float(1).sub(edge)), materialColor.a);
    m.shine.push(of('sky', new m.Color()).mul(edge));
    m.opacityNode = mix(TSL.materialOpacity, 1, edge);
  },
  sky(m, of) {
    const t = pow(normalize(positionGeometry).toVarying().y.clamp(0, 1), 0.55);
    m.colorNode = mix(of('horizon', new m.Color()), of('top', new m.Color()), t);
    // always the farthest thing, however short a game makes its view
    const at = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(positionGeometry, 1))).toVar();
    m.vertexNode = vec4(at.xy, at.w, at.w);
  },
  halo(m, of) {
    const d = length(uv().sub(0.5)).mul(2);
    m.colorNode = vec4(of('color', new m.Color()), pow(max(0, float(1).sub(d)), 3).mul(0.42));
  },
  // WebGPU points are always one pixel, so each particle is a small square that faces the camera.
  points(m, of) {
    const centre = modelViewMatrix.mul(vec4(attribute('pointAt', 'vec3'), 1));
    // the size a WebGL point has, which leaves the field of view out
    const across = positionGeometry.xy.mul(of('size', 1)).div(cameraProjectionMatrix.element(1).element(1));
    m.vertexNode = cameraProjectionMatrix.mul(vec4(centre.xy.add(across), centre.zw));
    m.colorNode = materialColor.mul(attribute('pointColor', 'vec4'));
    m.viewDepth = centre.z.negate().toVarying(); // fog by where the particle is, not by its emitter
  },
  wave(m, of) {
    m.before.push(() => {
      const high = of('height'), k = float(6.28318).div(of('length', 1)), t = of('time').mul(of('speed'));
      const a = vec3(0.8, 0.5, 0.6).mul(k), b = vec3(-0.5, 0.9, 0.8).mul(k).mul(1.7);
      const x = dot(positionGeometry, a).add(t), y = dot(positionGeometry, b).add(t.mul(1.3));
      const slope = a.mul(cos(x)).add(b.mul(cos(y)).mul(0.4)).mul(high).toVar();
      positionLocal.addAssign(TSL.normalGeometry.mul(sin(x).add(sin(y).mul(0.4)).mul(high)));
      normalLocal.assign(normalize(normalLocal.sub(slope.sub(normalLocal.mul(dot(slope, normalLocal))))));
    });
  },
  wind(m, of) {
    m.before.push(() => {
      const w = sin(of('time').mul(of('speed')).mul(1.9).add(positionGeometry.x.mul(0.45)).add(positionGeometry.z.mul(0.3)))
        .mul(of('strength')).mul(max(positionGeometry.y, 0));
      positionLocal.addAssign(vec3(w, 0, w));
    });
  },
  rim(m, of) {
    const edge = float(1).sub(dot(TSL.normalView, TSL.positionViewDirection).abs().clamp(0, 1));
    m.shine.push(of('color', new m.Color()).mul(of('strength')).mul(pow(edge, of('power', 1))));
  },
  dissolve(m, of) {
    const amount = of('amount'), left = noise(positionGeometry.toVarying().mul(of('scale', 1))).sub(amount.mul(1.001));
    m.keep.push(left.greaterThanEqual(0));
    m.shine.push(of('color', new m.Color()).mul(2).mul(float(1).sub(smoothstep(0, 0.08, left))).mul(step(0.0001, amount)));
  },
};

/** Teaches Three's WebGPU renderer the engine's materials and its way of finishing colours. */
function teach(THREE, renderer, state) {
  const library = renderer.library, convert = library.fromMaterial.bind(library);
  const direct = uniform(1).setGroup(renderGroup).onRenderUpdate(() => state.direct);
  const fogOf = (first, read) => uniform(first).setGroup(renderGroup).onRenderUpdate(({ scene }) => (scene?.fog ? read(scene.fog) : undefined));
  const fogColor = fogOf(new THREE.Color(), (f) => f.color), fogNear = fogOf(1, (f) => f.near), fogFar = fogOf(1000, (f) => f.far),
    fogDensity = fogOf(0, (f) => f.density);
  const screen = (rgb, mapped) => mix(rgb, sRGBTransferOETF(mapped ? acesFilmicToneMapping(rgb, toneMappingExposure) : rgb), direct);

  function finish(m, mapped) {
    const base = Object.getPrototypeOf(m);
    m.setupPosition = function (builder) {
      for (const act of this.before) act();
      return base.setupPosition.call(this, builder);
    };
    m.setupOutput = function (builder, colour) {
      let rgb = colour.rgb;
      if (this.gpu?.forming) {
        const glow = own(new THREE.Color(), (g) => g.forming.glow);
        rgb = mix(rgb, glow, float(1).sub(smoothstep(0, 0.45, formingLeft())).mul(0.9));
      }
      rgb = screen(rgb, mapped);
      const fog = this.fog === true && builder.fogNode && builder.scene.fog;
      if (fog) {
        const deep = this.viewDepth ?? TSL.positionView.z.negate(), thick = fogDensity.mul(deep);
        rgb = mix(rgb, screen(fogColor, false), fog.isFogExp2 ? float(1).sub(TSL.exp(thick.mul(thick).negate())) : smoothstep(fogNear, fogFar, deep));
      }
      const out = vec4(rgb, colour.a);
      return this.premultipliedAlpha === true ? this.setupPremultipliedAlpha(builder, out) : out;
    };
    // Three skips the update of a plain material it sees no change in; ours have values it cannot see.
    m.setupObserver = function (builder) {
      const observer = base.setupObserver.call(this, builder);
      if (this.gpu) observer.hasNode = true;
      return observer;
    };
    return m;
  }

  library.fromMaterial = (material) => {
    if (material.isNodeMaterial) {
      // Three's own mesh for a picture as the background
      if (material.name === 'Background.material' && !material.finished) { material.before = []; finish(material, false); material.finished = true; }
      return material;
    }
    const gpu = material.gpu;
    let m;
    if (material.isShaderMaterial) {
      if (!gpu) return null;
      m = new THREE.MeshBasicNodeMaterial();
      for (const key of ['side', 'depthWrite', 'depthTest', 'transparent', 'blending', 'opacity', 'visible']) m[key] = material[key];
      m.fog = false; m.gpu = gpu;
    } else m = convert(material);
    if (!m) return m;
    m.Color = THREE.Color;
    m.before = []; m.shine = []; m.keep = [];
    for (const { name, values } of gpu?.effects ?? []) RECIPES[name](m, reader(name), values);
    if (gpu?.forming) m.keep.push(formingLeft().greaterThanEqual(0));
    if (m.shine.length) m.emissiveNode = m.shine.reduce((sum, light) => sum.add(light), TSL.materialEmissive);
    if (m.keep.length) m.maskNode = m.keep.reduce((all, one) => all.and(one));
    return finish(m, material.toneMapped !== false && !material.isShaderMaterial);
  };
}

/** How far a point is inside the part that has been built so far. */
const formingLeft = () => {
  const plane = own(new Vector4(), (g) => g.forming.at.set(g.forming.plane.normal.x, g.forming.plane.normal.y, g.forming.plane.normal.z, g.forming.plane.constant));
  return dot(positionWorld, plane.xyz).add(plane.w);
};
let Vector4;

export async function createGpu({ THREE, canvas }) {
  Vector4 = THREE.Vector4;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  const state = { direct: 1, lost: false };
  renderer.onDeviceLost = (info) => {
    state.lost = true; renderer._isDeviceLost = true;
    console.warn('Graphics device lost', info?.message);
  };
  await renderer.init();
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.ColorManagement.workingColorSpace; // `finish` has done both
  teach(THREE, renderer, state);

  // Flat backgrounds are a clear, not a material, so their colour is finished here.
  const render = renderer.render.bind(renderer), cleared = new THREE.Color();
  renderer.render = (scene, camera) => {
    const was = state.direct, background = scene.background;
    state.direct = renderer.getRenderTarget() === null ? 1 : 0;
    const swap = state.direct && background?.isColor;
    if (swap) scene.background = cleared.copy(background).convertLinearToSRGB();
    try { return render(scene, camera); } finally { state.direct = was; if (swap) scene.background = background; }
  };

  const device = renderer.backend.device, info = device?.adapterInfo;
  return {
    renderer,
    native: renderer.backend.isWebGPUBackend === true, // false: Three fell back to its own WebGL 2 backend
    textureLimit: device?.limits.maxTextureDimension2D ?? 4096,
    software: info?.isFallbackAdapter === true || /swiftshader|llvmpipe|basic render/i.test(`${info?.description} ${info?.architecture}`),
    get lost() { return state.lost; },
    /** Prepares what the camera sees now. Only a head start, so it never holds a game up for long or fails it. */
    warm: (scene, camera) => Promise.race([
      renderer.compileAsync(scene, camera).catch((e) => console.warn('Shaders were not prepared ahead', e)),
      new Promise((done) => { setTimeout(done, 4000); }),
    ]),
    /** Glow, in the shape client.js uses for the WebGL composer. */
    async glow(scene, camera, { strength, threshold, smooth }) {
      const [{ createRenderGraph }, { createPasses }] = await Promise.all([import('./render-graph.js'), import('./passes.js')]);
      const passes = await createPasses({ THREE, renderer, scene, camera, smooth }).load(), graph = createRenderGraph({ THREE, renderer });
      let soft = smooth;
      graph.set(passes.list({ smooth: soft }));
      return {
        set smooth(on) { if (on !== soft) graph.set(passes.list({ smooth: soft = on })); },
        render(s, t) { passes.strength.value = s; passes.threshold.value = t; graph.render(); },
        stats: () => graph.stats(),
        dispose() { graph.dispose(); passes.dispose(); },
      };
    },
  };
}
