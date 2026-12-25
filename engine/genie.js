// The Genie: a character who roams the world on her own, and works on a wish wherever she happens to be:
// strolling, stopping to dance while she writes the code. She talks in a speech bubble.
// She lives in her own scene, drawn over the game's, so a game can neither lose nor collide with her.
// Her body is half a megabyte: until it has arrived (and in tests, which have no pictures) a small stand-in plays her.
import * as THREE from 'three';
import { dress } from './genie-clothes.js';
import { toonStyle } from './kit.js';
import { createRig, gaitOf, readBody } from './rig.js';

const TAU = Math.PI * 2;
const SKIN = 0x45d9cb, HAIR = 0x2e2150, VIOLET = 0x8b55d9, PLUM = 0x6b3fb5;
const PINK = 0xff5d8f, GOLD = 0xffc62e, WHITE = 0xffffff, INK = 0x231a33;
const FAR = 24; // further than this from the player and he comes looking, unless he is at work
const YARD = 6; // how far from the place where he began a wish he strolls while working on it
// Her name tag comes and goes at these distances from the camera. It shows again a little inside them,
// so that it does not flicker when she walks along one.
const TAG_NEAR = 2.5, TAG_FAR = 40;
// She is drawn after the game, so her name would cover a player's: hers gives way, and comes back once the two have
// been TAG_MARGIN pixels apart for TAG_AGAIN seconds. A player's name is TAG_HIGH pixels tall, FRIEND_AT metres over
// them (up to FRIEND_HIGHEST when they carry something or ride, FRIEND_MOUNTED when both: a rider on a horse with a
// ball), and the game hides it within FRIEND_NEAR metres.
const TAG_HIGH = 30, TAG_MARGIN = 12, TAG_AGAIN = 0.4, TAG_FRIENDS = 24;
const FRIEND_AT = 2.45, FRIEND_HIGHEST = 3.75, FRIEND_MOUNTED = 4.55, FRIEND_NEAR = 2.5;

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
    b.ball(0.3, VIOLET, { p: [0, 1.0, 0], s: [1.1, 0.95, 0.85], seg: 20, rings: 14 }); // tunic over a barrel chest
    b.ball(0.22, VIOLET, { p: [0, 0.82, 0.02], s: [1, 1, 0.9] });
    for (const s of [-1, 1]) {
      b.ball(0.17, PINK, { p: [s * 0.22, 1.04, -0.02], s: [0.75, 1.35, 1.25] }); // vest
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
 * Where he goes next. He picks his own spots around the player, lingers, moves on; left far behind, he hurries back.
 * When busy he stays around the place where he was, wherever the player goes. `state` is { x, z, goal, rest, home }.
 */
export function roam(state, dt, me, forward, busy, rand = Math.random) {
  const from = Math.hypot(state.x - me.x, state.z - me.z);
  if (busy) {
    if (!state.home) {
      // starts on it right here
      state.home = { x: state.x, z: state.z };
      state.goal = { x: state.x, z: state.z };
      state.rest = 3 + rand() * 3;
    } else if (state.rest <= 0) {
      const a = rand() * TAU, r = YARD * Math.sqrt(rand());
      state.goal = { x: state.home.x + Math.cos(a) * r, z: state.home.z + Math.sin(a) * r };
      state.rest = 4 + rand() * 5; // time for a dance
    }
  } else if (state.home || from > FAR || !state.goal || (state.rest <= 0 && Math.hypot(state.goal.x - state.x, state.goal.z - state.z) < 0.3)) {
    // mostly somewhere in front, so he is seen going about his business; now and then he slips away
    const a = Math.atan2(forward.z, forward.x) + (rand() - 0.5) * (rand() < 0.85 ? 1.8 : TAU), r = 4 + rand() * 9;
    state.goal = { x: me.x + Math.cos(a) * r, z: me.z + Math.sin(a) * r };
    state.rest = 1.5 + rand() * 3.5; // how long he looks around once there
    state.home = null;
  }
  const dx = state.goal.x - state.x, dz = state.goal.z - state.z;
  const left = Math.hypot(dx, dz);
  if (left < 0.3) {
    state.rest -= dt;
    return state;
  }
  const pace = from > FAR && !busy ? 18 : 3.2;
  const step = Math.min(left, pace * dt);
  state.x += (dx / left) * step;
  state.z += (dz / left) * step;
  return state;
}

// The words keep clear of the thumb controls and the game's own texts.
const EDGE = 8, GAP = 6; // px from the screen edges, and from anything it must not cover
const TAIL = 7; // the little point under the bubble
const SAME = 24; // a place this close to the last one is still the same place
const COVERED = '#stick, #buttons .btn:not(.away), #prompt, #emotes, [data-pos]';

/** The place for the bubble, and whether it is clear of every obstacle there. */
function seek({ x, y, width, height, screenWidth, screenHeight, obstacles = [], previous = null }) {
  const size = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const w = size(width), h = size(height), sw = size(screenWidth), sh = size(screenHeight);
  if (![x, y, width, height, screenWidth, screenHeight].every(Number.isFinite)) return { left: Math.max(EDGE, (sw - w) / 2), top: EDGE, free: false };
  const maxLeft = Math.max(EDGE, sw - EDGE - w), maxTop = Math.max(EDGE, sh - EDGE - h);
  const x0 = Math.max(EDGE, Math.min(maxLeft, x)), y0 = Math.max(EDGE, Math.min(maxTop, y));
  const blocks = obstacles.filter((o) => o.right > o.left && o.bottom > o.top && Number.isFinite(o.right - o.left + o.bottom - o.top))
    .map((o) => ({ left: o.left - GAP, top: o.top - GAP, right: o.right + GAP, bottom: o.bottom + GAP }));
  const covered = (left, top) => blocks.reduce((sum, o) => {
    const across = Math.min(left + w, o.right) - Math.max(left, o.left), down = Math.min(top + h, o.bottom) - Math.max(top, o.top);
    return across > 0.01 && down > 0.01 ? sum + across * down : sum;
  }, 0);
  if (!covered(x0, y0)) return { left: x0, top: y0, free: true };
  // the nearest free place is always level with, or flush against, an obstacle or an edge
  const lefts = [x0, EDGE, maxLeft, ...blocks.flatMap((o) => [o.left - w, o.right])].filter((v) => v >= EDGE && v <= maxLeft);
  const tops = [y0, EDGE, maxTop, ...blocks.flatMap((o) => [o.top - h, o.bottom])].filter((v) => v >= EDGE && v <= maxTop);
  // the side it was on last time counts as a little nearer, so it does not hop between two that are as good
  const far = (left, top) => Math.hypot(left - x0, top - y0)
    - (previous && Math.hypot(left - previous.left, top - previous.top) <= SAME ? SAME : 0);
  const every = () => lefts.flatMap((left) => tops.map((top) => [left, top]));
  // up or down past it, then left or right, then both at once
  for (const places of [() => tops.map((top) => [x0, top]), () => lefts.map((left) => [left, y0]), every]) {
    let best = null, least = Infinity;
    for (const [left, top] of places()) {
      const d = far(left, top);
      if (d < least && !covered(left, top)) { best = { left, top, free: true }; least = d; }
    }
    if (best) return best;
  }
  let best = null, least = Infinity, nearest = Infinity;
  for (const [left, top] of every()) {
    const area = covered(left, top), d = far(left, top);
    if (area < least - 1 || (area <= least + 1 && d < nearest)) { best = { left, top, free: false }; least = Math.min(area, least); nearest = d; }
  }
  return best;
}

/**
 * Where a `width` by `height` bubble goes when it wishes to have its top left corner at x, y: the nearest place
 * that is wholly on screen and covers none of the `obstacles` (rectangles as the DOM gives them), or the least of
 * them when there is no such place. `previous` is the last answer.
 */
export function placeBubble(wish) {
  const { left, top } = seek(wish);
  return { left, top };
}

/** Puts her clothes on. Throws if it cannot: she is never shown without them. */
function clothe(rig, body, style, dressing) {
  const { cloth, skin } = dressing(THREE, body);
  const wear = (material) => {
    const m = new THREE.SkinnedMesh(cloth, material);
    m.bind(rig.mesh.skeleton, rig.mesh.bindMatrix);
    m.boundingBox = rig.mesh.boundingBox.clone();
    m.boundingSphere = rig.mesh.boundingSphere.clone();
    return m;
  };
  const clothes = wear(style.toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide }));
  clothes.name = 'clothes';
  const shell = wear(style.line(0.007));
  shell.name = 'outline';
  shell.raycast = () => {};
  clothes.add(shell);
  rig.mesh.geometry.setIndex(skin); // the skin underneath is not drawn
  rig.root.add(clothes);
}

