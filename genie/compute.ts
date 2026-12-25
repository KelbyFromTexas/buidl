// Genie Compute: model calls bought one at a time over x402, with USDC on Solana, from a small wallet of their own.
// It is an ordinary Anthropic client whose `fetch` gets a price (402), checks it, signs one transfer and asks again.
// Rules: a price is only accepted for the address, coin and limits known here; a payment is written down before it
// leaves; nothing is paid twice for one call; and only the chain decides what became of a payment without an answer.
import Anthropic from '@anthropic-ai/sdk';
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader, readLimitedText } from '@x402/core/http';
import { ExactSvmScheme } from '@x402/svm/exact/client';
import * as k from '@solana/kit';
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Payments } from '../server/payments.ts';
import { price } from './cost.ts';
import { meter, type Meter } from './metrics.ts';
import { openRouterClient, openRouterKey } from './openrouter.ts';
import { BudgetError, GenieError, SPENT } from './types.ts';

export const MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MILLION = 1_000_000;

export type Provider = {
  id: string; endpoint: string; headers?: Record<string, string>;
  /** The only address money may go to. A provider that moves has to be looked at by a person first. */
  payTo: string;
  /** Its name for a model, or null when it does not sell it. */
  model(id: string): string | null;
  /** What it asks on top of the list price. */
  fee: number;
  streams: boolean;
  /** Pays back what a call did not use, as credit for later calls. */
  credit: boolean;
  /** Sending the same signed payment again is answered with the payment already made, never a second one. */
  resend: boolean;
  /** Longest reply to ask for. Without streaming, a long silent wait can be cut off on the way after it was paid. */
  maxTokens: number;
};

export const PROVIDERS: Record<string, Provider> = {
  usepod: {
    id: 'usepod', endpoint: 'https://api.usepod.ai/proxy/x402/v1/messages', payTo: 'GXfqVnZENHzvim8rNN8TPwqxWXQe8EBbxhcEMYE8Z7BS',
    // never anonymous resellers: they would see the game, and nobody could tell which model answered
    headers: { 'x-pod-routing-mode': 'centralized-only' },
    model: (id) => id, fee: 1.1, streams: false, credit: true, resend: true, maxTokens: 16_000,
  },
  blockrun: {
    id: 'blockrun', endpoint: 'https://sol.blockrun.ai/api/v1/messages', payTo: 'AQqnMFBwGZEoti85aTVRy8XYpKrho7GaMDx9ZB3CEeKA',
    // it did not sell Opus 5.6 when this was written (December 2026); 5.5 costs the same
    model: (id) => `anthropic/${(id === 'claude-opus-5-6' ? 'claude-opus-5-5' : id).replace(/-(\d+)-(\d+)$/, '-$1.$2')}`,
    fee: 1, streams: true, credit: false, resend: false, maxTokens: 32_000,
  },
};

export type ComputeOptions = {
  provider: Provider; signer: k.KeyPairSigner; rpcUrl: string; payments: Payments;
  /** Dollars: the most one call may lock up, one wish may cost, and one day may take from the wallet. */
  perCall: number; perWish: number; perDay: number;
  maxTokens?: number; resendMs?: number;
  /** How long a signed payment can still land, at the least. */
  landMs?: number;
  /** Dollars of credit to keep with the provider, so that a wish need not wait for the chain. Nothing where it gives no credit. */
  reserve?: number;
};
type Terms = { scheme: string; network: string; asset: string; amount: string; payTo: string; maxTimeoutSeconds: number; extra?: Record<string, unknown> };
type Quote = { x402Version: number; resource?: { url?: string }; accepts: Terms[]; quote_id?: string };

/** A payment problem that asking again could make worse. */
export class PaymentError extends GenieError {}
/** Offered for a quick place in line, in millionths of a lamport for each unit of work (a payment is allowed 20,000 of them).
 *  The provider pays it. With next to nothing, payments were left out whenever the chain was busy. `MOST_TIP` is the most that
 *  x402 allows: about a ten-thousandth of a SOL for one payment. */
const TIP = 200_000, MOST_TIP = 5_000_000;
const NOT_PAID = 'The payment for the Genie\'s answer did not get through, so nothing was paid and your game was not changed. Please try again in a few minutes.';
const UNSURE = 'The Genie paid for an answer that did not arrive, so it stopped. Your game was not changed. Please try again in a few minutes.';

