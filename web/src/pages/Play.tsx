import { useEffect, useRef, useState } from 'react';
import { api, playPath, type Game } from '../api.ts';
import { auth, Cancelled, playerFor, requireUser, type Config } from '../auth.ts';
import { GameFrame } from '../GameFrame.tsx';
import { fromLink, Trade } from '../Launch.tsx';
import { Lobby } from '../Multiplayer.tsx';
import { LICENSES } from './Packs.tsx';
import { Link, navigate } from '../router.tsx';
import { Notice, ShareLink } from '../ui.tsx';
import { ProveWallet } from '../WalletDesk.tsx';
import { WishBoard } from '../WishBoard.tsx';

/** /play/<name>: looks the game up, then plays it. */
export function PlayNamed({ config, slug }: { config: Config; slug: string }) {
  const { restoring } = auth.use();
  const [found, setFound] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!restoring) api.bySlug(slug).then((g) => setFound(g.id), (e) => setError(e.message));
  }, [slug, restoring]);
  if (found) return <Play config={config} id={found} />;
  return <main className="center">{error ? <Notice bad>{error}</Notice> : <p className="muted">Opening…</p>}</main>;
}

/** What the packs in this game ask for. Shown to its owner only. */
function Shares({ id }: { id: string }) {
  const [s, setS] = useState<Awaited<ReturnType<typeof api.shares>> | null>(null);
  useEffect(() => { api.shares(id).then(setS, () => {}); }, [id]);
  if (!s || (s.parts.length < 2 && !s.notForSale.length)) return null;
  return (
    <p>
      <small>
        If this game earns: {s.parts.map((p) => `${p.percent}% ${p.why}${p.name === 'You' ? ' (you)' : ` (${p.name})`}`).join(', ')}. Written down only; nothing is paid yet.
        {s.notForSale.length > 0 && ` ${s.notForSale.join(', ')} may not be used in a game that makes money.`}
      </small>
    </p>
  );
}

