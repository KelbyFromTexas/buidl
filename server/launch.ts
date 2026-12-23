// A game's own token, launched on a Meteora bonding curve and traded for USDC. Every trade pays a fee, and the site
// collects it and divides it in one transaction. On the real network only where whoever runs the site switched it on
// (SOLANA_MAINNET_LAUNCHES=1) and named the wallet's key that collects there (FEE_KEY_FILE).
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import * as k from '@solana/kit';
import { getCreateAccountWithSeedInstruction } from '@solana-program/system';
import * as t from '@solana-program/token';
import type { User } from './auth.ts';
import { savedKey, shown, units } from './chain.ts';
import type { Chain, Network, Prepared } from './chain.ts';
import { HttpError } from './errors.ts';
import { dataDir, isId, readJson, withLock, writeAtomic } from './files.ts';
import type { Ledger, Shares } from './ledger.ts';
import { cleanText } from './store.ts';
import * as tokens from './tokens.ts';
import { walletsOf } from './wallets.ts';

/** 2.5% of every trade. Meteora keeps a fifth; the rest is divided by `divide`. */
export const FEE_BPS = 250;
const DECIMALS = 6; // of the new token, and of USDC
const SUPPLY = 1_000_000_000;
const SLIPPAGE_BPS = 200;
export const USDC: Record<string, string> = { devnet: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', mainnet: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' };

/** What the site got (2% of the trades): 1% for the genie, 0.5% for rewards, 0.25% for the creator, 0.25% for the platform. */
export function divide(total: bigint): Shares {
  const rewards = total / 4n, creator = total / 8n, platform = total / 8n;
  return { total, inference: total - rewards - creator - platform, rewards, creator, platform };
}

type Pad = { config: string; quote: string };
type Launch = {
  network: string; mint: string; pool: string; config: string; quote: string; wallet: string; owner: string; name: string; symbol: string;
  website?: string; x?: string; about?: string;
  hash: string; lastValid: string; signature?: string; status: 'open' | 'sent' | 'done'; at: number;
};

