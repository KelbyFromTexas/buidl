// P50 / P95 / P99 per route from data/genie-metrics.jsonl:  node bench/report.mjs [file]
import { readFile } from 'node:fs/promises';
const file = process.argv[2] ?? new URL('../data/genie-metrics.jsonl', import.meta.url);
const rows = (await readFile(file, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
const pct = (list, p) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(p * list.length) - 1)];
for (const route of [...new Set(rows.map((r) => r.route))]) {
  const of = rows.filter((r) => r.route === route);
  const input = of.reduce((n, r) => n + r.usage.input + r.usage.cacheRead, 0);
  console.log(`\n${route}: ${of.length} wishes, ${of.filter((r) => !r.ok).length} failed, ` +
    `${of.reduce((n, r) => n + r.usage.output, 0)} output tokens, cache hit ${input ? Math.round((100 * of.reduce((n, r) => n + r.usage.cacheRead, 0)) / input) : 0}%`);
  for (const k of ['classify', 'context', 'model', 'test', 'total']) {
    const v = of.map((r) => r[k]);
    console.log(`  ${k.padEnd(9)} p50 ${pct(v, 0.5)}  p95 ${pct(v, 0.95)}  p99 ${pct(v, 0.99)} ms`);
  }
}
