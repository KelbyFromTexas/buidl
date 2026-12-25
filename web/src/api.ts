import { auth, getToken, signOut, type Config, type User } from './auth.ts';
import type { ShownGame } from './profile-words.ts';
import { sseParser, type GenieEvent } from './protocol.ts';
import type { CandidateReview, RunReceipt, WishRequest } from '../../genie/run-contract.ts';
import type { StudioBrief, StudioRoadmap, StudioRoadmapAction, StudioRoadmapDraft } from '../../genie/studio-contract.ts';
import { discoveryParams, type DiscoveryFilters, type DiscoveryMetadata } from '../../sdk/discovery.ts';

export type Game = {
  id: string;
  title: string;
  ownerId: string;
  remixOf?: string;
  remixAllowed?:boolean;
  createdAt: number;
  draft: number;
  live: number | null;
  slug?: string;
  blurb?: string;
  by?: string; // the maker's chosen name, on published games only
  discovery?: DiscoveryMetadata;
  unlisted?: boolean;
  cover?: number;
  picture?: string; // the owner's own, shown instead of the cover
  likes?: number;
  plays?: number;
  problems?: number; // on your own list: how many different problems players had in the published version
  playing?: number; // people in its public rooms when the list was asked for
  hosting?: { maxPlayers: number; access: 'open' | 'invite' };
  uses?: { pack: string; title: string; by: string; license: string; share: number }[];
};
/** A game in the trash, which its owner can bring back. */
export type DeletedGame = { id: string; title: string; deletedAt: number; published: boolean };
/** Where friends play it. */
export const playPath = (g: Pick<Game, 'id' | 'slug'>) => (g.slug ? `/play/${g.slug}` : `/p/${g.id}`);
export type Hosting = NonNullable<Game['hosting']>;
export type Multiplayer = {
  manifest: Hosting & Record<string, unknown>;
  rooms: { seat: number; players: number; reserved?: number }[];
  online: number;
  owner: null | { watching: number; privateRooms: number; privatePlayers: number; messages: number; bytes: number; peak: number; since: number };
};
export type Template = { name: string; title: string; blurb: string };
export type GenreMod = {id:string; title:string; summary:string; genre:string; version:1; defaults:Record<string,unknown>; requires:string[]; incompatible:string[]; commands:Record<string,string>};
export type GenreCatalog = {version:1;genres:Record<string,string>;recipes:Record<string,string[]>;mods:GenreMod[]};
/** What broke for players in the published version, for the people who build it. */
export type PlayerProblems = { version: number | null; others: number; canFix: boolean; problems: { message: string; count: number; first: number; last: number }[] };
export type Version = { n: number; note: string; at: number; by?: string };
/** Who builds a game together. `me` is this visitor's entry, `room` the live room's secret name (null: none). */
export type Team = { rev: number; me: string; most: number; people: { id: string; name: string }[]; inviteEnds?: number | null; room: string | null;
  /** What each builder may spend on wishes in a day, in dollars. `used` (by person) is for the owner; `mine` and `left` for a builder. */
  wishes: { limit: string | null; on: boolean; used?: Record<string, string>; mine?: string; left?: boolean } | null };
export type News = {
  draft: number; live: number | null; busy: boolean; rev: number;
  by?: string; sameCode?: boolean; layout?: Record<string, unknown>; tweaks?: Record<string, unknown>;
};
export type Wish = {
  id: string;
  name: string;
  text: string;
  votes: number;
  voted: boolean;
  canVote: boolean;
  grantedVersion?: number;
};

export type Avatar = { color?: number; skin?: number; hair?: number; pants?: number; hat?: string };
export type Me = {
  id: string;
  name: string;
  avatar: Avatar;
  friends: { id: string; name: string; achievements: number }[];
  achievements: Record<string, Record<string, { title: string; at: number }>>;
  games?: Record<string, ShownGame>; // where they were earned; an older server does not say
};

export type Metrics = {
  wishes: number; cost: number; spentToday: number; errorRate: number; rollbackRate: number; reused: number;
  routes: {
    route: string; count: number; failed: number; outputTokens: number; promptCache: number;
    ms: Record<string, number[]>;
  }[];
};

