import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, playPath, type Game } from '../api.ts';
import { auth, Cancelled, playerFor, requireUser, type Config } from '../auth.ts';
import { GameFrame } from '../GameFrame.tsx';
import { roomInvitePath } from '../room-session.ts';
import { fromLink, Trade } from '../Launch.tsx';
import { Lobby } from '../Multiplayer.tsx';
import { LICENSES } from './Packs.tsx';
import { Link, navigate } from '../router.tsx';
import { Notice, ShareLink } from '../ui.tsx';
import { ProveWallet } from '../WalletDesk.tsx';
import { WishBoard } from '../WishBoard.tsx';
import { GameChat } from '../social/Chat.tsx';
import { CreatorCommunity } from '../social/CreatorCommunity.tsx';
import '../sitewide-play.css';
import { GraphicsQualitySelect } from '../GraphicsQuality.tsx';
import { useGraphicsQuality } from '../graphics-preferences.ts';

type PlayerIconName = 'world' | 'room' | 'share' | 'eye' | 'heart' | 'edit' | 'remix' | 'wish' | 'screen' | 'info' | 'token' | 'close';
const glyphs: Record<PlayerIconName, ReactNode> = {
  world: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2 4 5 4 9s-1.5 7-4 9c-2.5-2-4-5-4-9s1.5-7 4-9Z" /></>,
  room: <><rect x="3" y="8" width="18" height="13" rx="3" /><path d="M8 8V6a4 4 0 1 1 8 0v2M12 13v3" /></>,
  share: <><path d="M10 7 14 3l7 7-4 4M13 11 7 17" /><path d="M11 15 7 19a3 3 0 0 1-4-4l4-4" /></>,
  eye: <><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.8" /></>,
  heart: <path d="M20.7 5.7a5.1 5.1 0 0 0-7.2 0L12 7.2l-1.5-1.5a5.1 5.1 0 0 0-7.2 7.2L12 21l8.7-8.1a5.1 5.1 0 0 0 0-7.2Z" />,
  edit: <><path d="m4 16 12-12 4 4-12 12H4v-4ZM14 6l4 4" /><path d="M11 21h10" /></>,
  remix: <><path d="M4 7h11a4 4 0 0 1 4 4v1M15 3l4 4-4 4M20 17H9a4 4 0 0 1-4-4v-1M9 21l-4-4 4-4" /></>,
  wish: <><path d="M12 2.5 14.7 9l6.8 3-6.8 2.8L12 21.5l-2.8-6.7L2.5 12l6.7-3L12 2.5Z" /></>,
  screen: <path d="M9 3H3v6m12-6h6v6m0 6v6h-6m-6 0H3v-6" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6m0-10v.2" /></>,
  token: <><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5h-5a2 2 0 0 0 0 4h3a2 2 0 0 1 0 4h-5M12 6v13" /></>,
  close: <path d="m6 6 12 12M18 6 6 18" />,
};
function PlayerIcon({ name }: { name: PlayerIconName }) {
  return <svg className="play-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{glyphs[name]}</svg>;
}
function OpeningWorld({ error }: { error?: string }) {
  return (
    <main className="center play-opening" aria-busy={!error}>
      <div className="play-interstitial">
        <span className="play-interstitial__mark"><PlayerIcon name="world" /></span>
        <p className="play-kicker">BUIDL · Player</p>
        <h1>{error ? 'World unavailable' : 'Opening…'}</h1>
        {error ? <><Notice bad>{error}</Notice><div className="play-interstitial__actions"><button className="primary" onClick={() => location.reload()}>Try again</button><Link className="button" href="/">Discover games</Link></div></> : <p className="muted" role="status">Preparing your world.</p>}
      </div>
    </main>
  );
}

