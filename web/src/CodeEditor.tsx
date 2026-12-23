import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { api, ApiError } from './api.ts';

type Edit = { version: number; saved: string; text: string };
// unsaved work survives closing the panel
const edits = new Map<string, Edit>();
const LINE = 20; // px, matches .code in styles.css

/** The game's one file. Saving makes a new version, so History can always take it back. */
export function CodeEditor({ gameId, draft, locked, onSaved, onContext }: { gameId: string; draft: number; locked: boolean; onSaved(): void; onContext?(from:number,to:number):void }) {
  const [edit, setState] = useState<Edit | null>(() => edits.get(gameId) ?? null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [find, setFind] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const dirty = !!edit && edit.text !== edit.saved;
  const setEdit = (e: Edit) => {
    if (e.text === e.saved) edits.delete(gameId);
    else edits.set(gameId, e);
    setState(e);
  };
  const load = async () => {
    try {
      const { version, code } = await api.code(gameId);
      setEdit({ version, saved: code, text: code });
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    if (!edits.has(gameId)) void load();
  }, [gameId, draft]);

  const save = async () => {
    if (!edit || !dirty || busy || locked) return;
    setBusy(true);
    setError('');
    const { text } = edit;
    try {
      const { version } = await api.putCode(gameId, text, edit.version);
      // typed on while it was saving: keep that as the next unsaved edit
      setEdit({ version, saved: text, text: area.current?.value ?? text });
      onSaved();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      const line = /line (\d+)/.exec(message)?.[1];
      if (e instanceof ApiError && e.status === 400 && line) goTo(lineStart(text, Number(line)));
    }
    setBusy(false);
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

  if (!edit) return <p className={error ? 'bad' : 'muted'}>{error || 'Opening the code…'}</p>;
  const lines = edit.text.split('\n').length;
  const stale = dirty && edit.version !== draft;
  return (
    <div className="editor">
      <div className="row">
        <button className="primary" disabled={!dirty || busy || locked} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        {dirty && <button onClick={load}>Discard my edits</button>}
        {onContext&&<button type="button" disabled={dirty||edit.version!==draft} onClick={()=>{const a=area.current;if(!a)return;const from=a.value.slice(0,a.selectionStart).split('\n').length;const to=a.value.slice(0,a.selectionEnd).split('\n').length;onContext(from,Math.min(from+39,to));}}>Attach selected lines</button>}
        <span className="spacer" />
        <input type="search" value={find} placeholder="Find" aria-label="Find in code" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && next()} />
      </div>
      {stale && <p className="bad">The game moved on to v{draft} while you were editing v{edit.version}. Copy what you need, then discard your edits.</p>}
      {error && <p className="bad" role="alert">{error}</p>}
      <div className="code">
        <pre ref={gutter} aria-hidden="true">{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>
        <textarea
          ref={area}
          aria-label="Game code"
          spellCheck={false}
          wrap="off"
          value={edit.text}
          onChange={(e) => setEdit({ ...edit, text: e.target.value })}
          onKeyDown={keys}
          onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
        />
      </div>
    </div>
  );
}