export type Playtest = {
  ok: boolean; errors: string[]; screenshot?: string;
  stats?: { seconds: number; fps: number; calls: number; triangles: number };
  gameplay?: { contract: boolean; samples: number; checks: {name: string; status: 'passed'|'failed'|'unverified'; detail: string}[] };
  autonomousQA?:{version:1;contract:boolean;samples:number;actions:number;checks:{name:string;status:'passed'|'failed'|'unverified';detail:string}[]};
  sync?:{status:'passed'|'failed'|'unverified';detail:string;samples:number};
};

export type Network = { id: string; name: string; test: boolean; sends: boolean; sponsored: boolean };
export type Holdings = { sol: string; tokens: { mint: string; amount: string; decimals: number; name: string; symbol: string; nft: boolean }[] };
export type Prepared = { tx: string; lastValid: string; fee: string; sponsored: boolean; opensAccount: boolean; token: { mint: string; symbol: string; decimals: number } | null };

/** What a token is bought with: $PUMP for a pump.fun coin, dollars for one of Meteora's. */
export type Coin = 'PUMP' | 'USDC';
/** The token a game launched itself, and how it is doing. `fees` is for its owner only. */
export type Launched = {
  networks: { id: string; name: string; coin: Coin }[];
  /** This game's token is the site's main one: all it earns pays for free wishes. */
  main?: boolean;
  launch: null | { main?: boolean; network: string; mint: string; name: string; symbol: string; status: 'sent' | 'done'; coin: Coin };
  market?: { price: number; value: number; raised: number; goal: number; stage: 'curve' | 'moving' | 'open' };
  /** For a pump.fun coin `waiting` counts $PUMP, and `creatorCoins` is what its creator was paid in it. */
  fees?: { waiting: string; waitingDollars?: number; creatorCoins: string; times: number; total: string; inference: string; rewards: string; creator: string; platform: string };
};
export type Item = { id: string; title: string; price: string; burn: boolean; once: boolean; needs: string[] };
export type Gate = { id: string; title: string; mint: string; min: string };
export type Reward = { id: string; title: string; amount: string; perDay: number };
/** What the owner set up for a game's token. */
export type TokenSettings = {
  network: string; mint: string; name: string; symbol: string; decimals: number; treasury: string | null;
  door: string | null; rewardsPerDay: number; items: Item[]; gates: Gate[]; rewards: Reward[];
};
/** The same as a player sees it. */
export type Shop = Omit<TokenSettings, 'door' | 'rewardsPerDay'> & { owned: Record<string, number>; open: Record<string, boolean> };
export type TokenDesk = { settings: TokenSettings | null; rewardKey: string; totals: { sold: number; burned: number; rewards: number } };

/** What the site's main token earned for free wishes, in dollars. `day` is what one person may use of it in a day, `mine` what the visitor has used today. */
/** `all`: everybody may wish here, whether or not the pool has anything in it. */
export type Pool = { all: boolean; open: boolean; left: string; filled: string; used: string; wishes: number; day: string; mine: string | null; coin: { game: string; mint: string; symbol: string } | null; wallet: string | null };

export type Budget = {
  on: boolean; test: boolean; canAdd: boolean; balance: string; held: string; free: string; usedToday: string; dayLimit: string; jobLimit: string; usualWish: string | null;
  /** USDC that was sent and has not landed yet, and the networks it can be sent on. */
  coming: string; usdc: { id: string; name: string }[];
  offers: Offer[]; lines: { n: number; kind: string; amount: string; note: string; at: number; after: string }[];
};

