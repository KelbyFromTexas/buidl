// One line per wish: where the time and the tokens went. No wish text, no code, no player ids.
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export type Usage = { input: number; output: number; cacheRead: number };
export type Metric = {
  at: number; route: string; ok: boolean; total: number;
  classify: number; context: number; model: number; test: number; usage: Usage;
};

export function meter() {
  const t0 = performance.now();
  const m: Metric = { at: Date.now(), route: 'deep', ok: false, total: 0, classify: 0, context: 0, model: 0, test: 0, usage: { input: 0, output: 0, cacheRead: 0 } };
  return {
    m,
    async time<T>(key: 'classify' | 'context' | 'model' | 'test', work: () => Promise<T>): Promise<T> {
      const from = performance.now();
      try {
        return await work();
      } finally {
        m[key] += Math.round(performance.now() - from);
      }
    },
    use(u: Partial<Usage>): void {
      for (const k of ['input', 'output', 'cacheRead'] as const) m.usage[k] += u[k] ?? 0;
    },
    async save(ok: boolean): Promise<void> {
      m.ok = ok;
      m.total = Math.round(performance.now() - t0);
      const dir = process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data');
      await mkdir(dir, { recursive: true });
      await appendFile(path.join(dir, 'genie-metrics.jsonl'), `${JSON.stringify(m)}\n`);
    },
  };
}
export type Meter = ReturnType<typeof meter>;
