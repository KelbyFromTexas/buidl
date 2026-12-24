// Unsaved code in the code editor: kept for a reload, and carried over to a newer version of the game
// when only the arrangement (the layout and tweaks blocks) changed meanwhile.
import { readMetadataStrict, writeMetadata } from '../../engine/metadata.js';

export type CodeEdit = { version: number; saved: string; text: string };
/** One replacement made in a text: what was between from and to is now `length` long. */
export type Change = { from: number; to: number; length: number };

/** By account too: the next person to sign in on this tab must not see it. */
export const draftKey = (userId: string, gameId: string) => `genie.code-draft:${encodeURIComponent(userId)}:${encodeURIComponent(gameId)}`;

export function parseDraft(raw: string | null): CodeEdit | null {
  try {
    const d = JSON.parse(raw ?? 'null');
    return d && Number.isSafeInteger(d.version) && d.version > 0 && typeof d.saved === 'string' && typeof d.text === 'string' && d.text !== d.saved
      ? { version: d.version, saved: d.saved, text: d.text } : null;
  } catch {
    return null;
  }
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Writes drafts to the tab's storage, at most once every `delay` ms while somebody types. */
export function draftKeeper(storage: () => Store, delay = 500, watch: (waiting: boolean) => void = () => {}) {
  const pending = new Map<string, CodeEdit>();
  const unsafe = new Set<string>(); // unsaved, and storage would not take it
  let timer: ReturnType<typeof setTimeout> | undefined;
  const put = (key: string, edit: CodeEdit) => {
    try {
      if (edit.text === edit.saved) storage().removeItem(key);
      else storage().setItem(key, JSON.stringify(edit));
      unsafe.delete(key);
    } catch {
      if (edit.text === edit.saved) unsafe.delete(key);
      else unsafe.add(key);
    }
  };
  const tell = () => watch(pending.size + unsafe.size > 0);
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const [key, edit] of pending) put(key, edit);
    pending.clear();
    tell();
  };
  return {
    read(key: string): CodeEdit | null {
      try {
        return parseDraft(storage().getItem(key));
      } catch {
        return null;
      }
    },
    later(key: string, edit: CodeEdit) {
      pending.set(key, edit);
      timer ??= setTimeout(flush, delay);
      tell();
    },
    now(key: string, edit: CodeEdit) {
      pending.delete(key);
      put(key, edit);
      tell();
    },
    flush,
    /** Writes what is waiting. True when leaving the page would still lose something. */
    atRisk() {
      flush();
      return unsafe.size > 0;
    },
  };
}

/** How a save ended: what is in the editor now, and why it failed ('' when it did not). */
export type Saved = { edit: CodeEdit; error: string };

/**
 * The unsaved code of this tab, and the saves under way. Kept outside the editor, so the studio can say
 * that something is not saved, and a reopened editor can wait for a save that the closed one started.
 */
export function draftBook(keeper: Pick<ReturnType<typeof draftKeeper>, 'read' | 'later' | 'now'>) {
  const edits = new Map<string, CodeEdit | null>(); // null: nothing unsaved. Absent: storage not read yet.
  const found = new Set<string>(); // read back from storage, and not yet shown in an editor
  const running = new Map<string, { edit: CodeEdit; done?: Promise<Saved> }>();
  const watchers = new Set<() => void>();
  const tell = () => { for (const watch of watchers) watch(); };
  const kept = (key: string) => {
    let edit = edits.get(key);
    if (edit === undefined) {
      edit = keeper.read(key);
      edits.set(key, edit);
      if (edit) found.add(key);
    }
    return edit;
  };
  return {
    subscribe(watch: () => void) {
      watchers.add(watch);
      return () => void watchers.delete(watch);
    },
    unsaved: (key: string) => !!kept(key),
    /** What an editor starts from. restored: it came back from before a reload. */
    open(key: string) {
      const edit = running.get(key)?.edit ?? kept(key);
      return { edit, restored: found.delete(key), saving: running.get(key)?.done };
    },
    set(key: string, edit: CodeEdit, typing = false) {
      const job = running.get(key);
      if (job) job.edit = edit; // also when typed back to what was saved before: not what is being saved now
      const dirty = edit.text !== edit.saved;
      edits.set(key, dirty ? edit : null);
      found.delete(key);
      if (typing && dirty) keeper.later(key, edit);
      else keeper.now(key, edit);
      tell();
    },
    /** Runs a save that outlasts its editor. `typed` gives the newest edit, whichever editor made it. */
    save(key: string, from: CodeEdit, work: (typed: () => CodeEdit) => Promise<string>): Promise<Saved> {
      const job: { edit: CodeEdit; done?: Promise<Saved> } = { edit: from };
      running.set(key, job);
      job.done = work(() => job.edit)
        .catch((e) => (e instanceof Error ? e.message : String(e)))
        .then((error) => {
          running.delete(key);
          return { edit: job.edit, error };
        });
      return job.done;
    },
  };
}

