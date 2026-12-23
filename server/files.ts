// Small file helpers shared by the store, the wish board and the limits.
import { randomBytes, randomInt } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const dataDir = () => path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export const newId = () => Array.from({ length: 10 }, () => ALPHABET[randomInt(36)]).join('');
export const isId = (s: unknown): s is string => typeof s === 'string' && /^[a-z0-9]{10}$/.test(s);

/** Write through a temp file so a crash never leaves half a file behind. */
export async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(tmp, data);
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(tmp, file);
    } catch (err) {
      // Windows refuses the rename for a moment while another handle is open.
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 20 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) {
        await rm(tmp, { force: true });
        throw err;
      }
      await new Promise((r) => setTimeout(r, 10 + attempt * 5));
    }
  }
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw err;
  }
}

const locks = new Map<string, Promise<unknown>>();
/** Run read-modify-write sections for one key one at a time. */
export function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  void tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}
