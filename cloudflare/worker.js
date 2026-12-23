// The public front door. The site itself runs elsewhere, behind a tunnel, and only lets this program in (PROXY_SECRET).
// Deployed twice: once for the app and once for the games, because the two must have different addresses.
export default {
  async fetch(request, env) {
    if (!env.UPSTREAM || !env.PROXY_SECRET) return away();
    const from = new URL(request.url), to = new URL(from.pathname + from.search, env.UPSTREAM);
    const headers = new Headers(request.headers);
    headers.set('x-genie-proxy', env.PROXY_SECRET);
    headers.set('x-genie-ip', request.headers.get('cf-connecting-ip') ?? 'unknown');
    try {
      const res = await fetch(to, { method: request.method, headers, body: request.body, redirect: 'manual' });
      return res.status >= 520 && res.status <= 530 ? away() : res; // the tunnel has nothing behind it
    } catch {
      return away();
    }
  },
};
const away = () => new Response('BUIDL is taking a short break. Try again in a few minutes.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '120' } });
