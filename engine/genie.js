// The Genie: a character who roams the world on her own, comes over when there is magic to do, dances while she
// writes the code, and talks in a speech bubble.
// She lives in her own scene, drawn over the game's, so a game can neither lose nor collide with her.
// Her body is half a megabyte: until it has arrived (and in tests, which have no pictures) a small stand-in plays her.
import * as THREE from 'three';
import { toonStyle } from './kit.js';
import { createRig, gaitOf, readBody } from './rig.js';

const TAU = Math.PI * 2;
const SKIN = 0x45d9cb, PALE = 0x7eeadd, HAIR = 0x2e2150, VIOLET = 0x8b55d9, PLUM = 0x6b3fb5;
const PINK = 0xff5d8f, GOLD = 0xffc62e, WHITE = 0xffffff, INK = 0x231a33;
const FAR = 24; // further than this from the player and he comes looking

/** Builds the figure facing +z, floating: his tail ends just above y=0. Toon shaded, like the kit. */
function build() {
  const style = toonStyle(THREE);
  const part = (parent, fill, x = 0, y = 0, z = 0, outline = 0.024) => {
    const b = style.builder();
    fill(b);
    const m = style.mesh(b.build(), { outline, cast: false, receive: false });
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  part(body, (b) => {
    b.ball(0.3, SKIN, { p: [0, 1.0, 0], s: [1.1, 0.95, 0.85], seg: 20, rings: 14 }); // barrel chest
    b.ball(0.22, SKIN, { p: [0, 0.82, 0.02], s: [1, 1, 0.9] });
    b.ball(0.17, PALE, { p: [0, 0.86, 0.11], s: [1, 1.15, 0.6], line: false }); // tummy
    for (const s of [-1, 1]) {
      b.ball(0.17, PINK, { p: [s * 0.22, 1.04, -0.02], s: [0.75, 1.35, 1.25] }); // open vest
      b.ball(0.035, GOLD, { p: [s * 0.2, 0.93, 0.23], line: false });
    }
    b.cyl(0.27, 0.25, 0.14, GOLD, { p: [0, 0.69, 0], s: [1, 1, 0.85], seg: 18 }); // sash
    b.ball(0.07, PINK, { p: [0, 0.69, 0.23], s: [1, 1, 0.6] });
    b.ball(0.26, PLUM, { p: [0, 0.6, 0], s: [1.02, 0.7, 0.86] }); // seat of the trousers
  });

  const head = new THREE.Group();
  head.position.y = 1.5;
  body.add(head);
  part(head, (b) => {
    b.ball(0.33, SKIN, { s: [1.03, 0.95, 0.96], seg: 24, rings: 18 });
    for (const s of [-1, 1]) {
      b.cone(0.085, 0.24, SKIN, { p: [s * 0.36, 0.02, -0.02], r: [0, 0, s * -1.25], seg: 8 }); // pointed ears
      b.torus(0.055, 0.017, GOLD, { p: [s * 0.35, -0.1, 0], r: [0, s * 0.5, 0] });
      b.ball(0.055, 0xff8fb0, { p: [s * 0.2, -0.07, 0.25], s: [1, 0.6, 0.45], line: false }); // cheeks
      b.pill(0.022, 0.08, HAIR, { p: [s * 0.12, 0.15, 0.29], r: [0, 0, Math.PI / 2 + s * 0.22], line: false }); // brows
      b.ball(0.05, HAIR, { p: [s * 0.065, -0.095, 0.31], s: [1.5, 0.55, 0.7], r: [0, 0, s * 0.3], line: false }); // moustache
    }
    b.ball(0.05, 0x39c2b6, { p: [0, -0.04, 0.33], line: false }); // nose
    b.cone(0.075, 0.2, HAIR, { p: [0, -0.34, 0.2], r: [Math.PI - 0.3, 0, 0] }); // beard
    // turban, gem and a feathery tuft
    b.add(new THREE.SphereGeometry(0.35, 22, 12, 0, TAU, 0, Math.PI * 0.46), VIOLET, { p: [0, 0.08, -0.01], r: [-0.18, 0, 0] });
    b.torus(0.3, 0.065, PLUM, { p: [0, 0.19, -0.02], r: [Math.PI / 2 - 0.18, 0, 0.35], seg: 24 });
    b.torus(0.25, 0.055, VIOLET, { p: [0, 0.27, -0.035], r: [Math.PI / 2 - 0.1, 0.2, 0], seg: 22 });
    b.add(new THREE.OctahedronGeometry(0.075), GOLD, { p: [0, 0.23, 0.33] });
    b.ball(0.035, PINK, { p: [0, 0.23, 0.39], line: false });
    b.ball(0.09, PINK, { p: [0.02, 0.46, -0.04], s: [0.8, 1.5, 0.8], r: [0, 0, -0.35] });
  });
  const eyes = part(head, (b) => {
    for (const s of [-1, 1]) {
      b.ball(0.085, WHITE, { p: [s * 0.115, 0, 0], s: [1, 1.15, 0.6] });
      b.ball(0.05, INK, { p: [s * 0.108, -0.008, 0.042], s: [1, 1.15, 0.5], line: false });
      b.ball(0.019, WHITE, { p: [s * 0.108 + 0.018, 0.022, 0.068], seg: 8, rings: 6, line: false });
    }
  }, 0, 0.04, 0.28, 0.018);
  const mouth = part(head, (b) => {
    b.torus(0.085, 0.019, 0x6e1f4a, { r: [0, 0, Math.PI * 1.15], arc: Math.PI * 0.7, seg: 14 });
  }, 0, -0.105, 0.318, 0);

  const limb = (x, y, fill) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    body.add(pivot);
    part(pivot, fill);
    return pivot;
  };
  const arms = [-1, 1].map((s) => limb(s * 0.37, 1.13, (b) => {
    b.ball(0.11, SKIN, { p: [0, -0.01, 0] });
    b.pill(0.085, 0.24, SKIN, { p: [0, -0.17, 0] });
    b.cyl(0.11, 0.1, 0.12, GOLD, { p: [0, -0.32, 0], seg: 14 });
    b.ball(0.12, SKIN, { p: [0, -0.45, 0] });
    b.ball(0.05, SKIN, { p: [-s * 0.09, -0.41, 0.05], seg: 8, rings: 6 }); // thumb
  }));
  // no legs: a wisp of a tail that curls away behind him, so nobody takes him for another player
  const tail = new THREE.Group();
  tail.position.y = 0.6;
  body.add(tail);
  part(tail, (b) => {
    b.ball(0.24, VIOLET, { p: [0, -0.05, -0.01], s: [1, 0.95, 0.9] });
    b.ball(0.17, VIOLET, { p: [0, -0.21, -0.06] });
    b.ball(0.11, 0xa477e8, { p: [0.03, -0.34, -0.14] });
    b.ball(0.07, 0x45d9cb, { p: [0.09, -0.42, -0.24], line: false });
    b.ball(0.045, 0x7fffe8, { p: [0.17, -0.44, -0.31], line: false });
  });

  // a soft blob under him: he is in his own scene, so the game's sun cannot shade it
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.3, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x183a1c, transparent: true, opacity: 0.28, depthWrite: false }));
  shadow.position.y = 0.05;
  root.add(shadow);

  const sparks = new THREE.Group();
  const star = new THREE.OctahedronGeometry(0.06);
  const glints = [GOLD, 0x7fffe8, PINK].map((color) => new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  for (let i = 0; i < 12; i++) sparks.add(new THREE.Mesh(star, glints[i % 3]));
  root.add(sparks);
  return { root, body, head, eyes, mouth, arms, tail, shadow, sparks };
}

