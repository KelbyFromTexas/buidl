// The game origin: the sandbox page, engine, three and game code. Only the published version is public;
// drafts and old versions need the owner's signed key (?k=).
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { squeezeText } from './compress.ts';
import { assetFile, isAssetId, thumbFile } from './assets.ts';
import { packedFile, type Part } from './packed.ts';
import { curatedAssetFile, readCuratedAsset } from './curated-assets.ts';
import { frameCsp } from './csp.ts';
import { isId } from './files.ts';
import { serveLive } from './live.ts';
import type { Live } from './live.ts';
import { needsWebGL, webgpuPage } from './webgpu.ts';
import { withPreloads } from './preload.ts';
import { contentType, safeJoin, sendFile } from './static.ts';
import { getGame, readCode, resolveVersion } from './store.ts';

export type FrameOptions = {
  appOrigin: string; gameOrigin: string; engineDir: string; threeDir: string; rapierDir: string; live: Live | null;
  checkDraftKey(gameId: string, key: string | null): boolean;
  /** True unless the game has a door and the key does not open it. */
  mayPlay(gameId: string, key: string | null): Promise<boolean>;
};

export function parseVersion(v: string | null | undefined): 'draft' | 'live' | number | null {
  if (v === 'draft' || v === 'live') return v;
  return v && /^[1-9][0-9]{0,8}$/.test(v) ? Number(v) : null;
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' };

function notFound(res: ServerResponse, status = 404): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...CORS });
  res.end(status === 404 ? 'Not found' : status === 403 ? 'This page only runs inside the app' : 'Error');
}

async function existing(id: string, v: string | null | undefined, key: string | null, o: FrameOptions) {
  const version = parseVersion(v);
  if (!isId(id) || version === null) return null;
  const game = await getGame(id);
  if (!game) return null;
  const n = await resolveVersion(game, version);
  if (n === null) return null;
  const published = version !== 'draft' && n === game.live;
  if (!published && !o.checkDraftKey(id, key)) return null;
  if (published && !(await o.mayPlay(id, key))) return null;
  return { id, version, number: n, query: published && !key ? '' : `?k=${encodeURIComponent(key!)}` };
}

export async function handleGameOrigin(req: IncomingMessage, res: ServerResponse, o: FrameOptions): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res, 405);
  const url = new URL(req.url ?? '/', 'http://game.invalid');
  const p = url.pathname;
  if (await serveLive(res, p, o.live, o.appOrigin, o.gameOrigin)) return;

  if (p === '/frame') {
    // The sandbox cannot stop a page from navigating itself, so untrusted game code never gets a whole tab.
    // Browsers name the destination on HTTPS and loopback; other clients send nothing.
    const dest = req.headers['sec-fetch-dest'];
    if (dest !== undefined && dest !== 'iframe') return notFound(res, 403);
    const hit = await existing(url.searchParams.get('g') ?? '', url.searchParams.get('v'), url.searchParams.get('k'), o);
    if (!hit) return notFound(res);
    let html: string;
    try {
      html = await readFile(path.join(o.engineDir, 'frame.html'), 'utf8');
    } catch {
      return notFound(res, 503);
    }
    if (url.searchParams.get('gpu') === '1' && process.env.GENIE_WEBGPU !== '0' && !needsWebGL(await readCode(hit.id, hit.number))) html = webgpuPage(html);
    const values: Record<string, string> = {
      __APP_ORIGIN__: o.appOrigin,
      __GAME_URL__: `${o.gameOrigin}/game/${hit.id}/${hit.version}/game.js${hit.query}`,
    };
    html = html.replace(/__APP_ORIGIN__|__GAME_URL__/g, (m) => values[m]!);
    // Tags and not a Link header: the game's address may carry a draft key, which stays inside the page.
    html = await withPreloads(html, o.engineDir, o.threeDir, values.__GAME_URL__!);
    const page = await squeezeText(req.headers['accept-encoding'], html);
    res.writeHead(200, {
      ...page.headers,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': frameCsp(html, o.gameOrigin, o.appOrigin),
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : page.body);
    return;
  }

  const game = /^\/game\/([^/]+)\/([^/]+)\/game\.js$/.exec(p);
  if (game) {
    const hit = await existing(game[1]!, game[2], url.searchParams.get('k'), o);
    if (!hit) return notFound(res);
    // Read the exact version authorized above, even if a draft or live alias
    // changes between resolution and the file read. Numeric iframe URLs stay pinned.
    const code = await squeezeText(req.headers['accept-encoding'], await readCode(hit.id, hit.number));
    res.writeHead(200, {
      ...code.headers,
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...CORS,
    });
    res.end(req.method === 'HEAD' ? undefined : code.body);
    return;
  }

  const asset = /^\/assets\/([^/]+?)(\.thumb\.png)?$/.exec(p);
  if (asset) {
    // named by its content, so it can never go stale: a CDN in front of this path needs no purging
    const cache = asset[2] ? 'public, max-age=86400' : 'public, max-age=31536000, immutable';
    // Licensed engine assets share the existing content-addressed URL namespace.
    // A missing/tampered pinned asset cannot silently fall back to an unrelated library file.
    if (!asset[2] && curatedAssetFile(asset[1]!)) {
      const bytes = await readCuratedAsset(asset[1]!);
      if (!bytes) return notFound(res);
      res.writeHead(200, { ...CORS, 'Content-Type': contentType(asset[1]!), 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : bytes);
      return;
    }
    // games ask for less than the whole file: a smaller copy, or first a rough one of a few kilobytes
    const as = url.searchParams.get('as') ?? '', part = !asset[2] && ['small', 'rough', 'light'].includes(as) ? as as Part : null;
    if (part && isAssetId(asset[1])) {
      let made = await packedFile(asset[1], part), later = made === 'later';
      // no light one, or not yet: the ordinary one
      if (part === 'light' && (!made || made === 'later')) { made = await packedFile(asset[1], 'small'); later ||= made === 'later'; }
      const soon = { ...CORS, 'Cache-Control': later ? 'public, max-age=30' : cache };
      if (made && made !== 'later' && await sendFile(res, made.file, soon)) return;
      if (part === 'rough') { res.writeHead(204, soon); res.end(); return; }
      if (await sendFile(res, assetFile(asset[1]), soon)) return;
      return notFound(res);
    }
    if (isAssetId(asset[1]) && await sendFile(res, asset[2] ? thumbFile(asset[1]) : assetFile(asset[1]), { ...CORS, 'Cache-Control': cache })) return;
    return notFound(res);
  }

  let file: string | null = null;
  if (p.startsWith('/engine/')) {
    file = safeJoin(o.engineDir, p.slice('/engine/'.length));
    if (file && path.relative(o.engineDir,file).split(path.sep)[0]?.toLowerCase()==='curated-library') return notFound(res);
    if (file && !/\.(m?js|css|json|png|jpe?g|webp|svg|wasm|glb|woff2?)$/i.test(file)) file = null;
  } else {
    const three = /^\/vendor\/three\/((?:build|examples\/jsm)\/.+)$/.exec(p);
    if (three) file = safeJoin(o.threeDir, three[1]!);
    // one fixed file: the physics engine
    if (p === '/vendor/rapier/rapier.mjs') file = path.join(o.rapierDir, 'rapier.mjs');
  }
  if (file && (await sendFile(res, file, { ...CORS, 'Cache-Control': 'no-cache' }))) return;
  notFound(res);
}
