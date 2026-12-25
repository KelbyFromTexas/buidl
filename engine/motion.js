// Movement that carries over: clips from one skeleton to another, feet that meet the ground, eyes and hands that find
// their aim, a leap that lands where it should, and crowds the graphics card moves by itself.
import { describe } from './materials.js';

const FPS = 30, CROWD_FPS = 24, MOST_ROWS = 4096, MOST_IN_CROWD = 4000;
const SIDES = ['L', 'R'];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };

/** 'mixamorig:LeftForeArm_Armature' -> ['left', 'fore', 'arm']: tools name bones in their own ways. */
export function wordsOf(name) {
  return String(name).replace(/mixamorig\d*:?/i, '').replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([a-zA-Z])(\d)/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/)
    .filter((w) => w && !['armature', 'bip', 'bip01', 'bone', 'def', 'jnt', 'joint', 'rig', 'b', 'j', 'sk', '01', '001', '1'].includes(w)).map((w) => (w === 'l' ? 'left' : w === 'r' ? 'right' : w));
}
const sideOf = (words) => (words.some((w) => w.startsWith('left')) ? 'L' : words.some((w) => w.startsWith('right')) ? 'R' : '');
const about = (words, list) => words.some((w) => list.some((k) => w === k || w === 'left' + k || w === 'right' + k));
const EXTRA = ['twist', 'roll', 'thumb', 'index', 'middle', 'ring', 'pinky', 'little', 'finger', 'end', 'nub', 'ik', 'pole', 'target', 'helper', 'socket', 'weapon', 'prop', 'item', 'attach'];

/** Which bone is what in a body with two arms and two legs, or null. Found by a few names and by what hangs on what. */
export function humanBones(bones) {
  const all = bones.filter((b) => b.isBone).map((b) => ({ b, words: wordsOf(b.name) })), usable = all.filter((e) => !about(e.words, EXTRA)), out = {}, inside = new Set(bones);
  const twisted = (b) => { const w = wordsOf(b.name); return about(w, ['twist', 'roll']) && !w.includes('neck'); };
  const up = (b) => { const l = []; for (let p = b.parent; p && inside.has(p); p = p.parent) if (p.isBone && !twisted(p)) l.push(p); return l; };
  const one = (list, side) => usable.find((e) => sideOf(e.words) === side && about(e.words, list))?.b;
  for (const s of SIDES) { out['hand' + s] = one(['hand', 'wrist'], s); out['foot' + s] = one(['foot', 'ankle'], s); out['toe' + s] = one(['toe', 'toes', 'ball', 'toebase'], s); }
  out.head = one(['head'], '');
  if (!out.head || SIDES.some((s) => !out['hand' + s] || !out['foot' + s])) return null;
  const legs = SIDES.map((s) => up(out['foot' + s])), trunk = up(out.head);
  out.hips = legs[0].find((b) => legs[1].includes(b) && trunk.includes(b));
  if (!out.hips) return null;
  // a pelvis beside the spine may hang on a common root that never moves
  const named = usable.find((e) => about(e.words, ['hips', 'pelvis', 'hip']) && !sideOf(e.words))?.b;
  if (named && legs.every((l) => l.includes(named))) out.hips = named;
  SIDES.forEach((s, i) => { const leg = legs[i].slice(0, legs[i].indexOf(out.hips)); out['shin' + s] = leg[0]; out['thigh' + s] = leg.length > 2 && !about(wordsOf(leg[1].name), ['thigh', 'upleg', 'leg', 'up', 'upper']) ? leg[2] : leg[1]; });
  const spine = trunk.includes(out.hips) ? trunk.slice(0, trunk.indexOf(out.hips)) : trunk.filter((b) => !legs[0].includes(b));
  for (const s of SIDES) { const arm = up(out['hand' + s]), own = arm.filter((b) => !trunk.includes(b)); out['fore' + s] = own[0]; out['arm' + s] = own[1]; out['shoulder' + s] = own[2]; }
  if (SIDES.some((s) => !out['shin' + s] || !out['thigh' + s] || !out['fore' + s] || !out['arm' + s])) return null;
  const chest = spine.findIndex((b) => SIDES.every((s) => up(out['hand' + s]).includes(b)));
  out.neck = chest > 0 ? spine[chest - 1] : undefined;
  out.spine = spine.slice(Math.max(0, chest)).reverse(); // from the hips up
  return out;
}

