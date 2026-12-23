// The public front door. The site itself runs elsewhere, behind a tunnel, and only lets this program in (PROXY_SECRET).
// Deployed twice: once for the app and once for the games, because the two must have different addresses.
export default {
  async fetch(request, env) {
    if (!env.UPSTREAM || !env.PROXY_SECRET) return away();
    const from = new URL(request.url), to = new URL(env.UPSTREAM);
    // Forward path and query without letting an incoming path choose the upstream host.
    to.pathname = from.pathname;
    to.search = from.search;
    const headers = new Headers(request.headers);
    headers.set('x-genie-proxy', env.PROXY_SECRET);
    headers.set('x-genie-ip', request.headers.get('cf-connecting-ip') ?? 'unknown');
    if (request.method === 'POST' && LIVE.test(from.pathname)) return live(request, env, from.pathname, headers).catch(away);
    try {
      const res = await reach(env, to, { method: request.method, headers, body: request.body, redirect: 'manual' });
      return res.status >= 520 && res.status <= 530 ? away() : res; // the tunnel has nothing behind it
    } catch {
      return away();
    }
  },
};
// With a permanent tunnel (TUNNEL_ID in scripts/online.ts) the server is reached privately, through a binding.
const reach = (env, to, init) => (env.NET ? env.NET.fetch(to, init) : fetch(to, init));
// Answers that come bit by bit go over a socket: the tunnel would hold them back (see server/relay.ts).
const LIVE = /^\/api\/(games\/[a-z0-9]{10}\/wish|wishes\/[a-z0-9]{10}\/grant)$/;
async function live(request, env, path, headers) {
  const body = await request.text();
  const { webSocket: ws } = await reach(env, new URL('/relay', env.UPSTREAM), { headers: { Upgrade: 'websocket', 'x-genie-proxy': env.PROXY_SECRET, 'x-genie-ip': headers.get('x-genie-ip') } });
  if (!ws) return away();
  ws.accept();
  ws.binaryType = 'arraybuffer';
  return new Promise((answer) => {
    let out;
    ws.addEventListener('message', ({ data }) => {
      if (out) { out.enqueue(new Uint8Array(data)); return; }
      const { status, type } = JSON.parse(data);
      const stream = new ReadableStream({ start: (c) => { out = c; }, cancel: () => ws.close(1000) });
      answer(new Response(stream, { status, headers: { 'content-type': type ?? 'text/plain', 'cache-control': 'no-store, no-transform', 'x-content-type-options': 'nosniff' } }));
    });
    const end = () => { try { out?.close(); } catch { /* the visitor left first */ } answer(away()); };
    ws.addEventListener('close', end);
    ws.addEventListener('error', end);
    ws.send(JSON.stringify({ path, body, headers: Object.fromEntries(['authorization', 'origin', 'content-type'].flatMap((n) => (headers.get(n) ? [[n, headers.get(n)]] : []))) }));
  });
}
const away = () => new Response('BUIDL is taking a short break. Try again in a few minutes.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '120' } });