/**
 * Where he goes next. He picks his own spots around the player, lingers, moves on; when busy he comes to the
 * player's side; left far behind, he hurries back. `state` is { x, z, goal, rest }.
 */
export function roam(state, dt, me, forward, busy, rand = Math.random) {
  const from = Math.hypot(state.x - me.x, state.z - me.z);
  if (busy) {
    // a little ahead and to the right, where the player can see him
    state.goal = { x: me.x + forward.x * 2 - forward.z * 2, z: me.z + forward.z * 2 + forward.x * 2 };
    state.rest = 0;
  } else if (from > FAR || !state.goal || (state.rest <= 0 && Math.hypot(state.goal.x - state.x, state.goal.z - state.z) < 0.3)) {
    // mostly somewhere in front, so he is seen going about his business; now and then he slips away
    const a = Math.atan2(forward.z, forward.x) + (rand() - 0.5) * (rand() < 0.85 ? 1.8 : TAU), r = 4 + rand() * 9;
    state.goal = { x: me.x + Math.cos(a) * r, z: me.z + Math.sin(a) * r };
    state.rest = 1.5 + rand() * 3.5; // how long he looks around once there
  }
  const dx = state.goal.x - state.x, dz = state.goal.z - state.z;
  const left = Math.hypot(dx, dz);
  if (left < 0.3) {
    state.rest -= dt;
    return state;
  }
  const pace = from > FAR ? 18 : busy ? 9 : 3.2;
  const step = Math.min(left, pace * dt);
  state.x += (dx / left) * step;
  state.z += (dz / left) * step;
  return state;
}

