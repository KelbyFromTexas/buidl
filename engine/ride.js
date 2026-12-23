// Things to ride: the player's body sits, stands or lies on them the right way without the game doing anything.
//   world.ride('skateboard', { color })   get on (null gets off); everyone sees it
//   world.vehicle(id, { kind, at })       one parked in the world, E gets in and out
//   world.defineRide(name, { make, pose, seat, ... })   a new kind
import { toonStyle } from './kit.js';
import { RIDES } from './rig.js';

const DARK = 0x2c2a38, STEEL = 0xb9c0cf, WHITE = 0xffffff, GLASS = 0x9fdcff, WOOD = 0xb9793f;
const HALF = Math.PI / 2;

// Everything faces -z and stands on y = 0. `seat` is where the bottom (or the soles) rest.
// speed: times the walking speed; turn: how sharply; lean: into the turn (+) or out of it (-); hop: jump speed.
// wheels: [x, y, z, radius, width, steers]
const KINDS = {
  car: { seat: [0, 0.6, 0.3], pose: 'drive', speed: 2.4, turn: 2, lean: -0.05, color: 0xf2505f, wheels: [[-0.78, 0.36, -0.98, 0.36, 0.28, 1], [0.78, 0.36, -0.98, 0.36, 0.28, 1], [-0.78, 0.36, 1, 0.36, 0.28], [0.78, 0.36, 1, 0.36, 0.28]],
    make(b, c) {
      b.box(1.5, 0.36, 3.1, c, { p: [0, 0.5, 0] });
      b.box(1.42, 0.3, 1.1, c, { p: [0, 0.78, -0.98] });
      b.box(1.42, 0.3, 0.62, c, { p: [0, 0.78, 1.22] });
      for (const s of [-1, 1]) {
        b.box(0.1, 0.3, 1.36, c, { p: [s * 0.68, 0.78, 0.23] });
        b.ball(0.13, 0xfff3b8, { p: [s * 0.5, 0.72, -1.54], s: [1, 1, 0.5] });
        b.box(0.24, 0.12, 0.06, 0xd8202f, { p: [s * 0.48, 0.74, 1.55], line: false });
      }
      b.box(1.3, 0.42, 0.05, GLASS, { p: [0, 1.1, -0.5], r: [0.4, 0, 0] });
      b.box(1.5, 0.12, 0.16, STEEL, { p: [0, 0.4, -1.58] }).box(1.5, 0.12, 0.16, STEEL, { p: [0, 0.4, 1.58] });
      b.box(0.62, 0.62, 0.16, 0x7a4b3a, { p: [0, 0.92, 0.62], r: [-0.12, 0, 0] });
      wheelTo(b, [0, 1, -0.12]);
    } },
  kart: { seat: [0, 0.28, 0.24], pose: 'drive', speed: 2.6, turn: 2.6, lean: -0.04, color: 0x3fa9f5, wheels: [[-0.58, 0.2, -0.66, 0.2, 0.2, 1], [0.58, 0.2, -0.66, 0.2, 0.2, 1], [-0.6, 0.24, 0.6, 0.24, 0.26], [0.6, 0.24, 0.6, 0.24, 0.26]],
    make(b, c) {
      b.box(0.7, 0.12, 1.7, DARK, { p: [0, 0.2, -0.04] });
      b.box(0.9, 0.18, 0.3, c, { p: [0, 0.27, -0.98] });
      for (const s of [-1, 1]) b.box(0.16, 0.2, 0.7, c, { p: [s * 0.44, 0.27, -0.02] });
      b.box(0.5, 0.5, 0.12, DARK, { p: [0, 0.52, 0.52], r: [-0.2, 0, 0] });
      b.box(0.4, 0.26, 0.26, STEEL, { p: [0, 0.36, 0.76] });
      wheelTo(b, [0, 0.68, -0.18]);
    } },
  bicycle: { seat: [0, 0.94, 0.24], pose: 'bike', speed: 1.7, turn: 2.3, lean: 0.22, hop: 5, color: 0x54c95a, wheels: [[0, 0.35, -0.58, 0.35, 0.06, 1], [0, 0.35, 0.56, 0.35, 0.06]],
    make(b, c) {
      bar(b, c, [0, 0.36, 0.1], [0, 0.9, 0.26]); bar(b, c, [0, 0.36, 0.1], [0, 0.86, -0.36]); bar(b, c, [0, 0.82, 0.22], [0, 0.9, -0.34]);
      bar(b, c, [0, 0.35, 0.56], [0, 0.36, 0.1]); bar(b, c, [0, 0.35, 0.56], [0, 0.8, 0.23]);
      bar(b, STEEL, [0, 0.35, -0.58], [0, 1.16, -0.32]); bar(b, DARK, [-0.27, 1.2, -0.26], [0.27, 1.2, -0.26]);
      b.box(0.17, 0.07, 0.28, DARK, { p: [0, 0.92, 0.26] });
      b.cyl(0.09, 0.09, 0.05, STEEL, { p: [0, 0.36, 0.1], r: [0, 0, HALF] });
    } },
  motorbike: { seat: [0, 0.78, 0.26], pose: 'moto', speed: 3, turn: 2, lean: 0.34, color: 0x2f3a5f, wheels: [[0, 0.34, -0.78, 0.34, 0.16, 1], [0, 0.34, 0.74, 0.34, 0.2]],
    make(b, c) {
      b.pill(0.17, 0.4, c, { p: [0, 0.8, -0.16], r: [HALF - 0.12, 0, 0] });
      b.box(0.3, 0.34, 0.5, STEEL, { p: [0, 0.46, 0] });
      b.box(0.26, 0.12, 0.72, DARK, { p: [0, 0.72, 0.42] });
      for (const s of [-1, 1]) { bar(b, STEEL, [s * 0.11, 0.34, -0.78], [s * 0.11, 1, -0.44]); bar(b, STEEL, [s * 0.15, 0.3, 0.1], [s * 0.15, 0.36, 0.98], 0.045); }
      bar(b, DARK, [-0.34, 1.05, -0.32], [0.34, 1.05, -0.32], 0.03);
      b.ball(0.13, 0xfff3b8, { p: [0, 0.9, -0.62] });
      b.box(0.24, 0.05, 0.4, c, { p: [0, 0.72, -0.8] }).box(0.26, 0.05, 0.4, c, { p: [0, 0.74, 0.88] });
    } },
  scooter: { seat: [0, 0.17, 0.12], pose: 'scooter', speed: 1.5, turn: 2.2, lean: 0.14, hop: 5, color: 0x22c1b6, wheels: [[0, 0.1, -0.42, 0.1, 0.06, 1], [0, 0.1, 0.48, 0.1, 0.06]],
    make(b, c) { b.box(0.17, 0.06, 0.82, c, { p: [0, 0.14, 0.06] }); bar(b, STEEL, [0, 0.14, -0.42], [0, 1.18, -0.24]); bar(b, DARK, [-0.27, 1.18, -0.24], [0.27, 1.18, -0.24]); } },
  skateboard: { seat: [0, 0.17, 0], pose: 'board', speed: 1.8, turn: 2.2, lean: 0.16, hop: 6.5, color: 0xff7a45, wheels: [[-0.09, 0.06, -0.3, 0.06, 0.06], [0.09, 0.06, -0.3, 0.06, 0.06], [-0.09, 0.06, 0.3, 0.06, 0.06], [0.09, 0.06, 0.3, 0.06, 0.06]],
    make(b, c) { b.box(0.25, 0.04, 0.8, c, { p: [0, 0.15, 0] }); for (const s of [-1, 1]) { b.box(0.25, 0.04, 0.2, c, { p: [0, 0.18, s * 0.48], r: [s * -0.35, 0, 0] }); b.box(0.16, 0.05, 0.07, STEEL, { p: [0, 0.1, s * 0.3] }); } } },
  snowboard: { seat: [0, 0.07, 0], pose: 'board', speed: 2.2, turn: 2, lean: 0.24, hop: 6.5, color: 0xa77bff, make(b, c) { plank(b, c, 0.3, 1.6, 0.05); for (const s of [-1, 1]) b.box(0.26, 0.05, 0.14, DARK, { p: [0, 0.07, s * 0.3], line: false }); } },
  surfboard: { seat: [0, 0.1, 0.1], pose: 'surf', speed: 1.8, turn: 2, lean: 0.2, hop: 5, water: true, color: 0xffd23f, make(b, c) { b.ball(1, c, { p: [0, 0.04, 0], s: [0.3, 0.06, 1.15], seg: 20 }); b.box(0.05, 0.02, 1.9, WHITE, { p: [0, 0.095, 0], line: false }); b.cone(0.09, 0.2, DARK, { p: [0, -0.06, 0.85], r: [Math.PI, 0, 0], s: [0.3, 1, 1] }); } },
  hoverboard: { seat: [0, 0.36, 0], pose: 'board', speed: 2.2, turn: 2.3, lean: 0.2, hop: 7, water: true, float: 0.05, color: 0xff5db1, make(b, c) { plank(b, c, 0.3, 1.1, 0.33); for (const s of [-1, 1]) b.cyl(0.13, 0.09, 0.07, 0x7fffe8, { p: [0, 0.27, s * 0.32], line: false }); } },
  skis: { seat: [0, 0.06, 0], pose: 'ski', speed: 2.3, turn: 1.9, lean: 0.18, hop: 5.5, color: 0xf2505f, make(b, c) {
    for (const s of [-1, 1]) { b.box(0.1, 0.035, 1.6, c, { p: [s * 0.12, 0.03, -0.06] }); b.box(0.1, 0.035, 0.2, c, { p: [s * 0.12, 0.08, -0.93], r: [0.5, 0, 0] }); bar(b, STEEL, [s * 0.36, 0.86, -0.32], [s * 0.46, 0.1, 0.24], 0.014); }
  } },
  sled: { seat: [0, 0.28, 0.26], pose: 'sled', speed: 2, turn: 1.8, lean: 0.06, color: 0xd9433a, make(b, c) { for (const x of [-0.18, 0, 0.18]) b.box(0.15, 0.04, 1.2, WOOD, { p: [x, 0.24, 0] }); for (const s of [-1, 1]) { b.box(0.05, 0.06, 1.4, c, { p: [s * 0.24, 0.05, 0] }); for (const z of [-0.4, 0.4]) b.box(0.05, 0.18, 0.05, c, { p: [s * 0.24, 0.14, z] }); bar(b, c, [s * 0.24, 0.05, -0.7], [s * 0.2, 0.34, -0.78], 0.03); } bar(b, c, [-0.2, 0.34, -0.78], [0.2, 0.34, -0.78], 0.03); } },
  boat: { seat: [0, 0.46, 0.5], pose: 'drive', speed: 2.2, turn: 1.5, lean: 0.07, water: true, color: 0x3fa9f5, make(b, c) {
    b.box(1.3, 0.14, 2.4, c, { p: [0, 0.1, 0.3] });
    for (const s of [-1, 1]) { b.box(0.14, 0.5, 2.4, c, { p: [s * 0.66, 0.36, 0.3] }); b.box(0.14, 0.5, 1.12, c, { p: [s * 0.34, 0.36, -1.3], r: [0, s * 0.62, 0] }); }
    b.box(1.3, 0.5, 0.14, c, { p: [0, 0.36, 1.46] }).box(1.24, 0.08, 0.5, WOOD, { p: [0, 0.42, 0.6] }).box(1.24, 0.34, 0.16, WHITE, { p: [0, 0.62, -0.4] });
    b.box(0.3, 0.5, 0.26, DARK, { p: [0, 0.62, 1.66] });
    wheelTo(b, [0, 0.86, 0.08]);
  } },
  jetski: { seat: [0, 0.72, 0.3], pose: 'moto', speed: 2.8, turn: 2, lean: 0.24, water: true, hop: 4, color: 0x22c1b6, make(b, c) { b.ball(1, WHITE, { p: [0, 0.16, 0], s: [0.46, 0.24, 1.25], seg: 18 }); b.box(0.5, 0.3, 1.1, c, { p: [0, 0.4, 0.1] }); b.box(0.3, 0.16, 0.9, DARK, { p: [0, 0.63, 0.4] }); b.ball(0.32, c, { p: [0, 0.56, -0.5], s: [0.8, 0.9, 1.3] }); bar(b, DARK, [-0.34, 0.99, -0.28], [0.34, 0.99, -0.28], 0.03); bar(b, DARK, [0, 0.6, -0.45], [0, 0.99, -0.28], 0.05); } },
  horse: { seat: [0, 1.28, 0.08], pose: 'saddle', speed: 2.2, turn: 2.2, lean: 0.05, hop: 7.5, color: 0xa9683d, legs: true, make(b, c) {
    const mane = 0x4a2e22;
    b.pill(0.32, 0.86, c, { p: [0, 1.0, 0.06], r: [HALF, 0, 0], seg: 16 });
    b.pill(0.17, 0.5, c, { p: [0, 1.36, -0.66], r: [-0.6, 0, 0] });
    b.pill(0.15, 0.32, c, { p: [0, 1.68, -1], r: [HALF - 0.45, 0, 0] });
    b.ball(0.13, 0xe9c9a0, { p: [0, 1.58, -1.22] });
    for (const s of [-1, 1]) { b.cone(0.05, 0.16, c, { p: [s * 0.09, 1.88, -0.82] }); b.ball(0.035, DARK, { p: [s * 0.135, 1.74, -1], line: false }); }
    for (let i = 0; i < 5; i++) b.ball(0.1, mane, { p: [0, 1.82 - i * 0.13, -0.74 + i * 0.1], s: [0.6, 1.1, 1] });
    b.pill(0.08, 0.46, mane, { p: [0, 0.94, 0.86], r: [-0.35, 0, 0] });
    b.box(0.44, 0.08, 0.5, 0x7a4b2c, { p: [0, 1.3, 0.1] }).box(0.68, 0.36, 0.44, 0xd9433a, { p: [0, 1.12, 0.1] });
  } },
  plane: { seat: [0, 0.78, 0.35], pose: 'drive', speed: 3, turn: 1.4, lean: 0.5, fly: true, color: 0xf2505f, wheels: [[-0.42, 0.16, -0.3, 0.16, 0.1], [0.42, 0.16, -0.3, 0.16, 0.1]], spin: [0, 0.74, -1.62], make(b, c) {
    b.cyl(0.42, 0.42, 1.5, c, { p: [0, 0.72, -0.72], r: [HALF, 0, 0], seg: 16 });
    for (const s of [-1, 1]) b.box(0.1, 0.5, 1.1, c, { p: [s * 0.38, 0.74, 0.5] });
    b.box(0.7, 0.1, 1.2, c, { p: [0, 0.5, 0.5] }).cone(0.4, 1.6, c, { p: [0, 0.72, 1.78], r: [HALF, 0, 0], seg: 16 });
    b.box(4.6, 0.09, 0.85, WHITE, { p: [0, 0.52, -0.4] }).box(1.7, 0.07, 0.46, WHITE, { p: [0, 0.8, 2.2] }).box(0.08, 0.7, 0.5, WHITE, { p: [0, 1.1, 2.22] });
    b.box(0.7, 0.3, 0.05, GLASS, { p: [0, 1.22, -0.12], r: [0.5, 0, 0] });
    for (const s of [-1, 1]) bar(b, STEEL, [s * 0.2, 0.5, -0.3], [s * 0.42, 0.16, -0.3], 0.04);
    wheelTo(b, [0, 1.18, -0.07]);
  } },
};
const ALIASES = { bike: 'bicycle', motorcycle: 'motorbike', truck: 'car', gokart: 'kart', 'go-kart': 'kart', board: 'skateboard', surf: 'surfboard', ski: 'skis', sledge: 'sled', sleigh: 'sled', airplane: 'plane', 'jet-ski': 'jetski', pony: 'horse' };

