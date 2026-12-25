import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Wish } from './api.ts';
import { auth, Cancelled, requireUser } from './auth.ts';

type Props = { gameId: string; onGrant?: (wish: Wish) => void; onContext?: (wish:Wish)=>void; busy?: boolean; refresh?: number };

/** Players pitch and vote; the owner (when `onGrant` is given) hands a wish to the genie. */
export function WishBoard({ gameId, onGrant, onContext, busy, refresh }: Props) {
  const { user, session } = auth.use();
  const key = `${gameId}:${session}:${user?.id ?? 'anonymous'}`;
  const current = useRef({ gameId, key });
  current.current = { gameId, key };
  const sequence = useRef(0);
  const [result, setResult] = useState<{ key: string; wishes: Wish[] } | null>(null);
  const wishes = result?.key === key ? result.wishes : null;
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  // A slower response for an old signed-in identity must never re-populate a
  // board after account changes (or expose posts filtered for the new viewer).
  const load = useCallback(async (identity = current.current.key) => {
    const request = ++sequence.current;
    try {
      const w = await api.wishes(gameId);
      if (current.current.key === identity && sequence.current === request) {
        // Already ordered by votes; granted ones sink to the bottom.
        setResult({ key: identity, wishes: w.sort((a, b) => Number(a.grantedVersion !== undefined) - Number(b.grantedVersion !== undefined)) });
      }
    } catch (e) {
      if (current.current.key === identity && sequence.current === request) setError(e instanceof Error ? e.message : String(e));
    }
  }, [gameId]);
  useEffect(() => { setText(''); setError(''); }, [key]);
  useEffect(() => {
    void load(key);
    const timer = setInterval(() => !document.hidden && void load(key), 15000);
    return () => { clearInterval(timer); sequence.current++; };
  }, [load, key, refresh]);

  const act = async (action: () => Promise<unknown>) => {
    setError('');
    const startingSession = auth.get().session;
    try {
      await requireUser();
      if (current.current.gameId !== gameId || (user && auth.get().session !== startingSession)) return;
      await action();
      if (current.current.gameId === gameId) await load();
    } catch (e) {
      if (!(e instanceof Cancelled) && current.current.gameId === gameId) setError(e instanceof Error ? e.message : String(e));
    }
  };
  const pitch = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => {
      await api.pitch(gameId, text.trim());
      setText('');
    });
  };

  return (
    <section className="board">
      <form onSubmit={pitch} className="row">
        <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Pitch a wish for this game" />
        <button disabled={!text.trim()}>Pitch</button>
      </form>
      {error && <p className="bad">{error}</p>}
      {wishes?.length === 0 && <p className="muted">No wishes yet. Pitch the first one.</p>}
      <ul>
        {wishes?.map((w) => {
          const granted = w.grantedVersion !== undefined;
          return (
            <li key={w.id} className={granted ? 'granted' : ''}>
              <button className="vote" aria-label={`Vote, ${w.votes} so far`} disabled={w.voted || granted || w.canVote === false} aria-pressed={w.voted} onClick={() => act(() => api.vote(w.id))}>
                ▲<b>{w.votes}</b>
              </button>
              <div>
                <p>{w.text}</p>
                <small>
                  {w.name}
                  {granted ? ' · granted' : ''}
                </small>
              </div>
              {onGrant && !granted && (
                <button disabled={busy} onClick={() => onGrant(w)}>
                  Grant
                </button>
              )}
              {onContext&&<button type="button" onClick={()=>onContext(w)}>Reference</button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
