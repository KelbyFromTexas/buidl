// Serving files from inside one folder, and nowhere else.
import { readFile, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { digest, MAX_FILE_BYTES, MIN_BYTES, pickEncoding, squeezer } from './compress.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};
export const contentType = (file: string) => TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';

/** The absolute path for a URL path under root, or null if it is not a plain relative path. */
export function safeJoin(root: string, urlPath: string): string | null {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (/[\\:\0]/.test(rel)) return null; // backslashes, drive letters, alternate streams
  const parts = rel.split('/');
  // No empty, "." or "..", hidden files, or the trailing dots and spaces Windows ignores.
  if (parts.some((p) => !p || p.startsWith('.') || /[. ]$/.test(p))) return null;
  const full = path.resolve(root, ...parts);
  return full.startsWith(path.resolve(root) + path.sep) ? full : null;
}

const TEXT = /\.(html|js|mjs|css|json|svg|txt|wasm|glb)$/i; // pictures, fonts and sounds are compressed already
const SUFFIX = { br: '-br', gzip: '-gz' };

// The content hash of each file as it was at one time and size, so "not changed" needs no reading.
const hashes = new Map<string, { stamp: string; hash: string }>();
const reading = new Map<string, Promise<{ hash: string; body: Buffer }>>();
function readHashed(file: string, stamp: string, size: number): Promise<{ hash: string; body: Buffer }> {
  const key = `${file}\0${stamp}`;
  let job = reading.get(key);
  if (!job) {
    job = readFile(file).then((body) => {
      const hash = digest(body);
      if (body.length === size) { // not caught in the middle of being written
        hashes.delete(file);
        hashes.set(file, { stamp, hash });
        if (hashes.size > 4000) hashes.delete(hashes.keys().next().value!);
      }
      return { hash, body };
    }).finally(() => reading.delete(key));
    reading.set(key, job);
  }
  return job;
}

/** The tag in If-None-Match that names this content in any of its encodings, if there is one. */
function matching(header: string | undefined, hash: string): string | null {
  for (const given of (header ?? '').split(',')) {
    const tag = given.trim().replace(/^W\//, '');
    if (tag === '*') return `"${hash}"`;
    if ([`"${hash}"`, `"${hash}-br"`, `"${hash}-gz"`].includes(tag)) return tag;
  }
  return null;
}

export async function sendFile(res: ServerResponse, file: string, headers: Record<string, string> = {}): Promise<boolean> {
  const { method, headers: asked } = res.req;
  const given = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  const out: Record<string, string> = { 'Content-Type': contentType(file), 'X-Content-Type-Options': 'nosniff', ...headers };
  // Already encoded, or not to be touched: passed on as it is.
  const mayEncode = TEXT.test(file) && !given.has('content-encoding') && !res.hasHeader('content-encoding')
    && !/\bno-transform\b/i.test(given.get('cache-control') ?? '');
  if (mayEncode) {
    const vary = [res.getHeader('vary'), given.get('vary')].filter(Boolean).join(', ');
    for (const name of Object.keys(out)) if (name.toLowerCase() === 'vary') delete out[name];
    out.Vary = !vary ? 'Accept-Encoding' : /\baccept-encoding\b/i.test(vary) ? vary : `${vary}, Accept-Encoding`;
  }
  let body: Buffer | undefined;
  let status = 200;
  try {
    const info = await stat(file);
    if (!info.isFile()) return false;
    const stamp = `${info.mtimeMs}:${info.size}`;
    const known = hashes.get(file);
    let hash = known?.stamp === stamp ? known.hash : undefined;
    if (hash === undefined) ({ hash, body } = await readHashed(file, stamp, info.size));
    out['Last-Modified'] = info.mtime.toUTCString();
    const held = method === 'GET' || method === 'HEAD' ? matching(asked['if-none-match'], hash) : null;
    if (held) {
      status = 304;
      out.ETag = held;
      body = undefined;
    } else {
      let encoding = mayEncode && info.size >= MIN_BYTES && info.size <= MAX_FILE_BYTES ? pickEncoding(asked['accept-encoding']) : null;
      const packed = encoding ? await squeezer.squeeze(`${file}\0${stamp}`, encoding, () => body ?? readFile(file)) : null;
      if (packed) {
        body = packed;
        out['Content-Encoding'] = encoding!;
      } else {
        encoding = null;
        if (method !== 'HEAD') body ??= await readFile(file);
      }
      out.ETag = `"${hash}${encoding ? SUFFIX[encoding] : ''}"`;
      out['Content-Length'] = String(body?.length ?? info.size);
    }
  } catch {
    return false;
  }
  res.writeHead(status, out);
  res.end(method === 'HEAD' ? undefined : body);
  return true;
}
