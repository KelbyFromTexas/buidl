// One line per wish: where the time and the tokens went. No wish text, no code, no player ids.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { price } from './cost.ts';
import { dailySpend, legacySpend, reserve } from './budget.ts';
import { asPaymentError } from './compute.ts';
import { BudgetError, SPENT } from './types.ts';
import type { Purse } from './types.ts';

export type Usage = { input: number; output: number; cacheRead: number };
export type Metric = {
  at: number; route: string; ok: boolean; total: number;
  classify: number; context: number; model: number; test: number; usage: Usage; cost?: number;
};

const file = () => path.join(process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data'), 'genie-metrics.jsonl');

export async function note(m: Metric): Promise<void> {
  await mkdir(path.dirname(file()), { recursive: true });
  await appendFile(file(), `${JSON.stringify(m)}\n`);
}
export const rollback = () => note({ at: Date.now(), route: 'undo', ok: true, total: 0, classify: 0, context: 0, model: 0, test: 0, usage: { input: 0, output: 0, cacheRead: 0 } });

/** Dollars spent since midnight UTC. */
export async function spentToday(from = file()): Promise<number> {
  return from === file() ? dailySpend(from) : legacySpend(from);
}

/** P50 / P95 / P99 and the rest, per route. */
export async function summary(from = file()) {
  const text = await readFile(from, 'utf8').catch(() => '');
  const rows = text.split('\n').flatMap((l) => {
    try { return l ? [JSON.parse(l) as Metric] : []; } catch { return []; }
  });
  const pct = (list: number[], p: number) => list.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(p * list.length) - 1)] ?? 0;
  const wishes = rows.filter((r) => r.route !== 'undo');
  const share = (n: number, of: number) => (of ? Math.round((100 * n) / of) : 0);
  return {
    wishes: wishes.length,
    cost: wishes.reduce((n, r) => n + (r.cost ?? 0), 0),
    spentToday: await spentToday(from),
    errorRate: share(wishes.filter((r) => !r.ok).length, wishes.length),
    rollbackRate: share(rows.length - wishes.length, wishes.length),
    reused: share(wishes.filter((r) => r.route === 'cached').length, wishes.length),
    routes: [...new Set(wishes.map((r) => r.route))].map((route) => {
      const of = wishes.filter((r) => r.route === route);
      const sum = (f: (r: Metric) => number) => of.reduce((n, r) => n + f(r), 0);
      const read = sum((r) => r.usage.cacheRead);
      return {
        route, count: of.length, failed: of.filter((r) => !r.ok).length, outputTokens: sum((r) => r.usage.output),
        promptCache: share(read, read + sum((r) => r.usage.input)),
        ms: Object.fromEntries((['classify', 'context', 'model', 'test', 'total'] as const).map((k) => {
          const v = of.map((r) => r[k]);
          return [k, [pct(v, 0.5), pct(v, 0.95), pct(v, 0.99)]];
        })),
      };
    }),
  };
}

/** `free`: answered on the asker's own Claude plan. Tokens are noted, but no money is counted or limited. */
export function meter(purse?: Purse, onFirstModel?: () => void, free = false) {
  const t0 = performance.now();
  const m: Metric = { at: Date.now(), route: 'deep', ok: false, total: 0, classify: 0, context: 0, model: 0, test: 0, usage: { input: 0, output: 0, cacheRead: 0 } };
  let bought = false; // this run's calls are bought one by one, so their price is known and not worked out from tokens
  const add = (cost: number) => { if (free) return; m.cost = Math.max(0, (m.cost ?? 0) + cost); purse?.spend(cost); };
  return {
    m,
    purse,
    /** Money for one bought model call: added before it is paid, corrected (a negative number) once the price is known. */
    charge(dollars: number): void { bought = true; add(dollars); },
    async time<T>(key: 'classify' | 'context' | 'model' | 'test', work: () => Promise<T>, estimate = Infinity): Promise<T> {
      const paid = key === 'model' || key === 'classify';
      if (paid && purse?.empty()) throw new BudgetError(SPENT);
      const settle = paid && !free ? await reserve(file(), estimate) : undefined;
      const before = m.cost ?? 0;
      const from = performance.now();
      try {
        if (key === 'model' && onFirstModel) {
          onFirstModel();
          onFirstModel = undefined;
        }
        return await work();
      } catch (err) {
        throw asPaymentError(err);
      } finally {
        m[key] += Math.round(performance.now() - from);
        settle?.((m.cost ?? 0) - before);
      }
    },
    use(u: Partial<Usage>, model = ''): void {
      if (!bought) add(price(model, { input: 0, output: 0, cacheRead: 0, ...u }));
      for (const k of ['input', 'output', 'cacheRead'] as const) m.usage[k] += u[k] ?? 0;
    },
    async save(ok: boolean): Promise<void> {
      m.ok = ok;
      m.total = Math.round(performance.now() - t0);
      await note(m);
    },
  };
}
export type Meter = ReturnType<typeof meter>;
