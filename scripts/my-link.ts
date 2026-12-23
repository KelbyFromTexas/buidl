// Prints a link that signs one browser in to an account that is already on this server. Works once, for 15 minutes.
//   node --env-file=<data>/online.env scripts/my-link.ts <user id> [name]
import { createAuth } from '../server/auth.ts';
import { dataDir } from '../server/files.ts';

const [id, name = 'Player'] = process.argv.slice(2);
if (!id) throw new Error('Whose account? Give a user id.');
const auth = await createAuth({ dataDir: dataDir() });
console.log(`${process.env.APP_ORIGIN || 'http://localhost:8787'}/#move=${auth.moveCode({ id, name })}`);
