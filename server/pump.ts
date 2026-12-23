// pump.fun's side of a game's token: a coin that is priced in $PUMP, with a fee of 1% for its creator on every trade.
// This file only reads the chain and builds steps. Who may do what, the money rules and the books are in launch.ts.
import * as k from '@solana/kit';
import * as t from '@solana-program/token';
import { HttpError } from './errors.ts';

/** Where coins are priced in $PUMP: that token, the dollar, and pump.fun's own market between the two. */
export type PumpPlace = { quote: string; usd: string; pool: string };
export const PUMP_ON: Record<string, PumpPlace> = {
  mainnet: { quote: 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn', usd: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', pool: '2uF4Xh61rDwxnG9woyxsVQP7zuA6kLFpb3NvnRQeoiSd' },
};
/** The creator's fee, the most that pump.fun allows. pump.fun takes a fee of its own on top. */
export const PUMP_FEE_BPS = 100;
export const T22 = k.address('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'); // $PUMP and every coin of pump.fun live here
const SUPPLY = 1_000_000_000;
const SLIPPAGE = 1; // percent, when fees are changed into dollars

export const ataOf = async (owner: string, mint: string, tokenProgram: k.Address = t.TOKEN_PROGRAM_ADDRESS) => (await t.findAssociatedTokenPda({ owner: k.address(owner), mint: k.address(mint), tokenProgram }))[0];

type OldStep = { programId: { toBase58(): string }; keys: { pubkey: { toBase58(): string }; isSigner: boolean; isWritable: boolean }[]; data: Uint8Array };
export const kitSteps = (list: OldStep[]): k.Instruction[] => list.map((i) => ({
  programAddress: k.address(i.programId.toBase58()),
  accounts: i.keys.map((a) => ({ address: k.address(a.pubkey.toBase58()), role: a.isSigner ? (a.isWritable ? k.AccountRole.WRITABLE_SIGNER : k.AccountRole.READONLY_SIGNER) : a.isWritable ? k.AccountRole.WRITABLE : k.AccountRole.READONLY })),
  data: new Uint8Array(i.data),
}));

// pump.fun's kits are large and only some requests need them
const load = async () => {
  // @ts-ignore bn.js comes without types; only its constructor is used
  const [p, a, w, bn] = await Promise.all([import('@pump-fun/pump-sdk'), import('@pump-fun/pump-swap-sdk'), import('@solana/web3.js'), import('bn.js')]);
  return { p, a, w, key: (s: string) => new w.PublicKey(s), n: (v: bigint | number) => new bn.default(String(v)) as never };
};
const big = (v: { toString(): string } | null | undefined) => BigInt(v?.toString() ?? 0);

export type Coin = {
  price: number; value: number; raised: number; goal: number; stage: 'curve' | 'moving' | 'open';
  /** What the coin's creator is owed and has not been handed yet, in the smallest units of $PUMP. */
  owed: bigint;
};

