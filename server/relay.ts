// Carries one request over a WebSocket, for answers that come bit by bit. Cloudflare's quick tunnels hold a normal answer
// back until much of it has piled up, but pass socket messages at once. Only the program in cloudflare/ can get here.
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';

export const RELAY = '/relay';
const FITS = /^\/api\/(games|wishes)\/[a-z0-9]{10}\/[a-z]+$/;

/** `call` makes the request on this same server, as the visitor the front named. */
export function createRelay(call: (path: string, init: RequestInit, ip: string) => Promise<Response>) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 100 * 1024 });
  return {
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
      const ip = String(req.headers['x-forwarded-for']);
      wss.handleUpgrade(req, socket, head, (ws) => {
        const abort = new AbortController();
        const late = setTimeout(() => ws.close(), 10_000);
        ws.on('error', () => ws.terminate());
        ws.on('close', () => { clearTimeout(late); abort.abort(); }); // the visitor left: the request ends too
        ws.once('message', async (data) => {
          clearTimeout(late);
          try {
            const q = JSON.parse(String(data)) as { path: string; headers: Record<string, string>; body: string };
            if (typeof q.path !== 'string' || !FITS.test(q.path)) { ws.close(1008); return; }
            const headers: Record<string, string> = {};
            for (const name of ['authorization', 'origin', 'content-type']) if (typeof q.headers?.[name] === 'string') headers[name] = q.headers[name]!;
            const res = await call(q.path, { method: 'POST', headers, body: String(q.body ?? ''), signal: abort.signal }, ip);
            ws.send(JSON.stringify({ status: res.status, type: res.headers.get('content-type') }));
            for await (const part of res.body ?? []) ws.send(part);
            ws.close(1000);
          } catch {
            if (ws.readyState === ws.OPEN) ws.close(1011);
          }
        });
      });
    },
    close: () => { for (const ws of wss.clients) ws.terminate(); wss.close(); },
  };
}
