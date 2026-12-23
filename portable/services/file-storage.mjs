// Node-only adapter. Import this from a trusted server; the portable index never imports Node.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { ServiceError, assertStorageKey, utf8Size } from './data.mjs';
import { checkWrite, nextRevision, storageLimits } from './storage.mjs';

// Serialize writes across instances in this process using the same directory.
// This does not supply cross-process locking, so use a transactional database for multiple workers.
const tails = new Map();
function serial(directory, work) {
  const next = (tails.get(directory) ?? Promise.resolve()).then(work);
  const tail = next.catch(() => {});
  tails.set(directory, tail);
  void tail.then(() => { if (tails.get(directory) === tail) tails.delete(directory); });
  return next;
}

function fileName(key) {
  return `entry-${createHash('sha256').update(key).digest('hex')}.json`;
}

/** Atomic replace + compare-and-set, in a private directory supplied by the trusted host. */
export function createFileStorage(directory, options = {}) {
  if (typeof directory !== 'string' || !directory) throw new ServiceError('invalid_storage', 'A private storage directory is required');
  const root = path.resolve(directory);
  const { maxValueBytes, maxKeys } = storageLimits(options);
  // JSON wrapping may escape each byte of the original UTF-8 record into several characters.
  const maxRecordBytes = maxValueBytes * 6 + 4096;

  async function read(key) {
    assertStorageKey(key);
    let file;
    try {
      file = await open(path.join(root, fileName(key)), 'r');
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > maxRecordBytes) throw new ServiceError('corrupt_record', 'Storage record is not a bounded file');
      const bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const r = await file.read(bytes, offset, bytes.length - offset, offset);
        if (r.bytesRead === 0) throw new ServiceError('corrupt_record', 'Storage record was truncated');
        offset += r.bytesRead;
      }
      let record;
      try { record = JSON.parse(bytes.toString('utf8')); } catch { throw new ServiceError('corrupt_record', 'Storage record was not valid JSON'); }
      if (record?.format !== 1 || record.key !== key || !Number.isSafeInteger(record.revision) ||
          record.revision < 1 || typeof record.value !== 'string' || utf8Size(record.value) > maxValueBytes) {
        throw new ServiceError('corrupt_record', 'Storage record metadata is invalid');
      }
      return { revision: record.revision, value: record.value };
    } finally { await file.close(); }
  }

  async function writeAtomically(name, text) {
    const temporary = path.join(root, `.pending-${randomBytes(16).toString('hex')}`);
    let handle;
    let created = false;
    try {
      handle = await open(temporary, 'wx', 0o600);
      created = true;
      await handle.writeFile(text, 'utf8');
      await handle.sync();
      await handle.close();
      handle = undefined;
      const destination = path.join(root, name);
      for (let attempt = 0;; attempt++) {
        try { await rename(temporary, destination); break; }
        catch (error) {
          if (attempt >= 5 || !['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
          await new Promise(resolve => setTimeout(resolve, 15 * (attempt + 1)));
        }
      }
    } finally {
      await handle?.close().catch(() => {});
      // A failed cleanup after an already-committed replace must not report a false save failure.
      if (created) await rm(temporary, { force: true }).catch(() => {});
    }
  }

  return Object.freeze({
    get: read,
    async set(key, value, { expectedRevision } = {}) {
      checkWrite(key, value, expectedRevision, maxValueBytes);
      return serial(root, async () => {
        await mkdir(root, { recursive: true, mode: 0o700 });
        const current = await read(key);
        const revision = nextRevision(current, expectedRevision);
        if (current === null) {
          const files = await readdir(root);
          if (files.filter(name => /^entry-[a-f0-9]{64}\.json$/.test(name)).length >= maxKeys) {
            throw new ServiceError('storage_full', 'Storage key limit reached');
          }
        }
        await writeAtomically(fileName(key), JSON.stringify({ format: 1, key, revision, value }));
        return { revision, value };
      });
    },
  });
}
