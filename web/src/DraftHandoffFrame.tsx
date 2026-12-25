import { publicDataBridge } from './public-data.ts';
import { gpuFailed, gpuQuery } from './webgpu.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditLink, GameFrameProps, HandoffState } from './GameFrame.tsx';
import { HandoffBuffer, type RoomPacket } from './handoff-buffer.ts';
import { DraftRoomReconnect, type DraftRoomStatus } from './draft-room-reconnect.ts';
import { keeper } from './keeper.ts';
import { askWallet, leaveGame } from './wallet.ts';
import { api, ApiError } from './api.ts';
import { auth } from './auth.ts';
import { forgetRoom, readRoomReceipt, rememberRoom } from './room-session.ts';
import { FullNote, seatWait, type SeatView } from './FullWait.tsx';
import { parseFrameMessage, type Place } from './protocol.ts';
import { AuthoringFrame } from './AuthoringFrame.tsx';

type Props = GameFrameProps & { draftRevision: number; places: Map<string, Place> };
type Phase = 'loading' | 'running' | 'stuck' | 'left' | 'frozen' | 'save-error';
type Want = { revision: number; retry: number };
type Slot = Want & { id: number; src: string; loads: number; ready: boolean; initialized: boolean; prepared: boolean; tweaks?: Record<string, unknown> };
type Pending = { slot: Slot; nonce: string; phase: 'loading' | 'capture' | 'resync' | 'restore' | 'activate'; inbox: HandoffBuffer; timer: number; frozen: boolean; captured?: unknown; sentPackets?: number; wasFocused?: boolean };
type TweakFlight = { slot: Slot; id: string; value: Record<string, unknown>; timer: number };
type Controller = {
  request(want: Want): void;
  load(id: number): void;
  send(message: Record<string, unknown>): void;
  applyTweaks(): void;
};
const LOAD_MS = 20_000, STEP_MS = 5_000, SILENCE_MS = 12_000;
const RATE = 40;
const bytes = new TextEncoder();
const equal = (a: Want, b: Want) => a.revision === b.revision && a.retry === b.retry;
const requested = (p: Props): Want => ({ revision: p.draftRevision, retry: p.handoffRetry ?? 0 });
const newNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join('');

/** One owner of the save keeper, wallet links and draft WebSocket. A candidate
 * is a second renderer only: it has no authority until the restored ack. */