/** Her real body, dressed, dancing included. Tests hand in their own picture loader and dressing. */
export async function arrive({ picture = (url) => new THREE.TextureLoader().loadAsync(url), dressing = dress } = {}) {
  const { default: data } = await import('./bodies/genie.js');
  const map = await picture(data.picture);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 4;
  const style = toonStyle(THREE);
  const body = readBody(THREE, data, style.hull);
  const rig = createRig(THREE, style, body, { material: style.toon(0xffffff, { map, side: THREE.DoubleSide }), outline: 0.007, cast: false });
  clothe(rig, body, style, dressing);
  rig.root.rotation.y = Math.PI; // bodies face -z, this file thinks in +z
  return rig;
}

/** 'Genie' over her head, so nobody takes her for another player. Null where there are no pictures. */
function nameTag() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const g = canvas.getContext?.('2d');
  if (!g) return null;
  const name = '\u2605 Genie';
  g.font = 'bold 34px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 6;
  g.strokeStyle = '#14102bcc';
  g.strokeText(name, 128, 32, 248);
  g.fillStyle = '#d9c8ff'; // the light purple of her words, where players' names are white
  g.fillText(name, 128, 32, 248);
  // the words' own width in screen pixels, outline and a little air included: the canvas is much wider
  const wide = (Math.min(g.measureText?.(name).width || 140, 248) + g.lineWidth) * (TAG_HIGH / 64) + 6;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, fog: false, toneMapped: false, sizeAttenuation: false }));
  sprite.center.set(0.5, 0.2); // it stands on its place, clear of her turban
  sprite.visible = false;
  sprite.userData.wide = wide;
  // a size for the first frame: the renderer has placed the sprite before onBeforeRender is called
  sprite.scale.set(0.2, 0.05, 1);
  // 30 pixels tall on any screen, like players' names
  sprite.onBeforeRender = (renderer, scene, camera) => {
    const s = (60 * Math.tan((camera.fov * Math.PI) / 360)) / (window.innerHeight || 720);
    sprite.scale.set(s * 4, s, 1);
  };
  return sprite;
}

