// Fills the real room server with moving players and times the relay.  node bench/load.mjs [players]
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const players = Number(process.argv[2]) || 96;
process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'load-'));
process.env.TRUST_PROXY = '1'; // so each pretend player can have its own address
const { startServers } = await import('../server/app.ts');
const server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${server.port}`;
const post = async (url, body, token) => (await fetch(base + url, { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body ?? {}) })).json();
const { token } = await post('/api/guest', { name: 'load' });
const game = await post('/api/games', { title: 'load', template: 'field' }, token);
await post(`/api/games/${game.id}/publish`, {}, token);

const delays = [];
let welcomed = 0, refused = 0;
const why = {};
const connect = (i) => {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?g=${game.id}&v=live`, { headers: { 'x-forwarded-for': `10.0.${i >> 8}.${i & 255}` } });
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name: `p${i}` })));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'welcome') welcomed++;
    else if (m.t === 'state' && m.s?.at) delays.push(performance.now() - m.s.at);
  });
  ws.on('error', (e) => { refused++; why[e.message] = (why[e.message] || 0) + 1; });
  return ws;
};
// in groups: hundreds of connects in the same instant overflow the operating system's queue
const sockets = [];
for (let i = 0; i < players; i++) {
  sockets.push(connect(i));
  if (i % 50 === 49) await new Promise((r) => setTimeout(r, 200));
}
await new Promise((r) => setTimeout(r, 2000));
const beat = setInterval(() => {
  for (const ws of sockets) if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'state', s: { at: performance.now(), x: 1, y: 0, z: 2 } }));
}, 1000 / 15);
await new Promise((r) => setTimeout(r, 8000));
clearInterval(beat);
await new Promise((r) => setTimeout(r, 500));
delays.sort((a, b) => a - b);
const pct = (p) => Math.round(delays[Math.floor(p * (delays.length - 1))] ?? 0);
console.log({ players, joined: welcomed, refused, messagesPerSecond: Math.round(delays.length / 8), relayMs: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) }, why });
for (const ws of sockets) ws.terminate();
await server.close();
await rm(process.env.DATA_DIR, { recursive: true, force: true });
process.exit(0);
