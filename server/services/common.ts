// What every outside service that makes things for the library looks like to the workshop (server/make.ts).
import type { Asset } from '../assets.ts';
import { MAX_BYTES } from '../assets.ts';
import { HttpError } from '../errors.ts';

export const PAID = ['model', 'rig', 'voice', 'music', 'sound', 'concept', 'texture'] as const;
export type Paid = (typeof PAID)[number];
/** What the Forge studio asks for beyond words: size, maps, and more pictures of the same thing. */
export const VIEWS = ['front', 'back', 'left', 'right', 'three-quarter', 'top', 'bottom'] as const;
export type View = (typeof VIEWS)[number];
export type Options = { triangles?: number; pbr?: boolean; texture?: 2048 | 4096; pose?: 'a-pose' | 't-pose'; views?: View[]; more?: { asset: Asset; data: Buffer }[] };
export type Order = {
  options?: Options;
  kind: Paid; prompt: string;
  source: { asset: Asset; data: Buffer } | null;
  signal: AbortSignal;
  /** What the maker sees while waiting. */
  say(note: string, percent?: number): void;
  /** Adds to the bill, or takes back with a negative number. In dollars. */
  bill(dollars: number): void;
  keep(data: Buffer, name?: string): Promise<void>;
};
export type Service = {
  id: string; name: string; makes: readonly Paid[];
  /** The most this can cost, in dollars: held before the work starts. */
  price(kind: Paid, prompt: string, fromPicture: boolean, options?: Options): number;
  /** False for a wish it has no way to meet. Without it: everything it makes. */
  handles?(kind: Paid, options: Options): boolean;
  run(o: Order): Promise<void>;
};

export const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const stop = () => { clearTimeout(t); reject(signal.reason); };
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});

export async function bytes(res: Response): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += part.length) > MAX_BYTES) throw new HttpError(502, 'The result was too big for a game');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/**
 * One request that may cost money. Never repeated by itself: a second try could be charged twice. The cost is billed
 * before it leaves, because when no answer comes back the service may well have done the work; a plain no takes it back.
 */
export async function order(service: string, url: string, init: RequestInit, o: Pick<Order, 'signal' | 'bill'>, cost: number, explain: (status: number, body: any) => string | undefined): Promise<Response> {
  if (cost) o.bill(cost);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: o.signal, redirect: 'error' });
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code ?? '';
    if (cost && ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(code)) o.bill(-cost); // it never got there
    throw e;
  }
  if (res.ok) return res;
  if (cost) o.bill(-cost);
  const text = await res.text().catch(() => '');
  console.error(service, res.status, text.slice(0, 300)); // may name the account, so it stays here
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  throw new HttpError(502, explain(res.status, body)
    ?? (res.status === 402 ? `${service} is out of credits` : res.status === 401 ? `${service} refused the server's key` : res.status === 429 ? `${service} is busy. Try again in a minute.` : `${service} could not make that (${res.status})`));
}

/** Asks about a task until `read` has an answer. A failed look says nothing about the task itself. */
export async function watch<T>(url: string, headers: Record<string, string>, everyMs: number, signal: AbortSignal, read: (task: any) => T | undefined): Promise<T> {
  for (;;) {
    await sleep(everyMs, signal);
    const task = await fetch(url, { headers, signal, redirect: 'error' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    signal.throwIfAborted();
    const found = task === null ? undefined : read(task);
    if (found !== undefined) return found;
  }
}

/** Fetching a finished file is safe to repeat, and the work is already paid for. */
export async function download(url: unknown, allowed: (u: URL) => boolean, everyMs: number, signal: AbortSignal): Promise<Buffer> {
  let u: URL;
  try { u = new URL(String(url)); } catch { throw new HttpError(502, 'The service gave no file'); }
  if (!allowed(u)) { console.error('unexpected file address:', u.origin); throw new HttpError(502, 'The service gave an unexpected address'); }
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(u, { signal, redirect: 'error' });
      if (!res.ok) throw new Error(`file: ${res.status}`);
      return await bytes(res);
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof HttpError) throw e;
      if (attempt === 3) { console.error('download:', (e as Error).message); throw new HttpError(502, 'The finished file could not be fetched'); }
      await sleep(everyMs, signal);
    }
  }
}
