import { gpuFailed, gpuQuery, gpuReady, gpuSelectionReady } from './webgpu.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { auth, type User } from './auth.ts';
import { api, ApiError } from './api.ts';
import { keeper } from './keeper.ts';
import { askWallet, leaveGame } from './wallet.ts';
import { publicDataBridge } from './public-data.ts';
import { parseFrameMessage, type Inspection, type Place, type SceneInfo } from './protocol.ts';
import { DraftHandoffFrame } from './DraftHandoffFrame.tsx';
import type { GraphicsQuality } from './graphics-preferences.ts';
import { forgetRoom, readRoomReceipt, rememberRoom } from './room-session.ts';
import { afterLookup, autoJoin, closeKind, frameVerdict, nextTry, SILENCE_MS, waitsForTab } from './rejoin.ts';
import { roomNews } from './room-news.ts';
import { writeDiagnostic } from './quality-report.ts';
import { FullNote, seatWait, type SeatView } from './FullWait.tsx';
import './room-news.css';

// where you stood in each draft, so an edit does not send you back to the start
const places = new Map<string, Place>();
export const forgetPlace = (gameId: string) => places.delete(gameId);

/** The visual editor's line into the game: `send` is there while a game is running. */
export type EditLink = {
  send?: (command: Record<string, unknown>) => void;
  onScene(data: SceneInfo): void;
  onLayout(layout: Record<string, unknown>): void;
  onUndo(redo: boolean): void;
};
export type FrameError = { message: string; stack: string };
export type HandoffState = { status: 'running' | 'preparing' | 'failed'; revision: number; requested: number; error?: string };
export type GameFrameProps = {
  /** Settings to apply to the running game. */
  tweaks?: Record<string, unknown>;
  /** Renderer-only preference; changing it must not reload a frame. */
  graphicsQuality?: GraphicsQuality;
  /** A private room code, and whether to only watch. */
  room?: string;
  watch?: boolean;
  /** A public room picked in the lobby; without it the server chooses. */
  seat?: number;
  gameOrigin: string;
  gameId: string;
  version: 'draft' | 'live';
  /** Exact public release chosen by the player page; never jump versions on reconnect. */
  publicRevision?: number;
  /** The owner's key for an unpublished version. */
  draftKey?: string;
  /** Immutable code version for a draft; the multiplayer room still uses v=draft. */
  draftRevision?: number;
  /** Explicit retry/restore, including a fresh load of the very same code version. */
  handoffRetry?: number;
  onHandoffState?: (state: HandoffState) => void;
  onTweaksApplied?: (tweaks: Record<string, unknown>) => void;
  player: User;
  paused?: boolean;
  onError?: (e: FrameError) => void;
  onPlayers?: (count: number) => void;
  onRoomSeat?: (seat: number) => void;
  /** What the genie in the world is saying and doing. */
  /** `about`: the wish being worked on. `foot`: pixels at the bottom of the game that the page covers with its own typing line. */
  genie?: { text: string; mood: 'idle' | 'work' | 'happy' | 'sad'; about?: string; foot?: number };
  /** Set while the visual editor is open. Must stay the same object. */
  edit?: EditLink;
  /** Set while the inspector is open; the game reports only then. */
  onInspect?: (data: Inspection) => void;
  /** The player pressed Enter in the game. */
  onSummon?: () => void;
};

const SENDS_PER_SECOND = 40;

// What this page has told a game's owner. A broken game can throw on every frame.
const told = new Set<string>();
function tellOwner(gameId: string, version: number, words: string) {
  // an error can quote the frame's address, which may carry a pass
  const message = writeDiagnostic(words).slice(0, 300), key = `${gameId} ${version} ${message}`;
  if (!message.trim() || told.size >= 3 || told.has(key)) return;
  told.add(key);
  void api.playerProblem(gameId, { version, message }).catch(() => {}); // the player is told nothing either way
}

/**
 * Hosts one game in a sandboxed iframe and relays its net messages to the room's socket.
 * Everything coming out of the frame is untrusted; remount (change `key`) to reload the game.
 */
