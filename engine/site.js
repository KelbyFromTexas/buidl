// Something to watch and do while a wish is being written: a building site near the player, block by block.
// Glowing blocks lie around; walk into one to pick it up and carry it to the site, which then grows quicker.
// Only a pastime: the wish is made no sooner for it, and it says nothing about how far the wish is.
// It lives in its own scene, drawn over the
// game's, so the game can neither collide with it nor save it. No keys either: every key belongs to the game.
import * as THREE from 'three';

const B = 0.55; // size of a block
const PACE = 0.42; // seconds for each block the site lays by itself
const WORTH = 4; // blocks laid for each one the player brings
const HANDS = 3, LOOSE = 5, SITES = 3, MAX = 900, WAIT = 1.2;
const NEXT = 24; // how many places to come are shown
const HELP = 15; // seconds the inviting sign stays, unless a block is brought sooner
const OUT = 1.8; // seconds to clear the site away
const C = { stone: 0x9aa3ad, dark: 0x6b7480, wood: 0x9c6b3f, plank: 0xc99a5b, leaf: 0x4fa64f, lime: 0x7cc552, red: 0xd9503f, white: 0xf1ede2, glass: 0x8fdcf2, gold: 0xffc62e, sand: 0xe3cf93, lava: 0xff7a1f, black: 0x30343c };

/** Lays blocks in a list, once for each place. */
function plan(fill) {
  const at = new Map();
  fill((x, y, z, c) => { if (y >= 0) at.set([x, y, z].join(), { x, y, z, c }); }, (x, y, z) => at.delete([x, y, z].join()));
  // from the ground up, and around each layer
  return [...at.values()].sort((a, b) => a.y - b.y || Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x) || a.x - b.x);
}
const range = (a, b, f) => { for (let i = a; i <= b; i++) f(i); };

