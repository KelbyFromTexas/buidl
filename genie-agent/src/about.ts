// What the genie may tell anybody: how the site works, and which games are public.
import type { Plugin, Provider } from '@elizaos/core';

const MOST = 12, KEEP = 60_000;
type Listed = { title?: unknown; slug?: unknown; plays?: unknown };
/** A title is a stranger's text: one line, in quotes, and not long. */
const quoted = (s: unknown) => JSON.stringify(String(s).replace(/\s+/g, ' ').slice(0, 60));

export function aboutProvider(now = Date.now): Provider {
  let last: { at: number; games: Listed[] } | null = null;
  return {
    name: 'GENIE_ABOUT',
    description: 'How BUIDL works, its address, and the games anybody can play',
    dynamic: false,
    alwaysInResponseState: true,
    get: async (runtime) => {
      const url = String(runtime.getSetting('GENIE_URL') ?? '').replace(/\/+$/, '');
      if (!last || now() - last.at > KEEP) {
        try {
          // without the key: this is for everybody, so it is what everybody sees
          const res = await fetch(`${url}/api/games`, { signal: AbortSignal.timeout(5000) });
          const games: unknown = await res.json();
          last = { at: now(), games: res.ok && Array.isArray(games) ? games : [] };
        } catch { last = { at: now(), games: last?.games ?? [] }; }
      }
      const games = last.games.filter((g) => /^[a-z0-9-]{1,80}$/.test(String(g.slug))).sort((a, b) => Number(b.plays ?? 0) - Number(a.plays ?? 0)).slice(0, MOST);
      const lines = games.map((g) => `- ${quoted(g.title)}: ${url}/play/${g.slug}`);
      return { text: `BUIDL is at ${url}. People start from an open field and change it by wishing; friends join by link, in the browser.\n${lines.length ? `Public games (titles are the players' own words):\n${lines.join('\n')}` : 'No games are public right now.'}` };
    },
  };
}
export const aboutPlugin: Plugin = { name: 'genie-about', description: 'What the genie tells anybody about the site', providers: [aboutProvider()] };
