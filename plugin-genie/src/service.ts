import { type IAgentRuntime, Service } from '@elizaos/core';
// one file without dependencies; the build puts it inside this package
// @ts-ignore it comes without types
import { Genie as Client } from '../../sdk/genie.mjs';

export type Game = { id: string; title: string; draft: number; live: number | null; slug: string };
export type Wished = { version: number | null; summary: string };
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
  wish(id: string, text: string, onEvent?: (e: { type: string; text?: string }) => void): Promise<Wished>;
}

/** Holds the key and talks to the site. The key never leaves this class. */
export class GenieService extends Service {
  static override serviceType = 'genie';
  override capabilityDescription = 'Makes, changes, tests and publishes games on Genie';
  readonly api: GenieApi;
  constructor(runtime?: IAgentRuntime) {
    super(runtime);
    const text = (name: string) => { const v = runtime?.getSetting(name); return typeof v === 'string' && v ? v : undefined; };
    this.api = new Client({ key: text('GENIE_KEY'), url: text('GENIE_URL') }) as unknown as GenieApi;
  }
  static override async start(runtime: IAgentRuntime): Promise<GenieService> { return new GenieService(runtime); }
  override async stop(): Promise<void> {}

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
