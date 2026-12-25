// Mist that shows light (WebGPU, for ambient.js): along the way from the eye to each pixel, light of the sun and of the
// nearest lamps is added up, less where the shadow maps say that something stands in between.
import * as TSL from 'three/tsl';

const { Fn, If, Loop, float, int, vec2, vec3, vec4, ivec2, max, min, abs, exp, dot, normalize, length, smoothstep, uniform, uniformArray, texture,
  screenCoordinate } = TSL;
export const AIR = { steps: 16, reach: 60, lamps: 8, thick: 0.07, forward: 0.55 }; // thick: how much a metre takes away at haze 1

export function createAir({ grain, THREE, screen, place, eye, camera, scene, shadows }) {
  const { lamps: MOST } = AIR, haze = uniform(0), fill = uniform(new THREE.Color(0)), low = uniform(0), high = uniform(1e6);
  const sunWay = uniform(new THREE.Vector3(0, 1, 0)), sunColor = uniform(new THREE.Color(0)), rings = uniform(0, 'int'), count = uniform(0, 'int');
  const empty = new THREE.DepthTexture(1, 1), emptyLayers = new THREE.DepthTexture(1, 1, undefined, undefined, undefined, undefined, THREE.LinearFilter, THREE.LinearFilter, undefined, undefined, 8);
  emptyLayers.compareFunction = THREE.LessEqualCompare;
  const maps = [0, 1].map(() => texture(empty)), inside = [0, 1].map(() => uniform(new THREE.Matrix4())), layers = texture(emptyLayers);
  const rows = (C) => Array.from({ length: MOST }, () => new C()), where = rows(THREE.Vector4), colours = rows(THREE.Vector4), cones = rows(THREE.Vector4), views = rows(THREE.Matrix4);
  const nWhere = uniformArray(where, 'vec4'), nColours = uniformArray(colours, 'vec4'), nCones = uniformArray(cones, 'vec4'), nViews = uniformArray(views, 'mat4');
  const at = new THREE.Vector3(), way = new THREE.Vector3(), from = new THREE.Vector3(), c = new THREE.Color();

  /** Takes the lights as they are now. The shadow maps have just been drawn with the scene. */
  function look() {
    fill.value.setRGB(0, 0, 0); sunColor.value.setRGB(0, 0, 0); rings.value = 0;
    const local = [];
    from.setFromMatrixPosition(camera.matrixWorld);
    let sun = null;
    scene.traverseVisible((o) => {
      if (!o.isLight || !(o.intensity > 0)) return;
      if (o.isHemisphereLight || o.isAmbientLight) fill.value.add(c.copy(o.color).multiplyScalar(o.intensity * 0.32));
      else if (o.isDirectionalLight) { if (!sun || o.intensity > sun.intensity) sun = o; }
      else if (o.isPointLight || o.isSpotLight) local.push([o, at.setFromMatrixPosition(o.matrixWorld).distanceTo(from) - (o.distance || 20)]);
    });
    if (sun) {
      sunWay.value.setFromMatrixPosition(sun.matrixWorld).sub(at.setFromMatrixPosition(sun.target.matrixWorld)).normalize();
      sunColor.value.copy(sun.color).multiplyScalar(sun.intensity);
      const drawn = sun.castShadow && shadows.sun?.light === sun ? shadows.sun.rings.slice(1).filter((r) => r.node.shadowMap?.depthTexture && r.drawn >= 0) : [];
      if (drawn.length === 2) { rings.value = 2; drawn.forEach((r, i) => { maps[i].value = r.node.shadowMap.depthTexture; inside[i].value.copy(r.inside.value); }); }
    }
    local.sort((a, b) => a[1] - b[1] || a[0].id - b[0].id);
    count.value = Math.min(MOST, local.length);
    const atlas = shadows.atlas; layers.value = atlas?.depth ?? emptyLayers;
    for (let i = 0; i < count.value; i++) {
      const o = local[i][0]; at.setFromMatrixPosition(o.matrixWorld);
      where[i].set(at.x, at.y, at.z, o.distance || 1000);
      const slot = o.isSpotLight && o.castShadow && atlas ? atlas.slots.indexOf(o) : -1;
      colours[i].set(o.color.r * o.intensity, o.color.g * o.intensity, o.color.b * o.intensity, slot);
      if (slot >= 0) views[i].copy(atlas.matrices[slot]);
      if (o.isSpotLight) {
        const edge = Math.cos(o.angle), scale = 1 / Math.max(1e-4, Math.cos(o.angle * (1 - o.penumbra)) - edge);
        way.copy(at).sub(new THREE.Vector3().setFromMatrixPosition(o.target.matrixWorld)).normalize().multiplyScalar(scale);
        cones[i].set(way.x, way.y, way.z, edge * scale);
      } else cones[i].set(0, 0, 0, -1);
    }
  }

  const phase = (cosine) => { const g = AIR.forward; return float((1 - g * g) / (4 * Math.PI)).div(float(1 + g * g).sub(cosine.mul(2 * g)).pow(1.5)); };
  const pass = screen('air: walk', ['form'], { air: { scale: 0.5 } }, (form) => Fn(() => {
    const size = ivec2(form.size()), pixel = ivec2(screenCoordinate.xy).toVar(), d = form.load(pixel).w.toVar();
    const ray = place(vec2(pixel), vec2(size), float(1)).toVar(), long = length(ray).toVar(), reach = min(d.mul(long), AIR.reach).toVar();
    const origin = eye.mul(vec4(0, 0, 0, 1)).xyz.toVar(), dir = normalize(eye.mul(vec4(ray, 0)).xyz).toVar();
    const noise = grain().toVar(), sum = vec3(0).toVar(), left = float(1).toVar(), thick = haze.mul(AIR.thick).toVar();
    const sunPhase = phase(dot(dir, sunWay)).toVar();
    Loop({ start: int(0), end: int(AIR.steps), type: 'int', condition: '<' }, ({ i }) => {
      const a = float(i).div(AIR.steps), b = float(i).add(1).div(AIR.steps), step = b.mul(b).sub(a.mul(a)).mul(reach).toVar(); // shorter steps near by
      const p = origin.add(dir.mul(a.mul(a).mul(reach).add(step.mul(noise)))).toVar(), light = vec3(fill).toVar();
      const here = thick.mul(smoothstep(low, high, p.y).oneMinus()).toVar();
      const lit = float(1).toVar(), open = float(1).toVar();
      for (const [k, map] of maps.entries()) If(rings.greaterThan(k).and(open.greaterThan(0)), () => {
        const q = inside[k].mul(vec4(p, 1)).xyz.toVar(), edge = abs(q.xy.sub(0.5)), across = vec2(map.size());
        If(max(edge.x, edge.y).lessThan(0.48), () => {
          lit.assign(map.load(ivec2(vec2(q.x, q.y.oneMinus()).mul(across))).x.lessThan(q.z.sub(0.002)).select(0, 1)); open.assign(0);
        });
      });
      light.addAssign(sunColor.mul(lit).mul(sunPhase));
      Loop({ start: int(0), end: count, type: 'int', condition: '<' }, ({ i: k }) => {
        const place = nWhere.element(k).toVar(), colour = nColours.element(k).toVar(), cone = nCones.element(k).toVar();
        const to = place.xyz.sub(p).toVar(), far = max(length(to), 0.5).toVar(), toward = to.div(far).toVar();
        const bright = smoothstep(0, 1, dot(toward, cone.xyz).sub(cone.w)).mul(float(1).sub(far.div(place.w).pow(4)).clamp(0, 1).pow(2)).div(far.mul(far)).toVar();
        If(bright.greaterThan(0.0001), () => {
          If(colour.w.greaterThanEqual(0), () => {
            const q = nViews.element(k).mul(vec4(p, 1)).toVar();
            bright.mulAssign(layers.sample(vec2(q.x.div(q.w), q.y.div(q.w).oneMinus())).level(0).depth(int(colour.w)).compare(q.z.div(q.w).sub(0.001)));
          });
          light.addAssign(colour.rgb.mul(bright).mul(phase(dot(dir, toward))));
        });
      });
      const through = exp(here.mul(step).negate()).toVar();
      sum.addAssign(light.mul(left).mul(through.oneMinus())); left.mulAssign(through);
    });
    return vec4(sum, left);
  })(), look);
  return { haze, low, high, pass, dispose() { empty.dispose(); emptyLayers.dispose(); } };
}