const AMM = k.address('cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG'); // Meteora's open market
const padsFile = () => path.join(dataDir(), 'launch.json');
/** A link that is written down with a token: https only, or nothing. */
function link(raw: unknown, what: string): string {
  const said = String(raw ?? '').trim();
  if (!said) return '';
  let u: URL | null = null;
  try { u = new URL(/^https?:\/\//i.test(said) ? said : `https://${said}`); } catch { /* said below */ }
  if (!u || u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.') || u.href.length > 200) throw new HttpError(400, `${what} must be a normal https link`);
  return u.href;
}
/** "x.com/name", "@name" and "name" are all the same account. */
function xLink(raw: unknown): string {
  const said = String(raw ?? '').trim();
  if (!said) return '';
  const m = /^(?:(?:https:\/\/)?(?:www\.)?(?:x|twitter)\.com\/|@)?([A-Za-z0-9_]{1,15})\/?$/.exec(said);
  if (!m) throw new HttpError(400, 'The X account looks like x.com/name');
  return `https://x.com/${m[1]}`;
}
/** A picture that whoever runs the site laid down for a game's token. Without one, the game's own cover is used. */
export const coinPicture = (id: string) => { if (!isId(id)) throw new HttpError(404, 'No such game'); return path.join(dataDir(), 'coins', `${id}.png`); };
const file = (id: string) => { if (!isId(id)) throw new HttpError(404, 'No such game'); return path.join(dataDir(), 'launches', `${id}.json`); };
const read = (id: string) => readJson<Launch | null>(file(id), null);
const write = (id: string, l: Launch | null) => writeAtomic(file(id), JSON.stringify(l));
const ata = async (owner: string, mint: string) => (await t.findAssociatedTokenPda({ owner: k.address(owner), mint: k.address(mint), tokenProgram: t.TOKEN_PROGRAM_ADDRESS }))[0];

// Meteora's kit is large and only some requests need it
const load = async () => {
  // @ts-ignore bn.js comes without types; only its constructor is used
  const [m, open, w, bn] = await Promise.all([import('@meteora-ag/dynamic-bonding-curve-sdk'), import('@meteora-ag/cp-amm-sdk'), import('@solana/web3.js'), import('bn.js')]);
  return { m, open, key: (s: string) => new w.PublicKey(s), n: (v: bigint | number) => new bn.default(String(v)), connect: (url: string) => { const c = new w.Connection(url, 'confirmed'); return { dbc: new m.DynamicBondingCurveClient(c, 'confirmed'), amm: new open.CpAmm(c) }; } };
};
type OldStep = { programId: { toBase58(): string }; keys: { pubkey: { toBase58(): string }; isSigner: boolean; isWritable: boolean }[]; data: Uint8Array };
const steps = (tx: { instructions: OldStep[] }): k.Instruction[] => tx.instructions.map((i) => ({
  programAddress: k.address(i.programId.toBase58()),
  accounts: i.keys.map((a) => ({ address: k.address(a.pubkey.toBase58()), role: a.isSigner ? (a.isWritable ? k.AccountRole.WRITABLE_SIGNER : k.AccountRole.READONLY_SIGNER) : a.isWritable ? k.AccountRole.WRITABLE : k.AccountRole.READONLY })),
  data: new Uint8Array(i.data),
}));
/** The most work a transaction may do; launching needs more than the network's usual allowance. On the real network it also
 *  offers a little for a place in line (`TIP`), as transactions that offer nothing are often left out. */
const TIP = 100_000; // millionths of a lamport for each unit of work
const room = (limit: number, net: Network): k.Instruction[] => {
  const programAddress = k.address('ComputeBudget111111111111111111111111111111');
  const most = Buffer.alloc(5), tip = Buffer.alloc(9);
  most[0] = 2; most.writeUInt32LE(limit, 1);
  tip[0] = 3; tip.writeBigUInt64LE(BigInt(TIP), 1);
  return [most, ...(net.test ? [] : [tip])].map((d) => ({ programAddress, data: new Uint8Array(d) }));
};
const tipFor = (limit: number, net: Network) => (net.test ? 0n : BigInt(Math.ceil(limit * TIP / 1_000_000)));

/** The parts of a price that both markets give. */
type Quoted = { includedFeeInputAmount: object; outputAmount: object; minimumAmountOut: object; protocolFee: object; tradingFee?: object; claimingFee?: object; compoundingFee?: object };

export function createLauncher(o: { chain: Chain; ledger: Ledger; networks: Network[]; least?: bigint; feeKeyFile?: string; feesTo?: string; origin?: string }) {
  const least = o.least ?? 1_000_000n; // fees under a dollar wait: collecting them costs more than they are worth
  const checked = new Set<string>();
  const clients = new Map<string, ReturnType<Awaited<ReturnType<typeof load>>['connect']>>();

  function netOf(id: unknown): Network {
    const net = o.networks.find((n) => n.id === id);
    if (!net) throw new HttpError(400, 'That network is not available here');
    return net;
  }
  /** The switch for real money. Off means no new launches and no new buyers; whoever holds a token can still sell it, and fees still arrive. */
  function mustBeOn(net: Network) {
    if (!net.test && !net.launches) throw new HttpError(403, 'Launching and buying tokens with real money is switched off here');
  }
  /** Who collects the fees: a key the site makes itself for play money, the one it was given for real money. That one is never made up. */
  function claimerKey(id: string): Promise<k.KeyPairSigner> {
    if (o.networks.find((n) => n.id === id)?.test !== false) return withLock('claimer', () => savedKey(path.join(dataDir(), 'claimer.json')));
    const from = o.feeKeyFile ?? process.env.FEE_KEY_FILE;
    if (!from) throw new HttpError(503, 'No wallet is set up to collect real fees');
    return readFile(from, 'utf8').then((s) => k.createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(s)))).catch(() => { throw new HttpError(503, 'The key that collects real fees cannot be read'); });
  }
  async function on(id: unknown) {
    const net = netOf(id), s = await load();
    if (!clients.has(net.id)) clients.set(net.id, s.connect(net.url));
    return { ...s, net, ...clients.get(net.id)! };
  }
  /** Meteora's side of things, or a plain word that it did not answer. */
  async function ask<T>(what: Promise<T>): Promise<T> {
    try { return await what; } catch (err) { console.error('meteora:', (err as Error).message); throw new HttpError(502, 'Solana did not answer. Try again in a moment.'); }
  }
  const pads = () => readJson<Record<string, Pad>>(padsFile(), {});

  /** The terms every token on a network launches with. Read back from the chain once, so a wrong file cannot send fees elsewhere. */
  async function padOf(id: string): Promise<Pad> {
    const pad = (await pads())[id];
    if (!pad) throw new HttpError(503, 'Token launches are not set up on this network yet');
    if (checked.has(`${id} ${pad.config}`)) return pad;
    const { dbc } = await on(id);
    const c = await ask(dbc.state.getPoolConfig(pad.config));
    const right = c && c.quoteMint.toBase58() === pad.quote && c.feeClaimer.toBase58() === (await claimerKey(id)).address
      && Number(c.creatorTradingFeePercentage) === 0 && String(c.poolFees.baseFee.cliffFeeNumerator) === String(FEE_BPS * 100_000);
    if (!right) throw new HttpError(503, 'The launch terms on the chain are not the ones this site expects');
    checked.add(`${id} ${pad.config}`);
    return pad;
  }

  /** Writes the terms to the chain, once for each network. They can never be changed after. Without `send` it only tries. */
  async function setUp(id: string, w: { quote?: string; start: number; graduate: number; send: boolean; payer?: k.KeyPairSigner }) {
    const { m, key, dbc, net } = await on(id);
    mustBeOn(net);
    const quote = w.quote ?? USDC[id];
    if (!quote) throw new Error('Which token is the dollar on this network?');
    if ((await pads())[id]) throw new Error(`${id} is set up already, see ${padsFile()}`);
    const claimer = await claimerKey(id), config = await k.generateKeyPairSigner(), payer = w.payer ?? claimer;
    const terms = m.buildCurveWithMarketCap({
      token: { tokenType: m.TokenType.SPLToken, tokenBaseDecimal: DECIMALS, tokenQuoteDecimal: DECIMALS, tokenAuthorityOption: m.TokenAuthorityOption.Immutable, totalTokenSupply: SUPPLY, leftover: 0 },
      fee: {
        baseFeeParams: { baseFeeMode: m.BaseFeeMode.FeeSchedulerLinear, feeSchedulerParam: { startingFeeBps: FEE_BPS, endingFeeBps: FEE_BPS, numberOfPeriod: 0, totalDuration: 0 } },
        dynamicFeeEnabled: false,
        collectFeeMode: m.CollectFeeMode.QuoteToken, // always dollars, so collecting never sells the token
        creatorTradingFeePercentage: 0, // all of it comes here and is divided here, so nobody can take another's share
        poolCreationFee: 0,
        enableFirstSwapWithMinFee: false,
      },
      migration: {
        migrationOption: m.MigrationOption.MET_DAMM_V2, migrationFeeOption: m.MigrationFeeOption.Customizable, migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
        migratedPoolFee: { collectFeeMode: m.MigratedCollectFeeMode.QuoteToken, dynamicFee: m.DammV2DynamicFeeMode.Disabled, poolFeeBps: FEE_BPS },
      },
      // what was raised stays in the pool for good: nobody can pull it, this site included
      liquidityDistribution: { partnerPermanentLockedLiquidityPercentage: 100, partnerLiquidityPercentage: 0, creatorPermanentLockedLiquidityPercentage: 0, creatorLiquidityPercentage: 0 },
      lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
      activationType: m.ActivationType.Timestamp,
      initialMarketCap: w.start, migrationMarketCap: w.graduate,
    } as never);
    const me = key(claimer.address);
    m.validateConfigParameters({ ...terms, leftoverReceiver: me } as never);
    const tx = await dbc.partner.createConfig({ ...terms, config: key(config.address), feeClaimer: me, leftoverReceiver: me, payer: key(payer.address), quoteMint: key(quote) } as never);
    const made = await o.chain.steps(id, payer.address, [...room(60_000, net), ...steps(tx as never)], [payer, config]);
    const raised = shown(BigInt(terms.migrationQuoteThreshold.toString()), DECIMALS);
    if (!w.send) return { config: null, claimer: claimer.address, raised };
    const { signature } = await o.chain.send(id, made.tx);
    for (;;) {
      const { status } = await o.chain.status(id, signature, made.lastValid);
      if (status === 'done') break;
      if (status !== 'waiting') throw new Error(`The network said: ${status}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    await withLock('pads', async () => writeAtomic(padsFile(), JSON.stringify({ ...(await pads()), [id]: { config: config.address, quote } }, null, 2)));
    return { config: config.address as string, claimer: claimer.address, raised };
  }

  /** One transaction for the owner to sign: the token, its pool, and the dollar accounts its fees will go to. */
  async function prepare(owner: User, gameId: string, raw: Record<string, unknown>): Promise<Prepared> {
    const net = netOf(raw.network), network = net.id;
    mustBeOn(net);
    const pad = await padOf(network);
    const name = cleanText(raw.name, 32), symbol = cleanText(raw.symbol, 10), wallet = String(raw.from);
    if (!name || !symbol || Buffer.byteLength(name) > 32 || Buffer.byteLength(symbol) > 10) throw new HttpError(400, 'A token needs a name (32 letters) and a short symbol (10 letters)');
    const website = link(raw.website, 'The website'), x = xLink(raw.x), about = cleanText(raw.about, 200);
    // the creator's share is sent here for as long as the token trades, so it has to be theirs
    if (!(await walletsOf(owner.id)).some((w) => w.address === wallet)) throw new HttpError(400, 'Add this wallet to your account first');
    if (await tokens.settings(gameId)) throw new HttpError(409, 'This game has a token already. Stop using that one first.');
    await settle(gameId);
    const { m, key, dbc } = await on(network);
    const mint = await k.generateKeyPairSigner(); // signs its own birth just below, and is then forgotten
    const pot = (await tokens.rewardKey(gameId)).address, payer = k.createNoopSigner(k.address(wallet)), quote = k.address(pad.quote);
    const tx = await ask(dbc.creator.createPool({ name, symbol, uri: o.origin ? `${o.origin}/api/games/${gameId}/coin.json` : '', payer: key(wallet), poolCreator: key(wallet), config: key(pad.config), baseMint: key(mint.address) }));
    const accounts = await Promise.all([wallet, pot].map(async (who) => t.getCreateAssociatedTokenIdempotentInstruction({ payer, ata: await ata(who, pad.quote), owner: k.address(who), mint: quote })));
    const made = await o.chain.steps(network, payer.address, [...room(700_000, net), ...steps(tx as never), ...accounts], [mint], tipFor(700_000, net));
    const pool = m.deriveDbcPoolAddress(key(pad.quote), key(mint.address), key(pad.config)).toBase58();
    await withLock(`launch:${gameId}`, async () => {
      const old = await read(gameId);
      if (old && old.status !== 'open') throw new HttpError(409, 'This game has launched its token');
      await write(gameId, { network, mint: mint.address, pool, config: pad.config, quote: pad.quote, wallet, owner: owner.id, name, symbol, website, x, about, hash: tokens.messageHash(made.tx), lastValid: made.lastValid, status: 'open', at: Date.now() });
    });
    return { ...made, opensAccount: false, token: { mint: mint.address, symbol, decimals: DECIMALS } };
  }

  /** Takes the signed launch: exactly the one that was asked for. Safe to repeat. */
  async function send(gameId: string, wire: unknown): Promise<void> {
    const hash = tokens.messageHash(String(wire)), signature = o.chain.signatureOf(wire);
    const l = await withLock(`launch:${gameId}`, async () => {
      const now = await read(gameId);
      if (!now || now.hash !== hash) throw new HttpError(400, 'That is not the launch of this game. Start again.');
      if (now.status === 'open') { Object.assign(now, { status: 'sent', signature }); await write(gameId, now); }
      return now;
    });
    // written down before it leaves, so a crash here is found again by its signature
    await o.chain.send(l.network, wire).catch((err: Error) => console.error('launch:', err.message));
  }

  /** Looks up a launch that is under way. Once it is on the chain, the game uses the token. */
  async function settle(gameId: string): Promise<Launch | null> {
    const l = await read(gameId);
    if (l?.status !== 'sent') return l;
    const { status } = await o.chain.status(l.network, l.signature, l.lastValid);
    if (status === 'waiting') return l;
    return withLock(`launch:${gameId}`, async () => {
      const now = await read(gameId);
      if (now?.status !== 'sent' || now.signature !== l.signature) return now;
      if (status !== 'done') { await write(gameId, null); return null; }
      if (!(await tokens.settings(gameId))) await tokens.saveSettings(o.chain, { id: now.owner } as User, gameId, { network: now.network, mint: now.mint, treasury: now.wallet });
      now.status = 'done';
      await write(gameId, now);
      return now;
    });
  }
  async function launched(gameId: string): Promise<Launch> {
    const l = await settle(gameId);
    if (l?.status !== 'done') throw new HttpError(404, 'This game has not launched a token');
    return l;
  }

  async function market(l: Launch) {
    const { dbc, net } = await on(l.network);
    const [p, c] = await ask(Promise.all([dbc.state.getPool(l.pool), dbc.state.getPoolConfig(l.config)]));
    if (!p || !c) throw new HttpError(502, 'Solana did not answer. Try again in a moment.');
    return { dbc, net, p, c, state: p.poolState, full: BigInt(p.poolState.quoteReserve.toString()) >= BigInt(c.migrationQuoteThreshold.toString()) };
  }

  /** The pool on the open market, once Meteora has moved the token there. The site's share of it is locked for good and earns the fees. */
  async function openMarket(l: Launch) {
    const { m, open, key, amm } = await on(l.network);
    const pool = m.deriveDammV2PoolAddress(m.DAMM_V2_MIGRATION_FEE_ADDRESS[m.MigrationFeeOption.Customizable]!, key(l.mint), key(l.quote));
    const me = key((await claimerKey(l.network)).address);
    const [state, mine] = await ask(Promise.all([amm.fetchPoolState(pool), amm.getUserPositionByPool(pool, me)]));
    if (state.tokenAMint.toBase58() !== l.mint || state.tokenBMint.toBase58() !== l.quote) throw new HttpError(502, 'The open market pool is not the one that was expected');
    const position = mine.map((x) => ({ ...x, waiting: BigInt(open.getUnClaimLpFee(state, x.positionState).feeTokenB.toString()) })).reduce<null | { position: typeof me; positionNftAccount: typeof me; waiting: bigint }>((a, b) => (!a || b.waiting > a.waiting ? b : a), null);
    const p = { payer: me, pool, tokenAMint: state.tokenAMint, tokenBMint: state.tokenBMint, tokenAVault: state.tokenAVault, tokenBVault: state.tokenBVault, tokenAProgram: key(t.TOKEN_PROGRAM_ADDRESS), tokenBProgram: key(t.TOKEN_PROGRAM_ADDRESS) };
    return { amm, open, state, position, accounts: p };
  }
  /** Where a graduated token's fees land first. That market pays out everything at once, also what came in a moment ago: what was not counted stays in here for the next time. */
  async function boxOf(l: Launch, gameId: string) {
    const base = k.address((await claimerKey(l.network)).address), seed = `fees-${gameId}`;
    const address = await k.createAddressWithSeed({ baseAddress: base, programAddress: t.TOKEN_PROGRAM_ADDRESS, seed });
    const held = await o.chain.held(l.network, address);
    return { address, seed, held };
  }

  /** What wallets and markets show with the token. The token names this address for good, so it stays, also when the game is taken down. */
  async function card(gameId: string) {
    const l = await read(gameId);
    if (!l) throw new HttpError(404, 'This game has no token');
    const image = `${o.origin ?? ''}/api/games/${gameId}/coin.png`;
    const links = { ...(l.website && { website: l.website }), ...(l.x && { twitter: l.x }) };
    return { name: l.name, symbol: l.symbol, description: l.about ?? '', image, ...(l.website && { external_url: l.website }), ...links, extensions: links, properties: { files: [{ uri: image, type: 'image/png' }], category: 'image' } };
  }

  /** What anybody may see: the token and how it is doing. Collected fees are for the owner. */
  async function view(gameId: string, owner: boolean) {
    const all = await pads(), l = await settle(gameId);
    const networks = o.networks.filter((n) => (n.test || n.launches) && Object.hasOwn(all, n.id)).sort((a, b) => Number(a.test) - Number(b.test)).map(({ id, name, test, sends }) => ({ id, name, test, sends }));
    if (!l || l.status === 'open') return { networks, launch: null };
    const launch = { network: l.network, mint: l.mint, quote: l.quote, name: l.name, symbol: l.symbol, status: l.status };
    if (l.status === 'sent') return { networks, launch };
    const { state, c, full } = await market(l);
    const moved = Number(state.isMigrated) === 1 ? await openMarket(l) : null;
    const price = (Number((moved?.state ?? state).sqrtPrice.toString()) / 2 ** 64) ** 2; // both have six decimals
    const raised = Number(state.quoteReserve.toString()), goal = Number(c.migrationQuoteThreshold.toString());
    const waiting = BigInt(state.partnerQuoteFee.toString()) + (moved && owner ? (moved.position?.waiting ?? 0n) + ((await boxOf(l, gameId)).held ?? 0n) : 0n);
    return {
      networks, launch,
      market: { price, value: price * SUPPLY, raised: moved ? goal / 1e6 : raised / 1e6, goal: goal / 1e6, stage: moved ? 'open' : full ? 'moving' : 'curve' },
      ...(owner ? { fees: { waiting: shown(waiting, DECIMALS), ...o.ledger.claimed(gameId) } } : {}),
    };
  }

  /** Buys with dollars or sells for them, on the curve or on the open market after it. `atLeast` keeps the promise already shown when a transaction is made again. */
  async function trade(gameId: string, raw: Record<string, unknown>): Promise<{ prepared: Prepared; pays: string; out: string; atLeast: string; fee: string }> {
    const l = await launched(gameId);
    const wallet = String(raw.from), sell = raw.side === 'sell', amount = units(raw.amount, DECIMALS);
    if (!k.isAddress(wallet) || (raw.side !== 'buy' && !sell)) throw new HttpError(400, 'Buy or sell, and with which wallet?');
    const { m, key, n, net } = await on(l.network);
    if (!sell) mustBeOn(net);
    const { dbc, p, c, state, full } = await market(l);
    const moved = Number(state.isMigrated) === 1 ? await openMarket(l) : null;
    if (full && !moved) throw new HttpError(409, 'This token is moving to the open market. Try again in a few minutes.');
    // the price does not depend on the time, but a pool that opened a moment ago has not opened yet by a clock that is behind
    const now = n(Math.max(Math.floor(Date.now() / 1000), Number(moved?.state.activationPoint ?? 0)));
    // whoever buys the last of the curve pays only for what is left of it
    const mode = sell ? m.SwapMode.ExactIn : m.SwapMode.PartialFill;
    let q;
    try {
      q = moved ? moved.amm.getQuote2({ inputTokenMint: key(sell ? l.mint : l.quote), slippage: SLIPPAGE_BPS / 100, currentPoint: now, poolState: moved.state, tokenADecimal: DECIMALS, tokenBDecimal: DECIMALS, hasReferral: false, swapMode: moved.open.SwapMode.ExactIn, amountIn: n(amount) } as never) as unknown as Quoted
        : dbc.pool.swapQuote2({ virtualPool: p, config: c, swapBaseForQuote: sell, currentPoint: now, slippageBps: SLIPPAGE_BPS, swapMode: mode, amountIn: n(amount) } as never) as unknown as Quoted;
    } catch { throw new HttpError(400, 'That is more than the market can take. Try a smaller amount.'); }
    const min = raw.atLeast === undefined ? BigInt(q.minimumAmountOut.toString()) : units(raw.atLeast, DECIMALS);
    if (min <= 0n) throw new HttpError(400, 'That is too little to trade');
    const tx = await ask(moved ? moved.amm.swap2({ ...moved.accounts, payer: key(wallet), inputTokenMint: key(sell ? l.mint : l.quote), outputTokenMint: key(sell ? l.quote : l.mint), referralTokenAccount: null, swapMode: moved.open.SwapMode.ExactIn, amountIn: n(amount), minimumAmountOut: n(min) } as never) as unknown as Promise<object> : dbc.pool.swap2({ owner: key(wallet), payer: key(wallet), pool: key(l.pool), swapBaseForQuote: sell, referralTokenAccount: null, swapMode: mode, amountIn: n(amount), minimumAmountOut: n(min) } as never));
    const made = await o.chain.steps(l.network, k.address(wallet), [...room(300_000, net), ...steps(tx as never)], [], tipFor(300_000, net));
    return {
      prepared: { ...made, opensAccount: true, token: { mint: l.mint, symbol: l.symbol, decimals: DECIMALS } },
      pays: shown(BigInt(q.includedFeeInputAmount.toString()), DECIMALS), out: shown(BigInt(q.outputAmount.toString()), DECIMALS), atLeast: shown(min, DECIMALS),
      fee: shown([q.tradingFee, q.claimingFee, q.compoundingFee, q.protocolFee].reduce((sum: bigint, x) => sum + BigInt(x?.toString() ?? 0), 0n), DECIMALS),
    };
  }

  /** Closes a collection that was sent earlier, by what the chain says became of it. */
  async function closeClaim(gameId: string): Promise<'none' | 'waiting' | 'done' | 'failed' | 'expired'> {
    const c = o.ledger.claimOpen(gameId);
    if (!c) return 'none';
    const { status } = await o.chain.status(c.network, c.sig, c.valid);
    if (status !== 'waiting') o.ledger.claimEnd(c.sig, status);
    return status;
  }

  /** Collects a game's fees and pays every share, in one transaction: all of it happens or none of it. */
  const collect = (gameId: string): Promise<{ collected: string | null }> => withLock(`collect:${gameId}`, async () => {
    if ((await closeClaim(gameId)) === 'waiting') return { collected: null };
    const l = await launched(gameId);
    const { dbc, state } = await market(l);
    const { key, n } = await on(l.network);
    const claimer = await claimerKey(l.network), me = key(claimer.address), mine = await ata(claimer.address, l.quote);
    const left = BigInt(state.partnerQuoteFee.toString()), moved = Number(state.isMigrated) === 1;
    let got = 0n;
    // what the curve still owes. After the move nothing is added to it, so then even a cent is worth fetching
    if (left >= (moved && least > 10_000n ? 10_000n : least)) {
      // exactly what was read: a trade in between only adds to the next collection
      const tx = await ask(dbc.partner.claimPartnerTradingFee({ feeClaimer: me, payer: me, pool: key(l.pool), maxBaseAmount: n(0), maxQuoteAmount: n(left) }));
      if (!(await share(gameId, l, claimer, steps(tx as never), mine, left))) return { collected: null };
      got += left;
    }
    if (moved) {
      const { amm, position, accounts } = await openMarket(l), box = await boxOf(l, gameId);
      const total = (position?.waiting ?? 0n) + (box.held ?? 0n);
      if (position && total >= least) {
        const { payer: _, ...rest } = accounts;
        const tx = await ask(amm.claimPositionFee({ ...rest, owner: me, feePayer: me, position: position.position, positionNftAccount: position.positionNftAccount }) as unknown as Promise<object>);
        const ix: k.Instruction[] = box.held === null ? await openBox(l, claimer, box) : [];
        // into the box, not among the site's other dollars
        for (const i of steps(tx as never)) ix.push(i.programAddress === AMM ? { ...i, accounts: i.accounts!.map((a) => (a.address === mine ? { ...a, address: box.address } : a)) } : i);
        if (await share(gameId, l, claimer, ix, box.address, total)) got += total;
      }
    }
    return { collected: got ? shown(got, DECIMALS) : null };
  });
  async function openBox(l: Launch, claimer: k.KeyPairSigner, box: { address: k.Address; seed: string }): Promise<k.Instruction[]> {
    const payer = k.createNoopSigner(claimer.address), space = 165n;
    return [
      getCreateAccountWithSeedInstruction({ payer, newAccount: box.address, base: claimer.address, seed: box.seed, amount: await o.chain.rent(l.network, space), space, programAddress: t.TOKEN_PROGRAM_ADDRESS }),
      t.getInitializeAccount3Instruction({ account: box.address, mint: k.address(l.quote), owner: claimer.address }),
    ];
  }
  /** Sends one claim together with everybody's part of it, and says whether it landed. */
  async function share(gameId: string, l: Launch, claimer: k.KeyPairSigner, claim: k.Instruction[], source: k.Address, total: bigint): Promise<boolean> {
    const s = divide(total), quote = k.address(l.quote), mine = await ata(claimer.address, l.quote);
    // the site's own part goes on at once to the wallet that keeps it, so the key on this server never has much to lose
    const to = (netOf(l.network).test ? '' : o.feesTo ?? process.env.FEES_TO) || claimer.address, theirs = await ata(to, l.quote);
    // these accounts were opened at launch. They are not opened again here, or closing one would be a way to drain the site
    const pay = async (to: string, amount: bigint) => t.getTransferCheckedInstruction({ source, mint: quote, destination: await ata(to, l.quote), authority: k.createNoopSigner(claimer.address), amount, decimals: DECIMALS });
    const parts = await Promise.all([pay(l.wallet, s.creator), pay((await tokens.rewardKey(gameId)).address, s.rewards), ...(theirs === mine && source === mine ? [] : [pay(to, s.inference + s.platform)])]);
    const made = await o.chain.steps(l.network, claimer.address, [...room(400_000, netOf(l.network)), ...claim, ...parts], [claimer]);
    o.ledger.claimSent({ sig: o.chain.signatureOf(made.tx), game: gameId, network: l.network, valid: made.lastValid, real: !netOf(l.network).test, ...s });
    await o.chain.send(l.network, made.tx).catch((err: Error) => console.error('fees:', err.message));
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const became = await closeClaim(gameId).catch(() => 'waiting');
      if (became !== 'waiting') return became === 'done';
    }
    return false; // still on its way: the next collection finds it
  }
  /** Collects for every game, one after another. One that cannot be collected does not hold up the rest. */
  async function collectAll(): Promise<void> {
    const names = await readdir(path.join(dataDir(), 'launches')).catch(() => [] as string[]);
    for (const f of names) {
      const id = f.replace(/\.json$/, '');
      if (!f.endsWith('.json') || !isId(id) || (await read(id))?.status !== 'done') continue;
      await collect(id).catch((err: Error) => console.error(`fees of ${id}:`, err.message));
    }
  }

  /** What counts as the dollar on a network, if anything does. */
  const dollar = async (id: string): Promise<string | null> => (await pads())[id]?.quote ?? USDC[id] ?? null;

  return { dollar, claimer: async (id = '') => (await claimerKey(id)).address as string, setUp, prepare, send, card, view, trade, collect, collectAll };
}
export type Launcher = ReturnType<typeof createLauncher>;
