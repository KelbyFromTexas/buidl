// Light that does not come straight from a lamp, worked out from what is on the screen (WebGPU, for passes.js): places
// that little light can reach get darker, and lit things near by lend their colour. After "Screen Space Indirect
// Lighting with Visibility Bitmask" (Therrien, Levesque, Gilet 2023): every direction around a point is one of 32 bits.
import * as TSL from 'three/tsl';
import { createMirror } from './mirror.js';
import { createAir } from './air.js';

const { Fn, If, Loop, Continue, float, int, uint, vec2, vec3, vec4, ivec2, mix, max, min, abs, exp, dot, cross, normalize, length, sin, cos, atan, sqrt,
  smoothstep, uniform, screenCoordinate, interleavedGradientNoise, countOneBits, select } = TSL;

export const REACH = { dark: 1.6, light: 4, thick: 0.4, from: 35, to: 70 }; // metres; both fade out between `from` and `to` metres away
const STEPS = 6, SKY = 1e5, HALF_PI = Math.PI / 2;

/** `finished`: colours come as they go on the screen, tone-mapped where the material wants it, instead of as plain light. */
export function createAmbient({ THREE, screen, camera, scene, shadows }) {
  let finished = false;
  const plain = (rgb) => (finished ? TSL.sRGBTransferEOTF(rgb) : rgb);
  const dark = uniform(0), light = uniform(0), slices = uniform(2, 'int');
  const eye = uniform(new THREE.Matrix4()), across = uniform(1), up = uniform(1), near = uniform(0.1), far = uniform(1000);
  const thin = uniform(0), from = uniform(1), to = uniform(1), misty = uniform(0); // fog
  const look = () => { const p = camera.projectionMatrix.elements; across.value = 1 / p[0]; up.value = 1 / p[5]; near.value = camera.near; far.value = camera.far; eye.value.copy(camera.matrixWorld); tick.value = moving ? (tick.value + 1) % 64 : 0; };

  const away = (depth) => TSL.perspectiveDepthToViewZ(depth, near, far).negate();
  /** The place, as the camera sees it, of a pixel of a picture of `size` that is `d` metres away. */
  const place = (pixel, size, d) => {
    const at = pixel.add(0.5).div(size).mul(2).sub(1);
    return vec3(at.x.mul(across), at.y.mul(up).negate(), -1).mul(d);
  };
  // where frames are added up, each has another grain
  const tick = uniform(0), grain = () => interleavedGradientNoise(screenCoordinate.xy.add(tick.mul(5.588238)));
  let moving = false;
  const half = { scale: 0.5, type: 'float' };
  const mirror = createMirror({ grain, screen, place, plain, lens: { x: across, y: up }, eye, camera, far: float(REACH.to) });
  const air = createAir({ grain, THREE, screen, place, eye, camera, scene, shadows });

  // which way every second pixel faces, and how far away it is
  const form = screen('ambient: form', [['scene', 'depth']], { form: half }, (depth) => Fn(() => {
    const size = ivec2(depth.size()), at = ivec2(screenCoordinate.xy).mul(2).min(size.sub(2)).toVar();
    const raw = depth.load(at).x.toVar(), d = away(raw).toVar();
    const look = (x, y) => { const p = at.add(ivec2(x, y)).clamp(ivec2(0), size.sub(1)); return place(vec2(p), vec2(size), away(depth.load(p).x)); };
    const here = place(vec2(at), vec2(size), d).toVar();
    // the neighbour on the same surface is the one that is less far off in depth; at the edge of the screen there is only one
    const nearer = (a, b, edge) => { const p = a.toVar(), q = b.toVar(); return select(edge.not().and(abs(p.z.sub(here.z)).lessThan(abs(q.z.sub(here.z)))), here.sub(p), q.sub(here)); };
    const x = nearer(look(-1, 0), look(1, 0), at.x.equal(0)), y = nearer(look(0, 1), look(0, -1), at.y.equal(0)).toVar();
    If(at.y.equal(0), () => { y.assign(here.sub(look(0, 1))); });
    return vec4(normalize(cross(x, y)), select(raw.greaterThanEqual(1), float(SKY), d));
  })(), look);

  const gather = () => screen(`ambient: gather${finished ? ' finished' : ''}`, ['form', 'scene'], { gathered: { scale: 0.5 } }, (form, seen) => Fn(() => {
    const size = ivec2(form.size()), pixel = ivec2(screenCoordinate.xy).toVar(), me = form.load(pixel).toVar(), d = me.w;
    const lit = vec3(0).toVar(), shut = float(0).toVar(), whole = float(0).toVar();
    If(d.lessThan(REACH.to), () => {
      const here = place(vec2(pixel), vec2(size), d).toVar(), normal = me.xyz, toEye = normalize(here.negate()).toVar();
      const reach = float(REACH.light).div(up).mul(float(size.y)).mul(0.5).div(d).min(float(size.y).mul(0.4)).toVar(); // in pixels
      const noise = grain().toVar();
      const start = float(pixel.x.mul(2).add(pixel.y).bitAnd(3)).add(0.5).div(4).toVar();
      Loop({ start: int(0), end: slices, type: 'int', condition: '<' }, ({ i }) => {
        const turn = float(i).add(noise).mul(Math.PI).div(float(slices)), way = vec2(cos(turn), sin(turn)).toVar();
        const side = normalize(cross(vec3(way, 0), toEye)).toVar(), along = cross(toEye, side).toVar();
        const flat = normal.sub(side.mul(dot(normal, side))).toVar(), weight = length(flat);
        const lean = atan(dot(flat, along), dot(flat, toEye)).toVar();
        // cosine-weighted: equal numbers of bits stand for equal amounts of light
        const bit = (v) => sin(atan(dot(v, along), dot(v, toEye)).sub(lean).clamp(-HALF_PI, HALF_PI)).mul(0.5).add(0.5);
        const near = uint(0).toVar(), all = uint(0).toVar(), sum = vec3(0).toVar();
        for (const sign of [1, -1]) Loop({ start: int(0), end: int(STEPS), type: 'int', condition: '<' }, ({ i: k }) => {
          const part = float(k).add(start).div(STEPS), off = max(part.mul(part).mul(reach), float(k).add(1)).mul(sign);
          const p = pixel.add(ivec2(way.mul(vec2(off, off.negate())).round())).toVar();
          If(p.x.lessThan(0).or(p.y.lessThan(0)).or(p.x.greaterThanEqual(size.x)).or(p.y.greaterThanEqual(size.y)), () => { Continue(); });
          const it = form.load(p).toVar(), there = place(vec2(p), vec2(size), it.w).sub(here).toVar(), distance = length(there).toVar();
          If(it.w.greaterThanEqual(SKY).or(distance.greaterThan(REACH.light)), () => { Continue(); });
          const a = bit(there).toVar(), b = bit(there.sub(toEye.mul(REACH.thick))).toVar();
          const first = uint(min(a, b).mul(32).floor().clamp(0, 31)).toVar(), count = uint(abs(a.sub(b)).mul(32).add(0.5).floor().clamp(0, 32)).toVar();
          If(count.equal(uint(0)), () => { Continue(); });
          const bits = uint(0xffffffff).shiftRight(uint(32).sub(count)).shiftLeft(first).toVar(), fresh = bits.bitAnd(all.bitNot());
          // what faces away from here sends nothing here
          const facing = smoothstep(0, 0.2, dot(it.xyz, there.negate()).div(distance));
          sum.addAssign(plain(seen.sample(vec2(p).add(0.5).div(vec2(size))).rgb.clamp(0, 4)).mul(float(countOneBits(fresh)).div(32)).mul(facing));
          all.assign(all.bitOr(bits));
          If(distance.lessThan(REACH.dark), () => { near.assign(near.bitOr(bits)); });
        });
        shut.addAssign(float(countOneBits(near)).div(32).mul(weight)); lit.addAssign(sum.mul(weight)); whole.addAssign(weight);
      });
    });
    const w = max(whole, 0.001);
    return vec4(lit.div(w), float(1).sub(shut.div(w)));
  })());

  /** Evens out the grain, but only along one surface. */
  const even = (name, source, target, x, y) => screen(name, [source, 'form'], { [target]: { scale: 0.5 } }, (seen, form) => Fn(() => {
    const size = ivec2(form.size()), pixel = ivec2(screenCoordinate.xy).toVar(), me = form.load(pixel).toVar();
    const sum = seen.load(pixel).toVar(), whole = float(1).toVar();
    for (const i of [-3, -2, -1, 1, 2, 3]) {
      const p = pixel.add(ivec2(x * i, y * i)).clamp(ivec2(0), size.sub(1)).toVar(), it = form.load(p).toVar();
      const w = max(dot(it.xyz, me.xyz), 0).pow(8).mul(exp(abs(it.w.sub(me.w)).div(me.w).mul(-60))).mul(1 - Math.abs(i) / 5);
      sum.addAssign(seen.load(p).mul(w)); whole.addAssign(w);
    }
    return sum.div(whole);
  })());

  return {
    dark, light, slices, mirror, air,
    set moving(on) { moving = on; },
    set finished(on) { finished = on; }, plain,
    /** `on`: which of ambient, mirror and air are wanted. */
    passes: (on) => [form,
      ...(on.ambient ? [gather(), even('ambient: across', 'gathered', 'half-even', 1, 0), even('ambient: down', 'half-even', 'ambient', 0, 1)] : []),
      ...(on.mirror ? [mirror.gather(finished), even('mirror: across', 'mirrored', 'half-mirror', 1, 0), even('mirror: down', 'half-mirror', 'mirror', 0, 1)] : []),
      ...(on.air ? [air.pass, even('air: across', 'air', 'half-air', 1, 0), even('air: down', 'half-air', 'mist', 0, 1)] : [])],
    reads: (on) => [['scene', 'depth'], 'form', ...(on.ambient ? ['ambient'] : []), ...(on.mirror ? ['mirror'] : []), ...(on.air ? ['mist'] : [])],
    dispose() { air.dispose(); },
    fog(fog) { thin.value = fog?.isFogExp2 ? fog.density : 0; misty.value = fog && !fog.isFogExp2 ? 1 : 0; if (misty.value) { from.value = fog.near; to.value = fog.far; } },
    /** The finished picture's colour, with the small pictures laid over it surface by surface. */
    apply: (on, seen, depth, form, ...small) => {
      const colour = plain(seen.rgb).toVar();
      const size = vec2(form.size()), raw = depth.load(ivec2(screenCoordinate.xy)).x.toVar(), d = select(raw.greaterThanEqual(1), float(SKY), away(raw)).toVar();
      const at = screenCoordinate.xy.div(2).sub(0.25).toVar(), corner = at.sub(0.5).floor().toVar(), part = at.sub(0.5).sub(corner).toVar();
      const sums = small.map(() => vec4(0).toVar()), facing = vec3(0).toVar(), whole = float(0).toVar();
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const p = ivec2(corner.add(vec2(x, y)).clamp(vec2(0), size.sub(1)));
        const it = form.load(p).toVar(), w = (x ? part.x : part.x.oneMinus()).mul(y ? part.y : part.y.oneMinus()).add(0.02)
          .mul(exp(abs(it.w.sub(d).div(d)).mul(-40)).add(0.0001)).toVar();
        small.forEach((picture, i) => { sums[i].addAssign(picture.load(p).mul(w)); });
        facing.addAssign(it.xyz.mul(w)); whole.addAssign(w);
      }
      const next = () => sums.shift().div(whole).toVar(), bright = max(colour.r, max(colour.g, colour.b)).toVar();
      const deep = thin.mul(d), clear = exp(deep.mul(deep).negate()).mul(float(1).sub(smoothstep(from, max(to, from.add(0.01)), d).mul(misty)));
      const strong = smoothstep(REACH.from, REACH.to, d).oneMinus().mul(clear).toVar();
      if (on.ambient) {
        const soft = next();
        // A lamp's own light is not blocked by what is near, so bright places darken less.
        const shade = mix(1, soft.a, dark.mul(strong).mul(smoothstep(0.35, 1.4, bright).mul(0.6).oneMinus()));
        // The surface's own colour is not known here, only its lit one: take its tint and a middling brightness.
        colour.assign(colour.mul(shade).add(soft.rgb.mul(colour.div(max(bright, 0.02))).mul(0.55).mul(light).mul(strong)));
      }
      if (on.mirror) {
        const pixel = screenCoordinate.xy.floor(), toEye = normalize(place(pixel, vec2(depth.size()), float(1)).negate());
        colour.assign(mirror.apply(colour, next().mul(strong), seen.a, normalize(facing), toEye));
      }
      if (on.air) { const mist = next(); colour.assign(colour.mul(mist.a).add(mist.rgb)); }
      return colour;
    },
  };
}
