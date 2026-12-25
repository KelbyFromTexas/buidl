// Plays a few scenes on a real phone, tablet or browser and prints how they went.
//
//   node scripts/device-check.ts              only this PC:  http://localhost:5199
//   node scripts/device-check.ts --lan        also devices in the same network, at the addresses it prints
//   node scripts/device-check.ts --minutes 15 the last scene goes on that long, to see whether it stays steady
//
// It serves the engine and Three.js, and nothing else: no accounts, no games, no files of anybody. Browsers allow WebGPU
// only on https or localhost, so over the network this checks WebGL.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { GAME, serve } from '../genie/test-game.ts';
import { isAssetId } from '../server/assets.ts';
import { curatedAssetFile } from '../server/curated-assets.ts';
import { webgpuPage } from '../server/webgpu.ts';

const SCENES: Record<string, string> = {
  'simple': `export default { setup(w) { w.kit.sky(); w.kit.terrain({ size: 100 }); for (let i = 0; i < 20; i++) { const m = new w.THREE.Mesh(new w.THREE.BoxGeometry(), new w.THREE.MeshStandardMaterial({ color: i * 99999 })); m.castShadow = true; m.position.set(i - 10, 1, -5); w.add(m); } } };`,
  'village': `export default { setup(w) { w.art.use('golden', { preserveArt: false }); w.kit.terrain({ size: 200 }); w.building.build({ style: 'cottage', at: [-7, -7], seed: 3 }); w.building.build({ style: 'townhouse', at: [9, -9], seed: 5 }); w.nature.scatter({ kinds: ['oak', 'fern', 'rock'], count: 200, area: { x: 4, z: -20, r: 40 }, seed: 4 }); w.fx.post({ bloom: 0.2 }); } };`,
  'underground': `export default { setup(w) { w.interiorLighting.configure({ preset: 'facility' }); w.facility.build({ layout: ['SCJ', 'RCP', 'LCC'], at: [0, 0], seed: 7, decorate: true }); } };`,
  // things come and go all the time, as in a shooter; none is freed by the game
  'long play': `let left = 0; const out = []; export default { setup(w) { w.kit.sky(); w.kit.terrain({ size: 100 }); }, update(w, dt) { left -= dt; if (left > 0) return; left = 0.05;
    const m = new w.THREE.Mesh(new w.THREE.SphereGeometry(0.3), new w.THREE.MeshStandardMaterial({ color: Math.random() * 0xffffff })); m.castShadow = true; m.position.set(Math.random() * 12 - 6, 1, -6); w.add(m); out.push(m); if (out.length > 40) w.remove(out.shift()); } };`,
};

/** Runs in the page beside the game, and only looks. */
const CHECK = `(() => {
  const at = new URLSearchParams(location.search), names = JSON.parse(at.get('names')), n = +at.get('n'), last = n === names.length - 1, began = performance.now(), times = [];
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:99;background:#000c;color:#fff;font:14px sans-serif;padding:8px;border-radius:8px;pointer-events:none';
  const say = (t) => { box.textContent = t; document.body.append(box); };
  let ready = 0, was = 0, marks = [], stop = 0, error = ''; addEventListener('error', (e) => { error ||= String(e.message); });
  const mark = () => { const m = __genie.world.renderer.info.memory; return { geometries: m.geometries, textures: m.textures, heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576) }; };
  const seconds = last ? +at.get('last') : +at.get('each');
  const look = (t) => {
    const g = window.__genie;
    if (!ready && g?.ready) { ready = performance.now() - began; stop = performance.now() + seconds * 1000; setTimeout(() => marks.push(mark()), Math.min(20000, seconds * 400)); }
    else if (ready && was) times.push(t - was);
    was = t;
    if (ready) say(names[n] + ', ' + Math.max(0, Math.ceil((stop - performance.now()) / 1000)) + ' s to go. Please leave this page open.');
    if ((ready && performance.now() > stop) || g?.errors?.length || (!ready && performance.now() - began > 60000)) return void done(g);
    requestAnimationFrame(look);
  };
  const done = async (g) => {
    const sorted = times.slice(30).sort((a, b) => a - b), p = (k) => Math.round((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * k))] ?? 0) * 10) / 10, q = g?.world?.graphics.get() ?? {};
    let card = ''; try { const c = g.world.renderer.getContext(); const e = c.getExtension('WEBGL_debug_renderer_info'); card = c.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : c.RENDERER); } catch { /* WebGPU */ }
    if (ready) marks.push(mark());
    const result = { scene: names[n], renderer: g?.renderer, ok: !!ready && !g.errors.length && !error, errors: [...(g?.errors ?? []), error].filter(Boolean).slice(0, 5), readyMs: Math.round(ready), middleMs: p(0.5), slowMs: p(0.95), worstMs: p(1), frames: sorted.length,
      quality: q.tier + ' x' + q.resolutionScale, profile: q.profile, pixels: Math.round(innerWidth * innerHeight * (q.pixelRatio ?? 1) ** 2), screen: innerWidth + 'x' + innerHeight + ' @' + devicePixelRatio, card, memory: marks, browser: navigator.userAgent };
    await fetch('/assets/report', { method: 'POST', body: JSON.stringify(result) }).catch(() => {});
    if (last) return say('Finished, thank you. The results are on the PC.');
    at.set('n', n + 1); location.replace('/frame?' + at);
  };
  requestAnimationFrame(look);
})();`;

