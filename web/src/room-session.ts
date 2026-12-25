// A tab-local, short-lived room handoff. No resume credential enters a
// share link, localStorage, the sandbox, or another player's message.
import type { Place } from './protocol.ts';

const KEY = 'genie.room.resume';
export const ROOM_RECONNECT_MS = 30_000;
const TOKEN = /^[A-Za-z0-9_-]{24}$/;
const MAX_RECEIPTS = 4;
type Receipt = { scope: string; token: string; time: number; at?: Place };
/** Storage holds a short list. Older builds stored one receipt by itself, which is still read. */
function entries(raw: string | null): any[] {
  try { const v = JSON.parse(raw ?? 'null'); return (Array.isArray(v) ? v : [v]).filter(Boolean); } catch { return []; }
}
function valid(r: any, now: number): Receipt | null {
  if (!r || typeof r.scope !== 'string' || typeof r.token !== 'string' || !TOKEN.test(r.token) ||
    typeof r.time !== 'number' || !Number.isFinite(r.time) || now - r.time < 0 || now - r.time >= ROOM_RECONNECT_MS) return null;
  const at = r.at;
  return { scope: r.scope, token: r.token, time: r.time,
    ...at && [at.x, at.y, at.z, at.yaw].every(n => typeof n === 'number' && Number.isFinite(n)) ? { at: { x: at.x, y: at.y, z: at.z, yaw: at.yaw } } : {} };
}
export function parseRoomReceipt(raw: string | null, scope: string, now = Date.now()): Receipt | null {
  return valid(entries(raw).find(r => r.scope === scope), now);
}
export function readRoomReceipt(scope: string): Receipt | null {
  try { return parseRoomReceipt(sessionStorage.getItem(KEY), scope); } catch { return null; }
}
/** The receipts still good for other scopes: the studio and the play page may take turns in one tab. */
const others = (scope: string) => entries(sessionStorage.getItem(KEY)).filter(r => r.scope !== scope && valid(r, Date.now()));
function store(list: object[]) {
  if (list.length) sessionStorage.setItem(KEY, JSON.stringify(list.slice(-MAX_RECEIPTS)));
  else sessionStorage.removeItem(KEY);
}
export function rememberRoom(scope: string, token: string, at?: Place) {
  try { if (TOKEN.test(token)) store([...others(scope), { scope, token, at, time: Date.now() }]); } catch { /* storage denied */ }
}
export function forgetRoom(scope: string) {
  try { store(others(scope)); } catch { /* storage denied */ }
}
export function roomInvitePath(gameId: string, room: string, seat: number, release?: number): string {
  const q = new URLSearchParams();
  if (/^[a-z0-9]{4,12}$/.test(room)) q.set('room', room);
  else if (Number.isInteger(seat) && seat > 0 && seat <= 1000) q.set('seat', String(seat));
  if (Number.isSafeInteger(release) && release! > 0) q.set('release', String(release));
  return `/p/${encodeURIComponent(gameId)}${q.size ? '?' + q : ''}`;
}
