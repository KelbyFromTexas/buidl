// What a game can spend on its genie. Every credit and every charge is a line that is never changed; a balance is
// always the sum of its lines. Work first holds money, notes its real cost as it goes, and gives the rest back.
// Test credits only: they stand for US dollars, counted in millionths, and are worth nothing.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { shown, units } from './chain.ts';
import { HttpError } from './errors.ts';
import { dataDir, newId } from './files.ts';
import { cleanText } from './store.ts';
import { createPayments } from './payments.ts';

/** One piece of work's money. `empty` is asked before each new model call, so work stops instead of overspending. */
export type Purse = { id?: string; spend(dollars: number): void; empty(): boolean; /** Dollars of real cost that still fit. */ left?(): number; end(): void };
/** Who asks for work, when that is not the owner in person: an access key or somebody they build with. `day` is the most
 *  it may use in one day, in millionths of a dollar, over all games together. */
export type Spender = { id: string; name: string; day: number };
/** How one collection of trading fees is divided, in millionths of a dollar. */
export type Shares = { total: bigint; inference: bigint; rewards: bigint; creator: bigint; platform: bigint };
/** What was paid on in $PUMP itself and never became dollars, in its smallest units (millionths too). */
export type Coins = { creator: bigint; platform: bigint };
/** Dollars on their way into a budget. */
export type Deposit = { id: string; game: string; network: string; amount: number; hash: string; valid: string; sig: string | null; state: 'open' | 'sent' | 'done' | 'failed' | 'expired' };
export type Kind = 'wish' | 'plan' | 'picture' | 'effect' | 'model' | 'rig' | 'voice' | 'music' | 'sound';

/** The books of the shared pool: what the site's main token earned, for anybody's wishes. No game can have this name. */
export const POOL = '*pool';
/** In dollars: the most one piece of work may take from the pool, and the most one person may in a day. */
export type PoolRules = { job: number; day: number };

const MILLION = 1_000_000;
const LEAST = 20_000; // two cents: less than this cannot start a wish
const MOST = 1000 * MILLION; // of test credits in one game
const text = (n: number) => (n < 0 ? `-${shown(BigInt(-n), 6)}` : shown(BigInt(n), 6));
const millionths = (dollars: number) => Math.ceil(dollars * MILLION - 1e-4); // rounded up, but not for the dust of floating point
const utcDay = (at = Date.now()) => new Date(at).toISOString().slice(0, 10);

