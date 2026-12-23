// One genie run, streamed to the owner as server-sent events.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { learn } from '../genie/library.ts';
import { listAssets } from './assets.ts';
import type { User } from './auth.ts';
import { HttpError } from './errors.ts';
import type { Ledger, Purse, Spender } from './ledger.ts';
import { takeGenieRun } from './limits.ts';
import { settings } from './tokens.ts';
import { cleanText, projectMemory, readCode, saveVersion, setCover, wishHistory } from './store.ts';
import type { Game } from './store.ts';

export type GenieEvent =
  | { type: 'status'; text: string } | { type: 'say'; text: string }
  | { type: 'test'; ok: boolean; errors: string[] }
  | { type: 'done'; version?: number; summary: string; tweaks?: Record<string, unknown> } | { type: 'error'; message: string };

export type Playtest = { ok: boolean; errors: string[]; stats?: { seconds: number; fps: number; calls: number; triangles: number } };

export type GenieModule = {
  genieMode(): 'api' | 'claude-cli' | 'off';
  plan?(goal: string, signal?: AbortSignal, purse?: Purse): Promise<string[]>;
  drawPicture?(mode: 'api' | 'claude-cli', prompt: string, signal: AbortSignal, purse?: Purse): Promise<Buffer>;
  makeEffect?(mode: 'api' | 'claude-cli', prompt: string, signal: AbortSignal, purse?: Purse): Promise<Buffer>;
  photograph?(assetId: string): Promise<Buffer | undefined>;
  cover?(code: string): Promise<Buffer | undefined>;
  playtest?(code: string, signal?: AbortSignal): Promise<Playtest & { screenshot?: Buffer }>;
  grantWish(o: {
    gameId: string; code: string; wish: string; history: { wish: string; summary: string }[]; memory?: string[]; tokenSettings?: string; owner?: string; purse?: Purse;
    assets?: { id: string; name: string; kind: string; clips?: string[] }[];
    onEvent: (e: GenieEvent) => void; signal?: AbortSignal;
  }): Promise<{ code: string; summary: string; tweaks?: Record<string, unknown>; remember?: string[] }>;
};
export type GenieLoader = () => Promise<GenieModule | null>;

/** Imported on first use, so the server runs (and is tested) without it. */
export const loadGenieModule: GenieLoader = async () => {
  const specifier = '../genie/index.ts';
  try {
    return (await import(specifier)) as GenieModule;
  } catch (err) {
    console.error('Genie unavailable:', (err as Error).message);
    return null;
  }
};

/** What the owner set up, so the genie can use it by id. It cannot change any of it. */
async function tokenNote(gameId: string): Promise<string | undefined> {
  const s = await settings(gameId);
  if (!s) return undefined;
  const { network, symbol, items, gates, rewards } = s;
  return JSON.stringify({ network, symbol, items, gates: gates.map(({ id, title, min }) => ({ id, title, min })), rewards });
}

export type WishOptions = {
  perUser: number; perIp: number; overall: number; concurrency: number; ipConcurrency: number; timeoutMs: number;
};

/** `builder`: somebody the owner builds with. Their wishes are only ever paid from the game's budget. */
export type Payer = Spender & { builder?: true };

/** Do not keep a run locked if a provider ignores cancellation. Also check
 * again before beginning work, including after asynchronous context loading. */
async function interruptible<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let fail: () => void;
  const aborted = new Promise<never>((_, reject) => {
    fail = () => reject(signal.reason);
    signal.addEventListener('abort', fail, { once: true });
  });
  try {
    return await Promise.race([aborted, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return work();
    })]);
  } finally {
    signal.removeEventListener('abort', fail!);
  }
}

