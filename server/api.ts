import { onOwnPlan } from '../genie/subscription.ts';
// The JSON API and the built web app, on the app origin.
import { cleanTweaks, readTweaks, writeTweaks } from '../engine/tweaks.js';
import { cleanLayout, readLayout, writeLayout } from '../engine/layout.js';
import { parseDiscoveryFilters } from '../sdk/discovery.ts';
import { publicGenreCatalog } from '../genie/genre-mods.ts';
import * as assets from './assets.ts';
import type { GamesRepo } from './git.ts';
import type { Funding } from './funding.ts';
import { coinPicture, type Launcher } from './launch.ts';
import { POOL } from './ledger.ts';
import type { Ledger } from './ledger.ts';
import type { Maker } from './make.ts';
import { checkSyntax } from './syntax.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { isIP } from 'node:net';
import { gameDescription, pageHead } from './page-head.ts';
import { creatorNames } from './creator-name.ts';
import type { Auth, User } from './auth.ts';
import * as board from './board.ts';
import * as builders from './builders.ts';
import { mergeLayouts, sameLayout } from '../engine/merge.js';
import type { Live } from './live.ts';
import { shown } from './chain.ts';
import type { Chain, Intent } from './chain.ts';
import * as wallets from './wallets.ts';
import * as tokens from './tokens.ts';
import * as keys from './keys.ts';
import * as packs from './packs.ts';
import { library } from '../genie/library.ts';
import { findAddons } from '../engine/addons.js';
import * as metrics from '../genie/metrics.ts';
import * as players from './players.ts';
import * as problems from './player-problems.ts';
import { HttpError } from './errors.ts';
import { cleanHosting, hostingOf, manifest } from './hosting.ts';
import type { createRooms } from './rooms.ts';
import { isId, ROOT, withLock } from './files.ts';
import { clientIp, guestWish, networkOf, rateLimiter } from './limits.ts';
import { contentType, safeJoin, sendFile } from './static.ts';
import * as store from './store.ts';
import { createQualityReceipts, digestCode, revision, testSpec } from './quality.ts';
import { readQA } from '../genie/autonomous-qa.ts';
import type { Game } from './store.ts';
import type { Payer, Wisher } from './wish.ts';
import { redactDiagnostic, wishRequest } from './wish-context.ts';
import { isRunId } from '../genie/run-contract.ts';
import type { StudioRoadmapAction } from '../genie/studio-contract.ts';
import type { createStudioRoadmaps } from './studio-roadmap.ts';
import type { createSocialPlatform } from './social/index.ts';
import { readStudioBrief, saveStudioBrief } from './studio-brief.ts';
import type { createPublicData } from './public-data.ts';

const MAX_BODY = 64 * 1024;
const MAX_TEXT = 2000;
const MAX_PICTURE = 4 * 1024 * 1024;

export type ApiOptions = {
  rooms: ReturnType<typeof createRooms>;
  publicData: ReturnType<typeof createPublicData>;
  social: ReturnType<typeof createSocialPlatform>;
  roadmaps: ReturnType<typeof createStudioRoadmaps>;
  auth: Auth; chain: Chain; launcher: Launcher; funding: Funding; ledger: Ledger; wisher: Wisher; maker: Maker; gamesRepo: GamesRepo | null; gameOrigin: string; appOrigin: string; oldOrigins: string[]; allowedOrigins: Set<string>;
  webDir: string; writesPerMinute: number; readsPerMinute: number; guestsPerMinute: number; maxGamesPerUser: number;
  trustProxy: boolean; requireLoginToWish: boolean; guestWishes: number; wishers: Set<string> | null; live: Live | null;
};

const APP_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...APP_HEADERS });
  res.end(JSON.stringify(body));
}

