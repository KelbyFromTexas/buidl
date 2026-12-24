// The wallet that buys model calls over x402 (genie/compute.ts). It never opens the site's books, so it is safe beside a running server.
//   node scripts/x402.ts wallet <key file>            makes the wallet if there is none, and shows its address and USDC
//   node scripts/x402.ts quote <usepod|blockrun>      asks prices. Pays nothing.
//   node scripts/x402.ts try <usepod|blockrun> <key file> --pay     one very small real call, a few cents at most
import * as k from '@solana/kit';
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import path from 'node:path';
import { asPaymentError, createCompute, pickTerms, PROVIDERS, readKey, USDC } from '../genie/compute.ts';
import { meter } from '../genie/metrics.ts';
import { savedKey } from '../server/chain.ts';
import { openLedger } from '../server/ledger.ts';

const [what, name = '', file = '', pay] = process.argv.slice(2);
const rpcUrl = process.env.SOLANA_MAINNET_URL || 'https://api.mainnet-beta.solana.com';
const provider = () => { if (!Object.hasOwn(PROVIDERS, name)) throw new Error(`Name a provider: ${Object.keys(PROVIDERS).join(' or ')}`); return PROVIDERS[name]!; };

if (what === 'wallet' && name) {
  const { address } = await savedKey(path.resolve(name));
  const [account] = await findAssociatedTokenPda({ mint: k.address(USDC), owner: address, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const held = await k.createSolanaRpc(rpcUrl).getTokenAccountBalance(account).send().then((r) => r.value.uiAmountString, () => '0 (no USDC yet)');
  console.log(`address: ${address}\nUSDC:    ${held}\nIt needs no SOL. Send it only what you are ready to spend.`);
} else if (what === 'quote') {
  const p = provider();
  for (const [id, max_tokens] of [['claude-opus-5-6', 8_000], ['claude-opus-5-6', 16_000], ['claude-sonnet-5-6', 8_000], ['claude-haiku-5-5', 1_500]] as const) {
    const model = p.model(id)!;
    const res = await fetch(p.endpoint, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...p.headers },
      body: JSON.stringify({ model, max_tokens, stream: p.streams, messages: [{ role: 'user', content: 'x '.repeat(10_000) }] }) });
    const header = res.headers.get('payment-required');
    const terms = header && pickTerms(JSON.parse(Buffer.from(header, 'base64').toString()), p);
    console.log(`${model}, reply up to ${max_tokens}: ${terms ? `$${Number(terms.amount) / 1e6}` : `no acceptable price (${res.status})`}`);
  }
} else if (what === 'try' && file && pay === '--pay') {
  const p = provider(), ledger = openLedger({ file: ':memory:', testCredits: false });
  const c = createCompute({ provider: p, signer: await readKey(path.resolve(file)), rpcUrl, payments: ledger.payments, perCall: 0.05, perWish: 0.1, perDay: 0.1 });
  const run = meter();
  for (const text of ['Say hello in five words.', 'Say goodbye in five words.']) {
    try {
      const m = await c.client(run).messages.stream({ model: 'claude-haiku-5-5', max_tokens: 300, messages: [{ role: 'user', content: text }] }).finalMessage();
      console.log(m.model, m.stop_reason, JSON.stringify(m.usage), m.content.map((b) => (b.type === 'text' ? b.text : '')).join(''));
    } catch (err) { console.error((asPaymentError(err) as Error).message); }
  }
  console.log(ledger.payments.recent());
} else {
  console.log('node scripts/x402.ts wallet <key file> | quote <provider> | try <provider> <key file> --pay');
}
