// Only exact digest IDs in the shipped, reviewed CC0 list are served.
// Never proxy or fetch an arbitrary URL in response to untrusted game code.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { CURATED_ASSETS } from '../engine/curated-assets-catalog.js';

const byAssetId = new Map(CURATED_ASSETS.map(entry => [entry.assetId, entry]));
const ROOT = path.join(import.meta.dirname, '..', 'engine', 'curated-library');
export const curatedAssetFile = (id: string): string | null =>
  byAssetId.has(id) ? path.join(ROOT, id) : null;

export async function readCuratedAsset(id: string): Promise<Buffer | null> {
  const entry = byAssetId.get(id);
  const file = curatedAssetFile(id);
  if (!entry || !file) return null;
  try {
    const bytes = await readFile(file);
    return bytes.length === entry.bytes && createHash('sha256').update(bytes).digest('hex') === entry.sha256 ? bytes : null;
  } catch { return null; }
}
