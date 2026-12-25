// The WebGPU half of the renderer. Loaded only when the page's import map points 'three' at Three's WebGPU
// build (see server/webgpu.ts); the WebGL path in client.js never imports this file.
//
// Colours are finished inside each material, as WebGLRenderer does, instead of in Three's extra full-screen
// output pass. That pass tone-maps everything, and the kit's toon materials opt out with toneMapped: false.
import * as TSL from 'three/tsl';
import { cardKind } from './graphics.js';
import { clusteredLighting } from './lights.js';
import { createCulling } from './cull.js';
import { createFlocks } from './flock.js';
import { createLevels } from './lod.js';
import { floatingOrigin } from './origin.js';
import { sunShadows } from './shadows.js';
import { glossToAlpha } from './mirror.js';

const { Fn, uniform, attribute, vec3, vec4, float, mix, select, sin, cos, cross, dot, max, pow, floor, fract, fwidth,
  smoothstep, step, normalize, length, uv, output, positionLocal, positionGeometry, normalLocal, normalViewGeometry,
  positionWorld, materialColor, modelViewMatrix, cameraProjectionMatrix, renderGroup, toneMappingExposure,
  acesFilmicToneMapping, sRGBTransferOETF } = TSL;

// Shader programs are shared between materials of one kind, so values are read from the material being drawn.
const own = (first, read) => uniform(first).onObjectUpdate(({ material }) => read(material.gpu));
/** A reader for the values of one effect, wherever it stands among a material's effects. */
const reader = (name) => (key, first = 0) => own(first, (g) => g.effects.find((e) => e.name === name).values[key].value);

const turn = (v, axis, a) => v.mul(cos(a)).add(cross(axis, v).mul(sin(a))).add(axis.mul(dot(axis, v)).mul(float(1).sub(cos(a))));

