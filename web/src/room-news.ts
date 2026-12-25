// Who came and went in the room you are in. Decisions only: no timers, no page. `now` is in ms.

/** A leave is held this long, so that a dropped connection that comes back says nothing. */
export const LEAVE_HOLD_MS = 5000;
/** Arrivals this close together are told as one. */
export const GATHER_MS = 400;
export const SHOW_MS = 3000;
const NAME_MAX = 24;

/** Another person's name, made safe to set inside our own sentence. */
export function cleanName(name: unknown): string {
  const plain = (typeof name === 'string' ? name : '')
    .replace(/[\p{Bidi_Control}\u200b\u2060\ufeff\p{Cs}]/gu, '')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();
  return [...plain].slice(0, NAME_MAX).join('').trim() || 'Guest';
}

type Person = { id?: unknown; name?: unknown };
type Kind = 'joined' | 'left';

export function roomNews() {
  const here = new Map<string, string>();
  const mine = new Set<string>(); // every id you have had: your own old place is not somebody leaving
  const held = new Map<string, { name: string; due: number; quiet: boolean }>();
  // one waiting message of each kind, however many people it is about
  const waiting: Record<Kind, { names: Map<string, string>; since: number }> = {
    joined: { names: new Map(), since: 0 },
    left: { names: new Map(), since: 0 },
  };
  let shown: { text: string; until: number } | null = null;

  const queue = (kind: Kind, id: string, name: string, since: number) => {
    const w = waiting[kind];
    if (!w.names.size) w.since = since;
    w.names.set(id, name);
  };
  /** Forget everything not said yet. */
  const hush = () => {
    waiting.joined.names.clear();
    waiting.left.names.clear();
    for (const h of held.values()) h.quiet = true;
    shown = null;
  };

  return {
    /** The room as you find it, on arriving and after your own reconnect. Nobody in it is news. */
    welcome(self: unknown, players: Person[] | undefined) {
      hush();
      held.clear();
      here.clear();
      if (typeof self === 'string') mine.add(self);
      for (const p of players ?? []) if (typeof p?.id === 'string' && !mine.has(p.id)) here.set(p.id, cleanName(p.name));
    },
    /** `unseen`: the page is hidden, so there is nothing to tell later. */
    join(player: Person | undefined, now: number, unseen = false) {
      const id = player?.id;
      if (typeof id !== 'string' || mine.has(id) || here.has(id)) return;
      const name = cleanName(player!.name);
      here.set(id, name);
      // back again: neither the leaving nor the return is worth saying
      if (held.delete(id) || waiting.left.names.delete(id)) return;
      if (!unseen) queue('joined', id, name, now);
    },
    leave(id: unknown, now: number, unseen = false) {
      if (typeof id !== 'string') return;
      const name = here.get(id);
      if (name === undefined) return;
      here.delete(id);
      held.set(id, { name, due: now + LEAVE_HOLD_MS, quiet: unseen });
    },
    hush,
    /** What to show at `now`; empty for nothing. */
    tick(now: number): string {
      for (const [id, h] of held) {
        if (now < h.due) continue;
        held.delete(id);
        if (!h.quiet) queue('left', id, h.name, h.due);
      }
      if (shown && now < shown.until) return shown.text;
      shown = null;
      const kinds = (['joined', 'left'] as const)
        .filter((k) => waiting[k].names.size && now - waiting[k].since >= GATHER_MS)
        .sort((a, b) => waiting[a].since - waiting[b].since);
      const kind = kinds[0];
      if (!kind) return '';
      const names = [...waiting[kind].names.values()];
      waiting[kind].names.clear();
      shown = { text: `${names.length === 1 ? names[0] : `${names.length} players`} ${kind}`, until: now + SHOW_MS };
      return shown.text;
    },
    clear() {
      hush();
      held.clear();
      here.clear();
      mine.clear();
    },
  };
}