/** Her real body, dancing included. */
async function arrive() {
  const { default: data } = await import('./bodies/genie.js');
  const map = await new THREE.TextureLoader().loadAsync(data.picture);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 4;
  const style = toonStyle(THREE);
  const rig = createRig(THREE, style, readBody(THREE, data, style.hull), { material: style.toon(0xffffff, { map, side: THREE.DoubleSide }), outline: 0.007, cast: false });
  rig.root.rotation.y = Math.PI; // bodies face -z, this file thinks in +z
  return rig;
}

export function createGenie(world, bubble, foot = () => 0) {
  const scene = new THREE.Scene();
  const figure = build();
  const sun = new THREE.DirectionalLight(0xfff0d2, 2.15);
  sun.position.set(22, 34, 18);
  scene.add(figure.root, new THREE.HemisphereLight(0xdcefff, 0x8fae5a, 1.25), sun);

  const wander = { x: 0, z: 0, goal: null, rest: 0 };
  let height = 0;
  let rig = null;
  if (typeof document !== 'undefined') {
    arrive().then((r) => {
      rig = r;
      figure.body.visible = false;
      figure.root.add(rig.root);
    }).catch((e) => console.warn(`the genie's body: ${e?.message ?? e}`));
  }
  const target = new THREE.Vector3();
  const last = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const point = new THREE.Vector3();
  let mood = 'idle';
  let hideAt = 0;
  let time = 0;
  let speed = 0;
  let heading = 0;
  let placed = false;
  const up = new THREE.Vector3(0, 1, 0);
  const slope = new THREE.Vector3();

  const say = (text, nextMood = 'idle') => {
    mood = nextMood;
    bubble.textContent = text;
    bubble.hidden = !text;
    // Words stay while he works, otherwise long enough to read.
    hideAt = mood === 'work' ? Infinity : time + Math.min(14, 4 + text.length / 18);
  };

  function update(dt) {
    time += dt;
    const { camera, me } = world;
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 1e-4) forward.set(0, 0, -1);
    forward.normalize();
    right.set(-forward.z, 0, forward.x);

    const mode = world.controller.mode;
    const attached = mode !== 'none' && camera.position.distanceTo(me.pos) < 40;
    const pos = figure.root.position;
    const busy = mood !== 'idle';
    if (attached) {
      // he starts beside the player, then goes his own way
      if (!placed) Object.assign(wander, { x: me.pos.x + right.x * 1.8, z: me.pos.z + right.z * 1.8, goal: null, rest: 0 });
      roam(wander, dt, me.pos, forward, busy);
      const ground = world.groundAt(wander.x, wander.z);
      const wanted = Number.isFinite(ground) ? ground : me.pos.y;
      // follow the land exactly, and ease up or down only over a step such as the edge of a box
      height = !placed || Math.abs(wanted - height) < 0.5 ? wanted : height + (wanted - height) * Math.min(1, dt * 10);
      pos.set(wander.x, Math.max(height, Number.isFinite(ground) ? ground : height), wander.z);
    } else {
      // games that park the player and drive the camera get him beside the view
      target.copy(camera.position).addScaledVector(forward, 7).addScaledVector(right, -3);
      target.y = camera.position.y - 2.5;
      if (!placed) pos.copy(target);
      else pos.lerp(target, 1 - Math.exp(-dt * 5));
      const under = world.groundAt(pos.x, pos.z);
      if (Number.isFinite(under)) pos.y = Math.max(pos.y, under); // never under the ground
    }
    const solid = Number.isFinite(world.groundAt(pos.x, pos.z));
    const moved = placed ? Math.hypot(pos.x - last.x, pos.z - last.z) / Math.max(dt, 1e-3) : 0;
    speed += (Math.min(moved, 60) - speed) * Math.min(1, dt * 8);

    // Face the way he is going, and the player when standing still.
    const facing = speed > 0.6
      ? Math.atan2(pos.x - last.x, pos.z - last.z)
      : Math.atan2(camera.position.x - pos.x, camera.position.z - pos.z);
    heading += Math.atan2(Math.sin(facing - heading), Math.cos(facing - heading)) * Math.min(1, dt * 8);
    last.copy(pos);
    placed = true;

    const flying = speed > 11;
    const gliding = speed > 0.6 && !flying;
    figure.root.rotation.y = heading + (mood === 'happy' && !rig ? time * 9 : 0);
    if (rig) {
      const still = speed < 0.6;
      const wanted = flying ? { fly: 1 } : !still ? gaitOf(speed) : mood === 'work' ? { dance: 1 } : mood === 'happy' ? { cheer: 1 } : mood === 'sad' ? { sad: 1 } : { idle: 1 };
      rig.update(dt, wanted, { speed, rate: 8, over: still && mood === 'idle' && !bubble.hidden ? 'talk' : null });
      rig.root.position.y = flying ? 0.35 : 0;
    }
    figure.body.rotation.x = flying ? 0.45 : gliding ? 0.18 : 0;
    figure.body.position.y = 0.2 + Math.sin(time * (flying ? 5 : 2.2)) * 0.07;
    figure.tail.rotation.x = flying || gliding ? 0.5 : Math.sin(time * 1.7) * 0.12;
    figure.tail.rotation.y = Math.sin(time * 2.6) * 0.35;
    const casting = mood === 'work';
    figure.arms.forEach((arm, i) => {
      const side = i ? 1 : -1;
      arm.rotation.x = casting ? -1.9 + Math.sin(time * 9 + i * 2) * 0.35 : gliding ? 0.35 : 0;
      arm.rotation.z = side * (casting ? 0.35 : mood === 'sad' ? 0.05 : 0.22);
    });
    figure.head.rotation.x = mood === 'sad' ? 0.35 : 0;
    figure.head.rotation.z = gliding || casting ? 0 : Math.sin(time * 1.1) * 0.07;
    figure.eyes.scale.y = time % 3.7 < 0.11 ? 0.12 : mood === 'happy' ? 0.55 : 1;
    figure.mouth.rotation.z = mood === 'sad' ? Math.PI : 0;
    figure.mouth.position.y = mood === 'sad' ? -0.19 : -0.105;
    // squash and stretch with each breath
    const squash = mood === 'happy' ? Math.sin(time * 14) * 0.07 : Math.sin(time * 2) * 0.012;
    figure.body.scale.set(1 - squash * 0.5, 1 + squash, 1 - squash * 0.5);
    figure.shadow.visible = !flying && solid;
    // the blob lies along the slope under him
    slope.set(world.groundAt(pos.x - 0.3, pos.z) - world.groundAt(pos.x + 0.3, pos.z), 0.6, world.groundAt(pos.x, pos.z - 0.3) - world.groundAt(pos.x, pos.z + 0.3));
    if (!Number.isFinite(slope.x + slope.z)) slope.copy(up);
    figure.shadow.quaternion.setFromUnitVectors(up, slope.normalize().applyAxisAngle(up, -figure.root.rotation.y));
    // a few glints always trail him; a whole ring when he is at work
    figure.sparks.children.forEach((s, i) => {
      s.visible = casting || mood === 'happy' || i < 3;
      const a = time * 3 + (i / 10) * Math.PI * 2;
      s.position.set(Math.cos(a) * 0.75, 0.3 + ((time * 0.6 + i * 0.19) % 1.6), Math.sin(a) * 0.75);
      s.rotation.y = a * 2;
      s.scale.setScalar(0.7 + 0.5 * Math.sin(time * 8 + i));
    });
    if (mood === 'happy' && time > hideAt - 4) mood = 'idle';
    if (time > hideAt) bubble.hidden = true;
  }

  /** Call after the game has rendered. */
  function render(renderer) {
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(scene, world.camera);
    renderer.autoClear = clear;
    if (bubble.hidden) return;
    point.copy(figure.root.position);
    point.y += rig ? 2.33 : 2.45;
    point.project(world.camera);
    const w = window.innerWidth, h = window.innerHeight;
    const behind = point.z > 1;
    // chatter from somewhere off screen is just clutter; news about a wish still shows
    bubble.style.visibility = mood === 'idle' && (behind || Math.abs(point.x) > 1.1) ? 'hidden' : '';
    const halfW = bubble.offsetWidth / 2;
    const x = behind ? halfW + 12 : ((point.x + 1) / 2) * w;
    const y = behind ? h - 90 - foot() : ((1 - point.y) / 2) * h;
    bubble.style.left = Math.max(halfW + 8, Math.min(w - halfW - 8, x)) + 'px';
    bubble.style.top = Math.max(bubble.offsetHeight + 64, Math.min(h - 70 - foot(), y)) + 'px';
  }

  return { say, update, render, figure: figure.root };
}
