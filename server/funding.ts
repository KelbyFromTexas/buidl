// Pays USDC into a game's budget. The owner signs one transfer that this server built, with the deposit's own number in it.
// Only that very transfer counts, only once it has landed, and only once. Test networks only, until the security review.
import type { Chain, Network, Prepared } from './chain.ts';
import { shown, units } from './chain.ts';
import { HttpError } from './errors.ts';
import { newId, withLock } from './files.ts';
import type { Launcher } from './launch.ts';
import type { Ledger } from './ledger.ts';
import { messageHash } from './tokens.ts';

const LEAST = 1_000_000n, MOST = 1_000_000_000n; // one dollar, a thousand dollars

export function createFunding(o: { chain: Chain; ledger: Ledger; launcher: Launcher; networks: Network[] }) {
  /** Where a game can be paid for: play money only counts where test credits are allowed at all. */
  async function networks(): Promise<{ id: string; name: string }[]> {
    if (!o.ledger.testCredits) return [];
    const dollars = await Promise.all(o.networks.map((n) => o.launcher.dollar(n.id)));
    return o.networks.filter((n, i) => n.test && n.sends && dollars[i]).map(({ id, name }) => ({ id, name }));
  }

  async function prepare(userId: string, game: string, raw: Record<string, unknown>): Promise<{ id: string; prepared: Prepared }> {
    const net = o.networks.find((n) => n.id === raw.network);
    if (net && !net.test) throw new HttpError(403, 'Games can be paid for on test networks only, until the security review is done');
    if (!net || !(await networks()).some((n) => n.id === net.id)) throw new HttpError(400, 'USDC cannot be added on that network');
    const amount = units(raw.amount, 6);
    if (amount < LEAST || amount > MOST) throw new HttpError(400, 'Add between 1 and 1000 USDC at a time');
    const id = newId(), mint = (await o.launcher.dollar(net.id))!;
    const prepared = await o.chain.prepare(net.id, userId, { do: 'send', from: String(raw.from), to: await o.launcher.claimer(net.id), amount: shown(amount, 6), mint }, id);
    o.ledger.depositOpen({ id, game, network: net.id, amount, hash: messageHash(prepared.tx), valid: prepared.lastValid });
    return { id, prepared };
  }

  /** Looks up what became of a deposit that was sent. A slow network never makes one count as lost. */
  const settle = (id: string) => withLock(`deposit:${id}`, async () => {
    const d = o.ledger.deposit(id);
    if (d?.state !== 'sent') return d;
    // a minute past its last moment: one server of the network can be behind another
    const { status } = await o.chain.status(d.network, d.sig, String(BigInt(d.valid) + 150n));
    if (status !== 'waiting') o.ledger.depositEnd(id, status);
    return o.ledger.deposit(id);
  });

  /** Takes the signed transfer: exactly the one that was asked for. Safe to repeat. */
  async function send(game: string, id: string, wire: unknown): Promise<{ status: string }> {
    const hash = messageHash(String(wire)), sig = o.chain.signatureOf(wire);
    // written down before it leaves, so a crash is looked up and nothing that was paid is forgotten
    const d = o.ledger.depositSent(game, id, hash, sig);
    if (!d) throw new HttpError(400, 'That is not the payment that was asked for. Start again.');
    if (d.state === 'sent' && d.sig === sig) await o.chain.send(d.network, wire);
    return { status: (await settle(id))!.state };
  }
  async function status(game: string, id: string): Promise<{ status: string }> {
    const d = o.ledger.deposit(id);
    if (!d || d.game !== game) throw new HttpError(404, 'No such payment');
    return { status: (await settle(id))!.state };
  }
  /** Settles everything that is on its way, for one game or for all. */
  async function settleAll(game?: string): Promise<void> {
    await Promise.all(o.ledger.depositsSent(game).map((id) => settle(id).catch((err: Error) => console.error('deposit:', err.message))));
  }
  return { networks, prepare, send, status, settleAll };
}
export type Funding = ReturnType<typeof createFunding>;
