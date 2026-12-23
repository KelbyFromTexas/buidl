// Which wallet belongs to which account, proved by a signed sentence. A wallet that is linked can sign in to the account.
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import path from 'node:path';
import { getBase58Encoder, isAddress } from '@solana/kit';
import type { User } from './auth.ts';
import { HttpError } from './errors.ts';
import { dataDir, newId, readJson, withLock, writeAtomic } from './files.ts';

type Linked = { userId: string; name: string; at: number };
const MAX_WALLETS = 5;
const TTL = 5 * 60_000;
const file = () => path.join(dataDir(), 'wallets.json');
const all = () => readJson<Record<string, Linked>>(file(), {});

// asked, not yet answered; each can be answered once
const asked = new Map<string, { address: string; text: string; userId: string | null; ends: number }>();

/** The sentence to sign. It names this site, and what games may ask to sign always starts differently. */
export function challenge(site: string, address: unknown, user: User | null): { text: string; nonce: string } {
  if (typeof address !== 'string' || !isAddress(address)) throw new HttpError(400, 'That is not a Solana address');
  const now = Date.now();
  for (const [n, c] of asked) if (c.ends < now || asked.size > 5000) asked.delete(n);
  const nonce = randomBytes(16).toString('hex');
  const text = `${new URL(site).host} wants you to sign in with your Solana account:\n${address}\n\n`
    + `${user ? 'Add this wallet to my Genie account' : 'Sign in to Genie'}. This costs nothing and moves nothing.\n\n`
    + `URI: ${site}\nVersion: 1\nNonce: ${nonce}\nIssued At: ${new Date(now).toISOString()}\nExpiration Time: ${new Date(now + TTL).toISOString()}`;
  asked.set(nonce, { address, text, userId: user?.id ?? null, ends: now + TTL });
  return { text, nonce };
}

const SPKI = Buffer.from('302a300506032b6570032100', 'hex'); // what comes before a raw Ed25519 key
function signedBy(address: string, text: string, signature: unknown): boolean {
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return false;
  try {
    const key = createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(getBase58Encoder().encode(address))]), format: 'der', type: 'spki' });
    return verify(null, Buffer.from(text), key, Buffer.from(signature, 'base64'));
  } catch { return false; }
}

/** Links the wallet to the signed-in account, or finds (or makes) the account it signs in to. */
export async function prove(nonce: unknown, signature: unknown, user: User | null): Promise<User> {
  const c = typeof nonce === 'string' ? asked.get(nonce) : undefined;
  if (typeof nonce === 'string') asked.delete(nonce);
  if (!c || c.ends < Date.now() || c.userId !== (user?.id ?? null)) throw new HttpError(400, 'That took too long. Try again.');
  if (!signedBy(c.address, c.text, signature)) throw new HttpError(401, 'The signature does not match that wallet');
  return withLock('wallets', async () => {
    const wallets = await all();
    const known = wallets[c.address];
    if (user) {
      if (known?.userId === user.id) return user;
      if (known) throw new HttpError(409, 'That wallet belongs to another account. Sign out and sign in with it.');
      if (Object.values(wallets).filter((w) => w.userId === user.id).length >= MAX_WALLETS) throw new HttpError(429, `An account can have ${MAX_WALLETS} wallets`);
    } else if (known) return { id: known.userId, name: known.name };
    const owner = user ?? { id: `w_${newId()}`, name: `${c.address.slice(0, 4)}…${c.address.slice(-4)}` };
    await writeAtomic(file(), JSON.stringify({ ...wallets, [c.address]: { userId: owner.id, name: owner.name, at: Date.now() } }));
    return owner;
  });
}

export async function walletsOf(userId: string): Promise<{ address: string; at: number }[]> {
  return Object.entries(await all()).filter(([, w]) => w.userId === userId).map(([address, { at }]) => ({ address, at }));
}
export function unlink(userId: string, address: string): Promise<void> {
  return withLock('wallets', async () => {
    const wallets = await all();
    if (!Object.hasOwn(wallets, address) || wallets[address]!.userId !== userId) throw new HttpError(404, 'That wallet is not linked');
    if (userId.startsWith('w_') && (await walletsOf(userId)).length === 1) throw new HttpError(400, 'This wallet is the only way into your account, so it stays');
    delete wallets[address];
    await writeAtomic(file(), JSON.stringify(wallets));
  });
}