export const PLANS = {
  house: { name: 'Cottage', words: /house|home|village|town|cabin|shop|room|building|city|farm/i, blocks: plan((put, cut) => {
    range(-3, 3, (x) => range(-3, 3, (z) => {
      const edge = Math.abs(x) === 3 || Math.abs(z) === 3, corner = Math.abs(x) === 3 && Math.abs(z) === 3;
      if (edge) range(0, 3, (y) => put(x, y, z, corner ? C.wood : y ? C.plank : C.stone));
    }));
    cut(0, 0, 3); cut(0, 1, 3);
    for (const x of [-2, 2]) put(x, 2, 3, C.glass);
    for (const s of [-3, 3]) range(-1, 1, (z) => put(s, 2, z, z ? C.glass : C.wood));
    range(0, 3, (i) => range(-3 + i, 3 - i, (x) => range(-3 + i, 3 - i, (z) => {
      if (Math.max(Math.abs(x), Math.abs(z)) === 3 - i) put(x, 4 + i, z, C.red);
    })));
  }) },
  castle: { name: 'Tower', words: /castle|tower|knight|dungeon|king|fort|wall|boss|dragon|arena|sword|battle/i, blocks: plan((put, cut) => {
    range(-3, 3, (x) => range(-3, 3, (z) => {
      const r = Math.hypot(x, z);
      if (r < 2.5 || r > 3.5) return;
      range(0, 7, (y) => put(x, y, z, (x * 7 + y * 3 + z * 5) % 4 ? C.stone : C.dark));
      if ((x + z) % 2) put(x, 8, z, C.dark);
    }));
    for (const y of [0, 1]) cut(0, y, 3);
    for (const y of [4, 5]) for (const [x, z] of [[0, 3], [3, 0], [-3, 0], [0, -3]]) put(x, y, z, C.glass);
    range(-2, 2, (x) => range(-2, 2, (z) => { if (Math.hypot(x, z) < 2.5) put(x, 7, z, C.wood); }));
    range(8, 11, (y) => put(0, y, 0, C.wood));
    put(1, 11, 0, C.red); put(2, 11, 0, C.red); put(1, 10, 0, C.red);
  }) },
  tree: { name: 'Giant tree', words: /tree|forest|jungle|garden|nature|grass|flower|park|island|animal/i, blocks: plan((put) => {
    range(0, 5, (y) => { put(0, y, 0, C.wood); put(1, y, 0, C.wood); put(0, y, 1, C.wood); put(1, y, 1, C.wood); });
    for (const [x, z] of [[-1, 0], [2, 1], [0, 2], [1, -1]]) put(x, 0, z, C.wood);
    range(-3, 4, (x) => range(-3, 4, (z) => range(4, 9, (y) => {
      const r = Math.hypot((x - 0.5) / 3.9, (y - 6.4) / 2.9, (z - 0.5) / 3.9);
      if (r < 1 && r > 0.72) put(x, y, z, (x * 5 + y * 3 + z * 7) % 9 === 0 ? C.red : (x + y + z) % 3 ? C.leaf : C.lime);
    })));
  }) },
  rocket: { name: 'Rocket', words: /space|rocket|alien|planet|moon|star|laser|ship|robot|sci|car|race|vehicle|drive|plane/i, blocks: plan((put) => {
    range(-2, 2, (x) => range(-2, 2, (z) => {
      const r = Math.hypot(x, z);
      if (r < 1.5) put(x, 0, z, C.lava);
      if (r > 1.5 && r < 2.4) range(1, 8, (y) => put(x, y, z, y === 3 || y === 7 ? C.red : C.white));
      if (r < 1.5) { put(x, 9, z, C.red); if (r < 1.1) put(x, 10, z, C.red); }
    }));
    put(0, 11, 0, C.red); put(0, 12, 0, C.gold);
    for (const y of [5]) for (const [x, z] of [[0, 2], [2, 0], [-2, 0], [0, -2]]) put(x, y, z, C.glass);
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) range(0, 2, (y) => { put(x * 3, y, z * 3, C.red); if (!y) put(x * 4, 0, z * 4, C.red); });
  }) },
  volcano: { name: 'Volcano', words: /lava|volcano|fire|mountain|hill|cave|desert|rock|parkour|jump|climb/i, blocks: plan((put) => {
    range(0, 5, (y) => range(-5, 5, (x) => range(-5, 5, (z) => {
      const r = Math.hypot(x, z), wide = 5 - y * 0.62;
      if (r <= wide && r > wide - 1) put(x, y, z, (x * 3 + z * 5) % 7 === 0 && y > 1 ? C.lava : (x + y + z) % 3 ? C.dark : C.black);
    })));
    range(-1, 1, (x) => range(-1, 1, (z) => put(x, 5, z, C.lava)));
    put(0, 6, 0, C.gold);
  }) },
};
const NAMES = Object.keys(PLANS);
/** What to build: what the wish is about when that is known, then the others. */
export function choose(wish, n) {
  const first = Math.max(0, NAMES.findIndex((k) => PLANS[k].words.test(wish)));
  return NAMES[(first + n) % NAMES.length];
}

const ease = (t) => t * t * (3 - 2 * t);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** A small picture with a darker rim, so that blocks side by side stay separate blocks. */
function skin() {
  const n = 16, data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const x = i % n, y = (i - x) / n, rim = x === 0 || y === 0 || x === n - 1 || y === n - 1;
    const v = rim ? 165 : 226 + ((x * 73 + y * 151 + x * y * 31) % 30);
    data.set([v, v, v, 255], i * 4);
  }
  const t = new THREE.DataTexture(data, n, n);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** `sign` is the line of text on the screen, `help` the sign that invites the player to join in; `calm` leaves out the flying. */
