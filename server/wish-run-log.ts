import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { RunEvent, RunReceipt, RunPhase, WishRequest } from '../genie/run-contract.ts';
import { dataDir } from './files.ts';
import { HttpError } from './errors.ts';
import { redactDiagnostic } from './wish-context.ts';
import { cleanTweaks } from '../engine/tweaks.js';

type Result = { code: string; summary: string; tweaks?: Record<string, unknown>; remember?: string[] };
type RecordRow = { receipt: RunReceipt; result?: Result };
const clean = (s: unknown, n = 2000) => redactDiagnostic(String(s ?? '').slice(0, n));
export function safeRunEvent(e: RunEvent): RunEvent {
  switch (e.type) {
    case 'status': case 'say': return { type: e.type, text: clean(e.text) };
    case 'route': return { type: 'route', route: clean(e.route, 80), ...(e.model ? { model: clean(e.model, 100) } : {}) };
    case 'test': return { type: 'test', ok: !!e.ok, errors: (e.errors ?? []).slice(0, 5).map((s) => clean(s, 1000)) };
    case 'error': return { type: 'error', message: clean(e.message, 700) };
    case 'review': return { type: 'review', summary: clean(e.summary), ...(e.partial === true ? {partial:true as const} : {}) };
    case 'done': {
      const tweaks = cleanTweaks(e.tweaks);
      return { type: 'done', version: e.version, summary: clean(e.summary), ...(Object.keys(tweaks).length ? { tweaks } : {}), ...(e.partial === true ? {partial:true as const} : {}) };
    }
  }
}

/** A single server owns its data directory. Tracked runs survive browser disconnects;
 * after a server crash any in-flight work is explicitly interrupted, never silently restarted. */
export class WishRunLog {
  #db?: DatabaseSync;
  #open(): DatabaseSync {
    if (this.#db) return this.#db;
    const dir = dataDir(); mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(path.join(dir, 'wish-runs.sqlite'));
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, game TEXT NOT NULL, user TEXT NOT NULL,
        status TEXT NOT NULL, updated INTEGER NOT NULL, receipt TEXT NOT NULL, result TEXT);
      CREATE INDEX IF NOT EXISTS runs_game_user ON runs(game,user,updated);
      CREATE TABLE IF NOT EXISTS run_ids(id TEXT PRIMARY KEY);
      INSERT OR IGNORE INTO run_ids SELECT id FROM runs;`);
    this.#db = db;
    for (const row of db.prepare("SELECT receipt FROM runs WHERE status IN ('working','applying')").all()) {
      const r = JSON.parse(String(row.receipt)) as RunReceipt;
      this.finish(r, 'interrupted', { type: 'error', message: 'The server restarted during this run. Check current draft before retrying; it will not restart or spend automatically.' });
    }
    return db;
  }
  create(gameId: string, user: string, prompt: string, req: WishRequest): RunReceipt {
    const db = this.#open();
    if (db.prepare('SELECT 1 FROM run_ids WHERE id=?').get(req.runId)) throw new HttpError(409, 'This run already exists. Open its recorded result.');
    if (Number(db.prepare("SELECT COUNT(*) n FROM runs WHERE game=? AND user=? AND status='review'").get(gameId, user)!.n) >= 5) throw new HttpError(409, 'Review or reject pending candidates before creating more.');
    const now = Date.now();
    const receipt: RunReceipt = { id: req.runId, gameId, base: req.base, prompt: clean(prompt), constraints: req.constraints, context: req.context, review: req.review, ...(req.mentor === true ? {mentor:true} : {}), status: 'working', started: now, updated: now, events: [] };
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO run_ids VALUES (?)').run(receipt.id);
      db.prepare('INSERT INTO runs VALUES (?,?,?,?,?,?,NULL)').run(receipt.id, gameId, user, receipt.status, now, JSON.stringify(receipt));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    // Keep a bounded terminal history without deleting unapplied candidates or active work.
    db.prepare(`DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE game=? AND user=? AND status NOT IN ('working','applying','review') ORDER BY updated DESC LIMIT -1 OFFSET 30)`).run(gameId, user);
    return receipt;
  }
  list(gameId: string, user: string): RunReceipt[] {
    return this.#open().prepare('SELECT receipt FROM runs WHERE game=? AND user=? ORDER BY updated DESC LIMIT 36').all(gameId, user).map((r) => JSON.parse(String(r.receipt)) as RunReceipt);
  }
  close(): void { this.#db?.close(); this.#db = undefined; }
  get(gameId: string, user: string, id: string): RecordRow {
    const row = this.#open().prepare('SELECT receipt,result FROM runs WHERE id=? AND game=? AND user=?').get(id, gameId, user);
    if (!row) throw new HttpError(404, 'No such wish run');
    return { receipt: JSON.parse(String(row.receipt)), ...(row.result ? { result: JSON.parse(String(row.result)) } : {}) };
  }
  #append(r: RunReceipt, event: RunEvent): void {
    r.updated = Date.now();
    const seq = (r.events.at(-1)?.seq ?? 0) + 1;
    r.events = [...r.events, { seq, at: r.updated, event: safeRunEvent(event) }].slice(-200);
  }
  event(r: RunReceipt, event: RunEvent): void {
    this.#append(r, event);
    this.#open().prepare('UPDATE runs SET status=?,updated=?,receipt=? WHERE id=?').run(r.status, r.updated, JSON.stringify(r), r.id);
  }
  finish(r: RunReceipt, status: RunPhase, e: RunEvent, result?: Result): void {
    r.status = status;
    if (e.type === 'done') { r.version = e.version; r.summary = clean(e.summary); }
    if (e.type === 'review') r.summary = clean(e.summary);
    if ((e.type === 'done' || e.type === 'review') && e.partial === true) r.partial = true;
    this.#append(r, e);
    this.#open().prepare('UPDATE runs SET status=?,updated=?,receipt=?,result=? WHERE id=?').run(r.status, r.updated, JSON.stringify(r), result ? JSON.stringify(result) : null, r.id);
  }
  /** Mark Apply in progress before awaiting the version CAS. A second Apply cannot commit twice. */
  beginApply(r: RunReceipt): void {
    const changed = this.#open().prepare("UPDATE runs SET status='applying' WHERE id=? AND status='review'").run(r.id);
    if (!changed.changes) throw new HttpError(409, 'Candidate is no longer waiting for review');
    r.status = 'applying'; this.event(r, { type: 'status', text: 'Applying approved candidate…' });
  }
  restoreReview(r: RunReceipt, message: string): void {
    r.status = 'review'; this.event(r, { type: 'error', message });
  }
}
