// What was arranged by hand in the visual editor, kept in the game as one line: `export const layout = {...};`
// It is applied after the game has built its world. Things the code made are recognised by kind and by where
// the code first put them, so edits elsewhere in the code do not disturb them.

import { isAsset } from './assets.js';
import { readMetadata, writeMetadata } from './metadata.js';

/** What the editor can add. Each gets the kit and { at, rot, scale }. */
export const PIECES = {
  tree: (k, o) => k.tree({ ...o, kind: 'round' }),
  pine: (k, o) => k.tree({ ...o, kind: 'pine' }),
  blossom: (k, o) => k.tree({ ...o, kind: 'blossom' }),
  bush: (k, o) => k.bush(o),
  rock: (k, o) => k.rock(o),
  fence: (k, o) => k.fence([[o.at[0], o.at[1]], [o.at[0] + 4, o.at[1]]], o),
  house: (k, o) => k.house(o),
  barn: (k, o) => k.barn(o),
  windmill: (k, o) => k.windmill(o),
  sign: (k, o, a) => k.sign(a.text || 'HELLO', o),
  sheep: (k, o) => k.animal('sheep', o),
  cow: (k, o) => k.animal('cow', o),
  chicken: (k, o) => k.animal('chicken', o),
  block: null, // plain solid shapes, made below
  ramp: null,
};
export const DOES = ['nothing', 'message', 'bounce', 'home'];
const BUILDINGS = new Set(['barn', 'house', 'windmill']);
const MOST = { moved: 300, added: 300, land: 400, zones: 40 };

const round = (v, k = 100) => Math.round(v * k) / k;
const within = (v, min, max, fallback) => (Number.isFinite(v) ? round(Math.min(max, Math.max(min, v))) : fallback);
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').slice(0, max) : '');
const isName = (v) => typeof v === 'string' && /^[a-z0-9]{1,12}$/.test(v);
const list = (v, max) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, max) : []);

/** Ids name one thing each: a repeat would make one edit hit several. */
const unique = (items) => [...new Map(items.map((e) => [e.id, e])).values()];

function place(e) {
  const out = { x: within(e.x, -2000, 2000, 0), z: within(e.z, -2000, 2000, 0), r: within(e.r, -7, 7, 0), s: within(e.s, 0.1, 20, 1) };
  const h = within(e.h, -500, 500, undefined); // height above the ground
  if (h !== undefined) out.h = h;
  return out;
}

/** Only known fields with sane values get through, whoever wrote them. */
export function cleanLayout(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  const moved = list(o.moved, MOST.moved).flatMap((e) => {
    const k = text(e.k, 60);
    if (!k || !Array.isArray(e.f) || e.f.length !== 3 || !e.f.every(Number.isFinite)) return [];
    const f = e.f.map((v) => round(v));
    return [e.gone ? { k, f, gone: 1 } : { k, f, ...place(e) }];
  });
  const added = unique(list(o.added, MOST.added).flatMap((e) => {
    const what = text(e.what, 48);
    if (!isName(e.id) || !(Object.hasOwn(PIECES, what) || /^prefab:[\w -]{1,40}$/.test(what) || isAsset(what.slice(6)) && /^asset:.*(glb|png|jpg|webp)$/.test(what))) return [];
    return [{ id: e.id, what, ...place(e), ...(e.text ? { text: text(e.text, 48) } : {}), ...(Number.isInteger(e.color) && e.color >= 0 && e.color <= 0xffffff ? { color: e.color } : {}) }];
  }));
  const land = (Array.isArray(o.land) ? o.land : []).filter((s) => Array.isArray(s) && s.length === 4 && s.every(Number.isFinite)).slice(0, MOST.land)
    .map(([x, z, r, d]) => [within(x, -2000, 2000, 0), within(z, -2000, 2000, 0), within(r, 1, 30, 4), within(d, -4, 4, 0)]);
  const zones = unique(list(o.zones, MOST.zones).flatMap((e) => (isName(e.id)
    ? [{ id: e.id, name: text(e.name, 24).trim() || e.id, x: within(e.x, -2000, 2000, 0), z: within(e.z, -2000, 2000, 0), radius: within(e.radius, 0.5, 60, 3), does: DOES.includes(e.does) ? e.does : 'nothing', ...(e.text ? { text: text(e.text, 100) } : {}) }] : [])));
  if (moved.length) out.moved = moved;
  if (added.length) out.added = added;
  if (land.length) out.land = land;
  if (zones.length) out.zones = zones;
  if (o.spawn && Number.isFinite(o.spawn.x) && Number.isFinite(o.spawn.z)) {
    out.spawn = { x: within(o.spawn.x, -2000, 2000, 0), z: within(o.spawn.z, -2000, 2000, 0), r: within(o.spawn.r, -7, 7, 0) };
  }
  return out;
}

