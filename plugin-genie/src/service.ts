import { type IAgentRuntime, Service } from '@elizaos/core';
// one file without dependencies; the build puts it inside this package
// @ts-ignore it comes without types
import { Genie as Client } from '../../sdk/genie.mjs';

export type Game = { id: string; title: string; draft: number; live: number | null; slug: string };
export type Wished = { version: number | null; summary: string };
export type Asset = { id: string; name: string; kind: string };
export type Addon = { name: string; title: string };
export type Pack = { id: string; title: string; by: string; blurb: string; license: string; share: number; version: number; mine: boolean; assets: Asset[]; addons: Addon[] };
export type NewPack = { title: string; blurb: string; license: string; share: number; assets: string[]; addons: string[]; rights: true };
export type Token = {
  networks: { id: string; name: string; test: boolean }[];
  launch: null | { network: string; mint: string; name: string; symbol: string; status: 'sent' | 'done'; coin?: 'PUMP' | 'USDC' };
  market?: { price: number; value: number; raised: number; goal: number; stage: 'curve' | 'moving' | 'open' };
};
export type Tested = { ok: boolean; errors: string[]; stats?: { fps: number } | null };
/** What this plugin uses of sdk/genie.mjs. */
export interface GenieApi {
  url: string;
  games(): Promise<Game[]>;
  create(title: string): Promise<Game>;
  code(id: string): Promise<{ version: number; code: string }>;
  versions(id: string): Promise<{ n: number; note: string; parent?: number }[]>;
  undo(id: string, version: number): Promise<Game>;
  test(id: string): Promise<Tested>;
  publish(id: string): Promise<{ slug: string }>;
  token(id: string): Promise<Token>;
  assets(): Promise<{ assets: Asset[] }>;
  addons(): Promise<Addon[]>;
  packs(words?: string, mine?: boolean): Promise<Pack[]>;
  pack(id: string): Promise<Pack>;
  getPack(id: string, game?: string, seen?: { license: string; share: number }): Promise<{ pack: Pack; version: number | null }>;
  sharePack(pack: NewPack): Promise<Pack>;
  wish(id: string, text: string, onEvent?: (e: { type: string; text?: string }) => void): Promise<Wished>;
}

/** Holds the key and talks to the site. The key never leaves this class. */
export class GenieService extends Service {
  static override serviceType = 'genie';
  override capabilityDescription = 'Makes, changes, tests and publishes games on Genie';
  readonly api: GenieApi;
  readonly #asked = new Map<string, { message: string; what: unknown }>();
  constructor(runtime?: IAgentRuntime) {
    super(runtime);
    const text = (name: string) => { const v = runtime?.getSetting(name); return typeof v === 'string' && v ? v : undefined; };
    this.api = new Client({ key: text('GENIE_KEY'), url: text('GENIE_URL') }) as unknown as GenieApi;
  }
  static override async start(runtime: IAgentRuntime): Promise<GenieService> { return new GenieService(runtime); }
  override async stop(): Promise<void> {}

  /**
   * For what a person has to agree to. Returns what they were shown once they said yes, and null until then.
   * The yes has to come with a later message of the same person, so the agent's AI cannot agree by itself.
   */
  agreed<T>(what: string, by: { person: string; message: string }, yes: boolean, now: T): T | null {
    const key = `${what}:${by.person}`, before = this.#asked.get(key);
    this.#asked.delete(key);
    if (yes && before && by.message && before.message !== by.message) return before.what as T;
    if (this.#asked.size >= 500) this.#asked.delete(this.#asked.keys().next().value!);
    this.#asked.set(key, { message: by.message, what: now });
    return null;
  }
  /** Finds a pack by its id or its name. */
  async findPack(asked: unknown): Promise<Pack> {
    const want = String(asked).trim();
    const byId = /^[a-z0-9]+$/.test(want) ? await this.api.pack(want).catch((err: { status?: number }) => { if (err.status === 404) return null; throw err; }) : null;
    if (byId) return byId;
    const near = await this.api.packs(want), same = near.filter((p) => p.title.toLowerCase() === want.toLowerCase());
    const fits = same.length ? same : near;
    if (fits.length === 1) return fits[0]!;
    // names are free to choose, so two authors can use the same one
    throw new Error(fits.length ? `More than one pack fits: ${fits.slice(0, 10).map((p) => `${JSON.stringify(p.title)} by ${JSON.stringify(p.by)} (${p.id})`).join(', ')}` : `There is no pack called ${JSON.stringify(want)}`);
  }
  /** Finds a game by its id or its name. With one game there is nothing to choose. */
  async find(asked: unknown): Promise<Game> {
    const games = await this.api.games(), want = typeof asked === 'string' ? asked.trim().toLowerCase() : '';
    if (!games.length) throw new Error('There are no games yet. Start one first.');
    if (!want && games.length === 1) return games[0]!;
    const same = games.filter((g) => g.id === want || g.title.toLowerCase() === want);
    const near = same.length || !want ? same : games.filter((g) => g.title.toLowerCase().includes(want));
    if (near.length === 1) return near[0]!;
    const list = (near.length ? near : games).slice(0, 10).map((g) => `${g.title} (${g.id})`).join(', ');
    throw new Error(near.length ? `More than one game fits: ${list}` : `Which game? ${list}`);
  }
}
export const genieOf = (runtime: IAgentRuntime) => runtime.getService<GenieService>('genie');