const NAMES = ['layout', 'tweaks'] as const;
type Name = (typeof NAMES)[number];
/** The object literal (from, to) and the whole statement around it (start, end). */
type Block = { raw: string; from: number; to: number; start: number; end: number };

/** null when there is no such block, undefined when it is written in a way that cannot be read. */
function block(code: string, name: Name): Block | null | undefined {
  try {
    if (readMetadataStrict(code, name) === undefined) return null;
    const mark = { 'code-draft': 'here' };
    const marked = writeMetadata(code, name, mark);
    const from = marked.indexOf(JSON.stringify(mark));
    const to = code.length - (marked.length - from - JSON.stringify(mark).length);
    const semi = /^\s*;/.exec(code.slice(to))?.[0].length ?? 0;
    return { raw: code.slice(from, to), from, to, start: code.lastIndexOf('export', from), end: to + semi };
  } catch {
    return undefined;
  }
}

/** A statement together with the blank space around it. */
function around(code: string, b: Block) {
  const from = code.slice(0, b.start).trimEnd().length;
  return { from, to: code.length - code.slice(b.end).trimStart().length };
}

/** The code without its arrangement. */
function bare(code: string): string {
  const found = NAMES.flatMap((name) => block(code, name) ?? []).sort((a, b) => b.start - a.start);
  return found.reduce((text, b) => {
    const { from, to } = around(text, b);
    return text.slice(0, from) + '\n' + text.slice(to);
  }, code).trim();
}

/**
 * My unsaved text on top of a newer version, or null when that would mean merging code:
 * the newer version changed more than the arrangement, or I changed a block of it by hand.
 */
export function rebase(mine: CodeEdit, newer: { version: number; code: string }): { edit: CodeEdit; changes: Change[] } | null {
  const { version, code } = newer;
  if (mine.text === code) return { edit: { version, saved: code, text: code }, changes: [] };
  if (bare(mine.saved) !== bare(code)) return null;
  let text = mine.text;
  const changes: Change[] = [];
  const replace = (from: number, to: number, insert: string) => {
    text = text.slice(0, from) + insert + text.slice(to);
    changes.push({ from, to, length: insert.length });
  };
  // in the order the newer code has them, so that blocks I do not have yet are added the same way
  const found = NAMES.map((name) => ({ name, old: block(mine.saved, name), next: block(code, name) }))
    .sort((a, b) => (a.next?.start ?? 0) - (b.next?.start ?? 0));
  for (const { name, old, next } of found) {
    const own = block(text, name);
    if (own?.raw !== old?.raw || (own === undefined) !== (old === undefined)) return null;
    if (next?.raw === old?.raw) continue;
    if (next && own) replace(own.from, own.to, next.raw);
    else if (next) replace(text.length, text.length, `${text.endsWith('\n') ? '\n' : '\n\n'}export const ${name} = ${next.raw};\n`);
    else if (own) {
      const { from, to } = around(text, own);
      replace(from, to, from && to < text.length ? '\n\n' : from ? '\n' : '');
    }
    // text that ends inside an unfinished string would swallow an added block
    if (block(text, name)?.raw !== next?.raw) return null;
  }
  return { edit: { version, saved: code, text }, changes };
}

/** Where a place in the old text is after the changes. */
export function shift(pos: number, changes: Change[]): number {
  return changes.reduce((at, c) => (at <= c.from ? at : at >= c.to ? at + c.length - (c.to - c.from) : c.from + Math.min(at - c.from, c.length)), pos);
}