function bar(b, color, from, to, r = 0.025) {
  const [dx, dy, dz] = to.map((v, i) => v - from[i]);
  const long = Math.hypot(dx, dy, dz);
  // a cylinder stands along y: tip it over, then turn it
  b.cyl(r, r, long, color, { p: from.map((v, i) => (v + to[i]) / 2), r: [Math.atan2(dz, dy), 0, -Math.asin(dx / long)], seg: 8 });
}
const wheelTo = (b, p) => b.torus(0.17, 0.025, DARK, { p, r: [-0.4, 0, 0], seg: 18 });
function plank(b, color, wide, long, y) {
  b.box(wide, 0.035, long - wide, color, { p: [0, y, 0] });
  for (const s of [-1, 1]) b.cyl(wide / 2, wide / 2, 0.035, color, { p: [0, y + 0.03, s * (long - wide) / 2], r: [s * -0.2, 0, 0], seg: 18 });
}

export function installRides(world) {
  const { THREE, me } = world;
  const style = toonStyle(THREE);
  const kinds = new Map(Object.entries(KINDS));
  const shapes = new Map(); // kind:colour -> geometry
  const num = Number.isFinite;
  const known = (kind) => (kinds.has(kind) ? kind : typeof kind === 'string' && Object.hasOwn(ALIASES, kind) ? ALIASES[kind] : null);
  const tint = (c, def) => (Number.isInteger(c) && c >= 0 && c <= 0xffffff ? c : def.color ?? 0x3fa9f5);

  function geometry(key, fill) {
    let g = shapes.get(key);
    if (!g) {
      const b = style.builder();
      fill(b);
      shapes.set(key, (g = b.build()));
    }
    return g;
  }
  /** The thing itself: { group, wheels, legs, prop }. */
  function build(kind, color) {
    const def = kinds.get(kind);
    const group = new THREE.Group();
    // colours come from other players: rounded, so nobody can fill the memory with a million cars
    const c = tint(color, def) & 0xf0f0f0 | (tint(color, def) & 0xf0f0f0) >> 4;
    const out = { def, group, wheels: [], legs: [], prop: null, spin: 0 };
    if (def.custom) {
      const made = def.make({ color: c });
      if (made?.isObject3D) group.add(made);
      return out;
    }
    group.add(style.mesh(geometry(`${kind}:${c}`, (b) => def.make(b, c)), { outline: 0.018 }));
    for (const [x, y, z, r, w, steers] of def.wheels ?? []) {
      const wheel = new THREE.Group();
      const tyre = style.mesh(geometry(`wheel:${r}:${w}`, (b) => {
        if (w < 0.08 && r > 0.2) {
          b.torus(r - 0.03, 0.03, DARK, { r: [0, HALF, 0], seg: 22 });
          for (let i = 0; i < 4; i++) b.cyl(0.008, 0.008, r * 1.9, STEEL, { r: [i * Math.PI / 4, 0, 0], seg: 4, line: false });
        } else {
          b.cyl(r, r, w, DARK, { r: [0, 0, HALF], seg: 18 }).cyl(r * 0.55, r * 0.55, w + 0.02, STEEL, { r: [0, 0, HALF], seg: 12, line: false });
          b.box(w + 0.03, r * 0.9, r * 0.18, DARK, { line: false }); // a spoke, so it is seen to turn
        }
      }), { outline: r > 0.15 ? 0.014 : 0.006 });
      wheel.position.set(x, y, z);
      wheel.add(tyre);
      group.add(wheel);
      out.wheels.push({ wheel, tyre, r, steers });
    }
    if (def.legs) for (const [x, z, at] of [[-0.18, -0.42, 0], [0.18, -0.42, 0.5], [-0.18, 0.52, 0.5], [0.18, 0.52, 0]]) {
      const leg = style.mesh(geometry(`leg:${c}`, (b) => b.pill(0.085, 0.62, c, { p: [0, -0.36, 0] }).cyl(0.1, 0.11, 0.14, DARK, { p: [0, -0.8, 0] })), { outline: 0.018 });
      leg.position.set(x, 0.87, z);
      group.add(leg);
      out.legs.push({ leg, at });
    }
    if (def.spin) {
      out.prop = style.mesh(geometry('prop', (b) => b.box(1.5, 0.14, 0.05, DARK).ball(0.12, STEEL, { s: [1, 1, 1.4] })), { outline: 0.012 });
      out.prop.position.set(...def.spin);
      group.add(out.prop);
    }
    return out;
  }
  function animate(v, dt, speed, steer) {
    v.spin += speed * dt;
    for (const { wheel, tyre, r, steers } of v.wheels) {
      tyre.rotation.x = -v.spin / r;
      if (steers) wheel.rotation.y = -steer * 0.42;
    }
    const gallop = Math.min(1, Math.abs(speed) / 6) * 0.75;
    for (const { leg, at } of v.legs) leg.rotation.x = Math.sin(v.spin * 1.35 + at * Math.PI * 2) * gallop;
    if (v.prop) v.prop.rotation.z += dt * (6 + Math.abs(speed) * 3);
  }

  let before = null; // the camera and movement to go back to
  Object.defineProperty(world, 'riding', { get: () => me.ride?.[0] ?? null, enumerable: true });
  world.ride = (kind, { color } = {}) => {
    if (kind === null || kind === undefined) {
      if (!me.ride) return;
      me.ride = null;
      me.data.drive = 0;
      if (before) Object.assign(world.controller, before);
      before = null;
      return;
    }
    const name = known(kind);
    if (!name) throw new Error(`world.ride: no "${String(kind).slice(0, 30)}". There are: ${[...kinds.keys()].join(', ')}`);
    const def = kinds.get(name);
    if (!me.ride && !['vehicle', 'fly'].includes(world.controller.mode)) before = { mode: world.controller.mode };
    if (before || def.fly) world.controller.mode = def.fly ? 'fly' : 'vehicle';
    world.emote(null);
    me.data.drive = 0;
    me.ride = [name, tint(color, def)];
  };
  world.defineRide = (name, def = {}) => {
    if (typeof def.make !== 'function') throw new Error('world.defineRide: make() must return the Object3D');
    if (def.pose !== undefined && !Object.hasOwn(RIDES, def.pose)) throw new Error(`world.defineRide: pose is one of ${Object.keys(RIDES).join(', ')}`);
    kinds.set(String(name), { pose: 'drive', seat: [0, 0.5, 0], speed: 2.2, turn: 2.1, lean: 0, ...def, custom: true });
  };

  world.vehicle = (id, { kind = 'car', at = [0, 0], rot = 0, color, label } = {}) => {
    const name = known(kind);
    if (!name) throw new Error(`world.vehicle: no "${String(kind).slice(0, 30)}"`);
    const def = kinds.get(name);
    let asked = 0;
    const thing = world.thing(id, {
      make: () => build(name, color).group,
      state: { x: at[0], z: at[1], yaw: rot, rider: '' },
      onAct(t, action, data, from) {
        const s = t.state;
        const player = from === me.id ? me : world.players.get(from);
        if (action === 'on' && !s.rider && player && Math.hypot(player.pos.x - s.x, player.pos.z - s.z) < 7) Object.assign(s, { rider: from, hidden: true });
        if (action === 'off' && s.rider === from) park(s, player);
      },
      // left behind by someone who closed the game
      update(t) {
        const s = t.state;
        if (!s.rider) return;
        const player = s.rider === me.id ? me : world.players.get(s.rider);
        if (player) t.last = { pos: player.pos.clone(), yaw: player.yaw };
        else park(s, t.last);
      },
      draw(t) {
        const mine = t.state.rider === me.id;
        if (mine && asked && !me.ride) world.ride(name, { color });
        if (mine) asked = 0;
        if (mine && me.ride) me.from = id;
        if (!mine && me.from === id) { me.from = null; world.ride(null); }
      },
    });
    function park(s, p) {
      if (p) Object.assign(s, { x: p.pos.x, z: p.pos.z, yaw: p.yaw });
      Object.assign(s, { rider: '', hidden: false });
    }
    world.interact(id, { label: label ?? (RIDES[def.pose].crouch === undefined && def.wheels?.length === 4 ? 'Get in' : 'Ride'), range: 2, onUse() { asked = 1; world.act(id, 'on'); } });
    return thing;
  };

  const flat = new THREE.Vector3();
  return {
    kinds,
    /** What the local player's movement should feel like, or null on foot. */
    handling: () => (me.ride ? kinds.get(me.ride[0]) : null),
    /** E while riding. */
    getOff() {
      if (me.from) {
        const id = me.from;
        me.from = null;
        world.act(id, 'off');
      }
      world.ride(null);
      // step off to the side
      flat.set(Math.cos(me.yaw), 0, -Math.sin(me.yaw));
      me.pos.addScaledVector(flat, -1.1);
    },
    read(r) {
      if (!Array.isArray(r)) return null;
      const name = known(r[0]);
      return name && num(r[1]) ? [name, r[1]] : null;
    },
    build, animate,
  };
}
