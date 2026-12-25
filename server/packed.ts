// The smaller files beside each model (see pack.ts): made once, in the background, the first time a game asks.
import { readFile, stat } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { assetFile, isAssetId } from './assets.ts';
import { writeAtomic } from './files.ts';

const MADE_BY = 1; // a new number makes all of them again
const MAX_WAITING = 200, LIMIT_MS = 60_000, REST_MS = 30_000;
export type Part = 'small' | 'rough' | 'light';
type Job = { id: string; light: boolean };
const partFile = (id: string, part: Part) => `${assetFile(id)}.${part}${MADE_BY}.glb`;
const doneFile = ({ id, light }: Job) => `${assetFile(id)}.${light ? 'lighter' : 'packed'}${MADE_BY}`; // says that it was tried
const there = (file: string) => stat(file).then((s) => s.isFile(), () => false);

const waiting: Job[] = [];
let running: Promise<void> | null = null, worker: Worker | null = null, rest: NodeJS.Timeout | undefined;

/** The file to send. `later`: it is being made now, so ask again. Null: there is none, use the model itself. */
export async function packedFile(id: string, part: Part): Promise<{ file: string } | 'later' | null> {
  if (!isAssetId(id) || !id.endsWith('.glb')) return null;
  if (await there(partFile(id, part))) return { file: partFile(id, part) };
  const light = part === 'light';
  if (await there(doneFile({ id, light })) || !(await there(assetFile(id)))) return null;
  packSoon(id, light);
  return 'later';
}
/** The smaller file if it is there already; asks for nothing. */
export const madeFile = async (id: string, part: Part) => (isAssetId(id) && await there(partFile(id, part)) ? partFile(id, part) : null);
export function packSoon(id: string, light = false): void {
  if (waiting.some((w) => w.id === id && w.light === light) || waiting.length >= MAX_WAITING) return;
  waiting.push({ id, light });
  running ??= work().finally(() => { running = null; });
}
/** For tests. */
export const packing = () => running ?? Promise.resolve();

async function work(): Promise<void> {
  clearTimeout(rest);
  while (waiting.length) {
    const job = waiting[0]!, { id, light } = job;
    try {
      if (!(await there(doneFile(job)))) {
        const made = await ask(await readFile(assetFile(id)), light);
        if (made.light) await writeAtomic(partFile(id, 'light'), Buffer.from(made.light));
        if (made.small) await writeAtomic(partFile(id, 'small'), Buffer.from(made.small));
        if (made.rough) await writeAtomic(partFile(id, 'rough'), Buffer.from(made.rough));
        await writeAtomic(doneFile(job), '');
      }
    } catch (e) {
      console.error('packing', id, (e as Error).message);
      await writeAtomic(doneFile(job), '').catch(() => {}); // not again and again
    }
    waiting.shift();
  }
  // its memory is worth more than a quick start next time
  rest = setTimeout(() => { if (!running) { const w = worker; worker = null; void w?.terminate(); } }, REST_MS);
  rest.unref();
}
let answer: ((e: Error | null, made?: any) => void) | null = null;
function ask(bytes: Buffer, light: boolean): Promise<{ small?: Uint8Array | null; rough?: Uint8Array | null; light?: Uint8Array | null }> {
  if (!worker) {
    // no server secrets in its environment
    const w = worker = new Worker(new URL('./pack-worker.ts', import.meta.url), { env: {}, resourceLimits: { maxOldGenerationSizeMb: 768 } });
    const gone = (e: Error) => { if (worker === w) { worker = null; answer?.(e); } };
    w.on('message', (m) => { if (worker === w) answer?.(m.error ? new Error(m.error) : null, m); });
    w.on('error', gone);
    w.on('exit', () => gone(new Error('stopped')));
    w.unref();
  }
  const w = worker;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { worker = null; void w.terminate(); answer?.(new Error('took too long')); }, LIMIT_MS);
    answer = (e, made) => { clearTimeout(timer); answer = null; if (e) reject(e); else resolve(made); };
    w.postMessage({ bytes: new Uint8Array(bytes), light });
  });
}