export type Asset = { id: string; name: string; kind: 'model' | 'picture' | 'sound'; size: number; at: number; clips?: string[]; triangles?: number; width?: number; height?: number; made?: string; metres?: [number, number, number]; bones?: number; skeleton?: string; turn?: number; lies?: true; notes?: string[] };
export type Pack = {
  id: string; title: string; blurb: string; by: string; license: string; share: number; version: number; gets: number; mine: boolean;
  assets: Asset[]; addons: { name: string; title: string }[];
};
/** dayLimit and usedToday are dollars of game budgets. */
export type Key = { id: string; name: string; scopes: string[]; at: number; ends: number; used?: number; dayLimit: string; usedToday: string };
export type Make = 'picture' | 'effect' | 'tidy' | 'model' | 'rig' | 'voice' | 'music' | 'sound' | 'concept' | 'texture' | 'sculpt' | 'adjust' | 'motion';
export type AssetJob = { id: string; kind: Make; name: string; status: 'working' | 'done' | 'failed'; note: string; at: number; assets: string[]; result?: Record<string, any> };
export type Library = { assets: Asset[]; jobs: AssetJob[]; can: Record<Make, boolean>; offers: Offer[] };
/** Something a paid service can make here, and the most it costs in dollars. */
export type Offer = { kind: Make; service: string; name: string; price: number; fromPicture: number };
export const dollars = (n: number) => (n < 0.1 ? `${Math.max(1, Math.round(n * 100))}¢` : `$${n.toFixed(2)}`);

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function send(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', keepalive = false): Promise<Response> {
  const headers: Record<string, string> = {};
  const session = auth.get().session;
  const token = await getToken();
  if (auth.get().session !== session) throw new ApiError(401, 'Your session changed.');
  if (token) headers.authorization = `Bearer ${token}`;
  const file = body instanceof Blob;
  if (body !== undefined) headers['content-type'] = file ? 'application/octet-stream' : 'application/json';
  const res = await fetch(path, { method, headers, ...(keepalive ? { keepalive: true } : {}), body: body === undefined ? undefined : file ? body : JSON.stringify(body) });
  if (res.ok) return res;
  const problem = await res.json().catch(() => null);
  const message = typeof problem?.error === 'string' ? problem.error : `Request failed (${res.status})`;
  if (res.status === 401 && token && session === auth.get().session) {
    await signOut();
    throw new ApiError(401, 'Your session expired. Sign in again.');
  }
  throw new ApiError(res.status, message);
}

export async function socialRequest<T>(namespacePath:string,body?:unknown,method=body===undefined?'GET':'POST'):Promise<T>{
  return (await send('/api/social/'+namespacePath,body,method)).json();
}

const get = async <T>(path: string): Promise<T> => (await send(path)).json();
const post = async <T>(path: string, body: object = {}): Promise<T> => (await send(path, body)).json();
const g = (id: string) => `/api/games/${encodeURIComponent(id)}`;

