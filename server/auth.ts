// Guest tokens (HMAC, secret kept in the data folder) and optional Privy access tokens.
import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isMember } from './builders.ts';
import { HttpError } from './errors.ts';
import { newId, readJson, withLock, writeAtomic } from './files.ts';
import { cleanText } from './store.ts';

export type User = { id: string; name: string };
type Emails = Record<string, { userId: string; name: string; at: number }>; // Privy subject -> the account it opens
const GUEST_TTL = 365 * 24 * 3600; // seconds

async function loadSecret(dir: string): Promise<Buffer> {
  const file = path.join(dir, 'secret');
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
  const secret = Buffer.from((await readFile(file, 'utf8')).trim(), 'hex');
  if (secret.length < 32) throw new Error(`Token secret in ${file} is damaged`);
  return secret;
}

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/** Reads one or more PEM public keys, also with \n written out or no line breaks. Privy publishes a second key to change over to. */
function publicKeys(text: string): KeyObject[] {
  const bodies = [...text.replace(/\\n/g, '\n').matchAll(/-----BEGIN PUBLIC KEY-----([^-]+)-----END PUBLIC KEY-----/g)];
  if (!bodies.length) throw new Error('PRIVY_VERIFICATION_KEY holds no public key');
  return bodies.map((m) => createPublicKey({ key: Buffer.from(m[1]!.replace(/\s/g, ''), 'base64'), format: 'der', type: 'spki' }));
}

