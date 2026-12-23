import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, type Wish } from './api.ts';
import { auth, Cancelled, requireUser } from './auth.ts';

type Props = { gameId: string; onGrant?: (wish: Wish) => void; onContext?: (wish:Wish)=>void; busy?: boolean; refresh?: number };

/** Players pitch and vote; the owner (when `onGrant` is given) hands a wish to the genie. */
export function WishBoard({ gameId, onGrant, onContext, busy, refresh }: Props) {
  const userId = auth.use().user?.id; // reloads so "voted" reflects who is signed in
  const [wishes, setWishes] = useState<Wish[] | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(
    () =>
      api
        .wishes(gameId)
        // Already ordered by votes; granted ones sink to the bottom.
        .then((w) => setWishes(w.sort((a, b) => Number(a.grantedVersion !== undefined) - Number(b.grantedVersion !== undefined))))
        .catch((e) => setError(e.message)),
    [gameId, userId],
  );
  useEffect(() => {
    void load();
    const timer = setInterval(() => !document.hidden && void load(), 15000);
    return () => clearInterval(timer);
  }, [load, refresh]);

  const act = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await requireUser();
      await action();
      await load();
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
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
              <button className="vote" aria-label={`Vote, ${w.votes} so far`} disabled={w.voted || granted} aria-pressed={w.voted} onClick={() => act(() => api.vote(w.id))}>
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
