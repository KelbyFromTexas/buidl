// Work that needs a graphics card or the owner's own Claude login, done by another computer. That computer connects to
// us (scripts/pc-tester.ts), so it opens no ports. It gets jobs and gives back results, and can ask for nothing else.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { readAsset } from '../server/assets.ts';
import { RESTING } from '../server/tester-words.ts';
import { GenieError } from './types.ts';

export type Kind = 'test' | 'duo' | 'draw' | 'ask';
const WAITING = 'The Genie is resting. Try again soon.';
const MAX_MESSAGE = 48_000_000;

/** JSON with pictures in it. */
export const pack = (value: unknown) => JSON.stringify(value, function (this: any, key, v) { return Buffer.isBuffer(this[key]) ? { $bytes: this[key].toString('base64') } : v; });
export const unpack = (text: string) => JSON.parse(text, (_, v) => (v && typeof v === 'object' && typeof v.$bytes === 'string' && Object.keys(v).length === 1 ? Buffer.from(v.$bytes, 'base64') : v));

/** Both sides must run the same engine and robot, or a pass here means nothing there. Line endings differ between systems. */
export async function engineDigest(): Promise<string> {
  const root = path.join(import.meta.dirname, '..');
  const hash = createHash('sha256');
  for (const dir of ['engine', 'genie']) {
    for (const name of (await readdir(path.join(root, dir), { recursive: true })).map((n) => n.replaceAll('\\', '/')).filter((n) => /\.(js|ts|html)$/.test(n)).sort()) {
      hash.update(`${dir}/${name}\0`).update((await readFile(path.join(root, dir, name), 'utf8')).replaceAll('\r\n', '\n')).update('\0');
    }
  }
  return hash.digest('hex');
}

type Job = { to: WebSocket; resolve(v: any): void; reject(e: Error): void };
/** The computer went away with the job still on it, so no answer is coming. */
class Dropped extends GenieError {}
/** How long a job, and a new wish, wait for the other computer, in milliseconds. Tests shorten them. */
export const waits = { job: 45_000, wish: 20_000 };
const MAX_WAITING = 50;
let on = false;
let worker: WebSocket | null = null;
let next = 1;
let queued = 0;
const jobs = new Map<number, Job>();
const arrivals = new Set<(ws: WebSocket | null) => void>();

export const isRemote = () => on;

const ready = () => (worker && worker.readyState === worker.OPEN ? worker : null);