/** The SDK wraps what its `fetch` throws. Without this a stop would look like a bad connection, and be tried again. */
export function asPaymentError(err: unknown): unknown {
  const cause = (err as { cause?: unknown } | null)?.cause;
  return cause instanceof GenieError ? cause : err;
}

const KNOWN = new Set(['feePayer', 'description', 'mimeType', 'resource', 'recentBlockhash', 'lastValidBlockHeight', 'transactionVersions', 'decimals']);

/** The offer to pay, or null. Anything unknown in it is a reason to refuse: `extra` can ask for transfers to others. */
export function pickTerms(quote: Quote, p: Provider): Terms | null {
  if (quote?.x402Version !== 2 || quote.resource?.url !== p.endpoint || !Array.isArray(quote.accepts)) return null;
  return quote.accepts.filter((a) => a?.scheme === 'exact' && a.network === MAINNET && a.asset === USDC && a.payTo === p.payTo
    && typeof a.amount === 'string' && /^[1-9]\d{0,8}$/.test(a.amount) && a.maxTimeoutSeconds > 0 && a.maxTimeoutSeconds <= 600
    && typeof a.extra?.feePayer === 'string' && k.isAddress(a.extra.feePayer) && Object.keys(a.extra).every((x) => KNOWN.has(x)))
    .sort((a, b) => Number(a.amount) - Number(b.amount))[0] ?? null;
}

/** Turned down while the payment was being checked, so it never reached the chain: signed too long ago (`old`), or no money
 *  for it (`empty`). Null for everything else, which only the chain can answer. */
export function turnedDown(status: number, body: string): 'old' | 'empty' | null {
  const s = body.toLowerCase().replace(/[^a-z]/g, '');
  if ((status !== 402 && status !== 400) || /settlementfailed|alreadyprocessed/.test(s) || !/verificationfailed|paymentinvalid|blockhashstale|simulationfailed/.test(s)) return null;
  if (/blockhashnotfound|blockhashstale|blockheightexceeded|expiredsignature/.test(s)) return 'old';
  return /insufficientfunds|invalidaccountdata|accountnotfound/.test(s) ? 'empty' : null;
}

/** The provider looked for the payment on the chain and did not find it (yet). */
const unseen = (status: number, body: string) => status === 400 && /transactionnotfound|notyetconfirmed|alreadyinflight/.test(body.toLowerCase().replace(/[^a-z]/g, ''));

/** A whole message as the events of a stream, for providers that only answer in one piece. */
export function asStream(m: Anthropic.Message): Response {
  const events: Record<string, unknown>[] = [{ type: 'message_start', message: { ...m, content: [], stop_reason: null, stop_sequence: null } }];
  m.content.forEach((b, index) => {
    const add = (content_block: unknown, ...deltas: unknown[]) => events.push({ type: 'content_block_start', index, content_block }, ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index });
    if (b.type === 'text') add({ ...b, text: '' }, { type: 'text_delta', text: b.text });
    else if (b.type === 'thinking') add({ ...b, thinking: '', signature: '' }, { type: 'thinking_delta', thinking: b.thinking }, { type: 'signature_delta', signature: b.signature });
    else if (b.type === 'tool_use') add({ ...b, input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify(b.input) });
    else add(b);
  });
  events.push({ type: 'message_delta', delta: { stop_reason: m.stop_reason, stop_sequence: m.stop_sequence, stop_details: m.stop_details }, usage: m.usage }, { type: 'message_stop' });
  return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
}

