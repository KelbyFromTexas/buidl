// The player's wallets, outside every game's reach. Finds browser wallets (Wallet Standard) and the Privy one, signs
// in with them, and answers what games ask. Nothing is signed here without a press in the wallet window, except what
// the player allowed beforehand by starting a play session.
import { getWallets } from '@wallet-standard/app';
import { api, type Holdings, type Network, type Prepared } from './api.ts';
import { adoptSession, auth, requireUser } from './auth.ts';
import type { WalletAsk } from './protocol.ts';
import { createStore } from './store.ts';

export type Signer = {
  name: string;
  icon?: string;
  /** Asks the wallet to open up; resolves with the address to use. */
  connect(): Promise<string>;
  signMessage(address: string, text: Uint8Array): Promise<Uint8Array>;
  signTransaction(address: string, tx: Uint8Array, network: string): Promise<Uint8Array>;
};
type Session = { key: CryptoKeyPair; address: string; to: string; mint: string; left: string; ends: number; symbol: string };
type Link = { signer: Signer; address: string; network: Network };
export type Answer = { ok: boolean; error?: string; signature?: string; state?: object };

type Desk = {
  signers: Signer[];
  networks: Network[];
  /** What the open window is about. */
  open: null | {
    game: string; ask: WalletAsk; step: 'choose' | 'confirm' | 'signing' | 'waiting' | 'done'; since: number;
    link?: Link; prepared?: Prepared; error?: string; signature?: string;
  };
};
export const desk = createStore<Desk>({ signers: [], networks: [], open: null });

const b64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(''));
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const said = (e: unknown) => (e instanceof Error && e.message ? e.message.slice(0, 200) : 'The wallet said no');

// ---- finding wallets ----
let privySigner: Signer | null = null;
let started = false;
export function startWallets(networks: Network[]) {
  desk.set({ networks });
  if (started) return;
  started = true;
  const registry = getWallets();
  const look = () => desk.set({ signers: [...(privySigner ? [privySigner] : []), ...registry.get().flatMap(standard)] });
  registry.on('register', look);
  registry.on('unregister', look);
  relook = look;
  look();
}
let relook = () => {};
export function setPrivySigner(s: Signer | null) {
  privySigner = s;
  relook();
}
function standard(w: ReturnType<ReturnType<typeof getWallets>['get']>[number]): Signer[] {
  const f = w.features as Record<string, any>;
  if (!w.chains.some((c) => c.startsWith('solana:')) || !f['standard:connect'] || !f['solana:signTransaction'] || !f['solana:signMessage']) return [];
  const account = (address: string) => {
    const a = w.accounts.find((x) => x.address === address);
    if (!a) throw new Error('The wallet switched to another account. Connect again.');
    return a;
  };
  return [{
    name: w.name, icon: w.icon,
    connect: async () => {
      const { accounts } = await f['standard:connect'].connect();
      const a = accounts[0] ?? w.accounts[0];
      if (!a) throw new Error('The wallet shared no account');
      return a.address;
    },
    signMessage: async (address, message) => (await f['solana:signMessage'].signMessage({ account: account(address), message }))[0].signature,
    signTransaction: async (address, transaction, network) =>
      (await f['solana:signTransaction'].signTransaction({ account: account(address), transaction, chain: `solana:${network}` }))[0].signedTransaction,
  }];
}

// ---- wallets and the account ----
/** Proves the wallet is yours: adds it to your account, or signs you in when you are signed out. */
export async function proveWallet(signer: Signer): Promise<void> {
  const address = await signer.connect();
  const before = auth.get().user?.id;
  const { text, nonce } = await api.walletAsk(address);
  const signature = b64(await signer.signMessage(address, new TextEncoder().encode(text)));
  const r = await api.walletProve(nonce, signature);
  if (r.token && !before) adoptSession(r.token, r.user);
}

// ---- what games ask ----
const links = new Map<string, Link>(); // game -> the wallet the player let it see, until the page is left
const sessions = new Map<string, Session>();
const refusals = new Map<string, number>();
let decide: ((yes: boolean) => void) | null = null;
let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;

