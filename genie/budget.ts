// A single server owns DATA_DIR. In-flight holds are local to it. Reported usage survives a restart,
// independently of the per-wish diagnostic log (which is written only when the whole wish finishes).
import { createReadStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { dailyBudget, price } from './cost.ts';
import { BudgetError } from './types.ts';

const SCALE = 100_000_000; // the cheapest token costs $0.01 per million
const ticks = (dollars: number) => Math.round(dollars * SCALE);
const today = () => new Date().toISOString().slice(0, 10);
const held = new Map<string, number>();
const spent = "The Genie has spent today's budget. Settings still work. New building opens again tomorrow.";

/** Reserve for input and the maximum reply. The last admitted call may overrun the balance. */
export function estimate(model: string, inputBytes: number, maxOutput: number): number {
  return price(model, { input: inputBytes, output: maxOutput, cacheRead: 0 });
}

/** Read old JSONL installations once, tolerating an incomplete final record. */
export async function legacySpend(file: string, day = today()): Promise<number> {
  const start = Date.parse(day);
  let total = 0;
  try {
    const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
    for await (const line of lines) {
      try {
        const r = JSON.parse(line);
        if (r.at >= start && r.at < start + 86_400_000 && Number.isFinite(r.cost) && r.cost > 0) total += ticks(r.cost);
      } catch { /* ignore malformed records */ }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return total / SCALE;
}

async function open(log: string) {
  const dir = path.dirname(log);
  await mkdir(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'genie-spend.sqlite'));
  try {
    db.exec('CREATE TABLE IF NOT EXISTS daily(day TEXT PRIMARY KEY, ticks INTEGER NOT NULL)');
    if (!db.prepare('SELECT 1 FROM daily LIMIT 1').get()) {
      const day = today();
      db.prepare('INSERT OR IGNORE INTO daily VALUES (?, ?)').run(day, ticks(await legacySpend(log, day)));
    }
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

function used(db: DatabaseSync, day: string) {
  return Number(db.prepare('SELECT ticks FROM daily WHERE day=?').get(day)?.ticks ?? 0);
}

export async function dailySpend(log: string): Promise<number> {
  const db = await open(log);
  try { return used(db, today()) / SCALE; } finally { db.close(); }
}

/** No await between checking and holding, or between charging and releasing. */
export async function reserve(log: string, estimateDollars: number) {
  const limit = ticks(dailyBudget());
  if (!limit) throw new BudgetError(spent);
  const db = await open(log);
  const day = today();
  const key = log + ':' + day;
  const pending = held.get(key) ?? 0;
  let hold: number;
  try {
    const left = limit - used(db, day) - pending;
    if (left <= 0) throw new BudgetError(pending ? 'Other requests are using the remaining daily budget. Try again shortly.' : spent);
    hold = Number.isFinite(limit) ? Math.min(left, Math.max(1, ticks(estimateDollars))) : 0;
    held.set(key, pending + hold);
  } catch (err) {
    db.close();
    throw err;
  }
  return (dollars: number) => {
    try {
      if (dollars > 0) db.prepare('INSERT INTO daily VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET ticks=ticks+excluded.ticks').run(day, ticks(dollars));
    } finally {
      const rest = (held.get(key) ?? 0) - hold;
      if (rest) held.set(key, rest);
      else held.delete(key);
      db.close();
    }
  };
}
