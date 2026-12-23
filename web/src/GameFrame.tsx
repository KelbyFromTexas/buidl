import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { User } from './auth.ts';
import { api } from './api.ts';
import { keeper } from './keeper.ts';
import { askWallet, leaveGame } from './wallet.ts';
import { parseFrameMessage, type Inspection, type Place, type SceneInfo } from './protocol.ts';
import { DraftHandoffFrame } from './DraftHandoffFrame.tsx';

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
  /** What the genie in the world is saying and doing. */
  genie?: { text: string; mood: 'idle' | 'work' | 'happy' | 'sad' };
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
    let retry = 0;
    let retries = 0;
    let queue: string[] = [];
    let windowStart = 0;
    let sent = 0;
    const ids = new Set<string>();
    // a running game reports where you are every second; long silence means it is stuck in a loop
    let heard = 0;
    const watchdog = window.setInterval(() => {
      if (document.hidden) heard &&= performance.now();
      else if (heard && performance.now() - heard > SILENCE_MS) stop.current('frozen');
    }, 1000);
    let resume = ''; // lets the server give this player the same id after a drop
    loads.current = 0;
    setPhase('loading');
    setOnline(true);
    setFull(false);
    setReleaseMoved(false);

    const kept = keeper(gameId, latest.current.player.id);
    let badgeTimer = 0;
    const init = async () => {
      try {
        const { avatar, save } = await kept.load();
        if (closed) return;
        const { player } = latest.current;
        heard = performance.now();
        setPhase('running');
        post({ type: 'init', player: { id: player.id, name: player.name, avatar }, save, at: version === 'draft' ? places.get(gameId) : undefined });
      } catch {
        if (!closed) setPhase('save-error');
      }
    };

    const connect = () => {
      if (closed) return;
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${scheme}://${location.host}/ws?${query}${extra}${resume ? `&r=${resume}` : ''}`);
      socket.onopen = () => {
        if (closed) return;
        setOnline(true);
        // A repeated init makes a running game greet the room again; stale messages are dropped.
        if (retries) void init();
        else for (const wire of queue) socket!.send(wire);
        retries = 0;
        queue = [];
      };
      socket.onmessage = (e) => {
        if (closed || typeof e.data !== 'string') return;
        let msg: any;
        try {
          msg = JSON.parse(e.data);
        } catch {
          return;
        }
        if (msg?.t === 'welcome') {
          // kept here: the game has no use for it
          if (typeof msg.resume === 'string') resume = msg.resume;
          delete msg.resume;
          ids.clear();
          if (!msg.watching) ids.add(msg.id);
          for (const p of msg.players ?? []) ids.add(p.id);
        } else if (msg?.t === 'join') ids.add(msg.player?.id);
        else if (msg?.t === 'leave') ids.delete(msg.id);
        if (msg?.t === 'welcome' || msg?.t === 'join' || msg?.t === 'leave') latest.current.onPlayers?.(ids.size);
        post({ type: 'net', msg });
      };
      socket.onclose = (e) => {
        if (closed) return;
        setOnline(false);
        latest.current.onPlayers?.(0);
        if (e.code === 4000) return setFull(true);
        retries++;
        retry = window.setTimeout(async () => {
          // A numeric release is authorized only while it is current. If it moved, don't
          // reconnect into a different code version while the old iframe is still running.
          if (pin !== undefined) {
            try {
              const game = await api.game(gameId);
              if (closed) return;
              if (game.live !== pin) { setReleaseMoved(true); return; }
            } catch { /* Network/gate failure: don't claim a newer release without evidence. */ }
          }
          connect();
        }, Math.min(1000 * 2 ** retries, 15000));
      };
    };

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
        if (socket?.readyState === WebSocket.OPEN) socket.send(message.wire);
        else if (queue.length < 20) queue.push(message.wire);
        if (!socket) connect();
      }
    };

    window.addEventListener('message', onMessage);
    const slow = window.setTimeout(() => setPhase((p) => (p === 'loading' ? 'stuck' : p)), 12000);
    const cleanup = () => {
      if (closed) return;
      closed = true;
      leaveGame(gameId);
      clearInterval(watchdog);
      kept.flush();
      clearTimeout(badgeTimer);
      window.removeEventListener('message', onMessage);
      clearTimeout(slow);
      clearTimeout(retry);
      socket?.close();
    };
    // Removing just the iframe leaves its reconnect timers, room socket and
    // message listener running. Stop everything when the sandbox is halted.
    stop.current = (why) => { cleanup(); latest.current.onPlayers?.(0); setPhase(why); };
    return cleanup;
  }, [src, extra, attempt]);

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
      {releaseMoved ? <div className="frame-note solid"><p>This release is no longer accepting new connections. Reload to open the currently published game.</p><button onClick={()=>location.reload()}>Reload published game</button></div> : !online && phase === 'running' && <div className="frame-badge">{full ? 'This room is full' : 'Reconnecting…'}</div>}
    </div>
  );
}
