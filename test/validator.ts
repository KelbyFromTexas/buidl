// A real Solana chain of our own for the tests: nothing here touches a public network.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import * as k from '@solana/kit';
import { getCreateAccountInstruction, getTransferSolInstruction } from '@solana-program/system';
import * as t from '@solana-program/token';

// The Windows build takes transactions in but never puts them in a block, so there the Linux one is used, through WSL.
// Meteora's open market needs a release from 4 on. One unpacked in ~/.cache/genie/agave goes before the installed one.
const TOOL = 'PATH="$HOME/.cache/genie/agave/solana-release/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"';
const bash = (script: string): [string, string[]] => (process.platform === 'win32' ? ['wsl.exe', ['--', 'bash', '-c', script]] : ['bash', ['-c', script]]);
/** Programs copied from the real network, read only, with `solana program dump -u m <address> ~/.cache/genie/<file>`. */
const PROGRAMS = { metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s: 'metaq.so', dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: 'dbc.so', cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: 'damm2.so' };
const programs = Object.entries(PROGRAMS).map(([id, f]) => `$([ -s ~/.cache/genie/${f} ] && echo --bpf-program ${id} ~/.cache/genie/${f})`).join(' ');
// Meteora's own settings for tokens that move on: `solana account -u m A8gM… --output json -o ~/.cache/genie/dammcfg.json`
const moveOn = '$([ -s ~/.cache/genie/dammcfg.json ] && echo --account A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck ~/.cache/genie/dammcfg.json)';
export const hasMeteora = spawnSync(...bash('cd ~/.cache/genie && [ -s dbc.so ] && [ -s damm2.so ] && [ -s metaq.so ] && [ -s dammcfg.json ] && [ -x agave/solana-release/bin/solana-test-validator ]'), { timeout: 20_000 }).status === 0;
export const hasValidator = spawnSync(...bash(`${TOOL}; command -v solana-test-validator`), { timeout: 20_000 }).status === 0;
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); }); });

export async function startValidator() {
  const [rpcPort, faucet, gossip] = await Promise.all([freePort(), freePort(), freePort()]);
  const ledger = `/tmp/genie-ledger-${rpcPort}`;
  const bank = await k.generateKeyPairSigner(); // holds every coin of this chain from the start
  const from = 20_000 + Math.floor(Math.random() * 10_000);
  // "timeout": it ends by itself even if the tests are cut off
  const child = spawn(...bash(`${TOOL}; timeout 180 solana-test-validator --ledger ${ledger} --reset --quiet --limit-ledger-size 10000 ${programs} ${moveOn} --mint ${bank.address} --rpc-port ${rpcPort} --faucet-port ${faucet} --gossip-port ${gossip} --dynamic-port-range ${from}-${from + 60}; rm -rf ${ledger}`), { stdio: 'ignore' });
  const url = `http://127.0.0.1:${rpcPort}`;
  const rpc = k.createSolanaRpc(url) as any;
  const stop = async () => {
    const gone = child.exitCode === null ? new Promise((r) => child.once('exit', r)) : null;
    spawnSync(...bash(`pkill -f '^solana-test-validator --ledger ${ledger} '`), { timeout: 10_000 });
    await gone;
  };
  for (let i = 0; ; i++) {
    const up = await rpc.getBlockHeight().send().catch(() => 0n);
    if (up > 0n) break;
    if (i > 150 || child.exitCode !== null) { await stop(); throw new Error('the test chain did not start'); }
    await new Promise((r) => setTimeout(r, 200));
  }
  const landed = async (sig: string) => {
    for (let i = 0; i < 150; i++) {
      const s = (await rpc.getSignatureStatuses([sig]).send()).value[0];
      if (s?.err) throw new Error(`failed: ${JSON.stringify(s.err, (_, v) => (typeof v === 'bigint' ? String(v) : v))}`);
      if (s && s.confirmationStatus !== 'processed') return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('never landed');
  };
  const send = async (payer: k.KeyPairSigner, ix: k.Instruction[]) => {
    const { value } = await rpc.getLatestBlockhash().send();
    const m = k.pipe(k.createTransactionMessage({ version: 0 }), (x) => k.setTransactionMessageFeePayerSigner(payer, x), (x) => k.setTransactionMessageLifetimeUsingBlockhash(value, x), (x) => k.appendTransactionMessageInstructions(ix, x));
    const tx = await k.signTransactionMessageWithSigners(m);
    await rpc.sendTransaction(k.getBase64EncodedWireTransaction(tx as never), { encoding: 'base64' }).send();
    await landed(k.getSignatureFromTransaction(tx));
  };
  const fund = (who: string, sol: number) => send(bank, [getTransferSolInstruction({ source: bank, destination: k.address(who), amount: BigInt(sol * 1e9) })]);
  /** A new token, `amount` smallest units of it in `owner`'s hands. */
  const token = async (payer: k.KeyPairSigner, owner: string, amount: bigint, decimals: number) => {
    const mint = await k.generateKeyPairSigner();
    const space = t.getMintSize();
    const [ata] = await t.findAssociatedTokenPda({ owner: k.address(owner), mint: mint.address, tokenProgram: t.TOKEN_PROGRAM_ADDRESS });
    await send(payer, [
      getCreateAccountInstruction({ payer, newAccount: mint, space, lamports: await rpc.getMinimumBalanceForRentExemption(BigInt(space)).send(), programAddress: t.TOKEN_PROGRAM_ADDRESS }),
      t.getInitializeMint2Instruction({ mint: mint.address, decimals, mintAuthority: payer.address }),
      t.getCreateAssociatedTokenIdempotentInstruction({ payer, ata, owner: k.address(owner), mint: mint.address }),
      t.getMintToInstruction({ mint: mint.address, token: ata, mintAuthority: payer, amount }),
    ]);
    return mint.address as string;
  };
  return { url, rpc, stop, fund, token, landed, send };
}