export function createGenie(world, bubble, foot = () => 0, load = typeof document !== 'undefined' ? arrive : null) {
  const scene = new THREE.Scene();
  const figure = build();
  const sun = new THREE.DirectionalLight(0xfff0d2, 2.15);
  sun.position.set(22, 34, 18);
  scene.add(figure.root, new THREE.HemisphereLight(0xdcefff, 0x8fae5a, 1.25), sun);
  const tag = nameTag();
  if (tag) scene.add(tag);
  let inRange = false, soaring = false;
  let covering = false, clearFor = 0; // whether her name is giving way to a player's, and for how long it need not
  const at = new THREE.Vector3();

  const wander = { x: 0, z: 0, goal: null, rest: 0, home: null };
  let height = 0;
  let rig = null;
  if (load) {
    load().then((r) => {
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

  // what the words must not cover, measured now and then while they show
  let obstacles = [], measuredAt = -Infinity, spot = null;
  let words = '', tall = 0, cut = 0, line = 18, pad = 16; // the whole bubble's height, and the lines it is cut to
  if (typeof window !== 'undefined') window.addEventListener?.('resize', () => {
    measuredAt = -Infinity;
    spot = null;
    if (cut) bubble.textContent = words; // measured whole again
    tall = cut = 0;
  });

  const say = (text, nextMood = 'idle') => {
    mood = nextMood;
    bubble.textContent = words = text;
    tall = cut = 0;
    bubble.hidden = !text;
    // Words stay while he works, otherwise long enough to read.
    hideAt = mood === 'work' ? Infinity : time + Math.min(14, 4 + text.length / 18);
  };

  function update(dt) {
    time += dt;
    clearFor += dt;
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
    soaring = speed > (soaring ? 10 : 11); // for the name tag: the same, but slower to come down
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
    if (time > hideAt) {
      bubble.hidden = true;
      if (mood === 'sad') mood = 'idle'; // she has said it, and gets on with her day
    }
  }

  function measure(w, h) {
    return [...document.querySelectorAll(COVERED)]
      .filter((node) => !node.hidden && (!node.hasAttribute('data-pos') || node.textContent.trim()))
      .map((node) => node.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0 && r.width * r.height <= (w * h) / 2);
  }

  /** How many lines the words get: all of them (0) if there is room anywhere, else as many as have room. */
  function linesThatFit(width, w, h) {
    const style = getComputedStyle(bubble);
    line = parseFloat(style.lineHeight) || 18;
    pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) || 16;
    const fits = (height) => height + TAIL <= h - 2 * EDGE
      && seek({ x: 0, y: 0, width, height: height + TAIL, screenWidth: w, screenHeight: h, obstacles }).free;
    if (fits(tall)) return 0;
    const all = Math.round((tall - pad) / line);
    for (let n = all - 1; n > 2; n--) if (fits(n * line + pad)) return n;
    return all > 2 ? 2 : 0;
  }

  /** Shows the beginning of the words, `lines` long, or all of them. */
  function cutTo(lines) {
    if (lines === cut) return;
    cut = lines;
    if (!lines) { bubble.textContent = words; return; }
    const start = document.createElement('span'); // inside, so that the bubble's point is not cut off with the words
    start.textContent = words;
    start.style.cssText = `display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: ${lines}; overflow: hidden`;
    bubble.replaceChildren(start);
  }

  /** Puts the screen pixel of a place in the world in `at`. False if it is behind the camera. */
  function onScreen(x, y, z, w, h) {
    const camera = world.camera;
    at.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
    if (at.z > -camera.near) return false;
    at.applyMatrix4(camera.projectionMatrix);
    at.set(((at.x + 1) / 2) * w, ((1 - at.y) / 2) * h, 0);
    return true;
  }

  function carries(id) {
    for (const thing of world.things.values()) if (thing.spec.carry && thing.state.by === id) return true;
    return false;
  }

  /** Whether a player's name on screen is within `margin` pixels of hers. */
  function onAFriend(margin) {
    if (world.controller.avatars === false || !world.players.size) return false; // no other names are drawn
    const w = window.innerWidth || 1280, h = window.innerHeight || 720;
    const eye = world.camera.position;
    world.camera.updateMatrixWorld();
    if (!onScreen(tag.position.x, tag.position.y, tag.position.z, w, h)) return false;
    const half = tag.userData.wide / 2;
    const left = at.x - half, right = at.x + half;
    const top = at.y - TAG_HIGH * (1 - tag.center.y), bottom = at.y + TAG_HIGH * tag.center.y;
    let looked = 0;
    for (const p of world.players.values()) {
      if (p === world.me || ('seen' in p && !p.seen)) continue;
      if (++looked > TAG_FRIENDS) break;
      if (Math.hypot(p.pos.x - eye.x, p.pos.z - eye.z) <= FRIEND_NEAR) continue;
      if (!onScreen(p.pos.x, p.pos.y + FRIEND_AT, p.pos.z, w, h)) continue;
      // no narrower than the name can well be drawn, wide letters too: better to hide hers once too often
      const theirs = Math.min(120, 40 + 10 * String(p.name ?? '').length) / 2;
      let from = at.x, to = at.x, high = at.y - TAG_HIGH / 2;
      const low = at.y + TAG_HIGH / 2;
      const held = carries(p.id), up = p.ride && held ? FRIEND_MOUNTED : p.ride || held ? FRIEND_HIGHEST : 0;
      if (up && onScreen(p.pos.x, p.pos.y + up, p.pos.z, w, h)) {
        from = Math.min(from, at.x);
        to = Math.max(to, at.x);
        high = Math.min(high, at.y - TAG_HIGH / 2);
      }
      from -= theirs;
      to += theirs;
      if (to < 0 || from > w || low < 0 || high > h) continue;
      if (right > from - margin && left < to + margin && bottom > high - margin && top < low + margin) return true;
    }
    return false;
  }

  /** Her name shows when she is neither talking nor flying, neither too close nor too far off, and on no player's. */
  function placeTag() {
    const eye = world.camera.position, pos = figure.root.position;
    inRange = Math.hypot(pos.x - eye.x, pos.z - eye.z) > (inRange ? TAG_NEAR : TAG_NEAR + 0.3)
      && eye.distanceTo(pos) < (inRange ? TAG_FAR : TAG_FAR - 2);
    // her bubble says who is talking
    tag.visible = inRange && !soaring && (bubble.hidden || bubble.style.visibility === 'hidden');
    tag.position.set(pos.x, pos.y + (rig ? 2.23 : 2.35), pos.z); // a little under the bubble's point
    if (!tag.visible) { covering = false; return; } // hidden anyway: decided afresh when it may show again
    if (onAFriend(covering ? TAG_MARGIN : 0)) {
      covering = true;
      clearFor = 0;
    } else if (clearFor >= TAG_AGAIN) covering = false;
    tag.visible = !covering;
  }

  let prepared = null, preparing = false;
  /** Call after the game has rendered. */
  function render(renderer) {
    // whether the words show is settled before she is drawn, so they and her name never show together
    let behind = false;
    if (!bubble.hidden) {
      world.camera.updateMatrixWorld();
      point.copy(figure.root.position);
      point.y += rig ? 2.33 : 2.45;
      point.project(world.camera);
      behind = point.z > 1;
      // chatter from somewhere off screen is just clutter; news about a wish still shows
      bubble.style.visibility = mood === 'idle' && (behind || Math.abs(point.x) > 1.1) ? 'hidden' : '';
    }
    if (tag) placeTag();
    if (renderer.prepareOver && prepared !== (rig ?? figure)) {
      // her shaders are built beside the game; she appears a moment later
      prepared = rig ?? figure; preparing = true;
      renderer.prepareOver(scene).catch(() => {}).finally(() => { preparing = false; });
    }
    if (!preparing) {
      const clear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(scene, world.camera);
      renderer.autoClear = clear;
    }
    if (bubble.hidden) return;
    const w = window.innerWidth, h = window.innerHeight;
    const halfW = bubble.offsetWidth / 2;
    const x = behind ? halfW + 12 : ((point.x + 1) / 2) * w;
    const y = behind ? h - 90 - foot() : ((1 - point.y) / 2) * h;
    let height = bubble.offsetHeight;
    let left = Math.max(halfW + 8, Math.min(w - halfW - 8, x));
    let bottom = Math.max(height + 64, Math.min(h - 70 - foot(), y));
    // nothing is measured for words nobody can see
    const seen = height > 0 && bubble.style.visibility !== 'hidden';
    if (seen && typeof document !== 'undefined' && typeof bubble.getBoundingClientRect === 'function') {
      // every read of the page comes before the first write to it
      let lines = cut;
      const due = performance.now() - measuredAt >= 250;
      if (due) {
        measuredAt = performance.now();
        obstacles = measure(w, h);
      }
      if (due || !tall) { // new words are fitted at once, among the things last measured
        tall ||= height;
        lines = linesThatFit(halfW * 2, w, h - foot());
        height = lines ? lines * line + pad : tall;
        bottom = Math.max(height + 64, Math.min(h - 70 - foot(), y));
      }
      const wish = { left: left - halfW, top: bottom - height };
      spot = placeBubble({ x: wish.left, y: wish.top, width: halfW * 2, height: height + TAIL, screenWidth: w, screenHeight: h - foot(), obstacles, previous: spot });
      // left exactly where it wished to be unless something is in the way
      if (spot.left !== wish.left) left = spot.left + halfW;
      if (spot.top !== wish.top) bottom = spot.top + height;
      cutTo(lines);
    }
    bubble.style.left = left + 'px';
    bubble.style.top = bottom + 'px';
  }

  return { say, update, render, figure: figure.root, tag };
}