export function DraftHandoffFrame(props: Props) {
  const { gameId, gameOrigin, player, places } = props;
  const latest = useRef(props); latest.current = props;
  const seq = useRef(0);
  const nodes = useRef(new Map<number, HTMLIFrameElement>());
  const owner = useRef<Controller | null>(null);
  const focusAfter = useRef<number | null>(null);
  const [render, setRender] = useState<{ active: number | null; slots: Slot[] }>({ active: null, slots: [] });
  const [phase, setPhase] = useState<Phase>('loading');
  const [roomStatus, setRoomStatus] = useState<DraftRoomStatus>('connecting');
  const retryRoom = useRef<(fresh?: boolean) => void>(() => {});
  const [seat, setSeat] = useState<SeatView>(null); // waiting for a place in a full room
  const trySeat = useRef<() => void>(() => {});
  const [attempt, setAttempt] = useState(0);
  const keptRoom = useRef<DraftRoomReconnect | null>(null); // kept when the same player opens the draft again with WebGL
  const [badge, setBadge] = useState('');
  const [handoff, setHandoff] = useState<HandoffState | null>(null);
  const extra = `${props.room ? '&room=' + encodeURIComponent(props.room) : ''}${props.watch ? '&watch=1' : ''}${props.seat ? '&seat=' + props.seat : ''}`;

  useLayoutEffect(() => {
    let closed = false, active: Slot | null = null, pending: Pending | null = null;
    const dataBridge = publicDataBridge();
    let recoveringGraphics = false, recoveryScheduled = false;
    let desired = requested(latest.current), failed: Want | null = null;
    let socket: WebSocket | null = null, newest: WebSocket | null = null, helloSent = false, hello = '', resume = '';
    const room = keptRoom.current ?? new DraftRoomReconnect();
    keptRoom.current = null;
    let retryTimer = 0, handshakeTimer = 0, resyncTimer = 0, lastResync = -Infinity;
    let everJoined = false, watching = false, toldAway = false; // toldAway: what this socket was last told
    let sent = 0, windowStart = performance.now(), walletPending = 0;
    let heard = 0, badgeTimer = 0, initialTimer = 0;
    let tweakFlight: TweakFlight | null = null, failedTweak: Pick<TweakFlight, 'slot' | 'value'> | null = null;
    const players = new Set<string>();
    // A reload or a closed tab leaves the seat held. The same person takes it back with this receipt.
    // It has its own scope, so it never answers for the published game.
    const scope = JSON.stringify(['draft', gameId, latest.current.room ?? '', latest.current.seat ?? 0, auth.get().user?.id ?? '@anonymous']);
    if (!latest.current.watch) resume = readRoomReceipt(scope)?.token ?? '';
    room.resumeWith(resume);
    const pagehide = () => {
      // A join still on its way has spent the old token and the new one cannot arrive: give that place up.
      if (socket && helloSent && !room.joined) socket.close(4003, 'Player left');
      if (resume && !latest.current.watch && !watching) rememberRoom(scope, resume);
    };
    const pageshow = (event: PageTransitionEvent) => { if (event.persisted) forgetRoom(scope); };
    const wait = seatWait(() => {
      clearTimeout(retryTimer); retryTimer = 0;
      // a place kept too long has run out: whoever waits for a full room takes any place
      if (!room.retry(Date.now())) room.retry(Date.now(), true);
      setRoomStatus(room.status); connect();
    }, setSeat);
    trySeat.current = () => wait.now();
    const kept = keeper(gameId, player.id);
    const windowFor = (slot: Slot) => nodes.current.get(slot.id)?.contentWindow ?? null;
    const post = (slot: Slot, message: object) => {
      const target = windowFor(slot);
      if (!target) return false;
      // Each iframe is opaque and sandboxed. Never send the parent's room
      // resume token, API token or draft access credentials in these messages.
      try { target.postMessage({ genie: 1, ...message }, '*'); return true; } catch { return false; }
    };
    const createSlot = (want: Want): Slot => {
      const key = latest.current.draftKey;
      const query = `g=${encodeURIComponent(gameId)}&v=${want.revision}${key ? '&k=' + encodeURIComponent(key) : ''}`;
      return { ...want, id: ++seq.current, src: `${gameOrigin}/frame?${query}${gpuQuery()}`, loads: 0, ready: false, initialized: false, prepared: false };
    };
    const display = () => setRender({ active: active?.id ?? null, slots: [...(active ? [active] : []), ...(pending ? [pending.slot] : [])] });
    const announce = (status: HandoffState['status'], wanted = desired.revision, error?: string) => {
      const s: HandoffState = { status, revision: active?.prepared ? active.revision : 0, requested: wanted, ...(error ? { error } : {}) };
      setHandoff(s);
      latest.current.onHandoffState?.(s);
    };
    const frozen = () => !!pending?.frozen || recoveringGraphics;
    const restartGraphics = () => {
      // A device failure must not abandon a wallet question whose result belongs to
      // this active frame. While it settles, suppress new privileged callbacks.
      if (closed || !recoveringGraphics || recoveryScheduled || walletPending) return;
      recoveryScheduled = true;
      if (room.joined) { room.disconnected(1006, Date.now()); keptRoom.current = room; }
      else if (everJoined && !watching) keptRoom.current = room;
      setAttempt(n => n + 1);
    };
    const sendActive = (message: Record<string, unknown>) => {
      if (closed || !active || !active.initialized || frozen()) return;
      post(active, message.type === 'pause' ? { ...message, paused: room.paused(!!message.paused) } : message);
    };
    const failTweak = (flight: TweakFlight, reason: string) => {
      if (tweakFlight !== flight) return;
      clearTimeout(flight.timer); tweakFlight = null;
      if (active === flight.slot && equal(active, desired) && latest.current.tweaks === flight.value) {
        failedTweak = { slot: flight.slot, value: flight.value };
        announce('failed', desired.revision, reason);
      }
      applyTweaks(); maybeCapture();
    };
    const applyTweaks = () => {
      const tweaks = latest.current.tweaks;
      if (closed || !active?.prepared || frozen() || !equal(active, desired) || !tweaks || active.tweaks === tweaks || tweakFlight || (failedTweak?.slot === active && failedTweak.value === tweaks)) return;
      const flight: TweakFlight = { slot: active, value: tweaks, id: newNonce(), timer: 0 };
      tweakFlight = flight;
      flight.timer = window.setTimeout(() => failTweak(flight, 'The running draft did not acknowledge its settings update.'), STEP_MS);
      if (!post(active, { type: 'tweaks', id: flight.id, tweaks })) failTweak(flight, 'The settings target frame was removed.');
    };
    const syncProps = () => {
      sendActive({ type: 'pause', paused: !!latest.current.paused });
      sendActive({ type: 'graphics-quality', quality: latest.current.graphicsQuality ?? 'auto' });
      if (latest.current.genie) sendActive({ type: 'genie', ...latest.current.genie });
      // Draft authoring uses a separate renderer, never the active room.
      sendActive({ type: 'inspect', on: !!latest.current.onInspect });
      applyTweaks();
    };
    const initSlot = async (slot: Slot, staged: boolean) => {
      try {
        const loaded = await kept.load();
        if (closed || (staged ? pending?.slot !== slot : active !== slot)) return;
        slot.initialized = true;
        if (!staged) heard = performance.now();
        const p = latest.current.player;
        if (!post(slot, { type: 'init', player: { id: p.id, name: p.name, avatar: loaded.avatar }, save: loaded.save, graphicsQuality: latest.current.graphicsQuality ?? 'auto',
          ...(staged ? { staged: true } : { at: places.get(gameId) }) })) throw new Error('Draft frame was removed');
        if (!staged) syncProps();
      } catch (e) {
        if (closed) return;
        if (staged && pending?.slot === slot) abort('Could not load the saved progress for this update.');
        else if (!staged && active === slot) { setPhase('save-error'); announce('failed', desired.revision, 'Could not load saved progress.'); }
      }
    };
    const resetTimer = (h: Pending, ms: number, message: string) => {
      clearTimeout(h.timer);
      h.timer = window.setTimeout(() => { if (!closed && pending === h) abort(message); }, ms);
    };
    function abort(reason: string, silent = false) {
      const h = pending;
      if (!h) return;
      pending = null; // invalidate stale frame acknowledgements before resuming
      clearTimeout(h.timer); clearTimeout(resyncTimer); resyncTimer = 0;
      if (active && h.frozen) {
        post(active, { type: 'handoff-resume', id: h.nonce, paused: room.paused(!!latest.current.paused) });
        for (const msg of h.inbox.rollbackPackets()) post(active, { type: 'net', msg });
        heard = performance.now();
        syncProps();
      }
      display();
      if (!silent) {
        failed = { revision: h.slot.revision, retry: h.slot.retry };
        announce('failed', h.slot.revision, reason);
      }
    }
    const maybeCapture = () => {
      const h = pending;
      if (closed || recoveringGraphics || !h || h.phase !== 'loading' || !h.slot.prepared || !active?.prepared || walletPending || dataBridge.pending || tweakFlight || !room.joined || socket?.readyState !== WebSocket.OPEN) return;
      h.phase = 'capture';
      h.wasFocused = document.activeElement === nodes.current.get(active.id);
      h.frozen = true; // start buffering before the old frame receives capture
      resetTimer(h, STEP_MS, 'The running draft did not provide its continuity state.');
      if (!post(active, { type: 'handoff-capture', id: h.nonce })) abort('The running draft was removed before capture.');
    };
    const stage = () => {
      // Behind a full room an update may load and wait; it takes over only once there is a place (maybeCapture).
      if (closed || recoveringGraphics || (!room.joined && !wait.waiting) || !active?.prepared || pending || equal(active, desired) || (failed && equal(failed, desired))) return;
      const nonce = newNonce();
      const h: Pending = { slot: createSlot(desired), nonce, phase: 'loading', inbox: new HandoffBuffer(), timer: 0, frozen: false };
      pending = h;
      display(); announce('preparing', h.slot.revision);
      resetTimer(h, LOAD_MS, 'The new draft did not prepare in time. The previous draft is unchanged.');
    };
    const request = (want: Want) => {
      if (closed) return;
      const changed = !equal(desired, want);
      desired = want;
      if (changed) {
        failed = null;
        if (pending && !equal(pending.slot, want)) abort('A newer draft was requested.', true);
        if (active?.prepared && equal(active, want)) announce('running', want.revision);
        else if (active && !active.prepared) announce('preparing', want.revision);
      }
      stage();
    };

    const socketSend = (wire: string, t: string) => {
      if (socket?.readyState !== WebSocket.OPEN || !room.canRelay(t)) return false;
      if (t === 'hello') {
        if (room.joined || helloSent) return true; // only one hello per connection, never per renderer
      }
      try { socket.send(wire); if (t === 'hello') helloSent = true; return true; } catch { return false; }
    };
    const roomPacket = (msg: RoomPacket) => {
      if (msg.t === 'welcome') {
        players.clear();
        if (!msg.watching && typeof msg.id === 'string') players.add(msg.id);
        for (const p of Array.isArray(msg.players) ? msg.players : []) if (typeof p?.id === 'string') players.add(p.id);
      } else if (msg.t === 'join') {
        const p = msg.player as { id?: unknown } | undefined;
        if (typeof p?.id === 'string') players.add(p.id);
      } else if (msg.t === 'leave' && typeof msg.id === 'string') players.delete(msg.id);
      if (['welcome','join','leave'].includes(msg.t)) latest.current.onPlayers?.(players.size);
    };
    function connect() {
      if (closed || socket || !hello) return;
      if (!room.canConnect(Date.now())) { setRoomStatus(room.status); return; }
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const key = latest.current.draftKey;
      const query = `g=${encodeURIComponent(gameId)}&v=draft${key ? '&k=' + encodeURIComponent(key) : ''}`;
      let wire: WebSocket;
      try { wire = new WebSocket(`${scheme}://${location.host}/ws?${query}${extra}`, room.protocols(!!latest.current.watch)); }
      catch { disconnected(1006); return; }
      socket = newest = wire; helloSent = false; toldAway = false;
      let opened = false;
      clearTimeout(handshakeTimer);
      // A browser/proxy may leave a socket CONNECTING or OPEN without a welcome.
      // Bound both phases and detach handlers from a stale connection.
      handshakeTimer = window.setTimeout(() => {
        if (closed || socket !== wire || room.joined) return;
        socket = null; helloSent = false;
        try { wire.close(); } catch { /* stale socket cannot rejoin this preview */ }
        disconnected(1006);
      }, room.handshakeTimeout(Date.now()));
      wire.onopen = () => {
        if (closed || socket !== wire) return;
        opened = true;
        // Send only the last known hello. Do not reload the keeper, reset
        // retry state, or transfer queued events until a verified welcome.
        socketSend(hello, 'hello');
      };
      wire.onmessage = (e) => {
        if (closed || socket !== wire || typeof e.data !== 'string') return;
        let packet: RoomPacket;
        try {
          const raw = JSON.parse(e.data);
          if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.t !== 'string') return;
          packet = raw;
        } catch { return; }
        if (packet.t === 'welcome') {
          const token = packet.resume;
          delete packet.resume;
          if (Object.hasOwn(packet, 'handoff')) {
            // A resync response belongs to the candidate that asked for it.
            // Late/duplicate/nonmatching responses never reset the old room.
            const h = pending;
            if (!room.joined || !h || h.phase !== 'resync' || packet.handoff !== h.nonce) return;
            roomPacket(packet); h.inbox.markWelcome(); h.phase = 'restore';
            resetTimer(h, STEP_MS, 'The new draft could not restore continuity state.');
            if (!post(h.slot, { type: 'net', msg: packet }) ||
                !post(h.slot, { type: 'handoff-restore', id: h.nonce, state: h.captured })) abort('The new draft was removed during restoration.');
            return;
          }
          clearTimeout(handshakeTimer); handshakeTimer = 0;
          resume = typeof token === 'string' ? token : '';
          room.welcome(token); setRoomStatus(room.status);
          everJoined = true; watching = !!packet.watching;
          if (!watching) forgetRoom(scope); // written again only when the page is left
          wait.end();
        } else if (!room.joined) return;
        roomPacket(packet);
        if (pending?.frozen) {
          if (!pending.inbox.add(packet, bytes.encode(e.data).length)) {
            abort('Too much room traffic during this update; the old draft resumed.');
            if (active) post(active, { type: 'net', msg: packet });
          }
        } else if (active) post(active, { type: 'net', msg: packet });
        if (packet.t === 'welcome') { syncProps(); tellAway(); stage(); maybeCapture(); }
      };
      wire.onclose = (e) => {
        if (closed || socket !== wire) return;
        socket = null; helloSent = false;
        if (wait.waiting && !opened && e.code === 1006) turnedAway(wire);
        else disconnected(e.code);
      };
    }
    function disconnected(code: number) {
      clearTimeout(handshakeTimer); handshakeTimer = 0;
      const was = room.joined;
      const delay = room.disconnected(code, Date.now());
      // An update that is still loading behind a full room has lost nothing: it waits for the room too.
      if (pending && (was || pending.frozen)) abort('The room connection dropped during this update. The previous draft was kept.');
      sendActive({ type: 'pause', paused: true }); // no disconnected local authority
      players.clear(); latest.current.onPlayers?.(0);
      clearTimeout(retryTimer); retryTimer = 0;
      if (code === 4000) { wait.full(); stage(); }
      else if (code === 4004 && !everJoined) {
        // The place kept over a reload is gone. The reload already started the game afresh, so there is nothing to ask.
        resume = ''; forgetRoom(scope); wait.pause();
        room.retry(Date.now(), true); connect();
      } else {
        wait.pause();
        if (delay !== null) retryTimer = window.setTimeout(() => { retryTimer = 0; connect(); }, delay);
      }
      setRoomStatus(room.status);
    }
    // A try that never opened: refused at the handshake (too many requests, say), or nobody there.
    function turnedAway(wire: WebSocket) {
      clearTimeout(handshakeTimer); handshakeTimer = 0;
      const answered = (there: boolean) => {
        if (closed || socket || newest !== wire || !wait.waiting) return;
        if (there) { room.disconnected(4000, Date.now()); wait.full(true); setRoomStatus(room.status); }
        else disconnected(1006);
      };
      void api.game(gameId).then(() => answered(true), (e) => answered(e instanceof ApiError && e.status === 429));
    }
    // A hidden page stops running the game, so the room is told and another player can run the shared world.
    // Sent from inside the event itself: phones freeze the page straight after it.
    const tellAway = () => {
      if (closed || !room.joined || watching || socket?.readyState !== WebSocket.OPEN || document.hidden === toldAway) return;
      if (socketSend(JSON.stringify({ t: 'away', on: document.hidden }), 'away')) toldAway = document.hidden;
    };
    const relay = (message: { wire: string; t: string }) => {
      if (message.t === 'resync' || message.t === 'away' || !room.canRelay(message.t)) return; // reserved for the parent, or stale before welcome
      const now = performance.now();
      if (now - windowStart > 1000) { windowStart = now; sent = 0; }
      if (++sent > RATE) return;
      if (message.t === 'hello') hello = message.wire;
      if (socket?.readyState === WebSocket.OPEN) socketSend(message.wire, message.t);
      else if (message.t === 'hello' && !socket && !retryTimer) connect();
    };
    const resync = (h: Pending) => {
      if (closed || pending !== h || h.phase !== 'resync') return;
      if (!room.joined || socket?.readyState !== WebSocket.OPEN) { abort('The room is no longer connected.'); return; }
      const wait = Math.max(0, 260 - (performance.now() - lastResync));
      if (wait > 0) { resyncTimer = window.setTimeout(() => resync(h), wait); return; }
      lastResync = performance.now();
      if (!socketSend(JSON.stringify({ t: 'resync', nonce: h.nonce }), 'resync')) abort('The room could not provide a fresh continuity snapshot.');
    };
    const activate = (h: Pending) => {
      if (closed || pending !== h || h.phase !== 'restore' || !active?.prepared || !room.joined || socket?.readyState !== WebSocket.OPEN) {
        if (pending === h) abort('The room changed before the new draft could take over.');
        return;
      }
      // Queue all packets after restored, but before activation; the staged
      // engine drains them only once it becomes active, with genuine effects.
      const packets = h.inbox.candidatePackets();
      for (const msg of packets) if (!post(h.slot, { type: 'net', msg })) { abort('Candidate disappeared during transfer.'); return; }
      h.sentPackets = packets.length;
      h.phase = 'activate';
      resetTimer(h, STEP_MS, 'The new draft could not activate. The previous draft resumed.');
      if (!post(h.slot, { type: 'handoff-activate', id: h.nonce, paused: !!latest.current.paused })) abort('The new draft disappeared before activation.');
      // Old is still visible and still owns the socket until activation ack.
    };
    const promote = (h: Pending) => {
      if (closed || pending !== h || h.phase !== 'activate' || !active?.prepared || !room.joined || socket?.readyState !== WebSocket.OPEN) {
        if (pending === h) abort('The room changed before activation was acknowledged.');
        return;
      }
      const next = h.slot, old = active;
      // Packets arriving while the candidate activated were not posted yet.
      // Its synchronous activation ack precedes any game-side callbacks, so
      // they will find the new active source once this task returns.
      for (const msg of h.inbox.candidatePackets().slice(h.sentPackets ?? 0)) {
        if (!post(next, { type: 'net', msg })) { abort('Candidate disappeared after activation.'); return; }
      }
      if (document.activeElement === nodes.current.get(old.id) || (h.wasFocused && document.activeElement === document.body)) focusAfter.current = next.id;
      active = next; pending = null; failedTweak = null;
      clearTimeout(h.timer); clearTimeout(resyncTimer); resyncTimer = 0;
      failed = null;
      heard = performance.now();
      setBadge(''); clearTimeout(badgeTimer);
      display(); setPhase('running'); announce('running', next.revision); syncProps();
      stage();
    };

    const listen = (event: MessageEvent) => {
      if (closed || !active || !event.source) return;
      const h = pending;
      const candidate = h && event.source === windowFor(h.slot);
      if (!candidate && event.source !== windowFor(active)) return;
      const message = parseFrameMessage(event.data);
      if (!message) return;
      if (candidate && h) {
        // The staged frame is not allowed to send, save, award, inspect,
        // edit, summon, transact, or send any other game-owned callback.
        if (message.type === 'ready' && !h.slot.ready) {
          h.slot.ready = true; void initSlot(h.slot, true);
        } else if (message.type === 'prepared' && h.slot.initialized && h.phase === 'loading' && !h.slot.prepared) {
          h.slot.prepared = true;
          // Drawn and ready, with no room to take over yet (it is full): no time limit until there is one.
          if (!room.joined) clearTimeout(h.timer);
          maybeCapture();
        } else if (message.type === 'handoff-restored' && h.phase === 'restore' && message.id === h.nonce) {
          activate(h);
        } else if (message.type === 'handoff-activated' && h.phase === 'activate' && message.id === h.nonce) {
          promote(h);
        } else if (message.type === 'graphics-lost') {
          if (h.slot.src.includes('&gpu=1')) gpuFailed();
          abort('The new draft graphics device failed; the previous draft was kept.');
        } else if (message.type === 'error') abort('New draft error: ' + message.message);
        else if (message.type === 'handoff-failed' && message.id === h.nonce) abort(message.message);
        return;
      }

      const slot = active;
      heard = performance.now();
      if (recoveringGraphics && (message.type === 'ready' || message.type === 'prepared')) return;
      if (message.type === 'ready') {
        if (!slot.ready) { slot.ready = true; void initSlot(slot, false); }
        return;
      }
      if (message.type === 'prepared') {
        if (!slot.initialized || slot.prepared) return;
        slot.prepared = true;
        clearTimeout(initialTimer);
        setPhase('running'); announce('running', slot.revision); syncProps(); stage(); return;
      }
      if (message.type === 'handoff-state') {
        if (!h || h.phase !== 'capture' || message.id !== h.nonce) return;
        h.captured = message.state; h.phase = 'resync';
        resetTimer(h, STEP_MS, 'The room did not acknowledge the continuity resync.');
        resync(h); return;
      }
      if (message.type === 'handoff-failed') {
        if (tweakFlight?.slot === slot && tweakFlight.id === message.id) failTweak(tweakFlight, message.message);
        else if (h && h.frozen && message.id === h.nonce) abort(message.message);
        return;
      }
      if (message.type === 'tweaks-applied') {
        const flight = tweakFlight;
        if (!flight || flight.slot !== slot || flight.id !== message.id) return;
        clearTimeout(flight.timer); tweakFlight = null; slot.tweaks = flight.value;
        if (equal(slot, desired) && latest.current.tweaks === flight.value) latest.current.onTweaksApplied?.(flight.value);
        applyTweaks(); maybeCapture(); return;
      }
      if (message.type === 'handoff-restored' || message.type === 'handoff-activated') return;
      if (message.type === 'graphics-lost') {
        if (recoveringGraphics) return;
        if (!slot.src.includes('&gpu=1')) return stop('frozen', 'The graphics card stopped and did not come back.');
        recoveringGraphics = true;
        gpuFailed();
        abort('The graphics card stopped during the draft update.', true);
        dataBridge.close();
        restartGraphics();
        return;
      }
      if (message.type === 'error') {
        if (h?.frozen) abort('The running draft could not be captured: ' + message.message);
        latest.current.onError?.({ message: message.message, stack: message.stack });
        if (!slot.prepared) { setPhase('stuck'); announce('failed', desired.revision, message.message); }
        return;
      }
      // Freeze side effects as soon as the capture starts, irrespective of
      // untrusted script messages already queued to the parent.
      if (frozen()) {
        // A wallet question already in the old frame's message queue cannot
        // open a modal now; resolve it only in its original renderer.
        if (message.type === 'public-data') post(slot, { type: 'public-data', id: message.id, answer: { ok: false, error: 'unavailable' } });
        if (message.type === 'wallet') post(slot, { type: 'wallet', id: message.id, answer: { ok: false, error: 'Draft handoff in progress; try again.' } });
        return;
      }

      if (message.type === 'where') places.set(gameId, message.at);
      else if (message.type === 'inspect') latest.current.onInspect?.(message.data);
      else if (message.type === 'save') kept.save(message.data);
      else if (message.type === 'award') {
        if (kept.award(message.id, message.title)) {
          setBadge('Achievement: ' + message.title);
          clearTimeout(badgeTimer); badgeTimer = window.setTimeout(() => setBadge(''), 4000);
        }
      } else if (message.type === 'public-data') {
        if (!slot.initialized) return;
        // A prepared successor cannot be starved indefinitely by fresh data polls.
        // Existing requests settle before capture; new ones get a recoverable answer.
        if (h?.slot.prepared) { post(slot, {type:'public-data', id:message.id, answer:{ok:false,error:'unavailable'}}); return; }
        const result = dataBridge.request({game: gameId, version: slot.revision}, message);
        if (result) void result.then(answer => { if (!closed && active === slot && !frozen()) post(slot, {type:'public-data', id:message.id, answer}); }).finally(maybeCapture);
      } else if (message.type === 'wallet') {
        // A pending wallet request cannot outlive this renderer's authority.
        walletPending++;
        void askWallet(gameId, message.ask).then(
          (answer) => { if (!closed && active === slot) post(slot, { type: 'wallet', id: message.id, answer }); },
          () => { if (!closed && active === slot) post(slot, { type: 'wallet', id: message.id, answer: { ok: false, error: 'Wallet request failed' } }); },
        ).finally(() => { walletPending--; if (recoveringGraphics) restartGraphics(); else maybeCapture(); });
      } else if (message.type === 'summon') latest.current.onSummon?.();
      else if (message.type === 'net') relay(message);
    };
    const release = () => {
      if (closed) return;
      closed = true;
      dataBridge.close();
      wait.close();
      clearTimeout(initialTimer); clearTimeout(retryTimer); clearTimeout(handshakeTimer); clearTimeout(resyncTimer);
      if (pending) clearTimeout(pending.timer);
      if (tweakFlight) clearTimeout(tweakFlight.timer);
      clearInterval(watchdog); clearTimeout(badgeTimer);
      window.removeEventListener('message', listen);
      document.removeEventListener('visibilitychange', tellAway);
      window.removeEventListener('pagehide', pagehide); window.removeEventListener('pageshow', pageshow);
      // Leaving on purpose: the server frees the place now and does not hold it for a return.
      // Not when the same player opens the draft again with WebGL in a moment.
      const wire = socket; socket = null;
      if (keptRoom.current) wire?.close(); else wire?.close(4003, 'Player left');
      leaveGame(gameId); kept.flush();
      pending = null; active = null; owner.current = null; focusAfter.current = null; retryRoom.current = () => {};
    };
    const stop = (why: 'left' | 'frozen', reason: string) => {
      release(); display(); setPhase(why);
      latest.current.onPlayers?.(0); announce('failed', desired.revision, reason);
    };
    const handleLoad = (id: number) => {
      if (closed) return;
      const h = pending;
      const slot = active?.id === id ? active : h?.slot.id === id ? h.slot : null;
      if (!slot || ++slot.loads <= 1) return;
      if (slot === active) stop('left', 'The running draft tried to leave its sandbox.');
      else abort('The new draft tried to leave its sandbox.');
    };
    const watchdog = window.setInterval(() => {
      if (!active?.prepared || frozen()) return;
      if (document.hidden) heard = performance.now();
      else if (heard && performance.now() - heard > SILENCE_MS) stop('frozen', 'The running draft stopped responding.');
    }, 1000);

    owner.current = { request, load: handleLoad, send: sendActive, applyTweaks };
    active = createSlot(desired);
    retryRoom.current = (fresh = false) => {
      if (closed || socket) return;
      if (!room.retry(Date.now(), fresh)) { setRoomStatus(room.status); return; }
      clearTimeout(retryTimer); retryTimer = 0;
      setRoomStatus(room.status); connect();
    };
    setPhase('loading'); setRoomStatus(room.status); setBadge('');
    window.addEventListener('message', listen); display(); announce('preparing');
    document.addEventListener('visibilitychange', tellAway);
    window.addEventListener('pagehide', pagehide); window.addEventListener('pageshow', pageshow);
    initialTimer = window.setTimeout(() => {
      if (!closed && active && !active.prepared) { setPhase('stuck'); announce('failed', desired.revision, 'The draft has not drawn a successful frame yet.'); }
    }, LOAD_MS);
    return release;
  }, [gameId, gameOrigin, player.id, extra, attempt, places]);

  useLayoutEffect(() => {
    if (focusAfter.current === render.active && render.active !== null) {
      focusAfter.current = null;
      // Pointer lock itself requires a fresh user gesture; keyboard focus can
      // follow the game, provided the user has not focused another control.
      if (document.activeElement === document.body) nodes.current.get(render.active)?.focus({ preventScroll: true });
    }
  }, [render.active]);

  useEffect(() => owner.current?.request(requested(latest.current)), [props.draftRevision, props.handoffRetry, props.draftKey]);
  useEffect(() => owner.current?.applyTweaks(), [props.tweaks]);
  useEffect(() => owner.current?.send({ type: 'graphics-quality', quality: props.graphicsQuality ?? 'auto' }), [props.graphicsQuality]);
  useEffect(() => { if (props.edit) owner.current?.send({ type: 'release-input' }); }, [props.edit]);
  const inspecting = !!props.onInspect;
  useEffect(() => owner.current?.send({ type: 'inspect', on: inspecting }), [inspecting]);
  useEffect(() => owner.current?.send({ type: 'pause', paused: !!props.paused }), [props.paused]);
  useEffect(() => { if (props.genie) owner.current?.send({ type: 'genie', ...props.genie }); }, [props.genie?.text, props.genie?.mood, props.genie?.foot]);

  // Once open, the editor keeps its one frame (and so its camera and selection) while its saves swap the
  // game behind it. It opens only on a single running draft, and closes when the studio or the game does.
  const editing = useRef<{ link: EditLink; src: string } | null>(null);
  if (editing.current && (editing.current.link !== props.edit || phase !== 'running')) editing.current = null;
  if (!editing.current && props.edit && phase === 'running' && render.slots.length === 1 && handoff?.status !== 'preparing') {
    const src = render.slots.find(s => s.id === render.active)?.src;
    if (src) editing.current = { link: props.edit, src };
  }
  const editSource = editing.current?.src;
  return (
    <div className="frame">
      {render.slots.map((slot) => {
        const isActive = slot.id === render.active;
        return <iframe key={slot.id} data-game-frame={isActive ? 'active' : 'candidate'} data-revision={slot.revision}
          ref={(node) => { if (node) nodes.current.set(slot.id, node); else nodes.current.delete(slot.id); }}
          src={slot.src} title={isActive ? 'Game' : 'Preparing draft'} sandbox="allow-scripts allow-pointer-lock"
          allow="autoplay; gamepad" referrerPolicy="no-referrer" tabIndex={isActive && !editSource ? 0 : -1}
          aria-hidden={!isActive || !!editSource} inert={!isActive || !!editSource}
          style={{ zIndex: isActive ? 1 : 0, opacity: isActive ? 1 : 0.01, pointerEvents: isActive && !editSource ? 'auto' : 'none' }}
          onLoad={() => owner.current?.load(slot.id)} />;
      })}
      {editSource && props.edit && <AuthoringFrame src={editSource} link={props.edit} graphicsQuality={props.graphicsQuality} />}
      {phase === 'loading' && <div className="frame-note" style={{ zIndex: 2 }}>Summoning the world…</div>}
      {(phase === 'stuck' || phase === 'left' || phase === 'frozen' || phase === 'save-error') && (
        <div className="frame-note solid" style={{ zIndex: 3 }}>
          <p>{phase === 'save-error' ? 'Could not load your saved progress. Your save is unchanged.' : phase === 'left' ? 'This game tried to leave its sandbox and was stopped.' : phase === 'frozen' ? 'The game froze and was stopped.' : 'The game has not started.'}</p>
          <button onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      {badge && <div className="frame-badge award" style={{ zIndex: 2 }}>{badge}</div>}
      {(roomStatus !== 'connected' || seat) && phase === 'running' && <div className={seat ? 'frame-badge room-full' : 'frame-badge'} role={seat ? undefined : 'status'} style={{ zIndex: 2 }}>
        {seat ? <FullNote view={seat} watch={props.watch} onNow={() => trySeat.current()} /> :
          roomStatus === 'expired' ? <>Reconnect seat expired. Your local save is unchanged; session state may not transfer. <button onClick={() => retryRoom.current(true)}>Join fresh</button></> :
          roomStatus === 'unavailable' ? <>Connection unavailable. <button onClick={() => retryRoom.current()}>Retry connection</button></> :
          'Reconnecting… preview paused'}
      </div>}
      {handoff?.revision && handoff.status !== 'running' && phase === 'running' ? (
        <div className="frame-badge handoff" role="status" title={handoff.error} style={{ zIndex: 2, left: 'auto', right: 8, maxWidth: '80%' }}>
          {handoff.status === 'preparing' ? `Preparing v${handoff.requested}…` : `Update failed · still on v${handoff.revision}`}
        </div>
      ) : null}
    </div>
  );
}
