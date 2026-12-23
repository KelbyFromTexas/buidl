// Two people arranging the same world: puts one person's edits on top of what the others saved meanwhile.
// Shared by the server (when saving) and the editor (when somebody else's save arrives).
import { cleanLayout } from './layout.js';

const text = (v) => JSON.stringify(v);
export const sameLayout = (a, b) => text(cleanLayout(a)) === text(cleanLayout(b));

/** Things the code made have no id: kind and first place, numbered where several are alike. */
function named(list, name) {
  const seen = new Map();
  return new Map(list.map((e) => {
    const n = name(e), i = seen.get(n) ?? 0;
    seen.set(n, i + 1);
    return [`${n}#${i}`, e];
  }));
}

/** My change wins over theirs on the same thing, and a change by anyone wins over a delete: nothing made is lost. */
function items(base, mine, theirs, name) {
  const [b, m, t] = [base, mine, theirs].map((l) => named(l ?? [], name));
  const out = [];
  for (const [k, their] of t) {
    const old = b.get(k), my = m.get(k);
    if (my) out.push(old && text(my) === text(old) ? their : my);
    else if (!old || text(old) !== text(their)) out.push(their);
  }
  for (const [k, my] of m) if (!t.has(k) && (!b.has(k) || text(b.get(k)) !== text(my))) out.push(my);
  return out;
}

/** Land is a list of brush strokes in order: theirs, without the ones I took back, then my new ones. */
function strokes(base = [], mine = [], theirs = []) {
  const tally = (from, minus) => {
    const left = new Map();
    for (const s of minus) left.set(text(s), (left.get(text(s)) ?? 0) + 1);
    return from.filter((s) => { const n = left.get(text(s)) ?? 0; if (n) left.set(text(s), n - 1); return !n; });
  };
  const takenBack = tally(base, mine), fresh = tally(mine, base);
  return [...tally(theirs, takenBack), ...fresh];
}

/** The merged layout, or null when together it is more than one game can hold. */
export function mergeLayouts(rawBase, rawMine, rawTheirs) {
  const [base, mine, theirs] = [rawBase, rawMine, rawTheirs].map(cleanLayout);
  const id = (e) => e.id;
  const out = {
    moved: items(base.moved, mine.moved, theirs.moved, (e) => text([e.k, e.f])),
    added: items(base.added, mine.added, theirs.added, id),
    land: strokes(base.land, mine.land, theirs.land),
    zones: items(base.zones, mine.zones, theirs.zones, id),
    spawn: text(mine.spawn) === text(base.spawn) ? theirs.spawn : mine.spawn,
  };
  // The game finds zones by name, and two people's new ones are both called "zone 1": my new one makes way.
  const old = new Set([...(base.zones ?? []), ...(theirs.zones ?? [])].map(id));
  const names = new Set(out.zones.filter((z) => old.has(z.id)).map((z) => z.name));
  out.zones = out.zones.map((z) => {
    if (old.has(z.id)) return z;
    let name = z.name;
    for (let i = 2; names.has(name); i++) name = `${z.name.slice(0, 20)} ${i}`;
    names.add(name);
    return { ...z, name };
  });
  const clean = cleanLayout(out);
  return ['moved', 'added', 'land', 'zones'].every((k) => (clean[k]?.length ?? 0) === out[k].length) ? clean : null;
}