export function readLayout(code) {
  return cleanLayout(readMetadata(code, 'layout'));
}
export function writeLayout(code, layout) {
  const clean = cleanLayout(layout);
  return writeMetadata(code, 'layout', Object.keys(clean).length ? clean : null);
}

/** The layout in words, for the genie: the line itself can be long and is not the genie's to edit. */
export function describeLayout(layout) {
  const { moved = [], added = [], land = [], zones = [], spawn } = layout;
  const out = [];
  if (added.length) {
    const count = {};
    for (const a of added) {
      const name = a.what.startsWith('asset:') ? `"${(a.text ?? 'asset').replace(/["<>]/g, '')}" from the library` : a.what;
      count[name] = (count[name] ?? 0) + 1;
    }
    out.push(`added ${Object.entries(count).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  }
  if (moved.length) out.push(`moved or removed ${moved.length} things the code makes`);
  if (land.length) out.push('shaped the land');
  if (spawn) out.push(`players start at (${spawn.x}, ${spawn.z})`);
  if (zones.length) out.push(`zones: ${zones.map((z) => `"${z.name.replace(/["<>]/g, '')}" at (${z.x}, ${z.z}) radius ${z.radius}`).join(', ')}; world.zones.get(name)?.inside is true while the local player stands in one`);
  return out.length ? `The owner arranged the world by hand in the editor, and the engine applies that after setup: ${out.join('; ')}.` : '';
}

const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const mulberry = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const LIMITS = { x: [-2000, 2000], z: [-2000, 2000], h: [-500, 500], r: [-7, 7], s: [.1, 20], radius: [.5, 60], color: [0, 0xffffff] };
function checkEditPatch(key, old, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) throw new Error('Object edit needs fields');
  const fields = key === 'spawn' ? ['x','z','r'] : key.startsWith('z:') ? ['x','z','radius','name','does','text'] : ['x','z','h','r','s', ...(old.what === 'block' || old.what === 'ramp' ? ['color'] : []), ...(old.what === 'sign' ? ['text'] : [])];
  for (const [field, value] of Object.entries(patch)) {
    if (!fields.includes(field)) throw new Error('Unsupported property: ' + field);
    if (LIMITS[field]) {
      const [lo, hi] = LIMITS[field];
      if (!Number.isFinite(value) || value < lo || value > hi || field === 'color' && !Number.isInteger(value)) throw new Error('Value out of bounds: ' + field);
    } else if (field === 'does' ? !DOES.includes(value) : typeof value !== 'string' || value.length > (field === 'name' ? 24 : key.startsWith('z:') ? 100 : 48)) throw new Error('Invalid property: ' + field);
  }
}

/** Create it right after setup, before anything has moved. */
export function createStage(world) {
  const { THREE } = world;
  const ground = (x, z) => { const y = world.groundAt(x, z); return Number.isFinite(y) ? y : 0; };
  const things = new Map([...world.things.values()].filter((t) => t.object).map((t) => [t.object, t]));
  const skip = (o) => o.isLight || o.isCamera || o.isInstancedMesh || o.isPoints || o.userData.scenery || o === world.skyMesh || !(o.isMesh || o.isGroup || o.type === 'Object3D') || (!things.has(o) && !o.children.length && !o.isMesh);
  const originals = world.scene.children.filter((o) => !skip(o)).map((object, i) => {
    const thing = things.get(object);
    const geometry = object.geometry?.type?.replace(/(Buffer)?Geometry$/, '').toLowerCase();
    const editorId = typeof object.userData.editorId === 'string' && object.userData.editorId.length >= 1 && object.userData.editorId.length <= 48 && !/[^a-zA-Z0-9_-]/.test(object.userData.editorId) ? object.userData.editorId : null;
    const k = (thing ? `thing:${thing.id}` : editorId ? `editor:${editorId}` : object.userData.kit?.kind || object.name || geometry || 'group').slice(0, 60);
    const { x, y, z } = object.position;
    const h = y - ground(x, z);
    return {
      key: `o${i}`, k, f: thing || editorId ? [0, 0, 0] : [round(x), round(h), round(z)], object, thing, h,
      label: object.name || (thing?.id ?? editorId ?? k), kind: thing ? 'Thing' : object.userData.kit?.kind || geometry || object.type,
      home: object.position.clone(), turn: object.rotation.y, size: object.scale.clone(), state: thing && { ...thing.state },
    };
  });
  // Keys are independent of scene insertion order. If two roots are
  // indistinguishable (or their hashes collide), present them but refuse edits.
  const byKey = new Map();
  for (const item of originals) {
    const fingerprint = JSON.stringify([item.k, item.f]);
    const key = `o:${hash(fingerprint).toString(36)}:${hash('editor:' + fingerprint).toString(36)}`;
    const siblings = byKey.get(key) ?? [];
    siblings.push(item); byKey.set(key, siblings);
  }
  for (const [key, items] of byKey) items.forEach((item, i) => {
    item.ambiguous = items.length !== 1;
    item.key = item.ambiguous ? `${key}:amb:${i}` : key;
  });
  const land = world.kit?.saveLand?.();
  let layout = {};
  let claimed = new Map(); // key of an original -> its entry in layout.moved
  let extras = []; // { key, entry, object }
  let lost = 0;
  let inside = new Set();

  function put(item, e) {
    const { object, thing } = item;
    if (BUILDINGS.has(object.userData.kit?.kind)) world.kit.sculpt([[e.x, e.z, object.userData.kit.radius * 1.3, 0]]);
    const y = ground(e.x, e.z) + (e.h ?? item.h ?? 0);
    object.position.set(e.x, y, e.z);
    object.rotation.y = e.r;
    if (item.size) object.scale.copy(item.size).multiplyScalar(e.s);
    if (thing) {
      Object.assign(thing.state, { x: e.x, z: e.z, yaw: e.r });
      if (thing.state.y !== undefined) thing.state.y = y;
      if (thing.home) thing.home = [e.x, y, e.z];
    }
    world.kit?.settle?.(object);
  }

  function shape(a, o) {
    const s = 2 * (o.scale ?? 1);
    const material = world.kit.toon(a.color ?? (a.what === 'ramp' ? 0xffb703 : 0x5fa8ff));
    const geo = new THREE.BoxGeometry(2, a.what === 'ramp' ? 0.3 : 2, a.what === 'ramp' ? 6 : 2);
    const g = new THREE.Group();
    const steps = a.what === 'ramp' ? 10 : 1;
    // the engine's collision boxes are upright, so a ramp is a run of low steps the player walks up
    for (let i = 0; i < steps; i++) {
      const box = new THREE.Mesh(steps === 1 ? geo : new THREE.BoxGeometry(2, 0.2 * (i + 1), 0.6), material);
      box.position.set(0, steps === 1 ? 1 : 0.1 * (i + 1), steps === 1 ? 0 : 2.7 - i * 0.6);
      box.castShadow = box.receiveShadow = true;
      g.add(box);
    }
    g.position.set(o.at[0], ground(...o.at), o.at[1]);
    g.rotation.y = o.rot;
    g.scale.setScalar(s / 2);
    world.add(g);
    for (const box of g.children) world.addSolid(box);
    return g;
  }

  function make(a) {
    // its own randomness: the same look every time, and the game's own sequence is left alone
    const real = world.rand;
    world.rand = mulberry(hash(a.id));
    try {
      const o = { at: [a.x, a.z], rot: a.r, scale: a.s };
      let object;
      if (a.what.startsWith('prefab:')) {
        const entity = world.spawn(a.what.slice(7), { ...o, x: a.x, z: a.z, y: ground(a.x, a.z) });
        object = entity.object;
        if (!object) { world.destroy(entity); return null; }
        object.position.set(a.x, ground(a.x, a.z) + (a.h ?? 0), a.z);
        object.rotation.y = a.r;
        object.scale.setScalar(a.s);
        return { key: `a:${a.id}`, entry: a, object, entity };
      }
      if (a.what.startsWith('asset:')) {
        const id = a.what.slice(6);
        object = id.endsWith('.glb') ? world.model(id, o) : world.picture(id, o);
        // a picture is sized by its own shape, so it sits in a group that the editor can scale
        if (object.isSprite) { const g = new THREE.Group(); g.position.set(a.x, ground(a.x, a.z), a.z); object.position.set(0, 0.75, 0); g.add(object); world.add(g); object = g; }
      } else object = PIECES[a.what] ? PIECES[a.what](world.kit, o, a) : shape(a, o);
      object.rotation.y = a.r;
      object.scale.setScalar(a.s);
      if (a.h !== undefined) object.position.y = ground(a.x, a.z) + a.h;
      world.kit.settle?.(object);
      return { key: `a:${a.id}`, entry: a, object };
    } catch (e) {
      console.warn(`Could not place ${a.what}: ${e.message}`);
      return null;
    } finally {
      world.rand = real;
    }
  }

  /** Puts everything back as the code made it. */
  function reset() {
    for (const e of extras) (e.entity ? world.destroy(e.entity) : world.remove(e.object));
    extras = [];
    if (land) world.kit.restoreLand(land);
    for (const item of originals) {
      if (!claimed.has(item.key) && !layout.land) continue;
      const { object, thing } = item;
      if (claimed.get(item.key)?.gone) {
        object.visible = true;
        item.back?.();
        if (!object.parent) world.add(object);
        for (const mesh of item.solids ?? []) if (mesh === object || mesh.parent) world.addSolid(mesh);
        item.back = item.solids = undefined;
      }
      object.position.copy(item.home);
      object.rotation.y = item.turn;
      object.scale.copy(item.size);
      if (thing) {
        Object.assign(thing.state, item.state);
        if (thing.home) thing.home = [item.state.x, item.state.y, item.state.z];
      }
      world.kit?.settle?.(object);
    }
    claimed = new Map();
  }

  const stage = {
    get layout() { return layout; },
    get lost() { return lost; },
    originals,
    load(raw) {
      reset();
      layout = cleanLayout(raw);
      lost = 0;
      if (layout.land && world.kit?.sculpt(layout.land)) {
        for (const item of originals) put(item, stage.read(item.key));
      }
      for (const e of layout.moved ?? []) {
        const near = (a, b) => Math.abs(a - b) < 0.03;
        const matches = originals.filter((o) => o.k === e.k && o.f.every((v, i) => near(v, e.f[i])));
        const item = matches.length === 1 && !matches[0].ambiguous && !claimed.has(matches[0].key) ? matches[0] : null;
        if (!item) { lost++; continue; }
        claimed.set(item.key, e);
        if (e.gone) {
          item.solids = [];
          item.object.traverse((o) => { if (world.solids.has(o)) item.solids.push(o); });
          if (item.thing) item.object.visible = false; // really removed when play starts: see finish()
          else world.remove(item.object);
        } else put(item, e);
      }
      extras = (layout.added ?? []).map(make).filter(Boolean);
      // noted now: while something is being dragged its own height says nothing
      for (const e of extras) e.h = round(e.object.position.y - ground(e.entry.x, e.entry.z));
      world.zones.clear();
      for (const z of layout.zones ?? []) world.zones.set(z.name, { ...z, inside: false });
      inside = new Set();
      world.spawnPoint = layout.spawn ?? null;
      return lost;
    },
    /** Play is about to start: deleted shared things leave the room for good. */
    finish() {
      for (const item of originals) if (item.thing && claimed.get(item.key)?.gone) item.back ??= world.removeThing(item.thing.id);
    },
    items() {
      return [
        ...originals.filter((i) => !claimed.get(i.key)?.gone).map((i) => ({ key: i.key, label: i.label, kind: i.kind, group: 'From the code', object: i.object, ambiguous: i.ambiguous, changed: claimed.has(i.key) })),
        ...extras.map((e) => ({ key: e.key, label: (e.entry.what.startsWith('asset:') && e.entry.text) || e.entry.what.replace(/^(prefab|asset):/, ''), group: 'Added', kind: e.entry.what.startsWith('asset:') ? 'Asset' : e.entry.what.startsWith('prefab:') ? 'Prefab' : e.entry.what, object: e.object })),
      ];
    },
    object: (key) => (key.startsWith('a:') ? extras.find((e) => e.key === key)?.object : originals.find((i) => i.key === key)?.object),
    /** Where something is: { x, z, h, r, s } and, for added things, what they are. */
    read(key) {
      if (key === 'spawn') return layout.spawn ?? null;
      if (key.startsWith('z:')) return layout.zones?.find((z) => `z:${z.id}` === key) ?? null;
      if (key.startsWith('a:')) {
        const e = extras.find((x) => x.key === key);
        return e ? { ...e.entry, h: e.h, ...(e.entry.what === 'block' || e.entry.what === 'ramp' ? {color:e.entry.color ?? (e.entry.what==='ramp'?0xffb703:0x5fa8ff)} : {}) } : null;
      }
      const item = originals.find((i) => i.key === key);
      if (!item) return null;
      const e = claimed.get(key);
      return e ? { h: round(item.h), ...e } : { x: round(item.home.x), z: round(item.home.z), h: round(item.h), r: round(item.turn), s: 1 };
    },
    /** A new layout with one thing changed; `null` removes it. Nothing happens to the world until load(). */
    changed(key, patch) {
      return stage.changedMany([{ key, patch }]);
    },
    /** One all-or-nothing layout transaction. Preview transforms never change
     * this document. Missing/ambiguous roots and invalid fields reject the batch. */
    changedMany(edits) {
      if (!Array.isArray(edits) || edits.length < 1 || edits.length > 300) throw new Error('Select 1–300 editable objects');
      const next = structuredClone(layout);
      const seen = new Set();
      for (const { key, patch, reset } of edits) {
        if (typeof key !== 'string' || seen.has(key)) throw new Error('Invalid or repeated object selection');
        seen.add(key);
        const item = originals.find(o => o.key === key);
        const read = stage.read(key);
        if (!read || item?.ambiguous || item && claimed.get(key)?.gone) throw new Error('Object is no longer uniquely editable');
        if (reset) {
          if (!item) throw new Error('Only authored object overrides can be reset');
          next.moved = (next.moved ?? []).filter(e => e !== claimed.get(key) && !(e.k === item.k && e.f.every((v, i) => Math.abs(v - item.f[i]) < .03)));
          continue;
        }
        if (patch !== null) checkEditPatch(key, read, patch);

      if (key === 'spawn') {
        if (patch) next.spawn = { x: 0, z: 0, r: 0, ...next.spawn, ...patch };
        else delete next.spawn;
      } else if (key.startsWith('z:') || key.startsWith('a:')) {
        const field = key[0] === 'z' ? 'zones' : 'added';
        next[field] = (next[field] ?? []).flatMap((e) => (e.id !== key.slice(2) ? [e] : patch ? [{ ...e, ...patch }] : []));
      } else {
        const old = claimed.get(key);
        const at = (next.moved ?? []).findIndex(e => old && e.k === old.k && e.f.every((v, i) => v === old.f[i]));
        const entry = patch ? { k: item.k, f: item.f, ...stage.read(key), ...patch } : { k: item.k, f: item.f, gone: 1 };
        next.moved ??= [];
        if (at >= 0) next.moved[at] = entry;
        else next.moved.push(entry);
      }
      }
      const clean = cleanLayout(next);
      for (const name of ['moved', 'added', 'zones', 'land']) if ((clean[name]?.length ?? 0) !== (next[name]?.length ?? 0)) throw new Error('Scene edit exceeds layout capacity or contains an invalid object');
      return clean;
    },
    step() {
      const { pos, vel } = world.me;
      if (world.spectating) return;
      for (const z of world.zones.values()) {
        const g = ground(z.x, z.z);
        z.inside = Math.hypot(pos.x - z.x, pos.z - z.z) <= z.radius && pos.y > g - 2 && pos.y < g + 5;
        if (z.inside === inside.has(z.id)) continue;
        if (!z.inside) { inside.delete(z.id); continue; }
        inside.add(z.id);
        if (z.does === 'message' && z.text) world.hud.toast(z.text);
        else if (z.does === 'bounce') { vel.y = 16; world.sound('jump'); }
        else if (z.does === 'home') { stage.toSpawn(); world.sound('coin'); }
      }
    },
    toSpawn(spread = 0) {
      const s = world.spawnPoint ?? { x: 0, z: 0, r: 0 };
      const a = Math.random() * Math.PI * 2;
      const x = s.x + Math.cos(a) * spread, z = s.z + Math.sin(a) * spread;
      world.me.pos.set(x, ground(x, z), z);
      world.me.vel.set(0, 0, 0);
      world.me.yaw = s.r;
    },
  };
  return stage;
}
