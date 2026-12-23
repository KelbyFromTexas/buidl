// Builds and starts both listeners. main.ts uses the environment; tests pass options.
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { createApi } from './api.ts';
import { createAuth } from './auth.ts';
import { dataDir, ROOT } from './files.ts';
import { gameData, closeGameData } from './game-data.ts';
import { handleGameOrigin } from './frame.ts';
import { createRelay, RELAY } from './relay.ts';
import { createRooms, SOCKETS_PER_IP, SOCKETS_PER_IP_PER_ROOM } from './rooms.ts';
import { liveFromEnv } from './live.ts';
import type { Live } from './live.ts';
import { gamesRepoFromEnv } from './git.ts';
import type { GamesRepo } from './git.ts';
import { createChain, networksFromEnv } from './chain.ts';
import type { ChainOptions } from './chain.ts';
import { createFunding } from './funding.ts';
import { createLauncher } from './launch.ts';
import { openLedger } from './ledger.ts';
import * as tokens from './tokens.ts';
import { createMaker, findBlender } from './make.ts';
import type { MakerOptions } from './make.ts';
import { takeGenieRun } from './limits.ts';
import { createWisher, loadGenieModule } from './wish.ts';
import type { GenieLoader } from './wish.ts';

export type ServerOptions = {
  /** Where tokens are launched on pump.fun, when that is not the usual places. */
  pump?: Record<string, import('./pump.ts').PumpPlace>;
  port?: number; gamePort?: number; host?: string;
  appOrigin?: string; gameOrigin?: string; oldOrigins?: string[];
  engineDir?: string; threeDir?: string; webDir?: string;
  privyAppId?: string; privyKey?: string;
  loadGenie?: GenieLoader;
  maker?: Partial<MakerOptions>;
  gamesRepo?: GamesRepo | null;
  chain?: ChainOptions;
  testCredits?: boolean; markup?: number;
  dailyLimit?: number; globalDailyLimit?: number; genieConcurrency?: number; genieTimeoutMs?: number;
  writesPerMinute?: number; guestsPerMinute?: number; maxGamesPerUser?: number;
  helloTimeoutMs?: number; idleTimeoutMs?: number;
  ipDailyLimit?: number; ipConcurrency?: number; readsPerMinute?: number;
  socketsPerIp?: number; socketsPerIpPerRoom?: number;
  trustProxy?: boolean; requireLoginToWish?: boolean;
  wishers?: string[]; proxySecret?: string;
  live?: Live | null;
};

const num = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

