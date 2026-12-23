// The player's wallets, outside every game's reach. Finds browser wallets (Wallet Standard) and the Privy one, signs
// in with them, and answers what games ask. Nothing is signed here without a press in the wallet window, except what
// the player allowed beforehand by starting a play session.
import { getWallets } from '@wallet-standard/app';
import { api, type Holdings, type Item, type Network, type Prepared, type Shop } from './api.ts';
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
export type Answer = { ok: boolean; error?: string; warning?: string; signature?: string; state?: object };

/** What people do with a game's token on our own pages. A game cannot ask for these. */
export type OwnAsk =
  | { do: 'launch'; name: string; symbol: string; website: string; x: string }
  | { do: 'fund'; amount: string }
  | { do: 'trade'; side: 'buy' | 'sell'; amount: string; symbol: string; coin: string; out?: string; atLeast?: string; fee?: string }
  | { do: 'create'; name: string; symbol: string; supply: string; decimals: number } | { do: 'allow'; to: string; amount: string; mint: string };

type Desk = {
  signers: Signer[];
  networks: Network[];
  /** What the open window is about. */
  open: null | {
    game: string; ask: WalletAsk | OwnAsk; item?: Item; only?: Network; step: 'choose' | 'confirm' | 'signing' | 'waiting' | 'done'; since: number;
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

async function stateOf(game: string, requireShopRead = false): Promise<object> {
  const link = links.get(game);
  // Initial connection can still show the wallet if the shop is down.
  const read = api.shop(game);
  const [shop, held] = await Promise.all([requireShopRead ? read : read.catch(() => null), link ? api.holdings(link.network.id, link.address) as Promise<Holdings> : null]);
  if (!link || !held) return { address: null, network: null, sol: '0', tokens: [], session: null, shop };
  const s = live(game);
  return { address: link.address, network: { id: link.network.id, name: link.network.name, test: link.network.test }, ...held, session: s ? { to: s.to, mint: s.mint, left: s.left, ends: s.ends } : null, shop };
}
/** A failed balance or shop lookup cannot undo an action that has already succeeded. */
async function confirmed(game: string, signature?: string): Promise<Answer> {
  const result = { ok: true, ...(signature && { signature }) };
  let timer: number | ReturnType<typeof setTimeout> | undefined;
  try {
    const state = await Promise.race([
      stateOf(game, true),
      new Promise<never>((_, reject) => { timer = setTimeout(reject, 5000); }),
    ]);
    return { ...result, state };
  } catch {
    return { ...result, warning: 'Confirmed. Wallet information may be stale. Refresh before continuing.' };
  } finally {
    clearTimeout(timer);
  }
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
    if (ask.do === 'refresh') { const state = await stateOf(game) as { shop?: Shop | null }; return { ok: links.has(game) || !!state.shop, state }; }
    if (waiting >= 5) return { ok: false, error: 'Too many questions at once' };
    waiting++;
    const turn = queue.then(() => (ask.do === 'spend' ? spend(game, ask.amount) : ask.do === 'use' ? useItem(game, ask.id) : withWindow(game, ask)));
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

async function withWindow(game: string, ask: Exclude<WalletAsk, { do: 'spend' | 'refresh' | 'use' }>): Promise<Answer> {
  if (ask.do === 'end' && !sessions.has(game)) return { ok: true, state: await stateOf(game) };
  // after three times no, this game does not get to ask again until the page is reopened
  if ((refusals.get(game) ?? 0) >= 3) return { ok: false, error: 'The player does not want this game to ask' };
  if (!(await requireUser().catch(() => null))) return refuse(game);
  try {
    const shop = ask.do === 'buy' || ask.do === 'claim' ? await api.shop(game) : null;
    if (ask.do === 'buy') {
      const item = shop?.items.find((i) => i.id === ask.id);
      if (!item) return { ok: false, error: 'That is not for sale here' };
      if (item.price === '0') { await api.buy(game, item.id); return confirmed(game); } // made from things the player has: no money moves
    }
    let link = links.get(game);
    const only = shop ? desk.get().networks.find((n) => n.id === shop.network) : undefined;
    if (link && only && link.network.id !== only.id) link = undefined; // the shop is on another network
    if (!link || ask.do === 'connect') {
      desk.set({ open: { game, ask, only, step: 'choose', since: Date.now(), link } });
      if (!(await pressed())) return refuse(game);
      link = desk.get().open?.link;
      if (!link) return { ok: false, error: 'No wallet was chosen' };
      links.set(game, link);
      sessions.delete(game);
      if (ask.do === 'connect') return { ok: true, state: await stateOf(game) };
    }
    if (ask.do === 'prove') return (await proved(game, ask, link)) ? confirmed(game) : refuse(game);
    if (ask.do === 'buy') return await buy(game, ask, link);
    if (ask.do === 'claim') return await claim(game, ask, link);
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

async function transact(game: string, ask: Extract<WalletAsk, { do: 'send' | 'session' | 'end' | 'burn' }>, link: Link): Promise<Answer> {
  const { address: from, network } = link;
  const old = sessions.get(game);
  const key = ask.do === 'session' ? await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']) as CryptoKeyPair : null;
  const keyAddress = key ? await addressOf(key) : '';
  const want = ask.do === 'send' ? { do: 'send', from, to: ask.to, amount: ask.amount, mint: ask.mint }
    : ask.do === 'session' ? { do: 'session', from, key: keyAddress, amount: ask.amount, mint: ask.mint }
    : ask.do === 'burn' ? { do: 'burn', from, amount: ask.amount, mint: ask.mint }
    : { do: 'end', from, mint: old!.mint };
  const done = await approve(game, ask, link, async () => ({ prepared: await api.prepare(network.id, want) }));
  if (!done) return refuse(game);
  const { prepared } = done;
  const signature = await deliver(network.id, done.tx, prepared.lastValid);
  if (ask.do === 'session') sessions.set(game, { key: key!, address: keyAddress, to: ask.to, mint: ask.mint, left: ask.amount, ends: Date.now() + ask.minutes * 60_000, symbol: prepared.token?.symbol ?? '' });
  if (ask.do === 'end') sessions.delete(game);
  refusals.delete(game);
  return confirmed(game, signature);
}

/** Shows what is asked, waits for a yes, and has the wallet sign exactly that. Null when the player said no. */
async function approve<T extends { prepared: Prepared }>(game: string, ask: WalletAsk | OwnAsk, link: Link, make: () => Promise<T>, item?: Item): Promise<(T & { tx: string }) | null> {
  let made = await make();
  const at = Date.now();
  desk.set({ open: { game, ask, item, step: 'confirm', since: at, link, prepared: made.prepared } });
  if (!(await pressed())) return null;
  patch({ step: 'signing' });
  // a transaction is good for about a minute; a slow reader gets a fresh one for the very same thing
  if (Date.now() - at > 25_000) made = await make();
  const signed = await link.signer.signTransaction(link.address, bytes(made.prepared.tx), link.network.id);
  sameMessage(bytes(made.prepared.tx), signed);
  patch({ step: 'waiting' });
  return { ...made, tx: b64(signed) };
}

/** Makes sure the wallet is on the player's account, which is what doors and rewards go by. */
async function proved(game: string, ask: WalletAsk, link: Link): Promise<boolean> {
  if ((await api.wallets()).some((w) => w.address === link.address)) return true;
  desk.set({ open: { game, ask, step: 'confirm', since: Date.now(), link } });
  if (!(await pressed())) return false;
  patch({ step: 'signing' });
  await proveWallet(link.signer);
  return true;
}

async function buy(game: string, ask: Extract<WalletAsk, { id: string }>, link: Link): Promise<Answer> {
  const first = await api.buy(game, ask.id, link.address);
  const price = first.item.price;
  let ready: typeof first | null = first;
  const done = await approve(game, ask, link, async () => {
    const o = ready ?? await api.buy(game, ask.id, link.address);
    ready = null;
    if (!o.prepared || o.item.price !== price) throw new Error('The price has changed. Look again.');
    return { order: o.order, prepared: o.prepared };
  }, first.item);
  if (!done) return refuse(game);
  const { signature } = await api.payOrder(game, done.order, done.tx);
  patch({ signature });
  await closed(game, done.order, () => api.payOrder(game, done.order, done.tx));
  refusals.delete(game);
  return confirmed(game, signature);
}
async function claim(game: string, ask: Extract<WalletAsk, { id: string }>, link: Link): Promise<Answer> {
  if (!(await proved(game, ask, link))) return refuse(game);
  const { order } = await api.claim(game, ask.id, link.address);
  desk.set({ open: null }); // it is a gift: nothing to press, so nothing in the way of the game
  await closed(game, order);
  return confirmed(game);
}
async function useItem(game: string, id: string): Promise<Answer> {
  await api.useItem(game, id);
  return confirmed(game);
}
/** Watches an order until the server has closed it. */
async function closed(game: string, order: string, again?: () => Promise<unknown>): Promise<void> {
  for (let i = 1; i <= 90; i++) {
    await wait(i < 10 ? 700 : 2000);
    const { status } = await api.order(game, order).catch(() => ({ status: 'sent' }));
    if (status === 'done') return;
    if (status !== 'sent' && status !== 'open') throw new Error('It did not go through. Nothing was moved.');
    if (i % 5 === 0) await again?.().catch(() => {}); // the same one: it can only ever count once
  }
  throw new Error('No answer from the network yet. It will show up here once it is through.');
}

/** Steps from our own pages: makes or launches a token, trades it, or fills the reward pot. Resolves with the token, or null for no. */
export function ownTransaction(id: string, asked: OwnAsk, network: Network, from?: string): Promise<Prepared['token']> {
  const game = `own:${id}`, ask = { ...asked };
  const turn = queue.then(async () => {
    try {
      desk.set({ open: { game, ask, only: network, step: 'choose', since: Date.now() } });
      if (!(await pressed())) return null;
      const link = desk.get().open?.link;
      if (!link) return null;
      if (from && link.address !== from) throw new Error(`Use this wallet for it: ${short(from)}`);
      if (ask.do === 'launch') {
        const done = await approve(game, ask, link, async () => ({ prepared: await api.launch(id, { network: network.id, name: ask.name, symbol: ask.symbol, website: ask.website, x: ask.x, from: link.address }) }));
        if (!done) return null;
        for (let i = 0; i < 90; i++) {
          if (i % 5 === 0) await api.sendLaunch(id, done.tx); // the same one: it can only ever count once
          await wait(i < 10 ? 700 : 2000);
          const seen = await api.launched(id).catch(() => null);
          if (seen?.launch?.status === 'done') return done.prepared.token;
          if (seen && !seen.launch) throw new Error('It did not go through. Nothing was launched.');
        }
        throw new Error('No answer from the network yet. It will show up here once it is through.');
      }
      if (ask.do === 'fund') {
        let deposit = '';
        const done = await approve(game, ask, link, async () => {
          const d = await api.deposit(id, { network: network.id, from: link.address, amount: ask.amount });
          deposit = d.id;
          return { prepared: d.prepared };
        });
        if (!done) return null;
        for (let i = 0; i < 90; i++) {
          const { status } = await api.sendDeposit(id, deposit, done.tx).catch((e) => { if (i > 5) throw e; return { status: 'sent' }; }); // the same one: it can only ever count once
          if (status === 'done') return done.prepared.token;
          if (status === 'failed' || status === 'expired') throw new Error('It did not go through. Nothing was paid.');
          await wait(i < 10 ? 700 : 2000);
        }
        throw new Error('No answer from the network yet. It will show up here once it is through.');
      }
      if (ask.do === 'trade') {
        const done = await approve(game, ask, link, async () => {
          // made again for a slow reader, it still keeps what was promised the first time
          const t = await api.trade(id, { from: link.address, side: ask.side, amount: ask.amount, atLeast: ask.atLeast });
          if (!ask.atLeast) Object.assign(ask, { amount: t.pays, out: t.out, atLeast: t.atLeast, fee: t.fee });
          return { prepared: t.prepared };
        });
        if (!done) return null;
        await deliver(network.id, done.tx, done.prepared.lastValid);
        return done.prepared.token;
      }
      const want = ask.do === 'create' ? { ...ask, from: link.address } : { do: 'session', from: link.address, key: ask.to, amount: ask.amount, mint: ask.mint };
      const done = await approve(game, ask, link, async () => ({ prepared: await api.prepare(network.id, want) }));
      if (!done) return null;
      await deliver(network.id, done.tx, done.prepared.lastValid);
      return done.prepared.token;
    } finally {
      decide = null;
      desk.set({ open: null });
    }
  });
  queue = turn.catch(() => {});
  return turn;
}

/** Pays within a session. The chain keeps the limit; who is paid and until when is kept here. */
async function spend(game: string, amount: string): Promise<Answer> {
  const s = live(game), link = links.get(game);
  if (!s || !link) return { ok: false, error: 'There is no play session. Start one first.' };
  const p = await api.prepare(link.network.id, { do: 'spend', from: link.address, key: s.address, to: s.to, amount, mint: s.mint });
  const { signature } = await signAs(s, p.tx);
  const sent = await deliver(link.network.id, signature, p.lastValid);
  s.left = minus(s.left, amount);
  return confirmed(game, sent);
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
