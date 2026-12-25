// world.ai (pathfinding, behavior trees, walking characters, bosses) and world.gen (dungeons,
// terrain, weather). Everything runs locally; the host shares what others must see.

import { installNpcSocieties } from './npc-society.js';

const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export function installWorldAi(world) {
  const { THREE } = world;
  const agents = new Set();
  const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  const vec = (v) => (Array.isArray(v) ? new THREE.Vector3(...v) : new THREE.Vector3().copy(v));

  // ---- pathfinding: A* over a grid, around solids ----
  function blocked(x, z, radius) {
    const g = world.groundAt(x, z);
    if (!Number.isFinite(g)) return true;
    for (const box of world.solids.values()) {
      if (x > box.min.x - radius && x < box.max.x + radius && z > box.min.z - radius && z < box.max.z + radius
        && box.max.y > g + 0.5 && box.min.y < g + 1.6) return true;
    }
    return false;
  }

  /** Points from `from` to `to` (without the start), or null when there is no way. */
  function path(from, to, { cell = 1, radius = 0.45, limit = 4000 } = {}) {
    if (!from || !to || ![from.x, from.z, to.x, to.z, cell, radius, limit].every(Number.isFinite) || cell <= 0 || radius < 0 || limit <= 0) return null;
    const sx = Math.round(from.x / cell), sz = Math.round(from.z / cell);
    const tx = Math.round(to.x / cell), tz = Math.round(to.z / cell);
    if (![sx, sz, tx, tz].every(Number.isSafeInteger)) return null;
    const occupied = new Map(); // each grid cell consults the terrain and solids at most once per route
    const isBlocked = (x, z) => {
      const key = `${x},${z}`;
      if (!occupied.has(key)) occupied.set(key, blocked(x * cell, z * cell, radius));
      return occupied.get(key);
    };
    if (isBlocked(tx, tz)) return null;
    const key = (x, z) => `${x},${z}`;
    // Stable min-heap: keep the original insertion order when two candidates
    // have equal priority, while avoiding a scan of every open node each turn.
    let serial = 0;
    const open = [];
    const before = (a, b) => a.f < b.f || (a.f === b.f && a.i < b.i);
    const push = (node) => {
      node.i = serial++;
      let k = open.length;
      open.push(node);
      while (k) {
        const p = (k - 1) >> 1;
        if (!before(node, open[p])) break;
        open[k] = open[p];
        k = p;
      }
      open[k] = node;
    };
    const pop = () => {
      const first = open[0], last = open.pop();
      if (!open.length) return first;
      let k = 0;
      while (k * 2 + 1 < open.length) {
        let c = k * 2 + 1;
        if (c + 1 < open.length && before(open[c + 1], open[c])) c++;
        if (!before(open[c], last)) break;
        open[k] = open[c];
        k = c;
      }
      open[k] = last;
      return first;
    };
    push({ x: sx, z: sz, g: 0, f: 0, from: null });
    const best = new Map([[key(sx, sz), 0]]);
    for (let n = 0; open.length && n < limit; n++) {
      const node = pop();
      if (node.g > best.get(key(node.x, node.z))) { n--; continue; }
      if (node.x === tx && node.z === tz) {
        const points = [];
        for (let p = node; p.from; p = p.from) points.push(new THREE.Vector3(p.x * cell, world.groundAt(p.x * cell, p.z * cell), p.z * cell));
        return points.reverse();
      }
      for (const [dx, dz] of STEPS) {
        const x = node.x + dx, z = node.z + dz;
        const g = node.g + Math.hypot(dx, dz);
        const at = key(x, z);
        if (g >= (best.get(at) ?? Infinity) || isBlocked(x, z)) continue;
        if (dx && dz && (isBlocked(x, node.z) || isBlocked(node.x, z))) continue;
        best.set(at, g);
        push({ x, z, g, f: g + Math.hypot(tx - x, tz - z), from: node });
      }
    }
    return null;
  }

  // ---- behavior trees: a node is (ctx, dt) => 'success' | 'failure' | 'running' ----
  const bt = {
    sequence: (...nodes) => (ctx, dt) => {
      for (const node of nodes) { const r = node(ctx, dt); if (r !== 'success') return r; }
      return 'success';
    },
    selector: (...nodes) => (ctx, dt) => {
      for (const node of nodes) { const r = node(ctx, dt); if (r !== 'failure') return r; }
      return 'failure';
    },
    when: (test) => (ctx) => (test(ctx) ? 'success' : 'failure'),
    do: (run) => (ctx, dt) => run(ctx, dt) ?? 'success',
  };

  // ---- characters that walk ----
  function agent(object, { speed = 3, brain, name = '' } = {}) {
    let route = [], chase = null, wander = null, planAt = 0, idle = 0;
    const a = {
      object, speed, name,
      get moving() { return route.length > 0; },
      goTo(point) { chase = wander = null; route = path(object.position, vec(point)) ?? []; return route.length > 0; },
      follow(target, gap = 2) { wander = null; if (chase?.target !== target) planAt = 0; chase = { target, gap }; },
      wander(radius = 6) { chase = null; wander = { at: object.position.clone(), radius }; },
      stop() { route = []; chase = wander = null; },
      remove() { agents.delete(a); world.remove(object); },
      update(dt) {
        brain?.(a, dt);
        if (chase && world.time >= planAt) {
          planAt = world.time + 0.4;
          const goal = chase.target.pos ?? chase.target.position ?? chase.target;
          route = object.position.distanceTo(goal) > chase.gap ? path(object.position, goal) ?? [] : [];
        }
        if (wander && !route.length && (idle -= dt) <= 0) {
          idle = 1 + world.rand() * 3;
          const to = wander.at.clone();
          to.x += (world.rand() - 0.5) * wander.radius * 2;
          to.z += (world.rand() - 0.5) * wander.radius * 2;
          route = path(object.position, to, { limit: 600 }) ?? [];
        }
        let left = a.speed * dt;
        while (left > 0 && route.length) {
          const next = route[0];
          const dx = next.x - object.position.x, dz = next.z - object.position.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.001) object.rotation.y = Math.atan2(-dx, -dz); // the front is -z, like the players
          const k = d <= left ? 1 : left / d;
          object.position.x += dx * k;
          object.position.z += dz * k;
          left -= d;
          if (k === 1) route.shift();
        }
        object.position.y = world.groundAt(object.position.x, object.position.z);
      },
      /** Press E next to it to talk: tree as in world.play.dialogue. */
      talk(tree, { label = 'Talk' } = {}) {
        const talk = world.play.dialogue(tree);
        a.talking = talk;
        world.interact(object, { label, range: 3, onUse: () => { route = []; talk.start(); } });
        return talk;
      },
      talking: null,
    };
    if (!object.parent) world.add(object);
    agents.add(a);
    return a;
  }

  /** phases: [{ below: 0.6, enter() }] - each fires once as health falls past it. */
  function boss(fighter, phases) {
    let next = 0;
    const list = [...phases].sort((a, b) => b.below - a.below);
    return {
      get phase() { return next; },
      update() {
        while (next < list.length && fighter.hp / fighter.max <= list[next].below) list[next++].enter?.(fighter);
      },
    };
  }

  // ---- generation ----
  /** Rooms joined by corridors, as rows for fx.tilemap: '#' wall, '.' floor. */
  function dungeon({ width = 31, height = 31, rooms = 8 } = {}) {
    width = Math.max(12, Math.min(64, width));
    height = Math.max(12, Math.min(64, height));
    const grid = Array.from({ length: height }, () => Array(width).fill('#'));
    const found = [];
    const int = (lo, hi) => lo + Math.floor(world.rand() * (hi - lo + 1));
    const dig = (x, z) => { grid[z][x] = '.'; };
    for (let tries = 0; tries < 200 && found.length < rooms; tries++) {
      const w = int(3, 7), h = int(3, 7);
      if (w > width - 3 || h > height - 3) continue;
      const r = { x: int(1, width - w - 2), z: int(1, height - h - 2), w, h };
      if (found.some((o) => r.x <= o.x + o.w && r.x + r.w >= o.x && r.z <= o.z + o.h && r.z + r.h >= o.z)) continue;
      r.cx = r.x + (r.w >> 1);
      r.cz = r.z + (r.h >> 1);
      for (let z = r.z; z < r.z + r.h; z++) for (let x = r.x; x < r.x + r.w; x++) dig(x, z);
      const last = found[found.length - 1];
      if (last) {
        for (let x = Math.min(last.cx, r.cx); x <= Math.max(last.cx, r.cx); x++) dig(x, last.cz);
        for (let z = Math.min(last.cz, r.cz); z <= Math.max(last.cz, r.cz); z++) dig(r.cx, z);
      }
      found.push(r);
    }
    return { rows: grid.map((row) => row.join('')), rooms: found };
  }

  let sky = null; // the current weather
  /** 'clear' | 'rain' | 'snow' | 'fog' | 'storm'. Particles follow the player. */
  function weather(kind = 'clear') {
    if (sky) {
      sky.emitter?.stop();
      sky.cancel?.();
      world.scene.fog = sky.before;
    }
    sky = { kind, before: world.scene.fog };
    if (kind === 'fog') world.scene.fog = new THREE.Fog(0xc9d6e3, 8, 55);
    else if (kind === 'storm') world.scene.fog = new THREE.Fog(0x5b6577, 15, 90);
    const particles = kind === 'storm' ? 'rain' : kind;
    if (particles === 'rain' || particles === 'snow') sky.emitter = world.fx.emitter(particles, { at: [world.me.pos.x, 0, world.me.pos.z] });
    if (kind === 'storm') {
      sky.cancel = world.every(5, () => {
        world.shake(0.4);
        world.sound('boom');
      });
    }
  }

  const societies = installNpcSocieties(world,path,blocked);
  // Optional game-authored navigation geometry. This registration is diagnostic,
  // not a replacement for the grid path finder or proof of valid navigation.
  let navigationMesh=null;
  world.ai = { path, bt, agent, boss, society: societies.create, disposeNpcSocieties: societies.dispose,
    setNavigationMesh(mesh) {
      if(mesh!==null&&(!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||!mesh.geometry?.getAttribute('position')))throw new TypeError('Navigation mesh must be a static Mesh or null.');
      navigationMesh=mesh;
    },
    navigationMesh:()=>navigationMesh,
  };
  world.gen = { dungeon, weather };

  return function stepAi(dt) {
    societies.step(num(dt,0));
    sky?.emitter?.at.set(world.me.pos.x, world.me.pos.y, world.me.pos.z);
    for (const a of agents) a.update(num(dt, 0));
    for (const a of agents) a.talking?.update();
  };
}
