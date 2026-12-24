import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { auth, type User } from './auth.ts';
import { api } from './api.ts';
import { keeper } from './keeper.ts';
import { askWallet, leaveGame } from './wallet.ts';
import { publicDataBridge } from './public-data.ts';
import { parseFrameMessage, type Inspection, type Place, type SceneInfo } from './protocol.ts';
import { DraftHandoffFrame } from './DraftHandoffFrame.tsx';
import type { GraphicsQuality } from './graphics-preferences.ts';
import { forgetRoom, readRoomReceipt, rememberRoom, ROOM_RECONNECT_MS } from './room-session.ts';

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

const SILENCE_MS = 12_000;
const SENDS_PER_SECOND = 40;

/**
 * Hosts one game in a sandboxed iframe and relays its net messages to the room's socket.
 * Everything coming out of the frame is untrusted; remount (change `key`) to reload the game.
 */
export function GameFrame(props: GameFrameProps) {
  return props.version === 'draft' && Number.isSafeInteger(props.draftRevision) && props.draftRevision! > 0
    ? <DraftHandoffFrame {...props} draftRevision={props.draftRevision!} places={places} />
    : <LegacyGameFrame {...props} />;
}

function LegacyGameFrame(props: GameFrameProps) {
  const { gameOrigin, gameId, version, draftKey } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const [phase, setPhase] = useState<'loading' | 'running' | 'stuck' | 'left' | 'frozen' | 'save-error'>('loading');
  const [online, setOnline] = useState(true);
  const [full, setFull] = useState(false);
  const [releaseMoved,setReleaseMoved] = useState(false);
  const [resumeExpired,setResumeExpired] = useState(false);
  const [retryStopped,setRetryStopped] = useState(false);
  const reconnect = useRef<(fresh?: boolean) => void>(() => {});
  const [attempt, setAttempt] = useState(0);
  const [badge, setBadge] = useState('');
  const stop = useRef<(phase: 'left' | 'frozen') => void>(() => {});
  const latest = useRef(props);
  latest.current = props;
  const pin = version === 'live' && Number.isSafeInteger(props.publicRevision) && props.publicRevision! > 0 ? props.publicRevision : undefined;
  const query = `g=${encodeURIComponent(gameId)}&v=${pin ?? version}${draftKey ? `&k=${encodeURIComponent(draftKey)}` : ''}`;
  const src = `${gameOrigin}/frame?${query}`;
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
    let windowStart = 0;
    let sent = 0;
    const ids = new Set<string>();
    // a running game reports where you are every second; long silence means it is stuck in a loop
    let heard = 0;
    const watchdog = window.setInterval(() => {
      if (document.hidden) heard &&= performance.now();
      else if (heard && performance.now() - heard > SILENCE_MS) stop.current('frozen');
    }, 1000);
    const scope = JSON.stringify([gameId, pin, props.room ?? '', props.seat ?? 0, auth.get().user?.id ?? '@anonymous']);
    const receipt = version === 'live' && !props.watch ? readRoomReceipt(scope) : null;
    let resume = receipt?.token ?? '';
    let at = receipt?.at;
    let firstInit = true;
    let intentionalLeave = false;
    const pagehide = () => {
      kept.flush(true);
      if (!intentionalLeave && version === 'live' && !props.watch && resume) rememberRoom(scope, resume, at);
    };
    const pageshow = (event: PageTransitionEvent) => { if (event.persisted) forgetRoom(scope); };
    loads.current = 0;
    setPhase('loading');
    setOnline(false);
    setFull(false);
    setReleaseMoved(false);
    setResumeExpired(false);
    setRetryStopped(false);
    latest.current.onPlayers?.(0);

    const kept = keeper(gameId, latest.current.player.id);
    let badgeTimer = 0;
    const init = async () => {
      try {
        const { avatar, save } = await kept.load();
        if (closed) return;
        const { player } = latest.current;
        heard = performance.now();
        setPhase('running');
        post({ type: 'init', player: { id: player.id, name: player.name, avatar }, save, graphicsQuality: latest.current.graphicsQuality ?? 'auto', at: version === 'draft' ? places.get(gameId) : firstInit ? at : undefined });
        firstInit = false;
      } catch {
        if (!closed) setPhase('save-error');
      }
    };

    const connect = () => {
      if (closed || permanentFailure || socket) return;
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${scheme}://${location.host}/ws?${query}${extra}`;
      const wire = version === 'live' && resume
        ? new WebSocket(url, ['genie.room.v1', `genie.resume.${resume}`])
        : new WebSocket(url + (resume ? `&r=${encodeURIComponent(resume)}` : ''), ['genie.room.v1']);
      socket = wire;
      joined = false;
      wire.onopen = () => {
        if (closed || socket !== wire) return;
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
          joined = true; everJoined = true; retries = 0; disconnectedAt = 0;
          setOnline(true); setRetryStopped(false); setFull(false); setResumeExpired(false);
          if (Number.isInteger(msg.seat) && msg.seat >= 0 && msg.seat <= 1000) latest.current.onRoomSeat?.(msg.seat);
          ids.clear();
          if (!msg.watching) ids.add(msg.id);
          for (const p of msg.players ?? []) ids.add(p.id);
        } else if (!joined) return;
        else if (msg?.t === 'join') ids.add(msg.player?.id);
        else if (msg?.t === 'leave') ids.delete(msg.id);
        if (msg?.t === 'welcome' || msg?.t === 'join' || msg?.t === 'leave') latest.current.onPlayers?.(ids.size);
        post({ type: 'net', msg });
        if (msg?.t === 'welcome') post({ type: 'pause', paused: !!latest.current.paused });
      };
      wire.onclose = (e) => {
        if (closed || socket !== wire) return;
        socket = null; joined = false;
        if (everJoined) post({ type: 'pause', paused: true }); // no disconnected local authority
        setOnline(false);
        latest.current.onPlayers?.(0);
        disconnectedAt ||= Date.now();
        if (e.code === 4000 || e.code === 4004) {
          permanentFailure = true;
          if (e.code === 4000) setFull(true);
          else {
            setResumeExpired(true);
            if (pin !== undefined) void api.game(gameId).then(g => { if (!closed && permanentFailure && g.live !== pin) setReleaseMoved(true); }, () => {});
          }
          return;
        }
        retries++;
        if (Date.now() - disconnectedAt >= ROOM_RECONNECT_MS || retries >= 10) {
          permanentFailure = true; setRetryStopped(true);
          if (pin !== undefined) void api.game(gameId).then((g) => {
            if (!closed && permanentFailure && g.live !== pin) setReleaseMoved(true);
          }, () => {});
          return;
        }
        // A pinned old release may still resume an admitted seat. The server
        // verifies the token and current play gate; never silently use new code.
        retry = window.setTimeout(connect, Math.min(500 * 2 ** (retries - 1), 5000));
      };
    };
    reconnect.current = (fresh = false) => {
      if (closed || socket) return;
      if (fresh) { resume = ''; forgetRoom(scope); }
      permanentFailure = false; retries = 0; disconnectedAt = 0;
      setFull(false); setRetryStopped(false); setResumeExpired(false);
      clearTimeout(retry);
      connect();
    };

    const onNetworkAvailable = () => {
      if (!closed && !socket && !permanentFailure && hello) { clearTimeout(retry); connect(); }
    };
    window.addEventListener('online', onNetworkAvailable);

    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = parseFrameMessage(event.data);
      if (!message) return;
      if (heard) heard = performance.now();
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
      } else if (message.type === 'error') {
        latest.current.onError?.({ message: message.message, stack: message.stack });
      } else if (message.type === 'net') {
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
    const slow = window.setTimeout(() => setPhase((p) => (p === 'loading' ? 'stuck' : p)), 12000);
    const cleanup = () => {
      if (closed) return;
      closed = true;
      dataBridge.close();
      leaveGame(gameId);
      clearInterval(watchdog);
      kept.flush();
      clearTimeout(badgeTimer);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pagehide', pagehide);
      window.removeEventListener('pageshow', pageshow);
      window.removeEventListener('online', onNetworkAvailable);
      window.removeEventListener('genie:leave-room', explicitLeave);
      clearTimeout(slow);
      clearTimeout(retry);
      socket?.close(4003, 'Player left');
    };
    const explicitLeave = (event: Event) => {
      intentionalLeave = true; forgetRoom(scope);
      const wire = socket;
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
  }, [props.genie?.text, props.genie?.mood]);

  return (
    <div className="frame">
      {phase !== 'left' && phase !== 'frozen' && (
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
      {phase === 'loading' && <div className="frame-note">Summoning the world…</div>}
      {(phase === 'stuck' || phase === 'left' || phase === 'frozen' || phase === 'save-error') && (
        <div className="frame-note solid">
          <p>{phase === 'save-error' ? 'Could not load your saved progress. Your save is unchanged.' : phase === 'left' ? 'This game tried to leave its sandbox and was stopped.' : phase === 'frozen' ? 'The game froze and was stopped.' : 'The game has not started.'}</p>
          <button onClick={() => setAttempt((a) => a + 1)}>Try again</button>
        </div>
      )}
      {badge && <div className="frame-badge award">{badge}</div>}
      {releaseMoved ? <div className="frame-note solid"><p>This older release could not reconnect. Your save is still available; session-only state may not transfer to new code.</p><button onClick={()=>{const url=new URL(location.href);url.searchParams.delete('release');location.assign(url.href);}}>Open current release</button><button onClick={()=>{setReleaseMoved(false); reconnect.current();}}>Try old room again</button></div>
        : !online && phase === 'running' && <div className="frame-badge" role="status">
          {full ? <>This room is full. <button onClick={()=>reconnect.current()}>Retry seat</button></>
          : resumeExpired ? <>The reconnect seat expired. <button onClick={()=>reconnect.current(true)}>Join fresh</button></>
          : retryStopped ? <>Connection unavailable. <button onClick={()=>reconnect.current()}>Retry</button></>
          : 'Connecting to room…'}
        </div>}
    </div>
  );
}
