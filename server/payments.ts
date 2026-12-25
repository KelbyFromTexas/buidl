// What the site itself paid for model calls, one line for each x402 payment. Kept in the same file as the games' books
// (server/ledger.ts), so there is one set of books. A payment is written down before it leaves the wallet; when no clear
// answer comes back it waits in `review` until the chain has said whether the money moved (genie/compute.ts looks it up).
import type { DatabaseSync } from 'node:sqlite';

export type Payment = {
  id: string; job: string | null; provider: string; model: string; wallet: string;
  /** Millionths of a dollar: what was signed for, and what the call really cost. */
  quoted: number; cost: number;
  /** `chain`: a transfer. `credit`: what the provider still owed us from earlier transfers. */
  how: 'chain' | 'credit';
  /** `lost`: credit that may be gone although nothing was delivered. */
  state: 'sent' | 'paid' | 'free' | 'lost' | 'review';
  sig: string | null; note: string; at: number;
};
type Row = Payment & { charged: number };
const today = () => new Date().toISOString().slice(0, 10);

export function createPayments(db: DatabaseSync, all: <T>(fn: () => T) => T, jobs: { refund(job: string, payment: string, dollars: number): void; jobOpen(job: string): boolean }) {
  db.exec(`CREATE TABLE IF NOT EXISTS payments(id TEXT PRIMARY KEY, job TEXT, provider TEXT NOT NULL, model TEXT NOT NULL, wallet TEXT NOT NULL,
      quoted INTEGER NOT NULL CHECK(quoted>0), cost INTEGER NOT NULL CHECK(cost>=0 AND cost<=quoted), charged INTEGER NOT NULL DEFAULT 1, how TEXT NOT NULL, state TEXT NOT NULL,
      sig TEXT UNIQUE, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, day TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS payments_day ON payments(day);
    CREATE INDEX IF NOT EXISTS payments_state ON payments(state);`);
  // the server stopped while these were on their way
  db.prepare("UPDATE payments SET state='review', note='The server stopped' WHERE state='sent' AND how='chain'").run();
  db.prepare("UPDATE payments SET state='lost', note='The server stopped' WHERE state='sent'").run();

  const one = (sql: string, ...a: (string | number)[]) => Number((db.prepare(sql).get(...a) as { n: number | null }).n ?? 0);
  /** Everything that left the wallet today or may have. */
  const today_ = () => one("SELECT SUM(quoted) n FROM payments WHERE day=? AND how='chain' AND state<>'free'", today());
  const get = (id: string) => db.prepare('SELECT * FROM payments WHERE id=?').get(id) as Row | undefined;

  return {
    spentToday: today_,
    get: (id: string): Payment | undefined => get(id),
    /** Writes a payment down. False when it would go over the day's limit: then nothing may be signed. */
    open(p: Pick<Payment, 'id' | 'job' | 'provider' | 'model' | 'wallet' | 'quoted' | 'how'>, dayLimit: number): boolean {
      return all(() => {
        if (p.how === 'chain' && today_() + p.quoted > dayLimit) return false;
        db.prepare("INSERT INTO payments(id,job,provider,model,wallet,quoted,cost,how,state,at,day) VALUES(?,?,?,?,?,?,?,?,'sent',?,?)")
          .run(p.id, p.job, p.provider, p.model, p.wallet, p.quoted, p.quoted, p.how, Date.now(), today());
        return true;
      });
    },
    /** `charged` is false when the game got its money back already, because it was given nothing. */
    end(id: string, state: 'paid' | 'free' | 'lost' | 'review', o: { cost?: number; sig?: string; note?: string; charged?: boolean } = {}): void {
      all(() => {
        const p = get(id);
        if (p?.state !== 'sent') return;
        const sig = o.sig && !db.prepare('SELECT 1 FROM payments WHERE sig=?').get(o.sig) ? o.sig : null; // a provider naming an old transfer is not proof of a new one
        const cost = state === 'free' ? 0 : Math.min(p.quoted, Math.max(0, Math.ceil(o.cost ?? p.quoted)));
        db.prepare('UPDATE payments SET state=?, cost=?, sig=?, note=?, charged=? WHERE id=?').run(state, cost, sig, (o.note ?? '').slice(0, 300), o.charged === false ? 0 : 1, id);
      });
    },
    waiting: (): Payment[] => db.prepare("SELECT * FROM payments WHERE state='review' ORDER BY at LIMIT 200").all() as Row[],
    /** What the chain said about a payment in review. A game that was charged for money that never moved gets it back. */
    resolve(id: string, moved: boolean, sig?: string): void {
      all(() => {
        const p = get(id);
        if (p?.state !== 'review') return;
        if (!moved && p.job && p.charged) {
          if (jobs.jobOpen(p.job)) return; // still being worked on: looked at again later
          jobs.refund(p.job, p.id, p.quoted / 1e6);
        }
        db.prepare('UPDATE payments SET state=?, cost=?, sig=? WHERE id=?').run(moved ? 'paid' : 'free', moved ? p.quoted : 0, sig ?? null, id);
      });
    },
    /** What a provider should still owe this wallet: paid at the ceiling, less what the calls cost. */
    credit: (provider: string, wallet: string): number => Math.max(0,
      one("SELECT SUM(CASE WHEN how='chain' THEN quoted-cost ELSE -cost END) n FROM payments WHERE provider=? AND wallet=? AND state<>'free'", provider, wallet)),
    recent: (limit = 20): Payment[] => db.prepare('SELECT * FROM payments ORDER BY at DESC LIMIT ?').all(limit) as Row[],
  };
}
export type Payments = ReturnType<typeof createPayments>;
