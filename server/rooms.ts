// WebSocket rooms. The server relays, it never runs game code. Each game version has public rooms, filled
// one after another, and private rooms for people who share a code. Spectators listen only.
import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import { isId, withLock } from './files.ts';
import { parseVersion } from './frame.ts';
import { clientIp } from './limits.ts';
import { hostingOf } from './hosting.ts';
import { cleanAvatar, loadWorld, storeWorld } from './players.ts';
import { cleanText, getGame, resolveVersion } from './store.ts';
import { createTypedRelay } from '../engine/typed-fields.js';
import { OBSERVE_EVERY_MS, roomObservation } from '../engine/room-observation.js';
import { createCompetitive, createReceiptSigner } from './competitive.ts';
import { createRoomBudget, ROOM_WINDOW_MS } from './room-budget.ts';

export const MAX_MESSAGE = 8 * 1024;
export const RATE = 40; // messages per second per socket
export const ROOM_CAP = 24;
const MAX_SOCKETS = 1000;
export const SOCKETS_PER_IP = 16;
export const SOCKETS_PER_IP_PER_ROOM = 6; // a household, but never a whole room
const IDLE_MS = 10 * 60_000; // connected, answering pings, saying nothing
const MAX_BUFFERED = 1024 * 1024;
export const WATCH_CAP = 24;
const RESUME_MS = 30_000; // how long a dropped player keeps their id
const MAX_SESSIONS = 5000;
const CODE = /^[a-z0-9]{4,12}$/;
const HANDOFF_NONCE = /^[A-Za-z0-9_-]{1,64}$/;
const RESYNC_MS = 250; // full room snapshots are larger than ordinary state messages
const AWAY_WAIT_MS = 3_000; // how long a newcomer waits for an away host to hand over the things in the world

/** `away`: their page is hidden. `wait`: runs while they are too new to take over from an away host. */
type Player = { ws: WebSocket; id: string; name: string; avatar: object; state: unknown; away: boolean; wait?: ReturnType<typeof setTimeout> };
/** `host`: the player who runs the shared world, or '' in a room without players. */
type Room = { sockets: Set<WebSocket>; watchers: Set<WebSocket>; players: Map<string, Player>; host: string; reserved: Set<string>; shared: unknown; kept: unknown; typed: ReturnType<typeof createTypedRelay>; budget: ReturnType<typeof createRoomBudget>; competitive?: ReturnType<typeof createCompetitive> };
/** Where a room's kept world lives, and what was there when this player arrived. */
type World = { game: string; key: string; revision: number | 'draft'; kept: unknown };
type Session = { base: string; key: string; id: string; expires: number; state: unknown; timer?: ReturnType<typeof setTimeout> };
type Want = { resume: string | null; watch: boolean; seat: number; cap: number; resumeOnly: boolean; retainSeat: boolean; managed?: boolean };
/** Traffic for one game since the server started. */
export type Stats = { messages: number; bytes: number; peak: number; since: number };

