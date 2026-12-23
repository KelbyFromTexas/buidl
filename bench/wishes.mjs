// Reproducible wish benchmark: the same wishes on the same starting game, through the real genie.
//   node bench/wishes.mjs [label]   (uses GENIE_LOCAL_CLI or an API key, and spends that account)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { grantWish } from '../genie/index.ts';

const root = path.join(import.meta.dirname, '..');
const code = await readFile(path.join(root, 'games-templates', 'field', 'game.js'), 'utf8');
export const WISHES = [
  ['property', 'make me jump much higher'],
  ['property', 'make it a sunset'],
  ['small', 'give me a point every time I kick the ball, and show the score'],
  ['system', 'a race through ten glowing hoops with a countdown and a best time'],
  ['property', 'everything feels so sluggish, speed me up'],
  ['property', 'add 10 sheep and make it night'],
];
const only = process.env.BENCH_ONLY?.split(',').map(Number);
const rows = [];
for (const [i, [kind, wish]] of WISHES.entries()) {
  if (only && !only.includes(i)) continue;
  const marks = [];
  const t0 = performance.now();
  const at = () => Math.round(performance.now() - t0);
  let ok = true, summary = '';
  try {
    ({ summary } = await grantWish({ gameId: 'benchgame0', code, wish, history: [], onEvent: (e) => marks.push([at(), e.type, e.text ?? e.ok]) }));
  } catch (e) {
    ok = false;
    summary = e.message;
  }
  rows.push({ kind, wish, ok, ms: at(), marks, summary });
  console.log(`${ok ? 'ok ' : 'FAIL'} ${String(at()).padStart(6)} ms  ${kind.padEnd(8)} ${wish}`);
}
await mkdir(path.join(root, 'bench', 'results'), { recursive: true });
await writeFile(path.join(root, 'bench', 'results', `${process.argv[2] ?? 'run'}.json`), JSON.stringify(rows, null, 1));
