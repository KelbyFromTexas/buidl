// The live layer of building together: who is here, what they are on, chat, "I saved something". It runs on
// Multiplayer Agent, a service outside ours, so its code gets a page of its own: no login, no wallet, no game, and
// a policy that lets it reach its room server and nothing else. Off unless MPA_KEY is set; building works without.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { sendFile } from './static.ts';

export type Live = { key: string; sdk: string; endpoint: string };

export function liveFromEnv(env: NodeJS.ProcessEnv): Live | null {
  if (!env.MPA_KEY) return null;
  return checkLive({
    key: env.MPA_KEY,
    sdk: env.MPA_SDK_URL || 'https://cdn.multiplayeragent.com/sdk/mp.global.js',
    endpoint: env.MPA_ENDPOINT || 'wss://live.multiplayeragent.com',
  });
}
/** These go into a page and its policy, so anything that is not plainly a key or an address stops the start. */
function checkLive(l: Live): Live {
  if (!/^pk_\w{8,100}$/.test(l.key)) throw new Error('MPA_KEY must be a publishable key (pk_...), never a secret one');
  for (const url of [l.sdk, l.endpoint]) if (!/^(https?|wss?):\/\/[\w.:/-]+$/.test(url)) throw new Error(`Not a usable address: ${url}`);
  return l;
}

const dir = path.join(import.meta.dirname, 'live');

/** Serves /live and /live.js on the game origin. False when the path is not one of them. */
export async function serveLive(res: ServerResponse, pathname: string, l: Live | null, appOrigin: string, gameOrigin: string): Promise<boolean> {
  if (!l) return false;
  if (pathname === '/live.js') return sendFile(res, path.join(dir, 'live.js'), { 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' });
  if (pathname !== '/live') return false;
  const values: Record<string, string> = { __APP__: appOrigin, __SDK__: l.sdk, __KEY__: l.key, __ENDPOINT__: l.endpoint, __GAME__: gameOrigin };
  const html = (await readFile(path.join(dir, 'live.html'), 'utf8')).replace(/__[A-Z]+__/g, (m) => values[m] ?? m);
  const { host } = new URL(l.endpoint);
  const secure = l.endpoint.startsWith('wss:') ? 's' : '';
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src ${gameOrigin}/live.js ${l.sdk}; connect-src ws${secure}://${host} http${secure}://${host}; `
      + `base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors ${appOrigin}; sandbox allow-scripts`,
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  });
  res.end(res.req.method === 'HEAD' ? undefined : html);
  return true;
}
