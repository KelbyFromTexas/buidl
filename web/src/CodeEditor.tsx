import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { api, ApiError } from './api.ts';
import { auth } from './auth.ts';
import { draftBook, draftKeeper, draftKey, rebase, shift, type CodeEdit, type Change, type Saved } from './code-draft.ts';

const LINE = 20; // px, matches .code in styles.css
const askToStay = (e: BeforeUnloadEvent) => {
  if (!keeper.atRisk()) return;
  e.preventDefault();
  e.returnValue = '';
};
// and a reload, in the tab's storage. Only when that fails is there a question before leaving.
const keeper = draftKeeper(() => sessionStorage, 500, (waiting) => window[waiting ? 'addEventListener' : 'removeEventListener']('beforeunload', askToStay));
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => keeper.flush());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && keeper.flush());
}
// unsaved work survives closing the panel
const drafts = draftBook(keeper);
export const unsavedCode = (key: string) => drafts.unsaved(key);
export function useUnsavedCode(userId: string, gameId: string): boolean {
  const key = draftKey(userId, gameId);
  return useSyncExternalStore(drafts.subscribe, () => unsavedCode(key));
}

/** As a text box holds it, so that typing something back to how it was leaves nothing unsaved. */
const fetched = async (gameId: string) => {
  const { version, code } = await api.code(gameId);
  return { version, code: code.replace(/\r\n?/g, '\n') };
};

type Props = { gameId: string; draft: number; locked: boolean; onSaved(): void; onContext?(from:number,to:number):void };

/** The game's one file. Saving makes a new version, so History can always take it back. */
export function CodeEditor(props: Props) {
  const key = draftKey(auth.use().user?.id ?? '', props.gameId);
  // another game or account starts afresh, and late answers for the old one go nowhere
  return <OneEditor key={key} at={key} {...props} />;
}