export function createPump(url: string, place: PumpPlace) {
  let parts: Promise<Awaited<ReturnType<typeof load>> & { c: import('@solana/web3.js').Connection; pump: import('@pump-fun/pump-sdk').OnlinePumpSdk; amm: import('@pump-fun/pump-swap-sdk').OnlinePumpAmmSdk }> | null = null;
  const open = () => (parts ??= load().then((s) => {
    const c = new s.w.Connection(url, 'confirmed');
    return { ...s, c, pump: new s.p.OnlinePumpSdk(c as never), amm: new s.a.OnlinePumpAmmSdk(c as never) };
  }).catch((e) => { parts = null; throw e; }));
  async function ask<T>(what: Promise<T>): Promise<T> {
    try { return await what; } catch (err) { console.error('pump.fun:', (err as Error).message.replace(/https?:\S+/g, '<address>')); throw new HttpError(502, 'Solana did not answer. Try again in a moment.'); }
  }

  /** The coin's birth. `creator` is who its fees belong to for good; `user` signs and pays. */
  async function create(o: { mint: string; name: string; symbol: string; uri: string; creator: string; user: string }): Promise<k.Instruction[]> {
    const s = await open();
    const [global, quote] = await ask(Promise.all([s.pump.fetchGlobal(), s.pump.resolveQuoteMint(s.key(place.quote) as never)]));
    // a lower limit would refuse the coin, and no fee at all would launch one that pays nobody
    if (!global.creatorFeeConfigurable || big(global.maxConfigurableCreatorFeeBps) < BigInt(PUMP_FEE_BPS)) throw new HttpError(503, 'pump.fun does not allow a 1% fee right now, so nothing was launched');
    const ix = await s.p.PUMP_SDK.createV2Instruction({
      mint: s.key(o.mint), name: o.name, symbol: o.symbol, uri: o.uri, creator: s.key(o.creator), user: s.key(o.user), mayhemMode: false,
      quoteMint: s.key(place.quote), quoteTokenProgram: s.key(T22), creatorFeeBps: s.n(PUMP_FEE_BPS), ...(quote.pumpQuote ? { pumpQuote: quote.pumpQuote.accounts } : {}),
    } as never);
    return kitSteps([ix as never]);
  }

  async function curveOf(mint: string, creator: string) {
    const s = await open(), curve = await ask(s.pump.fetchBondingCurve(mint));
    // the site only ever deals with coins it launched on these terms
    if (curve.quoteMint.toBase58() !== place.quote || curve.creator.toBase58() !== creator || big(curve.creatorFeeBps) !== BigInt(PUMP_FEE_BPS)) throw new HttpError(502, 'The coin on the chain is not the one that was expected');
    return { s, curve };
  }
  /** The coin's pool on the open market, or null while it has not moved there. */
  async function poolOf(mint: string) {
    const s = await open(), address = s.p.canonicalPumpPoolPdaWithQuote(s.key(mint) as never, s.key(place.quote) as never);
    return { address, there: !!(await ask(s.c.getAccountInfo(address as never))) };
  }
  const balance = async (owner: { toBase58(): string }) => {
    const s = await open(), at = await ataOf(owner.toBase58(), place.quote, T22), a = await ask(s.c.getAccountInfo(s.key(at)));
    return a ? Buffer.from(a.data).readBigUInt64LE(64) : 0n; // the amount has the same place in every token account
  };

  /** What one $PUMP is worth, from pump.fun's own market. */
  async function dollars(): Promise<number> {
    const s = await open(), st = await ask(s.amm.swapSolanaState(s.key(place.pool) as never, s.key(place.usd) as never));
    return Number(big(st.poolQuoteAmount) + big(st.pool.virtualQuoteReserves)) / Number(big(st.poolBaseAmount));
  }

  async function look(mint: string, creator: string): Promise<Coin> {
    const { s, curve } = await curveOf(mint, creator);
    const [usd, pool, onCurve, onMarket] = await Promise.all([dollars(), curve.complete ? poolOf(mint) : null, balance(s.p.creatorVaultPda(s.key(creator) as never)), balance(s.a.coinCreatorVaultAuthorityPda(s.key(creator) as never))]);
    const vt = Number(big(curve.virtualTokenReserves)), vq = Number(big(curve.virtualQuoteReserves)), left = Number(big(curve.realTokenReserves)), raised = Number(big(curve.realQuoteReserves));
    let owed = big(curve.creatorFee) + onCurve + onMarket, price = vt ? (vq / vt) * usd : 0;
    if (pool?.there) {
      const st = await ask(s.amm.swapSolanaState(pool.address as never, s.key(place.usd) as never));
      price = (Number(big(st.poolQuoteAmount) - big(st.pool.protocolFees) - big(st.pool.creatorFees) + big(st.pool.virtualQuoteReserves)) / Number(big(st.poolBaseAmount))) * usd;
      owed += big(st.pool.creatorFees);
    }
    const more = vt > left ? (vq * vt) / (vt - left) - vq : 0; // what is still needed to sell the rest of the curve
    const stage = pool?.there ? 'open' : curve.complete ? 'moving' : 'curve';
    const goal = ((raised + more) / 1e6) * usd;
    return { price, value: price * SUPPLY, raised: stage === 'curve' ? (raised / 1e6) * usd : goal, goal, stage, owed };
  }

  /** Buys with $PUMP or sells for it. `atLeast` keeps a promise that was shown before. */
  async function trade(o: { mint: string; creator: string; from: string; sell: boolean; amount: bigint; atLeast?: bigint; slippageBps: number }): Promise<{ ix: k.Instruction[]; out: bigint; min: bigint; fee: bigint }> {
    const { s, curve } = await curveOf(o.mint, o.creator), user = s.key(o.from) as never, mint = s.key(o.mint) as never, t22 = s.key(T22) as never;
    const least = (out: bigint) => o.atLeast ?? (out * BigInt(10_000 - o.slippageBps)) / 10_000n;
    const pool = curve.complete ? await poolOf(o.mint) : null;
    if (pool && !pool.there) throw new HttpError(409, 'This token is moving to the open market. Try again in a few minutes.');
    const tooMuch = () => new HttpError(400, 'That is more than the market can take. Try a smaller amount.');
    if (pool) {
      const st = await ask(s.amm.swapSolanaState(pool.address as never, user));
      const same = { slippage: 0, baseReserve: st.poolBaseAmount, quoteReserve: st.poolQuoteAmount, virtualQuoteReserves: st.pool.virtualQuoteReserves, feeBucketsTotal: st.pool.protocolFees.add(st.pool.creatorFees), globalConfig: st.globalConfig, baseMintAccount: st.baseMintAccount, baseMint: st.baseMint, coinCreator: st.pool.coinCreator, creator: st.pool.creator, feeConfig: st.feeConfig, quoteMint: st.pool.quoteMint, isMayhemMode: st.pool.isMayhemMode, creatorFeeBps: st.pool.creatorFeeBps, quoteTransferFee: st.quoteTransferFee };
      let out: bigint, fee: bigint;
      try {
        if (o.sell) { const q = s.a.sellBaseInput({ ...same, base: s.n(o.amount) } as never); out = big(q.uiQuote); fee = big(q.internalQuoteAmountOut) - out; }
        else { const q = s.a.buyQuoteInput({ ...same, quote: s.n(o.amount) } as never); out = big(q.base); fee = o.amount - big(q.internalQuoteWithoutFees); }
      } catch { throw tooMuch(); }
      const min = least(out);
      const ix = o.sell ? await s.a.PUMP_AMM_SDK.sellInstructions(st, s.n(o.amount), s.n(min)) : await s.a.PUMP_AMM_SDK.buyInstructions(st, s.n(min), s.n(o.amount));
      return { ix: kitSteps(ix as never), out: o.sell ? out : min, min, fee };
    }
    const [global, feeConfig] = await ask(Promise.all([s.pump.fetchGlobal(), s.pump.fetchFeeConfig()]));
    const mintSupply = curve.tokenTotalSupply;
    const f = s.p.computeFeesBps({ global, feeConfig, mintSupply, virtualQuoteReserves: curve.virtualQuoteReserves, virtualTokenReserves: curve.virtualTokenReserves, quoteMint: curve.quoteMint, creatorFeeBps: curve.creatorFeeBps });
    const bps = big(f.protocolFeeBps) + big(f.creatorFeeBps);
    if (o.sell) {
      let out: bigint;
      try { out = big(s.p.getSellSolAmountFromTokenAmount({ global, feeConfig, mintSupply, bondingCurve: curve, amount: s.n(o.amount) })); } catch { throw tooMuch(); }
      const min = least(out);
      const ix = await s.p.PUMP_SDK.sellV3Instructions({ bondingCurve: curve, mint, user, amount: s.n(o.amount), quoteAmount: s.n(min), slippage: 0, tokenProgram: t22, quoteTokenProgram: t22 });
      return { ix: kitSteps(ix as never), out, min, fee: (out * bps) / (10_000n - bps) };
    }
    const st = await ask(s.pump.fetchBuyState(mint, user, t22, s.key(place.quote) as never));
    let out: bigint;
    try { out = big(s.p.getBuyV3TokenAmountFromQuoteAmount({ global, feeConfig, mintSupply, bondingCurve: st.bondingCurve, amount: s.n(o.amount), curveBaseTokenBalance: st.curveBaseTokenBalance })); } catch { throw tooMuch(); }
    const min = least(out);
    const ix = await s.p.PUMP_SDK.buyExactQuoteInV3Instructions({ bondingCurve: st.bondingCurve, associatedUserAccountInfo: st.associatedUserAccountInfo, mint, user, amount: s.n(min), quoteAmount: s.n(o.amount), slippage: 0, tokenProgram: t22, quoteTokenProgram: t22 });
    return { ix: kitSteps(ix as never), out, min, fee: o.amount - (o.amount * 10_000n) / (10_000n + bps) };
  }

  /** Brings everything the creator is owed into the creator's own account. Anybody may do this; it can go nowhere else. */
  async function gather(mint: string, creator: string, payer: string): Promise<k.Instruction[]> {
    const { s, curve } = await curveOf(mint, creator), t22 = s.key(T22) as never, quoteMint = s.key(place.quote) as never, me = s.key(creator) as never, pays = s.key(payer) as never;
    const pool = curve.complete ? await poolOf(mint) : null, ix: unknown[] = [];
    if (big(curve.creatorFee) > 0n) ix.push(await s.p.PUMP_SDK.sweepCreatorFeeInstruction({ payer: pays, mint: s.key(mint) as never, creator: me, quoteMint, quoteTokenProgram: t22 }));
    if (pool?.there) {
      const { pool: p } = await ask(s.amm.swapSolanaState(pool.address as never, pays));
      if (p.coinCreator.toBase58() !== creator) throw new HttpError(502, 'The open market pool is not the one that was expected');
      if (big(p.creatorFees) > 0n) ix.push(await s.p.PUMP_SDK.sweepPoolCreatorFeeInstruction({ payer: pays, mint: s.key(mint) as never, coinCreator: me, quoteMint, quoteTokenProgram: t22 }));
    }
    ix.push(...await ask(s.pump.collectCoinCreatorFeeV2Instructions(me, quoteMint, t22, pays)));
    return kitSteps(ix as never);
  }

  /** Changes $PUMP into dollars on pump.fun's own market, for `min` at the least. The dollar account has to be there. */
  async function change(owner: string, amount: bigint): Promise<{ ix: k.Instruction[]; min: bigint }> {
    const s = await open(), st = await ask(s.amm.swapSolanaState(s.key(place.pool) as never, s.key(owner) as never));
    if (st.pool.baseMint.toBase58() !== place.quote || st.pool.quoteMint.toBase58() !== place.usd) throw new HttpError(502, 'The dollar market is not the one that was expected');
    const q = s.a.sellBaseInput({
      base: s.n(amount), slippage: SLIPPAGE, baseReserve: st.poolBaseAmount, quoteReserve: st.poolQuoteAmount, virtualQuoteReserves: st.pool.virtualQuoteReserves, feeBucketsTotal: st.pool.protocolFees.add(st.pool.creatorFees),
      globalConfig: st.globalConfig, baseMintAccount: st.baseMintAccount, baseMint: st.baseMint, coinCreator: st.pool.coinCreator, creator: st.pool.creator, feeConfig: st.feeConfig, quoteMint: st.pool.quoteMint, creatorFeeBps: st.pool.creatorFeeBps,
    } as never);
    const min = big(q.minQuote);
    const ix = kitSteps(await s.a.PUMP_AMM_SDK.sellInstructions(st, s.n(amount), s.n(min)) as never);
    // the account it opens just in case is there already, and every byte counts in that transaction
    return { ix: ix.filter((i) => i.programAddress !== t.ASSOCIATED_TOKEN_PROGRAM_ADDRESS), min };
  }

  return { place, create, look, trade, gather, change, dollars };
}
export type Pump = ReturnType<typeof createPump>;
