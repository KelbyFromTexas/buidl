// Solana, for games. The server builds every transaction from a few named wishes, tries it out, and passes on what
// the player's own wallet signed. It holds no player's key. The one key it may hold pays fees, on test networks only.
import * as k from '@solana/kit';
import { getCreateAccountInstruction, getTransferSolInstruction, SYSTEM_PROGRAM_ADDRESS } from '@solana-program/system';
import { getAddMemoInstruction, LEGACY_MEMO_PROGRAM_ADDRESS_V3 } from '@solana-program/memo';
import * as t from '@solana-program/token';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './errors.ts';
import { dataDir } from './files.ts';
import { takePaidRun } from './limits.ts';
import { cleanText } from './store.ts';

export type Network = { id: string; name: string; url: string; test: boolean; sends: boolean; launches?: boolean };
export type Holding = { mint: string; amount: string; decimals: number; name: string; symbol: string; nft: boolean };
export type Intent =
  | { do: 'send'; from: string; to: string; amount: string; mint?: string }
  | { do: 'session'; from: string; key: string; amount: string; mint: string }
  | { do: 'end'; from: string; mint: string }
  | { do: 'burn'; from: string; mint: string; amount: string }
  | { do: 'create'; from: string; name: string; symbol: string; decimals: number; supply: string }
  | { do: 'spend'; from: string; key: string; to: string; amount: string; mint: string };
export type Prepared = { tx: string; network: string; lastValid: string; fee: string; sponsored: boolean; opensAccount: boolean; token: { mint: string; symbol: string; decimals: number } | null };