export function openLedger(o: { file?: string; testCredits: boolean; markup?: number; pool?: PoolRules | null }) {
  if (o.pool && !(o.pool.job >= 0.02 && o.pool.day >= o.pool.job)) throw new Error('POOL_WISH_USD must be at least 0.02, and POOL_USER_DAILY_USD at least as much');
  const file = o.file ?? path.join(dataDir(), 'ledger.sqlite');
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try { return initializeLedger(db, o); }
  catch (error) {
    // Startup may fail before the caller owns a ledger to close.
    try { db.close(); } catch { /* keep the original startup error */ }
    throw error;
  }
}
function initializeLedger(db: DatabaseSync, o: { testCredits: boolean; markup?: number; pool?: PoolRules | null }) {
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS books(game TEXT PRIMARY KEY, on_ INTEGER NOT NULL, day INTEGER NOT NULL CHECK(day>0), job INTEGER NOT NULL CHECK(job>0));
    CREATE TABLE IF NOT EXISTS lines(n INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount<>0), ref TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL, day TEXT NOT NULL, UNIQUE(game, kind, ref));
    CREATE INDEX IF NOT EXISTS lines_game ON lines(game, n);
    CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, game TEXT NOT NULL, kind TEXT NOT NULL, note TEXT NOT NULL, hold INTEGER NOT NULL CHECK(hold>0), spent INTEGER NOT NULL DEFAULT 0 CHECK(spent>=0), state TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS jobs_open ON jobs(game, state);
    CREATE TABLE IF NOT EXISTS claims(sig TEXT PRIMARY KEY, game TEXT NOT NULL, network TEXT NOT NULL, total INTEGER NOT NULL CHECK(total>0), inference INTEGER NOT NULL, rewards INTEGER NOT NULL, creator INTEGER NOT NULL, platform INTEGER NOT NULL, credits INTEGER NOT NULL, valid TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, CHECK(inference+rewards+creator+platform=total));
    CREATE UNIQUE INDEX IF NOT EXISTS claims_one ON claims(game) WHERE state='sent';
    CREATE TABLE IF NOT EXISTS deposits(id TEXT PRIMARY KEY, game TEXT NOT NULL, network TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), hash TEXT NOT NULL UNIQUE, valid TEXT NOT NULL, sig TEXT UNIQUE, state TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS forwards(sig TEXT PRIMARY KEY, network TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), valid TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS forwards_one ON forwards(state) WHERE state='sent';
    CREATE INDEX IF NOT EXISTS deposits_game ON deposits(game, state);
    CREATE TRIGGER IF NOT EXISTS lines_stay BEFORE UPDATE ON lines BEGIN SELECT RAISE(ABORT, 'lines are never changed'); END;
    CREATE TRIGGER IF NOT EXISTS lines_keep BEFORE DELETE ON lines BEGIN SELECT RAISE(ABORT, 'lines are never removed'); END;`);
  // what the work cost the site, next to what the game was charged
  if (!(db.prepare('PRAGMA table_info(jobs)').all() as { name: string }[]).some((c) => c.name === 'cost')) db.exec('ALTER TABLE jobs ADD COLUMN cost INTEGER NOT NULL DEFAULT 0');
  if (!(db.prepare('PRAGMA table_info(jobs)').all() as { name: string }[]).some((c) => c.name === 'who')) db.exec('ALTER TABLE jobs ADD COLUMN who TEXT');
  for (const c of ['coin_creator', 'coin_platform']) if (!(db.prepare('PRAGMA table_info(claims)').all() as { name: string }[]).some((x) => x.name === c)) db.exec(`ALTER TABLE claims ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  // these fees belong to the pool, whatever the settings say by the time they land
  if (!(db.prepare('PRAGMA table_info(claims)').all() as { name: string }[]).some((c) => c.name === 'pool')) db.exec('ALTER TABLE claims ADD COLUMN pool INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE INDEX IF NOT EXISTS jobs_who ON jobs(who, at) WHERE who IS NOT NULL;
    CREATE INDEX IF NOT EXISTS jobs_who_open ON jobs(who) WHERE who IS NOT NULL AND state='open';
    CREATE INDEX IF NOT EXISTS lines_charge_day ON lines(day, game, ref) WHERE kind='charge';`);
  const markup = o.markup ?? 2; // a game pays this many times what its work costs the site
  if (!(markup >= 1 && markup <= 100)) throw new Error('PRICE_MARKUP must be a number from 1 to 100');
  // node:sqlite answers at once, so nothing else in this process can come between the start and the end of one of these
  const all = <T>(fn: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const one = (sql: string, ...a: (string | number)[]) => Number((db.prepare(sql).get(...a) as { n: number | null } | undefined)?.n ?? 0);
  const balance = (game: string) => one('SELECT SUM(amount) n FROM lines WHERE game=?', game);
  const held = (game: string) => one("SELECT SUM(hold) n FROM jobs WHERE game=? AND state='open'", game);
  const usedToday = (game: string, day = utcDay()) => -one("SELECT SUM(amount) n FROM lines WHERE game=? AND kind='charge' AND day=?", game, day);
  // Bound personal quotas by the UTC day of the immutable charge, not the day
  // the work started. Open holds reserve their full amount on any day until
  // settled. A verified x402 refund reduces the settled job's net spent amount
  // (without creating personal allowance on an unrelated refund day).
  const usedBy = (who: string, day = utcDay()) => one(`SELECT SUM(amount) n FROM (
    SELECT hold AS amount FROM jobs WHERE who=? AND state='open'
    UNION ALL
    SELECT MIN(j.spent, j.hold, -l.amount) AS amount
      FROM lines l JOIN jobs j ON j.id=l.ref AND j.game=l.game
      WHERE l.kind='charge' AND l.day=? AND j.who=? AND j.state<>'open'
  )`, who, day, who);
  const rules = (game: string) => game === POOL ? { on_: 1, day: Infinity, job: millionths(o.pool?.job ?? 1) } : (db.prepare('SELECT on_, day, job FROM books WHERE game=?').get(game) as { on_: number; day: number; job: number } | undefined) ?? { on_: 0, day: 5 * MILLION, job: MILLION };
  const line = (game: string, kind: string, amount: number, ref: string, note: string) => {
    const at = Date.now();
    return db.prepare('INSERT INTO lines(game,kind,amount,ref,note,at,day) VALUES(?,?,?,?,?,?,?)').run(game, kind, amount, ref, note, at, utcDay(at));
  };

  let shut = false; // work that outlives the server is settled at the next start
  function close(id: string, state: 'done' | 'cut off'): void {
    if (shut) return;
    all(() => {
      const j = db.prepare("SELECT game, kind, note, hold, spent FROM jobs WHERE id=? AND state='open'").get(id) as { game: string; kind: string; note: string; hold: number; spent: number } | undefined;
      if (!j) return; // closed already: a job is charged once
      const charge = Math.min(j.spent, j.hold); // anything past what was held is the site's loss, never a debt
      if (charge) line(j.game, 'charge', -charge, id, state === 'done' ? `${j.kind}: ${j.note}` : `${j.kind}: ${j.note} (cut off)`);
      db.prepare('UPDATE jobs SET state=? WHERE id=?').run(state, id);
    });
  }
  // work that was under way when the server stopped: charged for what it is known to have cost, the rest is free again
  for (const { id } of db.prepare("SELECT id FROM jobs WHERE state='open'").all() as { id: string }[]) close(id, 'cut off');

  const lines = (game: string, limit: number) => (db.prepare(`SELECT * FROM (SELECT n, kind, amount, ref, note, at, SUM(amount) OVER (ORDER BY n) after FROM lines WHERE game=?) ORDER BY n DESC LIMIT ?`).all(game, limit) as { n: number; kind: string; amount: number; ref: string; note: string; at: number; after: number }[]);

  /** How many times its cost a piece of work is charged: the pool pays just the cost, so all of it becomes work. */
  const timesOf = (game: string) => (game === POOL ? 1 : markup);
  /** Money a closed job was charged for a payment that never left the site's wallet. Safe to repeat: one refund for each payment. */
  function refund(job: string, payment: string, dollars: number): void {
    const j = db.prepare("SELECT game, hold, spent, cost FROM jobs WHERE id=? AND state<>'open'").get(job) as { game: string; hold: number; spent: number; cost: number } | undefined;
    if (!j) return;
    const spent = Math.max(0, j.spent - millionths(dollars * timesOf(j.game)));
    const back = Math.min(j.spent, j.hold) - Math.min(spent, j.hold);
    if (back) line(j.game, 'refund', back, payment, 'A payment that never went through');
    db.prepare('UPDATE jobs SET spent=?, cost=? WHERE id=?').run(spent, Math.max(0, j.cost - millionths(dollars)), job);
  }
  const jobOpen = (job: string) => !!db.prepare("SELECT 1 FROM jobs WHERE id=? AND state='open'").get(job);
  const payments = createPayments(db, all, { refund, jobOpen });

  const deposit = (id: string) => (db.prepare('SELECT * FROM deposits WHERE id=?').get(id) as Deposit | undefined) ?? null;

  return {
    markup,
    payments,
    testCredits: o.testCredits,
    /** Holds money for one piece of work. Null when the game does not use a budget: then the site's own daily limits are all there is. `price` is the most it can cost the site, when that is known; else the limit for one job is held. `by` has a limit of its own on top of the game's. */
    hold(game: string, kind: Kind, note: string, price?: number, by?: Spender, studioDaily = false): Purse | null {
      // Only the owner-approved detached studio executor may opt into spending
      // against the remaining daily project allowance without a separate job cap.
      // Ordinary wishes, keys, builders and fixed-price services keep their limits.
      if(studioDaily && (game === POOL || kind !== 'wish' || price !== undefined || by)) throw new HttpError(400, 'Studio roadmap holds require an owner-funded wish');
      const id = newId(), times = timesOf(game);
      const hold = all(() => {
        const r = rules(game);
        if (!r.on_) { if(studioDaily)throw new HttpError(402,'Enable the funded project budget before running a Studio roadmap.'); return 0; }
        const at = Date.now(), day = utcDay(at);
        const free = balance(game) - held(game);
        const left = r.day - usedToday(game, day) - held(game);
        const own = by ? by.day - usedBy(by.id, day) : Infinity;
        const fixed = price === undefined ? undefined : Math.max(1, millionths(price * times));
        const want = fixed === undefined ? Math.min(studioDaily ? r.day : r.job, free, left, own) : fixed;
        if (fixed !== undefined && want > r.job) throw new HttpError(402, `That costs ${text(want)}, more than this game allows for one job`);
        const need = fixed === undefined ? Math.min(LEAST, studioDaily ? r.day : r.job) : want;
        if (game === POOL && free < need) throw new HttpError(402, 'The free wishes are used up for now. They fill up again as people trade the token that pays for them.');
        if (game === POOL && own < need) throw new HttpError(402, 'You have used your free wishes for today');
        if (free < need) throw new HttpError(402, 'This game has run out of credits. Its owner can add some under Budget.');
        if (left < need) throw new HttpError(402, 'This game has used its budget for today');
        if (own < need) throw new HttpError(402, `Today's limit for ${by!.name} is used up`);
        db.prepare("INSERT INTO jobs(id,game,kind,note,hold,state,at,who) VALUES(?,?,?,?,?,'open',?,?)").run(id, game, kind, cleanText(note, 60) + (by ? ` (${by.name})` : ''), want, at, by?.id ?? null);
        return want;
      });
      if (!hold) return null;
      let cost = 0, spent = 0;
      return {
        id,
        left: () => Math.max(0, (hold - spent) / times / MILLION),
        // on disk each time: after a crash the cost so far is known
        spend(dollars) { if (!shut && Number.isFinite(dollars)) { cost = Math.max(0, cost + dollars); spent = millionths(cost * times); db.prepare("UPDATE jobs SET spent=?, cost=? WHERE id=? AND state='open'").run(spent, millionths(cost), id); } },
        empty: () => spent >= hold,
        end: () => close(id, 'done'),
      };
    },
    /** Who a person is to the pool, or null where there is no pool. */
    poolSpender: (user: string): Spender | null => (o.pool ? { id: `pool:${user}`, name: 'free', day: millionths(o.pool.day) } : null),
    /** Whether the pool can pay for one whole piece of work, so that none is cut short by its last cents. */
    poolReady: () => !!o.pool && balance(POOL) - held(POOL) >= millionths(o.pool.job),
    /** How the pool is doing. `filled` and `used` count from the start. */
    poolView() {
      const free = balance(POOL) - held(POOL);
      return {
        open: free >= LEAST, left: text(Math.max(0, free)), filled: text(one("SELECT SUM(amount) n FROM lines WHERE game=? AND kind='fees'", POOL)),
        used: text(-one("SELECT SUM(amount) n FROM lines WHERE game=? AND kind IN ('charge','refund')", POOL)), wishes: one("SELECT COUNT(*) n FROM lines WHERE game=? AND kind='charge'", POOL), day: text(millionths(o.pool?.day ?? 0)),
      };
    },
    /** What wishes used of the pool and has not been passed on from its wallet yet, in millionths. What is still on its way counts as passed on. */
    poolDue: () => BigInt(-one("SELECT SUM(amount) n FROM lines WHERE game=? AND kind IN ('charge','refund')", POOL) - one("SELECT SUM(amount) n FROM forwards WHERE state IN ('sent','done')")),
    /** Written down before it leaves, like a claim. One at a time. */
    forwardSent(f: { sig: string; network: string; amount: bigint; valid: string }): void {
      db.prepare("INSERT INTO forwards VALUES(?,?,?,?,'sent',?)").run(f.sig, f.network, Number(f.amount), f.valid, Date.now());
    },
    forwardOpen: () => (db.prepare("SELECT sig, network, valid FROM forwards WHERE state='sent'").get() as { sig: string; network: string; valid: string } | undefined) ?? null,
    forwardEnd(sig: string, state: 'done' | 'failed' | 'expired'): void { db.prepare("UPDATE forwards SET state=? WHERE sig=? AND state='sent'").run(state, sig); },
    /** What somebody with a limit has used of it today. */
    usedBy: (who: string) => text(usedBy(who)),
    view(game: string) {
      const r = rules(game), b = balance(game), h = held(game);
      const usual = db.prepare("SELECT AVG(-amount) n FROM (SELECT amount FROM lines WHERE game=? AND kind='charge' AND note LIKE 'wish:%' ORDER BY n DESC LIMIT 20)").get(game) as { n: number | null };
      return {
        on: !!r.on_, test: true, canAdd: o.testCredits, balance: text(b), held: text(h), free: text(b - h), usedToday: text(usedToday(game)), dayLimit: text(r.day), jobLimit: text(r.job),
        coming: text(one("SELECT SUM(amount) n FROM deposits WHERE game=? AND state='sent'", game)),
        usualWish: usual.n === null ? null : text(Math.round(usual.n)),
        lines: lines(game, 100).map((l) => ({ n: l.n, kind: l.kind, amount: text(l.amount), note: l.note, at: l.at, after: text(l.after) })),
      };
    },
    setRules(game: string, raw: Record<string, unknown>): void {
      const day = Number(units(raw.dayLimit, 6)), job = Number(units(raw.jobLimit, 6));
      if (day > MOST || job > day) throw new HttpError(400, job > day ? 'One job cannot cost more than a whole day' : 'A day is at most 1000');
      db.prepare('INSERT INTO books(game,on_,day,job) VALUES(?,?,?,?) ON CONFLICT(game) DO UPDATE SET on_=excluded.on_, day=excluded.day, job=excluded.job').run(game, raw.on === true ? 1 : 0, day, job);
    },
    /** Adds test credits. The same reference counts once, so a repeated request adds nothing. */
    credit(game: string, amount: unknown, ref: unknown, note = 'Test credits'): void {
      if (!o.testCredits) throw new HttpError(403, 'Test credits are switched off here');
      if (typeof ref !== 'string' || !/^[\w-]{8,80}$/.test(ref)) throw new HttpError(400, 'A reference is needed');
      const n = Number(units(amount, 6));
      all(() => {
        const old = db.prepare("SELECT amount FROM lines WHERE game=? AND kind='credit' AND ref=?").get(game, ref) as { amount: number } | undefined;
        if (old) { if (old.amount !== n) throw new HttpError(409, 'That reference was used for another amount'); return; }
        if (balance(game) + n > MOST) throw new HttpError(400, 'A game holds at most 1000 test credits');
        line(game, 'credit', n, ref, note);
      });
    },
    /** Trading fees on their way in, written down before the transaction leaves: a crash is then looked up, never repeated. One at a time for each game. */
    claimSent(c: { sig: string; game: string; network: string; valid: string; real?: boolean; pool?: boolean; coins?: Coins } & Shares): void {
      // real fees always become credits; play money only where test credits are allowed at all
      db.prepare("INSERT INTO claims(sig,game,network,total,inference,rewards,creator,platform,credits,valid,state,at,coin_creator,coin_platform,pool) VALUES(?,?,?,?,?,?,?,?,?,?,'sent',?,?,?,?)").run(c.sig, c.game, c.network, Number(c.total), Number(c.inference), Number(c.rewards), Number(c.creator), Number(c.platform), c.real || o.testCredits ? 1 : 0, c.valid, Date.now(), Number(c.coins?.creator ?? 0n), Number(c.coins?.platform ?? 0n), c.pool ? 1 : 0);
    },
    claimEnd(sig: string, state: 'done' | 'failed' | 'expired'): void {
      all(() => {
        const c = db.prepare("SELECT game, inference, credits, pool FROM claims WHERE sig=? AND state='sent'").get(sig) as { game: string; inference: number; credits: number; pool: number } | undefined;
        if (!c) return; // closed already: fees count once
        db.prepare('UPDATE claims SET state=? WHERE sig=?').run(state, sig);
        if (state === 'done' && c.credits && c.inference) line(c.pool ? POOL : c.game, 'fees', c.inference, sig, 'Trading fees');
      });
    },
    claimOpen: (game: string) => (db.prepare("SELECT sig, network, valid FROM claims WHERE game=? AND state='sent'").get(game) as { sig: string; network: string; valid: string } | undefined) ?? null,
    claimed(game: string) {
      const r = db.prepare("SELECT COUNT(*) times, COALESCE(SUM(total),0) total, COALESCE(SUM(inference),0) inference, COALESCE(SUM(rewards),0) rewards, COALESCE(SUM(creator),0) creator, COALESCE(SUM(platform),0) platform, COALESCE(SUM(coin_creator),0) coins FROM claims WHERE game=? AND state='done'").get(game) as Record<string, number>;
      return { times: r.times!, total: text(r.total!), inference: text(r.inference!), rewards: text(r.rewards!), creator: text(r.creator!), platform: text(r.platform!), creatorCoins: text(r.coins!) };
    },
    deposit,
    /** A payment that was built but not signed yet. A game has one of these at a time; asking again forgets the last. */
    depositOpen(d: { id: string; game: string; network: string; amount: bigint; hash: string; valid: string }): void {
      all(() => {
        db.prepare("DELETE FROM deposits WHERE game=? AND state='open'").run(d.game);
        db.prepare("INSERT INTO deposits VALUES(?,?,?,?,?,?,NULL,'open',?)").run(d.id, d.game, d.network, Number(d.amount), d.hash, d.valid, Date.now());
      });
    },
    /** Signed and about to leave. Null when it is not the payment that was asked for. */
    depositSent(game: string, id: string, hash: string, sig: string): Deposit | null {
      return all(() => {
        const d = deposit(id);
        if (!d || d.game !== game || d.hash !== hash) return null;
        if (d.state === 'open') db.prepare("UPDATE deposits SET state='sent', sig=? WHERE id=?").run(sig, id);
        return deposit(id);
      });
    },
    depositEnd(id: string, state: 'done' | 'failed' | 'expired'): void {
      all(() => {
        const d = deposit(id);
        if (d?.state !== 'sent') return; // closed already: a payment counts once
        db.prepare('UPDATE deposits SET state=? WHERE id=?').run(state, id);
        if (state === 'done') line(d.game, 'deposit', d.amount, d.sig!, 'USDC added');
      });
    },
    depositsSent: (game?: string) => (db.prepare(`SELECT id FROM deposits WHERE state='sent' ${game ? 'AND game=?' : ''}`).all(...(game ? [game] : [])) as { id: string }[]).map((d) => d.id),
    csv(game: string): string {
      // a cell that starts like a formula is made plain, as spreadsheets would run it
      const cell = (s: string) => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
      const rows = lines(game, 1_000_000).reverse().map((l) => [l.n, new Date(l.at).toISOString(), l.kind, text(l.amount), text(l.after), cell(l.note), cell(l.ref)].join(','));
      return `line,time,kind,amount,balance,note,reference\r\n${rows.join('\r\n')}${rows.length ? '\r\n' : ''}`;
    },
    close: () => { shut = true; db.close(); },
  };
}
export type Ledger = ReturnType<typeof openLedger>;
