// Puts a server on this machine online through Cloudflare: a tunnel for the app, one for the games, and the program in
// cloudflare/ in front of both, so the public addresses stay the same when a tunnel gets a new one. Stays running.
//   node --env-file=<data>/online.env scripts/online.ts
import { spawn } from 'node:child_process';
import path from 'node:path';

const need = (name: string) => process.env[name] || (() => { throw new Error(`${name} is missing`); })();
const secret = need('PROXY_SECRET'), account = need('CLOUDFLARE_ACCOUNT_ID');
const dir = path.resolve(import.meta.dirname, '..', 'cloudflare');
const parts = [
  { name: need('APP_WORKER'), port: process.env.PORT || '8787' },
  { name: need('GAME_WORKER'), port: process.env.GAME_PORT || '8788' },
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
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { ending = true; for (const c of children) c.kill(); process.exit(0); });
await Promise.all(parts.map(keep));
