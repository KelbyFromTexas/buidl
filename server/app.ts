// Builds and starts both listeners. main.ts uses the environment; tests pass options.
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { isIP, type AddressInfo } from 'node:net';
import path from 'node:path';
import { createSocialPlatform } from './social/index.ts';
import { createApi, assertMayWish, hasVerifiedLogin } from './api.ts';
import { createAuth } from './auth.ts';
import { dataDir, isId, ROOT } from './files.ts';
import { gameData, closeGameData } from './game-data.ts';
import { flush as flushProblems } from './player-problems.ts';
import { handleGameOrigin } from './frame.ts';
import { createRelay, RELAY } from './relay.ts';
import { createRooms, SOCKETS_PER_IP, SOCKETS_PER_IP_PER_ROOM } from './rooms.ts';
import { configuredCompetitiveGames } from './competitive.ts';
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
import { createStudioRoadmaps } from './studio-roadmap.ts';
import { HttpError } from './errors.ts';
import { getGame } from './store.ts';
import { assertNoVulnerableNativeBinding } from './dependency-safety.ts';
import { configuredSources, createPublicData, type PublicDataOptions } from './public-data.ts';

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
  /** The game whose token pays for free wishes, and what one wish and one person's day may take of it, in dollars. */
  mainGame?: string; poolWish?: number; poolDay?: number;
  dailyLimit?: number; globalDailyLimit?: number; genieConcurrency?: number; genieTimeoutMs?: number;
  writesPerMinute?: number; guestsPerMinute?: number; maxGamesPerUser?: number;
  helloTimeoutMs?: number; idleTimeoutMs?: number;
  ipDailyLimit?: number; ipConcurrency?: number; readsPerMinute?: number;
  socketsPerIp?: number; socketsPerIpPerRoom?: number;
  competitiveGames?: ReadonlySet<string>; competitiveReceiptSecret?: string;
  trustProxy?: boolean; requireLoginToWish?: boolean; guestWishes?: number;
  wishers?: string[]; unlimited?: string[]; proxySecret?: string;
  live?: Live | null;
  publicData?: PublicDataOptions;
};

const num = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const fail = (err: Error) => { server.off('listening', ready); reject(err); };
    const ready = () => { server.off('error', fail); resolve((server.address() as AddressInfo).port); };
    server.once('error', fail);
    server.once('listening', ready);
    try { server.listen(port, host); }
    catch (err) { server.off('error', fail); server.off('listening', ready); reject(err); }
  });
}

function closeListener(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close(err => {
      // A listener can be registered for rollback but fail before binding.
      if (err && (err as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') reject(err);
      else resolve();
    });
    server.closeAllConnections();
  });
}

function origin(value: string, name: string): string {
  try {
    const u = new URL(value);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.pathname !== '/' || u.search || u.hash)
      throw new Error('not an HTTP origin');
    return u.origin;
  } catch {
    // Configuration errors must never put a credential-bearing URL in logs.
    throw new Error(`${name} must be an HTTP(S) origin without a path, credentials, query or fragment`);
  }
}

function loopback(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || (isIP(h) === 4 && h.startsWith('127.'));
}

function providerIsExternal(key: string | undefined, url: string | undefined): boolean {
  if (!key) return false;
  if (!url) return true;
  try { return !loopback(new URL(url).hostname); }
  catch { return true; } // invalid provider addresses must not select developer defaults
}

/** A loopback-only fixture with an injected provider or loopback adapter is not
 * a paid deployment. Do not read actual credentials to decide the safe defaults. */
