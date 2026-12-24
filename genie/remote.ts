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

type Job = { resolve(v: any): void; reject(e: Error): void };
let on = false;
let worker: WebSocket | null = null;
let next = 1;
const jobs = new Map<number, Job>();

export const isRemote = () => on;

export function remote<T>(kind: Kind, args: unknown, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const to = worker;
  if (!to) return Promise.reject(new GenieError(kind === 'ask' ? WAITING : RESTING));
  const id = next++;
  return new Promise<T>((resolve, reject) => {
    const abort = () => { if (to.readyState === to.OPEN) to.send(pack({ t: 'cancel', id })); done(() => reject(signal!.reason as Error)); };
    const done = (then: () => void) => { if (!jobs.delete(id)) return; signal?.removeEventListener('abort', abort); then(); };
    jobs.set(id, { resolve: (v) => done(() => resolve(v)), reject: (e) => done(() => reject(e)) });
    signal?.addEventListener('abort', abort, { once: true });
    to.send(pack({ t: 'job', id, kind, args }));
  });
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
    worker?.terminate();
    worker = ws;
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
        else if (m.t === 'done') jobs.get(m.id)?.resolve(m.value);
        else if (m.t === 'failed') jobs.get(m.id)?.reject(Object.assign(m.shown ? new GenieError(String(m.message)) : new Error(String(m.message)), { used: m.used }));
      } catch (e) { console.error('tester:', (e as Error).message); }
    });
    ws.on('close', () => {
      clearInterval(beat);
      if (worker !== ws) return;
      worker = null;
      console.log('tester: gone');
      for (const job of [...jobs.values()]) job.reject(new GenieError(RESTING));
    });
  });
  let closing:Promise<void>|undefined;
  return { close() {
    if (!closing) closing = new Promise<void>((resolve, reject) => {
      on = false; worker = null;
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