export function createCompute(o: ComputeOptions) {
  const { provider: p, signer, payments } = o;
  const wallet = signer.address as string;
  const rpc = k.createSolanaRpc(o.rpcUrl);
  const resendMs = o.resendMs ?? 3_000, landMs = o.landMs ?? 60_000;
  let noCreditUntil = 0; // after a refusal it is left alone for a while

  /** More than most others offer right now to touch the same account, and four times as much with every new try. */
  async function tip(payTo: string, attempt: number): Promise<number> {
    let others = 0;
    try {
      const [account] = await findAssociatedTokenPda({ mint: k.address(USDC), owner: k.address(payTo), tokenProgram: TOKEN_PROGRAM_ADDRESS });
      const fees = (await rpc.getRecentPrioritizationFees([account]).send({ abortSignal: AbortSignal.timeout(2_000) })).map((f) => Number(f.prioritizationFee)).sort((a, b) => a - b);
      others = fees[Math.floor(fees.length * 0.9)] ?? 0;
    } catch { /* the usual will do */ }
    return Math.min(MOST_TIP, Math.ceil(Math.max(TIP, others * 1.5)) * 4 ** attempt);
  }
  const stopped = new WeakMap<Meter, Error>(); // runs with a payment nobody can be sure about: they buy nothing more

  /** Dollars one more call may lock up. */
  const room = (run: Meter) => Math.min(o.perCall, o.perWish - (run.m.cost ?? 0), run.purse?.left?.() ?? Infinity, o.perDay - payments.spentToday() / MILLION);

  function replyTokens({ model, codeChars, request, cutOffs, meter }: { model: string; codeChars: number; request: string; cutOffs: number; meter?: Meter }): number {
    const most = o.maxTokens ?? p.maxTokens;
    // a new game or the whole file again, and some thinking; more after a reply was cut off
    const want = Math.min(most, Math.max(16_000, Math.ceil(codeChars / 3) + 8_000) * 2 ** cutOffs);
    if (!meter) return want;
    // providers guess the length of a request from its size, some high
    const cost = (input: number, output: number) => price(model, { input, output, cacheRead: 0 }) * p.fee;
    const left = room(meter) - cost(Buffer.byteLength(request) / 2, 0);
    const fits = Math.floor(left / cost(0, 1));
    if (fits < 3_000) throw new BudgetError(SPENT);
    return Math.min(want, fits);
  }

  /** What a call cost where the rest is paid back, in millionths. */
  function used(model: string, u: Anthropic.Usage | undefined, quoted: number): number {
    if (!p.credit || !u || !Number.isFinite(u.input_tokens) || !Number.isFinite(u.output_tokens)) return quoted;
    const list = price(model, { input: u.input_tokens + 1.25 * (u.cache_creation_input_tokens ?? 0), output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0 });
    return Math.min(quoted, Math.ceil(list * p.fee * MILLION - 1e-4));
  }

  function client(run: Meter, onChain = false): Pick<Anthropic, 'messages'> {
    async function buy(_: unknown, init?: RequestInit): Promise<Response> {
      const stop = stopped.get(run);
      if (stop) throw stop;
      const asked = JSON.parse(String(init?.body)) as Anthropic.MessageCreateParams;
      const model = p.model(asked.model);
      if (!model) throw new PaymentError(`${p.id} does not sell ${asked.model}`);
      const streaming = asked.stream === true;
      const body = JSON.stringify({ ...asked, model, stream: streaming && p.streams,
        ...(!p.streams && asked.tools && { tools: asked.tools.map((t) => { const { eager_input_streaming: _e, ...rest } = t as Anthropic.Tool; return rest; }) }) });
      const send = (extra: Record<string, string> = {}) => fetch(p.endpoint, {
        method: 'POST', body, redirect: 'error', signal: init?.signal,
        headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...p.headers, ...extra },
      });

      for (let attempt = 0; ; attempt++) {
        const offer = await send();
        if (offer.status !== 402) {
          // an outage or a refusal, before any money: the SDK turns it into its usual errors
          if (!offer.ok) return offer;
          await offer.body?.cancel();
          throw new PaymentError(`${p.id} answered without a price`);
        }
        const header = offer.headers.get('payment-required');
        await offer.body?.cancel();
        let quote: Quote | null = null;
        try { if (header && header.length < 64_000) quote = decodePaymentRequiredHeader(header) as unknown as Quote; } catch { /* said below */ }
        const terms = quote && pickTerms(quote, p);
        if (!quote || !terms) { console.error('x402: refused the terms of', p.id); throw new PaymentError('The Genie could not agree on a price with its model. Tell the person running this server.'); }
        const quoted = Number(terms.amount), dollars = quoted / MILLION;
        if (dollars > room(run)) throw new BudgetError(SPENT);

        const id = randomBytes(16).toString('hex');
        const how = p.credit && !onChain && Date.now() >= noCreditUntil && quote.quote_id && payments.credit(p.id, wallet) >= quoted ? 'credit' as const : 'chain' as const;
        // signed before it is written down, sent after: a signature that never left costs nothing
        let proof: string, block = '';
        const signed = Date.now();
        if (how === 'credit') {
          const signature = await k.signBytes(signer.keyPair.privateKey, new TextEncoder().encode(`usepod-x402-spend:${quote.quote_id}`));
          proof = Buffer.from(JSON.stringify({ scheme: 'balance', network: MAINNET, quote_id: quote.quote_id, asset: 'USDC', payer_wallet: wallet, proof: k.getBase58Decoder().decode(signature), signature: k.getBase58Decoder().decode(signature) })).toString('base64');
        } else {
          const { feePayer, recentBlockhash, lastValidBlockHeight } = terms.extra!;
          // our own number goes in the memo, so the payment can be found on the chain whatever the provider says
          const scheme = new ExactSvmScheme(signer, { rpcUrl: o.rpcUrl, transactionVersions: [0], computeUnitPriceMicroLamports: await tip(terms.payTo, attempt) });
          const made = await scheme.createPaymentPayload(2, { ...terms, extra: { feePayer, ...(recentBlockhash ? { recentBlockhash, lastValidBlockHeight } : {}), memo: id } } as never);
          block = blockOf(made.payload);
          proof = encodePaymentSignatureHeader({ x402Version: 2, resource: quote.resource, accepted: terms, payload: made.payload } as never);
        }
        init?.signal?.throwIfAborted();
        if (!payments.open({ id, job: run.purse?.id ?? null, provider: p.id, model, wallet, quoted, how }, Math.round(o.perDay * MILLION))) {
          throw new BudgetError("The Genie has spent today's budget. Settings still work. New building opens again tomorrow.");
        }
        run.charge(dollars);

        let res = undefined as Response | undefined, text = undefined as string | undefined;
        const tryIt = async () => {
          res = undefined; text = undefined;
          try {
            res = await send({ 'payment-signature': proof });
            if (!res.ok || !p.streams || !streaming) text = await readLimitedText(res, 8_000_000);
          } catch { text = undefined; }
          return !res || !res.ok || ((!p.streams || !streaming) && text === undefined);
        };
        let bad = await tryIt(), first = '';
        // One more try with the very same signature: the chain takes it once at most.
        if (bad && p.resend && how === 'chain' && !init?.signal?.aborted && !turnedDown(res?.status ?? 0, text ?? '')) {
          first = `${res?.status ?? 0} ${(text ?? '').slice(0, 120)} / `;
          await new Promise((r) => setTimeout(r, resendMs));
          if (!init?.signal?.aborted) bad = await tryIt();
        }
        // Left out by the chain: ask on until it lands or never can. Only then is a new one signed, so nothing is paid twice.
        let gone = false;
        while (bad && p.resend && how === 'chain' && !init?.signal?.aborted && unseen(res?.status ?? 0, text ?? '')) {
          const age = Date.now() - signed;
          if (age >= landMs && (gone = await neverLanded(id, block))) break;
          if (age > 3 * landMs) break;
          await new Promise((r) => setTimeout(r, resendMs));
          if (!init?.signal?.aborted) bad = await tryIt();
        }
        if (gone) {
          payments.end(id, 'free', { note: 'never reached the chain', charged: false });
          run.charge(-dollars);
          console.error('x402: a payment never reached the chain:', p.id, `try ${attempt + 1}`);
          if (attempt < 3) continue;
          const unpaid = new PaymentError(NOT_PAID);
          stopped.set(run, unpaid);
          throw unpaid;
        }

        if (!bad) {
          const skipped = [res!.headers.get('x-settlement-skipped'), res!.headers.get('x-payment-waived')].find((v) => v && !/^(false|0|no|none)$/i.test(v.trim()));
          if (skipped) {
            payments.end(id, 'free', { note: skipped, charged: false });
            run.charge(-dollars);
            // a free model stood in for the one that was asked for
            if (/fallback/i.test(skipped)) { await res!.body?.cancel().catch(() => {}); return new Response('{"type":"error","error":{"type":"overloaded_error","message":"model unavailable"}}', { status: 503 }); }
          }
          let answer: Anthropic.Message | undefined;
          if (text !== undefined) try { answer = JSON.parse(text) as Anthropic.Message; } catch { /* said below */ }
          if (text === undefined || Array.isArray(answer?.content)) {
            if (!skipped) {
              const cost = used(asked.model, answer?.usage, quoted);
              payments.end(id, 'paid', { cost, sig: how === 'chain' ? receipt(res!) : undefined });
              if (cost < quoted) run.charge((cost - quoted) / MILLION);
              if (!onChain) void topUp();
            }
            if (!answer) return res!;
            return streaming ? asStream(answer) : new Response(text, { headers: { 'content-type': 'application/json' } });
          }
          if (skipped) throw new PaymentError(UNSURE);
        }

        // No answer. Was it certainly not paid?
        const status = res?.status ?? 0, said = text ?? '';
        const down = turnedDown(status, said);
        const refused = (how === 'credit' && status >= 400 && status < 500) || (status === 503 && said.includes('PAYMENT_VERIFICATION_UNAVAILABLE')) || down !== null;
        if (refused) {
          payments.end(id, 'free', { note: `refused: ${status}`, charged: false });
          run.charge(-dollars);
          if (how === 'credit') { noCreditUntil = Date.now() + 60_000; console.error('x402: credit was refused, so calls are paid on the chain for a minute:', status, said.slice(0, 200)); continue; }
          if (down === 'empty') { console.error('x402: not enough USDC in', wallet); throw new PaymentError('The Genie has no money left for its model. Tell the person running this server.'); }
          if (attempt < 3 && down === 'old') continue; // a fresh price brings a fresh block to sign for
          return new Response('{"type":"error","error":{"type":"overloaded_error","message":"payment could not be checked"}}', { status: 503 });
        }
        // Somebody who cancels has used the call. Otherwise the game does not pay for an answer it never got.
        const cancelled = init?.signal?.aborted === true;
        payments.end(id, how === 'credit' ? 'lost' : 'review', { note: cancelled ? 'cancelled' : `no answer: ${first}${status} ${said.slice(0, 120)}`, charged: cancelled });
        if (!cancelled) { run.charge(-dollars); console.error('x402: paid without an answer:', p.id, status, said.slice(0, 200)); }
        const unsure = new PaymentError(UNSURE);
        stopped.set(run, unsure);
        throw unsure;
      }
    }
    return new Anthropic({ apiKey: 'x402', authToken: null, baseURL: new URL(p.endpoint).origin, maxRetries: 0, fetch: buy as typeof fetch });
  }

  /** Fills the credit up again. A call with a high ceiling and a one-word answer leaves nearly all of its price behind. */
  let filling: Promise<void> | null = null, restUntil = 0;
  const topUp = (): Promise<void> => filling ??= (async () => {
    const goal = (o.reserve ?? 0) * MILLION;
    if (!p.credit || !goal || Date.now() < restUntil || payments.credit(p.id, wallet) >= goal * 0.7) return;
    for (let i = 0; i < 12 && payments.credit(p.id, wallet) < goal; i++) {
      const before = payments.credit(p.id, wallet);
      await client(meter(), true).messages.stream({ model: 'claude-sonnet-5-6', max_tokens: 60_000, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'Say OK.' }] }).finalMessage();
      if (payments.credit(p.id, wallet) <= before) throw new Error('nothing was left over');
    }
  })().catch((err: Error) => { restUntil = Date.now() + 60_000; console.error('x402: credit was not filled up:', (err.cause as Error | undefined)?.message ?? err.message); }).finally(() => { filling = null; });

  /** Whether a payment can be counted out: the block it was signed for is too old, and the chain does not know it. */
  async function neverLanded(id: string, block: string): Promise<boolean> {
    if (!block) return false;
    try {
      const signal = { abortSignal: AbortSignal.timeout(10_000) };
      if ((await rpc.isBlockhashValid(k.blockhash(block), { commitment: 'confirmed' }).send(signal)).value !== false) return false;
      const [account] = await findAssociatedTokenPda({ mint: k.address(USDC), owner: k.address(wallet), tokenProgram: TOKEN_PROGRAM_ADDRESS });
      const list = await rpc.getSignaturesForAddress(account, { limit: 1000, commitment: 'confirmed' }).send(signal);
      return !list.some((s) => s.memo?.includes(id));
    } catch { return false; } // not known is not no
  }

  /** Asks the chain about payments without an answer. Paid ones keep their transaction; the rest never happened. */
  async function review(now = Date.now()): Promise<void> {
    const waiting = payments.waiting().filter((x) => now - x.at > 3 * 60_000);
    for (const from of new Set(waiting.map((x) => x.wallet))) {
      const mine = waiting.filter((x) => x.wallet === from), oldest = Math.min(...mine.map((x) => x.at)) / 1000 - 300;
      const [account] = await findAssociatedTokenPda({ mint: k.address(USDC), owner: k.address(from), tokenProgram: TOKEN_PROGRAM_ADDRESS });
      const seen: { signature: string; memo: string | null; err: unknown }[] = [];
      let before: k.Signature | undefined, whole = false;
      for (let page = 0; page < 20 && !whole; page++) {
        const list = await rpc.getSignaturesForAddress(account, { limit: 1000, commitment: 'finalized', ...(before && { before }) }).send({ abortSignal: AbortSignal.timeout(20_000) });
        seen.push(...list);
        before = list.at(-1)?.signature;
        whole = list.length < 1000 || Number(list.at(-1)!.blockTime ?? Infinity) < oldest;
      }
      for (const x of mine) {
        const hit = seen.find((s) => s.memo?.includes(x.id));
        if (hit) payments.resolve(x.id, hit.err === null, hit.err === null ? hit.signature : undefined);
        // the block it was signed for is long gone, so it can never land any more
        else if (whole && now - x.at > 15 * 60_000) payments.resolve(x.id, false);
      }
    }
  }

  return { provider: p.id, wallet, client: (run: Meter) => client(run), replyTokens, review, topUp };
}
export type Compute = ReturnType<typeof createCompute>;

