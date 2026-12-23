// Lets an elizaOS agent make games on Genie. The genie on the site does the building; this asks for it with an access key.
import { logger, type Plugin, type Provider } from '@elizaos/core';
import { actions } from './actions.ts';
import { GenieService, genieOf } from './service.ts';

/** The owner's games, so the agent knows what "my farm game" is. */
export const gamesProvider: Provider = {
  name: 'GENIE_GAMES',
  description: 'The games on Genie that this agent looks after: name, id, version, and whether they are public',
  contexts: ['game'],
  roleGate: { minRole: 'ADMIN' }, // unpublished games are nobody else's business
  dynamic: true,
  relevanceKeywords: ['game', 'games', 'genie', 'wish', 'publish'],
  get: async (runtime) => {
    const g = genieOf(runtime);
    if (!g) return { text: '' };
    try {
      const games = (await g.api.games()).slice(0, 30);
      const lines = games.map((x) => `- ${x.title} (id ${x.id}), version ${x.draft}, ${x.live === null ? 'not published' : x.live === x.draft ? `public at ${g.api.url}/play/${x.slug}` : `version ${x.live} is public at ${g.api.url}/play/${x.slug}`}`);
      return { text: lines.length ? `Games on Genie:\n${lines.join('\n')}` : 'There are no games on Genie yet.', values: { genieGames: games.length }, data: { games } };
    } catch (err) {
      return { text: `Genie cannot be reached: ${err instanceof Error ? err.message : String(err)}` };
    }
  },
};

export const geniePlugin: Plugin = {
  name: 'genie',
  description: 'Make, change, test and publish 3D multiplayer browser games on Genie',
  init: async (_config, runtime) => { if (!runtime.getSetting('GENIE_KEY')) logger.warn('plugin-genie: GENIE_KEY is not set. Make a key on the "Outside tools" page of the site.'); },
  services: [GenieService],
  actions,
  providers: [gamesProvider],
};
export default geniePlugin;
export * from './actions.ts';
export * from './service.ts';