export type DeviceReport = { scene: string; renderer: string; ok: boolean; errors: string[]; readyMs: number; middleMs: number; slowMs: number; worstMs: number; frames: number; quality: string; profile: string; card: string; screen: string; browser: string; memory: { geometries: number; textures: number; heapMB: number }[] };

const read = async (req: IncomingMessage, most = 20_000) => { let text = ''; for await (const part of req) { text += part; if (text.length > most) throw new Error('too long'); } return text; };

export async function deviceCheck({ port = 5199, lan = false, each = 12, last = 60, scenes = Object.keys(SCENES), onReport = (_: DeviceReport) => {} } = {}) {
  const html = await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8');
  const server = createServer((req, res) => void (async () => {
    const origin = `http://${req.headers.host}`, url = new URL(req.url ?? '/', origin), local = (text: string) => text.replaceAll(GAME, origin);
    if (url.pathname === '/') {
      const query = new URLSearchParams({ g: 'testgame00', v: 'draft', test: '1', n: '0', names: JSON.stringify(scenes), each: String(each), last: String(last), ...(url.searchParams.has('gpu') ? { gpu: '1' } : {}) });
      return void res.writeHead(302, { location: `/frame?${query}` }).end();
    }
    if (url.pathname === '/assets/report' && req.method === 'POST') { onReport(JSON.parse(await read(req)) as DeviceReport); return void res.writeHead(204, { 'access-control-allow-origin': '*' }).end(); }
    if (url.pathname === '/engine/device-check.js') return void res.writeHead(200, { 'content-type': 'text/javascript' }).end(CHECK);
    // of the files only the engine's own library, never what people have uploaded
    if (req.method !== 'GET' || (url.pathname.startsWith('/assets/') && !(isAssetId(url.pathname.slice(8)) && curatedAssetFile(url.pathname.slice(8))))) return void res.writeHead(404).end();
    const n = Number(url.searchParams.get('n')) || 0, scene = scenes[n] ?? scenes[0]!; // the game's address carries it too, see below
    const page = url.pathname === '/frame' ? (url.searchParams.has('gpu') ? webgpuPage(html) : html) : html;
    const answer = {
      request: () => ({ url: () => GAME + url.pathname + url.search }),
      abort: async () => void res.writeHead(404).end(),
      fulfill: async (o: { status?: number; body?: string | Buffer; contentType?: string; headers?: Record<string, string> }) => {
        const headers = Object.fromEntries(Object.entries({ ...o.headers, 'cache-control': 'no-store', ...(o.contentType ? { 'content-type': o.contentType } : {}) }).map(([k, v]) => [k, local(v)]));
        const body = url.pathname === '/frame' ? local(String(o.body)).replaceAll('/draft/game.js', `/draft/game.js?n=${n}`).replace('</body>', '<script src="/engine/device-check.js"></script></body>') : o.body;
        res.writeHead(o.status ?? 200, headers).end(body);
      },
    };
    await serve(answer as never, SCENES[scene]!, page, () => {});
  })().catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); }));
  await new Promise<void>((done, fail) => server.once('error', fail).listen(port, lan ? '0.0.0.0' : '127.0.0.1', done));
  return { port: (server.address() as AddressInfo).port, close: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }) };
}

export const line = (r: DeviceReport) => `${r.ok ? 'OK  ' : 'FAIL'} ${r.scene.padEnd(12)} ${r.renderer}  ready ${r.readyMs} ms  frame ${r.middleMs} ms (1 in 20 over ${r.slowMs}, worst ${r.worstMs})  ${r.quality}  ${r.profile}  ${r.screen}  shapes ${r.memory.map((m) => m.geometries).join('->')}  heap ${r.memory.map((m) => m.heapMB).join('->')} MB  ${r.card}${r.errors.length ? '\n     ' + r.errors.join('\n     ') : ''}`.replace(/[\0-\x08\x0b-\x1f\x7f]/g, '');

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const lan = process.argv.includes('--lan'), minutes = Number(process.argv[process.argv.indexOf('--minutes') + 1]) || 1;
  let browser = '';
  const { port } = await deviceCheck({ lan, last: minutes * 60, onReport: (r) => { if (r.browser !== browser) console.log(`\n${(browser = r.browser).replace(/[^\x20-\x7e]/g, '')}`); console.log(line(r)); } });
  console.log(`Open http://localhost:${port} here, or http://localhost:${port}/?gpu for WebGPU.`);
  if (lan) for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`On a device in the same network: http://${a.address}:${port}`);
  console.log('Ctrl+C ends it.');
}