export function createSite(world, sign, { calm = false, rand = Math.random, help = null } = {}) {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xfff0d2, 2.2);
  sun.position.set(18, 30, 24);
  scene.add(new THREE.HemisphereLight(0xe6f1ff, 0x8a8574, 1.5), sun);
  const cube = new THREE.BoxGeometry(B, B, B), map = skin();
  const mesh = (material, max) => {
    const m = new THREE.InstancedMesh(cube, material, max);
    m.setColorAt(0, new THREE.Color());
    m.count = 0;
    m.frustumCulled = false;
    scene.add(m);
    return m;
  };
  const solid = mesh(new THREE.MeshLambertMaterial({ map }), MAX);
  const shine = mesh(new THREE.MeshBasicMaterial({ map, toneMapped: false }), LOOSE + HANDS);
  const ghost = mesh(new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.16, depthWrite: false }), NEXT);
  const beam = mesh(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3, depthWrite: false, toneMapped: false }), LOOSE); // so they are seen from afar
  const base = new THREE.Mesh(new THREE.BoxGeometry(1, 0.06, 1), new THREE.MeshLambertMaterial({ color: 0xd8b26a, transparent: true, opacity: 0.75 }));
  base.visible = false;
  scene.add(base);

  let state = 'off'; // 'waiting' | 'on' | 'leaving'
  let clock = 0, since = 0, wish = '', built = 0, brought = 0, happy = true;
  let sites = [], loose = [], hands = 0, nextLoose = 0, warm = 0;
  const dummy = new THREE.Object3D(), color = new THREE.Color(), forward = new THREE.Vector3(), eye = new THREE.Vector3();

  const walking = () => world.controller.mode !== 'none' && world.camera.position.distanceTo(world.me.pos) < 60;
  const site = () => sites.at(-1);

  /** Where the game's own things stand, so the site does not land on them. Land and sky are too wide to count. */
  function standing() {
    const mine = world.avatar?.(world.me.id), out = [], box = new THREE.Box3();
    let left = 1500;
    const visit = (o) => {
      if (o === mine || !o.visible || left-- < 0) return;
      if (o.isMesh && o.geometry?.attributes?.position && !o.isInstancedMesh) {
        o.geometry.boundingBox ?? o.geometry.computeBoundingBox();
        box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        if (box.max.x - box.min.x < 25 && box.max.z - box.min.z < 25 && box.max.y - box.min.y > 0.3) out.push({ x0: box.min.x, x1: box.max.x, z0: box.min.z, z1: box.max.z });
      }
      for (const c of o.children) visit(c);
    };
    visit(world.scene);
    return out;
  }

  /** Somewhere flat, near and in view. The middle is `far` metres away. */
  function findPlot(half) {
    const { camera, me } = world;
    const things = standing();
    camera.getWorldDirection(forward);
    const walks = walking();
    const from = walks ? me.pos : eye.copy(camera.position);
    const ahead = Math.hypot(forward.x, forward.z) < 0.01 ? -Math.PI / 2 : Math.atan2(forward.z, forward.x);
    let best = null;
    for (const far of [half + 6, half + 10, half + 3.5]) for (const turn of [0.4, -0.4, 0.65, -0.65, 0, 0.9, -0.9, 1.5, -1.5, 2.4, -2.4, 3.1]) {
      const x = from.x + Math.cos(ahead + turn) * far, z = from.z + Math.sin(ahead + turn) * far;
      const hs = [[0, 0], [half, half], [-half, half], [half, -half], [-half, -half], [half, 0], [-half, 0], [0, half], [0, -half]].map(([a, b]) => world.groundAt(x + a, z + b));
      if (!hs.every(Number.isFinite)) continue;
      const high = Math.max(...hs), low = Math.min(...hs);
      if (sites.some((s) => Math.hypot(s.x - x, s.z - z) < s.half + half + 0.5)) continue;
      const taken = things.filter((b) => b.x0 < x + half && b.x1 > x - half && b.z0 < z + half && b.z1 > z - half).length;
      const cost = Math.min(taken, 5) * 3 + (high - low) * 4 + (walks ? Math.abs(high - me.pos.y) * 2 : 0) + Math.abs(turn) + far * 0.1;
      if (!best || cost < best.cost) best = { x, z, y: high, cost };
    }
    // over nothing at all it hangs in the air in front of the player
    return best ?? { x: from.x + Math.cos(ahead) * (half + 7), z: from.z + Math.sin(ahead) * (half + 7), y: walks ? me.pos.y : from.y - 4 };
  }

  function nextSite() {
    const name = choose(wish, built);
    const { blocks } = PLANS[name];
    const half = (Math.max(...blocks.map((b) => Math.max(Math.abs(b.x), Math.abs(b.z)))) + 0.5) * B;
    if (sites.length >= SITES) sites.shift();
    sites.push({ ...findPlot(half), name, half, blocks, laid: [], due: clock + 0.4, doneAt: 0 });
  }

  /** One more block, coming from `from`. */
  function lay(from, delay = 0) {
    const s = site(), b = s.blocks[s.laid.length];
    if (!b) return false;
    const a = rand() * Math.PI * 2, d = s.half + 2 + rand() * 3;
    s.laid.push({
      x: s.x + b.x * B, y: s.y + (b.y + 0.5) * B, z: s.z + b.z * B, c: b.c,
      fx: from?.x ?? s.x + Math.cos(a) * d, fy: from?.y ?? s.y + 0.3, fz: from?.z ?? s.z + Math.sin(a) * d,
      at: clock + delay, fly: calm ? 0.01 : 0.65, lift: 1.5 + rand() * 1.5, spin: rand() * 6 - 3,
    });
    return true;
  }

  function scatter() {
    const { me } = world, s = site();
    for (let i = 0; i < 12; i++) {
      const a = rand() * Math.PI * 2, d = 3.5 + rand() * 6, x = me.pos.x + Math.cos(a) * d, z = me.pos.z + Math.sin(a) * d, y = world.groundAt(x, z);
      if (!Number.isFinite(y) || Math.abs(y - me.pos.y) > 1.6 || Math.max(Math.abs(x - s.x), Math.abs(z - s.z)) < s.half + 2.6) continue;
      loose.push({ x, y, z, c: [C.gold, C.glass, C.lime, C.red][Math.floor(rand() * 4)], born: clock });
      return;
    }
  }

  function carry() {
    const { me } = world, s = site();
    if (!walking()) { loose = []; return; }
    if (loose.length < LOOSE && clock > nextLoose) { nextLoose = clock + 0.5; scatter(); }
    loose = loose.filter((l) => {
      const d = Math.hypot(l.x - me.pos.x, l.z - me.pos.z);
      if (d > 22) return false; // left behind: another one appears nearer
      if (d > 1.25 || Math.abs(l.y - me.pos.y) > 2.6 || hands >= HANDS) return true;
      hands++;
      warm = clock;
      return false;
    });
    if (hands && Math.max(Math.abs(me.pos.x - s.x), Math.abs(me.pos.z - s.z)) < s.half + 2 && Math.abs(me.pos.y - s.y) < 8) {
      for (let i = 0; i < hands * WORTH; i++) lay({ x: me.pos.x, y: me.pos.y + 2, z: me.pos.z }, i * 0.07);
      brought += hands;
      hands = 0;
      warm = clock;
    }
  }

  function tell() {
    // only where the player can walk, and so can join in
    if (help) help.hidden = !(state === 'on' && !brought && clock - since < WAIT + HELP && walking());
    if (!sign) return;
    const s = state === 'on' && site();
    sign.hidden = !s;
    if (!s) return;
    // short: on a phone it shares one line with the game
    const part = Math.floor((s.laid.length / s.blocks.length) * 100);
    const todo = s.doneAt ? 'finished!' : !walking() ? `${part}%`
      : `${part}% · ${hands ? `bring ${hands === 1 ? 'it' : `all ${hands}`} to the build` : 'grab a glowing block'}`;
    const text = `${PLANS[s.name].name} ${todo}${brought ? ` · ${brought} brought` : ''}`;
    if (sign.textContent !== text) sign.textContent = text;
  }

  function pose() {
    let n = 0, g = 0, h = 0;
    const put = (m, i, x, y, z, size, c, turn = 0) => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(turn, turn * 1.3, 0);
      dummy.scale.setScalar(Math.max(1e-4, size));
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      if (c !== undefined) m.setColorAt(i, color.setHex(c));
    };
    const gone = state === 'leaving' ? clamp((clock - since) / (calm ? 0.01 : OUT), 0, 1) : 0;
    for (const s of sites) s.laid.forEach((b, i) => {
      if (n >= MAX) return;
      const t = (clock - b.at) / b.fly;
      if (t <= 0) return;
      const k = ease(clamp(t, 0, 1));
      let x = b.fx + (b.x - b.fx) * k, y = b.fy + (b.y - b.fy) * k + Math.sin(k * Math.PI) * b.lift, z = b.fz + (b.z - b.fz) * k;
      let size = 1 + (t > 1 && t < 1.35 ? Math.sin(((t - 1) / 0.35) * Math.PI) * 0.16 : 0), turn = (1 - k) * b.spin;
      if (s.doneAt && !calm) y += Math.max(0, Math.sin(clamp((clock - s.doneAt) * 2 - (b.y - s.y) * 0.15, 0, 1) * Math.PI)) * 0.35; // a wave through it
      if (gone) {
        const late = clamp(gone * 1.5 - (i / s.laid.length) * 0.5, 0, 1);
        const a = late * (happy ? 5 : 0.4), r = 1 + late * (happy ? 0.9 : 0.5), dx = x - s.x, dz = z - s.z;
        x = s.x + (dx * Math.cos(a) - dz * Math.sin(a)) * r;
        z = s.z + (dx * Math.sin(a) + dz * Math.cos(a)) * r;
        y = happy ? y + late * late * 9 : Math.max(s.y + 0.1, y - late * late * 12);
        size *= 1 - late * late;
        turn += late * 6;
      }
      put(solid, n++, x, y, z, size, b.c, turn);
    });
    const s = site();
    base.visible = !!s && !gone;
    if (s) {
      base.position.set(s.x, s.y + 0.02, s.z);
      base.scale.set(s.half * 2 + 0.5, 1, s.half * 2 + 0.5);
      if (!gone) for (let i = s.laid.length; i < s.blocks.length && g < NEXT; i++) put(ghost, g++, s.x + s.blocks[i].x * B, s.y + (s.blocks[i].y + 0.5) * B, s.z + s.blocks[i].z * B, 0.94);
    }
    if (!gone) {
      loose.forEach((l, i) => { put(beam, i, l.x, l.y + 2.2, l.z, 1, l.c); dummy.scale.set(0.16, 7, 0.16); dummy.updateMatrix(); beam.setMatrixAt(i, dummy.matrix); });
      for (const l of loose) put(shine, h++, l.x, l.y + 0.55 + (calm ? 0 : Math.sin(clock * 3 + l.born) * 0.12), l.z, Math.min(1, (clock - l.born) * 4) * (1 + Math.sin(clock * 5 + l.born) * 0.06), l.c, calm ? 0 : clock * 0.8 + l.born);
      for (let i = 0; i < hands; i++) put(shine, h++, world.me.pos.x, world.me.pos.y + 2.5 + i * B * 0.9, world.me.pos.z, 0.8, C.gold);
    }
    for (const [m, count] of [[solid, n], [ghost, g], [shine, h], [beam, gone ? 0 : loose.length]]) {
      m.count = count;
      m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;
    }
  }

  const clear = () => { state = 'off'; sites = []; loose = []; hands = 0; solid.count = ghost.count = shine.count = beam.count = 0; base.visible = false; tell(); };

  return {
    scene,
    get state() { return state; },
    get stats() { const s = site(); return { state, name: s?.name, plot: s && { x: s.x, y: s.y, z: s.z, half: s.half }, laid: s?.laid.length ?? 0, of: s?.blocks.length ?? 0, hands, brought, loose: loose.map(({ x, z }) => ({ x, z })) }; },
    /** The genie's mood: she works, or how it ended. */
    mood(mood, about = '') {
      if (mood === 'work') {
        if (state === 'waiting' || state === 'on') return;
        clear();
        [state, since, wish, built, brought] = ['waiting', clock, String(about), 0, 0];
      } else if (state === 'on') {
        [state, since, happy] = ['leaving', clock, mood !== 'sad'];
        tell();
      } else if (state === 'waiting') clear();
    },
    update(dt) {
      if (state === 'off') return;
      clock += dt;
      if (state === 'waiting') {
        if (clock - since < WAIT) return; // some wishes are over at once
        state = 'on';
        nextSite();
      }
      if (state === 'leaving') {
        if (clock - since > OUT) return clear();
      } else {
        let s = site();
        const far = Math.hypot(world.me.pos.x - s.x, world.me.pos.z - s.z);
        if (walking() && far > 45) { nextSite(); s = site(); } // the work follows the player
        if (!s.doneAt) {
          carry();
          if (clock > s.due) { s.due = clock + PACE; lay(); }
          if (s.laid.length === s.blocks.length) s.doneAt = Math.max(...s.laid.slice(-HANDS * WORTH).map((b) => b.at + b.fly));
        } else if (clock > s.doneAt + 2.5) { built++; nextSite(); }
      }
      pose();
      tell();
    },
    /** Call after the game has rendered. */
    render(renderer) {
      if (state !== 'on' && state !== 'leaving') return;
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(scene, world.camera);
      renderer.autoClear = auto;
    },
  };
}