export const api = {
  config: () => get<Config>('/api/config'),
  pool: () => get<Pool | null>('/api/pool'),
  moveCode: () => post<{ code: string }>('/api/move/code', {}),
  move: (code: string) => post<{ token: string; user: User }>('/api/move', { code }),
  me: () => get<Me>('/api/me'),
  metrics: () => get<Metrics>('/api/metrics'),
  setAvatar: async (avatar: Avatar) => (await send('/api/me', { avatar }, 'PUT')).json() as Promise<Me>,
  friend: (id: string, remove = false) => post<Me>('/api/me/friends', { id, remove }),
  save: (id: string) => get<{ data: unknown }>(`${g(id)}/save`),
  putSave: (id: string, data: unknown, keepalive = false) => send(`${g(id)}/save`, { data }, 'PUT', keepalive),
  award: (game: string, id: string, title: string) => post(`${g(game)}/achievements`, { id, title }),
  templates: () => get<Template[]>('/api/templates'),
  genreMods: () => get<GenreCatalog>('/api/genre-mods'),
  games: (mine = false) => get<Game[]>(`/api/games${mine ? '?mine=1' : ''}`),
  game: (id: string) => get<Game>(g(id)),
  create: (title: string, template: string) => post<Game>('/api/games', { title, template }),
  remix: (id: string) => post<Game>(`${g(id)}/remix`),
  references: (id: string) => get<import('../../sdk/game-references.ts').ReferenceIndex>(`${g(id)}/references`),
  code: (id: string) => get<{ version: number; code: string }>(`${g(id)}/code`),
  putCode: async (id: string, code: string, base: number) => (await send(`${g(id)}/code`, { code, base }, 'PUT')).json() as Promise<{ version: number }>,
  settings: async (id: string, tweaks: Record<string, unknown>) =>
    (await send(`${g(id)}/settings`, { tweaks }, 'PUT')).json() as Promise<{ version: number; tweaks: Record<string, unknown> }>,
  files: (id: string) => get<{ url: string | null }>(`${g(id)}/files`),
  layout: (id: string) => get<{ version: number; layout: Record<string, unknown> }>(`${g(id)}/layout`),
  putLayout: async (id: string, layout: Record<string, unknown>, base: number) =>
    (await send(`${g(id)}/layout`, { layout, base }, 'PUT')).json() as Promise<{ version: number; tweaks: Record<string, unknown>; layout: Record<string, unknown>; sameCode: boolean }>,
  remove: (id: string) => send(g(id), undefined, 'DELETE'),
  restore: (id: string) => post<Game>(`${g(id)}/restore`),
  deleted: () => get<DeletedGame[]>('/api/games?deleted=1'),
  library: () => get<Library>('/api/assets'),
  upload: async (file: File) => (await send(`/api/assets?name=${encodeURIComponent(file.name)}`, file)).json() as Promise<Asset>,
  make: (kind: Make, o: { prompt?: string; from?: string; game?: string; service?: string; options?: Record<string, unknown>; recipe?: unknown; select?: string[]; model?: unknown; rig?: string }) => post<AssetJob>('/api/assets/make', { kind, ...o }),
  /** What that would cost at most, in dollars. Starts nothing. */
  quote: (kind: Make, o: { prompt?: string; from?: string; options?: Record<string, unknown> }) => post<{ price: number; service: string | null }>('/api/assets/make', { kind, ...o, quote: true }),
  renameAsset: (id: string, name: string) => send(`/api/assets/${id}`, { name }, 'PATCH'),
  removeAsset: (id: string) => send(`/api/assets/${id}`, undefined, 'DELETE'),
  addons: () => get<{ name: string; title: string }[]>('/api/addons'),
  keepAddons: (game: string) => post<{ kept: string[] }>('/api/addons', { game }),
  packs: (q: string) => get<Pack[]>(`/api/packs?${new URLSearchParams({ q })}`),
  getPack: (p: Pack, game?: string) => post<{ pack: Pack; version: number | null }>(`/api/packs/${p.id}/get`, { game, seen: { license: p.license, share: p.share } }),
  sharePack: (p: { title: string; blurb: string; license: string; share: number; rights: boolean; assets: string[]; addons: string[] }) => post<Pack>('/api/packs', p),
  removePack: (id: string) => send(`/api/packs/${id}`, undefined, 'DELETE'),
  earnings: () => get<{ currency: string; amount: number; why: string }[]>('/api/me/earnings'),
  shares: (id: string) => get<{ parts: { name: string; why: string; percent: number }[]; notForSale: string[] }>(`${g(id)}/shares`),
  email: () => get<{ linked: boolean }>('/api/email'),
  wallets: () => get<{ address: string; at: number }[]>('/api/wallets'),
  walletAsk: (address: string) => post<{ text: string; nonce: string }>('/api/wallets/ask', { address }),
  walletProve: (nonce: string, signature: string) => post<{ user: User; token?: string }>('/api/wallets/prove', { nonce, signature }),
  unlinkWallet: (address: string) => send(`/api/wallets/${address}`, undefined, 'DELETE'),
  holdings: (network: string, address: string) => get<Holdings>(`/api/chain/${network}/holdings/${address}`),
  prepare: (network: string, want: object) => post<Prepared>(`/api/chain/${network}/prepare`, want),
  sendTx: (network: string, tx: string) => post<{ signature: string }>(`/api/chain/${network}/send`, { tx }),
  txStatus: (network: string, signature: string, last: string) => get<{ status: string }>(`/api/chain/${network}/status/${signature}?last=${last}`),
  budget: (game: string) => get<Budget>(`${g(game)}/budget`),
  setBudget: async (game: string, b: { on: boolean; dayLimit: string; jobLimit: string }) => (await send(`${g(game)}/budget`, b, 'PUT')).json() as Promise<Budget>,
  addCredits: (game: string, amount: string, ref: string) => post<Budget>(`${g(game)}/budget/credits`, { amount, ref }),
  deposit: (game: string, want: object) => post<{ id: string; prepared: Prepared }>(`${g(game)}/budget/deposit`, want),
  sendDeposit: (game: string, id: string, tx: string) => post<{ status: string }>(`${g(game)}/budget/deposit/${id}`, { tx }),
  budgetCsv: async (game: string) => (await send(`${g(game)}/budget/csv`)).blob(),
  launched: (game: string) => get<Launched>(`${g(game)}/launch`),
  launch: (game: string, want: object) => post<Prepared>(`${g(game)}/launch`, want),
  sendLaunch: (game: string, tx: string) => post(`${g(game)}/launch/send`, { tx }),
  trade: (game: string, want: object) => post<{ prepared: Prepared; pays: string; out: string; atLeast: string; fee: string }>(`${g(game)}/launch/trade`, want),
  collectFees: (game: string) => post<{ collected: string | null; coin?: Coin }>(`${g(game)}/launch/collect`, {}),
  shop: (game: string) => get<Shop | null>(`${g(game)}/token`),
  pass: (game: string) => get<{ key?: string | null; closed?: string }>(`${g(game)}/token/pass`),
  tokenDesk: (game: string) => get<TokenDesk>(`${g(game)}/token/owner`),
  saveToken: async (game: string, s: object) => (await send(`${g(game)}/token`, s, 'PUT')).json() as Promise<TokenDesk>,
  removeToken: (game: string) => send(`${g(game)}/token`, undefined, 'DELETE'),
  buy: (game: string, item: string, from?: string) => post<{ order: string; item: Item; prepared: Prepared | null }>(`${g(game)}/token/buy`, { item, from }),
  payOrder: (game: string, order: string, tx: string) => post<{ signature: string; lastValid: string }>(`${g(game)}/token/orders/${order}`, { tx }),
  order: (game: string, order: string) => get<{ status: string }>(`${g(game)}/token/orders/${order}`),
  claim: (game: string, reward: string, to: string) => post<{ order: string; amount: string }>(`${g(game)}/token/claim`, { reward, to }),
  useItem: (game: string, item: string) => post(`${g(game)}/token/use`, { item }),
  keys: () => get<Key[]>('/api/keys'),
  makeKey: (name: string, scopes: string[], dayLimit?: string) => post<Key & { key: string }>('/api/keys', { name, scopes, dayLimit }),
  removeKey: (id: string) => send(`/api/keys/${id}`, undefined, 'DELETE'),
  multiplayer: (id: string) => get<Multiplayer>(`${g(id)}/multiplayer`),
  setHosting: async (id: string, h: Hosting) => (await send(`${g(id)}/multiplayer`, h, 'PUT')).json() as Promise<Multiplayer['manifest']>,
  // building together
  /** Null when the visitor does not build this game. */
  team: async (id: string) => { const t = await get<Team | { me: null }>(`${g(id)}/builders`); return t.me === null ? null : t; },
  news: (id: string, from: number) => get<News>(`${g(id)}/builders/news?from=${from}`),
  building: () => get<Game[]>('/api/games?building=1'),
  inviteBuilders: (id: string) => post<{ invite: string; ends: number }>(`${g(id)}/builders/invite`),
  builderWishes: (id: string, wishLimit: string | null) => send(`${g(id)}/builders`, { wishLimit }, 'PUT'),
  closeInvite: (id: string) => send(`${g(id)}/builders/invite`, undefined, 'DELETE'),
  joinBuilders: (id: string, invite: string) => post(`${g(id)}/builders`, { invite }),
  removeBuilder: (id: string, member: string) => send(`${g(id)}/builders/${member}`, undefined, 'DELETE'),

  draftKey: (id: string) => get<{ key: string }>(`${g(id)}/key`),
  versions: (id: string) => get<Version[]>(`${g(id)}/versions`),
  undo: (id: string, version: number) => post<Game>(`${g(id)}/undo`, { version }),
  /** Saves an older revision as the new draft. Refused with 409 if the draft is not `base` any more. */
  restoreRevision: (id: string, want: { version: number; base: number }) => post<Game>(`${g(id)}/quality-restore`, want),
  publish: (id: string, version?: number) => post<Game>(`${g(id)}/publish`, { version }),
  unpublish: (id: string) => post<Game>(`${g(id)}/unpublish`),
  details: async (id: string, d: Partial<Game>) => (await send(g(id), d, 'PATCH')).json() as Promise<Game>,
  setPicture: async (id: string, picture: Blob) => (await send(`${g(id)}/cover`, picture, 'PUT')).json() as Promise<Game>,
  removePicture: async (id: string) => (await send(`${g(id)}/cover`, undefined, 'DELETE')).json() as Promise<Game>,
  discover: (q: string, sort: string, filters?:DiscoveryFilters) => get<Game[]>(`/api/games?${new URLSearchParams({ q, sort,...(filters?discoveryParams(filters):{}) })}`),
  bySlug: (slug: string) => get<Game>(`/api/play/${encodeURIComponent(slug)}`),
  liked: (id: string) => get<{ liked: boolean }>(`${g(id)}/like`),
  like: (id: string, on: boolean) => post<{ liked: boolean; likes: number }>(`${g(id)}/like`, { on }),
  played: (id: string) => post(`${g(id)}/played`),
  /** Sent without a sign-in: it says nothing about the player, and can never sign them out. */
  playerProblem: (id: string, problem: { version: number; message: string }) =>
    fetch(`${g(id)}/problems`, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify(problem) }),
  problems: (id: string) => get<PlayerProblems>(`${g(id)}/problems`),
  clearProblems: (id: string) => send(`${g(id)}/problems`, undefined, 'DELETE'),
  playtest: (id: string) => post<Playtest>(`${g(id)}/playtest`, {}),
  plan: (id: string, text: string) => post<{ steps: string[] }>(`${g(id)}/plan`, { text }),
  studioBrief: (id:string) => get<StudioBrief|null>(`${g(id)}/studio/brief`),
  putStudioBrief: async (id:string, brief:StudioBrief) =>
    (await send(`${g(id)}/studio/brief`,brief,'PUT')).json() as Promise<StudioBrief>,
  studioRoadmaps: (id:string) => get<StudioRoadmap[]>(`${g(id)}/studio/roadmap`),
  createStudioRoadmap: (id:string, draft:StudioRoadmapDraft) => post<StudioRoadmap>(`${g(id)}/studio/roadmap`,draft),
  studioRoadmapAction: (id:string, roadmapId:string, revision:number, action:StudioRoadmapAction) =>
    post<StudioRoadmap>(`${g(id)}/studio/roadmap/${encodeURIComponent(roadmapId)}/action`,{revision,action}),
  wishes: (id: string) => get<Wish[]>(`${g(id)}/wishes`),
  pitch: (id: string, text: string) => post<Wish>(`${g(id)}/wishes`, { text }),
  vote: (wid: string) => post<Wish>(`/api/wishes/${encodeURIComponent(wid)}/vote`),
  wishRuns: (id: string) => get<RunReceipt[]>(`${g(id)}/runs`),
  wishCandidate: (id: string, runId: string) => get<CandidateReview>(`${g(id)}/runs/${encodeURIComponent(runId)}/candidate`),
  cancelWishRun: (id: string, runId: string) => post(`${g(id)}/runs/${encodeURIComponent(runId)}/cancel`),
  resolveWishRun: (id: string, runId: string, apply: boolean) => post<RunReceipt>(`${g(id)}/runs/${encodeURIComponent(runId)}/resolve`, { apply }),

  /** Grants a wish (typed, or from the board) and streams what the genie is doing. */
  async stream(
    target: { gameId: string; text: string; request?: WishRequest } | { wishId: string },
    onEvent: (e: GenieEvent) => void,
  ): Promise<void> {
    const res =
      'wishId' in target
        ? await send(`/api/wishes/${encodeURIComponent(target.wishId)}/grant`, {})
        : await send(`${g(target.gameId)}/wish`, { text: target.text, ...target.request });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    const feed = sseParser(onEvent);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      feed(value);
    }
    feed('\n\n');
  },
};