export function deploymentPolicy(o: ServerOptions = {}, env: NodeJS.ProcessEnv = process.env) {
  const host = o.host ?? (env.HOST || '127.0.0.1');
  const app = o.appOrigin ?? (env.APP_ORIGIN || undefined);
  const game = o.gameOrigin ?? (env.GAME_ORIGIN || undefined);
  const old = o.oldOrigins ?? (env.OLD_APP_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const appOrigin = app === undefined ? undefined : origin(app, 'APP_ORIGIN');
  const gameOrigin = game === undefined ? undefined : origin(game, 'GAME_ORIGIN');
  const oldOrigins = old.map(s => origin(s, 'OLD_APP_ORIGINS'));
  if (appOrigin && appOrigin === gameOrigin) throw new Error('APP_ORIGIN and GAME_ORIGIN must differ: game code is untrusted');
  const proxySecret = o.proxySecret ?? env.PROXY_SECRET ?? '';
  if (proxySecret && proxySecret.length < 32) throw new Error('PROXY_SECRET is too short');
  const publicFacing = env.NODE_ENV === 'production' || !loopback(host) || !!proxySecret
    || (o.trustProxy ?? env.TRUST_PROXY === '1')
    || [appOrigin, gameOrigin, ...oldOrigins].some(s => s !== undefined && !loopback(new URL(s).hostname));
  const paidProvider = (!o.loadGenie && !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE || env.GENIE_X402 || env.GENIE_OPENROUTER_KEY || (env.GENIE_WEB_SEARCH_ENABLED === '1' && env.BRAVE_SEARCH_API_KEY?.trim())))
    || providerIsExternal(o.maker && Object.hasOwn(o.maker, 'meshyKey') ? o.maker.meshyKey : env.MESHY_API_KEY, o.maker?.meshyUrl)
    || providerIsExternal(o.maker && Object.hasOwn(o.maker, 'tripoKey') ? o.maker.tripoKey : env.TRIPO_API_KEY, o.maker?.tripoUrl)
    || providerIsExternal(o.maker && Object.hasOwn(o.maker, 'elevenKey') ? o.maker.elevenKey : env.ELEVENLABS_API_KEY, o.maker?.elevenUrl);
  const realNetwork = !o.chain && (env.SOLANA_MAINNET_SENDS === '1' || env.SOLANA_MAINNET_LAUNCHES === '1');
  const planOwner = env.GENIE_SUBSCRIPTION_USER?.trim();
  if (planOwner && !/^w_[a-z0-9]+$/.test(planOwner)) throw new Error('GENIE_SUBSCRIPTION_USER must be the id of one wallet account');
  const ownPlanProvider = !!planOwner && !o.loadGenie;
  if (ownPlanProvider && !(env.TESTER_KEY && env.TESTER_KEY.length >= 32) && !(env.GENIE_SUBSCRIPTION_LOCAL_CLI === '1' && env.GENIE_LOCAL_CLI === '1')) throw new Error('GENIE_SUBSCRIPTION_USER must have a configured remote tester or explicitly enabled local subscription CLI');
  const protectedDeployment = publicFacing || paidProvider || realNetwork || ownPlanProvider;
  function flag(name: string, override: boolean | undefined, fallback: boolean): boolean {
    if (override !== undefined) return override;
    const value = env[name];
    if (value === undefined || value === '') return fallback;
    if (value !== '0' && value !== '1') throw new Error(`${name} must be 0 or 1`);
    return value === '1';
  }
  const testCredits = flag('TEST_CREDITS', o.testCredits, !protectedDeployment);
  const requireLoginToWish = flag('GENIE_REQUIRE_LOGIN', o.requireLoginToWish, protectedDeployment);
  // A live provider or transaction path must never be funded by fabricated
  // credits, nor permit unverified guest spending. Mock fixtures and offline
  // demos can explicitly select the previous developer behavior.
  const liveSpending = ownPlanProvider || paidProvider || realNetwork || (publicFacing && !o.loadGenie && env.GENIE_LOCAL_CLI === '1');
  if (liveSpending && testCredits) throw new Error('TEST_CREDITS must be 0 when real paid or public subscription services are configured');
  if (liveSpending && !requireLoginToWish) throw new Error('GENIE_REQUIRE_LOGIN must be 1 when real paid or public subscription services are configured');
  return {host, appOrigin, gameOrigin, oldOrigins, proxySecret, publicFacing, paidProvider, protectedDeployment, testCredits, requireLoginToWish};
}

