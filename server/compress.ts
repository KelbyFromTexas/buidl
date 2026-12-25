// Making text smaller on the way out: which encoding a browser takes, and a small memory of what was already compressed.
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

export type Encoding = 'br' | 'gzip';

export const MIN_BYTES = 1024;
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_CACHE_BYTES = 48 * 1024 * 1024;
const ENTRY_COST = 200; // what remembering an answer costs beside its bytes

const br = promisify(brotliCompress), gz = promisify(gzip);
/** The one place that compresses; tests replace it to count. */
export const zip = {
  run: (body: Buffer, encoding: Encoding): Promise<Buffer> => encoding === 'br'
    ? br(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } })
    : gz(body, { level: 6 }),
};

export const digest = (body: Buffer) => createHash('sha256').update(body).digest('base64url').slice(0, 22);

/** br, else gzip, from what Accept-Encoding allows; null means send it as it is. */
export function pickEncoding(header: string | string[] | undefined): Encoding | null {
  const weights = new Map<string, number>();
  for (const part of String(header ?? '').toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim());
    const q = params.map((p) => /^q\s*=\s*([\d.]+)$/.exec(p)?.[1]).find((v) => v !== undefined);
    weights.set(name!, q === undefined ? 1 : Number(q) || 0);
  }
  const takes = (name: string) => (weights.get(name) ?? weights.get('*') ?? 0) > 0;
  return takes('br') ? 'br' : takes('gzip') ? 'gzip' : null;
}

/** Compressed bodies by key, the least recently used dropped first. Requests for the same one share one job. */
export function createSqueezer(maxBytes = MAX_CACHE_BYTES) {
  const kept = new Map<string, Buffer | null>(); // null: compressing this one is not worth it
  const jobs = new Map<string, Promise<Buffer | null>>();
  let used = 0;
  const cost = (key: string, body: Buffer | null) => ENTRY_COST + key.length + (body?.length ?? 0);
  function keep(key: string, body: Buffer | null): void {
    if (cost(key, body) > maxBytes) return;
    kept.set(key, body);
    used += cost(key, body);
    for (const [old, gone] of kept) {
      if (used <= maxBytes) break;
      kept.delete(old);
      used -= cost(old, gone);
    }
  }
  return {
    get size() { return used; },
    /** The compressed body, or null to send the plain one. `load` is only called when there is work to do. */
    squeeze(key: string, encoding: Encoding, load: () => Buffer | Promise<Buffer>): Promise<Buffer | null> {
      const id = `${encoding}\0${key}`;
      const hit = kept.get(id);
      if (hit !== undefined) {
        kept.delete(id);
        kept.set(id, hit);
        return Promise.resolve(hit);
      }
      let job = jobs.get(id);
      if (!job) {
        job = (async () => {
          const plain = await load();
          if (plain.length < MIN_BYTES || plain.length > MAX_FILE_BYTES) return null;
          const packed = await zip.run(plain, encoding);
          // zlib answers with a view of a 16 to 64 KB working buffer; a copy of just the bytes is what may be kept
          const body = packed.length <= plain.length * 0.95 ? Buffer.from(new Uint8Array(packed).buffer) : null;
          keep(id, body);
          return body;
        })().catch(() => null).finally(() => jobs.delete(id)); // a failure is not remembered
        jobs.set(id, job);
      }
      return job;
    },
  };
}

export const squeezer = createSqueezer();

/** For text made or authorised per request: kept by its own content, so only someone allowed to see it gets it. */
export async function squeezeText(accept: string | string[] | undefined, text: string): Promise<{ body: Buffer; headers: Record<string, string> }> {
  const plain = Buffer.from(text);
  const encoding = pickEncoding(accept);
  const packed = encoding && plain.length >= MIN_BYTES ? await squeezer.squeeze(`text\0${digest(plain)}`, encoding, () => plain) : null;
  const body = packed ?? plain;
  return { body, headers: { Vary: 'Accept-Encoding', 'Content-Length': String(body.length), ...(packed && { 'Content-Encoding': encoding! }) } };
}
