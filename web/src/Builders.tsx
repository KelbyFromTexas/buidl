import { useEffect, useState, type FormEvent } from 'react';
import './builders.css';
import { api, type Game, type Team } from './api.ts';
import { auth } from './auth.ts';
import { Link } from './router.tsx';
import { MAX_SAY, type Here, type Together } from './team.ts';
import { ShareLink } from './ui.tsx';
import './studio-quality.css';

const DOING = { play: 'playing', world: 'editing the world', code: 'in the code' };

/** The live layer runs in this hidden frame, away from the login and wallet on this page. */
export function LiveFrame({ gameOrigin, t }: { gameOrigin: string; t: Together }) {
  return t.room ? <iframe ref={t.frame} hidden title="Live connection" sandbox="allow-scripts" referrerPolicy="no-referrer" src={`${gameOrigin}/live`} /> : null;
}

export function HereNow({ here, onOpen }: { here: Here[]; onOpen(): void }) {
  if (!here.length) return null;
  return (
    <button className="quiet team-here" onClick={onOpen} aria-label={`Building with you: ${here.map((p) => p.name).join(', ')}`}>
      {here.slice(0, 5).map((p) => <span key={p.id} className="team-badge" title={`${p.name}, ${DOING[p.at]}`}>{[...p.name][0]?.toUpperCase()}</span>)}
      {here.length > 5 && <small>+{here.length - 5}</small>}
    </button>
  );
}

export function Builders({ gameId, team, t, onChanged, revision, players }: { gameId: string; team: Team; t: Together; onChanged(): Promise<void>; revision?:number; players?:number }) {
  const [link, setLink] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = team.me === 'owner';
  const w = team.wishes;
  const [wishes, setWishes] = useState({ open: !!w?.limit, limit: w?.limit ?? '1' });
  useEffect(() => void onChanged(), []); // the budget may have changed since
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  const say = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    t.say(text.trim());
    setText('');
  };
  return (
    <section className="team-panel">
      <h3>Team & test sessions</h3>
      <dl className="quality-meta"><dt>Draft revision</dt><dd>{revision===undefined?'Unavailable':'v'+revision}</dd><dt>Live presence</dt><dd>{t.on?'Connected':t.room?'Disconnected / unknown':'Unavailable'}</dd><dt>Draft frame players</dt><dd>{players&&players>0?players:'Not measured / none confirmed'}</dd></dl>
      <p className="muted">Builder invitations grant editing rights. Play-only draft invitations are not available; share the published player link for play without edit access.</p>
      {error && <p className="bad" role="alert">{error}</p>}
      {team.people.length > 1 ? (
        <ul>
          {team.people.map((p) => {
            const now = t.here.find((h) => h.id === p.id);
            const me = p.id === team.me;
            return (
              <li key={p.id}>
                <span>{p.name}{me && ' (you)'}<small>{p.id === 'owner' ? 'Owner' : 'Builder'}{t.on && now ? `, ${DOING[now.at]}` : t.on ? ', presence not confirmed' : ', presence unavailable'}{w?.limit && w.on && w.used?.[p.id] !== undefined ? `, $${w.used[p.id]} of $${w.limit} used today` : ''}</small></span>
                {p.id !== 'owner' && (owner || me) && (
                  <button className="quiet bad" disabled={busy}
                    onClick={() => confirm(me ? 'Stop building this game? You need a new invite to come back.' : `Remove ${p.name}? They lose access right away.`) && void act(() => api.removeBuilder(gameId, p.id))}>
                    {me ? 'Leave' : 'Remove'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p className="muted">Invite people to build this game with you.</p>}
      {w?.mine !== undefined && <p className="muted">You can make wishes here. Used today: ${w.mine} of ${w.limit}, paid by this game.</p>}
      {owner && (
        <>
          <p className="muted">Builders can edit the world and the code, test, and restore versions. Only you can publish, and manage money and tokens.</p>
          <form className="token team-wishes" onSubmit={(e) => { e.preventDefault(); void act(() => api.builderWishes(gameId, wishes.open ? wishes.limit : null)); }}>
            <label className="check"><input type="checkbox" checked={wishes.open} onChange={(e) => setWishes({ ...wishes, open: e.target.checked })} /> Builders can make wishes, paid by this game</label>
            {wishes.open && <label>Most for each builder in a day, $<input value={wishes.limit} inputMode="decimal" required onChange={(e) => setWishes({ ...wishes, limit: e.target.value.trim() })} /></label>}
            {(wishes.open !== !!w?.limit || (wishes.open && wishes.limit !== w?.limit)) && <button className="primary" disabled={busy}>Save</button>}
          </form>
          {w?.limit && !w.on && <p className="bad">Builders cannot wish yet: turn on "This game pays for its genie" under Budget.</p>}
          {link && team.inviteEnds && <ShareLink path={link} />}
          {team.inviteEnds && <small>Anyone with this link can become a builder until {new Date(team.inviteEnds).toLocaleString()}.</small>}
          <div className="row wrap">
            <button className={team.inviteEnds ? '' : 'primary'} disabled={busy} onClick={() => act(async () => setLink(`/join/${gameId}#${(await api.inviteBuilders(gameId)).invite}`))}>
              {team.inviteEnds ? 'Replace the link' : 'Make an invite link'}
            </button>
            {team.inviteEnds && <button disabled={busy} onClick={() => act(async () => { await api.closeInvite(gameId); setLink(''); })}>Close the link</button>}
          </div>
        </>
      )}
      {t.room && (
        <>
          <h3>Chat</h3>
          {!t.on && <p className="muted">Live chat is not connected. Building still works.</p>}
          <ul className="team-chat" aria-live="polite">
            {t.said.map((s) => <li key={s.key}><b>{s.name}</b> {s.text}</li>)}
          </ul>
          <form className="row" onSubmit={say}>
            <input value={text} maxLength={MAX_SAY} disabled={!t.on} placeholder="Say something" aria-label="Chat message" onChange={(e) => setText(e.target.value)} />
            <button disabled={!t.on || !text.trim()}>Send</button>
          </form>
          <small>Messages are not saved, and go through Multiplayer Agent, an outside service.</small>
        </>
      )}
    </section>
  );
}

/** On the home page: games of other people that the visitor builds. */
export function Building() {
  const userId = auth.use().user?.id;
  const [games, setGames] = useState<Game[]>([]);
  useEffect(() => {
    if (userId) api.building().then(setGames, () => {});
    else setGames([]);
  }, [userId]);
  if (!games.length) return null;
  return (
    <section>
      <h2>Building with others</h2>
      <ul className="team-games">{games.map((g) => <li key={g.id}><Link href={`/g/${g.id}`}>{g.title}</Link></li>)}</ul>
    </section>
  );
}