export function createWisher(load: GenieLoader, o: WishOptions, ledger: Ledger) {
  const running = new Map<string, { abort: AbortController; user: string }>(); // by game id
  function hold(game: Game, kind: 'wish' | 'plan', text: string, by?: Payer): Purse | undefined {
    const purse = ledger.hold(game.id, kind, text, undefined, by) ?? undefined;
    if (!purse && by?.builder) throw new HttpError(403, 'This game has no budget for wishes by builders');
    return purse;
  }
  const byIp = new Map<string, number>(); // runs in progress per address
  const testing = new Set<string>(); // owners with a bot playing

  function claim(ip: string, user: string, gameId: string) {
    if (running.has(gameId)) throw new HttpError(409, 'The genie is already working on this game');
    if (running.size >= o.concurrency) throw new HttpError(503, 'The genie is busy. Try again in a minute.');
    if ((byIp.get(ip) ?? 0) >= o.ipConcurrency) throw new HttpError(429, 'One wish at a time: wait for your other wish to finish');
    const abort = new AbortController();
    running.set(gameId, { abort, user });
    byIp.set(ip, (byIp.get(ip) ?? 0) + 1);
    return {
      abort,
      release() {
        running.delete(gameId);
        const left = (byIp.get(ip) ?? 1) - 1;
        if (left) byIp.set(ip, left);
        else byIp.delete(ip);
      },
    };
  }

  async function genie(): Promise<GenieModule | null> {
    const m = await load();
    return m && m.genieMode() !== 'off' ? m : null;
  }

  return {
    async mode() { return (await genie())?.genieMode() ?? 'off'; },
    isRunning: (gameId: string) => running.has(gameId),
    abortAll(): void { for (const r of running.values()) r.abort.abort(); },
    /** Stops the wish of somebody who does not build the game any more. */
    dismiss(gameId: string, userId: string): void {
      const r = running.get(gameId);
      if (r?.user === userId) r.abort.abort(new Error('You do not build this game any more'));
    },

    /** Taken after the answer is sent: publishing does not wait for a browser. */
    async cover(gameId: string, version: number): Promise<void> {
      try {
        const png = await (await load())?.cover?.(await readCode(gameId, version));
        if (png) await setCover(gameId, version, png);
      } catch (err) {
        console.error('cover:', (err as Error).message);
      }
    },

    /** Moves a game's own add-ons into its owner's library, each after a play-test alone. */
    async keepAddons(user: User, code: string): Promise<string[]> {
      const module = await load();
      if (!module?.playtest) throw new HttpError(503, 'Play-testing is not available on this server');
      if (testing.has(user.id) || testing.size >= o.concurrency) throw new HttpError(429, 'A bot is already playing. Try again in a moment.');
      testing.add(user.id);
      try {
        return await learn(user.id, code, '', (c) => module.playtest!(c, AbortSignal.timeout(90_000)));
      } finally {
        testing.delete(user.id);
      }
    },

    /** Free of model calls, so it works with the genie asleep; one bot per owner at a time. */
    async playtest(user: User, gameId: string): Promise<Playtest & { screenshot?: string }> {
      const module = await load();
      if (!module?.playtest) throw new HttpError(503, 'Play-testing is not available on this server');
      if (testing.has(user.id) || testing.size >= o.concurrency) throw new HttpError(429, 'A bot is already playing. Try again in a moment.');
      testing.add(user.id);
      try {
        const r = await module.playtest(await readCode(gameId, 'draft'), AbortSignal.timeout(90_000));
        return { ok: r.ok, errors: r.errors, stats: r.stats, screenshot: r.screenshot?.toString('base64') };
      } catch (err) {
        console.error('playtest:', err);
        throw new HttpError(502, 'The bot could not play this game');
      } finally {
        testing.delete(user.id);
      }
    },

    /** A plan costs a model call, so it counts as a wish. */
    async plan(ip: string, user: User, game: Game, text: string, by?: Payer): Promise<string[]> {
      const module = await genie();
      if (!module?.plan) throw new HttpError(503, 'The genie is not available on this server');
      const { abort, release } = claim(ip, user.id, game.id);
      const timer = setTimeout(() => abort.abort(new Error('The genie took too long')), 60_000);
      let purse: Purse | undefined;
      try {
        purse = hold(game, 'plan', text, by);
        await takeGenieRun(user.id, ip, o.perUser, o.perIp, o.overall);
        return await interruptible(abort.signal, () => module.plan!(text, abort.signal, purse));
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(502, cleanText((err as Error)?.message, 300) || 'The genie could not plan that');
      } finally {
        clearTimeout(timer);
        try { purse?.end(); } finally { release(); }
      }
    },

    async run(req: IncomingMessage, res: ServerResponse, ip: string, user: User, game: Game, text: string,
      onSaved?: (version: number) => Promise<unknown>, by?: Payer): Promise<void> {
      const module = await genie();
      if (!module) throw new HttpError(503, 'The genie is not available on this server');
      const { abort, release } = claim(ip, user.id, game.id);
      let timer: NodeJS.Timeout | undefined;
      let beat: NodeJS.Timeout | undefined;
      let purse: Purse | undefined;
      const disconnected = () => abort.abort(new Error('The connection closed'));
      try {
        purse = hold(game, 'wish', text, by);
        await takeGenieRun(user.id, ip, o.perUser, o.perIp, o.overall);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
          'X-Content-Type-Options': 'nosniff',
        });
        res.flushHeaders();
        const emit = (e: GenieEvent) => {
          if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(e)}\n\n`);
        };
        res.on('close', disconnected);
        if (res.destroyed) disconnected();
        timer = setTimeout(() => abort.abort(new Error('The genie took too long')), o.timeoutMs);
        beat = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(': waiting\n\n'); }, 15_000);
        try {
          const result = await interruptible(abort.signal, async () => {
            const [code, history, memory, tokenSettings, assets] = await Promise.all([
              readCode(game.id, game.draft), wishHistory(game.id), projectMemory(game.id),
              tokenNote(game.id), listAssets(user.id),
            ]);
            abort.signal.throwIfAborted();
            return module.grantWish({
              gameId: game.id, owner: user.id, purse, code, wish: text, history, memory, tokenSettings,
              assets: assets.slice(0, 60).map(({ id, name, kind, clips }) => ({ id, name, kind, clips })),
              signal: abort.signal,
              // 'done' and 'error' are the server's to send.
              onEvent: (e) => { if (!abort.signal.aborted && e.type !== 'done' && e.type !== 'error') emit(e); },
            });
          });
          abort.signal.throwIfAborted();
          const summary = cleanText(result.summary, 2000);
          const version = await saveVersion(game.id, result.code, text.length > 120 ? `${cleanText(text, 117)}...` : cleanText(text, 120), { wish: text, summary, remember: result.remember?.slice(0, 3).map((line) => cleanText(line, 200)).filter(Boolean) }, game.draft, by?.builder ? by.name : undefined);
          await onSaved?.(version);
          purse?.end(); // before the page hears it is done, so the balance it then asks for is right
          emit({ type: 'done', version, summary, tweaks: result.tweaks });
        } catch (err) {
          emit({ type: 'error', message: cleanText((err as Error)?.message, 500) || 'The wish failed' });
        }
        res.end();
      } finally {
        res.removeListener('close', disconnected);
        clearTimeout(timer);
        clearInterval(beat);
        try { purse?.end(); } finally { release(); }
      }
    },
  };
}
export type Wisher = ReturnType<typeof createWisher>;