/** The three rows of the matrix that moves this point: its bones, now, out of the picture of all movements. */
function crowdPose(table, time) {
  const { ivec2, int, textureLoad } = TSL, state = attribute('crowdState', 'vec4'), bones = attribute('crowdBone', 'vec4'), weights = attribute('crowdWeight', 'vec4');
  const rows = state.y.abs().toVar(), run = max(0, time.sub(state.z).mul(state.w)).toVar(), at = select(state.y.lessThan(0), run.min(rows.sub(1.001)), run.sub(run.div(rows).floor().mul(rows))).toVar();
  const a = int(at.floor()).toVar(), b = int(at.floor().add(1).mod(rows)).toVar(), first = int(state.x).toVar(), k = at.fract().toVar(), pose = [0, 1, 2].map(() => vec4(0).toVar());
  for (const i of ['x', 'y', 'z', 'w']) {
    const x = int(bones[i].add(0.5)).mul(3).toVar();
    pose.forEach((p, r) => p.addAssign(mix(textureLoad(table, ivec2(x.add(r), first.add(a))), textureLoad(table, ivec2(x.add(r), first.add(b))), k).mul(weights[i])));
  }
  return pose;
}
/** Where a crowd's shadow falls: Three asks for this place after it has set the instances out. */
const crowdShadow = (table, time) => {
  const now = uniform(0).setGroup(renderGroup).onRenderUpdate(() => time.value);
  return Fn(() => {
    const p = vec4(positionGeometry, 1), pose = crowdPose(table, now);
    return TSL.referenceAttribute('instanceMatrix', 'mat4').mul(vec4(dot(pose[0], p), dot(pose[1], p), dot(pose[2], p), 1)).xyz;
  })();
};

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
  crowd(m, of, values) { // see EFFECTS.crowd
    m.before.push(() => {
      const pose = crowdPose(values.table.value, of('time')), p = vec4(positionLocal, 1).toVar(), n = normalLocal.toVar();
      positionLocal.assign(vec3(dot(pose[0], p), dot(pose[1], p), dot(pose[2], p)));
      normalLocal.assign(normalize(vec3(dot(pose[0].xyz, n), dot(pose[1].xyz, n), dot(pose[2].xyz, n))));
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
  hole(m, of) { // nothing inside a rectangle
    const at = positionGeometry.xz.toVarying(), hole = of('hole', new Vector4());
    // Coarse land may lie above the finer land it meets, and one would look in under its edge: it dips there.
    m.before.push(() => {
      const p = positionGeometry.xz, step = of('step', 1), out = max(max(hole.x.sub(p.x), p.x.sub(hole.z)), max(hole.y.sub(p.y), p.y.sub(hole.w)));
      positionLocal.y.subAssign(step.mul(0.12).mul(float(1).sub(smoothstep(step, step.mul(3), out))));
    });
    m.keep.push(at.x.lessThan(hole.x).or(at.y.lessThan(hole.y)).or(at.x.greaterThan(hole.z)).or(at.y.greaterThan(hole.w)));
  },
  meadow(m, of) { // like sway, for tufts that are counted from a middle that moves
    m.before.push(() => {
      const time = of('time'), root = TSL.referenceAttribute('instanceMatrix', 'mat4').element(3).xz.add(of('from', new Vector2()));
      const w = sin(time.mul(1.9).add(root.x.mul(0.45)).add(root.y.mul(0.3))).add(sin(time.mul(3.7).add(root.y)).mul(0.4)).mul(of('amount')).mul(positionGeometry.y);
      positionLocal.addAssign(vec3(w, 0, w));
    });
    m.normalNode = normalViewGeometry;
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
  // Collision-aware particles keep CPU-integrated positions and colours instead of analytic trajectories.
  pointsCPU(m, of) {
    const centre = modelViewMatrix.mul(vec4(attribute('pointAt', 'vec3'), 1));
    const across = positionGeometry.xy.mul(of('size', 1)).div(cameraProjectionMatrix.element(1).element(1));
    m.vertexNode = cameraProjectionMatrix.mul(vec4(centre.xy.add(across), centre.zw));
    m.colorNode = materialColor.mul(attribute('pointColor', 'vec4'));
    m.viewDepth = centre.z.negate().toVarying();
  },
  // WebGPU points are always one pixel, so each particle is a small square that faces the camera.
  points(m, of) {
    // Its whole way follows from where, when and how it began; nothing is sent again while it flies.
    const from = attribute('pointFrom', 'vec4'), way = attribute('pointWay', 'vec4'), path = of('path', new Vector4()), look = of('look', new Vector4());
    const now = of('time'), old = now.sub(from.w).toVar(), t = old.div(path.x).toVar(), calm = way.w;
    const phase = float(TSL.instanceIndex).mod(1000).mul(2.39), swing = cos(from.w.mul(1.8).add(phase)).sub(cos(now.mul(1.8).add(phase))).div(1.8).mul(path.z).mul(float(1).sub(calm));
    const fall = path.y.mul(mix(1, 0.18, calm)).mul(old).mul(old).mul(0.5);
    const place = from.xyz.add(way.xyz.mul(old)).add(vec3(swing.add(path.w.mul(old)), fall.negate(), 0));
    const alive = step(0, t).mul(step(t, 1));
    const heat = float(1).sub(t).mul(float(1).sub(t)).mul(look.x);
    const fade = smoothstep(0, 1, t.mul(look.y)).mul(float(1).sub(smoothstep(0.48, 1, t))).mul(look.z).mul(mix(1, 0.72, calm));
    const centre = modelViewMatrix.mul(vec4(place, 1));
    // the size a WebGL point has, which leaves the field of view out
    const across = positionGeometry.xy.mul(of('size', 1)).mul(alive).div(cameraProjectionMatrix.element(1).element(1));
    m.vertexNode = cameraProjectionMatrix.mul(vec4(centre.xy.add(across), centre.zw));
    m.colorNode = materialColor.mul(vec4(vec3(heat.mul(0.2), heat.mul(2), heat.mul(3)).add(1), fade).toVarying());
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
  const mirror = uniform(0).setGroup(renderGroup).onRenderUpdate(() => state.mirror);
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
      // how shiny it is, for mirror.js; nothing else reads the alpha of an opaque thing
      const shiny = this.isMeshStandardNodeMaterial && !this.transparent && !this.alphaTest && !this.alphaHash;
      const gloss = shiny ? select(mirror.greaterThan(0), glossToAlpha(float(1).sub(TSL.roughness.div(0.5)).clamp(0, 1), TSL.metalness), colour.a) : colour.a;
      const out = vec4(rgb, gloss);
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
let Vector4, Vector2;

/** The name of the graphics card. WebGPU often tells only the maker, and AMD makes both kinds: then WebGL is asked once. */
function cardName(info) {
  const told = [info?.vendor, info?.architecture, info?.device, info?.description].filter(Boolean).join(' ');
  if (cardKind(told)) return told;
  try {
    const gl = document.createElement('canvas').getContext('webgl', { powerPreference: 'high-performance' }), ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name || told;
  } catch { return told; }
}

const NEW_THINGS_MS = 8; // script time a frame may spend on shaders for things that were never drawn yet

/**
 * While a game runs, things that are new get their shaders in the background and appear once those are ready, a moment
 * later, instead of stopping the game. Three can do this for compileAsync only; this opens the same path to drawing.
 * Things that were drawn before never disappear: if they need another shader, the frame waits for it as usual.
 */
function prepareInBackground(renderer, state) {
  const pipelines = renderer._pipelines, draw = renderer.renderObject?.bind(renderer);
  const stats = { late: 0, background: 0, waiting: 0 }; // late: shaders a running game had to wait for
  if (!draw || !pipelines?.getForRender || !pipelines.isReady || !pipelines.caches) return stats; // another Three
  const isReady = pipelines.isReady.bind(pipelines), seen = new WeakSet(), shadowed = new WeakSet();
  let fresh = null, spent = 0, depth = 0, missing = 0;
  state.missing = () => missing;
  pipelines.updateForRender = (item) => {
    const known = pipelines.caches.size, sink = fresh ? [] : null;
    pipelines.getForRender(item, sink);
    if (state.live && !state.warming && pipelines.caches.size > known) stats[fresh ? 'background' : 'late']++;
  };
  pipelines.isReady = (item) => { const ok = isReady(item); if (!ok && fresh) fresh.missing = true; return ok; };
  // Three's own onAfterRender also comes for things that were left out because their shaders are not ready
  renderer.crowdShadow = crowdShadow;
  const awaited = renderer.awaited = new Map(); // object -> what to do once it is really in the picture
  const arrived = (object, scene) => { if (awaited.size && !scene?.overrideMaterial) { const then = awaited.get(object); if (then) { awaited.delete(object); then(); } } };
  renderer.renderObject = (object, scene, camera, ...others) => {
    const rest = [camera, ...others], found = state.live && !state.warming ? state.instead?.(object, scene, camera) : null, chosen = found && (Array.isArray(found) ? found : [found]);
    const drawn = scene?.overrideMaterial ? shadowed : seen;
    if (chosen) {
      // Three does not count what the card decides itself. Reported as before: every instance the game has.
      const count = () => chosen[0].geometry.indirect && renderer.info.update(object, (object.geometry.index ?? object.geometry.attributes.position).count, object.count);
      if (chosen.every((c) => drawn.has(c))) { for (const c of chosen) draw(c, scene, ...rest); count(); arrived(object, scene); return; }
      // until its shaders are ready the whole mesh is drawn as before
      const outer = fresh, mine = fresh = { missing: false };
      try { for (const c of chosen) draw(c, scene, ...rest); } finally { fresh = outer; }
      if (!mine.missing) { for (const c of chosen) drawn.add(c); count(); arrived(object, scene); return; }
    }
    if (!state.live || state.warming || object.isQuadMesh || drawn.has(object)) {
      // a known thing may draw shadows of new ones on the way, and the other way round
      const outer = fresh; fresh = null;
      try { draw(object, scene, ...rest); } finally { fresh = outer; }
      if (!state.warming) { drawn.add(object); arrived(object, scene); }
      return;
    }
    if (spent > NEW_THINGS_MS) { stats.waiting++; missing++; return; }
    const outer = fresh, mine = fresh = { missing: false }, from = performance.now();
    depth++;
    try { draw(object, scene, ...rest); } finally { fresh = outer; if (!--depth) spent += performance.now() - from; }
    if (mine.missing) { stats.waiting++; missing++; } else { drawn.add(object); arrived(object, scene); }
  };
  state.ready = (object, scene) => (scene?.overrideMaterial ? shadowed : seen).has(object);
  state.known = (object, scene) => { (scene?.overrideMaterial ? shadowed : seen).add(object); };
  state.newFrame = () => { spent = 0; stats.waiting = 0; };
  return stats;
}

export async function createGpu({ THREE, canvas, scene: world, camera: eye }) {
  Vector4 = THREE.Vector4; Vector2 = THREE.Vector2;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  const state = { direct: 1, lost: false, live: false, warming: false, finished: false, mirror: 0, newFrame() {} };
  renderer.onDeviceLost = (info) => {
    state.lost = true; renderer._isDeviceLost = true;
    console.warn('Graphics device lost', info?.message);
  };
  const origin = floatingOrigin({ THREE, renderer });
  await renderer.init();
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.ColorManagement.workingColorSpace; // `finish` has done both
  teach(THREE, renderer, state);
  const shaders = prepareInBackground(renderer, state);
  if (renderer.backend.isWebGPUBackend) {
    const { width, height } = globalThis.screen, scale = Math.min(2, globalThis.devicePixelRatio || 1);
    renderer.lighting = await clusteredLighting((scene) => scene === world(), { width: width * scale, height: height * scale }, shaders.shadows = sunShadows());
    if (state.missing) shaders.shadows.missing = state.missing;
  }

  const levels = renderer.backend.isWebGPUBackend && state.ready ? createLevels({ THREE, renderer }) : null;
  const culling = renderer.backend.isWebGPUBackend ? createCulling({ THREE, renderer, levels }) : null;
  if (culling) { state.instead = culling.instead; shaders.culling = culling.stats; }
  if (levels) {
    shaders.levels = levels.stats;
    state.instead = (object, scene, camera) => culling.instead(object, scene, camera) ?? (scene === world() ? levels.instead(object, camera) : null);
  }

  const flocks = culling && state.ready && renderer._renderObjects ? createFlocks({ THREE, ready: state.ready, known: state.known }) : null;
  if (flocks) {
    const each = renderer._renderObjects.bind(renderer);
    shaders.flocks = flocks.stats; Object.defineProperty(flocks.stats, 'control', { value: flocks });
    renderer._renderObjects = (list, camera, scene, lights, pass = null) => {
      if (flocks.off || scene !== world() || pass !== null) return each(list, camera, scene, lights, pass);
      return each(flocks.gather(list, camera, scene, !state.live || state.warming, (items) => each(items, camera, scene, lights)), camera, scene, lights);
    };
  }

  let land = null; // what the card places itself, before each picture
  // Flat backgrounds are a clear, not a material, so their colour is finished here.
  const render = renderer.render.bind(renderer), cleared = new THREE.Color();
  renderer.render = (scene, camera) => {
    if (state.direct && renderer.getRenderTarget() === null) state.newFrame();
    const was = state.direct, background = scene.background;
    state.direct = renderer.getRenderTarget() === null || state.finished ? 1 : 0;
    const swap = state.direct && background?.isColor;
    const choose = culling && state.live && scene === world() && camera === eye?.(), moves = scene.matrixWorldAutoUpdate;
    if (scene === world() && camera === eye?.()) {
      if (camera.parent === null && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
      origin.follow(camera);
    }
    if (flocks && state.live && scene === world() && camera === eye?.()) flocks.newFrame();
    if (levels && state.live && scene === world() && camera === eye?.()) levels.newFrame();
    if (land && scene === world() && camera === eye?.()) { if (moves) scene.updateMatrixWorld(); land(camera, !state.live); }
    if (choose) {
      // it needs to know where everything is, so that is worked out here instead of in the drawing
      if (moves) scene.updateMatrixWorld();
      if (camera.parent === null && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
      culling.begin(scene, camera); scene.matrixWorldAutoUpdate = false;
    }
    if (swap) scene.background = cleared.copy(background).convertLinearToSRGB();
    try { return render(scene, camera); } finally {
      state.direct = was; if (swap) scene.background = background;
      if (choose) { culling.end(); scene.matrixWorldAutoUpdate = moves; }
    }
  };

  // Three lists what to prepare before its first pause, so only that part must not count as drawing. Unlike when it draws,
  // it then takes every target to have depth, and every pass to the screen to have several samples.
  const compile = (scene, camera) => {
    const target = renderer.getRenderTarget(), { depth } = renderer;
    state.warming = true;
    if (target) renderer.depth = target.depthBuffer;
    else if (scene.isQuadMesh && renderer._renderContexts) renderer._renderContexts.get(null, renderer._mrt, renderer._callDepth + 1, camera).fullscreenPass = true;
    try { return renderer.compileAsync(scene, camera); } finally { state.warming = false; renderer.depth = depth; }
  };
  /** Only a head start, so it never holds a game up for long or fails it. */
  const headStart = (work) => Promise.race([
    work.catch((e) => console.warn('Shaders were not prepared ahead', e)), new Promise((done) => { setTimeout(done, 4000); }),
  ]);

  let probes = null, meadows = null, horizon = null;
  const device = renderer.backend.device, info = device?.adapterInfo;
  return {
    card: cardName(info),
    renderer,
    native: renderer.backend.isWebGPUBackend === true, // false: Three fell back to its own WebGL 2 backend
    textureLimit: device?.limits.maxTextureDimension2D ?? 4096,
    software: info?.isFallbackAdapter === true || /swiftshader|llvmpipe|basic render/i.test(`${info?.description} ${info?.architecture}`),
    get lost() { return state.lost; },
    shaders, culling,
    /** Light probes, once a game has asked for some. Their lights change every shader, so this waits until they are there. */
    async probes(world) {
      if (!renderer.backend.isWebGPUBackend || !world.lightProbes.length) return;
      const { createProbes } = await import('./probes.js');
      probes ??= createProbes({ THREE, renderer, lighting: renderer.lighting, sun: shaders.shadows, state, compile });
      probes.sync(world); shaders.probes = probes.stats;
    },
    /** What the card places itself: grass (kit.meadow) and far land (largeWorld.build({ horizon })). */
    async land(game) {
      if (!renderer.backend.isWebGPUBackend) return;
      if (game.meadows?.length && !meadows) {
        meadows = (await import('./meadow.js')).createMeadows({ THREE, renderer });
        shaders.meadows = meadows.stats; Object.defineProperty(meadows.stats, 'control', { value: meadows });
      }
      if (game.horizon && !horizon) {
        const [{ createHorizon }, { describe }] = await Promise.all([import('./horizon.js'), import('./materials.js')]);
        horizon = createHorizon({ THREE, renderer, describe });
        shaders.horizon = horizon.stats; Object.defineProperty(horizon.stats, 'control', { value: horizon });
      }
      if (!meadows && !horizon) return;
      land = (camera, sure) => {
        horizon?.update(game.horizon ?? null, camera);
        if (meadows && (game.meadows.length || meadows.stats.meadows)) meadows.update(game.meadows, camera, game.graphics?.tier, sure);
      };
      if (eye?.()) { game.scene.updateMatrixWorld(); eye().updateMatrixWorld(); land(eye(), true); }
    },
    wantsLand: (game) => (game.meadows?.length > 0 && !meadows) || (!!game.horizon && !horizon),
    get hasProbes() { return probes !== null; },
    bakeProbes(world) { probes?.sync(world); probes?.step(world); },
    /** From the first complete picture on, new things may appear a moment late but never stop the game. */
    set live(on) { state.live = on; },
    /** Prepares what the camera sees now. */
    warm: (scene, camera) => headStart(compile(scene, camera)),
    /** Screen effects, in the shape client.js uses for the WebGL composer. `key` says which passes it was made with. */
    async effects(scene, camera, wanted) {
      const [{ createRenderGraph }, { createPasses }] = await Promise.all([import('./render-graph.js'), import('./passes.js')]);
      const { key, glow, on, smooth } = wanted;
      let { scale } = wanted;
      const passes = await createPasses({ THREE, renderer, scene, camera, smooth, compile, finish: (on) => { state.finished = on; }, shadows: shaders.shadows }).load(), graph = createRenderGraph({ THREE, renderer });
      const set = (w) => {
        passes.strength.value = w.bloom; passes.threshold.value = w.threshold;
        passes.ambient.dark.value = w.occlusion; passes.ambient.light.value = w.bounce; passes.ambient.slices.value = w.fine ? 2 : 1;
        passes.ambient.mirror.strength.value = state.mirror = w.reflect; passes.ambient.air.haze.value = w.haze;
        passes.ambient.air.low.value = w.hazeTop * 0.5; passes.ambient.air.high.value = w.hazeTop;
      };
      graph.set(passes.list({ glow, on, smooth, scale })); set(wanted);
      await headStart(graph.prepare());
      return {
        key, render(w) { set(w); // Same shaders, smaller pictures. To begin or stop adding frames up takes other passes, which are still being made.
          if (scale && w.scale && w.scale !== scale) graph.set(passes.list({ glow, on, smooth, scale: scale = w.scale }));
          graph.render(); },
        stats: () => ({ ...graph.stats(), scale, movers: passes.time.stats.movers }),
        dispose() { state.mirror = 0; graph.dispose(); passes.dispose(); },
      };
    },
  };
}