const TOKEN_2022 = k.address('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
const METADATA = k.address('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const PROGRAMS: k.Address[] = [t.TOKEN_PROGRAM_ADDRESS, TOKEN_2022];
const MIN_SPONSOR = 20_000_000n; // lamports kept back, so sponsoring stops before the account is empty

const NAMES: Record<string, { name: string; url: string; test: boolean }> = {
  localnet: { name: 'Local test chain', url: 'http://127.0.0.1:8899', test: true },
  devnet: { name: 'Solana test network', url: 'https://api.devnet.solana.com', test: true },
  mainnet: { name: 'Solana', url: 'https://api.mainnet-beta.solana.com', test: false },
};
/** The real network can be looked at; what games ask for is sent there only with SOLANA_MAINNET_SENDS=1, and the games' own
 *  tokens are launched and traded there only with SOLANA_MAINNET_LAUNCHES=1. */
export function networksFromEnv(env = process.env): Network[] {
  return (env.SOLANA_NETWORKS || 'devnet,mainnet').split(',').map((s) => s.trim()).filter((id) => Object.hasOwn(NAMES, id)).map((id) => {
    const n = NAMES[id]!;
    return { id, ...n, url: env[`SOLANA_${id.toUpperCase()}_URL`] || n.url, sends: n.test || env.SOLANA_MAINNET_SENDS === '1', launches: n.test || env.SOLANA_MAINNET_LAUNCHES === '1' };
  });
}

const account = (s: unknown, what = 'address'): k.Address => {
  if (typeof s !== 'string' || !k.isAddress(s)) throw new HttpError(400, `That is not a Solana ${what}`);
  return s;
};
/** "1.5" with 6 decimals is 1500000. Text all the way, so nothing is ever rounded. */
export function units(amount: unknown, decimals: number): bigint {
  const m = /^(\d{1,20})(?:\.(\d{1,18}))?$/.exec(String(amount));
  if (!m) throw new HttpError(400, 'The amount must be a plain number, like 1.5');
  const part = (m[2] ?? '').replace(/0+$/, '');
  if (part.length > decimals) throw new HttpError(400, `At most ${decimals} digits after the point`);
  const n = BigInt(m[1]! + part.padEnd(decimals, '0'));
  if (n <= 0n || n >= 1n << 64n) throw new HttpError(400, 'That amount is out of range');
  return n;
}
export function shown(amount: bigint, decimals: number): string {
  const s = amount.toString().padStart(decimals + 1, '0');
  return decimals ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}`.replace(/\.?0+$/, '') : s;
}

/** Name and symbol from a Metaplex metadata account: fixed places, then two length-prefixed texts. */
function readNames(b: Buffer): { name: string; symbol: string } | null {
  try {
    if (b[0] !== 4) return null;
    let at = 65;
    const next = (max: number) => { const n = b.readUInt32LE(at); if (n > 200) throw new Error('long'); at += 4 + n; return cleanText(b.toString('utf8', at - n, at).replaceAll('\0', ''), max); };
    return { name: next(40), symbol: next(12) };
  } catch { return null; }
}

const str = (s: string) => { const b = Buffer.from(s, 'utf8'), n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([n, b]); };
/** Metaplex "create metadata, version 3": a name and symbol, no creators, no royalties, and never changeable. */
function nameInstruction(metadata: k.Address, mint: k.Address, owner: k.TransactionSigner, name: string, symbol: string): k.Instruction {
  return {
    programAddress: METADATA,
    accounts: [
      { address: metadata, role: k.AccountRole.WRITABLE }, { address: mint, role: k.AccountRole.READONLY },
      { address: owner.address, role: k.AccountRole.READONLY_SIGNER }, { address: owner.address, role: k.AccountRole.WRITABLE_SIGNER },
      { address: owner.address, role: k.AccountRole.READONLY }, { address: SYSTEM_PROGRAM_ADDRESS, role: k.AccountRole.READONLY },
    ],
    data: new Uint8Array(Buffer.concat([Buffer.from([33]), str(name), str(symbol), str(''), Buffer.from([0, 0, 0, 0, 0, 0, 0])])),
  };
}

/** A key of the site's own, kept in a file only it can read, and made the first time it is needed. */
export async function savedKey(file: string): Promise<k.KeyPairSigner> {
  const saved = await readFile(file, 'utf8').catch(() => null);
  if (saved) return k.createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(saved)));
  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) as CryptoKeyPair;
  const bytes = [...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).slice(-32), ...new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))];
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(bytes), { flag: 'wx', mode: 0o600 });
  await chmod(file, 0o600);
  return k.createKeyPairSignerFromBytes(new Uint8Array(bytes));
}

export type ChainOptions = { networks: Network[]; sponsor?: boolean; sponsorPerUser?: number; sponsorPerDay?: number };

export function createChain(o: ChainOptions) {
  const rpcs = new Map(o.networks.map((n) => [n.id, k.createSolanaRpc(n.url)]));
  const names = new Map<string, { name: string; symbol: string }>();
  let sponsor: Promise<k.KeyPairSigner> | null = null;

  /** Transactions this site's own modules built a moment ago: these may go out wherever such a module works, whatever games may ask for. */
  const built = new Map<string, number>();
  const nameOf = (tx: { messageBytes: unknown }) => createHash('sha256').update(tx.messageBytes as Uint8Array).digest('hex');
  function isOurs(wire: string): boolean {
    try { return built.has(nameOf(k.getTransactionDecoder().decode(Buffer.from(wire, 'base64')))); } catch { return false; }
  }
  /** `ours`: built by this site's own modules, which decide for themselves whether they are switched on. */
  function on(id: unknown, sending = false, ours = false) {
    const net = o.networks.find((n) => n.id === id);
    if (!net) throw new HttpError(400, 'That network is not available here');
    if (sending && !net.sends && !ours) throw new HttpError(403, `Sending on ${net.name} is switched off. Use the test network.`);
    return { net, rpc: rpcs.get(net.id)! };
  }
  /** Network trouble is the network's, and says so. */
  async function ask<T>(request: { send(o?: { abortSignal?: AbortSignal }): Promise<T> }): Promise<T> {
    try {
      return await request.send({ abortSignal: AbortSignal.timeout(15_000) });
    } catch (err) {
      console.error('solana:', (err as Error).message);
      throw new HttpError(502, 'Solana did not answer. Try again in a moment.');
    }
  }

  function sponsorKey(): Promise<k.KeyPairSigner> {
    return (sponsor ??= savedKey(path.join(dataDir(), 'sponsor.json')));
  }

  async function mintInfo(rpc: k.Rpc<k.SolanaRpcApi>, mint: k.Address) {
    const { value } = await ask(rpc.getAccountInfo(mint, { encoding: 'jsonParsed' }));
    const data = value?.data as any;
    if (!value || !PROGRAMS.includes(value.owner) || data?.parsed?.type !== 'mint') throw new HttpError(400, 'That is not a token on this network');
    // these can take a cut or run code of their own, so what the player is shown would not be what happens
    const odd = (data.parsed.info.extensions ?? []).find((e: any) => ['transferFeeConfig', 'transferHook', 'confidentialTransferMint', 'permanentDelegate', 'nonTransferable', 'pausableConfig'].includes(e.extension));
    if (odd) throw new HttpError(400, 'That token has special transfer rules, which games cannot use yet');
    return { program: value.owner, decimals: data.parsed.info.decimals as number };
  }
  async function namesOf(network: string, rpc: k.Rpc<k.SolanaRpcApi>, mints: k.Address[]) {
    const unknown = mints.filter((m) => !names.has(`${network} ${m}`)).slice(0, 100);
    if (unknown.length) {
      const enc = k.getAddressEncoder();
      const pdas = await Promise.all(unknown.map(async (m) => (await k.getProgramDerivedAddress({ programAddress: METADATA, seeds: ['metadata', enc.encode(METADATA), enc.encode(m)] }))[0]));
      const { value } = await ask(rpc.getMultipleAccounts(pdas, { encoding: 'base64' }));
      if (names.size > 20_000) names.clear();
      value.forEach((a, i) => {
        const said = a && a.owner === METADATA ? readNames(Buffer.from((a.data as unknown as [string])[0], 'base64')) : null;
        names.set(`${network} ${unknown[i]}`, said ?? { name: '', symbol: '' });
      });
      // newer tokens, such as those of pump.fun, carry their name themselves
      const rest = unknown.filter((m) => !names.get(`${network} ${m}`)!.name);
      if (rest.length) (await ask(rpc.getMultipleAccounts(rest, { encoding: 'jsonParsed' }))).value.forEach((a, i) => {
        const own = (a?.data as any)?.parsed?.info?.extensions?.find((e: any) => e.extension === 'tokenMetadata')?.state;
        if (own && own.mint === rest[i]) names.set(`${network} ${rest[i]}`, { name: cleanText(own.name, 40), symbol: cleanText(own.symbol, 12) });
      });
    }
    return (m: string) => names.get(`${network} ${m}`) ?? { name: '', symbol: '' };
  }

  /** Makes one transaction of these steps, tries it out, and signs it with the keys given. `rich`: the site pays the fee. */
  async function seal(net: Network, rpc: k.Rpc<k.SolanaRpcApi>, userId: string, payer: k.Address, ix: k.Instruction[], signers: k.KeyPairSigner[], pays: k.KeyPairSigner | null) {
    const { value: life } = await ask(rpc.getLatestBlockhash());
    const message = k.pipe(
      k.createTransactionMessage({ version: 0 }),
      (m) => k.setTransactionMessageFeePayer(pays?.address ?? payer, m),
      (m) => k.setTransactionMessageLifetimeUsingBlockhash(life, m),
      (m) => k.appendTransactionMessageInstructions(ix, m),
    );
    let tx = k.compileTransaction(message);
    const { value: tried } = await ask(rpc.simulateTransaction(k.getBase64EncodedWireTransaction(tx as never), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false }));
    if (tried.err) throw new HttpError(400, why(tried.err, tried.logs ?? []));
    if (pays) {
      // counted before it is signed: a signature given away is a fee we may owe
      await takePaidRun(userId, o.sponsorPerUser ?? 100, o.sponsorPerDay ?? 2000, 'sponsored', 'This site has paid all the fees it can today');
      tx = await k.partiallySignTransaction([pays.keyPair], tx) as typeof tx;
    }
    if (signers.length) tx = await k.partiallySignTransaction(signers.map((s) => s.keyPair), tx) as typeof tx;
    return { tx: k.getBase64EncodedWireTransaction(tx as never) as string, network: net.id, lastValid: String(life.lastValidBlockHeight), fee: shown(BigInt(Object.keys(tx.signatures).length) * 5000n, 9), sponsored: !!pays };
  }

  /** `order`: written into the transaction, so two orders for the same thing are never one and the same payment. */
  async function build(network: unknown, userId: string, w: Intent, order = '', opens = false): Promise<Prepared> {
    const { net, rpc } = on(network, true);
    const from = account(w.from);
    const to = w.do === 'send' || w.do === 'spend' ? account(w.to) : null;
    const key = w.do === 'session' || w.do === 'spend' ? account(w.key, 'key') : null;
    const pays = o.sponsor && net.test ? await sponsorKey() : null;
    if (pays && [from, to, key].includes(pays.address)) throw new HttpError(400, 'That address belongs to this site');
    if (to === from) throw new HttpError(400, 'That is the same wallet');
    const ix: k.Instruction[] = [];
    let token: Prepared['token'] = null;
    let opensAccount = false;
    let made: k.KeyPairSigner | null = null;
    if (w.do === 'create') {
      const name = cleanText(w.name, 32), symbol = cleanText(w.symbol, 10), { decimals } = w;
      if (!name || !symbol || Buffer.byteLength(name) > 32 || Buffer.byteLength(symbol) > 10) throw new HttpError(400, 'A token needs a name (32 letters) and a short symbol (10 letters)');
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > 9) throw new HttpError(400, 'Decimals go from 0 to 9');
      const amount = units(w.supply, decimals);
      made = await k.generateKeyPairSigner(); // signs its own birth just below, and is then forgotten
      const mint = made.address, owner = k.createNoopSigner(from), space = t.getMintSize(), enc = k.getAddressEncoder();
      const [ata] = await t.findAssociatedTokenPda({ owner: from, mint, tokenProgram: t.TOKEN_PROGRAM_ADDRESS });
      const [metadata] = await k.getProgramDerivedAddress({ programAddress: METADATA, seeds: ['metadata', enc.encode(METADATA), enc.encode(mint)] });
      ix.push(
        getCreateAccountInstruction({ payer: owner, newAccount: k.createNoopSigner(mint), space, lamports: await ask(rpc.getMinimumBalanceForRentExemption(BigInt(space))), programAddress: t.TOKEN_PROGRAM_ADDRESS }),
        t.getInitializeMint2Instruction({ mint, decimals, mintAuthority: from }), // nobody can ever freeze it
        t.getCreateAssociatedTokenIdempotentInstruction({ payer: owner, ata, owner: from, mint }),
        t.getMintToInstruction({ mint, token: ata, mintAuthority: owner, amount }),
        nameInstruction(metadata, mint, owner, name, symbol),
        t.getSetAuthorityInstruction({ owned: mint, owner, authorityType: t.AuthorityType.MintTokens, newAuthority: null }), // and nobody can ever make more
      );
      token = { mint, symbol, decimals };
    } else if (w.do === 'send' && !w.mint) ix.push(getTransferSolInstruction({ source: k.createNoopSigner(from), destination: to!, amount: units(w.amount, 9) }));
    else {
      const mint = account(w.mint, 'token');
      const { program, decimals } = await mintInfo(rpc, mint);
      const ata = async (owner: k.Address) => (await t.findAssociatedTokenPda({ owner, mint, tokenProgram: program }))[0];
      const mine = await ata(from);
      const at = { programAddress: program };
      const nameOf = await namesOf(net.id, rpc, [mint]);
      token = { mint, symbol: nameOf(mint).symbol, decimals };
      if (w.do === 'end') ix.push(t.getRevokeInstruction({ source: mine, owner: k.createNoopSigner(from) }, at));
      else if (w.do === 'session') ix.push(t.getApproveCheckedInstruction({ source: mine, mint, delegate: key!, owner: k.createNoopSigner(from), amount: units(w.amount, decimals), decimals }, at));
      else if (w.do === 'burn') ix.push(t.getBurnCheckedInstruction({ account: mine, mint, authority: k.createNoopSigner(from), amount: units(w.amount, decimals), decimals }, at));
      else {
        if (k.isOffCurveAddress(to!)) throw new HttpError(400, 'Tokens can only go to a wallet');
        const theirs = await ata(to!);
        opensAccount = !(await ask(rpc.getAccountInfo(theirs, { encoding: 'base64' }))).value;
        const signer = k.createNoopSigner(w.do === 'spend' ? key! : from);
        if (opensAccount && w.do === 'spend' && !opens) throw new HttpError(400, 'The receiver has never held this token. Send it once by hand first.');
        if (opensAccount) ix.push(t.getCreateAssociatedTokenIdempotentInstruction({ payer: opens && pays ? k.createNoopSigner(pays.address) : signer, ata: theirs, owner: to!, mint, tokenProgram: program }));
        ix.push(t.getTransferCheckedInstruction({ source: mine, mint, destination: theirs, authority: signer, amount: units(w.amount, decimals), decimals }, at));
      }
    }
    if (order) ix.push(getAddMemoInstruction({ memo: `genie order ${order}` }, { programAddress: LEGACY_MEMO_PROGRAM_ADDRESS_V3 }));
    const rich = pays ? (await ask(rpc.getBalance(pays.address))).value > MIN_SPONSOR : false;
    if (key && !rich) throw new HttpError(503, 'This needs the site to pay the fees, and it cannot right now');
    return { ...(await seal(net, rpc, userId, from, ix, made ? [made] : [], rich ? pays : null)), opensAccount, token };
  }

  return {
    networks: o.networks.map(({ id, name, test, sends }) => ({ id, name, test, sends, sponsored: !!o.sponsor && test })),
    sponsorAddress: async () => (o.sponsor ? (await sponsorKey()).address : null),

    /** What an address holds. Things with a supply of one are NFTs. */
    async holdings(network: unknown, owner: unknown): Promise<{ sol: string; tokens: Holding[] }> {
      const { net, rpc } = on(network);
      const who = account(owner);
      const [sol, ...lists] = await Promise.all([ask(rpc.getBalance(who)), ...PROGRAMS.map((programId) => ask(rpc.getTokenAccountsByOwner(who, { programId }, { encoding: 'jsonParsed' })))]);
      const held = new Map<string, { amount: bigint; decimals: number }>();
      for (const { value } of lists) for (const a of value) {
        const info = (a.account.data as any).parsed.info;
        const amount = BigInt(info.tokenAmount.amount);
        if (amount > 0n) held.set(info.mint, { amount: (held.get(info.mint)?.amount ?? 0n) + amount, decimals: info.tokenAmount.decimals });
      }
      const mints = [...held.keys()].slice(0, 200) as k.Address[];
      const single = mints.filter((m) => held.get(m)!.decimals === 0 && held.get(m)!.amount === 1n).slice(0, 100);
      const [nameOf, supplies] = await Promise.all([
        mints.length ? namesOf(net.id, rpc, mints) : () => ({ name: '', symbol: '' }),
        single.length ? ask(rpc.getMultipleAccounts(single, { encoding: 'jsonParsed' })) : null,
      ]);
      const nfts = new Set(single.filter((_, i) => (supplies!.value[i]?.data as any)?.parsed?.info?.supply === '1'));
      return {
        sol: shown(sol.value, 9),
        tokens: mints.map((m) => ({ mint: m, amount: shown(held.get(m)!.amount, held.get(m)!.decimals), decimals: held.get(m)!.decimals, ...nameOf(m), nft: nfts.has(m) })),
      };
    },

    /** Builds one transaction for a wish, tries it out, and signs for the fee when it is sponsored. */
    prepare: (network: unknown, userId: string, w: Intent, order?: string) => build(network, userId, w, order),
    /** For the site's own modules, never for a request: steps they built themselves, checked and tried like any other. */
    async steps(network: unknown, payer: k.Address, ix: k.Instruction[], signers: k.KeyPairSigner[] = [], extraFee = 0n) {
      const { net, rpc } = on(network, true, true);
      const made = await seal(net, rpc, '', payer, ix, signers, null), now = Date.now();
      for (const [name, at] of built) { if (now - at < 10 * 60_000) break; built.delete(name); } // oldest first; none lives that long
      built.set(nameOf(k.getTransactionDecoder().decode(Buffer.from(made.tx, 'base64'))), now);
      return { ...made, fee: shown(units(made.fee, 9) + extraFee, 9) };
    },
    /** What one token account holds, or null when it does not exist. */
    async held(network: unknown, address: k.Address): Promise<bigint | null> {
      const { value } = await ask(on(network).rpc.getAccountInfo(address, { encoding: 'jsonParsed' }));
      return value ? BigInt((value.data as any).parsed.info.tokenAmount.amount) : null;
    },
    rent: (network: unknown, space: bigint) => ask(on(network).rpc.getMinimumBalanceForRentExemption(space)),
    /** Pays a reward: the game's own small key moves it out of the treasury, within what the owner allowed. Test networks only. */
    async payout(network: unknown, userId: string, key: k.KeyPairSigner, w: { from: string; to: string; amount: string; mint: string }, order: string): Promise<Prepared> {
      if (!on(network).net.test) throw new HttpError(403, 'Rewards are paid on test networks only, for now');
      const p = await build(network, userId, { do: 'spend', key: key.address, ...w }, order, true);
      const tx = await k.partiallySignTransaction([key.keyPair], k.getTransactionDecoder().decode(Buffer.from(p.tx, 'base64')));
      return { ...p, tx: k.getBase64EncodedWireTransaction(tx as never) };
    },
    /** A token as people see it. */
    async token(network: unknown, mint: unknown): Promise<{ mint: string; name: string; symbol: string; decimals: number }> {
      const { net, rpc } = on(network);
      const m = account(mint, 'token');
      const { decimals } = await mintInfo(rpc, m);
      return { mint: m, decimals, ...(await namesOf(net.id, rpc, [m]))(m) };
    },


    signatureOf,
    /** Passes on a signed transaction. Safe to repeat: the network takes the same one only once. */
    async send(network: unknown, wire: unknown): Promise<{ signature: string }> {
      if (typeof wire !== 'string' || wire.length > 1700) throw new HttpError(400, 'That is not a transaction');
      const { rpc } = on(network, true, isOurs(wire));
      const signature = signatureOf(wire);
      try {
        await rpc.sendTransaction(wire as k.Base64EncodedWireTransaction, { encoding: 'base64', preflightCommitment: 'confirmed' }).send({ abortSignal: AbortSignal.timeout(15_000) });
      } catch (err) {
        const known = (await ask(rpc.getSignatureStatuses([signature as k.Signature]))).value[0];
        if (!known) { console.error('solana send:', (err as Error).message); throw new HttpError(502, 'The network did not take it. Nothing was sent.'); }
      }
      return { signature };
    },

    /** Where a transaction is: waiting, done, failed, or expired (it can no longer happen). */
    async status(network: unknown, signature: unknown, lastValid: unknown): Promise<{ status: 'waiting' | 'done' | 'failed' | 'expired' }> {
      const { rpc } = on(network);
      if (typeof signature !== 'string' || !k.isSignature(signature) || !/^\d{1,15}$/.test(String(lastValid))) throw new HttpError(400, 'That is not a transaction');
      // the height first: a transaction that lands in between is then still found
      const height = await ask(rpc.getBlockHeight({ commitment: 'confirmed' }));
      const s = (await ask(rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }))).value[0];
      if (s?.err) return { status: 'failed' };
      if (s && s.confirmationStatus !== 'processed') return { status: 'done' };
      return { status: !s && height > BigInt(String(lastValid)) ? 'expired' : 'waiting' };
    },
  };
}
export type Chain = ReturnType<typeof createChain>;

/** The name a signed transaction will have on the network. */
function signatureOf(wire: unknown): string {
  try {
    const tx = k.getTransactionDecoder().decode(Buffer.from(String(wire), 'base64'));
    if (Object.values(tx.signatures).some((s) => !s)) throw new Error('unsigned');
    return k.getSignatureFromTransaction(tx);
  } catch { throw new HttpError(400, 'That transaction is not fully signed'); }
}

function why(err: unknown, logs: readonly string[]): string {
  const text = `${JSON.stringify(err, (_, v) => (typeof v === 'bigint' ? String(v) : v))} ${logs.join(' ')}`;
  if (/insufficient (funds|lamports)|InsufficientFunds|InvalidAccountForFee|"Custom":"?1\b/i.test(text)) return 'There is not enough in the wallet for that';
  if (/ProgramAccountNotFound/.test(text)) return 'That does not work on this network yet';
  if (/AccountNotFound|could not find account|InvalidAccountData/i.test(text)) return 'The wallet has none of that here';
  if (/OwnerMismatch|"Custom":"?4\b/i.test(text)) return 'This session is over or was replaced';
  if (/frozen/i.test(text)) return 'That token is frozen';
  console.error('solana try:', text.slice(-900));
  return 'The test run failed, so nothing was sent';
}
