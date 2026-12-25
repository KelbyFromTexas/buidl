// Tab-local connection policy for a draft preview. A WebSocket OPEN is not
// joined authority; only a normal server welcome grants permission to resume.
import { ROOM_RECONNECT_MS } from './room-session.ts';

export type DraftRoomStatus = 'connecting' | 'connected' | 'full' | 'expired' | 'unavailable';
const VALID_RESUME = /^[A-Za-z0-9_-]{24}$/;
const MAX_ATTEMPTS = 10;

export class DraftRoomReconnect {
  #token = '';
  #disconnectedAt: number | null = null;
  #retries = 0;
  #status: DraftRoomStatus = 'connecting';

  get status(): DraftRoomStatus { return this.#status; }
  get joined(): boolean { return this.#status === 'connected'; }
  canRelay(type: string): boolean { return type === 'hello' || this.joined; }
  paused(userPaused: boolean): boolean { return userPaused || !this.joined; }
  handshakeTimeout(now: number): number {
    return this.#disconnectedAt === null ? 10_000 :
      Math.max(1, Math.min(10_000, ROOM_RECONNECT_MS - (now - this.#disconnectedAt)));
  }

  protocols(watch = false): string[] {
    return !watch && this.#token
      ? ['genie.room.v1', 'genie.resume.' + this.#token]
      : ['genie.room.v1'];
  }

  /** A receipt kept over a reload of this tab: the first connection asks for that place back. */
  resumeWith(token: string): void { if (VALID_RESUME.test(token)) this.#token = token; }

  welcome(token: unknown): void {
    // The server rotates the bearer on admission. Don't keep an old one if
    // a spectator or older server doesn't provide a valid replacement.
    this.#token = typeof token === 'string' && VALID_RESUME.test(token) ? token : '';
    this.#status = 'connected';
    this.#retries = 0;
    this.#disconnectedAt = null;
  }

  #expire(now: number): boolean {
    if (this.#disconnectedAt === null || now - this.#disconnectedAt < ROOM_RECONNECT_MS) return false;
    this.#status = this.#token ? 'expired' : 'unavailable';
    return true;
  }

  canConnect(now: number): boolean { return this.#status === 'connecting' && !this.#expire(now); }

  disconnected(code: number, now: number): number | null {
    this.#disconnectedAt ??= now;
    this.#status = 'connecting';
    if (code === 4000) { this.#status = 'full'; return null; }
    if (code === 4004) { this.#status = 'expired'; return null; }
    if (this.#expire(now)) return null;
    if (++this.#retries >= MAX_ATTEMPTS) { this.#status = 'unavailable'; return null; }
    const left = ROOM_RECONNECT_MS - (now - this.#disconnectedAt);
    return Math.max(0, Math.min(500 * 2 ** (this.#retries - 1), 5000, left));
  }

  retry(now: number, fresh = false): boolean {
    this.#expire(now);
    if (this.joined) return false;
    if (this.#status === 'expired' && !fresh) return false;
    if (fresh) this.#token = '';
    // A user retry may restart the budget for a new admission, not extend an
    // existing seat's grace period. Don't silently prolong an old credential.
    if (!this.#token) this.#disconnectedAt = now;
    this.#retries = 0;
    this.#status = 'connecting';
    return true;
  }
}
