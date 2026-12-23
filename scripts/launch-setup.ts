// Writes this site's launch terms to a network, once. They can never be changed there afterwards.
//   node --env-file-if-exists=.env scripts/launch-setup.ts devnet          tries it, writes nothing
//   node --env-file-if-exists=.env scripts/launch-setup.ts devnet --send   writes it
// For mainnet, SOLANA_MAINNET_LAUNCHES=1 and FEE_KEY_FILE (whose wallet collects every fee for good, and pays for this) must be set.
// PAY_KEY_FILE: another wallet's key file, when that one should pay for writing the terms.
// START_VALUE and GRADUATE_VALUE: what all the tokens are worth at the start, and when trading moves to the open market, in dollars.
import * as k from '@solana/kit';
import { readFile } from 'node:fs/promises';
import { createChain, networksFromEnv } from '../server/chain.ts';
import { createLauncher } from '../server/launch.ts';
import { openLedger } from '../server/ledger.ts';

const id = process.argv[2] ?? '', send = process.argv.includes('--send');
const networks = networksFromEnv(), ledger = openLedger({ file: ':memory:', testCredits: false });
const pad = createLauncher({ chain: createChain({ networks }), ledger, networks });
const start = Number(process.env.START_VALUE || 3000), graduate = Number(process.env.GRADUATE_VALUE || 25_000);
try {
  const pays = process.env.PAY_KEY_FILE, payer = pays ? await k.createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(await readFile(pays, 'utf8')))) : undefined;
  console.log(`Fees go to ${await pad.claimer(id)}. ${payer ? `${payer.address} pays` : 'It pays'} for this.`);
  const r = await pad.setUp(id, { quote: process.env.LAUNCH_QUOTE_MINT || undefined, start, graduate, send, payer });
  console.log(`$${start} at the start, on to the open market at $${graduate}, when $${r.raised} has been raised.`);
  console.log(r.config ? `Written: ${r.config}` : 'It would work. Run it again with --send to write it.');
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
ledger.close();
