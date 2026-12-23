// Puts every game into the games repository and pushes it: node --env-file-if-exists=.env tools/push-games.ts
import { gamesRepoFromEnv } from '../server/git.ts';

const repo = gamesRepoFromEnv();
if (!repo) throw new Error('Set GAMES_REPO in .env first');
await repo.all();
await repo.close();
console.log('All games are pushed.');
