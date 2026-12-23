import { startServers } from './app.ts';

const s = await startServers();
console.log(`Genie app:   ${s.appOrigin}`);
console.log(`Game origin: ${s.gameOrigin}`);