/** The next computer to connect, or null when none does in time. */
function arrival(ms: number, signal?: AbortSignal): Promise<WebSocket | null> {
  return new Promise((resolve, reject) => {
    const over = (then: () => void) => { clearTimeout(timer); arrivals.delete(come); signal?.removeEventListener('abort', abort); then(); };
    const come = (ws: WebSocket | null) => over(() => resolve(ws));
    const abort = () => over(() => reject(signal!.reason as Error));
    const timer = setTimeout(come, ms, null);
    arrivals.add(come);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

/** True when a test can run now: here, or on a connected computer. Otherwise waits up to `waitMs` for one. */
export async function testerThere(waitMs: number, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  if (!on || ready()) return true;
  return waitMs > 0 && (await arrival(waitMs, signal)) !== null;
}

function send<T>(to: WebSocket, kind: Kind, args: unknown, signal?: AbortSignal): Promise<T> {
  const id = next++;
  return new Promise<T>((resolve, reject) => {
    const abort = () => { if (to.readyState === to.OPEN) to.send(pack({ t: 'cancel', id })); done(() => reject(signal!.reason as Error)); };
    const done = (then: () => void) => { if (!jobs.delete(id)) return; signal?.removeEventListener('abort', abort); then(); };
    jobs.set(id, { to, resolve: (v) => done(() => resolve(v)), reject: (e) => done(() => reject(e)) });
    signal?.addEventListener('abort', abort, { once: true });
    to.send(pack({ t: 'job', id, kind, args }));
  });
}

/** A test changes nothing, so it may wait for the computer to come back and be sent again, once. */
async function repeatable<T>(kind: Kind, args: unknown, signal?: AbortSignal): Promise<T> {
  let patience = waits.job; // for all the waiting this job does, both times together
  for (let again = false; ; again = true) {
    signal?.throwIfAborted();
    let to = ready();
    if (!to) {
      if (queued >= MAX_WAITING) throw new GenieError(RESTING);
      const from = Date.now();
      queued++;
      try { to = await arrival(patience, signal); } finally { queued--; }
      patience = Math.max(0, patience - (Date.now() - from));
      if (!to) throw new GenieError(RESTING);
    }
    try {
      return await send<T>(to, kind, args, signal);
    } catch (e) {
      if (again || !(e instanceof Dropped)) throw e;
    }
  }
}

export function remote<T>(kind: Kind, args: unknown, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  if (kind === 'test' || kind === 'duo') return repeatable<T>(kind, args, signal);
  const to = ready();
  return to ? send<T>(to, kind, args, signal) : Promise.reject(new GenieError(kind === 'ask' ? WAITING : RESTING));
}

function drop(ws: WebSocket): void {
  for (const job of [...jobs.values()]) if (job.to === ws) job.reject(new Dropped(RESTING));
}

/** Listens on this machine only; the other computer reaches it through SSH. */
export async function startRemote(key: string, port: number): Promise<{close():Promise<void>}> {
  if (key.length < 32) throw new Error('TESTER_KEY is too short');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('TESTER_PORT must be a valid port');
  if (on) throw new Error('The PC tester is already running');
  const digest = await engineDigest();
  const wanted = Buffer.from(`Bearer ${key}`);
  const wss = new WebSocketServer({ host: '127.0.0.1', port, maxPayload: MAX_MESSAGE, verifyClient: ({ req }: { req: { headers: Record<string, unknown> } }) => {
    const said = Buffer.from(String(req.headers.authorization ?? ''));
    return said.length === wanted.length && timingSafeEqual(said, wanted);
  } });
  try {
    await new Promise<void>((resolve, reject) => {
      const failed = (error: Error) => { wss.off('listening', bound); reject(error); };
      const bound = () => { wss.off('error', failed); resolve(); };
      wss.once('listening', bound); wss.once('error', failed);
    });
  } catch(error) {
    await new Promise<void>(resolve => wss.close(() => resolve()));
    throw error;
  }
  on = true;
  wss.on('error', () => console.error('PC tester connection error'));
  wss.on('connection', (ws, req) => {
    if (req.headers['x-engine'] !== digest) { console.error('tester: the other computer has another version of the engine'); ws.close(4001, 'another version'); return; }
    const old = worker;
    worker = ws;
    if (old) { drop(old); old.terminate(); }
    console.log('tester: connected');
    let alive = true;
    const beat = setInterval(() => { if (!alive) ws.terminate(); else { alive = false; ws.ping(); } }, 10_000);
    ws.on('pong', () => { alive = true; });
    ws.on('error', () => {});
    ws.on('message', async (data) => {
      alive = true;
      try {
        const m = unpack(String(data));
        if (m.t === 'asset') ws.send(pack({ t: 'asset', id: m.id, bytes: await readAsset(m.id) }));
        else if (jobs.get(m.id)?.to === ws) { // only the computer that has a job may answer it
          const job = jobs.get(m.id)!;
          if (m.t === 'done') job.resolve(m.value);
          else if (m.t === 'failed') job.reject(Object.assign(m.shown ? new GenieError(String(m.message)) : new Error(String(m.message)), { used: m.used }));
        }
      } catch (e) { console.error('tester:', (e as Error).message); }
    });
    ws.on('close', () => {
      clearInterval(beat);
      const current = worker === ws;
      if (current) worker = null;
      drop(ws);
      if (current) console.log('tester: gone');
    });
    for (const come of [...arrivals]) come(ws);
  });
  let closing:Promise<void>|undefined;
  return { close() {
    if (!closing) closing = new Promise<void>((resolve, reject) => {
      on = false; worker = null;
      for (const come of [...arrivals]) come(null);
      for (const job of [...jobs.values()]) job.reject(new GenieError(RESTING));
      for (const ws of wss.clients) ws.terminate();
      wss.close(error => {
        if (error) reject(error);
        else resolve();
      });
    });
    return closing;
  } };
}
