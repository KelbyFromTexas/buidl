// Reflections of what is on the screen (WebGPU, for ambient.js). Opaque materials leave how shiny they are in the alpha
// of the scene's picture (see `finish` in webgpu.js). Where a ray finds nothing, the material's own reflection of the
// environment stays, so there is never a hole.
import * as TSL from 'three/tsl';

const { Fn, If, Loop, Break, float, int, vec2, vec3, vec4, ivec2, mix, max, min, abs, dot, normalize, reflect, sin, cos, smoothstep, uniform, screenCoordinate,
  select } = TSL;
const STEPS = 30, FINER = 5, REACH = 45;

/** Alpha: 0 to 0.3 shiny, 0 being water; 0.7 to 0.9 shiny metal; anything else is dull. `smooth` is 0 to 1. */
export const glossToAlpha = (smooth, metal) => select(smooth.lessThanEqual(0.01), float(1), select(metal.greaterThan(0.5), float(0.9).sub(smooth.mul(0.2)), float(0.31).sub(smooth.mul(0.3))));
const glossOf = (alpha) => {
  const metal = alpha.greaterThan(0.69).and(alpha.lessThan(0.9)), plain = alpha.lessThan(0.31);
  return { metal, water: alpha.lessThan(0.004), smooth: select(plain, float(0.31).sub(alpha).div(0.3), select(metal, float(0.9).sub(alpha).div(0.2), 0)).clamp(0, 1) };
};

export function createMirror({ grain, screen, place, plain, lens, eye, camera, far }) {
  const strength = uniform(0), time = uniform(0);
  const gather = (finished) => screen(`mirror: look${finished ? ' finished' : ''}`, ['form', 'scene'], { mirrored: { scale: 0.5 } }, (form, seen) => Fn(() => {
    const size = ivec2(form.size()), pixel = ivec2(screenCoordinate.xy).toVar(), me = form.load(pixel).toVar(), d = me.w, out = vec4(0).toVar();
    const { smooth, water } = glossOf(seen.load(pixel.mul(2)).a.toVar()), shine = smooth.toVar();
    If(shine.greaterThan(0).and(d.lessThan(far)), () => {
      const here = place(vec2(pixel), vec2(size), d).toVar(), normal = me.xyz.toVar();
      // only flat things: a bent surface has the normals of its triangles here, and its reflection would break up
      const next = (x, y) => form.load(pixel.add(ivec2(x, y)).clamp(ivec2(0), size.sub(1)));
      const bent = min(dot(next(2, 0).xyz, normal), min(dot(next(-2, 0).xyz, normal), min(dot(next(0, 2).xyz, normal), dot(next(0, -2).xyz, normal))));
      If(water, () => {
        const at = eye.mul(vec4(here, 1)).xz.toVar();
        const wave = vec3(sin(at.x.mul(2.3).add(at.y.mul(1.1)).add(time.mul(1.3))).add(sin(at.y.mul(4.1).sub(at.x.mul(2.9)).add(time.mul(2.1)))), 0, cos(at.y.mul(2.7).sub(at.x).add(time.mul(1.7)))).mul(0.012);
        normal.assign(normalize(TSL.transpose(eye).mul(vec4(vec3(0, 1, 0).add(wave), 0)).xyz));
      }).Else(() => { shine.mulAssign(smoothstep(0.97, 0.998, bent)); });
      const toHere = normalize(here).toVar(), noise = grain().toVar(), rough = float(1).sub(smooth).toVar();
      const ray = normalize(reflect(toHere, normal).add(vec3(noise.sub(0.5), noise.mul(7.3).fract().sub(0.5), 0).mul(rough.mul(rough)).mul(0.12))).toVar();
      const start = here.add(normal.mul(d.mul(0.004).add(0.01))).toVar();
      const pixelOf = (p) => vec2(p.x.div(lens.x), p.y.div(lens.y).negate()).div(p.z.negate()).mul(0.5).add(0.5);
      const before = float(0).toVar(), t = float(0.06).mul(noise.add(0.6)).toVar(), found = float(0).toVar();
      If(shine.greaterThan(0), () => {
        Loop({ start: int(0), end: int(STEPS), type: 'int', condition: '<' }, () => {
          const p = start.add(ray.mul(t)).toVar(), at = pixelOf(p).toVar();
          If(p.z.greaterThan(-0.05).or(at.x.lessThan(0)).or(at.y.lessThan(0)).or(at.x.greaterThan(1)).or(at.y.greaterThan(1)).or(t.greaterThan(REACH)), () => { Break(); });
          const behind = p.z.negate().sub(form.load(ivec2(at.mul(vec2(size)))).w).toVar();
          If(behind.greaterThan(0).and(behind.lessThan(t.sub(before).mul(abs(ray.z)).add(0.35))), () => { found.assign(1); Break(); });
          before.assign(t); t.assign(t.mul(1.22).add(0.05));
        });
      });
      If(found.greaterThan(0), () => {
        Loop({ start: int(0), end: int(FINER), type: 'int', condition: '<' }, () => {
          const half = before.add(t).mul(0.5).toVar(), p = start.add(ray.mul(half)).toVar();
          If(p.z.negate().greaterThan(form.load(ivec2(pixelOf(p).mul(vec2(size)))).w), () => { t.assign(half); }).Else(() => { before.assign(half); });
        });
        const p = start.add(ray.mul(t)).toVar(), at = pixelOf(p).toVar(), it = form.load(ivec2(at.mul(vec2(size)))).toVar();
        const rim = smoothstep(0, 0.12, min(min(at.x, at.x.oneMinus()), min(at.y, at.y.oneMinus())));
        const sure = rim.mul(smoothstep(REACH, REACH * 0.5, t)).mul(smoothstep(0.6, 0.2, p.z.negate().sub(it.w).abs())).mul(smoothstep(0.1, -0.1, dot(it.xyz, ray))).mul(shine).toVar();
        out.assign(vec4(plain(seen.sample(at).rgb.clamp(0, 8)).mul(sure), sure));
      });
    });
    return out;
  })(), () => { time.value = (performance.now() / 1000) % 3600; });

  return {
    strength, gather,
    /** Lays the reflection over a colour. `seen` is the scene's own pixel, `toEye` and `normal` as the camera sees them. */
    apply(colour, mirrored, alpha, normal, toEye) {
      const { metal, water } = glossOf(alpha), bright = max(colour.r, max(colour.g, colour.b));
      const slant = float(1).sub(select(water, max(dot(normal, toEye), 0.02), max(dot(normal, toEye), 0))).clamp(0, 1).pow(5);
      const much = select(metal, float(0.85), mix(select(water, 0.1, 0.06), 1, slant)).mul(strength);
      const tint = select(metal, mix(vec3(1), colour.div(max(bright, 0.02)), 0.7), vec3(1));
      // both are multiplied by how sure the ray was
      return colour.mul(float(1).sub(mirrored.a.mul(much.min(1)))).add(mirrored.rgb.mul(much).mul(tint));
    },
  };
}