/** The block a signed payment leans on. */
function blockOf(payload: unknown): string {
  try {
    const tx = k.getTransactionDecoder().decode(Buffer.from((payload as { transaction: string }).transaction, 'base64'));
    return (k.getCompiledTransactionMessageDecoder().decode(tx.messageBytes) as { lifetimeToken: string }).lifetimeToken;
  } catch { return ''; }
}

function receipt(res: Response): string | undefined {
  try {
    const r = JSON.parse(Buffer.from(res.headers.get('payment-response') ?? '', 'base64').toString()) as { transaction?: unknown };
    if (typeof r.transaction === 'string' && r.transaction) return r.transaction;
  } catch { /* some name it elsewhere */ }
  return res.headers.get('x-payment-receipt')?.trim() || undefined;
}

let current: Compute | null = null;
export const compute = () => current;
export const useCompute = (c: Compute | null) => { current = c; };
/** The client for one run: OpenRouter where its key is set, calls bought over x402 where that is set up, else the server's own key. */
export const modelClient = (run: Meter): Pick<Anthropic, 'messages'> => openRouterKey() ? openRouterClient() : current?.client(run) ?? new Anthropic({ maxRetries: 0 });

const dollars = (name: string, raw: string | undefined, usual: number) => {
  const n = raw?.trim() ? Number(raw) : usual;
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be an amount in dollars`);
  return n;
};
export async function readKey(file: string): Promise<k.KeyPairSigner> {
  return k.createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(await readFile(file, 'utf8')) as number[]));
}

/** Set up from GENIE_X402 and its settings. Throws, and so stays off, when anything is missing or odd. */
export async function computeFromEnv(payments: Payments, rpcUrl: string | undefined, env = process.env): Promise<Compute> {
  const provider = Object.hasOwn(PROVIDERS, env.GENIE_X402!) ? PROVIDERS[env.GENIE_X402!]! : null;
  if (!provider) throw new Error(`GENIE_X402 must be one of: ${Object.keys(PROVIDERS).join(', ')}`);
  if (!rpcUrl) throw new Error('GENIE_X402 needs mainnet in SOLANA_NETWORKS');
  if (!env.GENIE_X402_KEY_FILE) throw new Error('GENIE_X402_KEY_FILE is missing: make a wallet with scripts/x402.ts');
  const signer = await readKey(env.GENIE_X402_KEY_FILE);
  // the wallet that spends must not be the one that collects
  if (env.FEE_KEY_FILE && (await readKey(env.FEE_KEY_FILE)).address === signer.address) throw new Error('GENIE_X402_KEY_FILE must not be the wallet of FEE_KEY_FILE');
  const maxTokens = env.GENIE_X402_MAX_TOKENS?.trim() ? Number(env.GENIE_X402_MAX_TOKENS) : undefined;
  if (maxTokens !== undefined && !(Number.isInteger(maxTokens) && maxTokens >= 3_000 && maxTokens <= 64_000)) throw new Error('GENIE_X402_MAX_TOKENS must be from 3000 to 64000');
  return createCompute({ provider, signer, rpcUrl, payments, maxTokens, reserve: env.GENIE_X402_RESERVE_USD?.trim() === '0' ? 0 : dollars('GENIE_X402_RESERVE_USD', env.GENIE_X402_RESERVE_USD, 3),
    perCall: dollars('GENIE_X402_CALL_USD', env.GENIE_X402_CALL_USD, 0.75), perWish: dollars('GENIE_X402_WISH_USD', env.GENIE_X402_WISH_USD, 2), perDay: dollars('GENIE_X402_DAY_USD', env.GENIE_X402_DAY_USD, 10) });
}