export function Play({ config, id }: { config: Config; id: string }) {
  const { user, restoring, session } = auth.use();
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState('');
  const [players, setPlayers] = useState(0);
  const [drawer, setDrawer] = useState(false);
  const [coin, setCoin] = useState<string | null>(null);
  const [trading, setTrading] = useState(() => !!fromLink().trade);
  const [broken, setBroken] = useState(false);
  const [liked, setLiked] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [lobby, setLobby] = useState(false);
  const [{ room, watch, seat }] = useState(() => {
    const q = new URLSearchParams(location.search);
    const code = q.get('room') ?? '';
    return { room: /^[a-z0-9]{4,12}$/.test(code) ? code : '', watch: q.get('watch') === '1', seat: Math.max(0, Math.trunc(Number(q.get('seat')) || 0)) };
  });
  // a full reload: the room is chosen when the game connects
  const go = (params: Record<string, string>) => location.assign(`/p/${id}?${new URLSearchParams(params)}`);
  const newRoom = () => go({ room: Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join('') });

  useEffect(() => {
    if (restoring) return;
    api.game(id).then(
      (g) => {
        setGame(g);
        document.title = `${g.title} · BUIDL`;
      },
      (e) => setError(e.message),
    );
  }, [id, restoring]);
  const live = game ? game.live !== null : false;
  // Invite only: arriving without a code starts your own room to invite people into.
  const inviteOnly = game?.hosting?.access === 'invite';
  useEffect(() => {
    if (inviteOnly && !room) newRoom();
  }, [inviteOnly, room]);
  const [granted, setGranted] = useState<{
    identity: string; pass: { key?: string | null; closed?: string };
  } | null>(null);
  const [knock, setKnock] = useState(0);
  // Never let an access result (or a still-running frame) survive an account
  // change. The effect alone is too late: the new player can render first.
  const identity = JSON.stringify([id, session, user?.id ?? null, knock]);
  const pass = !restoring && granted?.identity === identity ? granted.pass : null;
  useEffect(() => {
    let gone = false;
    if (live && !restoring) api.pass(id).then(
      (p) => { if (!gone) setGranted({ identity, pass: p }); },
      (e) => { if (!gone) setError(e.message); },
    );
    return () => { gone = true; };
  }, [id, live, restoring, identity]);
  useEffect(() => {
    if (live) api.played(id).catch(() => {});
    if (live) api.launched(id).then((v) => setCoin(v.market ? v.launch!.symbol : null), () => {});
  }, [id, live]);
  useEffect(() => {
    if (user && live) api.liked(id).then((r) => setLiked(r.liked), () => {});
  }, [id, live, user?.id]);
  const like = async () => {
    try {
      await requireUser();
      const r = await api.like(id, !liked);
      setLiked(r.liked);
      setGame((g) => g && { ...g, likes: r.likes });
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
    }
  };

  const remix = async () => {
    try {
      await requireUser();
      navigate(`/g/${(await api.remix(id)).id}`);
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!game) return <main className="center">{error ? <Notice bad>{error}</Notice> : <p className="muted">Opening…</p>}</main>;
  const owner = user?.id === game.ownerId;
  return (
    <main className="play" ref={stage}>
      <div className="bar">
        <strong>{game.title}</strong>
        {players > 0 && <span className="muted">{players} here</span>}
        <small className="muted" title="Return keyboard focus from the game">Shift+Tab exits game controls</small>
        {room && <span className="muted">Private room</span>}
        {watch && <span className="muted">Watching</span>}
        <span className="spacer" />
        {room ? (
          <button onClick={() => navigator.clipboard?.writeText(location.href.replace('&watch=1', ''))}>Copy invite</button>
        ) : (
          <button onClick={newRoom}>Private room</button>
        )}
        {!inviteOnly && <button aria-expanded={lobby} onClick={() => { setLobby((d) => !d); setDrawer(false); setTrading(false); }}>Lobby</button>}
        <button onClick={() => go({ ...(room ? { room } : {}), ...(watch ? {} : { watch: '1' }) })}>{watch ? 'Join in' : 'Watch'}</button>
        {owner && <Link className="button" href={`/g/${id}`}>Edit</Link>}
        {live && <button aria-pressed={liked} onClick={like}>{liked ? 'Liked' : 'Like'} · {game.likes ?? 0}</button>}
        <button onClick={remix}>Remix</button>
        {coin && <button aria-expanded={trading} onClick={() => { setTrading((d) => !d); setDrawer(false); setLobby(false); }}>Buy {coin}</button>}
        <button aria-expanded={drawer} onClick={() => { setDrawer((d) => !d); setTrading(false); setLobby(false); }}>
          Wishes
        </button>
        {document.fullscreenEnabled && (
          <button
            onClick={() => (document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen())}
          >
            Full screen
          </button>
        )}
      </div>
      {error && <Notice bad>{error}</Notice>}
      {broken && <Notice bad>Something in this game broke. Its owner can ask the genie to fix it.</Notice>}
      <div className="stage">
        {game.live === null ? (
          <Notice>This game has not been published yet.</Notice>
        ) : !pass || (inviteOnly && !room) ? (
          <p className="muted">Opening…</p>
        ) : pass.closed ? (
          <div className="door">
            <h2>{pass.closed}</h2>
            <p className="muted">Show a wallet that holds enough. It signs a sentence that names this site; nothing moves.</p>
            <ProveWallet onDone={() => setKnock((n) => n + 1)} />
            {user && <button className="quiet" onClick={() => setKnock((n) => n + 1)}>Look again</button>}
            <Trade gameId={id} onDone={() => setKnock((n) => n + 1)} />
          </div>
        ) : (
          // Keyed by player so signing in rejoins under the new name.
          <GameFrame
            key={playerFor(user).id}
            gameOrigin={config.gameOrigin}
            gameId={id}
            version="live"
            publicRevision={game.live!}
            draftKey={pass.key ?? undefined}
            room={room}
            seat={seat}
            watch={watch}
            player={playerFor(user)}
            onPlayers={setPlayers}
            onError={() => setBroken(true)}
          />
        )}
        {lobby && <aside className="drawer"><Lobby gameId={id} here={players} onJoin={(n) => go(n ? { seat: String(n) } : {})} onPrivate={newRoom} /></aside>}
        {trading && <aside className="drawer"><Trade gameId={id} /></aside>}
        {drawer && (
          <aside className="drawer">
            <ShareLink path={playPath(game)} />
            {!!game.uses?.length && (
              <p className="muted">
                <small>Made with {game.uses.map((u, i) => <span key={u.pack}>{i > 0 && ', '}{u.title} by {u.by} (<a href={LICENSES[u.license]?.url} target="_blank" rel="noreferrer">{u.license}</a>)</span>)}, adapted for this game.</small>
              </p>
            )}
            {owner && <Shares id={id} />}
            <WishBoard gameId={id} />
          </aside>
        )}
      </div>
    </main>
  );
}