export async function createAuth(o: { dataDir: string; privyAppId?: string; privyKey?: string }) {
  const secret = await loadSecret(o.dataDir);
  let privy: { appId: string; keys: KeyObject[] } | null = null;
  if (o.privyAppId && o.privyKey) {
    privy = { appId: o.privyAppId, keys: publicKeys(o.privyKey) };
  }
  // Which account an email login opens. The address itself stays with Privy; only its subject is kept here.
  const emailFile = path.join(o.dataDir, 'emails.json');
  let emails = await readJson<Emails>(emailFile, {});
  const sign = (body: string) => createHmac('sha256', secret).update(body).digest();

  function guestUser(token: string): User | null {
    const [body, mac, extra] = token.split('.');
    if (!body || !mac || extra !== undefined) return null;
    const given = Buffer.from(mac, 'base64url');
    const want = sign(body);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
    const p = decode(body);
    if (!(p.exp > Date.now() / 1000)) return null;
    return { id: p.id, name: p.name };
  }

  /** The Privy subject a valid access token was issued to. */
  function privySubject(token: string): string | null {
    if (!privy) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [h, p, s] = parts as [string, string, string];
    if (decode(h).alg !== 'ES256') return null;
    const ok = privy.keys.some((key) => verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
    if (!ok) return null;
    const c = decode(p);
    const now = Date.now() / 1000;
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (c.iss !== 'privy.io' || !aud.includes(privy.appId)) return null;
    if (!(typeof c.exp === 'number' && c.exp > now)) return null;
    if (typeof c.nbf === 'number' && c.nbf > now + 60) return null;
    // Guest ids start with "g_", wallet ones with "w_"; a Privy subject must never be able to take one over.
    if (typeof c.sub !== 'string' || !c.sub || /^[gw]_/.test(c.sub)) return null;
    return c.sub;
  }
  function accountOf(sub: string): User {
    const known = Object.hasOwn(emails, sub) ? emails[sub] : undefined;
    return known ? { id: known.userId, name: known.name } : { id: sub, name: `player-${sub.slice(-4)}` };
  }
  function privyUser(token: string): User | null {
    const sub = privySubject(token);
    return sub === null ? null : accountOf(sub);
  }
  const hasEmail = (userId: string) => Object.values(emails).some((e) => e.userId === userId);

  const moved = new Set<string>(); // links that were used
  const KEY_TTL = 7 * 24 * 3600;
  // Lets the owner's sandboxed frame and socket reach unpublished versions; a frame cannot send headers.
  // A builder's key names their membership and dies with it.
  const gameMac = (gameId: string, exp: number, member = '') => sign(`draft:${gameId}:${exp}${member && `:${member}`}`).toString('base64url');

  return {
    draftKey(gameId: string, member?: string): string {
      const exp = Math.floor(Date.now() / 1000) + KEY_TTL;
      return `${exp}.${gameMac(gameId, exp, member)}${member ? `.${member}` : ''}`;
    },
    checkDraftKey(gameId: string, key: string | null): boolean {
      const [exp, mac, member, extra] = (key ?? '').split('.');
      if (!exp || !mac || member === '' || extra !== undefined || !(Number(exp) > Date.now() / 1000)) return false;
      if (member !== undefined && !isMember(gameId, member)) return false;
      const given = Buffer.from(mac);
      const want = Buffer.from(gameMac(gameId, Number(exp), member));
      return given.length === want.length && timingSafeEqual(given, want);
    },
    /** Lets somebody who may enter a game with a door load its published version, for six hours. Opens no draft. */
    playPass(gameId: string): string {
      const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
      return `p${exp}.${sign(`play:${gameId}:${exp}`).toString('base64url')}`;
    },
    checkPlayPass(gameId: string, key: string | null): boolean {
      const [exp, mac, extra] = (key ?? '').split('.');
      if (!exp?.startsWith('p') || !mac || extra !== undefined || !(Number(exp.slice(1)) > Date.now() / 1000)) return false;
      const given = Buffer.from(mac), want = Buffer.from(sign(`play:${gameId}:${Number(exp.slice(1))}`).toString('base64url'));
      return given.length === want.length && timingSafeEqual(given, want);
    },
    /** A link that signs one browser in to an account that is already here, made by whoever runs the server. Fifteen minutes, once. */
    moveCode(user: User): string {
      const body = Buffer.from(JSON.stringify({ id: user.id, name: user.name, exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url');
      return `${body}.${sign(`move:${body}`).toString('base64url')}`;
    },
    useMoveCode(code: unknown): User | null {
      const [body, mac, extra] = typeof code === 'string' && code.length < 1000 ? code.split('.') : [];
      if (!body || !mac || extra !== undefined || moved.has(body)) return null;
      const given = Buffer.from(mac, 'base64url'), want = sign(`move:${body}`);
      if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
      const { id, name, exp } = decode(body);
      if (!(exp > Date.now() / 1000)) return null;
      moved.add(body);
      return { id, name };
    },
    privyAppId: privy?.appId ?? null,
    hasEmail,
    /** Signs in with an email login, or adds it to the account that is signed in. Resolves with the account it opens from now on. */
    async useEmail(token: unknown, user: User | null): Promise<User> {
      let sub: string | null = null;
      try { sub = typeof token === 'string' ? privySubject(token) : null; } catch { /* not a token */ }
      if (sub === null) throw new HttpError(401, 'That login is not valid. Try again.');
      const subject = sub;
      return withLock('emails', async () => {
        const known = Object.hasOwn(emails, subject);
        const account = accountOf(subject);
        if (known && (!user || user.id === account.id)) return account;
        if (known) throw new HttpError(409, 'That login belongs to another account. Sign out and sign in with it.');
        const owner = user ?? account;
        if (hasEmail(owner.id)) throw new HttpError(409, 'This account has a Google or email login already');
        const next = { ...emails, [subject]: { userId: owner.id, name: owner.name, at: Date.now() } };
        await writeAtomic(emailFile, JSON.stringify(next));
        emails = next;
        return owner;
      });
    },
    issueGuest(name: unknown): { token: string; user: User } {
      return this.issue({ id: `g_${newId()}`, name: cleanText(name, 24) || 'Guest' });
    },
    /** A token for somebody who has just proved who they are. */
    issue(user: User): { token: string; user: User } {
      const body = Buffer.from(JSON.stringify({ ...user, exp: Math.floor(Date.now() / 1000) + GUEST_TTL })).toString('base64url');
      return { token: `${body}.${sign(body).toString('base64url')}`, user };
    },
    verifyToken(token: string): User | null {
      try {
        return guestUser(token) ?? privyUser(token);
      } catch {
        return null;
      }
    },
  };
}
export type Auth = Awaited<ReturnType<typeof createAuth>>;
