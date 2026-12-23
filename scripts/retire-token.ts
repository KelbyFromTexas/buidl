// Takes a launched token off its game, so that the game can launch another. Stop the site first.
//   DATA_DIR=<the site's data> node scripts/retire-token.ts <game id> <the token's address>
// The token itself lives on: it keeps its card, and its trading fees are still collected and shared out.
import { retire } from '../server/launch.ts';
import { dataDir, readJson } from '../server/files.ts';
import path from 'node:path';

const [game = '', mint = ''] = process.argv.slice(2);
const now = await readJson<{ mint: string } | null>(path.join(dataDir(), 'launches', `${game}.json`), null);
if (!mint || now?.mint !== mint) throw new Error('That game does not have that token');
const l = await retire(game);
console.log(`${l.symbol} is off the game ${game}. It can launch another token now.`);
