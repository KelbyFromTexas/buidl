// WebSocket rooms: one per game version. The server relays, it never runs game code.
import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import { isId } from './files.ts';
import { parseVersion } from './frame.ts';
import { clientIp } from './limits.ts';
import { cleanText, getGame, resolveVersion } from './store.ts';

export const MAX_MESSAGE = 8 * 1024;
export const RATE = 40; // messages per second per socket
export const ROOM_CAP = 24;
const MAX_SOCKETS = 1000;
export const SOCKETS_PER_IP = 16;
export const SOCKETS_PER_IP_PER_ROOM = 6; // a household, but never a whole room
const IDLE_MS = 10 * 60_000; // connected, answering pings, saying nothing
const MAX_BUFFERED = 1024 * 1024;

type Player = { ws: WebSocket; id: string; name: string; state: unknown };
type Room = { sockets: Set<WebSocket>; players: Map<string, Player>; shared: unknown };

export function createRooms(o: {
  allowedOrigins: Set<string>; helloTimeoutMs?: number; idleTimeoutMs?: number;
  socketsPerIp?: number; socketsPerIpPerRoom?: number; trustProxy?: boolean;
  checkDraftKey(gameId: string, key: string | null): boolean;
}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE, perMessageDeflate: false });
  const rooms = new Map<string, Room>();
  const alive = new WeakSet<WebSocket>();
  const open = new Map<string, number>(); // sockets per address, and per address and room
  const count = (key: string) => open.get(key) ?? 0;
  const add = (key: string, by: number) => {
    const n = count(key) + by;
    if (n > 0) open.set(key, n);
    else open.delete(key);
  };

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) { ws.terminate(); continue; }
      alive.delete(ws);
      ws.ping();
    }
  }, 30_000);
  heartbeat.unref();

  function send(ws: WebSocket, text: string): void {
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > MAX_BUFFERED) ws.terminate();
    else ws.send(text);
  }
  function broadcast(room: Room, msg: unknown, except?: string): void {
    const text = JSON.stringify(msg);
    for (const p of room.players.values()) if (p.id !== except) send(p.ws, text);
  }
  // Map keeps insertion order, so the first player is the earliest one still here.
  const hostId = (room: Room) => room.players.keys().next().value as string | undefined;

  function join(key: string, ws: WebSocket): void {
    let room = rooms.get(key);
    if (!room) rooms.set(key, (room = { sockets: new Set(), players: new Map(), shared: {} }));
    if (room.sockets.size >= ROOM_CAP) return ws.close(4000, 'Room is full');
    const r = room;
    r.sockets.add(ws);
    let me: Player | null = null;
    let tokens = RATE;
    let last = Date.now();
    let dropped = 0;
    const helloTimer = setTimeout(() => ws.close(4001, 'No hello'), o.helloTimeoutMs ?? 10_000);
    // Pings are answered by the browser itself; only messages count as being there.
    const idleTimer = setTimeout(() => ws.close(4002, 'Idle'), o.idleTimeoutMs ?? IDLE_MS);
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', () => {}); // oversized or broken frames; 'close' follows

    ws.on('message', (raw: RawData, binary: boolean) => {
      idleTimer.refresh();
      const now = Date.now();
      tokens = Math.min(RATE, tokens + ((now - last) / 1000) * RATE);
      last = now;
      if (tokens < 1) {
        if (++dropped > RATE * 10) ws.close(1008, 'Too many messages');
        return;
      }
      tokens -= 1;
      if (binary) return;
      try {
        handle(JSON.parse(raw.toString()));
      } catch {
        // Bad JSON (or nesting too deep to re-encode) is dropped.
      }
    });

    function handle(m: any): void {
      if (typeof m !== 'object' || m === null) return;
      if (!me) {
        if (m.t !== 'hello') return;
        clearTimeout(helloTimer);
        me = { ws, id: randomBytes(6).toString('hex'), name: cleanText(m.name, 24) || 'Guest', state: null };
        r.players.set(me.id, me);
        send(ws, JSON.stringify({
          t: 'welcome', id: me.id, hostId: hostId(r),
          players: [...r.players.values()].filter((p) => p !== me).map(({ id, name, state }) => ({ id, name, state })),
          shared: r.shared,
        }));
        broadcast(r, { t: 'join', player: { id: me.id, name: me.name, state: null } }, me.id);
      } else if (m.t === 'state' && m.s !== undefined) {
        me.state = m.s;
        broadcast(r, { t: 'state', id: me.id, s: m.s }, me.id);
      } else if (m.t === 'shared' && m.s !== undefined) {
        if (hostId(r) !== me.id) return;
        r.shared = m.s;
        broadcast(r, { t: 'shared', s: m.s }, me.id);
      } else if (m.t === 'event' && typeof m.name === 'string' && m.name.length <= 64) {
        const out = { t: 'event', name: m.name, data: m.data, from: me.id };
        if (m.to === undefined || m.to === null) broadcast(r, out, me.id);
        else {
          const target = typeof m.to === 'string' ? r.players.get(m.to) : undefined;
          if (target && target !== me) send(target.ws, JSON.stringify(out));
        }
      }
    }

    ws.on('close', () => {
      clearTimeout(helloTimer);
      clearTimeout(idleTimer);
      r.sockets.delete(ws);
      if (me) {
        const wasHost = hostId(r) === me.id;
        r.players.delete(me.id);
        broadcast(r, { t: 'leave', id: me.id });
        const next = hostId(r);
        if (wasHost && next) broadcast(r, { t: 'host', hostId: next });
      }
      if (!r.sockets.size && rooms.get(key) === r) rooms.delete(key);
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
    if (!game || n === null) return reject(socket, '404 Not Found');
    // Only the published version has a public room.
    if ((v === 'draft' || n !== game.live) && !o.checkDraftKey(g, url.searchParams.get('k'))) {
      return reject(socket, '403 Forbidden');
    }
    if (wss.clients.size >= MAX_SOCKETS) return reject(socket, '503 Service Unavailable');
    // "live" is keyed by its number, so players of an old release never share a room with a new one.
    const key = v === 'draft' ? `${g}:draft` : `${g}:${n}`;
    const ip = clientIp(req, o.trustProxy ?? false);
    const inRoom = `${ip} ${key}`;
    if (count(ip) >= (o.socketsPerIp ?? SOCKETS_PER_IP) || count(inRoom) >= (o.socketsPerIpPerRoom ?? SOCKETS_PER_IP_PER_ROOM)) {
      return reject(socket, '429 Too Many Requests');
    }
    // Claimed before the handshake, released when the connection goes, however it goes.
    add(ip, 1);
    add(inRoom, 1);
    socket.once('close', () => { add(ip, -1); add(inRoom, -1); });
    wss.handleUpgrade(req, socket, head, (ws) => join(key, ws));
  }

  return {
    upgrade,
    close(): void {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
