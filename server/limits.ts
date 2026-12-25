// Spending guards: daily genie runs (kept on disk so a restart does not reset them) and request rates.
import type { IncomingMessage } from 'node:http';
import { isIPv6 } from 'node:net';
import path from 'node:path';
import { HttpError } from './errors.ts';
import { dataDir, readJson, withLock, writeAtomic } from './files.ts';

type Usage = { day: string; total: number; users: Record<string, number>; ips?: Record<string, number> };

/**
 * The address limits are counted against. Behind a reverse proxy (TRUST_PROXY=1) that is the last entry of
 * X-Forwarded-For, the one the proxy itself added; earlier entries are whatever the client sent.
 */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const header = req.headers['x-forwarded-for'];
    const last = (Array.isArray(header) ? header.join(',') : header ?? '').split(',').at(-1)!.trim();
    if (last) return last.slice(0, 64);
  }
  return req.socket.remoteAddress ?? '';
}

type GuestUsage = { day: string; ips: Record<string, number>; users: Record<string, number> };
export const GUEST_USED = 'You have used your free wish. Sign in with Google, email or a wallet to make more.';
const GUEST_NETWORK_USED = 'The free wish for your network is used for today. Sign in with Google, email or a wallet to make more.';

/** One IPv6 customer holds a whole /64, so that is counted as one address. */
export function networkOf(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.split('%')[0]!.toLowerCase().split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':') + '::/64';
}

/** Refuses a guest who has had their wishes: `max` for the account, ever, and `max` a day for the network, as guest
 *  accounts are free to make. With `take` it also counts one. A wish counts once it starts, however it ends. */
export function guestWish(userId: string, ip: string, max: number, take = false): Promise<void> {
  return withLock('guest-wishes', async () => {
    const file = path.join(dataDir(), 'guest-wishes.json'), day = new Date().toISOString().slice(0, 10), net = networkOf(ip);
    const u = await readJson<GuestUsage>(file, { day, ips: {}, users: {} });
    if (u.day !== day) { u.day = day; u.ips = {}; }
    if ((u.users[userId] ?? 0) >= max) throw new HttpError(403, GUEST_USED);
    if ((u.ips[net] ?? 0) >= max) throw new HttpError(403, GUEST_NETWORK_USED);
    if (!take) return;
    u.users[userId] = (u.users[userId] ?? 0) + 1;
    u.ips[net] = (u.ips[net] ?? 0) + 1;
    await writeAtomic(file, JSON.stringify(u));
  });
}

/** `free`: an account with no daily limit. Its runs are counted for the record only, so they use up nobody else's. */
export function takeGenieRun(userId: string, ip: string, perUser: number, perIp: number, overall: number, free = false): Promise<void> {
  return withLock('usage', async () => {
    const file = path.join(dataDir(), 'usage.json');
    const day = new Date().toISOString().slice(0, 10); // UTC day
    let u = await readJson<Usage>(file, { day, total: 0, users: {} });
    if (u.day !== day) u = { day, total: 0, users: {} };
    if (free) {
      u.users[userId] = (u.users[userId] ?? 0) + 1;
      return writeAtomic(file, JSON.stringify(u));
    }
    if (u.total >= overall) throw new HttpError(429, 'The genie has granted all of today\'s wishes. Try again tomorrow.');
    if ((u.users[userId] ?? 0) >= perUser) throw new HttpError(429, 'You have used all your wishes for today');
    const ips = (u.ips ??= {}); // guests are free to make, so the address is counted too
    if ((ips[ip] ?? 0) >= perIp) throw new HttpError(429, 'Your network has used all its wishes for today');
    ips[ip] = (ips[ip] ?? 0) + 1;
    u.total++;
    u.users[userId] = (u.users[userId] ?? 0) + 1;
    await writeAtomic(file, JSON.stringify(u));
  });
}

/** Makings that cost real money, counted apart from wishes. */
export function takePaidRun(userId: string, perUser: number, overall: number, what = 'paid', full = 'That is all the paid making for today. Try again tomorrow.'): Promise<void> {
  return withLock(what, async () => {
    const file = path.join(dataDir(), `${what}.json`);
    const day = new Date().toISOString().slice(0, 10);
    let u = await readJson<Usage>(file, { day, total: 0, users: {} });
    if (u.day !== day) u = { day, total: 0, users: {} };
    if (u.total >= overall || (u.users[userId] ?? 0) >= perUser) throw new HttpError(429, full);
    u.total++;
    u.users[userId] = (u.users[userId] ?? 0) + 1;
    await writeAtomic(file, JSON.stringify(u));
  });
}

/** Fixed window counter per key. */
export function rateLimiter(max: number, windowMs: number) {
  let start = Date.now();
  const hits = new Map<string, number>();
  return (key: string): boolean => {
    if (Date.now() - start >= windowMs) { hits.clear(); start = Date.now(); }
    const n = (hits.get(key) ?? 0) + 1;
    hits.set(key, n);
    return n <= max;
  };
}