export async function startServers(o: ServerOptions = {}) {
  const cleanup: Array<{ phase: number; name: string; close: () => void | Promise<void> }> = [];
  const own = (phase: number, name: string, close: () => void | Promise<void>) => { cleanup.push({phase, name, close}); };
  let closing: Promise<void> | undefined;
  // Shutdown in dependency order and never abandon remaining resources when
  // one close fails. This is also the rollback for partially completed startup.
  function close(): Promise<void> {
    if (!closing) closing = (async () => {
      const failures: string[] = [];
      for (const phase of [...new Set(cleanup.map(x => x.phase))].sort((a,b) => a-b)) {
        await Promise.all(cleanup.filter(x => x.phase === phase).map(async x => {
          try { await x.close(); }
          catch { failures.push(x.name); }
        }));
      }
      if (failures.length) throw new Error(`Could not completely close: ${failures.join(', ')}`);
    })();
    return closing;
  }
  const gamesRepo = o.gamesRepo ?? null;
  let repoSync: Promise<void> | undefined;
  if (gamesRepo) own(5, 'games repository', async () => { await repoSync; await gamesRepo.close(); });
  try {
  const env = process.env;
  const mainGame = o.mainGame ?? env.MAIN_TOKEN_GAME ?? '';
  if (mainGame && !isId(mainGame)) throw new Error('MAIN_TOKEN_GAME must be the id of a game');
  const policy = deploymentPolicy(o, env); // reject bad configured URLs before opening sockets or databases
  if (policy.protectedDeployment) assertNoVulnerableNativeBinding();
  const {host, proxySecret, testCredits, requireLoginToWish} = policy;
  const live = o.live === undefined ? liveFromEnv(env) : o.live;
  const storage = dataDir();
  gameData(storage); // migrate old boards and shop books before accepting requests
  own(6, 'game data', () => closeGameData(storage));
  own(5, 'player problem reports', async () => { await flushProblems(); });
  let ready = false;
  own(0, 'admission', () => { ready = false; });
  const unavailable = (res: ServerResponse) => { res.writeHead(503, {'Cache-Control':'no-store'}); res.end(); };
  let appRequest: ((req: IncomingMessage, res: ServerResponse) => void) | undefined;
  let gameRequest: ((req: IncomingMessage, res: ServerResponse) => void) | undefined;
  let appUpgrade: ((req: IncomingMessage, socket: Duplex, head: Buffer) => void) | undefined;
  const appServer = createServer((req, res) => { if (appRequest && ready) appRequest(req,res); else unavailable(res); });
  const gameServer = createServer((req, res) => { if (gameRequest && ready) gameRequest(req,res); else unavailable(res); });
  appServer.on('upgrade', (req, socket, head) => { if (appUpgrade && ready) appUpgrade(req,socket,head); else socket.destroy(); });
  own(2, 'app listener', () => closeListener(appServer));
  own(2, 'game listener', () => closeListener(gameServer));
  const port = await listen(appServer, o.port ?? num(env.PORT, 8787), host);
  const gamePort = await listen(gameServer, o.gamePort ?? num(env.GAME_PORT, 8788), host);
  // Ports can be dynamic in tests and local tools; configured origins have
  // already been parsed and are never interpolated into a header unvalidated.
  const appOrigin = policy.appOrigin ?? `http://localhost:${port}`;
  const gameOrigin = policy.gameOrigin ?? `http://127.0.0.1:${gamePort}`;
  if (appOrigin === gameOrigin) throw new Error('APP_ORIGIN and GAME_ORIGIN must differ: game code is untrusted');
  const oldOrigins = policy.oldOrigins.filter(s => s !== appOrigin && s !== gameOrigin);
  const allowedOrigins = new Set([appOrigin]);
  // On a developer's machine APP_ORIGIN may name the Vite server, whose proxy presents this port as Origin.
  if (['localhost', '127.0.0.1'].includes(new URL(appOrigin).hostname)) allowedOrigins.add(`http://localhost:${port}`);

  const auth = await createAuth({
    dataDir: dataDir(),
    privyAppId: o.privyAppId ?? env.PRIVY_APP_ID,
    privyKey: o.privyKey ?? env.PRIVY_VERIFICATION_KEY,
  });
  const wishers = o.wishers ?? (env.GENIE_WISHERS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const unlimited = new Set(o.unlimited ?? (env.GENIE_UNLIMITED ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  const wishPolicy = {
    auth, wishers: wishers.length ? new Set(wishers) : null,
    requireLoginToWish,
  };
  const guestWishes = o.guestWishes ?? num(env.GENIE_GUEST_WISHES, 0);
  if (!Number.isSafeInteger(guestWishes) || guestWishes < 0) throw new Error('GENIE_GUEST_WISHES must be a whole number, 0 or more');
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
  const ledger = openLedger({ pool: mainGame ? { job: o.poolWish ?? num(env.POOL_WISH_USD, 1), day: o.poolDay ?? num(env.POOL_USER_DAILY_USD, 1) } : null, testCredits, markup: o.markup ?? num(env.PRICE_MARKUP, 2) });
  own(7, 'ledger', async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)); ledger.close(); });
  // model calls bought over x402 (genie/compute.ts); a mistake in the settings leaves the genie asleep
  const buying = o.loadGenie || !env.GENIE_X402 ? null : await import('../genie/compute.ts');
  if (buying) {
    own(5, 'compute provider', () => buying.useCompute(null));
    try {
      const c = await buying.computeFromEnv(ledger.payments, networksFromEnv().find((n) => n.id === 'mainnet')?.url);
      buying.useCompute(c);
      console.log(`Genie Compute: ${c.provider} configured`);
    } catch { buying.useCompute(null); console.error('Genie Compute is off. Check the x402 settings and local key file.'); }
  }
  let reviewing: Promise<void> | null = null, reviewer: ReturnType<typeof setInterval> | undefined;
  const reviewPayments = () => {
    const compute = buying?.compute();
    if (ready && compute && !reviewing) reviewing = Promise.allSettled([compute.review(), compute.topUp()])
      .then(results => { if (results.some(r => r.status === 'rejected')) console.error('x402 payment maintenance failed'); })
      .finally(() => { reviewing = null; });
  };
  own(0, 'payment reviewer timer', () => clearInterval(reviewer));
  own(3, 'payment reviewer', async () => { await reviewing; });
  const wisher = createWisher(o.loadGenie ?? loadGenieModule, {
    unlimited,
    guestLimit: async (id) => requireLoginToWish && guestWishes > 0 && !await hasVerifiedLogin(id, auth) ? guestWishes : null,
    feedbackBlocked: (a,b) => social.blocked(a,b),
    perUser: o.dailyLimit ?? num(env.GENIE_DAILY_LIMIT, 50),
    perIp: o.ipDailyLimit ?? num(env.GENIE_IP_DAILY_LIMIT, 50),
    ipConcurrency: o.ipConcurrency ?? num(env.GENIE_IP_CONCURRENCY, 1),
    overall: o.globalDailyLimit ?? num(env.GENIE_GLOBAL_DAILY_LIMIT, 200),
    concurrency: o.genieConcurrency ?? num(env.GENIE_CONCURRENCY, 4),
    timeoutMs: o.genieTimeoutMs ?? 21 * 60_000, // past the genie's own 20 minute limit, which says more
  }, ledger);
  own(1, 'wish cancellation', () => wisher.abortAll());
  own(4, 'wish journal', () => wisher.closeRunLog());
  // The roadmap is a durable owner-approved scheduling record, not a saved
  // session token. Re-fetch the game and current site eligibility on each run.
  const studioOwner = async (gameId: string, ownerId: string, spending = false) => {
    const game = await getGame(gameId);
    if (!game) throw new HttpError(404, 'No such game');
    if (game.ownerId !== ownerId) throw new HttpError(403, 'Only the owner can do that');
    if (spending) await assertMayWish(ownerId, wishPolicy);
    return { game, user: { id: ownerId, name: 'Studio owner' } };
  };
  let stoppingStudio = false;
  const roadmaps = createStudioRoadmaps({
    getGame,
    async authorize(gameId, ownerId) {
      if (stoppingStudio) return false;
      try { await studioOwner(gameId, ownerId, true); return true; }
      catch (error) { if (error instanceof HttpError) return false; throw error; }
    },
    budget(gameId) {
      const { on, free, usedToday, held, dayLimit, jobLimit } = ledger.view(gameId);
      return { on, free, usedToday, held, dayLimit, jobLimit };
    },
    busy: gameId => wisher.isRunning(gameId),
    async runDetached(job) {
      if (stoppingStudio) throw new HttpError(503, 'Roadmap service is stopping');
      if (!isIP(job.ip)) throw new HttpError(403, 'A verified network address is required to resume this roadmap');
      const { game, user } = await studioOwner(job.gameId, job.ownerId, true);
      // Closing may have begun while fetching the owner. There must be no new
      // provider claim after abortAll() has run. No awaits follow this gate.
      if (stoppingStudio) throw new HttpError(503, 'Roadmap service is stopping');
      if (game.draft !== job.base) throw new HttpError(409, 'The draft changed. Review the roadmap before continuing.');
      if (!ledger.view(game.id).on) throw new HttpError(402, 'Enable a funded game budget before continuing this roadmap');
      // Cancel can arrive while owner/budget preflight is awaiting. Confirm
      // the exact durable run is still authorized immediately before claim.
      if (!job.canStart()) throw new HttpError(409, 'Roadmap stage was cancelled before dispatch');
      // The ordinary detached wisher owns the funded hold, daily counters, IP
      // concurrency, revision check, QA and receipt. No second metering path.
      return wisher.runDetached(job.ip, user, game, job.text, {
        runId: job.runId, base: job.base, review: false, context: [], constraints: job.constraints, mentor: job.mentor,
        ...(job.studioStage.firstPlayable ? { intent: 'new-game' } : {}),
      }, undefined, { studioStage: job.studioStage, studioBrief: job.brief });
    },
    async cancel(gameId, ownerId, runId) {
      const { user } = await studioOwner(gameId, ownerId);
      wisher.cancelRun(gameId, user, runId);
    },
    async getReceipt(gameId, ownerId, runId) {
      try {
        const { user } = await studioOwner(gameId, ownerId);
        return wisher.runReceipt(gameId, user, runId);
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) return null;
        throw error;
      }
    },
  }, {deferStart:true});
  own(0, 'roadmap scheduler', () => { stoppingStudio = true; roadmaps.stop(); });
  own(3, 'roadmaps', () => roadmaps.close());
  const maker = createMaker({
    load: o.loadGenie ?? loadGenieModule,
    takeFree: (user, ip) => takeGenieRun(user, ip, o.dailyLimit ?? num(env.GENIE_DAILY_LIMIT, 50), o.ipDailyLimit ?? num(env.GENIE_IP_DAILY_LIMIT, 50), o.globalDailyLimit ?? num(env.GENIE_GLOBAL_DAILY_LIMIT, 200), unlimited.has(user)),
    meshyKey: env.MESHY_API_KEY, tripoKey: env.TRIPO_API_KEY, elevenKey: env.ELEVENLABS_API_KEY,
    meshyCreditUsd: num(env.MESHY_CREDIT_USD, 0.02), tripoCreditUsd: num(env.TRIPO_CREDIT_USD, 0.01),
    // Blender opens files from strangers, so a server others can reach has to ask for it by name
    blender: env.GENIE_BLENDER || (['localhost', '127.0.0.1'].includes(new URL(appOrigin).hostname) && ['localhost', '127.0.0.1', '::1'].includes(host) ? findBlender() : null),
    paidPerDay: num(env.PAID_MAKES_PER_DAY, 20), paidPerUser: num(env.PAID_MAKES_PER_USER, 5),
    ...o.maker,
  });
  own(1, 'asset maker', () => maker.stop());
  const chainOptions = o.chain ?? { networks: networksFromEnv(), sponsor: env.SOLANA_SPONSOR === '1', sponsorPerUser: num(env.SPONSORED_PER_USER, 100), sponsorPerDay: num(env.SPONSORED_PER_DAY, 2000) };
  const chain = createChain(chainOptions);
  const launcher = createLauncher({ chain, ledger, networks: chainOptions.networks, origin: appOrigin, mainGame, ...(o.pump && { pump: o.pump }) });
  const funding = createFunding({ chain, ledger, launcher, networks: chainOptions.networks });
  let collecting: Promise<void> | null = null;
  let collector: ReturnType<typeof setInterval> | undefined;
  own(0, 'fee collector timer', () => clearInterval(collector));
  own(3, 'fee collector', async () => { await collecting; });
  const mayPlay = async (id: string, key: string | null) => !(await tokens.settings(id))?.door || auth.checkPlayPass(id, key) || auth.checkDraftKey(id, key);
  const rooms = createRooms({
    allowedOrigins, checkDraftKey: auth.checkDraftKey, mayPlay, trustProxy,
    helloTimeoutMs: o.helloTimeoutMs, idleTimeoutMs: o.idleTimeoutMs,
    competitiveGames: o.competitiveGames ?? configuredCompetitiveGames(env.COMPETITIVE_GAMES),
    competitiveReceiptSecret: o.competitiveReceiptSecret ?? (env.COMPETITIVE_RECEIPT_SECRET || undefined),
    socketsPerIp: o.socketsPerIp ?? num(env.SOCKETS_PER_IP, SOCKETS_PER_IP),
    socketsPerIpPerRoom: o.socketsPerIpPerRoom ?? num(env.SOCKETS_PER_IP_PER_ROOM, SOCKETS_PER_IP_PER_ROOM),
  });

  own(1, 'rooms', () => rooms.close());
  const social = createSocialPlatform(rooms);
  own(5, 'social service', () => social.close());
  const publicData=createPublicData({...o.publicData,sources:o.publicData?.sources??configuredSources(env.PUBLIC_DATA_SOURCES)});
  own(1,'public data broker',()=>publicData.close());
  const api = createApi({
    publicData, rooms, social, auth, chain, launcher, funding, ledger, maker, gamesRepo, wisher, roadmaps, appOrigin, gameOrigin, oldOrigins, allowedOrigins,
    webDir: o.webDir ?? path.join(ROOT, 'web', 'dist'),
    writesPerMinute: o.writesPerMinute ?? 240,
    readsPerMinute: o.readsPerMinute ?? 1200,
    trustProxy, live,
    requireLoginToWish: wishPolicy.requireLoginToWish, guestWishes,
    wishers: wishPolicy.wishers,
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

  own(1, 'relay', () => relay.close());
  appRequest = (req, res) => { if (letIn(req)) void api(req, res); else turnAway(res); };
  appUpgrade = (req, socket, head) => {
    if (!letIn(req)) { socket.destroy(); return; }
    if (proxySecret && req.url === RELAY) { relay.upgrade(req, socket, head); return; }
    rooms.upgrade(req, socket, head).catch((err) => {
      console.error(err);
      socket.destroy();
    });
  };
  gameRequest = (req, res) => {
    if (!letIn(req)) { turnAway(res); return; }
    handleGameOrigin(req, res, frame).catch((err) => {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  };

  // No scheduled model calls, payment maintenance, or repository sync may
  // launch until every constructor and listener has succeeded.
  ready = true;
  roadmaps.start();
  repoSync = gamesRepo?.all().catch(() => console.error('games repo sync failed'));
  collector = setInterval(() => { if (ready) collecting ??= funding.settleAll().then(launcher.collectAll).catch(() => console.error('fee collection failed')).finally(() => { collecting = null; }); }, num(env.COLLECT_FEES_MINUTES, 10) * 60_000);
  collector.unref();
  reviewer = setInterval(reviewPayments, 5 * 60_000);
  reviewer.unref();
  reviewPayments();
  return {
    appOrigin, gameOrigin, port, gamePort, close,
    // In-process operator telemetry only; no public diagnostics route.
    roomPerformanceBudget: rooms.performanceBudget,
    verifyCompetitiveReceipt: rooms.verifyCompetitiveReceipt,
    // Safe for local startup output, never keys, URLs or account identifiers.
    settings: {
      publicFacing: policy.publicFacing, paidProvider: policy.paidProvider, protectedDeployment: policy.protectedDeployment,
      testCredits, requireLoginToWish, guestWishes, emailLogin: !!auth.privyAppId, restrictedWishers: wishers.length > 0,
      unlimitedAccounts: unlimited.size, freePool: !!mainGame,
    },
  };
  } catch (error) {
    try { await close(); }
    catch { console.error('Startup rollback could not completely close all resources'); }
    throw error;
  }
}