function OneEditor({ at: key, gameId, draft, locked, onSaved, onContext }: Props & { at: string }) {
  const [first] = useState(() => drafts.open(key));
  const [edit, setState] = useState<CodeEdit | null>(first.edit);
  const [note, setNote] = useState(first.restored ? 'Your unsaved changes are still here.' : '');
  const [openError, setOpenError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(!!first.saving); // a save started before the panel was closed
  const [find, setFind] = useState('');
  const [conflict, setConflict] = useState<{ version: number; code: string } | null>(null);
  const [seeing, setSeeing] = useState(false);
  const [asking, setAsking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  // the newest of each, for answers that arrive after more typing or another render
  const latest = useRef(first.edit);
  const now = useRef({ draft, locked });
  now.current = { draft, locked };
  const saving = useRef(!!first.saving);
  const rebaseFails = useRef(false);
  const alive = useRef(true);
  const place = useRef<{ start: number; end: number; way: 'forward' | 'backward' | 'none'; top: number; left: number } | null>(null);
  const dirty = !!edit && edit.text !== edit.saved;
  const setEdit = (e: CodeEdit, typing = false) => {
    drafts.set(key, e, typing);
    latest.current = e;
    setState(e);
  };
  const settled = () => {
    rebaseFails.current = false;
    setConflict(null);
    setSeeing(false);
    setAsking(false);
  };
  const keepPlace = (text: string, changes: Change[]) => {
    const el = area.current;
    if (!el) return;
    const line = (s: string, pos: number) => s.slice(0, pos).split('\n').length;
    const top = lineStart(el.value, Math.floor(el.scrollTop / LINE) + 1);
    place.current = {
      start: shift(el.selectionStart, changes), end: shift(el.selectionEnd, changes), way: el.selectionDirection,
      top: el.scrollTop + (line(text, shift(top, changes)) - line(el.value, top)) * LINE, left: el.scrollLeft,
    };
  };
  useLayoutEffect(() => {
    const el = area.current, to = place.current;
    place.current = null;
    if (!el || !to) return;
    el.setSelectionRange(to.start, to.end, to.way);
    el.scrollTop = to.top;
    el.scrollLeft = to.left;
    if (gutter.current) gutter.current.scrollTop = el.scrollTop;
  }, [edit]);

  /** Fetches the newest code and takes it in. Never merges code, and never drops typed text. */
  const refresh = async () => {
    let newer: { version: number; code: string };
    try {
      newer = await fetched(gameId);
    } catch (e) {
      if (alive.current) setOpenError(e instanceof Error ? e.message : String(e));
      return;
    }
    const { version, code } = newer;
    if (!alive.current || version < now.current.draft) return; // a later draft has its own fetch
    setOpenError('');
    const mine = latest.current;
    if (!mine || mine.text === mine.saved) {
      if (mine && version < mine.version) return;
      settled();
      setEdit({ version, saved: code, text: code });
      return;
    }
    if (version <= mine.version || now.current.locked) return;
    const moved = rebase(mine, newer);
    if (!moved) {
      rebaseFails.current = true;
      setConflict(newer);
      return;
    }
    settled();
    keepPlace(moved.edit.text, moved.changes);
    setEdit(moved.edit);
    setNote('The world was rearranged. Your code changes are kept.');
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      keeper.flush();
    };
  }, []);
  useEffect(() => {
    const e = latest.current;
    if (!dirty) settled();
    // not during a save: the news of my own new version can come before its answer does
    if (!saving.current && (!e || draft > e.version && (e.text === e.saved || !locked))) void refresh();
  }, [draft, locked, dirty, busy]);

  /** Takes in how a save ended, also one that the panel before this one started. */
  const finish = ({ edit: e, error: reason }: Saved) => {
    if (!alive.current) return;
    latest.current = e;
    setState(e);
    saving.current = false;
    setBusy(false);
    if (reason) setError(reason);
  };
  useEffect(() => void first.saving?.then(finish), []);

  const discard = async () => {
    setAsking(false);
    setError('');
    try {
      const { version, code } = await fetched(gameId);
      if (!alive.current) return;
      settled();
      setNote('');
      setOpenError('');
      setEdit({ version, saved: code, text: code });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(latest.current!.text);
      setNote('Copied.');
    } catch {
      // my own text has to be on screen before it can be selected
      setSeeing(false);
      setTimeout(() => {
        area.current?.focus();
        area.current?.select();
      });
      setNote('Your text is selected. Press Ctrl+C to copy it.');
    }
  };

  const save = async () => {
    if (!latest.current || !dirty || busy || saving.current || locked || conflict) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setNote('');
    finish(await drafts.save(key, latest.current, async (typed) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const { text, version: base } = latest.current!;
        try {
          const { version } = await api.putCode(gameId, text, base);
          // typed on while it was saving: keep that as the next unsaved edit
          setEdit({ version, saved: text, text: typed().text });
          onSaved();
          break;
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          // somebody else was first: if they only rearranged the world, carry on and try once more
          if (attempt === 0 && e instanceof ApiError && e.status === 409) {
            await refresh();
            const mine = latest.current!;
            if (mine.text === mine.saved) break;
            if (mine.version > base) continue;
            if (rebaseFails.current) break; // the choices below say why
          }
          const line = /line (\d+)/.exec(message)?.[1];
          if (e instanceof ApiError && e.status === 400 && line) goTo(lineStart(text, Number(line)));
          return message;
        }
      }
      return '';
    }));
  };
  const lineStart = (text: string, line: number) => text.split('\n').slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  const goTo = (from: number, length = 0) => {
    const el = area.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(from, from + length);
    el.scrollTop = Math.max(0, (el.value.slice(0, from).split('\n').length - 5) * LINE);
  };
  const next = () => {
    const el = area.current;
    if (!el || !find) return;
    const text = el.value.toLowerCase(), want = find.toLowerCase();
    const at = text.indexOf(want, el.selectionEnd);
    const hit = at < 0 ? text.indexOf(want) : at;
    if (hit >= 0) goTo(hit, want.length);
  };
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      void save();
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      document.execCommand('insertText', false, '  '); // keeps the browser's own undo working
    }
  };

  if (!edit) return <p className={openError ? 'bad' : 'muted'}>{openError || 'Opening the code…'}</p>;
  const lines = edit.text.split('\n').length;
  const changed = dirty ? conflict : null;
  return (
    <div className="editor">
      <div className="row">
        <button className="primary" disabled={!dirty || busy || locked || !!changed} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        {dirty && !changed && <button disabled={busy} onClick={() => setAsking(true)}>Discard my edits</button>}
        {onContext&&<button type="button" disabled={dirty||edit.version!==draft} onClick={()=>{const a=area.current;if(!a)return;const from=a.value.slice(0,a.selectionStart).split('\n').length;const to=a.value.slice(0,a.selectionEnd).split('\n').length;onContext(from,Math.min(from+39,to));}}>Attach selected lines</button>}
        <span className="spacer" />
        <input type="search" value={find} placeholder="Find" aria-label="Find in code" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && next()} />
      </div>
      {changed && (
        <>
          <p className="bad" role="alert">The code was changed in v{changed.version} while you were editing. Your text is still here.</p>
          <div className="row wrap">
            <button onClick={copy}>Copy my code</button>
            <button onClick={() => setSeeing(!seeing)}>{seeing ? 'Back to my code' : 'See the new code'}</button>
            <button onClick={() => setAsking(true)}>Discard my edits</button>
          </div>
        </>
      )}
      {asking && dirty && (
        <div className="row wrap" role="group" aria-label="Discard your unsaved changes?">
          <span>Discard your unsaved changes? This cannot be undone.</span>
          <button disabled={busy} onClick={discard}>Yes, discard them</button>
          {/* focus goes to the question, on the answer that loses nothing */}
          <button autoFocus onClick={() => setAsking(false)}>Keep editing</button>
        </div>
      )}
      {note && <p className="muted" role="status">{note}</p>}
      {(error || openError) && <p className="bad" role="alert">{error || openError}</p>}
      {changed && seeing && (
        <div className="code">
          <textarea readOnly aria-label={`The newer code, v${changed.version}`} spellCheck={false} wrap="off" value={changed.code} />
        </div>
      )}
      {/* kept while the newer code is shown, so that the cursor and scroll position stay */}
      <div className="code" style={changed && seeing ? { display: 'none' } : undefined}>
        <pre ref={gutter} aria-hidden="true">{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>
        <textarea
          ref={area}
          aria-label="Game code"
          spellCheck={false}
          wrap="off"
          value={edit.text}
          onChange={(e) => setEdit({ ...latest.current!, text: e.target.value }, true)}
          onKeyDown={keys}
          onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
        />
      </div>
    </div>
  );
}
