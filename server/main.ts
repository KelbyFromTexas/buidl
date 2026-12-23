import { startServers } from './app.ts';
import { gamesRepoFromEnv } from './git.ts';

const s = await startServers({ gamesRepo: gamesRepoFromEnv() });
console.log(`Genie app:   ${s.appOrigin}`);
console.log(`Game origin: ${s.gameOrigin}`);