const pressed = () => new Promise<boolean>((r) => (decide = r));
export const answerDesk = (yes: boolean) => { const d = decide; decide = null; d?.(yes); };
const patch = (o: Partial<NonNullable<Desk['open']>>) => { const { open } = desk.get(); if (open) desk.set({ open: { ...open, ...o } }); };

async function stateOf(game: string): Promise<object> {
  const link = links.get(game);
  if (!link) return { address: null, network: null, sol: '0', tokens: [], session: null };
  const held: Holdings = await api.holdings(link.network.id, link.address);
  const s = live(game);
  return { address: link.address, network: { id: link.network.id, name: link.network.name, test: link.network.test }, ...held, session: s ? { to: s.to, mint: s.mint, left: s.left, ends: s.ends } : null };
}
function live(game: string): Session | undefined {
  const s = sessions.get(game);
  if (s && s.ends > Date.now()) return s;
  sessions.delete(game);
  return undefined;
}

/** The one door for games. Always answers, never throws. */
export async function askWallet(game: string, ask: WalletAsk | null): Promise<Answer> {
  if (!ask) return { ok: false, error: 'That is not something a wallet can do. Check the address and the amount.' };
  try {
    if (ask.do === 'refresh') return { ok: links.has(game), state: await stateOf(game) };
    if (waiting >= 5) return { ok: false, error: 'Too many questions at once' };
    waiting++;
    const turn = queue.then(() => (ask.do === 'spend' ? spend(game, ask.amount) : withWindow(game, ask)));
    queue = turn.catch(() => {}).finally(() => waiting--);
    return await turn;
  } catch (e) {
    return { ok: false, error: said(e) };
  }
}
export function leaveGame(game: string) {
  links.delete(game);
  sessions.delete(game);
  refusals.delete(game);
  if (desk.get().open?.game === game) answerDesk(false);
}

async function withWindow(game: string, ask: Exclude<WalletAsk, { do: 'spend' | 'refresh' }>): Promise<Answer> {
  if (ask.do === 'end' && !sessions.has(game)) return { ok: true, state: await stateOf(game) };
  // after three times no, this game does not get to ask again until the page is reopened
  if ((refusals.get(game) ?? 0) >= 3) return { ok: false, error: 'The player does not want this game to ask' };
  if (!(await requireUser().catch(() => null))) return refuse(game);
  try {
    let link = links.get(game);
    if (!link || ask.do === 'connect') {
      desk.set({ open: { game, ask, step: 'choose', since: Date.now(), link } });
      if (!(await pressed())) return refuse(game);
      link = desk.get().open?.link;
      if (!link) return { ok: false, error: 'No wallet was chosen' };
      links.set(game, link);
      sessions.delete(game);
      if (ask.do === 'connect') return { ok: true, state: await stateOf(game) };
    }
    return await transact(game, ask, link);
  } finally {
    decide = null;
    desk.set({ open: null });
  }
}
function refuse(game: string): Answer {
  refusals.set(game, (refusals.get(game) ?? 0) + 1);
  return { ok: false, error: 'The player said no' };
}

/** Called by the window when a wallet is picked. */
export async function pick(signer: Signer, network: Network) {
  patch({ error: undefined });
  try {
    const address = await signer.connect();
    patch({ link: { signer, address, network } });
    answerDesk(true);
  } catch (e) {
    patch({ error: said(e) });
  }
}

