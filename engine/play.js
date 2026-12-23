// world.play: ready-made gameplay rules. Plain data with save() and load(), so the host can keep
// any of it in world.shared. None of it syncs by itself.

export function createPlay(world) {
  const now = () => world.time;
  const rand = () => world.rand();
  const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const own = (o, k) => Object.hasOwn(o, k);
  // copies the named fields, so loading a stranger's data cannot replace functions
  const saver = (self, fields) => {
    self.save = () => JSON.parse(JSON.stringify(Object.fromEntries(fields.map((f) => [f, self[f]]))));
    self.load = (data) => {
      if (data && typeof data === 'object') for (const f of fields) if (own(data, f)) self[f] = JSON.parse(JSON.stringify(data[f]));
      return self;
    };
    return self;
  };

  // ---- combat ----
  function fighter({ hp = 100, armor = 0, team = '', safeFor = 0.3, onDeath, onHurt } = {}) {
    const f = {
      hp, max: hp, armor, team, safeUntil: 0,
      get alive() { return f.hp > 0; },
      /** Returns the damage done. Same team and the moment after a hit do nothing. */
      damage(amount, from) {
        if (!f.alive || now() < f.safeUntil || (f.team && from?.team === f.team)) return 0;
        const dealt = Math.min(f.hp, Math.max(0, num(amount, 0) - f.armor));
        f.hp -= dealt;
        if (dealt) {
          f.safeUntil = now() + safeFor;
          onHurt?.(dealt, from);
          if (f.hp <= 0) onDeath?.(from);
        }
        return dealt;
      },
      heal(amount) { if (f.alive) f.hp = Math.min(f.max, f.hp + Math.max(0, num(amount, 0))); },
      revive() { f.hp = f.max; f.safeUntil = now() + 1; },
    };
    return saver(f, ['hp', 'max', 'armor', 'team']);
  }

  // ---- weapons ----
  function weapon({ damage = 10, rate = 3, range = 30, ammo = Infinity, reload = 1.5, spread = 0 } = {}) {
    let readyAt = 0;
    const w = {
      damage, range, spread, clip: ammo, ammo,
      get reloading() { return w.ammo <= 0 && now() < readyAt; },
      /** True when a shot goes off now. */
      fire() {
        if (w.ammo <= 0 && now() >= readyAt) w.ammo = w.clip;
        if (now() < readyAt || w.ammo <= 0) return false;
        w.ammo--;
        readyAt = now() + (w.ammo <= 0 ? reload : 1 / rate);
        return true;
      },
      reload() { if (w.ammo < w.clip) { w.ammo = 0; readyAt = now() + reload; } },
    };
    return w;
  }

  // ---- abilities ----
  function abilities(defs, { energy = 100, regen = 10 } = {}) {
    const readyAt = {};
    let spent = 0, at = 0;
    const level = () => Math.min(energy, energy - spent + (now() - at) * regen);
    return {
      get energy() { return level(); },
      cooldown: (name) => Math.max(0, (readyAt[name] ?? 0) - now()),
      use(name) {
        if (!own(defs, name)) return false;
        const { cooldown = 1, cost = 0, run } = defs[name];
        if (now() < (readyAt[name] ?? 0) || level() < cost) return false;
        spent = energy - level() + cost;
        at = now();
        readyAt[name] = now() + cooldown;
        run?.(world);
        return true;
      },
    };
  }

  // ---- inventory, loot, crafting ----
  function inventory({ size = 20, stack = 99 } = {}) {
    const inv = {
      slots: [], // [{ id, count }]
      count: (id) => inv.slots.reduce((n, s) => n + (s.id === id ? s.count : 0), 0),
      /** Returns how many did not fit. */
      add(id, n = 1) {
        let left = Math.max(0, Math.floor(n));
        for (const s of inv.slots) {
          if (s.id !== id) continue;
          const take = Math.min(left, stack - s.count);
          s.count += take;
          left -= take;
        }
        while (left > 0 && inv.slots.length < size) {
          const take = Math.min(left, stack);
          inv.slots.push({ id, count: take });
          left -= take;
        }
        return left;
      },
      remove(id, n = 1) {
        if (inv.count(id) < n) return false;
        let left = n;
        for (let i = inv.slots.length - 1; i >= 0 && left > 0; i--) {
          const s = inv.slots[i];
          if (s.id !== id) continue;
          const take = Math.min(left, s.count);
          s.count -= take;
          left -= take;
          if (!s.count) inv.slots.splice(i, 1);
        }
        return true;
      },
      has: (needs) => Object.entries(needs).every(([id, n]) => inv.count(id) >= n),
      /** recipe: { needs: { wood: 2 }, gives: { plank: 4 } } */
      craft(recipe) {
        if (!inv.has(recipe.needs)) return false;
        const before = JSON.stringify(inv.slots);
        for (const [id, n] of Object.entries(recipe.needs)) inv.remove(id, n);
        for (const [id, n] of Object.entries(recipe.gives)) {
          if (inv.add(id, n)) { inv.slots = JSON.parse(before); return false; } // no room: nothing happens
        }
        return true;
      },
    };
    return saver(inv, ['slots']);
  }

  /** table: [{ id, weight, min, max }] */
  function loot(table, rolls = 1) {
    const total = table.reduce((sum, e) => sum + (e.weight ?? 1), 0);
    const found = [];
    for (let i = 0; i < rolls && total > 0; i++) {
      let pick = rand() * total;
      const entry = table.find((e) => (pick -= e.weight ?? 1) < 0) ?? table[table.length - 1];
      if (entry.id == null) continue;
      const min = entry.min ?? 1;
      found.push({ id: entry.id, count: min + Math.floor(rand() * ((entry.max ?? min) - min + 1)) });
    }
    return found;
  }

  // ---- quests ----
  /** defs: { id: { title, goals: { wolf: 3 }, after: 'otherId', reward } } */
  function quests(defs, { onDone } = {}) {
    const q = {
      active: {}, // id -> { event: count }
      done: [],
      start(id) {
        if (!own(defs, id) || q.active[id] || q.done.includes(id)) return false;
        if (defs[id].after && !q.done.includes(defs[id].after)) return false;
        q.active[id] = {};
        return true;
      },
      progress(event, n = 1) {
        for (const [id, have] of Object.entries(q.active)) {
          const { goals } = defs[id];
          if (own(goals, event)) have[event] = Math.min(goals[event], (have[event] ?? 0) + n);
          if (Object.entries(goals).every(([k, need]) => (have[k] ?? 0) >= need)) {
            delete q.active[id];
            q.done.push(id);
            onDone?.(id, defs[id].reward);
          }
        }
      },
      text() {
        return Object.entries(q.active).map(([id, have]) => `${defs[id].title ?? id}: ${Object.entries(defs[id].goals)
          .map(([k, need]) => `${k} ${have[k] ?? 0}/${need}`).join(', ')}`).join('\n');
      },
    };
    return saver(q, ['active', 'done']);
  }

  // ---- dialogue ----
  /** tree: { start: { who, text, choices: [{ text, next, do, when }] } } */
  function dialogue(tree) {
    const d = {
      node: null,
      get current() {
        if (!d.node) return null;
        const n = tree[d.node];
        return { who: n.who ?? '', text: n.text, choices: (n.choices ?? []).filter((c) => !c.when || c.when()) };
      },
      start(at = 'start') { d.node = own(tree, at) ? at : null; show(); },
      choose(i) {
        const choice = d.current?.choices[i];
        if (!choice) return;
        choice.do?.();
        d.node = choice.next && own(tree, choice.next) ? choice.next : null;
        show();
      },
      end() { d.node = null; show(); },
      /** Call from update: keys Z, X, C (also shown as touch buttons) pick a choice. */
      update() {
        ['KeyZ', 'KeyX', 'KeyC'].forEach((key, i) => { if (d.node && world.input.pressed(key)) d.choose(i); });
      },
    };
    function show() {
      const { hud } = world;
      hud.clear('dialogue');
      for (const key of ['KeyZ', 'KeyX', 'KeyC']) hud.clear(key);
      const c = d.current;
      if (!c) return;
      const lines = c.choices.slice(0, 3).map((choice, i) => `${'ZXC'[i]}: ${choice.text}`);
      hud.text('dialogue', [c.who ? `${c.who}: ${c.text}` : c.text, ...lines].join('\n'), 'bottom');
      c.choices.slice(0, 3).forEach((choice, i) => hud.button('Key' + 'ZXC'[i], choice.text.slice(0, 12)));
    }
    return d;
  }

  // ---- progression and survival ----
  function progress({ base = 100, growth = 1.4, onLevel } = {}) {
    const p = {
      level: 1, xp: 0,
      get next() { return Math.round(base * growth ** (p.level - 1)); },
      gain(amount) {
        p.xp += Math.max(0, num(amount, 0));
        while (p.xp >= p.next && p.level < 999) {
          p.xp -= p.next;
          p.level++;
          onLevel?.(p.level);
        }
      },
    };
    return saver(p, ['level', 'xp']);
  }

  /** defs: { food: { max: 100, drain: 1 } }. Call update(dt); empty() lists what ran out. */
  function needs(defs) {
    const n = {
      values: Object.fromEntries(Object.entries(defs).map(([k, d]) => [k, d.max ?? 100])),
      update(dt) {
        for (const [k, d] of Object.entries(defs)) n.values[k] = clamp(n.values[k] - (d.drain ?? 1) * dt, 0, d.max ?? 100);
      },
      refill(k, amount) { if (own(defs, k)) n.values[k] = clamp(n.values[k] + amount, 0, defs[k].max ?? 100); },
      empty: () => Object.keys(defs).filter((k) => n.values[k] <= 0),
      ratio: (k) => (own(defs, k) ? n.values[k] / (defs[k].max ?? 100) : 0),
    };
    return saver(n, ['values']);
  }

  // ---- building ----
  /** Blocks on a grid. kinds: { wall: { color, size: [w,h,d], solid } } */
  function builder(kinds, { cell = 2, limit = 400 } = {}) {
    const { THREE } = world;
    const meshes = new Map(); // "x,y,z" -> mesh
    const b = {
      blocks: {}, // "x,y,z" -> kind
      cellOf: (p, level = 0) => [Math.round(p.x / cell), level, Math.round(p.z / cell)],
      place([x, y, z], kind) {
        const key = `${x},${y},${z}`;
        if (!own(kinds, kind) || b.blocks[key] || Object.keys(b.blocks).length >= limit) return false;
        const { color = 0xc8a064, size = [cell, cell, cell], solid = true } = kinds[kind];
        const mesh = new THREE.Mesh(world.asset(`box:${size}`, () => new THREE.BoxGeometry(...size)),
          world.asset(`mat:${color}`, () => new THREE.MeshLambertMaterial({ color })));
        const px = x * cell, pz = z * cell;
        mesh.position.set(px, world.groundAt(px, pz) + y * cell + size[1] / 2, pz);
        mesh.castShadow = mesh.receiveShadow = true;
        if (solid) world.addSolid(mesh);
        else world.add(mesh);
        meshes.set(key, mesh);
        b.blocks[key] = kind;
        return true;
      },
      remove([x, y, z]) {
        const key = `${x},${y},${z}`;
        if (!meshes.has(key)) return false;
        world.remove(meshes.get(key));
        meshes.delete(key);
        delete b.blocks[key];
        return true;
      },
      save: () => ({ ...b.blocks }),
      /** Makes the world match saved blocks. */
      load(data = {}) {
        for (const key of Object.keys(b.blocks)) if (data[key] !== b.blocks[key]) b.remove(key.split(',').map(Number));
        for (const [key, kind] of Object.entries(data)) b.place(key.split(',').map(Number), kind);
        return b;
      },
    };
    return b;
  }

  // ---- racing ----
  function race(checkpoints, { laps = 3, radius = 4 } = {}) {
    const r = {
      racers: {}, // id -> { next, lap, start, time }
      start(ids) {
        r.racers = Object.fromEntries(ids.map((id) => [id, { next: 0, lap: 0, start: now(), time: null }]));
      },
      /** Feed each racer's position; returns their state. Checkpoints count only in order. */
      update(id, pos) {
        const s = own(r.racers, id) ? r.racers[id] : null;
        if (!s || s.time !== null) return s;
        const [x, z] = checkpoints[s.next];
        if (Math.hypot(pos.x - x, pos.z - z) > radius) return s;
        if (++s.next === checkpoints.length) {
          s.next = 0;
          if (++s.lap >= laps) s.time = now() - s.start;
        }
        return s;
      },
      standings: () => Object.entries(r.racers).sort(([, a], [, b]) =>
        (a.time ?? Infinity) - (b.time ?? Infinity) || b.lap - a.lap || b.next - a.next).map(([id]) => id),
    };
    // A new host can have a completely different game clock. Carry the time of the
    // snapshot so unfinished racers keep their elapsed time across the handoff.
    const { save, load } = saver(r, ['racers']);
    r.save = () => ({ ...save(), at: now() });
    r.load = (data) => {
      load(data);
      if (Number.isFinite(data?.at) && data.racers) {
        const offset = now() - data.at;
        for (const s of Object.values(r.racers)) if (s.time === null) s.start += offset;
      }
      return r;
    };
    return r;
  }

  // ---- cards ----
  function cards(list) {
    const shuffle = (a) => {
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    const c = {
      pile: shuffle([...list]), discards: [], hands: {},
      /** Draws into a player's hand; an empty pile takes the discards back. */
      draw(id, n = 1) {
        const hand = (c.hands[id] ??= []);
        for (let i = 0; i < n; i++) {
          if (!c.pile.length) c.pile = shuffle(c.discards.splice(0));
          if (!c.pile.length) break;
          hand.push(c.pile.pop());
        }
        return hand;
      },
      play(id, index) {
        const card = c.hands[id]?.[index];
        if (card === undefined) return null;
        c.hands[id].splice(index, 1);
        c.discards.push(card);
        return card;
      },
    };
    return saver(c, ['pile', 'discards', 'hands']);
  }

  // ---- puzzles ----
  /** Match three: swap neighbours, matches clear and new pieces fall in. */
  function match3({ cols = 7, rows = 7, kinds = 5 } = {}) {
    cols = clamp(cols, 3, 12);
    rows = clamp(rows, 3, 12);
    kinds = clamp(kinds, 3, 8);
    const piece = () => Math.floor(rand() * kinds);
    const found = () => {
      const hit = new Set();
      const g = p.grid;
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        if (x + 2 < cols && g[y][x] === g[y][x + 1] && g[y][x] === g[y][x + 2]) [0, 1, 2].forEach((i) => hit.add(y * cols + x + i));
        if (y + 2 < rows && g[y][x] === g[y + 1][x] && g[y][x] === g[y + 2][x]) [0, 1, 2].forEach((i) => hit.add((y + i) * cols + x));
      }
      return hit;
    };
    const settle = () => {
      let cleared = 0;
      for (let hit = found(), turns = 0; hit.size && turns < 30; hit = found(), turns++) {
        cleared += hit.size;
        for (let x = 0; x < cols; x++) {
          const keep = [];
          for (let y = rows - 1; y >= 0; y--) if (!hit.has(y * cols + x)) keep.push(p.grid[y][x]);
          for (let y = rows - 1, i = 0; y >= 0; y--, i++) p.grid[y][x] = i < keep.length ? keep[i] : piece();
        }
      }
      return cleared;
    };
    const p = {
      cols, rows, score: 0,
      grid: Array.from({ length: rows }, () => Array.from({ length: cols }, piece)),
      /** Returns how many pieces cleared; a swap that makes no match is undone. */
      swap(x1, y1, x2, y2) {
        const inside = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows;
        if (!inside(x1, y1) || !inside(x2, y2) || Math.abs(x1 - x2) + Math.abs(y1 - y2) !== 1) return 0;
        const flip = () => { [p.grid[y1][x1], p.grid[y2][x2]] = [p.grid[y2][x2], p.grid[y1][x1]]; };
        flip();
        const cleared = settle();
        if (!cleared) flip();
        p.score += cleared;
        return cleared;
      },
    };
    settle(); // start with a quiet board
    return saver(p, ['grid', 'score']);
  }

  // ---- matches ----
  /** lobby -> countdown -> playing -> over -> lobby. The host calls update(dt, playerCount). */
  function match({ min = 1, countdown = 3, seconds = 120, rest = 6, onPhase } = {}) {
    const m = {
      phase: 'lobby', left: 0, scores: {},
      update(dt, players) {
        m.left = Math.max(0, m.left - dt);
        if (m.phase === 'lobby' && players >= min) go('countdown', countdown);
        else if (m.phase === 'countdown' && players < min) go('lobby', 0);
        else if (m.phase === 'countdown' && !m.left) { m.scores = {}; go('playing', seconds); }
        else if (m.phase === 'playing' && !m.left) go('over', rest);
        else if (m.phase === 'over' && !m.left) go('lobby', 0);
      },
      score(id, n = 1) { if (m.phase === 'playing') m.scores[id] = (m.scores[id] ?? 0) + n; },
      end() { if (m.phase === 'playing') go('over', rest); },
      winner: () => Object.entries(m.scores).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    };
    function go(phase, left) {
      m.phase = phase;
      m.left = left;
      onPhase?.(phase);
    }
    return saver(m, ['phase', 'left', 'scores']);
  }

  return { fighter, weapon, abilities, inventory, loot, quests, dialogue, progress, needs, builder, race, cards, match3, match };
}