export function installMotion(world) {
  const { THREE } = world, { Vector3, Quaternion, Matrix4 } = THREE;
  const known = new WeakMap(), adopted = new WeakMap(), wishes = new Map(), leaps = new Set(), crowds = new Set();
  const v = new Vector3(), w = new Vector3(), q = new Quaternion(), p = new Quaternion(), m = new Matrix4(), n = new Matrix4();
  let teacher = null; // the engine's own person, whose movements others may borrow

  // ---------------- skeletons ----------------
  /** The bones under an object, how they rest, and which is which. */
  function bodyOf(object) {
    const root = adopted.get(object)?.body ?? object;
    if (known.has(root)) return known.get(root);
    const bones = [], meshes = [];
    // Maya puts a helper between every two bones: those are part of the way, but no bone
    const joints = (o, below) => { if (o.isSkinnedMesh) meshes.push(o); if (o.isBone || (below && !o.isMesh && o.getObjectByProperty('isBone', true))) { bones.push(o); below = true; } for (const c of o.children) joints(c, below); };
    joints(root, false);
    if (!bones.some((b) => b.isBone)) return null;
    const rest = new Map(bones.map((b) => [b, { position: b.position.clone(), quaternion: b.quaternion.clone(), scale: b.scale.clone() }]));
    // Some files are saved in the middle of a movement. The pose the skin was made in is the better rest then.
    let off = 0, count = 0; const straight = new Map();
    const plain = new Matrix4(), sure = (s) => !s.bones.some((b, i) => s.boneInverses[i].equals(plain) && s.bones.includes(b.parent)); // some files leave empty what carries no skin
    for (const s of meshes) if (sure(s.skeleton)) for (const bind = new Map(s.skeleton.bones.map((b, i) => [b, s.skeleton.boneInverses[i]])), list = [...bind]; list.length;) { // each part has a space of its own
      const [b, inverse] = list.pop(); if (straight.has(b)) continue;
      const between = new Matrix4(); let above = b.parent; while (above && above !== root && !bind.has(above)) { above.updateMatrix(); between.premultiply(above.matrix); above = above.parent; }
      if (!bind.has(above)) continue;
      const r = { position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3() }; m.copy(between.invert()).multiply(bind.get(above)).multiply(n.copy(inverse).invert()).decompose(r.position, r.quaternion, r.scale); straight.set(b, r); off += r.quaternion.angleTo(b.quaternion); count++;
    }
    if (count && off / count > 0.1) for (const [b, r] of straight) rest.set(b, r);
    const info = { root, bones, meshes, rest, parts: humanBones(bones) };
    known.set(root, info);
    if (info.parts) measure(info);
    return info;
  }
  const keep = (info) => info.bones.map((b) => [b, b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
  const back = (kept) => { for (const [b, a, c, d] of kept) { b.position.copy(a); b.quaternion.copy(c); b.scale.copy(d); } };
  const lie = (info) => { for (const [b, r] of info.rest) { b.position.copy(r.position); b.quaternion.copy(r.quaternion); b.scale.copy(r.scale); } };
  /** Where a bone is and how it is turned, seen from the object the body belongs to. */
  function seen(info, b, at = new Vector3(), turn = new Quaternion()) { m.copy(info.root.matrixWorld).invert().multiply(b.matrixWorld).decompose(at, turn, v); return { at, turn }; }
  function measure(info) {
    const { parts } = info, kept = keep(info);
    lie(info); info.root.updateMatrixWorld(true);
    info.at = new Map(info.bones.map((b) => [b, seen(info, b)]));
    const at = (b) => info.at.get(b).at, up = at(parts.head).clone().sub(at(parts.hips)).normalize(), right = at(parts.thighR).clone().sub(at(parts.thighL)).normalize();
    // up along the back and right across the hips: the same axes in every body, however its bones are turned
    const front = new Vector3().crossVectors(up, right).normalize(); right.crossVectors(front, up).normalize();
    info.frame = new Quaternion().setFromRotationMatrix(m.makeBasis(right, up, front.clone().negate()));
    info.front = front; info.up = up;
    info.leg = Math.max(1e-6, at(parts.thighL).distanceTo(at(parts.shinL)) + at(parts.shinL).distanceTo(at(parts.footL)));
    back(kept); info.root.updateMatrixWorld(true);
  }

  // ---------------- a clip for another skeleton ----------------
  const LIMBS = { arm: 'fore', fore: 'hand', thigh: 'shin', shin: 'foot', foot: 'toe' };
  function carry(from, to, pose, seconds, name) {
    const a = from.parts, b = to.parts, toFrom = from.frame.clone().invert(), toTo = to.frame.clone().invert(), pairs = new Map();
    const pair = (mine, other, tip, otherTip) => {
      if (!mine || !other || pairs.has(mine)) return;
      const rest = toTo.clone().multiply(to.at.get(mine).turn), restOther = from.at.get(other).turn.clone().invert().multiply(from.frame);
      if (tip && otherTip) { // arms held out in one and hanging in the other: turned to the same way first
        const d = to.at.get(tip).at.clone().sub(to.at.get(mine).at).normalize().applyQuaternion(toTo), e = from.at.get(otherTip).at.clone().sub(from.at.get(other).at).normalize().applyQuaternion(toFrom);
        rest.premultiply(q.setFromUnitVectors(d, e));
      }
      pairs.set(mine, { other, rest, restOther });
    };
    pair(b.hips, a.hips); pair(b.head, a.head); pair(b.neck, a.neck);
    b.spine.forEach((bone, i) => { if (a.spine.length) pair(bone, a.spine[Math.min(a.spine.length - 1, Math.round(((i + 1) / b.spine.length) * a.spine.length) - 1 < 0 ? 0 : Math.round(((i + 1) / b.spine.length) * a.spine.length) - 1)]); });
    for (const s of SIDES) { for (const [k, tip] of Object.entries(LIMBS)) pair(b[k + s], a[k + s], b[tip + s], a[tip + s]); pair(b['hand' + s], a['hand' + s]); pair(b['toe' + s], a['toe' + s]); pair(b['shoulder' + s], a['shoulder' + s]); }
    const named = new Map(from.bones.map((o) => [wordsOf(o.name).join(), o])); // fingers
    for (const o of to.bones) if (about(wordsOf(o.name), EXTRA.slice(2, 9))) pair(o, named.get(wordsOf(o.name).join()));
    const frames = Math.max(2, Math.round(seconds * FPS) + 1), times = Float32Array.from({ length: frames }, (_, i) => (i / (frames - 1)) * seconds), turns = new Map([...pairs.keys()].map((o) => [o, new Float32Array(frames * 4)])), places = new Float32Array(frames * 3);
    // from the hips outward, so that a parent is known before its children
    const order = []; to.root.traverse((o) => { if (to.rest.has(o)) order.push(o); });
    const size = to.leg / from.leg, now = new Map(), hips = new Vector3(), last = new Map();
    const above = to.at.get(b.hips).turn.clone().multiply(to.rest.get(b.hips).quaternion.clone().invert()), into = new Matrix4();
    { const kept = keep(to); lie(to); to.root.updateMatrixWorld(true); into.copy(to.root.matrixWorld).invert().multiply(b.hips.parent.matrixWorld).invert(); back(kept); to.root.updateMatrixWorld(true); }
    const kept = keep(from);
    for (let f = 0; f < frames; f++) {
      pose(times[f]); from.root.updateMatrixWorld(true); now.clear();
      for (const bone of order) {
        const r = to.rest.get(bone), parent = bone === b.hips ? above : now.get(bone.parent) ?? (to.rest.has(bone.parent) ? to.at.get(bone.parent).turn : p.copy(to.at.get(bone).turn).multiply(q.copy(r.quaternion).invert()).clone()), hit = pairs.get(bone);
        if (!hit) { now.set(bone, parent.clone().multiply(r.quaternion)); continue; }
        // how far it has turned from its rest, in the body's own axes, and the same turn here
        const turned = to.frame.clone().multiply(toFrom).multiply(seen(from, hit.other).turn).multiply(hit.restOther).multiply(hit.rest);
        now.set(bone, turned); const local = parent.clone().invert().multiply(turned).normalize(), before = last.get(bone);
        if (before && before.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w);
        last.set(bone, local); local.toArray(turns.get(bone), f * 4);
      }
      hips.copy(seen(from, a.hips).at).sub(from.at.get(a.hips).at).applyQuaternion(toFrom).multiplyScalar(size).applyQuaternion(to.frame).add(to.at.get(b.hips).at).applyMatrix4(into).toArray(places, f * 3);
    }
    back(kept); from.root.updateMatrixWorld(true);
    return new THREE.AnimationClip(name, seconds, [new THREE.VectorKeyframeTrack(`${b.hips.name}.position`, times, places), ...[...turns].map(([o, t]) => new THREE.QuaternionKeyframeTrack(`${o.name}.quaternion`, times, t))]);
  }
  const human = (object, what) => { const i = bodyOf(object); if (!i?.parts) throw new Error(`${what} has no skeleton with two arms and two legs (yet: wait for onLoad)`); return i; };
  function retarget(clip, { from, to }) {
    const a = human(from, 'from'), b = human(to, 'to'), inner = new THREE.AnimationMixer(a.root), action = inner.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; action.play();
    const made = carry(a, b, (t) => inner.setTime(Math.min(t, clip.duration - 1e-4)), clip.duration, clip.name);
    // stopping would put back what the bones had when it began; `carry` has done that already
    const kept = keep(a); inner.stopAllAction(); inner.uncacheRoot(a.root); back(kept);
    return made;
  }
  /** One of the engine's own movements ('walk', 'dance', 'wave' ...), made for this body. */
  function lent(object, name) {
    const b = bodyOf(object); if (!b?.parts) return null;
    teacher ??= (() => { const g = world.kit.avatar({}); const { rig } = g.userData; rig.rest(); g.updateMatrixWorld(true); return { rig, info: bodyOf(rig.root) }; })();
    const { rig, info } = teacher; if (!rig.has(name)) return null;
    b.lent ??= new Map();
    if (!b.lent.has(name)) { const seconds = rig.seconds(name); b.lent.set(name, carry(info, b, (t) => rig.still(name, t / seconds), seconds, name)); }
    return b.lent.get(name);
  }

  // ---------------- aims that change with the world ----------------
  const wish = (object) => { if (object.userData?.rig) throw new Error('feet, look and reach are for models: a person from kit.avatar moves itself'); let e = wishes.get(object); if (!e) wishes.set(object, e = { object, info: human(object, 'It'), kept: null, feet: null, look: null, hands: {} }); return e; };
  const done = (e) => { if (!e.feet && !e.look && !e.hands.L && !e.hands.R) { if (e.kept) back(e.kept); wishes.delete(e.object); } };
  const worldTurn = (b, out) => b.getWorldQuaternion(out);
  /** Turns a bone by `turn`, given in the world, `k` of the way. */
  function twist(bone, turn, k = 1) {
    const own = worldTurn(bone, new Quaternion()), parent = worldTurn(bone.parent, new Quaternion());
    bone.quaternion.copy(parent.invert().multiply(new Quaternion().slerp(turn, k)).multiply(own)).normalize(); bone.updateMatrixWorld(true);
  }
  /** Bends a limb so that its end comes to `goal`; elbow or knee keeps the side it is bent to. */
  function bend(upper, lower, end, goal, k, side) {
    const a = upper.getWorldPosition(new Vector3()), b = lower.getWorldPosition(new Vector3()), c = end.getWorldPosition(new Vector3()), aim = c.clone().lerp(goal, k);
    const l1 = a.distanceTo(b), l2 = b.distanceTo(c), way = aim.clone().sub(a), d = clamp(way.length(), Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.9995); way.normalize();
    const out = b.clone().sub(a); out.addScaledVector(way, -out.dot(way)); if (out.length() < l1 * 0.02) out.copy(side).addScaledVector(way, -side.dot(way)); out.normalize();
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), joint = a.clone().addScaledVector(way, along).addScaledVector(out, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
    twist(upper, q.setFromUnitVectors(v.copy(b).sub(a).normalize(), w.copy(joint).sub(a).normalize()).clone());
    lower.getWorldPosition(b); end.getWorldPosition(c);
    twist(lower, q.setFromUnitVectors(v.copy(c).sub(b).normalize(), w.copy(a).addScaledVector(way, d).sub(b).normalize()).clone());
  }
  /** The ground or the top of something solid, near a height. */
  function floorAt(x, z, y, reach) {
    let best = world.groundAt(x, z); if (!Number.isFinite(best) || best > y + reach) best = -Infinity;
    for (const [mesh, b] of world.solids) if (x > b.min.x && x < b.max.x && z > b.min.z && z < b.max.z && b.max.y <= y + reach && b.max.y > best && !inside(mesh)) best = b.max.y;
    return best;
  }
  let walker = null; const inside = (mesh) => { for (let o = mesh; o; o = o.parent) if (o === walker) return true; return false; };
  function stand(e, dt) {
    const { info, object } = e, { parts } = info, base = object.getWorldPosition(new Vector3()).y, ease = 1 - Math.exp(-dt * 14), scale = info.root.getWorldScale(new Vector3()).y, ankle = new Vector3(), leg = info.leg * scale, reach = Math.min(leg * 0.5, 0.6);
    walker = object;
    for (const s of SIDES) {
      const f = e.feet[s] ??= { up: 0, tilt: new Quaternion() };
      parts['foot' + s].getWorldPosition(ankle); const g = floorAt(ankle.x, ankle.z, base, reach), step = 0.12;
      const target = g < base - reach ? 0 : clamp(g - base, -reach, reach); f.up += (target - f.up) * ease; f.at = ankle.clone();
      const h = (x, z) => { const y = floorAt(ankle.x + x, ankle.z + z, base, reach); return Math.abs(y - g) < step * 1.2 ? y : g; };
      v.set(h(-step, 0) - h(step, 0), 2 * step, h(0, -step) - h(0, step)).normalize(); f.tilt.slerp(q.setFromUnitVectors(w.set(0, 1, 0), v), ease);
    }
    // the hips go down as far as the lower foot needs
    const low = Math.min(0, e.feet.L.up, e.feet.R.up), hips = parts.hips;
    if (low < -1e-4) { hips.getWorldPosition(v); v.y += low; hips.position.copy(hips.parent.worldToLocal(v)); hips.updateMatrixWorld(true); }
    const front = new Vector3().copy(info.front).applyQuaternion(info.root.getWorldQuaternion(new Quaternion()));
    for (const s of SIDES) {
      const f = e.feet[s], foot = parts['foot' + s], lifted = clamp(1 - (f.at.y - base - info.at.get(foot).at.y * scale) / (0.12 * leg), 0, 1), turn = worldTurn(foot, new Quaternion());
      f.at.y += f.up; bend(parts['thigh' + s], parts['shin' + s], foot, f.at, 1, front);
      twist(foot, turn.multiply(worldTurn(foot, new Quaternion()).invert())); twist(foot, f.tilt, lifted);
    }
  }
  function face(e, dt) {
    const { info, look } = e, { parts } = info, whole = info.root.getWorldQuaternion(new Quaternion()), head = parts.head.getWorldPosition(new Vector3());
    const front = info.front.clone().applyQuaternion(whole), now = info.front.clone().applyQuaternion(info.at.get(parts.head).turn.clone().invert()).applyQuaternion(worldTurn(parts.head, new Quaternion())), to = new Vector3();
    let want = 0;
    if (look.target) {
      const t = look.target; if (t.isObject3D) t.getWorldPosition(to); else if (Array.isArray(t)) to.fromArray(t); else to.copy(t); to.sub(head).normalize();
      const angle = front.angleTo(to); want = angle > look.limit + 0.7 ? 0 : look.weight; // what is behind is let go
      if (angle > look.limit) to.copy(front).applyQuaternion(q.setFromAxisAngle(v.crossVectors(front, to).normalize(), look.limit)); look.last = to.clone();
    }
    look.k += (want - look.k) * (1 - Math.exp(-dt * 6)); look.way ??= now.clone(); if (look.last) look.way.lerp(look.last, 1 - Math.exp(-dt * 10)).normalize();
    if (look.k < 0.002) { if (!look.target) e.look = null; return; }
    const turn = q.setFromUnitVectors(now, look.way).clone(), chain = [[parts.spine.at(-1), 0.15], [parts.neck, 0.35]];
    for (const [bone, share] of chain) if (bone) twist(bone, turn, share * look.k);
    now.copy(info.front).applyQuaternion(info.at.get(parts.head).turn.clone().invert()).applyQuaternion(worldTurn(parts.head, new Quaternion()));
    twist(parts.head, q.setFromUnitVectors(now, look.way).clone(), look.k);
  }
  function grab(e, s, dt) {
    const h = e.hands[s], { parts, info } = { parts: e.info.parts, info: e.info }, to = new Vector3();
    if (h.target) { const t = h.target; if (t.isObject3D) t.getWorldPosition(to); else if (Array.isArray(t)) to.fromArray(t); else to.copy(t); h.last = to; }
    h.k += ((h.target ? h.weight : 0) - h.k) * (1 - Math.exp(-dt * h.speed)); if (h.k < 0.002) { if (!h.target) delete e.hands[s]; return; }
    const down = info.up.clone().negate().applyQuaternion(info.root.getWorldQuaternion(new Quaternion()));
    bend(parts['arm' + s], parts['fore' + s], parts['hand' + s], h.last, h.k, down);
  }

  /** The whole way of the hips in a clip, in metres of the world, and the clip without it. */
  function rooted(info, clip) {
    info.rooted ??= new Map(); if (info.rooted.has(clip)) return info.rooted.get(clip);
    const { hips } = info.parts, inner = new THREE.AnimationMixer(info.root), action = inner.clipAction(clip), kept = keep(info), frames = Math.max(2, Math.round(clip.duration * FPS) + 1), way = [], places = new Float32Array(frames * 3), times = new Float32Array(frames);
    action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; action.play();
    for (let f = 0; f < frames; f++) { times[f] = (f / (frames - 1)) * clip.duration; inner.setTime(Math.min(times[f], clip.duration - 1e-4)); info.root.updateMatrixWorld(true); way.push(seen(info, hips).at); }
    const first = way[0].clone(), rise = way.at(-1).clone().sub(first).dot(info.up); m.copy(info.root.matrixWorld).invert().multiply(hips.parent.matrixWorld).invert();
    const local = m.clone(); way.forEach((at, f) => { const off = at.clone().sub(first), high = off.dot(info.up); off.addScaledVector(info.up, (rise * f) / (frames - 1) - high); at.clone().sub(off).applyMatrix4(local).toArray(places, f * 3); at.copy(off); });
    inner.stopAllAction(); inner.uncacheRoot(info.root); back(kept); info.root.updateMatrixWorld(true);
    const still = new THREE.AnimationClip(clip.name + ' in place', clip.duration, [...clip.tracks.filter((t) => t.name !== `${hips.name}.position`), new THREE.VectorKeyframeTrack(`${hips.name}.position`, times, places)]);
    const out = { still, way, moves: Math.max(...way.map((o) => o.length())) }; info.rooted.set(clip, out); return out;
  }
  /** Plays a movement so that it ends up at `to`, whatever its own length: vaults, leaps, climbs, take-downs. */
  function warp(object, o = {}) {
    const to = Array.isArray(o.to) ? new Vector3().fromArray(o.to) : o.to?.clone?.(); if (!to) throw new TypeError('warp needs to: [x, y, z]');
    const mine = adopted.get(object), info = o.clip && mine ? bodyOf(object) : null, clip = info?.parts ? mine.mixer?.clip(o.clip) ?? lent(object, o.clip) : mine?.mixer?.clip(o.clip) ?? null, root = info?.parts && clip ? rooted(info, clip) : null;
    const seconds = Math.max(0.05, o.seconds ?? clip?.duration ?? 0.6), from = clamp(o.from ?? 0, 0, 0.99), until = clamp(o.until ?? 1, from + 0.01, 1);
    if (clip) { mine.mixer.add(root?.still ?? clip); mine.mixer.play((root?.still ?? clip).name, o.fade ?? 0.12, { loop: false, speed: clip.duration / seconds }); }
    for (const l of leaps) if (l.object === object) leaps.delete(l);
    const start = object.position.clone(), yaw = object.rotation.y, turn = Number.isFinite(o.face) ? Math.atan2(Math.sin(o.face - yaw), Math.cos(o.face - yaw)) : 0;
    const offset = (u) => { if (!root) return v.set(0, 0, 0); const f = u * (root.way.length - 1), i = Math.min(root.way.length - 2, Math.floor(f)); v.copy(root.way[i]).lerp(root.way[i + 1], f - i); m.copy(object.matrixWorld).invert().multiply(info.root.matrixWorld); m.setPosition(0, 0, 0); return v.applyMatrix4(m).multiply(object.scale).applyAxisAngle(w.set(0, 1, 0), yaw + turn); };
    object.updateWorldMatrix(true, true);
    const leap = { object, at: 0, step(dt) {
      this.at += dt; const u = Math.min(1, this.at / seconds), k = smooth((u - from) / (until - from)), left = to.clone().sub(start).sub(offset(until));
      object.position.copy(start).add(offset(Math.min(u, until))).addScaledVector(left, k); if (o.arc) object.position.y += 4 * o.arc * clamp((u - from) / (until - from), 0, 1) * (1 - clamp((u - from) / (until - from), 0, 1));
      if (turn) object.rotation.y = yaw + turn * k;
      if (u < 1) return; object.position.copy(to); leaps.delete(this); if (clip && o.then !== null) mine.mixer.play(o.then ?? 'idle', 0.2); o.done?.();
    } };
    leaps.add(leap); return () => leaps.delete(leap);
  }

  // ---------------- crowds ----------------
  /** Many bodies from one model, each with a movement and a moment of its own, in one drawing for each of its meshes. */
  function crowd(object, o = {}) {
    const info = bodyOf(object), mine = adopted.get(object), root = object; if (!info) throw new Error('crowd needs a model with a skeleton (wait for onLoad)');
    const members = o.members ?? [], count = members.length; if (!count || count > MOST_IN_CROWD) throw new RangeError(`A crowd has 1 to ${MOST_IN_CROWD} members`);
    const names = [...new Set([...(o.clips ?? []), ...members.map((e) => e.clip ?? 'idle')])], clips = names.map((name) => { const c = mine?.mixer?.clip(name) ?? lent(object, name); if (!c) throw new Error(`The crowd has no movement called ${name}`); return c; });
    let rows = 0; const ranges = new Map(clips.map((c, i) => { const r = { first: rows, rows: Math.max(2, Math.round(c.duration * CROWD_FPS)), seconds: c.duration }; rows += r.rows; return [names[i], r]; }));
    if (rows > MOST_ROWS) throw new RangeError('The movements of this crowd are too long together');
    const meshes = []; info.root.traverse((x) => { if (x.isMesh && x.visible && x.name !== 'outline') meshes.push(x); });
    const tables = new Map(), kept = keep(info), toRoot = new Matrix4(), wide = (x) => (x.isSkinnedMesh ? x.skeleton.bones.length : 1);
    for (const x of meshes) tables.set(x, new Float32Array(wide(x) * 3 * rows * 4));
    const inner = new THREE.AnimationMixer(info.root);
    names.forEach((name, i) => {
      const r = ranges.get(name); inner.stopAllAction(); lie(info); inner.clipAction(clips[i]).reset().play();
      for (let f = 0; f < r.rows; f++) {
        inner.setTime((f / r.rows) * r.seconds); root.updateWorldMatrix(true, false); root.updateMatrixWorld(true); toRoot.copy(root.matrixWorld).invert();
        for (const x of meshes) { const t = tables.get(x), c = wide(x); for (let b = 0; b < c; b++) { if (x.isSkinnedMesh) m.multiplyMatrices(toRoot, x.skeleton.bones[b].matrixWorld).multiply(x.skeleton.boneInverses[b]).multiply(x.bindMatrix); else m.multiplyMatrices(toRoot, x.matrixWorld); const e = m.elements, k = ((r.first + f) * c + b) * 12; for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) t[k + row * 4 + col] = e[col * 4 + row]; } }
      }
    });
    inner.stopAllAction(); inner.uncacheRoot(info.root); back(kept); root.updateMatrixWorld(true);
    const group = new THREE.Group(); group.name = 'crowd'; const state = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4), time = { get value() { return world.time; } }, all = [], owned = [state], places = new THREE.InstancedBufferAttribute(new Float32Array(count * 16), 16), hint = new THREE.Object3D();
    for (const x of meshes) {
      const g = new THREE.BufferGeometry(), c = wide(x), size = x.geometry.attributes.position.count, bones = new Float32Array(size * 4), weights = new Float32Array(size * 4), { skinIndex, skinWeight } = x.geometry.attributes;
      for (const [k, a] of Object.entries(x.geometry.attributes)) if (k !== 'skinIndex' && k !== 'skinWeight') g.setAttribute(k, a);
      g.setIndex(x.geometry.index); g.groups = x.geometry.groups; g.boundingSphere = x.geometry.boundingSphere;
      for (let i = 0; i < size; i++) { let sum = 0; for (let k = 0; k < 4; k++) { bones[i * 4 + k] = x.isSkinnedMesh ? skinIndex.getComponent(i, k) : 0; sum += weights[i * 4 + k] = x.isSkinnedMesh ? skinWeight.getComponent(i, k) : k ? 0 : 1; } for (let k = 0; k < 4; k++) weights[i * 4 + k] /= sum || 1; }
      g.setAttribute('crowdBone', new THREE.BufferAttribute(bones, 4)); g.setAttribute('crowdWeight', new THREE.BufferAttribute(weights, 4)); g.setAttribute('crowdState', state);
      const table = new THREE.DataTexture(tables.get(x), c * 3, rows, THREE.RGBAFormat, THREE.FloatType); table.needsUpdate = true; owned.push(table, g);
      const look = [x.material].flat().map((one) => { const copy = one.clone(); describe(copy, 'crowd', { table: { value: table }, time }); if (world.renderer?.crowdShadow) copy.castShadowPositionNode = world.renderer.crowdShadow(table, time); owned.push(copy); return copy; });
      const mesh = new THREE.InstancedMesh(g, look.length > 1 ? look : look[0], count); mesh.instanceMatrix = places; mesh.name = 'crowd ' + (x.name || 'part'); mesh.castShadow = o.shadows !== false; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.raycast = () => {};
      if (!THREE.WebGPURenderer) { mesh.customDepthMaterial = describe(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'crowd', { table: { value: table }, time }); mesh.customDistanceMaterial = describe(new THREE.MeshDistanceMaterial(), 'crowd', { table: { value: table }, time }); owned.push(mesh.customDepthMaterial, mesh.customDistanceMaterial); }
      group.add(mesh); all.push(mesh);
    }
    const who = members.map(() => ({ x: 0, y: null, z: 0, rot: 0, scale: 1, clip: null, speed: 1, phase: 0, since: 0, once: false })), scale = root.scale.x;
    /** Moves one, or gives it another movement. */
    function set(i, next = {}) {
      const e = who[i]; if (!e) return; const same = next.clip === undefined || next.clip === e.clip, move = next.phase !== undefined || next.clip !== undefined && next.clip !== e.clip || (next.speed !== undefined && next.speed !== e.speed), r = ranges.get(next.clip ?? e.clip);
      if (!r) throw new Error(`The crowd has no movement called ${next.clip}: name it in clips`);
      // another pace goes on from the same moment; at pace 0 one stands still in it
      const phase = next.phase ?? (same && e.clip ? e.phase + ((world.time - e.since) * e.speed) / r.seconds : 0);
      Object.assign(e, next); if (move) { e.phase = e.once ? Math.min(phase, 0.999) : phase - Math.floor(phase); e.since = world.time; }
      const ground = world.groundAt(e.x, e.z);
      hint.position.set(e.x, Number.isFinite(e.y) ? e.y : Number.isFinite(ground) ? ground : 0, e.z); hint.rotation.set(0, e.rot, 0); hint.scale.setScalar(e.scale * scale); hint.updateMatrix(); hint.matrix.toArray(places.array, i * 16); places.needsUpdate = true;
      if (!move) return;
      if (e.speed > 0) state.setXYZW(i, r.first, e.once ? -r.rows : r.rows, world.time - (e.phase * r.seconds) / e.speed, (r.rows / r.seconds) * e.speed);
      else state.setXYZW(i, r.first + Math.floor(e.phase * r.rows), 1, 0, 0);
      state.needsUpdate = true;
    }
    members.forEach((e, i) => set(i, { clip: 'idle', phase: (i * 0.618034) % 1, ...e }));
    let gone = false; const handle = Object.freeze({ root: group, count, set, clips: Object.freeze(names), stats: Object.freeze({ draws: all.length, bytes: [...tables.values()].reduce((s, t) => s + t.byteLength, 0), rows }), remove() { if (gone) return; gone = true; crowds.delete(handle); group.removeFromParent(); for (const x of owned) x.dispose?.(); for (const x of all) x.dispose(); } });
    crowds.add(handle); if (o.hide !== false) object.visible = false; world.add(group); return handle;
  }

  Object.assign(world.anim, {
    warp, crowd,
    /** Feet that meet slopes, stairs and stones. Give it once; `false` ends it. */
    feet(object, on = true) { if (on) wish(object).feet ??= {}; else { const e = wishes.get(object); if (e) { e.feet = null; done(e); } } },
    look(object, target, { limit = 1.2, weight = 1 } = {}) { const e = target ? wish(object) : wishes.get(object); if (!e) return; if (e.look) Object.assign(e.look, { target, limit, weight: clamp(weight, 0, 1) }); else if (target) e.look = { target, limit, weight: clamp(weight, 0, 1), k: 0 }; },
    reach(object, hand, target, { weight = 1, speed = 10 } = {}) { const s = /^r/i.test(hand) ? 'R' : 'L', e = target ? wish(object) : wishes.get(object); if (!e) return; if (e.hands[s]) Object.assign(e.hands[s], { target, weight: clamp(weight, 0, 1), speed }); else if (target) e.hands[s] = { target, weight: clamp(weight, 0, 1), speed, k: 0 }; },
    /** What a body's bones are, by their part: { hips, spine: [], head, handL ... }, or null. */
    bones: (object) => bodyOf(object)?.parts ?? null,
  });

  return {
    retarget, lent, adopt: (object, body, mixer) => { adopted.set(object, { body, mixer }); bodyOf(object); },
    /** Before the clips: bones as the last clip left them. A clip does not write every bone in every frame. */
    before() { for (const e of wishes.values()) if (e.kept) back(e.kept); },
    after(dt) {
      for (const l of [...leaps]) l.step(dt);
      for (const e of [...wishes.values()]) {
        if (!e.object.parent) continue;
        e.kept = keep(e.info); e.object.updateWorldMatrix(true, true);
        if (e.feet) stand(e, dt); if (e.look) face(e, dt); for (const s of SIDES) if (e.hands[s]) grab(e, s, dt);
        done(e);
      }
    },
  };
}
