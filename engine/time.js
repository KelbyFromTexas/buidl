// Smooth edges and little grain by adding up frames, and a picture larger than the one that was drawn (WebGPU, for
// passes.js). The camera moves by a part of a pixel each frame. Where a point was a frame ago follows from its depth;
// only things that moved by themselves are drawn once more, into a small picture of how far they went.
import * as TSL from 'three/tsl';

const { Fn, If, float, vec2, vec3, vec4, ivec2, max, min, mix, abs, exp, dot, select, uniform, uv, positionView, smoothstep } = TSL;
const MOVERS = 300, CUT = 6; // metres in one frame that count as a jump of the camera

const halton = (i, base) => { let f = 1, r = 0; while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base); } return r; };

export function createTime({ THREE, renderer, screen, camera, scene }) {
  const now = uniform(new THREE.Matrix4()), before = uniform(new THREE.Matrix4()), eye = uniform(new THREE.Matrix4()), lens = uniform(new THREE.Vector2());
  const near = uniform(0.1), far = uniform(1000), nudge = uniform(new THREE.Vector2()), fresh = uniform(1), crisp = uniform(0.2);
  const place = new THREE.Vector3(), last = new THREE.Vector3(), kept = new THREE.Matrix4(), keptBack = new THREE.Matrix4(), m = new THREE.Matrix4(), aside = new THREE.Matrix4();
  const whole = new THREE.Matrix4(), wholeNow = new THREE.Matrix4(), here = new THREE.Matrix4();
  let count = 0, cut = true;
  const stats = { movers: 0 };

  /** Draws the scene with the camera a little to the side. */
  function nudged(width, height, scale, draw) {
    const n = (count++ % Math.ceil(8 / (scale * scale))) + 1, x = halton(n, 2) - 0.5, y = halton(n, 3) - 0.5, p = camera.projectionMatrix;
    kept.copy(p); keptBack.copy(camera.projectionMatrixInverse);
    p.elements[8] += (x * 2) / width; p.elements[9] += (y * 2) / height;
    camera.projectionMatrixInverse.copy(p).invert(); aside.copy(p);
    nudge.value.set(x, -y); // what a pixel shows lies this much beside its middle
    try { draw(); } finally { p.copy(kept); camera.projectionMatrixInverse.copy(keptBack); }
    place.setFromMatrixPosition(camera.matrixWorld);
    cut = place.distanceTo(last) > CUT; last.copy(place);
    // Places are counted from the camera on the card: its numbers are too coarse for millimetres far from the middle of a world.
    whole.copy(wholeNow); wholeNow.multiplyMatrices(p, camera.matrixWorldInverse); here.makeTranslation(place);
    before.value.multiplyMatrices(whole, here); now.value.multiplyMatrices(wholeNow, here);
    eye.value.copy(camera.matrixWorld).setPosition(0, 0, 0); lens.value.set(1 / p.elements[0], 1 / p.elements[5]); near.value = camera.near; far.value = camera.far;
  }

  // ---- things that moved by themselves ----
  const seen = new WeakMap(), stage = new THREE.Scene();
  stage.matrixWorldAutoUpdate = false; stage.name = 'Motion';
  const back = uniform(new THREE.Matrix4()).onObjectUpdate(({ object }) => object.userData.back ?? m.identity());
  const place2 = (clip) => vec2(clip.x, clip.y.negate()).div(clip.w).mul(0.5).add(0.5);
  const paint = new THREE.NodeMaterial();
  paint.name = 'Motion'; paint.side = THREE.DoubleSide;
  const spot = eye.mul(vec4(positionView, 1));
  paint.fragmentNode = vec4(place2(now.mul(spot)).sub(place2(back.mul(spot))), positionView.z.negate(), 1);
  function standIn(o) {
    const s = o.isSkinnedMesh ? new THREE.SkinnedMesh(o.geometry, paint) : o.isInstancedMesh ? new THREE.InstancedMesh(o.geometry, paint, 0) : new THREE.Mesh(o.geometry, paint);
    if (o.isSkinnedMesh) { s.skeleton = o.skeleton; s.bindMode = o.bindMode; s.bindMatrix = o.bindMatrix; s.bindMatrixInverse = o.bindMatrixInverse; }
    s.matrixAutoUpdate = s.matrixWorldAutoUpdate = false; s.frustumCulled = false; s.userData.back = new THREE.Matrix4();
    return s;
  }
  function movers() {
    const list = stage.children; list.length = 0;
    scene.traverseVisible((o) => {
      if (!o.isMesh) return;
      const e = o.matrixWorld.elements, was = seen.get(o);
      if (!was) return void seen.set(o, { matrix: o.matrixWorld.clone(), count, proxy: null, version: o.instanceMatrix?.version });
      const w = was.matrix.elements, known = was.count === count - 1;
      was.count = count;
      let same = true;
      for (let i = 0; i < 16; i++) if (w[i] !== e[i]) { same = false; break; }
      // what bends is a mover even where it stands
      const bends = o.isSkinnedMesh || o.morphTargetInfluences?.length > 0 || (o.isInstancedMesh && was.version !== o.instanceMatrix.version);
      if (o.isInstancedMesh) was.version = o.instanceMatrix.version;
      if (same && !bends) return;
      const material = Array.isArray(o.material) ? o.material[0] : o.material;
      if (known && list.length < MOVERS && !material?.transparent && material?.visible !== false) {
        if (was.proxy?.geometry !== o.geometry) was.proxy = standIn(o);
        const p = was.proxy;
        p.matrixWorld.copy(o.matrixWorld);
        p.userData.back.copy(whole).multiply(was.matrix).multiply(m.copy(o.matrixWorld).invert()).multiply(here);
        if (o.isInstancedMesh) { p.instanceMatrix = o.instanceMatrix; p.count = o.count; }
        if (o.morphTargetInfluences) p.morphTargetInfluences = o.morphTargetInfluences;
        list.push(p);
      }
      was.matrix.copy(o.matrixWorld);
    });
    stats.movers = list.length;
  }
  const motion = { name: 'time: motion', reads: ['scene'], writes: { motion: { type: 'half', depth: true } }, run() {
    movers();
    // to the side as the scene was, or the outlines would not match
    const p = camera.projectionMatrix; kept.copy(p); p.copy(aside);
    try { renderer.render(stage, camera); } finally { p.copy(kept); }
  } };

  // ---- adding up ----
  const tones = (c) => vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25)));
  const colour = (t) => vec3(t.x.add(t.y).sub(t.z), t.x.add(t.z), t.x.sub(t.y).sub(t.z));
  const away = (depth) => TSL.perspectiveDepthToViewZ(depth, near, far).negate();
  /** A sharper look-up than the card's own, in five of them (Jimenez 2016). */
  const look = (picture, at) => {
    const size = vec2(picture.size()), p = at.mul(size), mid = p.sub(0.5).floor().add(0.5).toVar(), f = p.sub(mid).toVar();
    const a = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5)), b = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1), c = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5)), d = f.mul(f).mul(f.mul(0.5).sub(0.5));
    const both = b.add(c).toVar(), centre = mid.add(c.div(both)).div(size).toVar(), low = mid.sub(1).div(size).toVar(), high = mid.add(2).div(size).toVar();
    const sum = vec4(0).toVar(), one = (x, y, w) => sum.addAssign(vec4(picture.sample(vec2(x, y)).rgb, 1).mul(w));
    one(centre.x, low.y, both.x.mul(a.y)); one(low.x, centre.y, a.x.mul(both.y)); one(centre.x, centre.y, both.x.mul(both.y)); one(high.x, centre.y, d.x.mul(both.y)); one(centre.x, high.y, both.x.mul(d.y));
    return max(sum.rgb.div(sum.a), 0);
  };
  const add = screen('time: add up', ['finished', 'history@last', ['scene', 'depth'], 'motion'], { history: { full: true } }, (seen, history, depth, motion) => Fn(() => {
    const size = vec2(seen.size()).toVar(), at = uv().toVar(), p = at.mul(size).toVar();
    const tap = p.sub(0.5).sub(nudge).round().toVar(), limit = ivec2(size).sub(1);
    const sum = vec4(0).toVar(), mean = vec3(0).toVar(), square = vec3(0).toVar(), nearest = float(2).toVar(), where = tap.toVar(), closest = float(0).toVar();
    for (const [x, y] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const q = tap.add(vec2(x, y)).toVar(), i = ivec2(q).clamp(ivec2(0), limit).toVar();
      const c = tones(seen.load(i).rgb).toVar(), off = q.add(0.5).add(nudge).sub(p), far2 = dot(off, off), w = exp(far2.mul(-2.3)).toVar(), z = depth.load(i).x.toVar();
      sum.addAssign(vec4(c, 1).mul(w)); closest.assign(max(closest, w)); mean.addAssign(c); square.addAssign(c.mul(c));
      If(z.lessThan(nearest), () => { nearest.assign(z); where.assign(vec2(i)); });
    }
    const fresher = sum.rgb.div(sum.a).toVar(), middle = mean.div(9).toVar(), wide = square.div(9).sub(middle.mul(middle)).max(0).sqrt().toVar();
    const d = away(nearest).toVar(), here = where.add(0.5).add(nudge).div(size).toVar(), flat = here.mul(2).sub(1);
    const world = eye.mul(vec4(vec3(flat.x.mul(lens.x), flat.y.mul(lens.y).negate(), -1).mul(d), 1)), went = here.sub(place2(before.mul(world))).toVar();
    const own = motion.load(ivec2(where)).toVar();
    const goes = (own, d) => own.z.greaterThan(0).and(abs(own.z.sub(d)).lessThan(d.mul(0.03).add(0.05)));
    const moves = goes(own, d).toVar();
    If(moves, () => { went.assign(own.xy); });
    const was = at.sub(went).toVar(), speed = went.mul(size).length().toVar();
    const gone = was.x.lessThan(0).or(was.y.lessThan(0)).or(was.x.greaterThan(1)).or(was.y.greaterThan(1)).or(fresh.greaterThan(0));
    // Was something nearer here a frame ago? The history keeps each point's distance in its alpha,
    // below zero for what moved by itself. One of four points
    // around is enough to say no, or thin things would lose their history whenever they fall between two pixels.
    const pixel = ivec2(tap).clamp(ivec2(0), limit).toVar(), mine = away(depth.load(pixel).x).min(60000).toVar(), full = vec2(history.size()).toVar(), spot = was.mul(full).toVar();
    const held = [[-2, 0], [2, 0], [0, -2], [0, 2]].map(([x, y]) => history.load(ivec2(spot.add(vec2(x, y))).clamp(ivec2(0), ivec2(full).sub(1))).a.toVar());
    const there = history.load(ivec2(spot).clamp(ivec2(0), ivec2(full).sub(1))).a.toVar(), left = moves.not().and(there.lessThan(0));
    const covered = left.or(held.map((a) => abs(a)).reduce((a, b) => max(a, b)).lessThan(mine.mul(0.9).sub(0.1)));
    const calm = moves.not().and(held.reduce((a, b) => min(a, b), there).greaterThan(0));
    // old colours that no neighbour has now belong to something that is not here any more
    const old = tones(look(history, was)).toVar(), room = wide.mul(mix(1.6, 1, smoothstep(0, 4, speed))).add(0.003), away2 = old.sub(middle).div(room).abs(), most = max(away2.x, max(away2.y, away2.z));
    const clipped = select(most.greaterThan(1), middle.add(old.sub(middle).div(most)), old);
    // where nothing moves, what is thinner than a pixel is missed in some frames and must not vanish in them
    const fits = mix(clipped, old, select(calm, smoothstep(0.02, 0.3, speed).oneMinus().mul(0.7), 0));
    const share = select(gone.or(covered), float(1), closest.mul(mix(0.1, 0.25, smoothstep(0, 8, speed))).clamp(0.02, 1));
    return vec4(max(colour(mix(fits, fresher, share)), 0), select(goes(motion.load(pixel), mine), mine.negate(), mine));
  })(), (frame) => { fresh.value = cut || frame.read('history@last').image.width <= 1 ? 1 : 0; });

  /** Adding up blurs a little; this takes most of that back. */
  const show = screen('time: show', ['history'], { screen: {} }, (picture) => Fn(() => {
    const size = ivec2(picture.size()), p = ivec2(TSL.screenCoordinate.xy).toVar(), take = (x, y) => picture.load(p.add(ivec2(x, y)).clamp(ivec2(0), size.sub(1))).rgb.toVar();
    const c = take(0, 0), n = [take(-1, 0), take(1, 0), take(0, -1), take(0, 1)];
    const low = n.reduce((a, b) => min(a, b), c), high = n.reduce((a, b) => max(a, b), c);
    return vec4(c.add(c.sub(n[0].add(n[1]).add(n[2]).add(n[3]).mul(0.25)).mul(crisp)).clamp(low, high), 1);
  })());

  return { nudged, stats, crisp, passes: [motion, add, show], dispose() { paint.dispose(); } };
}
