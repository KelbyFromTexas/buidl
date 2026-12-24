// world.anim: tweens, clip blending, inverse kinematics and retargeting. Also the music and
// volume settings, which the browser half plays.

import { isAsset } from './assets.js';
import { locomotionSettings, solveTwoBone } from './locomotion.js';

export const TUNES = {
  happy: { bpm: 120, lead: [72, null, 76, 79, 76, null, 74, null, 72, 74, 76, null, 79, null, null, null], bass: [48, null, null, null, 53, null, null, null, 55, null, null, null, 48, null, null, null] },
  calm: { bpm: 72, lead: [69, null, null, 72, null, null, 76, null, 74, null, null, 72, null, null, null, null], bass: [45, null, null, null, null, null, null, null, 41, null, null, null, null, null, null, null] },
  battle: { bpm: 150, lead: [64, 64, 67, 64, 70, null, 69, 67, 64, 64, 67, 64, 62, null, 63, null], bass: [40, null, 40, 40, null, 40, null, 40, 38, null, 38, 38, null, 39, null, 39] },
  mystery: { bpm: 88, lead: [69, null, 72, null, 75, null, null, 74, null, null, 68, null, 69, null, null, null], bass: [33, null, null, null, null, null, 39, null, null, null, null, null, 32, null, null, null] },
};

const EASE = {
  linear: (k) => k,
  inOut: (k) => k * k * (3 - 2 * k),
  out: (k) => 1 - (1 - k) ** 3,
  back: (k) => 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2,
};

