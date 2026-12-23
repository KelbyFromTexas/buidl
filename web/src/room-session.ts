// A tab-local, short-lived room handoff. No resume credential enters a
// share link, localStorage, the sandbox, or another player's message.
import type { Place } from './protocol.ts';

const KEY = 'genie.room.resume';
export const ROOM_RECONNECT_MS = 30_000;
const TOKEN = /^[A-Za-z0-9_-]{24}$/;
type Receipt = { scope: string; token: string; time: number; at?: Place };
export function parseRoomReceipt(raw: string | null, scope: string, now = Date.now()): Receipt | null {
  try {
    const r = JSON.parse(raw ?? 'null');
    if (!r || r.scope !== scope || typeof r.token !== 'string' || !TOKEN.test(r.token) ||
      typeof r.time !== 'number' || !Number.isFinite(r.time) || now - r.time < 0 || now - r.time >= ROOM_RECONNECT_MS) return null;
    const at = r.at;
    return { scope, token: r.token, time: r.time,
      ...at && [at.x, at.y, at.z, at.yaw].every(n => typeof n === 'number' && Number.isFinite(n)) ? { at: { x: at.x, y: at.y, z: at.z, yaw: at.yaw } } : {} };
  } catch { return null; }
}
export function readRoomReceipt(scope: string): Receipt | null {
  try { return parseRoomReceipt(sessionStorage.getItem(KEY), scope); } catch { return null; }
}
export function rememberRoom(scope: string, token: string, at?: Place) {
  try { if (TOKEN.test(token)) sessionStorage.setItem(KEY, JSON.stringify({ scope, token, at, time: Date.now() })); } catch { /* storage denied */ }
}
export function forgetRoom(scope: string) {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw && JSON.parse(raw)?.scope === scope) sessionStorage.removeItem(KEY);
  } catch { /* storage denied */ }
}
export function roomInvitePath(gameId: string, room: string, seat: number, release?: number): string {
  const q = new URLSearchParams();
  if (/^[a-z0-9]{4,12}$/.test(room)) q.set('room', room);
  else if (Number.isInteger(seat) && seat > 0 && seat <= 1000) q.set('seat', String(seat));
  if (Number.isSafeInteger(release) && release! > 0) q.set('release', String(release));
  return `/p/${encodeURIComponent(gameId)}${q.size ? '?' + q : ''}`;
}