export function GameFrame(props: GameFrameProps) {
  const [rendererSelected, setRendererSelected] = useState(gpuSelectionReady);
  useEffect(() => {
    if (rendererSelected) return;
    let cancelled = false;
    void gpuReady.then(() => { if (!cancelled) setRendererSelected(true); });
    return () => { cancelled = true; };
  }, [rendererSelected]);
  // Delay only the first iframe, not application loading. Its renderer stays
  // fixed even if the browser later reports a different adapter.
  if (!rendererSelected) return <div role="status" aria-live="polite">Preparing graphics…</div>;
  return props.version === 'draft' && Number.isSafeInteger(props.draftRevision) && props.draftRevision! > 0
    ? <DraftHandoffFrame {...props} draftRevision={props.draftRevision!} places={places} />
    : <LegacyGameFrame {...props} />;
}

function LegacyGameFrame(props: GameFrameProps) {
  const { gameOrigin, gameId, version, draftKey } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const [phase, setPhase] = useState<'loading' | 'running' | 'stuck' | 'left' | 'frozen' | 'graphics' | 'save-error'>('loading');
  const [online, setOnline] = useState(true);
  const [seat, setSeat] = useState<SeatView>(null); // waiting for a place in a full room
  const full = seat !== null;
  const [hadPlace, setHadPlace] = useState(false); // this tab held a place in that room a moment ago
  const [releaseMoved,setReleaseMoved] = useState(false);
  const [resumeExpired,setResumeExpired] = useState(false);
  const [retryStopped,setRetryStopped] = useState(false);
  const [gone, setGone] = useState(false);
  const [trying, setTrying] = useState(false); // past the quick tries, still knocking
  const [back, setBack] = useState(false);
  // the loading note stays until the game has shown that it runs, or reported an error
  const [settled, setSettled] = useState(false);
  const [slowLoad, setSlowLoad] = useState(false);
  const reconnect = useRef<(fresh?: boolean) => void>(() => {});
  const tryNow = useRef<() => void>(() => {});
  const trySeat = useRef<() => void>(() => {});
  const [attempt, setAttempt] = useState(0);
  const [badge, setBadge] = useState('');
  const [news, setNews] = useState('');
  const [publicOpen, setPublicOpen] = useState(false); // a full private room has a public game beside it
  const stop = useRef<(phase: 'left' | 'frozen' | 'stuck' | 'graphics') => void>(() => {});
  const latest = useRef(props);
  latest.current = props;
  const pin = version === 'live' && Number.isSafeInteger(props.publicRevision) && props.publicRevision! > 0 ? props.publicRevision : undefined;
  const query = `g=${encodeURIComponent(gameId)}&v=${pin ?? version}${draftKey ? `&k=${encodeURIComponent(draftKey)}` : ''}`;
  const [gpu, setGpu] = useState(gpuQuery); // settled once: a later answer must not reload a running game
  const src = `${gameOrigin}/frame?${query}${gpu}`;
  const extra = `${props.room ? `&room=${encodeURIComponent(props.room)}` : ''}${props.watch ? '&watch=1' : ''}${props.seat ? `&seat=${props.seat}` : ''}`;

  // The frame has an opaque origin, so '*' is the only target that reaches it. Nothing secret is sent.
  const post = (message: object) => frame.current?.contentWindow?.postMessage({ genie: 1, ...message }, '*');

  useLayoutEffect(() => {
    let socket: WebSocket | null = null;
    let closed = false;
    const dataBridge = publicDataBridge();
    let retry = 0;
    let retries = 0;
    let hello = '';
    let joined = false;
    let everJoined = false;
    let disconnectedAt = 0;
    let permanentFailure = false;
    let held: boolean | undefined; // asked once for each wait, while the tab's receipt is still there
    let newest: WebSocket | null = null;
    const wait = seatWait(() => { clearTimeout(retry); permanentFailure = false; connect(); }, setSeat);
    trySeat.current = () => wait.now();
    let watching = false;
    let toldAway = false; // what this socket was last told
    let windowStart = 0;
    let sent = 0;
    const ids = new Set<string>();
    // a running game reports where you are every second; long silence means it is stuck in a loop.
    // Until its first such message it may still be downloading, and gets much longer.
    let heard = 0;
    let since = performance.now(); // when loading began
    let alive = false;
    let errored = false;
    const watchdog = window.setInterval(() => {
      const now = performance.now();
      if (document.hidden) { since = now; heard &&= now; return; }
      const verdict = frameVerdict(alive, errored, now - (alive ? heard : since));
      if (verdict === 'frozen' && pin !== undefined) tellOwner(gameId, pin, 'The game froze and was stopped.');
      if (verdict !== 'wait') stop.current(verdict);
    }, 1000);
    let joins: number[] = []; // fresh joins made without a press
    let cameBack = false;
    let backTimer = 0;
    // who came and went; only a published game's room tells
    const people = version === 'live' ? roomNews() : null;
    const tellNews = window.setInterval(() => { if (people) setNews(people.tick(performance.now())); }, 200);
    const onHidden = () => { if (document.hidden) { people?.hush(); setNews(''); } };
    document.addEventListener('visibilitychange', onHidden);
    // A hidden page stops running the game, so the room is told and another player can run the shared world.
    // Sent from inside the event itself: phones freeze the page straight after it.
    const tellAway = () => {
      if (closed || !joined || watching || socket?.readyState !== WebSocket.OPEN || document.hidden === toldAway) return;
      toldAway = document.hidden;
      socket.send(JSON.stringify({ t: 'away', on: toldAway }));
    };
    document.addEventListener('visibilitychange', tellAway);
    const scope = JSON.stringify([gameId, pin, props.room ?? '', props.seat ?? 0, auth.get().user?.id ?? '@anonymous']);
    const receipt = version === 'live' && !props.watch ? readRoomReceipt(scope) : null;
    let resume = receipt?.token ?? '';
    let at = receipt?.at;
    let firstInit = true;
    let intentionalLeave = false;
    let comingBack = false; // the same player opens the same seat again in a moment
    const pagehide = () => {
      kept.flush(true);
      if (!intentionalLeave && version === 'live' && !props.watch && resume) rememberRoom(scope, resume, at);
    };
    const pageshow = (event: PageTransitionEvent) => { if (event.persisted) forgetRoom(scope); };
    loads.current = 0;
    setPhase('loading');
    setOnline(false);
    setReleaseMoved(false);
    setResumeExpired(false);
    setRetryStopped(false);
    setGone(false);
    setTrying(false);
    setBack(false);
    setSettled(false);
    setSlowLoad(false);
    setNews('');
    latest.current.onPlayers?.(0);

    const kept = keeper(gameId, latest.current.player.id);
    let badgeTimer = 0;
    const init = async () => {
      try {
        const { avatar, save } = await kept.load();
        if (closed) return;
        const { player } = latest.current;
        heard = since = performance.now();
        setPhase('running');
        // `quiet`: a player is told by this page that something broke, never by raw error text over the game
        post({ type: 'init', player: { id: player.id, name: player.name, avatar }, save, graphicsQuality: latest.current.graphicsQuality ?? 'auto', at: version === 'draft' ? places.get(gameId) : firstInit ? at : undefined, ...(version === 'live' ? { quiet: true } : {}) });
        firstInit = false;
      } catch {
        if (!closed) { errored = true; setPhase('save-error'); }
      }
    };

    const connect = () => {
      if (closed || permanentFailure || socket) return;
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${scheme}://${location.host}/ws?${query}${extra}`;
      const wire = version === 'live' && resume
        ? new WebSocket(url, ['genie.room.v1', `genie.resume.${resume}`])
        : new WebSocket(url + (resume ? `&r=${encodeURIComponent(resume)}` : ''), ['genie.room.v1']);
      socket = newest = wire;
      joined = false;
      let opened = false;
      toldAway = false;
      wire.onopen = () => {
        if (closed || socket !== wire) return;
        opened = true;
        if (hello) wire.send(hello); // only the handshake, never stale queued gameplay events
      };
      wire.onmessage = (e) => {
        if (closed || socket !== wire || typeof e.data !== 'string') return;
        let msg: any;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg?.t === 'welcome') {
          if (typeof msg.resume === 'string') resume = msg.resume;
          delete msg.resume; // never expose the credential to the frame
          forgetRoom(scope);
          held = undefined;
          joined = true; everJoined = true; watching = !!msg.watching; retries = 0; disconnectedAt = 0;
          setOnline(true); setRetryStopped(false); wait.end(); setResumeExpired(false); setGone(false); setTrying(false);
          if (cameBack) {
            cameBack = false;
            setBack(true);
            clearTimeout(backTimer);
            backTimer = window.setTimeout(() => setBack(false), 3000);
          }
          if (Number.isInteger(msg.seat) && msg.seat >= 0 && msg.seat <= 1000) latest.current.onRoomSeat?.(msg.seat);
          ids.clear();
          if (!msg.watching) ids.add(msg.id);
          for (const p of msg.players ?? []) ids.add(p.id);
          people?.welcome(msg.id, msg.players);
          setNews('');
        } else if (!joined) return;
        else if (msg?.t === 'join') { ids.add(msg.player?.id); people?.join(msg.player, performance.now(), document.hidden); }
        else if (msg?.t === 'leave') { ids.delete(msg.id); people?.leave(msg.id, performance.now(), document.hidden); }
        if (msg?.t === 'welcome' || msg?.t === 'join' || msg?.t === 'leave') latest.current.onPlayers?.(ids.size);
        post({ type: 'net', msg });
        if (msg?.t === 'welcome') {
          post({ type: 'pause', paused: !!latest.current.paused });
          tellAway(); // joined, or back after a drop, with the page already hidden
        }
      };
      wire.onclose = (e) => {
        if (closed || socket !== wire) return;
        socket = null; joined = false;
        people?.hush(); setNews(''); // what happens while you are away is not known
        if (everJoined) post({ type: 'pause', paused: true }); // no disconnected local authority
        setOnline(false);
        latest.current.onPlayers?.(0);
        disconnectedAt ||= Date.now();
        retries++;
        const kind = closeKind(e.code);
        if (kind === 'full') {
          // not a lost connection: should one be lost later, its own retries start from nothing
          permanentFailure = true; setTrying(false); clearTimeout(retry);
          retries = 0; disconnectedAt = 0;
          held ??= !props.watch && version === 'live' && !!readRoomReceipt(scope);
          setHadPlace(held);
          wait.full();
        } else if (kind === 'refused') {
          permanentFailure = true; setTrying(false); wait.end(); setRetryStopped(true);
        } else if (kind === 'gone') { wait.pause(); rejoin(); }
        else if (wait.waiting && !opened) turnedAway(wire);
        else { wait.pause(); dropped(); }
      };
    };
    // What the site says about the game now. A draft has no release to compare.
    const lookUp = () => pin === undefined ? Promise.resolve('join' as const) : api.game(gameId).then(
      (g) => afterLookup(pin, { live: g.live }),
      (err) => afterLookup(pin, { status: err instanceof ApiError ? err.status : undefined }),
    );
    const ended = (verdict: 'moved' | 'gone') => {
      permanentFailure = true; setTrying(false); clearTimeout(retry); wait.end();
      if (verdict === 'moved') setReleaseMoved(true);
      else setGone(true);
    };
    // A pinned old release may still resume an admitted seat. The server
    // verifies the token and current play gate; never silently use new code.
    const dropped = () => {
      const down = disconnectedAt;
      const next = nextTry(Date.now() - down, retries);
      clearTimeout(retry);
      if (!next) {
        permanentFailure = true; setTrying(false); wait.end(); setRetryStopped(true);
      } else {
        setTrying(next.slow);
        retry = window.setTimeout(() => { if (!waitsForTab(next.slow, document.hidden)) connect(); }, next.ms);
        if (!next.slow) return;
      }
      void lookUp().then((verdict) => {
        // not if the player is back, or another attempt is under way and will ask again
        if (!closed && !socket && disconnectedAt === down && (verdict === 'moved' || verdict === 'gone')) ended(verdict);
      });
    };
    // A try at a full room that never opened. A browser is not told why: the server may have refused the
    // handshake (too many requests, unpublished, removed) or not be there at all. The site itself can say.
    const turnedAway = (wire: WebSocket) => {
      permanentFailure = true; disconnectedAt = 0; retries = 0;
      void api.game(gameId).then(
        (g) => pin === undefined ? 'join' as const : afterLookup(pin, { live: g.live }),
        (err) => err instanceof ApiError && err.status === 429 ? 'join' as const : afterLookup(0, { status: err instanceof ApiError ? err.status : undefined }),
      ).then((verdict) => {
        if (closed || socket || newest !== wire || !wait.waiting) return;
        if (verdict === 'join') wait.full(true);
        else if (verdict === 'later') { wait.pause(); permanentFailure = false; disconnectedAt = Date.now(); retries = 1; dropped(); }
        else ended(verdict);
      });
    };
    // The reserved place is gone (a restart does that). While the same release is live, take a new one.
    const rejoin = () => {
      const down = disconnectedAt;
      permanentFailure = true; setTrying(false); clearTimeout(retry);
      void lookUp().then((verdict) => {
        if (closed || !permanentFailure || disconnectedAt !== down) return;
        if (verdict === 'moved' || verdict === 'gone') return ended(verdict);
        if (verdict === 'later') { permanentFailure = false; return dropped(); }
        const join = autoJoin(joins, Date.now());
        if (!join) { wait.end(); return setResumeExpired(true); }
        joins = join.times;
        // a reload whose place was turned down comes through here before it hears that the room is full
        if (readRoomReceipt(scope)) held = true;
        resume = ''; forgetRoom(scope);
        cameBack = true; permanentFailure = false;
        if (join.ms) retry = window.setTimeout(connect, join.ms);
        else connect();
      });
    };
    reconnect.current = (fresh = false) => {
      if (closed || socket) return;
      if (fresh) { resume = ''; forgetRoom(scope); joins = []; }
      permanentFailure = false; retries = 0; disconnectedAt = 0; held = undefined;
      wait.end(); setRetryStopped(false); setResumeExpired(false); setGone(false); setTrying(false);
      clearTimeout(retry);
      connect();
    };

    const onNetworkAvailable = () => {
      if (!closed && !socket && !permanentFailure && hello) { clearTimeout(retry); connect(); }
    };
    tryNow.current = onNetworkAvailable;
    const onVisible = () => { if (!document.hidden && disconnectedAt) onNetworkAvailable(); };
    window.addEventListener('online', onNetworkAvailable);
    document.addEventListener('visibilitychange', onVisible);

    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = parseFrameMessage(event.data);
      if (!message) return;
      if (heard) {
        heard = performance.now();
        if (!alive && (message.type === 'net' || message.type === 'where')) { alive = true; setSettled(true); }
      }
      if (message.type === 'ready') {
        void init();
        if (latest.current.paused) post({ type: 'pause', paused: true });
        if (latest.current.genie) post({ type: 'genie', ...latest.current.genie });
        if (latest.current.edit) post({ type: 'edit', do: 'open' });
        if (latest.current.onInspect) post({ type: 'inspect', on: true });
      } else if (message.type === 'where') {
        if (version === 'draft') places.set(gameId, message.at);
        else at = message.at;
      } else if (message.type === 'scene') {
        latest.current.edit?.onScene(message.data);
      } else if (message.type === 'layout') {
        latest.current.edit?.onLayout(message.layout);
      } else if (message.type === 'undo') {
        latest.current.edit?.onUndo(message.redo);
      } else if (message.type === 'inspect') {
        latest.current.onInspect?.(message.data);
      } else if (message.type === 'save') {
        kept.save(message.data);
      } else if (message.type === 'award') {
        if (kept.award(message.id, message.title)) {
          setBadge(`Achievement: ${message.title}`);
          clearTimeout(badgeTimer);
          badgeTimer = window.setTimeout(() => setBadge(''), 4000);
        }
      } else if (message.type === 'public-data') {
        const target = event.source;
        const result = dataBridge.request({ game: gameId, version: pin ?? version, ...(version === 'live' && draftKey ? { playKey: draftKey } : {}) }, message);
        if (result) void result.then(answer => { if (!closed && frame.current?.contentWindow === target) post({ type: 'public-data', id: message.id, answer }); });
      } else if (message.type === 'wallet') {
        void askWallet(gameId, message.ask).then((answer) => { if (!closed) post({ type: 'wallet', id: message.id, answer }); });
      } else if (message.type === 'summon') {
        if (latest.current.onSummon) latest.current.onSummon();
        else {
          const toolbar = frame.current?.closest('main')?.querySelector<HTMLElement>('.bar button:not(:disabled), .bar a[href]');
          toolbar?.focus(); // explicit keyboard exit requested by the source-matched game frame
        }
      } else if (message.type === 'graphics-lost') {
        if (!gpu) return stop.current('graphics'); // WebGL is gone too: only the player can try again
        gpuFailed();
        comingBack = true;
        if (version === 'live' && !props.watch && resume) rememberRoom(scope, resume, at);
        setGpu(''); setAttempt((n) => n + 1);
      } else if (message.type === 'error') {
        errored = true; setSettled(true);
        if (pin !== undefined) tellOwner(gameId, pin, message.message); // published games only, and never the stack
        latest.current.onError?.({ message: message.message, stack: message.stack });
      } else if (message.type === 'net' && message.t !== 'away') { // only this page says who is away
        const now = performance.now();
        if (now - windowStart > 1000) [windowStart, sent] = [now, 0];
        if (++sent > SENDS_PER_SECOND) return;
        if (message.t === 'hello') {
          const first = !hello;
          hello = message.wire;
          if (!joined && first && socket?.readyState === WebSocket.OPEN) socket.send(hello);
        } else if (joined && socket?.readyState === WebSocket.OPEN) socket.send(message.wire);
        if (!socket && !retries && !permanentFailure && hello) connect();
      }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('pagehide', pagehide);
    window.addEventListener('pageshow', pageshow);
    const slow = window.setTimeout(() => setSlowLoad(true), SILENCE_MS);
    const cleanup = () => {
      if (closed) return;
      closed = true;
      dataBridge.close();
      leaveGame(gameId);
      clearInterval(watchdog);
      kept.flush();
      clearTimeout(badgeTimer);
      clearTimeout(backTimer);
      clearInterval(tellNews);
      people?.clear();
      setNews('');
      document.removeEventListener('visibilitychange', onHidden);
      document.removeEventListener('visibilitychange', tellAway);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pagehide', pagehide);
      window.removeEventListener('pageshow', pageshow);
      window.removeEventListener('online', onNetworkAvailable);
      window.removeEventListener('genie:leave-room', explicitLeave);
      clearTimeout(slow);
      clearTimeout(retry);
      wait.close();
      if (comingBack) socket?.close(); else socket?.close(4003, 'Player left');
    };
    const explicitLeave = (event: Event) => {
      intentionalLeave = true; forgetRoom(scope);
      const wire = socket;
      const saved = kept.flush(true); // the page is about to go: the last save must outlive it
      if (saved && event instanceof CustomEvent) event.detail?.waitUntil?.(saved);
      if (wire && wire.readyState !== WebSocket.CLOSED && event instanceof CustomEvent && typeof event.detail?.waitUntil === 'function') {
        event.detail.waitUntil(new Promise<void>(resolve => wire.addEventListener('close', () => resolve(), { once: true })));
      }
      cleanup();
    };
    window.addEventListener('genie:leave-room', explicitLeave);
    // Removing just the iframe leaves its reconnect timers, room socket and
    // message listener running. Stop everything when the sandbox is halted.
    stop.current = (why) => { cleanup(); latest.current.onPlayers?.(0); setPhase(why); };
    return cleanup;
  }, [src, extra, attempt]);

  useEffect(() => {
    setPublicOpen(false);
    if (!full || !props.room || version !== 'live') return;
    let off = false;
    api.game(gameId).then((g) => { if (!off) setPublicOpen(g.live !== null && g.hosting?.access !== 'invite'); }, () => {});
    return () => { off = true; };
  }, [full, props.room, gameId, version]);

  // a full page load, with no place left reserved behind
  const leaveRoom = () => window.dispatchEvent(new CustomEvent('genie:leave-room'));
  const invited = version === 'live' && !!props.seat && !props.room && !props.watch;
  const playElsewhere = () => {
    const url = new URL(location.href);
    url.searchParams.delete('seat');
    if (pin) url.searchParams.set('release', String(pin));
    leaveRoom();
    location.assign(url.href);
  };

  useEffect(() => {
    post({ type: 'graphics-quality', quality: props.graphicsQuality ?? 'auto' });
  }, [props.graphicsQuality]);

  useEffect(() => {
    if (props.tweaks) post({ type: 'tweaks', tweaks: props.tweaks });
  }, [props.tweaks]);

  useEffect(() => {
    const link = props.edit;
    if (!link) return;
    link.send = (command) => post({ type: 'edit', ...command });
    link.send({ do: 'open' });
    return () => {
      link.send?.({ do: 'close' });
      link.send = undefined;
    };
  }, [props.edit]);

  const inspecting = !!props.onInspect;
  useEffect(() => {
    post({ type: 'inspect', on: inspecting });
  }, [inspecting]);

  useEffect(() => {
    post({ type: 'pause', paused: !!props.paused });
  }, [props.paused]);

  useEffect(() => {
    if (props.genie) post({ type: 'genie', ...props.genie });
  }, [props.genie?.text, props.genie?.mood, props.genie?.foot]);

  return (
    <div className="frame">
      {phase !== 'left' && phase !== 'frozen' && phase !== 'stuck' && phase !== 'graphics' && (
        <iframe
          key={attempt}
          ref={frame}
          src={src}
          title="Game"
          sandbox="allow-scripts allow-pointer-lock"
          allow="autoplay; gamepad"
          referrerPolicy="no-referrer"
          // A second load means the game navigated its own frame somewhere else: stop talking to it.
          onLoad={() => {
            if (++loads.current > 1) stop.current('left');
          }}
        />
      )}
      {(phase === 'loading' || phase === 'running') && !settled && <div className="frame-note" role="status">{slowLoad ? 'Still loading. A slow connection can take a minute.' : 'Summoning the world…'}</div>}
      {(phase === 'stuck' || phase === 'left' || phase === 'frozen' || phase === 'graphics' || phase === 'save-error') && (
        <div className="frame-note solid">
          <p>{phase === 'save-error' ? 'Could not load your saved progress. Your save is unchanged.' : phase === 'left' ? 'This game tried to leave its sandbox and was stopped.' : phase === 'graphics' ? 'The graphics card stopped and did not come back.' : phase === 'frozen' ? 'The game froze and was stopped.' : 'The game has not started.'}</p>
          <button onClick={() => setAttempt((a) => a + 1)}>Try again</button>
        </div>
      )}
      {badge && <div className="frame-badge award">{badge}</div>}
      {back && <div className="frame-badge" role="status">You are back in the room.</div>}
      {version === 'live' && <div className="room-news" role="status" aria-live="polite">{news}</div>}
      {releaseMoved ? <div className="frame-note solid"><p>This older version could not reconnect. Your saved progress is kept, but this round may not carry over.</p><button onClick={()=>{const url=new URL(location.href);url.searchParams.delete('release');location.assign(url.href);}}>Open the new version</button><button onClick={()=>{setReleaseMoved(false); reconnect.current();}}>Try old room again</button></div>
        : !online && phase === 'running' && <div className={full ? 'frame-badge room-full' : 'frame-badge'}>
          <FullNote view={seat} watch={props.watch} hadPlace={hadPlace} onNow={()=>trySeat.current()} onElsewhere={invited ? playElsewhere : undefined}
            otherwise={gone ? 'This game is not available any more.'
              : resumeExpired ? <>The reconnect seat expired. <button onClick={()=>reconnect.current(true)}>Join fresh</button></>
              : retryStopped ? <>Connection unavailable. <button onClick={()=>reconnect.current()}>Retry</button></>
              : trying ? <>Connection lost. Trying again… <button onClick={()=>tryNow.current()}>Try now</button></>
              : 'Connecting to room…'}>
            {publicOpen && <a className="button" href={`/p/${encodeURIComponent(gameId)}`} onClick={(e) => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) leaveRoom(); }}>Play in a public room</a>}
          </FullNote>
        </div>}
    </div>
  );
}