export function createRooms(o: {
  allowedOrigins: Set<string>; helloTimeoutMs?: number; idleTimeoutMs?: number; resumeTimeoutMs?: number;
  socketsPerIp?: number; socketsPerIpPerRoom?: number; trustProxy?: boolean;
  competitiveGames?: ReadonlySet<string>; competitiveReceiptSecret?: string;
  checkDraftKey(gameId: string, key: string | null): boolean;
  mayPlay(gameId: string, key: string | null): Promise<boolean>;
  /** Operator-only dedicated relay admission. Not a replacement for existing game authorization. */
  managedAdmission?(req: IncomingMessage, game: string, revision: number): Promise<{ worldKey: string; cap: number; release(): void } | null>;
}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE, perMessageDeflate: false });
  const rooms = new Map<string, Room>();
  const socketRooms = new WeakMap<WebSocket, Room>();
  const receiptSigner = createReceiptSigner(o.competitiveReceiptSecret);
  const budgetStatuses = new WeakMap<Room,string>();
  const budgetAlerts: {at:number;gameId:string;revision:number|'draft';seat:number|null;private:boolean;status:string;reasons:string[]}[]=[];
  const budgetTimer=setInterval(()=>sampleBudgets(),ROOM_WINDOW_MS);
  budgetTimer.unref();
  const sessions = new Map<string, Session>(); // resume token -> who it was
  const pendingResumes = new Set<string>();
  let pending = 0;
  let closing = false;
  const alive = new WeakSet<WebSocket>();
  const open = new Map<string, number>(); // sockets per address, and per address and room
  const traffic = new Map<string, Stats>(); // game id -> what it has used
  const statsOf = (game: string) => {
    let s = traffic.get(game);
    if (!s) traffic.set(game, (s = { messages: 0, bytes: 0, peak: 0, since: Date.now() }));
    return s;
  };
  const online = (game: string) => [...rooms].reduce((n, [key, room]) => n + (key.startsWith(`${game}:`) && !key.startsWith(`${game}:draft`) ? room.players.size : 0), 0);
  const count = (key: string) => open.get(key) ?? 0;
  const add = (key: string, by: number) => {
    const n = count(key) + by;
    if (n > 0) open.set(key, n);
    else open.delete(key);
  };

  function retireRoom(key: string, room: Room) {
    if (!room.sockets.size && !room.watchers.size && !room.reserved.size && rooms.get(key) === room) { room.competitive?.close(); rooms.delete(key); }
  }
  function releaseSession(token: string) {
    const session = sessions.get(token);
    if (!session) return;
    clearTimeout(session.timer);
    sessions.delete(token);
    const room = rooms.get(session.key);
    if (room) { room.reserved.delete(token); retireRoom(session.key, room); }
  }
  function occupied(key: string): number {
    const room = rooms.get(key);
    if (!room) return 0;
    for (const token of room.reserved) {
      const session = sessions.get(token);
      if (!session || session.expires <= Date.now()) { room.reserved.delete(token); releaseSession(token); }
    }
    return room.sockets.size + room.reserved.size;
  }
  const heartbeat = setInterval(() => {
    for (const [token, s] of sessions) if (s.expires <= Date.now()) releaseSession(token);
    for (const ws of wss.clients) {
      if (!alive.has(ws)) { ws.terminate(); continue; }
      alive.delete(ws);
      ws.ping();
    }
  }, 30_000);
  heartbeat.unref();

  function send(ws: WebSocket, text: string, bytes?: number): void {
    if (ws.readyState !== ws.OPEN) return;
    const budget=socketRooms.get(ws)?.budget;
    if (ws.bufferedAmount > MAX_BUFFERED) { budget?.record({backpressure:1}); ws.terminate(); }
    else { budget?.record({sent:1,sentBytes:bytes??Buffer.byteLength(text)}); ws.send(text); }
  }
  function broadcast(room: Room, msg: unknown, except?: string): void {
    const text = JSON.stringify(msg), bytes=Buffer.byteLength(text);
    for (const p of room.players.values()) if (p.id !== except) send(p.ws, text, bytes);
    for (const ws of room.watchers) send(ws, text, bytes);
  }
  function endWait(player: Player): void {
    clearTimeout(player.wait);
    player.wait = undefined;
  }
  /** The host stays while they are here and looking. Otherwise the earliest player who is looking takes over;
   * a hidden page stops running the game. Map keeps insertion order, so "earliest" is the first found. */
  function elect(room: Room): void {
    const current = room.players.get(room.host);
    const players = [...room.players.values()];
    if (!current?.away) players.forEach(endWait); // the host is back or gone: nobody has to wait any more
    if (current && !current.away) return;
    // With everyone away an away host stays; a host who left is still replaced.
    const next = players.find((p) => !p.away && !p.wait) ?? current ?? players[0];
    const id = next?.id ?? '';
    if (id === room.host) return;
    room.host = id;
    room.typed.reset(); // revisions belong to one current host epoch
    players.forEach(endWait);
    broadcast(room, { t: 'host', hostId: id });
  }

  /** A dropped player goes back where they were; others fill the busiest public room that has space. */
  function place(base: string, isPublic: boolean, want: Want, back: Session | undefined): string {
    if (back) return back.key;
    if (!isPublic) return base;
    // a room picked from the lobby: that one, or "full"
    if (want.seat) return want.seat === 1 ? base : `${base}#${want.seat - 1}`;
    const size = occupied;
    let best = '';
    let free = '';
    for (let i = 0; i < Math.min(MAX_SOCKETS, MAX_SOCKETS / want.cap + 1); i++) {
      const key = i ? `${base}#${i}` : base;
      const n = size(key);
      if (n && (want.watch || n < want.cap) && (!best || n > size(best))) best = key;
      if (!n && !free) free = key;
    }
    return best || free || base;
  }

  function join(base: string, isPublic: boolean, want: Want, world: World | null, ws: WebSocket): void {
    if (!want.watch && want.resume && pendingResumes.has(want.resume)) return ws.close(4004, 'Resume already in progress');
    const saved = !want.watch && want.resume ? sessions.get(want.resume) : undefined;
    const requested = want.seat > 1 ? `${base}#${want.seat - 1}` : base;
    const back = saved && saved.base === base && saved.expires > Date.now() && (!want.resumeOnly || rooms.has(saved.key))
      && (!want.seat || saved.key === requested) ? saved : undefined;
    // Old releases may only resume an already-admitted seat. A concurrent or
    // expired credential never turns into a new admission.
    if (want.resumeOnly && !back) return ws.close(4004, 'Resume expired');
    const key = place(base, isPublic, want, back);
    occupied(key); // retire expired reservations before acquiring the room
    let room = rooms.get(key);
    if (!room) rooms.set(key, (room = { sockets: new Set(), watchers: new Set(), players: new Map(), host: '', reserved: new Set(), shared: {}, kept: world?.kept ?? null, typed: createTypedRelay(), budget: createRoomBudget() }));
    if (!room.competitive && isPublic && o.competitiveGames?.has(base)) {
      const target=room; room.competitive=createCompetitive({scope:base,signer:receiptSigner,
        present:id=>target.players.has(id),send:(id,msg)=>{const p=target.players.get(id);if(p)send(p.ws,JSON.stringify(msg));}});
    }
    const seats = want.watch ? room.watchers : room.sockets;
    const reclaim = !!back && (room.players.has(back.id) || room.reserved.has(want.resume!));
    if (want.watch ? seats.size >= WATCH_CAP : occupied(key) - Number(reclaim) >= want.cap) {
      retireRoom(key, room);
      return ws.close(4000, 'Room is full');
    }
    const r = room;
    seats.add(ws);
    socketRooms.set(ws,r);
    // Keep the incumbent present until the replacement actually says hello.
    if (want.resume && back) pendingResumes.add(want.resume);
    let watching = false;
    let token = '';
    let me: Player | null = null;
    let tokens = RATE;
    let last = Date.now();
    let dropped = 0;
    let rejected = false;
    let lastResync = -Infinity;
    let lastObservation = -Infinity;
    let lastCompetitive = -Infinity;
    let joinedAt = 0;
    const helloTimer = setTimeout(() => ws.close(4001, 'No hello'), o.helloTimeoutMs ?? 10_000);
    // Pings are answered by the browser itself; only messages count as being there.
    const idleTimer = setTimeout(() => ws.close(4002, 'Idle'), o.idleTimeoutMs ?? IDLE_MS);
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', (error: Error & { code?: string }) => {
      if (error.code?.startsWith('WS_ERR_')) rejected = true; // protocol violation, not a dropped connection
    });

    ws.on('message', (raw: RawData, binary: boolean) => {
      idleTimer.refresh();
      const now = Date.now();
      const began=performance.now();
      r.budget.record({received:1,receivedBytes:(raw as Buffer).length},began);
      tokens = Math.min(RATE, tokens + ((now - last) / 1000) * RATE);
      last = now;
      if (tokens < 1) {
        r.budget.record({dropped:1});
        if (++dropped > RATE * 10) { rejected = true; ws.close(1008, 'Too many messages'); }
        return;
      }
      tokens -= 1;
      if (binary) return;
      const stats = statsOf(base.slice(0, base.indexOf(':')));
      stats.messages++;
      stats.bytes += (raw as Buffer).length;
      try {
        handle(JSON.parse(raw.toString()));
      } catch {
        // Bad JSON (or nesting too deep to re-encode) is dropped.
      } finally { r.budget.record({handlerMs:performance.now()-began}); }
    });

    const others = () => [...r.players.values()].filter((p) => p !== me)
      .map(({ id, name, avatar, state }) => ({ id, name, avatar, state }));

    function handle(m: any): void {
      if (typeof m !== 'object' || m === null) return;
      if (m.t === 'ping' && Number.isFinite(m.c)) return send(ws, JSON.stringify({ t: 'pong', c: m.c }));
      if (watching) return; // spectators only listen
      if (!me) {
        if (m.t !== 'hello') return;
        clearTimeout(helloTimer);
        if (want.watch) {
          watching = true;
          clearTimeout(idleTimer);
          return send(ws, JSON.stringify({
            t: 'welcome', id: `w${randomBytes(6).toString('hex')}`, hostId: r.host, watching: true,
            players: others(), shared: r.shared, kept: r.kept, seat: isPublic ? Number(key.split('#')[1] ?? 0) + 1 : 0,
          }));
        }
        if (back && (back.expires <= Date.now() || sessions.get(want.resume!) !== back)) return ws.close(4004, 'Resume expired');
        const old = back ? r.players.get(back.id) : undefined;
        const id = back?.id ?? randomBytes(6).toString('hex');
        joinedAt = performance.now();
        me = { ws, id, name: cleanText(m.name, 24) || 'Guest', avatar: cleanAvatar(m.avatar), state: old?.state ?? back?.state ?? null, away: false };
        r.players.set(me.id, me); // replacing an active id retains host order
        if (!r.players.has(r.host)) { r.host = me.id; r.typed.reset(); }
        else if (!back && r.players.get(r.host)!.away) {
          const joined = me;
          joined.wait = setTimeout(() => { endWait(joined); elect(r); }, AWAY_WAIT_MS);
          joined.wait.unref();
        }
        if (old) { r.sockets.delete(old.ws); old.ws.terminate(); }
        const game = base.slice(0, base.indexOf(':'));
        statsOf(game).peak = Math.max(statsOf(game).peak, online(game));
        if (want.resume && back) { releaseSession(want.resume); pendingResumes.delete(want.resume); }
        if (!want.managed && sessions.size < MAX_SESSIONS) {
          token = randomBytes(18).toString('base64url');
          sessions.set(token, { base, key, id, expires: Infinity, state: null });
        }
        send(ws, JSON.stringify({
          t: 'welcome', id: me.id, hostId: r.host, resume: token || undefined,
          players: others(),
          shared: r.shared, kept: r.kept,
          resumed: !!back, seat: isPublic ? Number(key.split('#')[1] ?? 0) + 1 : 0,
        }));
        if (!old) broadcast(r, { t: 'join', player: { id: me.id, name: me.name, avatar: me.avatar, state: me.state } }, me.id);
        // Watchers can be here before the first player, including after everybody left.
        if (!old && r.players.size === 1 && r.watchers.size) broadcast(r, { t: 'host', hostId: me.id }, me.id);
        elect(r); // a resumed player is looking again, and may be the only one who is
      } else if (r.players.get(me.id) !== me) return;
      else if (m.t === 'competitive') {
        const now=performance.now();
        if(now-lastCompetitive<125)return;lastCompetitive=now;
        if (r.competitive) r.competitive.handle(me.id,m);
        else if (m.action==='join' && Object.keys(m).length===2) send(ws,JSON.stringify({t:'competitive-status',rule:'circles-v1',status:'unavailable'}));
      } else if (m.t === 'room-observe') {
        // Only an admitted player can request their own connection facts. No
        // game-provided time, player id, score, achievement or payout input.
        const now=performance.now();
        if (Object.keys(m).length!==1 || now-lastObservation<OBSERVE_EVERY_MS) return;
        lastObservation=now;
        return send(ws,JSON.stringify(roomObservation({id:me.id,joinedAt,now,players:r.players.size})));
      } else if (m.t === 'resync') {
        // A handoff rehydrates the next iframe while the owning parent retains
        // this joined draft socket. Treat the nonce as a correlation ID, not
        // a credential. Never issue a new resume credential or notify peers.
        // The original draft admission authenticated this existing socket.
        // No old draft key is retained/rechecked: the app may renew its frame
        // key before swapping, and a new numeric frame is authenticated separately.
        const now = performance.now();
        if (base.split(':')[1] !== 'draft' || r.players.get(me.id) !== me
          || typeof m.nonce !== 'string' || !HANDOFF_NONCE.test(m.nonce) || Object.keys(m).length !== 2
          || now - lastResync < RESYNC_MS) return;
        lastResync = now;
        send(ws, JSON.stringify({
          t: 'welcome', handoff: m.nonce, id: me.id, hostId: r.host,
          players: others(), shared: r.shared, kept: r.kept,
        }));
      } else if (m.t === 'away' && typeof m.on === 'boolean' && Object.keys(m).length === 2) {
        me.away = m.on;
        elect(r);
      } else if (m.t === 'state' && m.s !== undefined) {
        me.state = m.s;
        broadcast(r, { t: 'state', id: me.id, s: m.s }, me.id);
      } else if (m.t === 'shared' && m.s !== undefined) {
        if (r.host !== me.id) return;
        r.shared = m.s;
        broadcast(r, { t: 'shared', s: m.s }, me.id);
      } else if (m.t === 'keep' && m.s !== undefined) {
        if (r.host !== me.id || Buffer.byteLength(JSON.stringify(m.s)) > 6 * 1024) return;
        r.kept = m.s;
        broadcast(r, { t: 'kept', s: m.s }, me.id);
        // overflow rooms ("#2") never write, so they cannot overwrite the main world
        if (world && !key.includes('#')) {
          // Never let an old room overwrite the current release's persisted world.
          // Serialize the check+write against publish/rollback (same game lock).
          void withLock(`game:${world.game}`, async () => {
            if (world.revision === 'draft' || (await getGame(world.game))?.live === world.revision)
              await storeWorld(world.game, world.key, m.s);
          }).catch((err) => console.error(err));
        }
      } else if (m.t === 'event' && typeof m.name === 'string' && m.name.length <= 64 && m.name !== 'room-observation' && m.name !== 'competitive-status') {
        // Shared entity updates are reserved for the elected host. The server
        // also validates opt-in field schemas and revision chains; it never
        // grants a client extra authority because of a declaration.
        let data = m.data;
        if (m.name === '#things') {
          if (r.host !== me.id) return;
          data = r.typed.filter(data, { targeted: m.to !== undefined && m.to !== null });
          if (!data.length) return;
        }
        const out = { t: 'event', name: m.name, data, from: me.id };
        if (m.to === undefined || m.to === null) broadcast(r, out, me.id);
        else {
          const target = typeof m.to === 'string' ? r.players.get(m.to) : undefined;
          if (target && target !== me) send(target.ws, JSON.stringify(out));
        }
      }
    }

    ws.on('close', (code) => {
      clearTimeout(helloTimer);
      clearTimeout(idleTimer);
      r.sockets.delete(ws);
      r.watchers.delete(ws);
      if (!me && want.resume && back) pendingResumes.delete(want.resume);
      const session = sessions.get(token);
      if (session) {
        if (!closing && !rejected && [1000, 1001, 1005, 1006].includes(code)) {
          const grace = o.resumeTimeoutMs ?? RESUME_MS;
          session.expires = Date.now() + grace;
          session.state = me?.state ?? null;
          // New clients negotiate refresh continuity. Older clients retain
          // their legacy id token without blocking another player's admission.
          if (want.retainSeat) r.reserved.add(token);
          session.timer = setTimeout(() => releaseSession(token), grace);
          session.timer.unref();
        } else releaseSession(token);
      }
      if (me) endWait(me);
      if (me && r.players.get(me.id) === me) {
        r.competitive?.disconnected(me.id);
        r.players.delete(me.id);
        broadcast(r, { t: 'leave', id: me.id });
        elect(r);
      }
      retireRoom(key, r);
    });
  }

  function reject(socket: Duplex, status: string): void {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on('error', () => {});
    const url = new URL(req.url ?? '/', 'http://app.invalid');
    if (url.pathname !== '/ws') return reject(socket, '404 Not Found');
    // Browsers always send Origin here; a sandboxed frame sends "null", which is refused.
    const origin = req.headers.origin;
    if (origin !== undefined && !o.allowedOrigins.has(origin)) return reject(socket, '403 Forbidden');
    const g = url.searchParams.get('g');
    const v = parseVersion(url.searchParams.get('v'));
    if (!isId(g) || v === null) return reject(socket, '400 Bad Request');
    const game = await getGame(g);
    const n = game ? await resolveVersion(game, v) : null;
    const draftKey = url.searchParams.get('k');
    if (!game || n === null) return reject(socket, '404 Not Found');
    // Only the published version has a public room.
    if (v !== 'draft' && !(await o.mayPlay(g, draftKey))) return reject(socket, '403 Forbidden');
    if (v !== 'draft' && game.live === null && !o.checkDraftKey(g, draftKey)) return reject(socket, '403 Forbidden'); // explicitly taken offline
    // "live" is keyed by its number, so players of an old release never share a room with a new one.
    const code = url.searchParams.get('room');
    if (code !== null && !CODE.test(code)) return reject(socket, '400 Bad Request');
    const version = v === 'draft' ? `${g}:draft` : `${g}:${n}`;
    const key = code ? `${version}:p:${code}` : version;
    const { maxPlayers, access } = hostingOf(game);
    // Invite only: there is no public room to walk into. The owner's draft has its own key.
    if (access === 'invite' && code === null && v !== 'draft') return reject(socket, '403 Forbidden');
    const seat = Number(url.searchParams.get('seat') ?? 0);
    if (!Number.isInteger(seat) || seat < 0 || seat > MAX_SOCKETS) return reject(socket, '400 Bad Request');
    // Live clients send the bearer via the websocket protocol header, not a
    // share URL. Keep the legacy query parameter for existing draft clients.
    const protocols = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map(p => p.trim());
    const headerResume = protocols.find(p => /^genie\.resume\.[A-Za-z0-9_-]{24}$/.test(p))?.slice('genie.resume.'.length);
    const resume = headerResume ?? url.searchParams.get('r');
    const watch = url.searchParams.get('watch') === '1';
    const obsolete = v !== 'draft' && n !== game.live;
    const resumeOnly = obsolete && !o.checkDraftKey(g, draftKey);
    const previous = !watch && resume ? sessions.get(resume) : undefined;
    if ((v === 'draft' && !o.checkDraftKey(g, draftKey)) || (resumeOnly &&
      (!previous || previous.base !== key || previous.expires <= Date.now() || pendingResumes.has(resume!) || !rooms.has(previous.key))))
      return reject(socket, '403 Forbidden');
    if (o.managedAdmission && (v === 'draft' || obsolete || code !== null || watch || resume || seat > 1 || access !== 'open'))
      return reject(socket, '403 Forbidden');
    const want = { resume, watch, seat, cap: maxPlayers, resumeOnly: resumeOnly || !!headerResume && !watch, retainSeat: protocols.includes('genie.room.v1'), managed: !!o.managedAdmission };
    const ip = clientIp(req, o.trustProxy ?? false);
    const inRoom = `${ip} ${key}`;
    if (closing || wss.clients.size + pending >= MAX_SOCKETS) return reject(socket, '503 Service Unavailable');
    if (count(ip) >= (o.socketsPerIp ?? SOCKETS_PER_IP) || count(inRoom) >= (o.socketsPerIpPerRoom ?? SOCKETS_PER_IP_PER_ROOM)) {
      return reject(socket, '429 Too Many Requests');
    }
    const keep = v === 'draft' || n === game.live ? `${v === 'draft' ? 'draft' : 'live'}${code ? `:${code}` : ''}` : null;
    if (socket.destroyed) return;
    // Claim before the asynchronous world read and handshake; simultaneous upgrades cannot exceed the cap.
    add(ip, 1);
    add(inRoom, 1);
    socket.once('close', () => { add(ip, -1); add(inRoom, -1); });
    pending++;
    try {
      let worldKey = keep;
      if (o.managedAdmission) {
        const grant = await o.managedAdmission(req, g, n as number);
        if (!grant) return reject(socket, '403 Forbidden');
        if (socket.destroyed) { grant.release(); return; }
        socket.once('close', grant.release);
        worldKey = grant.worldKey;
        want.cap = Math.min(want.cap, grant.cap);
      }
      const world = worldKey ? { game: g, key: worldKey, revision: v === 'draft' ? 'draft' as const : n, kept: await loadWorld(g, worldKey) } : null;
      if (closing) socket.destroy();
      else if (!socket.destroyed) wss.handleUpgrade(req, socket, head, (ws) => join(key, !o.managedAdmission && !code && v !== 'draft', want, world, ws));
    } finally { pending--; }
  }

  /** Who is in a game right now. Public rooms are listed; private ones are only counted, never named. */
  function snapshot(game: string, live: number | null) {
    const listed: { seat: number; players: number; reserved?: number }[] = [];
    let currentOnline = 0;
    let privateRooms = 0;
    let privatePlayers = 0;
    let watching = 0;
    for (const [key, room] of rooms) {
      if (!key.startsWith(`${game}:`)) continue;
      if (key !== `${game}:${live}` && !key.startsWith(`${game}:${live}#`) && !key.startsWith(`${game}:${live}:p:`)) continue;
      const capacity = occupied(key);
      if (!room.sockets.size && !room.watchers.size && !room.reserved.size) continue;
      currentOnline += room.players.size;
      watching += room.watchers.size;
      if (key.includes(':p:')) {
        if (room.sockets.size || room.watchers.size) privateRooms++;
        privatePlayers += room.players.size;
        continue;
      }
      const [base, over] = key.slice(game.length + 1).split('#');
      const reserved = Math.max(0, capacity - room.players.size);
      if (base === String(live) && (room.players.size || reserved)) listed.push({ seat: Number(over ?? 0) + 1, players: room.players.size, ...(reserved ? { reserved } : {}) });
    }
    listed.sort((a, b) => a.seat - b.seat);
    return { rooms: listed, online: currentOnline, watching, privateRooms, privatePlayers, stats: statsOf(game) };
  }

  /** One pass over active public rooms; no private codes, draft rooms, watchers or
   * reserved seats. Key includes the revision so catalog can exclude old releases. */
  function publicActivity() {
    const activity = new Map<string, { players: number; rooms: number }>();
    for (const [key, room] of rooms) {
      const match = /^([a-z0-9]{10}:\d+)(?:#\d+)?$/.exec(key);
      if (!match || !room.players.size) continue;
      const entry = activity.get(match[1]!) ?? { players: 0, rooms: 0 };
      entry.players += room.players.size; entry.rooms++;
      activity.set(match[1]!, entry);
    }
    return activity;
  }
  /** Players in public rooms right now, by game and then version. Drafts, private rooms, watchers and held seats are left out. */
  function playing(): Map<string, Record<number, number>> {
    const found = new Map<string, Record<number, number>>();
    for (const [key, room] of rooms) {
      if (!room.players.size || key.includes(':p:')) continue;
      const [game, version] = key.split('#')[0]!.split(':') as [string, string];
      const n = Number(version); // "draft" is not a number
      if (!Number.isInteger(n)) continue;
      const by = found.get(game) ?? {};
      by[n] = (by[n] ?? 0) + room.players.size;
      found.set(game, by);
    }
    return found;
  }

  /** Internal, advisory relay budgets. Never expose private room keys or route from this alone. */
  function budgetWindow(key:string,room:Room,now:number) {
    const [gameId,ver]=key.split(':');
    const privateRoom=key.includes(':p:')||ver==='draft';
    const revision=ver==='draft'?'draft' as const:Number(ver.split('#')[0]);
    return {gameId,revision,seat:privateRoom?null:Number(key.split('#')[1]??0)+1,private:privateRoom,
      players:room.players.size,...room.budget.snapshot(room.players.size,now)};
  }
  function sampleBudgets() {
    const now=performance.now();
    for(const [key,room] of rooms) {
      const row=budgetWindow(key,room,now),prior=budgetStatuses.get(room)??'healthy';
      budgetStatuses.set(room,row.status);
      if(row.status==='healthy'||row.status===prior)continue;
      // Bounded operator alerts, no room code, resume token or player details.
      const {gameId,revision,seat,private:privateRoom,status,reasons}=row;
      budgetAlerts.push({at:Date.now(),gameId,revision,seat,private:privateRoom,status,reasons:[...reasons]});
      if(budgetAlerts.length>32)budgetAlerts.shift();
    }
  }
  function performanceBudget() {
    sampleBudgets();
    const now=performance.now(),windows=[...rooms].map(([key,room])=>budgetWindow(key,room,now));
    return {windows,scaleRecommended:windows.filter(x=>x.scaleRecommended).length,
      recentAlerts:budgetAlerts.map(a=>({...a,reasons:[...a.reasons]}))};
  }

  return {
    upgrade,
    performanceBudget,
    verifyCompetitiveReceipt: receiptSigner.verify,
    snapshot,
    publicActivity,
    playing,
    close(): void {
      closing = true;
      clearInterval(heartbeat);
      clearInterval(budgetTimer);
      for (const token of sessions.keys()) releaseSession(token);
      for (const room of rooms.values()) { room.competitive?.close(); room.players.forEach(endWait); }
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