async function readBytes(req: IncomingMessage, max: number): Promise<Buffer> {
  const tooLarge = new HttpError(413, 'Request body is too large');
  if (Number(req.headers['content-length']) > max) throw tooLarge;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw tooLarge;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readBody(req: IncomingMessage, max = MAX_BODY): Promise<Record<string, unknown>> {
  const bytes = await readBytes(req, max);
  if (!bytes.length) return {};
  let body: unknown;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Body must be JSON');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'Body must be a JSON object');
  return body as Record<string, unknown>;
}

function wishText(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw new HttpError(400, 'Say what you wish for');
  if (text.length > MAX_TEXT) throw new HttpError(400, `A wish is at most ${MAX_TEXT} characters`);
  return text;
}

/** A game's code without its arrangement, to tell a moved tree from new code. */
function bare(code: string): string {
  try {
    return writeLayout(code, {}).trimEnd();
  } catch {
    return code; // a layout line the editor cannot read counts as code
  }
}

/** By account and not by membership, so leaving and coming back does not start a new day. */
const builderId = (gameId: string, userId: string) => `builder:${gameId}:${userId}`;

// Both a human-approved action and every later detached dispatch must pass the
// same site policy. This deliberately accepts only the owner account ID, never
// an HTTP token or a stored API credential.
/** A guest linked to a verified wallet keeps the same account ID, just as
 * linking email does. Require current linked proof, not merely that the user
 * typed an address. Wallets can be detached, so do not cache this answer. */
export async function hasVerifiedLogin(userId:string, auth:Pick<Auth,'hasEmail'>):Promise<boolean> {
  return !userId.startsWith('g_') || auth.hasEmail(userId) || (await wallets.walletsOf(userId)).length > 0;
}

export async function assertMayWish(userId: string, policy: {
  wishers: Set<string> | null; requireLoginToWish: boolean; auth: Pick<Auth, 'hasEmail'>;
}): Promise<void> {
  if (onOwnPlan(userId) && !(await wallets.walletsOf(userId)).length) throw new HttpError(403, 'The subscription account needs a verified wallet');
  if (policy.wishers && !policy.wishers.has(userId)) throw new HttpError(403, 'Wishes are closed here for now. You can still build by hand.');
  if (policy.requireLoginToWish && !await hasVerifiedLogin(userId, policy.auth)) {
    throw new HttpError(403, 'Sign in with Google, email or a wallet to make wishes here');
  }
}

export function createApi(o: ApiOptions) {
  const quality = createQualityReceipts();
  const creators = creatorNames();
  /** Prices as a game pays them. */
  const offers = o.maker.offers.map((x) => ({ ...x, price: x.price * o.ledger.markup, fromPicture: x.fromPicture * o.ledger.markup }));
  const writes = rateLimiter(o.writesPerMinute, 60_000);
  const guests = rateLimiter(o.guestsPerMinute, 60_000);
  const reads = rateLimiter(o.readsPerMinute, 60_000);
  const referenceReads=rateLimiter(30,60_000),referenceNetworks=rateLimiter(90,60_000);
  const chainCalls = rateLimiter(120, 60_000); // each one asks a node that has limits of its own
  const plays = rateLimiter(1, 3600_000); // one play an hour per address and game
  // reports of a broken game: by address and game, and all of them together
  const reported = rateLimiter(10, 3600_000);
  const reportedInAll = rateLimiter(600, 3600_000);

  const byKey = new WeakMap<IncomingMessage, Awaited<ReturnType<typeof keys.useKey>>>(); // requests made with a key, already checked
  function viewer(req: IncomingMessage): User | null {
    const agent = byKey.get(req);
    if (agent) return agent.user;
    const header = req.headers.authorization;
    if (header === undefined) return null;
    const user = header.startsWith('Bearer ') ? o.auth.verifyToken(header.slice(7)) : null;
    if (!user) throw new HttpError(401, 'Sign in again');
    return user;
  }
  function signedIn(req: IncomingMessage): User {
    const user = viewer(req);
    if (!user) throw new HttpError(401, 'Sign in first');
    return user;
  }
  /** A game the viewer may know about: published, their own, or one they build. */
  async function visible(id: string, user: User | null): Promise<Game> {
    const game = await store.getGame(id);
    if (!game || (game.live === null && game.ownerId !== user?.id && !builders.memberOf(game.id, user?.id))) throw new HttpError(404, 'No such game');
    return game;
  }
  /** A bot plays this version, and what it found is kept. Undefined when whoever asked is gone. */
  async function playedByBot(res: ServerResponse, user: User, id: string, spec: ReturnType<typeof testSpec>) {
    const abort = new AbortController(), gone = () => abort.abort(new Error('Client cancelled playtest'));
    res.once('close', gone);
    if (res.destroyed) gone();
    try {
      const result = await o.wisher.playtestRevision(user, id, spec, abort.signal);
      if (abort.signal.aborted) return undefined;
      const { version, mode, seed, digest, status, at, durationMs, gameplayContract, qaVerified } = result;
      quality.remember(id, { version, mode, seed, digest, status, at, durationMs, ...(gameplayContract === undefined ? {} : { gameplayContract }), ...(qaVerified ? {qaVerified:true as const} : {}) });
      return result;
    } catch (err) {
      if (abort.signal.aborted) return undefined;
      throw err;
    } finally { res.removeListener('close', gone); }
  }
  /** A new release with declared QA needs actual solo evidence. Legacy games
   * retain their existing optional-browser publication policy. */
  async function testedForRelease(res: ServerResponse, user: User, id: string, version: number, digest: string, requireQA: boolean): Promise<void> {
    if (quality.said(id, version, digest) === 'passed' && (!requireQA || quality.qaPassed(id, version, digest))) return;
    const result = await playedByBot(res, user, id, { version, mode: 'solo', seed: 1 }).catch((err) => {
      if (err instanceof HttpError && err.status === 503) return 'resting' as const; // the computer that tests is off
      throw err;
    });
    if (result === 'resting') {
      if (requireQA) throw new HttpError(409, 'Not published. Declared autonomous QA needs the solo test robot to be available.');
      return;
    }
    if (!result) throw new HttpError(409, 'Not published. The test was cancelled.');
    if (result.status === 'failed') throw new HttpError(409, `Not published. The test found a problem: ${redactDiagnostic(result.errors.slice(0, 2).join(' ')).slice(0, 600)}`);
    if (requireQA && !quality.qaPassed(id, version, digest)) throw new HttpError(409, 'Not published. Declared autonomous QA requires a passing solo test for every probe on this exact revision.');
  }
  async function owned(req: IncomingMessage, id: string): Promise<{ user: User; game: Game }> {
    const user = signedIn(req);
    const game = await visible(id, user);
    if (game.ownerId !== user.id) throw new HttpError(403, 'Only the owner can do that');
    return { user, game };
  }
  /** For the work itself: the owner, or a builder in person. A builder's access keys reach only their own games. */
  async function building(req: IncomingMessage, id: string): Promise<{ user: User; game: Game; member?: string; by?: string }> {
    const user = signedIn(req);
    const game = await visible(id, user);
    if (game.ownerId === user.id) return { user, game };
    const m = byKey.has(req) ? undefined : builders.memberOf(game.id, user.id);
    if (!m) throw new HttpError(403, 'Only the owner can do that');
    return { user, game, member: m.id, by: m.name };
  }
  /** Who pays for a wish: the owner freely, a key up to its limit, a builder up to what the owner allows each of them in a day. */
  function payer(req: IncomingMessage, game: Game, user: User): Payer | undefined {
    if (game.ownerId === user.id) return byKey.get(req)?.spender;
    const day = builders.wishLimit(game.id), name = builders.memberOf(game.id, user.id)?.name;
    if (!day || !name || !o.ledger.view(game.id).on) throw new HttpError(403, 'The owner has not opened wishes to builders. You can suggest one instead.');
    return { id: builderId(game.id, user.id), name, day, builder: true };
  }
  /** What the studio says about builders' wishes: everybody's use to the owner, only their own to a builder. */
  function wishes(game: Game, user: User) {
    const day = builders.wishLimit(game.id), { on } = o.ledger.view(game.id);
    const limit = day ? shown(BigInt(day), 6) : null;
    const used = (id: string) => o.ledger.usedBy(builderId(game.id, id));
    if (game.ownerId === user.id) return { limit, on, used: Object.fromEntries(builders.members(game.id).map((m) => [m.id, used(m.user)])) };
    if (!day || !on) return null;
    const mine = used(user.id);
    return { limit, on, mine, left: Number(limit) - Number(mine) >= 0.02 }; // less than this cannot start a wish
  }
  /** What the genie is for this visitor: 'off' when they cannot wish here at all. */
  async function genieFor(user: { id: string } | null | false, delegated = false) {
    const closed = !!o.wishers && !(user && o.wishers.has(user.id));
    return closed && !(await poolOpen() && o.ledger.poolView().open) ? 'off' : await o.wisher.mode(user && !delegated ? user.id : undefined);
  }
  /** Saves an arrangement. If others saved since `base`, both sets of edits are kept. */
  function saveLayout(id: string, raw: unknown, base: number, by?: string) {
    // one at a time, so a busy team does not run out of tries; the tries are for saves of other kinds
    return withLock(`layout:${id}`, () => mergeAndSave(id, raw, base, by));
  }
  async function mergeAndSave(id: string, raw: unknown, base: number, by?: string) {
    for (let attempt = 0; ; attempt++) {
      const { draft } = (await store.getGame(id))!;
      const code = await store.readCode(id, draft);
      let layout: Record<string, unknown> | null = cleanLayout(raw);
      let sameCode = true;
      if (base !== draft) {
        const old = await store.readCode(id, base);
        layout = mergeLayouts(readLayout(old), layout, readLayout(code));
        if (!layout) throw new HttpError(409, 'Together with what others added, that is more than one game can hold');
        sameCode = bare(old) === bare(code);
      }
      const done = (version: number) => ({ version, tweaks: readTweaks(code), layout, sameCode });
      if (base !== draft && sameLayout(layout, readLayout(code))) return done(draft);
      if (o.wisher.isRunning(id)) throw new HttpError(409, 'Wait for the genie to finish');
      try {
        return done(await store.saveVersion(id, writeLayout(code, layout), 'Arranged by hand', undefined, draft, by));
      } catch (err) {
        if (!(err instanceof HttpError && err.status === 409) || attempt >= 4) throw err; // somebody else was first: merge again
      }
    }
  }
  /** Counts and creates under one lock, so parallel requests cannot all pass the quota. */
  function createWithinQuota(user: User, game: { title: string; template?: string; remixOf?: string }): Promise<Game> {
    return withLock(`owner:${user.id}`, async () => {
      if ((await store.listGames({ ownerId: user.id })).length >= o.maxGamesPerUser) {
        throw new HttpError(429, 'You have reached the game limit');
      }
      return store.createGame({ ownerId: user.id, ...game });
    });
  }
  /** Version notes as they are told. Older ones name a starter by its folder or a game by its id; the files stay as they are. */
  async function told<V extends { note: string }>(game: Game, user: User, versions: V[]): Promise<V[]> {
    const starter = /^Started from ([a-z0-9-]+)$/;
    const starters = versions.some((v) => starter.test(v.note)) ? await store.listTemplates() : [];
    const byId = game.remixOf ? `Remixed from ${game.remixOf}` : undefined;
    const source = versions.some((v) => v.note === byId) ? await store.getGame(game.remixOf!) : null;
    const from = source && (source.live !== null || source.ownerId === user.id) ? source.title : 'another game';
    return versions.map((v) => {
      if (v.note === byId) return { ...v, note: `Remixed from ${from}` };
      const name = starter.exec(v.note)?.[1];
      const title = name && starters.find((t) => t.name === name)?.title;
      return title ? { ...v, note: `Started from ${title}` } : v;
    });
  }
  /** Whether free wishes can be made right now. Never on somebody's own Claude account: that is for them alone. */
  const poolOpen = async () => !!o.ledger.poolSpender('') && !['claude-cli', 'off'].includes(await o.wisher.mode());
  /** Lets somebody wish or not, and says who pays. Whoever is not named in GENIE_WISHERS has the pool and nothing else: a
   *  game's own budget can hold test credits, which anybody can add. Where everybody may wish, the pool goes first for games
   *  without a budget, and the site pays, as it would without a pool, whenever the pool cannot. */
  async function mayWish(req: IncomingMessage, user: User, game: Game | null, wish = false): Promise<Payer | undefined> {
    if (onOwnPlan(user.id)) {
      if (byKey.has(req)) throw new HttpError(403, 'Personal subscription wishes require direct sign-in; delegated keys cannot use this plan');
      if (game && game.ownerId !== user.id) throw new HttpError(403, 'Personal subscription wishes are for your own games');
      await assertMayWish(user.id, o);
      return undefined;
    }
    const free = o.ledger.poolSpender(user.id);
    if (free && o.wishers && !o.wishers.has(user.id) && await poolOpen()) {
      if (!await hasVerifiedLogin(user.id,o.auth)) throw new HttpError(403, 'Sign in with Google, email or a wallet to make free wishes');
      if (byKey.has(req)) throw new HttpError(403, 'Free wishes are made in the studio, not with a key');
      if (game && game.ownerId !== user.id) throw new HttpError(403, 'Free wishes are for your own games');
      return { ...free, pool: true };
    }
    // A guest gets a wish or so before signing in. Plans, pictures, models and roadmaps still need a login.
    const guest = wish && o.requireLoginToWish && o.guestWishes > 0 && !await hasVerifiedLogin(user.id, o.auth);
    await assertMayWish(user.id, guest ? { ...o, requireLoginToWish: false } : o);
    if (guest) await guestWish(user.id, clientIp(req, o.trustProxy), o.guestWishes); // counted when it starts
    const pays = game ? payer(req, game, user) : undefined;
    // the site's own limits hold here, so the pool needs none for each person
    if (free && !o.wishers && game?.ownerId === user.id && !byKey.has(req) && !o.ledger.view(game.id).on && o.ledger.poolReady() && await poolOpen()) return { ...free, day: Infinity, pool: true };
    return pays;
  }

  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = req.method === 'HEAD' ? 'GET' : req.method ?? 'GET';
    const parts = url.pathname.split('/').slice(2); // after "api"
    const [head = '', arg, sub] = parts;

    const ip = clientIp(req, o.trustProxy);
    if (method === 'GET') {
      if (!reads(ip)) throw new HttpError(429, 'Slow down');
    } else {
      const origin = req.headers.origin;
      const leaving = method === 'POST' && url.pathname === '/api/move/code' && o.oldOrigins.includes(origin ?? '');
      if (origin !== undefined && !leaving && !o.allowedOrigins.has(origin)) throw new HttpError(403, 'Cross-origin request refused');
      if (!writes(ip)) throw new HttpError(429, 'Slow down');
    }
    const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (keys.isKey(token)) byKey.set(req, await keys.useKey(token, method, parts));
    const is = (m: string, pattern: string) => {
      const want = pattern.split('/');
      return method === m && want.length === parts.length && want.every((w, i) => w === ':' || w === parts[i]);
    };

    if (is('POST', 'public-data')) {
      // Only the trusted parent can use the bridge. The opaque game frame has
      // no connect-src path or CORS grant to this API, and cannot use keys.
      if (byKey.has(req)) throw new HttpError(403, 'A key cannot request public data');
      if (req.headers.origin !== undefined && req.headers.origin !== o.appOrigin)
        throw new HttpError(403, 'Cross-origin request refused');
      const user=viewer(req), body=await readBody(req,2048);
      if (Object.keys(body).some(k=>!['game','version','source','params','playKey'].includes(k)) ||
          typeof body.game!=='string' || body.game.length>64 ||
          !Object.hasOwn(body,'source') || !Object.hasOwn(body,'params') ||
          (body.playKey!==undefined && (typeof body.playKey!=='string'||body.playKey.length>512)))
        throw new HttpError(400,'Invalid public data request');
      const v=body.version;
      if (v!=='draft' && v!=='live' && !(typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=999999999))
        throw new HttpError(400,'Invalid game version');
      const game=await visible(body.game,user);
      const n=await store.resolveVersion(game,v as 'draft'|'live'|number);
      if (n===null) throw new HttpError(404,'No such version');
      const member=!!user&&(game.ownerId===user.id||!!builders.memberOf(game.id,user.id));
      if (v==='draft'||n!==game.live) {
        if (!member) throw new HttpError(404,'No such version');
      } else if ((await tokens.settings(game.id))?.door) {
        const key=typeof body.playKey==='string'?body.playKey:null;
        if (!o.auth.checkPlayPass(game.id,key)&&!o.auth.checkDraftKey(game.id,key))
          throw new HttpError(403,'Open this game before requesting data');
      }
      const controller=new AbortController();
      const cancel=()=>controller.abort();
      res.once('close',cancel);
      if (res.destroyed) controller.abort();
      try {
        const result=await o.publicData.get({source:body.source,params:body.params,ip,game:game.id,user:user?.id??null,signal:controller.signal});
        if (!res.destroyed) return sendJson(res,200,result);
      } finally {res.off('close',cancel);}
      return;
    }

    if (head === 'social') {
      // Social actions require a real in-person session, not an API key.
      if (byKey.has(req)) throw new HttpError(403, 'A key cannot do this');
      const decoded = parts.slice(1).map(segment => {
        let value: string;
        try {value=decodeURIComponent(segment);} catch {throw new HttpError(400,'Invalid path');}
        if (!value || value.length>256 || /[\/\\\p{Cc}]/u.test(value)) throw new HttpError(400,'Invalid path');
        return value;
      });
      const result=await o.social.handle(decoded[0] ?? '',{method,parts:decoded.slice(1),query:url.searchParams,user:viewer(req),body:()=>readBody(req,16*1024)});
      return sendJson(res,result.status??200,result.body);
    }

    if (is('GET', 'config')) {
      const user = byKey.get(req)?.user ?? o.auth.verifyToken(token); // a session that ran out must not stop the page from starting
      return sendJson(res, 200, { appOrigin: o.appOrigin, oldOrigins: o.oldOrigins, gameOrigin: o.gameOrigin, privyAppId: o.auth.privyAppId, genie: await genieFor(user, byKey.has(req)), networks: o.chain.networks, ...(process.env.GENIE_WEB_SEARCH_ENABLED==='1'&&process.env.BRAVE_SEARCH_API_KEY?.trim()?{webResearch:true}:{}) });
    }
    if (is('GET', 'pool')) {
      if (!o.ledger.poolSpender('')) return sendJson(res, 200, null);
      const user = o.auth.verifyToken(token), { open, ...pool } = o.ledger.poolView();
      return sendJson(res, 200, { ...pool, all: !o.wishers, open: open && await poolOpen(), mine: user ? o.ledger.usedBy(o.ledger.poolSpender(user.id)!.id) : null, coin: await o.launcher.mainCoin(), wallet: await o.launcher.poolWallet() });
    }
    if (is('POST', 'guest')) {
      if (!guests(ip)) throw new HttpError(429, 'Slow down');
      return sendJson(res, 200, o.auth.issueGuest((await readBody(req)).name));
    }
    if (is('POST', 'move/code')) { // for this account only, to carry it from an old address to the new one
      const user = o.auth.verifyToken(token); // not an API key
      if (!user) throw new HttpError(401, 'Sign in first');
      return sendJson(res, 200, { code: o.auth.moveCode(user) });
    }
    if (is('POST', 'move')) {
      if (!guests(ip)) throw new HttpError(429, 'Slow down');
      const user = o.auth.useMoveCode((await readBody(req)).code);
      if (!user) throw new HttpError(403, 'This link was used already or is too old. Ask for a new one.');
      return sendJson(res, 200, o.auth.issue(user));
    }
    for (const [name, file, type] of [['docs', 'engine/API.md', 'text/markdown'], ['sdk', 'sdk/genie.mjs', 'text/javascript']] as const) {
      if (is('GET', name) && await sendFile(res, path.join(ROOT, file), { ...APP_HEADERS, 'Cache-Control': 'no-cache', 'Content-Type': `${type}; charset=utf-8` })) return;
    }
    if (head === 'keys') {
      const user = signedIn(req);
      if (is('GET', 'keys')) return sendJson(res, 200, (await keys.listKeys(user.id)).map((k) => ({ ...k, usedToday: o.ledger.usedBy(`key:${k.id}`) })));
      if (is('POST', 'keys')) { const body = await readBody(req); return sendJson(res, 201, await keys.makeKey(user, body.name, body.scopes, body.dayLimit)); }
      if (is('DELETE', 'keys/:')) { await keys.removeKey(user.id, arg!); return sendJson(res, 200, {}); }
    }
    if (head === 'email' && o.auth.privyAppId) {
      const user = viewer(req);
      if (byKey.has(req)) throw new HttpError(403, 'A key cannot do this');
      if (is('GET', 'email')) return sendJson(res, 200, { linked: o.auth.hasEmail(signedIn(req).id) });
      if (is('POST', 'email')) {
        if (!guests(ip)) throw new HttpError(429, 'Slow down');
        return sendJson(res, 200, { user: await o.auth.useEmail((await readBody(req)).token, user) });
      }
    }
    if (head === 'wallets') {
      const user = viewer(req);
      if (is('POST', 'wallets/ask')) return sendJson(res, 200, wallets.challenge(o.appOrigin, (await readBody(req)).address, user));
      if (is('POST', 'wallets/prove')) {
        if (!guests(ip)) throw new HttpError(429, 'Slow down');
        const body = await readBody(req);
        const owner = await wallets.prove(body.nonce, body.signature, user);
        return sendJson(res, 200, user ? { user } : o.auth.issue(owner));
      }
      const me = signedIn(req);
      if (is('GET', 'wallets')) return sendJson(res, 200, await wallets.walletsOf(me.id));
      if (is('DELETE', 'wallets/:')) { await wallets.unlink(me.id, arg!); return sendJson(res, 200, {}); }
    }
    if (head === 'chain') {
      const me = signedIn(req);
      if (!chainCalls(ip)) throw new HttpError(429, 'Slow down');
      if (is('GET', 'chain/:/holdings/:')) return sendJson(res, 200, await o.chain.holdings(arg, parts[3]));
      if (is('GET', 'chain/:/status/:')) return sendJson(res, 200, await o.chain.status(arg, parts[3], url.searchParams.get('last')));
      if (is('POST', 'chain/:/prepare')) {
        const w = await readBody(req);
        if (!['send', 'session', 'end', 'spend', 'burn', 'create'].includes(w.do as string)) throw new HttpError(400, 'Unknown request');
        return sendJson(res, 200, await o.chain.prepare(arg, me.id, w as unknown as Intent));
      }
      if (is('POST', 'chain/:/send')) return sendJson(res, 200, await o.chain.send(arg, (await readBody(req)).tx));
      throw new HttpError(404, 'Not found');
    }
    if (is('GET', 'addons')) return sendJson(res, 200, (await library(signedIn(req).id)).map(({ name, title }) => ({ name, title })));
    if (is('POST', 'addons')) {
      const { user, game } = await owned(req, String((await readBody(req)).game ?? ''));
      const code = await store.readCode(game.id, game.draft);
      if (!findAddons(code).length) throw new HttpError(400, 'That game has no add-ons in it');
      return sendJson(res, 200, { kept: await o.wisher.keepAddons(user, code) });
    }
    if (head === 'packs') {
      const user = viewer(req);
      if (is('GET', 'packs')) {
        const mine = url.searchParams.get('mine') === '1';
        const list = await packs.listPacks({ q: (url.searchParams.get('q') ?? '').slice(0, 100), ...(mine ? { ownerId: signedIn(req).id } : {}) });
        return sendJson(res, 200, list.map((p) => packs.publicPack(p, user)));
      }
      if (is('GET', 'packs/:')) return sendJson(res, 200, packs.publicPack(await packs.findPack(arg!), user, true));
      const me = signedIn(req);
      if (is('POST', 'packs')) return sendJson(res, 201, packs.publicPack(await packs.makePack(me, await readBody(req)), me));
      if (is('PUT', 'packs/:')) return sendJson(res, 200, packs.publicPack(await packs.changePack(me, arg!, await readBody(req)), me));
      if (is('DELETE', 'packs/:')) { await packs.removePack(me, arg!); return sendJson(res, 200, {}); }
      if (is('POST', 'packs/:/get')) {
        const { game: gid, seen } = await readBody(req);
        const game = gid === undefined ? null : (await owned(req, String(gid))).game;
        if (game && o.wisher.isRunning(game.id)) throw new HttpError(409, 'Wait for the genie to finish');
        const { pack, version } = await packs.getPack(me, arg!, game, seen);
        return sendJson(res, 200, { pack: packs.publicPack(pack, me), version });
      }
      throw new HttpError(404, 'Not found');
    }
    if (head === 'assets') {
      const user = signedIn(req);
      if (is('GET', 'assets')) return sendJson(res, 200, { assets: await assets.listAssets(user.id), jobs: o.maker.list(user.id), can: await o.maker.can(byKey.has(req) ? undefined : user.id), offers });
      if (is('POST', 'assets')) {
        const a = await assets.addAsset(user.id, url.searchParams.get('name'), await readBytes(req, assets.MAX_BYTES));
        o.maker.photo(a);
        return sendJson(res, 200, a);
      }
      if (is('POST', 'assets/make')) {
        const body = await readBody(req, 256 * 1024); // the Forge sends a model's description along
        const game = body.game === undefined ? null : (await owned(req, String(body.game))).game;
        const by = await mayWish(req, user, game);
        const small = ['picture', 'effect', 'sculpt', 'adjust', 'motion'].includes(String(body.kind)); // the genie's own work, in the Forge too
        if (by?.pool && (small || o.wishers)) {
          if (!small && body.quote !== true) throw new HttpError(403, 'Free wishes pay for the genie, pictures and sound effects only');
          return sendJson(res, 200, await o.maker.start(user, ip, body, (kind, what, price) => o.ledger.hold(POOL, kind, what, price, by)));
        }
        return sendJson(res, 200, await o.maker.start(user, ip, body, game ? (kind, what, price) => o.ledger.hold(game.id, kind, what, price) : undefined));
      }
      if (is('PATCH', 'assets/:')) { await assets.renameAsset(user.id, arg!, (await readBody(req)).name); return sendJson(res, 200, {}); }
      if (is('DELETE', 'assets/:')) { await assets.removeAsset(user.id, arg!); return sendJson(res, 200, {}); }
      throw new HttpError(404, 'Not found');
    }
    if (is('GET', 'metrics')) {
      // the developer's own machine, or a server that asks for it: never public by default
      if (process.env.GENIE_METRICS !== '1' && (await o.wisher.mode()) !== 'claude-cli') throw new HttpError(404, 'Not found');
      return sendJson(res, 200, await metrics.summary());
    }
    if (is('GET', 'templates')) return sendJson(res, 200, await store.listTemplates());
    if (is('GET', 'genre-mods')) return sendJson(res, 200, publicGenreCatalog());

    if (head === 'me') {
      const user = signedIn(req);
      /** The games their achievements came from, so far as this person may see them. */
      const earnedIn = async (p: players.Profile) => {
        const games: Record<string, { title: string; slug?: string; live: boolean }> = {};
        await Promise.all(Object.keys(p.achievements).slice(0, 200).map(async (id) => {
          const game = await store.getGame(id).catch(() => null); // one that cannot be read is left out
          if (!game || (game.live === null && game.ownerId !== user.id)) return;
          games[id] = { title: game.title, ...(game.slug ? { slug: game.slug } : {}), live: game.live !== null };
        }));
        return games;
      };
      const mine = async (p: players.Profile) => ({
        ...p,
        games: await earnedIn(p),
        friends: await Promise.all(p.friends.filter(id=>!o.social.blocked(user.id,id)).map(async (id) => {
          // Legacy friend codes are personal bookmarks, not approval to reveal
          // someone's unpublished game progress. Only opted-in listed awards.
          const f = await players.findProfile(id);
          let achievements=0;
          if(f&&o.social.canShowAchievements(id)){
            const ids=Object.keys(f.achievements??{});
            const listed=await Promise.all(ids.map(gid=>store.getGame(gid)));
            for(let n=0;n<ids.length;n++)if(listed[n]?.live!=null&&!listed[n]?.unlisted)achievements+=Object.keys(f.achievements[ids[n]!]??{}).length;
          }
          return { id, name: f?.name ?? 'Gone', achievements };
        })),
      });
      if (is('GET', 'me')) return sendJson(res, 200, await mine(await players.myProfile(user)));
      if (is('GET', 'me/earnings')) return sendJson(res, 200, await packs.earnings(user.id));
      if (is('PUT', 'me')) return sendJson(res, 200, await mine(await players.setAvatar(user, (await readBody(req)).avatar)));
      if (is('POST', 'me/friends')) {
        const body = await readBody(req);
        const target=String(body.id??'').trim();
        if(body.remove!==true&&o.social.blocked(user.id,target))throw new HttpError(404,'No player with that code');
        return sendJson(res, 200, await mine(await players.setFriend(user, target, body.remove !== true)));
      }
    }
    if (head === 'games' && (sub === 'save' || sub === 'achievements')) {
      const user = signedIn(req);
      const gid = arg ?? '';
      await visible(gid, user);
      if (is('GET', 'games/:/save')) return sendJson(res, 200, { data: await players.getSave(gid, user.id) });
      if (is('PUT', 'games/:/save')) {
        await players.setSave(gid, user.id, (await readBody(req)).data);
        return sendJson(res, 200, {});
      }
      if (is('POST', 'games/:/achievements')) {
        const body = await readBody(req);
        await players.award(user, gid, String(body.id ?? ''), store.cleanText(body.title, 60));
        return sendJson(res, 200, {});
      }
    }

    // before anything about who may see the game: these addresses are written into the token
    if (is('GET', 'games/:/coin.json') || is('GET', 'games/:/coin.png')) {
      const open = { ...APP_HEADERS, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' };
      if (sub === 'coin.json') {
        const card = await o.launcher.card(arg ?? '', Number(url.searchParams.get('v') ?? 1));
        res.writeHead(200, { ...open, 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(card));
        return;
      }
      if (await sendFile(res, coinPicture(arg ?? ''), open) || await sendFile(res, store.coverFile(arg ?? ''), open)) return;
      throw new HttpError(404, 'No picture yet');
    }

    if (head === 'games' && sub === 'launch') {
      const user = viewer(req);
      const game = await visible(arg ?? '', user);
      if (!chainCalls(ip)) throw new HttpError(429, 'Slow down');
      if (is('GET', 'games/:/launch')) return sendJson(res, 200, await o.launcher.view(game.id, user?.id === game.ownerId && !byKey.has(req)));
      // open to everybody who can see the game, its door or not: buying the token is how one gets in
      if (is('POST', 'games/:/launch/trade')) { signedIn(req); return sendJson(res, 200, await o.launcher.trade(game.id, await readBody(req))); }
      const me = signedIn(req);
      await owned(req, game.id);
      if (is('POST', 'games/:/launch')) return sendJson(res, 200, await o.launcher.prepare(me, game.id, await readBody(req)));
      if (is('POST', 'games/:/launch/send')) { await o.launcher.send(game.id, (await readBody(req)).tx); return sendJson(res, 200, {}); }
      if (is('POST', 'games/:/launch/collect')) return sendJson(res, 200, await o.launcher.collect(game.id));
    }

    if (head === 'games' && sub === 'token') {
      const user = viewer(req);
      const game = await visible(arg ?? '', user);
      if (!chainCalls(ip)) throw new HttpError(429, 'Slow down');
      if (is('GET', 'games/:/token')) return sendJson(res, 200, await tokens.view(o.chain, game, user));
      if (is('GET', 'games/:/token/pass')) {
        const closed = await tokens.closedTo(o.chain, game, user);
        return sendJson(res, 200, closed ? { closed } : { key: (await tokens.settings(game.id))?.door ? o.auth.playPass(game.id) : null });
      }
      const me = signedIn(req);
      if (is('GET', 'games/:/token/owner') || is('PUT', 'games/:/token') || is('DELETE', 'games/:/token')) {
        await owned(req, game.id);
        if (method === 'PUT') await tokens.saveSettings(o.chain, me, game.id, await readBody(req));
        if (method === 'DELETE') await tokens.removeSettings(game.id);
        return sendJson(res, 200, { settings: await tokens.settings(game.id), rewardKey: (await tokens.rewardKey(game.id)).address, totals: await tokens.totals(game.id) });
      }
      const closed = await tokens.closedTo(o.chain, game, me);
      if (closed) throw new HttpError(403, closed);
      if (is('POST', 'games/:/token/buy')) { const b = await readBody(req); return sendJson(res, 200, await tokens.order(o.chain, game.id, me, b.item, b.from)); }
      if (is('POST', 'games/:/token/claim')) { const b = await readBody(req); return sendJson(res, 200, await tokens.claim(o.chain, game, me, b.reward, b.to)); }
      if (is('POST', 'games/:/token/use')) { await tokens.use(game.id, me, (await readBody(req)).item); return sendJson(res, 200, {}); }
      if (is('POST', 'games/:/token/orders/:')) return sendJson(res, 200, await tokens.pay(o.chain, game.id, me, parts[4]!, (await readBody(req)).tx));
      if (is('GET', 'games/:/token/orders/:')) return sendJson(res, 200, await tokens.finish(o.chain, game.id, me.id, parts[4]!));
      throw new HttpError(404, 'Not found');
    }

    if (head === 'games' && sub === 'budget') {
      const { game } = await owned(req, arg ?? '');
      if (parts[3] === 'deposit' && !chainCalls(ip)) throw new HttpError(429, 'Slow down');
      if (is('POST', 'games/:/budget/deposit')) return sendJson(res, 200, await o.funding.prepare(signedIn(req).id, game.id, await readBody(req)));
      if (is('POST', 'games/:/budget/deposit/:')) return sendJson(res, 200, await o.funding.send(game.id, parts[4]!, (await readBody(req)).tx));
      if (is('GET', 'games/:/budget/deposit/:')) return sendJson(res, 200, await o.funding.status(game.id, parts[4]!));
      if (is('GET', 'games/:/budget/csv')) {
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="budget.csv"', 'Cache-Control': 'no-store', ...APP_HEADERS });
        return void res.end(o.ledger.csv(game.id));
      }
      if (is('PUT', 'games/:/budget')) { o.ledger.setRules(game.id, await readBody(req)); await builders.touch(game.id); }
      else if (is('POST', 'games/:/budget/credits')) { const b = await readBody(req); o.ledger.credit(game.id, b.amount, b.ref); }
      else if (!is('GET', 'games/:/budget')) throw new HttpError(404, 'Not found');
      // what landed since the page was last open; a slow network does not hold up the page
      await Promise.race([o.funding.settleAll(game.id), new Promise((r) => setTimeout(r, 3000))]);
      return sendJson(res, 200, { ...o.ledger.view(game.id), offers, usdc: await o.funding.networks() });
    }

    if (head === 'games' && sub === 'studio') {
      // Private owner workflow: building membership and scoped API keys do not
      // confer permission to read the project brief or approve background work.
      if (byKey.has(req)) throw new HttpError(403, 'Keys cannot do that');
      const { user, game } = await owned(req, arg ?? '');
      if (is('GET', 'games/:/studio/brief')) return sendJson(res, 200, await readStudioBrief(game.id, user.id));
      if (is('PUT', 'games/:/studio/brief')) return sendJson(res, 200, await saveStudioBrief(game.id, user.id, await readBody(req, 16 * 1024)));
      if (is('GET', 'games/:/studio/roadmap')) return sendJson(res, 200, await o.roadmaps.list(game.id, user.id));
      // Creating a draft is free and cannot approve it or start a model call.
      if (is('POST', 'games/:/studio/roadmap')) return sendJson(res, 201, await o.roadmaps.create(game.id, user.id, await readBody(req)));
      if (is('POST', 'games/:/studio/roadmap/:/action')) {
        const body = await readBody(req, 4 * 1024);
        const { action, revision } = body;
        if (Object.keys(body).length !== 2 || typeof action !== 'string' ||
            !['approve', 'advance', 'pause', 'resume', 'cancel'].includes(action) ||
            typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
          throw new HttpError(400, 'A valid roadmap action and revision are required');
        }
        if (action === 'approve' || action === 'advance' || action === 'resume') {
          // Roadmaps are strictly owner-funded; never dispatch through the free pool.
          await assertMayWish(user.id, o);
          // Never let a request body choose the address used by the daily and
          // concurrency limits. Scheduled jobs later reuse this trusted address.
          if (!isIP(ip)) throw new HttpError(400, 'A verified network address is required');
        }
        // A creator must always be able to pause/cancel, even if their account
        // has since become ineligible to spend or the provider is unavailable.
        return sendJson(res, 200, await o.roadmaps.action(game.id, user.id, parts[4]!, revision, action as StudioRoadmapAction, ip));
      }
      throw new HttpError(404, 'Not found');
    }

    if (head === 'games' && sub === 'builders') {
      const gid = arg ?? '';
      // before anything that would tell a stranger whether the game exists
      if (is('POST', 'games/:/builders')) {
        const user = signedIn(req);
        await builders.join(await store.getGame(gid), user, (await readBody(req)).invite);
        return sendJson(res, 200, {});
      }
      if (is('POST', 'games/:/builders/invite')) { const { user, game } = await owned(req, gid); return sendJson(res, 200, await builders.invite(game, user)); }
      if (is('DELETE', 'games/:/builders/invite')) { await builders.closeInvite((await owned(req, gid)).game.id); return sendJson(res, 200, {}); }
      if (is('GET', 'games/:/builders')) {
        // asked by every studio page to learn whether the visitor builds here, so "no" is an answer and not an error
        const user = signedIn(req);
        const game = await visible(gid, user);
        if (game.ownerId !== user.id && (byKey.has(req) || !builders.memberOf(game.id, user.id))) return sendJson(res, 200, { me: null });
        const { room, ...team } = builders.view(game, user);
        return sendJson(res, 200, { ...team, wishes: wishes(game, user), room: o.live ? room : null });
      }
      if (is('PUT', 'games/:/builders')) { const { game } = await owned(req, gid); await builders.setWishLimit(game.id, (await readBody(req)).wishLimit); return sendJson(res, 200, {}); }
      const { game, member } = await building(req, gid);
      if (is('DELETE', 'games/:/builders/:')) {
        if (member !== undefined && member !== parts[3]) throw new HttpError(403, 'Only the owner can do that');
        o.wisher.dismiss(game.id, await builders.remove(game.id, parts[3]!));
        return sendJson(res, 200, {});
      }
      // What changed since version `from`: asked every few seconds, so it says little when nothing did.
      if (is('GET', 'games/:/builders/news')) {
        const from = Number(url.searchParams.get('from'));
        const news = { draft: game.draft, live: game.live, busy: o.wisher.isRunning(game.id), rev: builders.rev(game.id) };
        if (from === game.draft || !Number.isSafeInteger(from) || from < 1) return sendJson(res, 200, news);
        const [old, code, versions] = await Promise.all([store.readCode(game.id, from), store.readCode(game.id, game.draft), store.listVersions(game.id)]);
        return sendJson(res, 200, {
          ...news, by: versions.find((v) => v.n === game.draft)?.by ?? builders.ownerName(game.id), layout: readLayout(code), tweaks: readTweaks(code),
          sameCode: bare(old) === bare(code),
        });
      }
      throw new HttpError(404, 'Not found');
    }

    if (is('GET', 'play/:')) {
      const found = await store.findSlug(arg ?? '');
      if (!found) throw new HttpError(404, 'No such game');
      return sendJson(res, 200, (await creators.credit([await visible(found.id, viewer(req))]))[0]);
    }

    if (head === 'games') {
      if (is('GET', 'games')) {
        if (url.searchParams.get('deleted') === '1') { // the visitor's own, never a builder's or anyone else's
          const user = signedIn(req);
          if (byKey.has(req)) throw new HttpError(403, 'A key cannot do this');
          return sendJson(res, 200, await store.listDeleted(user.id));
        }
        if (url.searchParams.get('mine') === '1') {
          return sendJson(res, 200, await problems.mark(await store.listGames({ ownerId: signedIn(req).id })));
        }
        if (url.searchParams.get('building') === '1') {
          const games = await Promise.all(builders.builds(signedIn(req).id).map((id) => store.getGame(id)));
          return sendJson(res, 200, games.filter((g) => g !== null));
        }
        // who is in the published version of a game whose rooms are open, counted now and stored nowhere
        const playing = new Map<string, number>();
        for (const [id, versions] of o.rooms.playing()) {
          const game = await store.getGame(id);
          const n = game?.live != null && hostingOf(game).access === 'open' ? versions[game.live] : undefined;
          if (n) playing.set(id, n);
        }
        const q = (url.searchParams.get('q') ?? '').slice(0, 100);
        // a search for words also looks at makers' public names, only of games it could find
        const makers = q.trim() ? await creators.names((await store.listGames({ published: true })).filter((g) => !g.unlisted).map((g) => g.ownerId)) : undefined;
        const list = await store.discover(q, url.searchParams.get('sort') ?? 'new', parseDiscoveryFilters(url.searchParams), playing, makers);
        return sendJson(res, 200, await creators.credit(list.map((g) => playing.has(g.id) ? { ...g, playing: playing.get(g.id) } : g)));
      }
      if (is('POST', 'games')) {
        const user = signedIn(req);
        const body = await readBody(req);
        if (body.template !== undefined && typeof body.template !== 'string') throw new HttpError(400, 'Unknown template');
        return sendJson(res, 201, await createWithinQuota(user, {
          title: store.cleanText(body.title, 80), template: body.template as string | undefined,
        }));
      }
      const gid = arg ?? '';
      if (is('GET', 'games/:')) return sendJson(res, 200, (await creators.credit([await visible(gid, viewer(req))]))[0]);
      if (is('GET', 'games/:/multiplayer')) {
        const game = await visible(gid, viewer(req));
        const now = o.rooms.snapshot(game.id, game.live);
        const owner = viewer(req)?.id === game.ownerId;
        return sendJson(res, 200, {
          manifest: manifest(game), rooms: hostingOf(game).access === 'open' ? now.rooms : [], online: now.online,
          owner: owner ? { watching: now.watching, privateRooms: now.privateRooms, privatePlayers: now.privatePlayers, ...now.stats } : null,
        });
      }
      if (is('PUT', 'games/:/multiplayer')) {
        const { game } = await owned(req, gid);
        await store.setHosting(game.id, cleanHosting(await readBody(req)));
        return sendJson(res, 200, manifest((await store.getGame(game.id))!));
      }
      if (is('GET', 'games/:/references')) {
        if (byKey.has(req)) throw new HttpError(403, 'Keys cannot read project references');
        const { game,user } = await building(req, gid);
        if(!referenceReads(user.id)||!referenceNetworks(networkOf(ip)))throw new HttpError(429,'Too many reference requests. Try again shortly.');
        const index = await store.gameReferences(game.id, game.draft);
        // Recheck after the asynchronous read; a removed builder must not receive the snapshot.
        const current = await building(req, gid);
        if (current.game.draft !== index.version) throw new HttpError(409, 'The draft changed. Refresh its references.');
        return sendJson(res, 200, index);
      }
      if (is('GET', 'games/:/code')) {
        const { game } = await building(req, gid);
        return sendJson(res, 200, { version: game.draft, code: await store.readCode(game.id, game.draft) });
      }
      if (is('PUT', 'games/:/code')) {
        const { game, by } = await building(req, gid);
        const { code, base } = await readBody(req, store.MAX_CODE_BYTES * 2 + 1024); // JSON escapes make it longer
        if (typeof code !== 'string' || !Number.isSafeInteger(base)) throw new HttpError(400, 'code and base are required');
        if (o.wisher.isRunning(game.id)) throw new HttpError(409, 'Wait for the genie to finish');
        if (Buffer.byteLength(code) > store.MAX_CODE_BYTES) throw new HttpError(400, 'Game code is too large');
        checkSyntax(code);
        return sendJson(res, 200, { version: await store.saveVersion(game.id, code, 'Edited by hand', undefined, base as number, by) });
      }
      if (is('PUT', 'games/:/settings')) {
        const { game, by } = await building(req, gid);
        const { tweaks } = await readBody(req);
        if (o.wisher.isRunning(game.id)) throw new HttpError(409, 'Wait for the genie to finish');
        const code = await store.readCode(game.id, game.draft);
        const next = cleanTweaks({ ...readTweaks(code), ...cleanTweaks(tweaks) });
        const version = await store.saveVersion(game.id, writeTweaks(code, next), 'Settings changed', undefined, game.draft, by);
        return sendJson(res, 200, { version, tweaks: next });
      }
      if (is('GET', 'games/:/shares')) {
        const { game } = await owned(req, gid);
        const { parts, notForSale } = await packs.shares(game);
        return sendJson(res, 200, { parts: parts.map(({ name, why, percent }) => ({ name, why, percent })), notForSale });
      }
      if (is('GET', 'games/:/files')) {
        const { game } = await owned(req, gid);
        return sendJson(res, 200, { url: await o.gamesRepo?.link(game.id) ?? null });
      }
      if (is('GET', 'games/:/layout')) {
        const { game } = await building(req, gid);
        return sendJson(res, 200, { version: game.draft, layout: readLayout(await store.readCode(game.id, game.draft)) });
      }
      if (is('PUT', 'games/:/layout')) {
        const { game, by } = await building(req, gid);
        const { layout, base } = await readBody(req, store.MAX_CODE_BYTES);
        if (!Number.isSafeInteger(base)) throw new HttpError(400, 'base is required');
        if (o.wisher.isRunning(game.id)) throw new HttpError(409, 'Wait for the genie to finish');
        return sendJson(res, 200, await saveLayout(game.id, layout, base as number, by));
      }
      if (is('DELETE', 'games/:')) {
        const { game } = await owned(req, gid);
        if (o.wisher.isRunning(game.id)) throw new HttpError(409, 'Wait for the genie to finish');
        await store.deleteGame(game.id);
        return sendJson(res, 200, {});
      }
      if (is('POST', 'games/:/restore')) return sendJson(res, 200, await store.restoreGame(gid, signedIn(req).id));
      if (is('PATCH', 'games/:')) {
        const { game } = await owned(req, gid);
        await store.setDetails(game.id, await readBody(req));
        return sendJson(res, 200, await store.getGame(game.id));
      }
      if (is('GET', 'games/:/cover')) {
        const game = await visible(gid, null); // an <img> sends no token, so published games only
        if (game.picture && await sendFile(res, store.pictureFile(game.id, game.picture), { ...APP_HEADERS, 'Cache-Control': 'public, max-age=3600' })) return;
        if (game.cover && await sendFile(res, store.coverFile(game.id), { ...APP_HEADERS, 'Cache-Control': 'public, max-age=3600' })) return;
        throw new HttpError(404, 'No cover yet');
      }
      if (is('PUT', 'games/:/cover')) {
        const { game } = await owned(req, gid);
        const bytes = await readBytes(req, MAX_PICTURE);
        const { kind, ext } = assets.inspectFile(bytes);
        if (kind !== 'picture') throw new HttpError(400, 'Use a PNG, JPEG or WebP picture');
        return sendJson(res, 200, await store.setPicture(game.id, { bytes, ext }));
      }
      if (is('DELETE', 'games/:/cover')) return sendJson(res, 200, await store.setPicture((await owned(req, gid)).game.id, null));
      if (is('GET', 'games/:/like')) {
        const user = signedIn(req);
        return sendJson(res, 200, { liked: await store.hasLiked((await visible(gid, user)).id, user.id) });
      }
      if (is('POST', 'games/:/like')) {
        const user = signedIn(req);
        const game = await visible(gid, user);
        if (game.live === null) throw new HttpError(400, 'That game is not published');
        const on = (await readBody(req)).on !== false;
        const before=await store.hasLiked(game.id,user.id);
        const likes=await store.like(game.id,user.id,on);
        if(on&&!before&&!game.unlisted&&!byKey.has(req))o.social.recordActivity(game.id,user.id,'like');
        return sendJson(res, 200, { liked: on, likes });
      }
      if (is('POST', 'games/:/played')) {
        const game = await visible(gid, viewer(req));
        if (game.live !== null && plays(`${ip} ${game.id}`)) await store.countPlay(game.id);
        return sendJson(res, 200, {});
      }
      // What broke for players. Anyone who can see the game may report; only its builders may read.
      if (is('POST', 'games/:/problems')) {
        const game = await visible(gid, viewer(req));
        const body = await readBody(req, 4096);
        const message = problems.cleanMessage(body.message);
        if (game.live !== null && body.version === game.live && message && reported(`${ip} ${game.id}`) && reportedInAll('')) await problems.note(game.id, game.live, message);
        return sendJson(res, 200, {});
      }
      if (is('GET', 'games/:/problems')) {
        const { game, user } = await building(req, gid);
        const list = game.live === null ? { version: null, problems: [], others: 0 } : await problems.read(game.id, game.live);
        // as the studio decides it: whether this person's words can go to the genie
        const canFix = (game.ownerId === user.id || !!wishes(game, user)?.left) && await genieFor(user) !== 'off';
        return sendJson(res, 200, { ...list, canFix });
      }
      if (is('DELETE', 'games/:/problems')) {
        await problems.clear((await building(req, gid)).game.id);
        return sendJson(res, 200, {});
      }
      if (is('POST', 'games/:/unpublish')) {
        const { game } = await owned(req, gid);
        await store.unpublish(game.id);
        return sendJson(res, 200, await store.getGame(game.id));
      }
      if (is('POST', 'games/:/remix')) {
        const user = signedIn(req);
        const source = await visible(gid, user);
        const closed = await tokens.closedTo(o.chain, source, user); // a copy would be a way around the door
        if (closed) throw new HttpError(403, closed);
        return sendJson(res, 201, await createWithinQuota(user, {
          title: `${source.title.slice(0, 72)} remix`, remixOf: source.id,
        }));
      }
      if (is('GET', 'games/:/key')) {
        const { game, member } = await building(req, gid);
        return sendJson(res, 200, { key: o.auth.draftKey(game.id, member) });
      }
      if (is('GET', 'games/:/versions')) {
        const { game, user } = await building(req, gid);
        return sendJson(res, 200, await told(game, user, await store.listVersions(game.id)));
      }
      if (is('POST', 'games/:/undo')) {
        const { game } = await building(req, gid);
        const { version } = await readBody(req);
        if (!Number.isSafeInteger(version) || (version as number) < 1) throw new HttpError(400, 'version must be a positive integer');
        if (o.wisher.isRunning(game.id)) throw new HttpError(409, 'Wait for the genie to finish');
        await store.setDraft(game.id, version as number);
        await metrics.rollback().catch(() => {});
        return sendJson(res, 200, await store.getGame(game.id));
      }
      if (is('POST', 'games/:/publish')) {
        const { game, user } = await owned(req, gid);
        const { version, verifiedDigest } = await readBody(req);
        if (version !== undefined && (!Number.isSafeInteger(version) || (version as number) < 1)) throw new HttpError(400, 'version must be a positive integer');
        const n = (version as number | undefined) ?? game.draft;
        const code = await store.readCode(game.id,n), digest = digestCode(code);
        const lostQA = await store.releaseQAFaults(game,code,n);
        if (lostQA.length) throw new HttpError(409, 'Not published. ' + lostQA[0]);
        let requireQA = false;
        try { requireQA = !!readQA(code)?.length; }
        catch (err) { throw new HttpError(409, 'Not published. ' + redactDiagnostic((err as Error).message.slice(0,600))); }
        const guard = verifiedDigest === undefined ? undefined : { base: revision(version), digest: quality.require(game.id, revision(version), verifiedDigest, requireQA) };
        if (!guard && n !== game.live) await testedForRelease(res, user, game.id, n, digest, requireQA);
        await store.publish(game.id, n, guard, requireQA && quality.qaPassed(game.id,n,digest) ? digest : undefined);
        const now = (await store.getGame(game.id))!;
        if (now.live !== null) await problems.keepOnly(now.id, now.live).catch((err) => console.error(err)); // it is published either way
        if (now.live !== null && now.cover !== now.live) void o.wisher.cover(now.id, now.live);
        return sendJson(res, 200, now);
      }
      if (is('POST', 'games/:/wish')) {
        const { user, game } = await building(req, gid);
        const pays = await mayWish(req, user, game, true);
        const body = await readBody(req);
        const text = wishText(body.text);
        return o.wisher.run(req, res, ip, user, game, text, undefined, pays, wishRequest(body, game.draft));
      }
      if (is('GET', 'games/:/runs')) {
        const { user, game } = await building(req, gid);
        return sendJson(res, 200, o.wisher.runHistory(game.id, user));
      }
      if (is('GET', 'games/:/runs/:/candidate')) {
        const { user, game } = await building(req, gid);
        const runId = parts[3];
        if (!isRunId(runId)) throw new HttpError(404, 'No such wish run');
        return sendJson(res, 200, await o.wisher.candidate(game.id, user, runId));
      }
      if (is('POST', 'games/:/runs/:/cancel')) {
        const { user, game } = await building(req, gid);
        const runId = parts[3];
        if (!isRunId(runId)) throw new HttpError(404, 'No such wish run');
        o.wisher.cancelRun(game.id, user, runId);
        return sendJson(res, 200, {});
      }
      if (is('POST', 'games/:/runs/:/resolve')) {
        const { user, game, by } = await building(req, gid);
        const runId = parts[3];
        const { apply } = await readBody(req);
        if (!isRunId(runId) || typeof apply !== 'boolean') throw new HttpError(400, 'Invalid candidate action');
        // Applying already paid-for code is a normal authorized edit, not another model call.
        return sendJson(res, 200, await o.wisher.resolveCandidate(game, user, runId, apply, by));
      }
      if (is('GET', 'games/:/quality')) {
        const { game, user } = await building(req, gid);
        const [code,versions] = await Promise.all([store.readCode(game.id, game.draft),store.listVersions(game.id)]);
        const [draft] = await told(game, user, versions.filter(v=>v.n===game.draft));
        return sendJson(res, 200, { revision: game.draft, digest: digestCode(code), note: draft?.note??'', receipts: quality.list(game.id) });
      }
      if (is('POST', 'games/:/quality-test')) {
        const { game, user } = await building(req, gid);
        const spec = testSpec(await readBody(req));
        const result = await playedByBot(res, user, game.id, spec);
        if (!result) return;
        return sendJson(res, 200, result);
        return;
      }
      if (is('GET', 'games/:/quality-version')) {
        const { game } = await building(req, gid);
        const n = revision(Number(url.searchParams.get('version')));
        const code = await store.readCode(game.id, n);
        return sendJson(res, 200, { version: n, digest: digestCode(code), code, layout: readLayout(code) });
      }
      if (is('POST', 'games/:/quality-restore')) {
        const { game, by } = await building(req, gid);
        const body = await readBody(req), n = revision(body.version), base = revision(body.base);
        if (o.wisher.isRunning(game.id)) throw new HttpError(409, 'Wait for the genie to finish');
        await store.saveVersion(game.id, await store.readCode(game.id,n), 'Restored revision '+n, undefined, base, by, n);
        return sendJson(res, 200, await store.getGame(game.id));
      }
      if (is('POST', 'games/:/playtest')) {
        const { user, game } = await building(req, gid);
        return sendJson(res, 200, await o.wisher.playtest(user, game.id));
      }
      if (is('POST', 'games/:/plan')) {
        const { user, game } = await building(req, gid);
        const pays = await mayWish(req, user, game);
        const text = wishText((await readBody(req)).text);
        return sendJson(res, 200, { steps: await o.wisher.plan(ip, user, game, text, pays) });
      }
      if (is('GET', 'games/:/wishes')) {
        const user = viewer(req);
        const game = await visible(gid, user);
        return sendJson(res, 200, (await board.listWishes(game.id))
          .filter(w => board.canSeeWish(w, user?.id ?? null, game.ownerId, o.social.blocked))
          .map(w => board.legacyWish(w, user, o.social.blocked)));
      }
      if (is('POST', 'games/:/wishes')) {
        const user = signedIn(req);
        const game = await visible(gid, user);
        const wish = await board.addWish(game.id, user, wishText((await readBody(req)).text));
        return sendJson(res, 201, board.legacyWish(wish, user, o.social.blocked));
      }
    }

    if (head === 'wishes' && (sub === 'vote' || sub === 'grant') && parts.length === 3 && method === 'POST') {
      const user = signedIn(req);
      const wish = await board.findWish(arg ?? '');
      if (!wish) throw new HttpError(404, 'No such wish');
      if (sub === 'vote') {
        await visible(wish.gameId, user);
        return sendJson(res, 200, board.legacyWish(await board.vote(wish, user, o.social.blocked), user, o.social.blocked));
      }
      const { game } = await owned(req, wish.gameId);
      const pays = await mayWish(req, user, game, true);
      return o.wisher.run(req, res, ip, user, game, wish.text, (version) => board.markGranted(wish, version), pays);
    }

    throw new HttpError(404, 'Not found');
  }

  let indexPage: { mtimeMs: number; html: string } | null = null; // read again after a rebuild

  /** The app's page with the head tags of the published game this link leads to, or null to serve it unchanged. */
  async function gamePage(pathname: string): Promise<string | null> {
    const [, kind, name] = /^\/(p|play)\/([^/]+)\/?$/.exec(pathname) ?? [];
    if (!name) return null;
    const game = kind === 'play' ? await store.findSlug(name) : isId(name) ? await store.getGame(name) : null;
    if (!game || game.live === null) return null; // a draft must look exactly like no game at all
    const file = path.join(o.webDir, 'index.html');
    const info = await stat(file).catch(() => null);
    if (!info) return null;
    if (indexPage?.mtimeMs !== info.mtimeMs) indexPage = { mtimeMs: info.mtimeMs, html: await readFile(file, 'utf8') };
    return pageHead(indexPage.html, {
      title: `${game.title} · BUIDL`,
      description: gameDescription(game.title, game.blurb, await creators.of(game.ownerId)),
      url: o.appOrigin + (game.slug ? `/play/${game.slug}` : `/p/${game.id}`),
      image: o.appOrigin + (game.cover ? `/api/games/${game.id}/cover?v=${game.cover}` : '/art/hero-pump-engine.webp'),
      noindex: game.unlisted,
    });
  }

  async function serveWeb(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    // frame-src also applies to navigations inside the game frame: it cannot leave for another site, data: or blob:.
    const privy = o.auth.privyAppId
      ? ' https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org https://challenges.cloudflare.com'
      : '';
    const headers = { ...APP_HEADERS, 'Content-Security-Policy': `frame-ancestors 'none'; frame-src ${o.gameOrigin}${privy}` };
    const file = safeJoin(o.webDir, pathname.slice(1));
    if (file && contentType(file) !== 'application/octet-stream') {
      const cache = pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      if (await sendFile(res, file, { ...headers, 'Cache-Control': cache })) return;
    }
    if (pathname.startsWith('/assets/')) throw new HttpError(404, 'Not found');
    const page = await gamePage(pathname);
    if (page !== null) {
      res.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return void res.end(req.method === 'HEAD' ? undefined : page);
    }
    if (await sendFile(res, path.join(o.webDir, 'index.html'), { ...headers, 'Cache-Control': 'no-cache' })) return;
    throw new HttpError(404, 'The web app is not built yet. Run: npm run build');
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://app.invalid');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) await route(req, res, url);
      else await serveWeb(req, res, url.pathname);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (res.headersSent) return void res.end();
      if (status === 413) res.setHeader('Connection', 'close'); // do not read the rest
      sendJson(res, status, { error: err instanceof HttpError ? err.message : 'Something went wrong' });
    }
  };
}
