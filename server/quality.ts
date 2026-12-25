import { createHash } from 'node:crypto';
import { HttpError } from './errors.ts';

export type TestMode = 'solo' | 'duo' | 'mobile';
export type TestSpec = { version: number; mode: TestMode; seed: number };
export type Receipt = TestSpec & { digest: string; status: 'passed'|'failed'|'skipped'; at: number; durationMs: number; gameplayContract?: boolean; qaVerified?: true };
export const digestCode = (code: string) => createHash('sha256').update(code).digest('hex');
export function revision(raw: unknown): number {
  if (!Number.isSafeInteger(raw) || Number(raw) < 1) throw new HttpError(400,'Expected a positive revision number');
  return Number(raw);
}
export function testSpec(raw: Record<string, unknown>): TestSpec {
  const version = revision(raw.version), mode = raw.mode, seed = raw.seed;
  if (mode !== 'solo' && mode !== 'duo' && mode !== 'mobile') throw new HttpError(400,'Unknown test mode');
  if (!Number.isSafeInteger(seed) || Number(seed) < 1 || Number(seed) > 2147483646)
    throw new HttpError(400,'Seed must be an integer from 1 through 2147483646');
  return { version, mode, seed: Number(seed) };
}

// These are transient receipts from the server's test runner, never client assertions.
export function createQualityReceipts(limit = 128) {
  const receipts = new Map<string, Receipt>();
  const key = (game: string, n: number, mode: TestMode) => game + ':' + n + ':' + mode;
  return {
    remember(game: string, result: Receipt) {
      const k = key(game,result.version,result.mode);
      receipts.delete(k); receipts.set(k,{...result});
      while (receipts.size > limit) receipts.delete(receipts.keys().next().value!);
    },
    list(game: string) {
      return Array.from(receipts).filter(([k])=>k.startsWith(game+':')).map(([,v])=>({...v})).reverse();
    },
    /** What the tests of exactly this code said, if there were any. The worst counts. */
    said(game: string,n: number,digest: string): Receipt['status'] | undefined {
      const all = Array.from(receipts).filter(([k,r])=>k.startsWith(game+':') && r.version===n && r.digest===digest).map(([,r])=>r.status);
      return all.includes('failed') ? 'failed' : all.includes('passed') ? 'passed' : all[0];
    },
    qaPassed(game: string, n: number, digest: string): boolean {
      const r = receipts.get(key(game,n,'solo'));
      return r?.digest === digest && r.status === 'passed' && r.qaVerified === true;
    },
    require(game: string,n: number,digest: unknown, requireQA = false) {
      if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) throw new HttpError(400,'Expected tested code digest');
      // A later failed or skipped check cannot be masked by its previous passing receipt.
      const relevant = Array.from(receipts).filter(([k,r])=>k.startsWith(game+':') && r.version===n && r.digest===digest).map(([,r])=>r);
      if (!relevant.some(r=>r.status==='passed') || relevant.some(r=>r.status!=='passed'))
        throw new HttpError(409,'A passing test receipt for this exact revision is required; resolve failed or skipped tests first');
      if (requireQA && !relevant.some(r=>r.mode==='solo' && r.qaVerified===true))
        throw new HttpError(409,'Declared autonomous QA requires a passing solo test for every probe on this exact revision');
      return digest;
    },
  };
}