export function installAnim(world) {
  const { THREE } = world;
  const tweens = new Set();
  const mixers = new Set();
  const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

  world.music = null;
  let playing = null, asked = ''; // the music object made for the last request, and a copy of that request
  world.volume = { master: 1, music: 0.5, sfx: 1 };
  world.audio = {
    /** A tune name ('happy', 'calm', 'battle', 'mystery'), { bpm, lead, bass } with MIDI notes, or null. */
    music(tune) {
      // Asking again for what is playing keeps the same object, so the tune goes on: games may ask every frame.
      if (isAsset(tune)) { if (world.music?.asset !== tune) world.music = { asset: tune }; return; }
      const spec = typeof tune === 'string' ? (Object.hasOwn(TUNES, tune) ? TUNES[tune] : null) : tune;
      if (!spec) { world.music = null; return; }
      const next = { bpm: Math.max(40, Math.min(240, Number(spec.bpm) || 100)), lead: spec.lead ?? [], bass: spec.bass ?? [] };
      const copy = JSON.stringify(next); // the game may change its own arrays later
      if (world.music && world.music === playing && copy === asked) return;
      world.music = playing = next;
      asked = copy;
    },
    volume(kind, value) {
      if (Object.hasOwn(world.volume, kind)) world.volume[kind] = clamp01(value);
    },
  };

  /** Moves numbers on target toward the values in `to`: tween(mesh.position, { y: 3 }, 1, 'out'). */
  function tween(target, to, seconds = 0.5, ease = 'inOut', done) {
    const from = {};
    for (const k of Object.keys(to)) from[k] = target[k];
    const t = { target, to, from, seconds: Math.max(0.01, seconds), ease: EASE[ease] ?? EASE.inOut, at: 0, done };
    tweens.add(t);
    return () => tweens.delete(t);
  }

  /**
   * A keyframe clip for named parts: clip('wave', { arm: [[0, [0,0,0]], [0.3, [0,0,2]]] }).
   * Values are rotations in radians; use 'name.position' or 'name.scale' for the others.
   */
  function clip(name, tracks) {
    const euler = new THREE.Euler(), q = new THREE.Quaternion();
    const list = Object.entries(tracks).map(([key, frames]) => {
      const [part, property = 'rotation'] = key.split('.');
      const times = frames.map((f) => f[0]);
      if (property !== 'rotation') return new THREE.VectorKeyframeTrack(`${part}.${property}`, times, frames.flatMap((f) => f[1]));
      const values = frames.flatMap((f) => q.setFromEuler(euler.set(...f[1])).toArray());
      return new THREE.QuaternionKeyframeTrack(`${part}.quaternion`, times, values);
    });
    return new THREE.AnimationClip(name, -1, list);
  }

  /** Plays clips on an object's named children, cross-fading between them. */
  function mixer(root, clips) {
    const inner = new THREE.AnimationMixer(root);
    const actions = new Map(clips.map((c) => [c.name, inner.clipAction(c)]));
    let current = null;
    // Tools give clips names like 'Armature|walking_man|baselayer', so 'Walk' also finds a clip with a word that starts so.
    const found = new Map();
    function find(name) {
      if (actions.has(name)) return name;
      if (!found.has(name)) {
        const want = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const words = (c) => ` ${c.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
        const names = [...actions.keys()];
        found.set(name, want ? names.find((c) => words(c).includes(` ${want} `)) ?? names.find((c) => words(c).includes(` ${want}`)) : undefined);
      }
      return found.get(name);
    }
    const handle = {
      get current() { return current; },
      play(wanted, fade = 0.2, { loop = true } = {}) {
        const name = find(wanted);
        const next = actions.get(name);
        if (!next || name === current) return;
        mixers.add(handle);
        next.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity).play();
        next.clampWhenFinished = !loop;
        if (current) next.crossFadeFrom(actions.get(current), fade, false);
        current = name;
      },
      /** Blend by hand: weight('run', 0.3) on a clip that is already playing or not. */
      weight(name, value) {
        const action = actions.get(find(name));
        if (action) { mixers.add(handle); action.play().setEffectiveWeight(clamp01(value)); }
      },
      stop() { inner.stopAllAction(); current = null; mixers.delete(handle); },
      update(dt) { inner.update(dt); },
    };
    mixers.add(handle);
    return handle;
  }

  const a = new THREE.Vector3(), b = new THREE.Vector3(), at = new THREE.Vector3(), goal = new THREE.Vector3();
  const turn = new THREE.Quaternion(), parent = new THREE.Quaternion(), own = new THREE.Quaternion();

  /** Bends a chain of joints (root first) so that `end` reaches toward `target` (a world Vector3 or array). */
  function ik(joints, end, target, steps = 12) {
    goal.copy(Array.isArray(target) ? a.fromArray(target) : target);
    joints[0].updateWorldMatrix(true, true);
    for (let s = 0; s < steps; s++) {
      for (let i = joints.length - 1; i >= 0; i--) {
        const joint = joints[i];
        joint.getWorldPosition(at);
        end.getWorldPosition(a).sub(at).normalize();
        b.copy(goal).sub(at).normalize();
        if (!a.lengthSq() || !b.lengthSq()) continue;
        turn.setFromUnitVectors(a, b);
        if (joint.parent) joint.parent.getWorldQuaternion(parent);
        else parent.identity();
        joint.getWorldQuaternion(own);
        joint.quaternion.copy(parent.invert().multiply(turn).multiply(own));
        joint.updateWorldMatrix(false, true);
      }
    }
  }

  /** The same clip for a model whose parts have other names: retarget(clip, { arm: 'LeftArm' }). */
  function retarget(source, names) {
    const tracks = source.tracks.map((track) => {
      const copy = track.clone();
      const dot = track.name.lastIndexOf('.');
      const part = track.name.slice(0, dot);
      if (Object.hasOwn(names, part)) copy.name = names[part] + track.name.slice(dot);
      return copy;
    });
    return new THREE.AnimationClip(source.name, source.duration, tracks);
  }

  let locomotion = locomotionSettings();
  world.anim = { tween, clip, mixer, ik, retarget,
    configureLocomotion(options = {}) { locomotion = locomotionSettings({ ...locomotion, ...options }); return locomotion; },
    get locomotion() { return locomotion; },
    twoBoneIK: (upper, lower, end, target, options) => solveTwoBone(THREE, upper, lower, end, target, options),
  };

  return function stepAnim(dt) {
    for (const t of tweens) {
      t.at += dt;
      const k = Math.min(1, t.at / t.seconds);
      for (const key of Object.keys(t.to)) t.target[key] = t.from[key] + (t.to[key] - t.from[key]) * t.ease(k);
      if (k === 1) {
        tweens.delete(t);
        t.done?.();
      }
    }
    for (const m of mixers) m.update(dt);
  };
}
