// Puts a server on this machine online through Cloudflare: a tunnel for the app, one for the games, and the program in
// cloudflare/ in front of both, so the public addresses stay the same when a tunnel gets a new one. Stays running.
// With TUNNEL_ID (`npx wrangler tunnel create <name>`, same Cloudflare account) it is one permanent tunnel instead, which
// only that program can reach: no quick tunnel, no public tunnel address, nothing to wait for in DNS.
//   node --env-file=<data>/online.env scripts/online.ts
import { spawn, spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

const need = (name: string) => process.env[name] || (() => { throw new Error(`${name} is missing`); })();
const secret = need('PROXY_SECRET'), account = need('CLOUDFLARE_ACCOUNT_ID');
const dir = path.resolve(import.meta.dirname, '..', 'cloudflare');
const parts = [
  // APP_DOMAINS: the site's own domains, in the same Cloudflare account, with commas
  { name: need('APP_WORKER'), port: process.env.PORT || '8787', domains: (process.env.APP_DOMAINS ?? '').split(',').map((s) => s.trim()).filter(Boolean) },
  { name: need('GAME_WORKER'), port: process.env.GAME_PORT || '8788', domains: [] },
];
let ending = false;
const children = new Set<ReturnType<typeof spawn>>();

function wrangler(args: string[], input?: string): Promise<string> {
  return new Promise((ok, no) => {
    // a shell is needed for npx on Windows; every argument here is ours
    const child = spawn(`npx --yes wrangler ${args.join(' ')}`, { cwd: dir, shell: true, windowsHide: true, env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: account, PROXY_SECRET: '' } });
    let out = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
    child.on('error', no).on('close', (code) => (code ? no(new Error(out.slice(-1500))) : ok(out)));
    child.stdin.end(input);
  });
}

/** Opens a tunnel, points the Cloudflare program at it, and does it again whenever the tunnel ends. */
async function keep({ name, port }: { name: string; port: string }): Promise<void> {
  let first = true;
  for (let wait = 2000; !ending; wait = Math.min(wait * 2, 60_000)) {
    const child = spawn('cloudflared', ['tunnel', '--config', path.join(dir, 'tunnel.yml'), '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    children.add(child);
    const over = new Promise<void>((r) => child.on('error', () => r()).on('close', () => r()));
    try {
      const url = await new Promise<string>((ok, no) => {
        let text = '', found = '';
        child.stderr!.on('data', (d) => {
          if (text.length > 200_000) return;
          text += d;
          found ||= /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(text)?.[0] ?? '';
          if (found && text.includes('Registered tunnel connection')) ok(found);
        });
        void over.then(() => no(new Error('the tunnel did not open')));
        setTimeout(() => no(new Error('the tunnel took too long')), 60_000).unref();
      });
      await wrangler(['deploy', '--name', name, '--var', `UPSTREAM:${url}`]);
      if (first) await wrangler(['secret', 'put', 'PROXY_SECRET', '--name', name], secret);
      first = false;
      wait = 2000;
      console.log(`${name} is online`);
      await over;
      if (!ending) console.log(`${name}: the tunnel ended, opening a new one`);
    } catch (err) {
      console.error(`${name}:`, (err as Error).message);
      child.kill();
    }
    children.delete(child);
    if (!ending) await new Promise((r) => setTimeout(r, wait));
  }
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { ending = true; for (const c of children) stop(c); process.exit(0); });

/** Ends a program and what it started: behind a shell, kill() alone leaves cloudflared running on Windows. */
function stop(child: ReturnType<typeof spawn>): void {
  if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else child.kill();
}

/** The permanent tunnel. The programs in front are deployed once; after that only the tunnel is kept running. */
async function keepPrivate(id: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('TUNNEL_ID is not a tunnel id');
  const config = 'wrangler.private.json'; // git ignores it
  await writeFile(path.join(dir, config), JSON.stringify({
    name: parts[0]!.name, main: 'worker.js', compatibility_date: '2026-12-01', workers_dev: true, preview_urls: false,
    vpc_networks: [{ binding: 'NET', tunnel_id: id }],
  }));
  let deployed = false;
  for (let wait = 2000; !ending; wait = Math.min(wait * 2, 60_000)) {
    const child = spawn(`npx --yes wrangler tunnel run ${id}`, { cwd: dir, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: account, PROXY_SECRET: '' } });
    children.add(child);
    const over = new Promise<void>((r) => child.on('error', () => r()).on('close', () => r()));
    try {
      await new Promise<void>((ok, no) => {
        let text = '';
        for (const s of [child.stdout!, child.stderr!]) s.on('data', (d) => {
          if (text.length > 200_000) return;
          text += d;
          if (text.includes('Registered tunnel connection')) ok();
        });
        void over.then(() => no(new Error('the tunnel did not open')));
        setTimeout(() => no(new Error('the tunnel took too long')), 60_000).unref();
      });
      if (!deployed) for (const { name, port, domains } of parts) {
        await wrangler(['deploy', '--config', config, '--name', name, '--var', `UPSTREAM:http://127.0.0.1:${port}`, ...domains.flatMap((d) => ['--domain', d])]);
        await wrangler(['secret', 'put', 'PROXY_SECRET', '--config', config, '--name', name], secret);
        console.log(`${name} is online`);
      }
      deployed = true;
      wait = 2000;
      await over;
      if (!ending) console.log('the tunnel ended, opening it again');
    } catch (err) {
      console.error('tunnel:', (err as Error).message);
      stop(child);
    }
    children.delete(child);
    if (!ending) await new Promise((r) => setTimeout(r, wait));
  }
}
await (process.env.TUNNEL_ID ? keepPrivate(process.env.TUNNEL_ID) : Promise.all(parts.map(keep)));
