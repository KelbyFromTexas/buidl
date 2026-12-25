// Runs on the owner's PC: plays games for the server on this graphics card, and answers wishes with this Claude login.
// Connects out through SSH, does one test at a time, and reconnects by itself.
//   node --env-file=<file with PC_TESTER_KEY, PC_TESTER_SSH, PC_TESTER_SSH_KEY, PC_TESTER_HOSTS, DATA_DIR> scripts/pc-tester.ts
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import { askCli } from '../genie/cli.ts';
import { testDuo } from '../genie/duo.ts';
import { rasterize } from '../genie/make.ts';
import { engineDigest, pack, unpack } from '../genie/remote.ts';
import { testGame } from '../genie/test-game.ts';
import { GenieError } from '../genie/types.ts';
import { assetFile, isAssetId } from '../server/assets.ts';

const need = (name: string) => process.env[name] || (() => { throw new Error(`${name} is missing`); })();
const key = need('PC_TESTER_KEY'), host = need('PC_TESTER_SSH'), identity = need('PC_TESTER_SSH_KEY'), hosts = need('PC_TESTER_HOSTS');
need('DATA_DIR'); // its own folder, for the pictures and models that tested games use
const port = Number(process.env.PC_TESTER_PORT || 8790);
const digest = await engineDigest();
const log = (text: string) => console.log(`${new Date().toLocaleString()} ${text}`);
let tunnel: ChildProcess | undefined;
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { tunnel?.kill(); process.exit(0); });

function serve(ws: WebSocket): Promise<void> {
  const running = new Map<number, AbortController>();
  const files = new Map<string, ((b: Buffer | null) => void)[]>();
  let line: Promise<unknown> = Promise.resolve(); // one test at a time
  let heard = Date.now();
  const beat = setInterval(() => { if (Date.now() - heard > 35_000) ws.terminate(); }, 5000);
  const send = (m: object) => { if (ws.readyState === ws.OPEN) ws.send(pack(m)); };

  async function fetchAssets(code: string): Promise<void> {
    for (const id of new Set(code.match(/[0-9a-f]{32}\.[a-z0-9]{3,4}/g) ?? [])) {
      if (!isAssetId(id) || existsSync(assetFile(id))) continue;
      const bytes = await new Promise<Buffer | null>((r) => { files.set(id, [...(files.get(id) ?? []), r]); send({ t: 'asset', id }); });
      if (bytes) { await mkdir(path.dirname(assetFile(id)), { recursive: true }); await writeFile(assetFile(id), bytes); }
    }
  }
  async function work(kind: string, a: any, signal: AbortSignal): Promise<unknown> {
    if (kind === 'ask') {
      if (a.model !== undefined && !/^claude-[a-z0-9.-]{1,60}$/.test(a.model)) throw new Error('unknown model');
      let used: unknown;
      try { return { text: await askCli(String(a.system), String(a.input), signal, { model: a.model, image: a.image, pictures: a.pictures, usage: (u) => { used = u; } }), used }; }
      catch (e) { throw Object.assign(e as Error, { used }); }
    }
    const turn = line.then(async () => {
      signal.throwIfAborted();
      if (kind === 'draw') return rasterize(String(a.svg), Number(a.side));
      await fetchAssets(String(a.code));
      if (kind === 'duo') return testDuo(String(a.code), Number(a.seconds), signal);
      if (kind === 'test') return testGame(String(a.code), { ...a.opts, signal });
      throw new Error('unknown job');
    });
    line = turn.catch(() => {});
    return turn;
  }
  return new Promise((over) => {
    ws.on('ping', () => { heard = Date.now(); });
    ws.on('message', async (data) => {
      heard = Date.now();
      const m = unpack(String(data));
      if (m.t === 'asset') { for (const r of files.get(m.id) ?? []) r(m.bytes); files.delete(m.id); return; }
      if (m.t === 'cancel') { running.get(m.id)?.abort(new Error('cancelled')); return; }
      if (m.t !== 'job') return;
      const stop = new AbortController(), from = Date.now();
      running.set(m.id, stop);
      try { send({ t: 'done', id: m.id, value: await work(m.kind, m.args, stop.signal) }); log(`${m.kind} done in ${Math.round((Date.now() - from) / 1000)} s`); }
      catch (e) { log(`${m.kind} failed: ${(e as Error).message.slice(0, 200)}`); send({ t: 'failed', id: m.id, message: (e as Error).message, shown: e instanceof GenieError, used: (e as { used?: unknown }).used }); }
      finally { running.delete(m.id); }
    });
    ws.on('close', (code) => {
      clearInterval(beat);
      for (const c of running.values()) c.abort(new Error('the server went away'));
      for (const all of files.values()) for (const r of all) r(null);
      if (code === 4001) log('The server runs another version. Update this folder to match it.');
      over();
    });
  });
}

for (let wait = 2000; ; wait = Math.min(wait * 2, 30_000)) {
  tunnel = spawn('ssh', ['-N', '-T', '-i', identity, '-L', `127.0.0.1:${port}:127.0.0.1:8790`, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes',
    '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${hosts}`, '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=2', '-o', 'ConnectTimeout=10', host], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const gone = new Promise<void>((r) => tunnel!.on('error', () => r()).on('close', () => r()));
  let said = '';
  tunnel.stderr!.on('data', (d) => { said = (said + d).slice(-300); });
  for (let i = 0; i < 6 && tunnel.exitCode === null; i++) {
    await Promise.race([gone, new Promise((r) => setTimeout(r, 1500))]);
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { authorization: `Bearer ${key}`, 'x-engine': digest }, maxPayload: 48_000_000 });
    ws.on('error', () => {});
    const open = await new Promise<boolean>((r) => { ws.on('open', () => r(true)); ws.on('close', () => r(false)); });
    if (!open) continue;
    log('connected'); wait = 2000; i = 0;
    await serve(ws);
    log('disconnected');
  }
  tunnel.kill();
  await gone;
  if (said.trim()) log(said.trim());
  await new Promise((r) => setTimeout(r, wait));
}
