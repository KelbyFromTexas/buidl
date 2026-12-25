// One model at a time, away from the thread that answers players.
import { parentPort } from 'node:worker_threads';
import { LIGHT, pack, rough } from './pack.ts';

parentPort!.on('message', async ({ bytes, light }: { bytes: Uint8Array; light: boolean }) => {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (light) {
      const [small, less] = [await pack(file), await pack(file, LIGHT)];
      return parentPort!.postMessage({ light: less.length < Math.min(small.length, file.length) * 0.9 ? less : null });
    }
    const [small, first] = [await pack(file).catch(() => null), await rough(file).catch(() => null)];
    parentPort!.postMessage({ small: small && small.length < file.length * 0.9 ? small : null, rough: first });
  } catch (e) { parentPort!.postMessage({ error: String((e as Error).message) }); }
});