export async function startServers(o: ServerOptions = {}) {
  const env = process.env;
  const live = o.live === undefined ? liveFromEnv(env) : o.live;
  const storage = dataDir();
  gameData(storage); // migrate old boards and shop books before accepting requests
  const host = o.host ?? (env.HOST || '127.0.0.1');
  // Behind the program in cloudflare/ nobody else is let in: it proves itself with a secret and says who is asking.
  const proxySecret = o.proxySecret ?? env.PROXY_SECRET ?? '';
  if (proxySecret && proxySecret.length < 32) throw new Error('PROXY_SECRET is too short');
  const appServer = createServer();
  const gameServer = createServer();
  const port = await listen(appServer, o.port ?? num(env.PORT, 8787), host);
  let gamePort: number;
  try {
    gamePort = await listen(gameServer, o.gamePort ?? num(env.GAME_PORT, 8788), host);
  } catch (err) {
    appServer.close();
    throw err;
  }

  const origin = (s: string) => new URL(s).origin;
  const appOrigin = origin(o.appOrigin ?? (env.APP_ORIGIN || `http://localhost:${port}`));
  const gameOrigin = origin(o.gameOrigin ?? (env.GAME_ORIGIN || `http://127.0.0.1:${gamePort}`));
  if (appOrigin === gameOrigin) {
    appServer.close();
    gameServer.close();
    throw new Error('APP_ORIGIN and GAME_ORIGIN must differ: game code is untrusted');
  }
  // Addresses the app had before: their pages only send people on to appOrigin, still signed in.
  const oldOrigins = (o.oldOrigins ?? (env.OLD_APP_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)).map(origin).filter((s) => s !== appOrigin && s !== gameOrigin);
  const allowedOrigins = new Set([appOrigin]);
  // On a developer's machine APP_ORIGIN may name the Vite server, whose proxy presents this port as Origin.
  if (['localhost', '127.0.0.1'].includes(new URL(appOrigin).hostname)) allowedOrigins.add(`http://localhost:${port}`);

  const auth = await createAuth({
    dataDir: dataDir(),
    privyAppId: o.privyAppId ?? env.PRIVY_APP_ID,
    privyKey: o.privyKey ?? env.PRIVY_VERIFICATION_KEY,
  });
  const wishers = o.wishers ?? (env.GENIE_WISHERS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const trustProxy = proxySecret ? true : o.trustProxy ?? env.TRUST_PROXY === '1';
  const proof = Buffer.from(proxySecret);
  function letIn(req: IncomingMessage): boolean {
    if (!proxySecret) return true;
    const given = Buffer.from(String(req.headers['x-genie-proxy'] ?? '')), from = req.headers['x-genie-ip'];
    if (given.length !== proof.length || !timingSafeEqual(given, proof) || typeof from !== 'string' || !from) return false;
    req.headers['x-forwarded-for'] = from;
    delete req.headers['x-genie-proxy'];
    return true;
  }
  const turnAway = (res: ServerResponse) => { res.writeHead(302, { Location: appOrigin, 'Cache-Control': 'no-store' }); res.end(); };
  const ledger = openLedger({ testCredits: o.testCredits ?? env.TEST_CREDITS !== '0', markup: o.markup ?? num(env.PRICE_MARKUP, 2) });
  const wisher = createWisher(o.loadGenie ?? loadGenieModule, {
    perUser: o.dailyLimit ?? num(env.GENIE_DAILY_LIMIT, 50),
    perIp: o.ipDailyLimit ?? num(env.GENIE_IP_DAILY_LIMIT, 50),
    ipConcurrency: o.ipConcurrency ?? num(env.GENIE_IP_CONCURRENCY, 1),
    overall: o.globalDailyLimit ?? num(env.GENIE_GLOBAL_DAILY_LIMIT, 200),
    concurrency: o.genieConcurrency ?? num(env.GENIE_CONCURRENCY, 4),
    timeoutMs: o.genieTimeoutMs ?? 21 * 60_000, // past the genie's own 20 minute limit, which says more
  }, ledger);
  const maker = createMaker({
    load: o.loadGenie ?? loadGenieModule,
    takeFree: (user, ip) => takeGenieRun(user, ip, o.dailyLimit ?? num(env.GENIE_DAILY_LIMIT, 50), o.ipDailyLimit ?? num(env.GENIE_IP_DAILY_LIMIT, 50), o.globalDailyLimit ?? num(env.GENIE_GLOBAL_DAILY_LIMIT, 200)),
    meshyKey: env.MESHY_API_KEY, tripoKey: env.TRIPO_API_KEY, elevenKey: env.ELEVENLABS_API_KEY,
    meshyCreditUsd: num(env.MESHY_CREDIT_USD, 0.02), tripoCreditUsd: num(env.TRIPO_CREDIT_USD, 0.01),
    // Blender opens files from strangers, so a server others can reach has to ask for it by name
    blender: env.GENIE_BLENDER || (['localhost', '127.0.0.1'].includes(new URL(appOrigin).hostname) && ['localhost', '127.0.0.1', '::1'].includes(host) ? findBlender() : null),
    paidPerDay: num(env.PAID_MAKES_PER_DAY, 20), paidPerUser: num(env.PAID_MAKES_PER_USER, 5),
    ...o.maker,
  });
  const gamesRepo = o.gamesRepo ?? null;
  gamesRepo?.all().catch((err) => console.error('games repo:', (err as Error).message));
  const chainOptions = o.chain ?? { networks: networksFromEnv(), sponsor: env.SOLANA_SPONSOR === '1', sponsorPerUser: num(env.SPONSORED_PER_USER, 100), sponsorPerDay: num(env.SPONSORED_PER_DAY, 2000) };
  const chain = createChain(chainOptions);
  const launcher = createLauncher({ chain, ledger, networks: chainOptions.networks, origin: appOrigin, ...(o.pump && { pump: o.pump }) });
  const funding = createFunding({ chain, ledger, launcher, networks: chainOptions.networks });
  let collecting: Promise<void> | null = null;
  const collector = setInterval(() => { collecting ??= funding.settleAll().then(launcher.collectAll).catch((err: Error) => console.error('fees:', err.message)).finally(() => { collecting = null; }); }, num(env.COLLECT_FEES_MINUTES, 10) * 60_000);
  collector.unref();
  const mayPlay = async (id: string, key: string | null) => !(await tokens.settings(id))?.door || auth.checkPlayPass(id, key) || auth.checkDraftKey(id, key);
  const rooms = createRooms({
    allowedOrigins, checkDraftKey: auth.checkDraftKey, mayPlay, trustProxy,
    helloTimeoutMs: o.helloTimeoutMs, idleTimeoutMs: o.idleTimeoutMs,
    socketsPerIp: o.socketsPerIp ?? num(env.SOCKETS_PER_IP, SOCKETS_PER_IP),
    socketsPerIpPerRoom: o.socketsPerIpPerRoom ?? num(env.SOCKETS_PER_IP_PER_ROOM, SOCKETS_PER_IP_PER_ROOM),
  });

  const api = createApi({
    rooms, auth, chain, launcher, funding, ledger, maker, gamesRepo, wisher, appOrigin, gameOrigin, oldOrigins, allowedOrigins,
    webDir: o.webDir ?? path.join(ROOT, 'web', 'dist'),
    writesPerMinute: o.writesPerMinute ?? 240,
    readsPerMinute: o.readsPerMinute ?? 1200,
    trustProxy, live,
    requireLoginToWish: o.requireLoginToWish ?? env.GENIE_REQUIRE_LOGIN === '1',
    wishers: wishers.length ? new Set(wishers) : null,
    guestsPerMinute: o.guestsPerMinute ?? 30,
    maxGamesPerUser: o.maxGamesPerUser ?? 100,
  });
  const frame = {
    appOrigin, gameOrigin, live,
    engineDir: o.engineDir ?? path.join(ROOT, 'engine'),
    threeDir: o.threeDir ?? path.join(ROOT, 'node_modules', 'three'),
    rapierDir: path.join(ROOT, 'node_modules', '@dimforge', 'rapier3d-compat', 'dist'),
    checkDraftKey: auth.checkDraftKey, mayPlay,
  };
  const relay = createRelay((p, init, ip) => fetch(`http://127.0.0.1:${port}${p}`, { ...init, headers: { ...init.headers, 'x-genie-proxy': proxySecret, 'x-genie-ip': ip } }));

  appServer.on('request', (req, res) => { if (letIn(req)) void api(req, res); else turnAway(res); });
  appServer.on('upgrade', (req, socket, head) => {
    if (!letIn(req)) { socket.destroy(); return; }
    if (proxySecret && req.url === RELAY) { relay.upgrade(req, socket, head); return; }
    rooms.upgrade(req, socket, head).catch((err) => {
      console.error(err);
      socket.destroy();
    });
  });
  gameServer.on('request', (req, res) => {
    if (!letIn(req)) { turnAway(res); return; }
    handleGameOrigin(req, res, frame).catch((err) => {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  return {
    appOrigin, gameOrigin, port, gamePort,
    async close(): Promise<void> {
      clearInterval(collector);
      wisher.abortAll();
      maker.stop();
      await gamesRepo?.close();
      rooms.close();
      relay.close();
      const closed = [appServer, gameServer].map((s) => new Promise<void>((r) => s.close(() => r())));
      appServer.closeAllConnections();
      gameServer.closeAllConnections();
      await Promise.all(closed);
      await wisher.closeRunLog();
      closeGameData(storage);
      setTimeout(() => ledger.close(), 0); // after the last runs have closed their accounts
    },
  };
}