/** /play/<name>: looks the game up, then plays it. */
export function PlayNamed({ config, slug }: { config: Config; slug: string }) {
  const { restoring } = auth.use();
  const [found, setFound] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let gone = false;
    if (!restoring) api.bySlug(slug).then((g) => { if (!gone) setFound(g.id); }, (e) => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [slug, restoring]);
  if (found) return <Play config={config} id={found} />;
  return <OpeningWorld error={error} />;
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
  const [graphicsQuality, setGraphicsQuality] = useGraphicsQuality();
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState('');
  const [players, setPlayers] = useState(0);
  const [assignedSeat, setAssignedSeat] = useState(0);
  const [availableRelease, setAvailableRelease] = useState<number | null | undefined>(undefined);
  const [drawer, setDrawer] = useState(false);
  const [info, setInfo] = useState(false);
  const [chat,setChat] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const panelOpener = useRef<HTMLElement | null>(null);
  const [coin, setCoin] = useState<string | null>(null);
  const [trading, setTrading] = useState(() => !!fromLink().trade);
  const [broken, setBroken] = useState(false);
  const [liked, setLiked] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [lobby, setLobby] = useState(false);
  const leaving = useRef(false);
  const [{ room, watch, seat, invitedRelease }] = useState(() => {
    const q = new URLSearchParams(location.search);
    const code = q.get('room') ?? '';
    return { room: /^[a-z0-9]{4,12}$/.test(code) ? code : '', watch: q.get('watch') === '1', seat: Math.max(0, Math.min(1000, Math.trunc(Number(q.get('seat')) || 0))), invitedRelease: /^[1-9][0-9]{0,8}$/.test(q.get('release') ?? '') ? Number(q.get('release')) : null };
  });
  // a full reload: the room is chosen when the game connects
  const go = async (params: Record<string, string>) => {
    if (leaving.current) return;
    leaving.current = true;
    const pending: Promise<void>[] = [];
    window.dispatchEvent(new CustomEvent('genie:leave-room', { detail: { waitUntil: (work: Promise<void>) => pending.push(work) } }));
    // Let the relay receive the explicit close on normal room switches. An
    // unavailable connection must not prevent navigation to another room.
    if (pending.length) await Promise.race([Promise.all(pending), new Promise<void>(resolve => setTimeout(resolve, 400))]);
    location.assign(`/p/${id}?${new URLSearchParams(params)}`);
  };
  const newRoom = () => go({ room: Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('') });
  const closePanels = () => { setLobby(false); setDrawer(false); setTrading(false); setInfo(false); setChat(false); };
  const openPanel = (which: 'lobby' | 'wishes' | 'trade' | 'info' | 'chat', opener: HTMLElement) => {
    const already = which === 'lobby' ? lobby : which === 'wishes' ? drawer : which === 'trade' ? trading : which==='chat'?chat:info;
    closePanels();
    if (!already) {
      panelOpener.current = opener;
      if (which === 'lobby') setLobby(true);
      else if (which === 'wishes') setDrawer(true);
      else if (which === 'trade') setTrading(true);
      else if (which==='chat') setChat(true);
      else setInfo(true);
    }
  };
  const dismissPanel = () => { closePanels(); panelOpener.current?.focus({ preventScroll: true }); };
  const activePanel = lobby ? 'lobby' : trading ? 'trade' : drawer ? 'wishes' : info ? 'info' : chat?'chat':null;
  useEffect(() => {
    const change = () => setFullscreen(document.fullscreenElement === stage.current);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  useEffect(() => {
    if (!activePanel || !panelOpener.current) return;
    stage.current?.querySelector<HTMLElement>('.play-panel__close')?.focus({ preventScroll: true });
  }, [activePanel]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  const copyInvite = async (opener: HTMLElement) => {
    try {
      const link = new URL(roomInvitePath(id, room, assignedSeat || seat, game?.live ?? undefined), location.origin);
      await navigator.clipboard.writeText(link.href);
      setCopied(true);
    } catch {
      // The same link remains selectable when clipboard permission is denied.
      if (!info) openPanel('info', opener);
    }
  };
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await stage.current?.requestFullscreen();
    } catch { setError('Full screen is unavailable in this browser.'); }
  };

  useEffect(() => {
    if (restoring) return;
    let gone = false;
    api.game(id).then(
      (g) => {
        if (gone) return;
        setGame(g);
        document.title = `${g.title} · BUIDL`;
      },
      (e) => { if (!gone) setError(e.message); },
    );
    return () => { gone = true; };
  }, [id, restoring]);
  const live = game ? game.live !== null : false;
  // Keep the active room and iframe pinned. Publishing is not safe evidence
  // that arbitrary game state is compatible with a different game program.
  useEffect(() => {
    if (!game || game.live === null) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (!document.hidden) {
        try {
          const current = await api.game(id);
          if (!gone) setAvailableRelease(current.live !== game.live ? current.live : undefined);
        } catch { /* an offline network is not an update */ }
      }
      if (!gone) timer = setTimeout(check, 15000);
    };
    timer = setTimeout(check, 15000);
    return () => { gone = true; clearTimeout(timer); };
  }, [id, game?.live]);
  // Private rooms only: arriving without a code starts your own room to invite people into.
  const inviteOnly = game?.hosting?.access === 'invite';
  useEffect(() => {
    if (inviteOnly && !room && (invitedRelease === null || invitedRelease === game?.live)) newRoom();
  }, [inviteOnly, room, invitedRelease, game?.live]);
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
    if (live && (invitedRelease === null || invitedRelease === game?.live)) api.played(id).catch(() => {});
    if (live) api.launched(id).then((v) => setCoin(v.market ? v.launch!.symbol : null), () => {});
  }, [id, live, invitedRelease, game?.live]);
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

  if (!game) return <OpeningWorld error={error} />;
  const owner = user?.id === game.ownerId;
  const releaseMoved = availableRelease !== undefined;
  const staleInvite = invitedRelease !== null && game.live !== null && invitedRelease !== game.live;
  const sharePath = !releaseMoved && !staleInvite && (room || assignedSeat || seat) ? roomInvitePath(id, room, assignedSeat || seat, game.live ?? undefined) : playPath(game);
  const panelTitle = activePanel === 'lobby' ? 'Multiplayer lobby' : activePanel === 'trade' ? 'Game token' : activePanel === 'wishes' ? 'Creator updates & feedback' : activePanel==='chat'?'Public game chat':'World information';
  return (
    <main className="play sitewide-play" ref={stage}>
      <div className="bar play-toolbar">
        <div className="play-identity">
          <span className="play-identity__mark"><PlayerIcon name="world" /></span>
          <div className="play-identity__title">
            <h1><strong title={game.title}>{game.title}</strong></h1>
            <div className="play-identity__details">
              <span className={`play-room-state${players > 0 ? ' is-connected' : ''}`}>{players > 0 ? <><i aria-hidden="true" /><span className="muted" role="status">{players} here</span></> : live ? <span>Published world</span> : <span>Unpublished</span>}</span>
              {room && <span className="play-room-state"><PlayerIcon name="room" />Private room</span>}
              {!room && assignedSeat > 0 && !watch && <span className="play-room-state">Room {assignedSeat}</span>}
              {watch && <span className="play-room-state play-room-state--watch"><PlayerIcon name="eye" />Watching</span>}
              <small className="muted play-key-hint" title="Return keyboard focus from the game"><kbd>Shift+Tab</kbd> exits game controls</small>
            </div>
          </div>
        </div>
        <div className="play-toolbar__controls" role="group" aria-label="Game and room controls" tabIndex={0}>
          <div className="play-control-group" role="group" aria-label="Room">
            <button disabled={releaseMoved || staleInvite || (!room && !assignedSeat)} onClick={e => void copyInvite(e.currentTarget)}><PlayerIcon name="share" />Copy invite</button>
            {!room && <button onClick={newRoom}><PlayerIcon name="room" />Private room</button>}
            {!inviteOnly && <button aria-expanded={lobby} aria-controls="play-side-panel" onClick={e => openPanel('lobby', e.currentTarget)}><PlayerIcon name="world" />Lobby</button>}
            <button disabled={releaseMoved || staleInvite} onClick={() => go({ ...(room ? { room } : assignedSeat || seat ? { seat: String(assignedSeat || seat) } : {}), ...(watch ? {} : { watch: '1' }) })}><PlayerIcon name="eye" />{watch ? 'Join in' : 'Watch'}</button>
          </div>
          <div className="play-control-group" role="group" aria-label="World">
            {live && <button className="play-like" aria-pressed={liked} onClick={like}><PlayerIcon name="heart" />{liked ? 'Liked' : 'Like'} · {game.likes ?? 0}</button>}
            {owner && <Link className="button" href={`/g/${id}`}><PlayerIcon name="edit" />Edit</Link>}
            {(owner||game.remixAllowed!==false)&&<button onClick={remix}><PlayerIcon name="remix" />Remix</button>}
            <button aria-expanded={info} aria-controls="play-side-panel" onClick={e => openPanel('info', e.currentTarget)}><PlayerIcon name="info" />Info &amp; share</button>
            <button aria-expanded={drawer} aria-controls="play-side-panel" onClick={e => openPanel('wishes', e.currentTarget)}><PlayerIcon name="wish" />Feedback</button>
            {live&&!game.unlisted&&<button aria-expanded={chat} aria-controls="play-side-panel" onClick={e=>openPanel('chat',e.currentTarget)}>Chat</button>}
            {coin && <button className="play-token-control" aria-expanded={trading} aria-controls="play-side-panel" onClick={e => openPanel('trade', e.currentTarget)}><PlayerIcon name="token" />Buy {coin}</button>}
          </div>
          <div className="play-control-group"><GraphicsQualitySelect quality={graphicsQuality} onChange={setGraphicsQuality} /></div>
          {document.fullscreenEnabled && <div className="play-control-group"><button className="play-fullscreen-control" aria-pressed={fullscreen} onClick={() => void toggleFullscreen()}><PlayerIcon name="screen" />Full screen</button></div>}
        </div>
      </div>
      {copied && <div className="play-copy-confirmation" role="status">Invite copied</div>}
      {releaseMoved && <div className="play-release-notice" role="status">
        <span>{availableRelease === null ? <><strong>This world is offline.</strong> This existing connection may continue, but no new public seats can be opened.</> : <><strong>Release {availableRelease} is available.</strong> You can finish this session in release {game.live}. New players join the current release; session-only progress may not transfer.</>}</span>
        {availableRelease !== null && <button onClick={() => go(room ? { room } : seat ? { seat: String(seat) } : {})}>Switch release</button>}
      </div>}
      {(error || broken) && <div className="play-notices">
        {error && <Notice bad>{error}</Notice>}
        {broken && <Notice bad>Something in this game broke. Its owner can ask the genie to fix it.</Notice>}
      </div>}
      <div className="stage play-stage">
        {game.live === null ? (
          <div className="play-stage__state">
            <div className="play-interstitial">
              <span className="play-interstitial__mark"><PlayerIcon name="world" /></span>
              <p className="play-kicker">Unpublished world</p>
              <h2>Not ready to play</h2>
              <Notice>This game has not been published yet.</Notice>
              <div className="play-interstitial__actions">{owner && <Link className="button primary" href={`/g/${id}`}>Open studio</Link>}<Link className="button" href="/">Discover games</Link></div>
            </div>
          </div>
        ) : staleInvite ? (
          <div className="play-stage__state">
            <div className="play-interstitial">
              <span className="play-interstitial__mark"><PlayerIcon name="room" /></span>
              <h2>This invite is for an earlier release</h2>
              <p>The invite was created for release {invitedRelease}; release {game.live} is now published. Your friend may still be in the earlier room.</p>
              <button className="primary" onClick={() => go(room ? { room } : seat ? { seat: String(seat) } : {})}>Join current release</button>
              <Link className="button" href="/">Discover games</Link>
            </div>
          </div>
        ) : !pass || (inviteOnly && !room) ? (
          <div className="play-stage__state">
            <div className="play-interstitial" aria-busy={!error}>
              <span className="play-interstitial__mark"><PlayerIcon name="world" /></span>
              <p className="play-kicker">Player</p>
              <h2>{error ? 'Could not open world' : 'Opening…'}</h2>
              {error ? <button className="primary" onClick={() => { setError(''); setKnock(n => n + 1); }}>Try again</button> : <p className="muted" role="status">{inviteOnly && !room ? 'Starting your private room.' : 'Loading your session.'}</p>}
            </div>
          </div>
        ) : pass.closed ? (
          <div className="door play-access">
            <span className="play-interstitial__mark"><PlayerIcon name="room" /></span>
            <p className="play-kicker">Access required</p>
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
            graphicsQuality={graphicsQuality}
            publicRevision={game.live!}
            draftKey={pass.key ?? undefined}
            room={room}
            seat={seat}
            watch={watch}
            player={playerFor(user)}
            onPlayers={setPlayers}
            onRoomSeat={(n) => {
              setAssignedSeat(n);
              // Pin even ordinary quick-join sessions in the visible URL. A
              // refresh after publish must not silently open a newer game.
              const url = new URL(location.href);
              if (!url.searchParams.has('release') && game.live !== null) {
                url.searchParams.set('release', String(game.live));
                history.replaceState(history.state, '', url);
              }
            }}
            onError={() => setBroken(true)}
          />
        )}
        {activePanel && (
          <aside className="drawer play-panel" id="play-side-panel" aria-label={panelTitle} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); dismissPanel(); } }}>
            <div className="play-panel__heading">
              <div><span className="play-kicker">BUIDL · World</span><h2>{panelTitle}</h2></div>
              <button className="quiet play-panel__close" onClick={dismissPanel}><PlayerIcon name="close" /><span>Close</span></button>
            </div>
            <div className="play-panel__content">
              {activePanel === 'lobby' && <Lobby gameId={id} here={players} onJoin={(n) => go(n ? { seat: String(n) } : {})} onPrivate={newRoom} />}
              {activePanel === 'trade' && <Trade gameId={id} />}
              {activePanel==='chat'&&live&&!game.unlisted&&<GameChat key={id+':'+session} gameId={id}/>}
              {(activePanel === 'info' || activePanel === 'wishes') && (
                <>
                  {activePanel === 'info' && <div className="play-panel__world">
                    <h3>{game.title}</h3>
                    {game.blurb && <p>{game.blurb}</p>}
                    <div className="play-panel__metadata">
                      <span>{game.remixOf ? 'Community remix' : 'Original world'}</span>
                      {typeof game.plays === 'number' && <span>{game.plays.toLocaleString()} {game.plays === 1 ? 'play' : 'plays'}</span>}
                      {typeof game.likes === 'number' && <span>{game.likes.toLocaleString()} {game.likes === 1 ? 'like' : 'likes'}</span>}
                      {game.hosting?.maxPlayers && <span>Up to {game.hosting.maxPlayers} per room</span>}
                    </div>
                    {inviteOnly&&<p className="muted">Private rooms only. Eligible visitors can start their own room or join yours using its room link.</p>}
                    <p className="muted play-panel__hint"><kbd>Shift+Tab</kbd> returns keyboard focus from the game controls.</p>
                  </div>}
                  <div className="play-panel__share">
                    <h3>{activePanel === 'info' && !releaseMoved && !staleInvite ? room ? 'Invite to this private room' : assignedSeat ? `Invite to room ${assignedSeat}` : 'Share this world' : 'Share current release'}</h3>
                    <ShareLink path={activePanel === 'info' ? sharePath : playPath(game)} />
                    {(releaseMoved || staleInvite) && <small>Friends using this link will join the current published release, not this older room.</small>}
                  </div>
                  {!!game.uses?.length && (
                    <p className="muted">
                      <small>Made with {game.uses.map((u, i) => <span key={u.pack}>{i > 0 && ', '}{u.title} by {u.by} (<a href={LICENSES[u.license]?.url} target="_blank" rel="noreferrer">{u.license}</a>)</span>)}, adapted for this game.</small>
                    </p>
                  )}
                  {owner && <Shares id={id} />}
                  {activePanel === 'wishes' && (game.unlisted||game.live===null ? <WishBoard gameId={id}/> : <CreatorCommunity key={id+':'+session} gameId={id} owner={owner}/>)}
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </main>
  );
}