async function transact(game: string, ask: Extract<WalletAsk, { do: 'send' | 'session' | 'end' }>, link: Link): Promise<Answer> {
  const { address: from, network, signer } = link;
  const old = sessions.get(game);
  const key = ask.do === 'session' ? await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']) as CryptoKeyPair : null;
  const keyAddress = key ? await addressOf(key) : '';
  const want = ask.do === 'send' ? { do: 'send', from, to: ask.to, amount: ask.amount, mint: ask.mint }
    : ask.do === 'session' ? { do: 'session', from, key: keyAddress, amount: ask.amount, mint: ask.mint }
    : { do: 'end', from, mint: old!.mint };
  let prepared = await api.prepare(network.id, want);
  let at = Date.now();
  desk.set({ open: { game, ask, step: 'confirm', since: at, link, prepared } });
  if (!(await pressed())) return refuse(game);
  patch({ step: 'signing' });
  // a transaction is good for about a minute; a slow reader gets a fresh one for the very same thing
  if (Date.now() - at > 25_000) { prepared = await api.prepare(network.id, want); at = Date.now(); }
  const signed = await signer.signTransaction(from, bytes(prepared.tx), network.id);
  sameMessage(bytes(prepared.tx), signed);
  patch({ step: 'waiting' });
  const signature = await deliver(network.id, b64(signed), prepared.lastValid);
  if (ask.do === 'session') sessions.set(game, { key: key!, address: keyAddress, to: ask.to, mint: ask.mint, left: ask.amount, ends: Date.now() + ask.minutes * 60_000, symbol: prepared.token?.symbol ?? '' });
  if (ask.do === 'end') sessions.delete(game);
  refusals.delete(game);
  return { ok: true, signature, state: await stateOf(game) };
}

/** Pays within a session. The chain keeps the limit; who is paid and until when is kept here. */
async function spend(game: string, amount: string): Promise<Answer> {
  const s = live(game), link = links.get(game);
  if (!s || !link) return { ok: false, error: 'There is no play session. Start one first.' };
  const p = await api.prepare(link.network.id, { do: 'spend', from: link.address, key: s.address, to: s.to, amount, mint: s.mint });
  const { signature } = await signAs(s, p.tx);
  const sent = await deliver(link.network.id, signature, p.lastValid);
  s.left = minus(s.left, amount);
  return { ok: true, signature: sent, state: await stateOf(game) };
}

/** Sends, then watches until it is certain what happened. */
async function deliver(network: string, tx: string, lastValid: string): Promise<string> {
  const { signature } = await api.sendTx(network, tx);
  patch({ signature });
  for (let i = 1; ; i++) {
    await wait(i < 10 ? 700 : 2000);
    const { status } = await api.txStatus(network, signature, lastValid).catch(() => ({ status: 'waiting' }));
    if (status === 'done') return signature;
    if (status === 'failed') throw new Error('The network refused it. Nothing was moved.');
    if (status === 'expired') throw new Error('It took too long and was dropped. Nothing was moved.');
    if (i % 5 === 0) await api.sendTx(network, tx).catch(() => {}); // the same one: it can only ever count once
    if (i > 90) throw new Error('No answer from the network yet. Check your wallet before trying again.');
  }
}

// ---- small parts ----
/** Splits a transaction into its signatures and the message they sign. */
function split(tx: Uint8Array) {
  const n = tx[0]!; // never more than a handful, so always one byte
  return { n, message: tx.subarray(1 + n * 64) };
}
function sameMessage(a: Uint8Array, b: Uint8Array) {
  const x = split(a).message, y = split(b).message;
  if (x.length !== y.length || x.some((v, i) => v !== y[i])) throw new Error('The wallet changed the transaction, so it was not sent');
}
async function addressOf(key: CryptoKeyPair) {
  const { getAddressFromPublicKey } = await import('@solana/kit');
  return getAddressFromPublicKey(key.publicKey) as Promise<string>;
}
async function signAs(s: Session, wire: string) {
  const { getTransactionDecoder, getBase64EncodedWireTransaction, partiallySignTransaction } = await import('@solana/kit');
  const tx = await partiallySignTransaction([s.key], getTransactionDecoder().decode(bytes(wire)));
  return { signature: getBase64EncodedWireTransaction(tx as never) as string };
}
/** Exact subtraction of plain decimal texts. */
export function minus(a: string, b: string): string {
  const d = Math.max(a.split('.')[1]?.length ?? 0, b.split('.')[1]?.length ?? 0);
  const n = (s: string) => BigInt(s.split('.')[0]! + (s.split('.')[1] ?? '').padEnd(d, '0'));
  const left = n(a) - n(b);
  if (left <= 0n) return '0';
  const t = left.toString().padStart(d + 1, '0');
  return d ? `${t.slice(0, -d)}.${t.slice(-d)}`.replace(/\.?0+$/, '') : t;
}
