// Building blocks for bigger games: timers, state machines, entities and systems, prefabs,
// scenes, cached assets and plugins. Everything here is local to one player; anything others
// must see goes through world.thing / world.shared.

export const ENGINE_VERSION = '1.1.0';
const MAX_FAILURES = 3; // a system or timer that keeps throwing is switched off

export function installCore(world, report) {
  let timers = [];
  const machines = new Set();
  const systems = new Map(); // name -> { needs, fn, failures }
  const entities = new Set();
  const prefabs = new Map();
  const scenes = new Map();
  const assets = new Map();
  const plugins = new Set();
  let scene = null; // { name, spec, scope }

  const guard = (owner, fn) => {
    try {
      fn();
      return true;
    } catch (e) {
      owner.failures = (owner.failures ?? 0) + 1;
      report(e);
      return owner.failures < MAX_FAILURES;
    }
  };

  // ---- timers (game time, so they pause with the game) ----
  const timer = (seconds, every, fn) => {
    const t = { at: world.time + Math.max(0, Number(seconds) || 0), every, fn, dead: false };
    timers.push(t);
    return () => { t.dead = true; };
  };
  world.after = (seconds, fn) => timer(seconds, 0, fn);
  world.every = (seconds, fn) => timer(seconds, Math.max(0.05, Number(seconds) || 0), fn);

  // ---- state machines ----
  world.machine = (states, initial) => {
    const machine = {
      state: null,
      time: 0, // seconds in the current state
      go(next, data) {
        if (!Object.hasOwn(states, next)) throw new Error(`No state "${next}"`);
        states[machine.state]?.exit?.(machine);
        machine.state = next;
        machine.time = 0;
        states[next].enter?.(machine, data);
      },
      stop() { machines.delete(machine); },
      update(dt) {
        machine.time += dt;
        const next = states[machine.state]?.update?.(machine, dt);
        if (typeof next === 'string' && next !== machine.state) machine.go(next);
      },
    };
    machine.go(initial ?? Object.keys(states)[0]);
    machines.add(machine);
    return machine;
  };

  // ---- entities, components (plain properties) and systems ----
  world.entity = (components = {}) => {
    const entity = { ...components };
    entities.add(entity);
    if (entity.object && !entity.object.parent) world.add(entity.object);
    return entity;
  };
  world.destroy = (entity) => {
    if (entities.delete(entity) && entity.object) world.remove(entity.object);
  };
  world.query = (...needs) => [...entities].filter((e) => needs.every((n) => e[n] !== undefined));
  world.system = (name, needs, fn) => { systems.set(String(name), { needs, fn }); };

  // ---- prefabs ----
  world.prefab = (name, factory) => { prefabs.set(String(name), factory); };
  world.prefabs = () => [...prefabs.keys()];
  world.spawn = (name, props = {}) => {
    const factory = prefabs.get(String(name));
    if (!factory) throw new Error(`No prefab "${name}"`);
    return world.entity({ ...factory(props, world), prefab: String(name) });
  };

  // ---- cached assets (geometry, materials, anything expensive to make twice) ----
  world.asset = (key, make) => {
    if (!assets.has(key)) assets.set(key, make(world));
    return assets.get(key);
  };

  // ---- scenes: everything made through the scope is removed when you leave ----
  function makeScope() {
    const undo = [];
    return {
      add(object) { world.add(object); undo.push(() => world.remove(object)); return object; },
      addSolid(mesh) { world.addSolid(mesh); undo.push(() => world.remove(mesh)); return mesh; },
      entity(components) { const e = world.entity(components); undo.push(() => world.destroy(e)); return e; },
      after(s, fn) { undo.push(world.after(s, fn)); },
      every(s, fn) { undo.push(world.every(s, fn)); },
      machine(states, initial) { const m = world.machine(states, initial); undo.push(() => m.stop()); return m; },
      clear() { for (const fn of undo.splice(0).reverse()) fn(); },
    };
  }
  world.scenes = {
    get current() { return scene?.name ?? null; },
    define(name, spec) { scenes.set(String(name), spec); },
    go(name, data) {
      const spec = scenes.get(String(name));
      if (!spec) throw new Error(`No scene "${name}"`);
      if (scene) {
        scene.spec.exit?.(world, scene.scope);
        scene.scope.clear();
      }
      scene = { name: String(name), spec, scope: makeScope() };
      spec.enter?.(world, scene.scope, data);
    },
  };

  // ---- plugins ----
  world.version = ENGINE_VERSION;
  world.use = (plugin) => {
    if (plugins.has(plugin)) return;
    plugins.add(plugin);
    plugin(world);
  };

  return function stepCore(dt) {
    const due = timers.filter((t) => !t.dead && t.at <= world.time);
    for (const t of due) {
      if (t.dead) continue; // cancelled by an earlier timer this frame
      if (!guard(t, t.fn) || !t.every) t.dead = true;
      else t.at = Math.max(t.at + t.every, world.time); // no burst of catch-up calls
    }
    timers = timers.filter((t) => !t.dead);
    for (const m of machines) if (!guard(m, () => m.update(dt))) machines.delete(m);
    for (const [name, system] of systems) {
      const run = () => { for (const e of world.query(...system.needs)) system.fn(e, dt, world); };
      if (!guard(system, run)) systems.delete(name);
    }
    if (scene?.spec.update && !guard(scene, () => scene.spec.update(world, dt, scene.scope))) scene.spec = { ...scene.spec, update: null };
  };
}
