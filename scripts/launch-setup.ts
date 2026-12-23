// Writes this site's launch terms to a test network, once. They can never be changed there afterwards.
//   node --env-file-if-exists=.env scripts/launch-setup.ts devnet          tries it, writes nothing
//   node --env-file-if-exists=.env scripts/launch-setup.ts devnet --send   writes it
// START_VALUE and GRADUATE_VALUE: what all the tokens are worth at the start, and when trading moves to the open market, in dollars.
import { createChain, networksFromEnv } from '../server/chain.ts';
import { createLauncher } from '../server/launch.ts';
import { openLedger } from '../server/ledger.ts';

const id = process.argv[2] ?? '', send = process.argv.includes('--send');
const networks = networksFromEnv(), ledger = openLedger({ file: ':memory:', testCredits: false });
const pad = createLauncher({ chain: createChain({ networks }), ledger, networks });
const start = Number(process.env.START_VALUE || 3000), graduate = Number(process.env.GRADUATE_VALUE || 25_000);
console.log(`Fees go to ${await pad.claimer()}. It pays for this too, so it needs about 0.02 SOL on ${id}.`);
try {
  const r = await pad.setUp(id, { quote: process.env.LAUNCH_QUOTE_MINT || undefined, start, graduate, send });
  console.log(`$${start} at the start, on to the open market at $${graduate}, when $${r.raised} has been raised.`);
  console.log(r.config ? `Written: ${r.config}` : 'It would work. Run it again with --send to write it.');
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
ledger.close();
