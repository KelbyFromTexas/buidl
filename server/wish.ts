// One genie run, streamed to the owner as server-sent events.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { learn } from '../genie/library.ts';
import { listAssets, withFacts } from './assets.ts';
import type { User } from './auth.ts';
import { HttpError } from './errors.ts';
import { POOL } from './ledger.ts';
import type { Ledger, Purse, Spender } from './ledger.ts';
import { guestWish, takeGenieRun } from './limits.ts';
import { settings } from './tokens.ts';
import { cleanText, projectMemory, readCode, saveVersion, setCover, wishHistory, MAX_CODE_BYTES, getGame, gameReferences } from './store.ts';
import type { Game } from './store.ts';
import type { RunEvent, RunReceipt, WishRequest } from '../genie/run-contract.ts';
import type { StudioStageContext } from '../genie/studio-team.ts';
import type { StudioBrief } from '../genie/studio-contract.ts';
import { WishRunLog, safeRunEvent } from './wish-run-log.ts';
import { redactDiagnostic, resolveWishContext, wishRequest } from './wish-context.ts';
import { buildReferenceIndex, relevantReferences } from './reference-index.ts';
import type { WishInput } from '../genie/types.ts';
import { studioBriefContext } from './studio-brief.ts';
import { cleanTweaks } from '../engine/tweaks.js';
import { checkSyntax } from './syntax.ts';
import type { FeedbackBlocked } from './board.ts';
import { digestCode, type TestSpec, type Receipt } from './quality.ts';
import { lostChecks, observedQA } from '../genie/release-rules.ts';
import { RESTING } from './tester-words.ts';
import type { GameplayReport } from '../genie/gameplay-playtest.ts';
import { readQA, type AutonomousQAReport } from '../genie/autonomous-qa.ts';
import type { ForgeInput, ForgeTask } from '../genie/forge.ts';
import type { Mode } from '../genie/make.ts';

export type GenieEvent = RunEvent;

export type Playtest = { ok: boolean; errors: string[]; stats?: { seconds: number; fps: number; calls: number; triangles: number }; gameplay?: GameplayReport; autonomousQA?:AutonomousQAReport; sync?:{status:'passed'|'failed'|'unverified';detail:string;samples:number} };

export type GenieModule = {
  genieMode(user?: string): Mode | 'off';
  plan?(goal: string, signal?: AbortSignal, purse?: Purse, user?: string): Promise<string[]>;
  drawPicture?(mode: Mode, prompt: string, signal: AbortSignal, purse?: Purse): Promise<Buffer>;
  makeEffect?(mode: Mode, prompt: string, signal: AbortSignal, purse?: Purse): Promise<Buffer>;
  photograph?(assetId: string): Promise<Buffer | undefined>;
  forge?(mode: Mode, task: ForgeTask, o: ForgeInput, signal: AbortSignal, purse?: Purse): Promise<Record<string, unknown>>;
  condense?(mode: Mode, prompt: string, max: number, signal: AbortSignal, purse?: Purse): Promise<string>;
  cover?(code: string): Promise<Buffer | undefined>;
  playtest?(code: string, signal?: AbortSignal, spec?: TestSpec): Promise<Playtest & { screenshot?: Buffer; players?: number; messages?: Record<string,number> }>;
  grantWish(o: {
    starterCode?: string;
    gameId: string; code: string; wish: string; researchWish?: string; history: { wish: string; summary: string }[]; memory?: string[]; tokenSettings?: string; owner?: string; purse?: Purse;
    requiredGameplay?: boolean; studioContext?: string; projectReferences?: WishInput['projectReferences']; studioStage?: StudioStageContext;
    assets?: { id: string; name: string; kind: string; clips?: string[]; metres?: number[]; triangles?: number; skeleton?: string; turn?: number; lies?: true; notes?: string[] }[];
    onEvent: (e: GenieEvent) => void; signal?: AbortSignal;
  }): Promise<{ code: string; summary: string; tweaks?: Record<string, unknown>; remember?: string[]; partial?: true; researchOnly?: true }>;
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
  unlimited?: Set<string>; // accounts with no daily limit
  guestLimit?: (userId: string) => Promise<number | null>; // how many wishes somebody without a login gets; null for everybody else
  feedbackBlocked?: FeedbackBlocked; // trusted social visibility policy for references
};

/** `builder`: somebody the owner builds with. Their wishes are only ever paid from the game's budget.
 *  `pool`: somebody who wishes for free, only ever paid from what the main token earned. */
export type Payer = Spender & { builder?: true; pool?: true };
/** Trusted server-side roadmap metadata, never accepted from a raw wish request. */
export type DetachedRunOptions = { studioStage?: StudioStageContext; studioBrief?: StudioBrief };
/** The execution core is independent of HTTP. Only the streaming adapter
 * writes headers, heartbeat and events or watches disconnected legacy clients. */
type RunTransport = {
  open(): void; transmit(event: RunEvent): void; heartbeat(): void; close(): void;
  watchDisconnect(f: () => void): () => void; headersSent(): boolean;
};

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
  const running = new Map<string, { abort: AbortController; user: string; runId?: string; committing?: boolean; interrupted?: boolean }>(); // by game id
  const journal = new WishRunLog();
  const applyingGames = new Set<string>(); // an approved candidate is an exclusive draft mutation
  function hold(game: Game, kind: 'wish' | 'plan', text: string, by?: Payer): Purse | undefined {
    const purse = ledger.hold(by?.pool ? POOL : game.id, kind, text, undefined, by) ?? undefined;
    if (!purse && by?.builder) throw new HttpError(403, 'This game has no budget for wishes by builders');
    return purse;
  }
  const byIp = new Map<string, number>(); // runs in progress per address
  const testing = new Set<string>(); // owners with a bot playing

  function claim(ip: string, user: string, gameId: string) {
    if (running.has(gameId) || applyingGames.has(gameId)) throw new HttpError(409, 'The genie is already working on this game');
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

  async function genie(user?: string): Promise<GenieModule | null> {
    const m = await load();
    return m && m.genieMode(user) !== 'off' ? m : null;
  }

  async function executeRun(ip: string, user: User, game: Game, text: string,
    onSaved?: (version: number) => Promise<unknown>, by?: Payer, tracked?: WishRequest,
    transport?: RunTransport, detachedOptions?: DetachedRunOptions): Promise<RunReceipt | undefined> {
    const detached = !transport;
    if (detached && (!tracked || user.id !== game.ownerId || by)) throw new HttpError(403, 'Only the owner may run an approved studio roadmap');
    if (detached && (typeof ip !== 'string' || !isIP(ip))) throw new HttpError(400, 'A trusted originating address is required');
    const rawStage = detachedOptions?.studioStage;
    if (rawStage && (!Number.isSafeInteger(rawStage.total) || rawStage.total < 1 || rawStage.total > 12 ||
      !Number.isSafeInteger(rawStage.index) || rawStage.index < 0 || rawStage.index >= rawStage.total ||
      typeof rawStage.title !== 'string' || !rawStage.title.trim() || rawStage.title.length > 80 ||
      typeof rawStage.acceptance !== 'string' || !rawStage.acceptance.trim() || rawStage.acceptance.length > 800 ||
      typeof rawStage.firstPlayable !== 'boolean' || rawStage.firstPlayable && (rawStage.index !== 0 || tracked?.base !== 1))) {
      throw new HttpError(400,'Invalid approved roadmap stage metadata');
    }
    const studioStage = rawStage ? {...rawStage, title:redactDiagnostic(rawStage.title), acceptance:redactDiagnostic(rawStage.acceptance)} : undefined;
    const { abort, release } = claim(ip, user.id, game.id);
    // A detached roadmap records its run ID before dispatch. An exact owner
    // cancellation must reach this live lock even before provider/context I/O
    // has completed and the journal has been created.
    if (detached && tracked) running.get(game.id)!.runId = tracked.runId;
    let receipt: ReturnType<WishRunLog['create']> | undefined;
    let timedOut = false;
    let acceptingEvents = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort.abort(new Error('The genie took too long'));
    }, detached ? Math.min(o.timeoutMs, 10 * 60_000) : o.timeoutMs);
    let beat: NodeJS.Timeout | undefined;
    let purse: Purse | undefined;
    const disconnected = () => abort.abort(new Error('The connection closed'));
    const failurePhase = () => running.get(game.id)?.interrupted ? 'interrupted' :
      abort.signal.aborted && !timedOut ? 'cancelled' : 'failed';
    // Legacy disconnects must also cancel preflight. Tracked clients use a durable
    // run ID; losing the SSE connection is not consent to cancel their work.
    let unwatch: (() => void) | undefined;
    try {
      if (!tracked) unwatch = transport?.watchDisconnect(disconnected);
      const module = await interruptible(abort.signal, () => genie(user.id));
      if (!module) throw new HttpError(503, 'The genie is not available on this server');
      if (module.genieMode(user.id) === 'subscription' && (by || game.ownerId !== user.id)) throw new HttpError(403, 'Personal subscription wishes require the owner directly');
      if (detached) {
        const current = await interruptible(abort.signal, () => getGame(game.id));
        if (!current || current.ownerId !== user.id) throw new HttpError(404, 'No such game');
        if (current.draft !== tracked!.base) throw new HttpError(409, 'The draft changed. Review your roadmap.');
      }
      const ctx = tracked ? await interruptible(abort.signal, () => resolveWishContext(game, user.id, tracked, o.feedbackBlocked)) : undefined;
      // Private owner brief and optional deterministic mentor material are
      // isolated from builders/delegated keys. Keep the brief separate from
      // the raw wish so direct/no-model route matches remain eligible.
      const studioContext = user.id === game.ownerId && !by
        ? await interruptible(abort.signal, async () => redactDiagnostic((await studioBriefContext(game.id,user.id,text,tracked?.mentor===true,detachedOptions?.studioBrief)).slice(0,6000)))
        : '';
      if (tracked) {
        if ((await interruptible(abort.signal, () => getGame(game.id)))?.draft !== tracked.base) throw new HttpError(409, 'The draft changed. Review your context.');
        receipt = journal.create(game.id, user.id, text, tracked);
        running.get(game.id)!.runId = tracked.runId;
      }
      abort.signal.throwIfAborted();
      if (detached) {
        // Roadmap stages may spend only a funded project's remaining daily
        // balance. Check and reserve atomically in the ledger, not with an
        // earlier view() precheck that can race the owner switching Budget off.
        purse = ledger.hold(game.id, 'wish', text, undefined, by, true) ?? undefined;
        if (!purse) throw new HttpError(402, 'An enabled funded project budget is required for this roadmap');
      } else if (module.genieMode(user.id) !== 'subscription') purse = hold(game, 'wish', text, by); // their own plan costs no budget
      await interruptible(abort.signal, () => takeGenieRun(user.id, ip, o.perUser, o.perIp, o.overall, !detached && o.unlimited?.has(user.id)));
      const guest = await o.guestLimit?.(user.id) ?? null;
      if (guest !== null) await interruptible(abort.signal, () => guestWish(user.id, ip, guest, true));
      abort.signal.throwIfAborted();
      transport?.open();
      const transmit = (e: GenieEvent) => transport?.transmit(safeRunEvent(e));
      const emit = (e: GenieEvent) => {
        const safe = safeRunEvent(e);
        if (receipt) journal.event(receipt, safe);
        transmit(safe);
      };
      const settle = () => {
        try { purse?.end(); }
        catch (error) {
          // The code/candidate may already be saved. Do not call it failed
          // because of an independent ledger write, nor claim the hold settled.
          console.error('Wish budget settlement:', redactDiagnostic(String(error)));
          emit({ type: 'status', text: 'Budget settlement could not be confirmed. Check your budget before retrying.' });
        }
      };
      if (transport) beat = setInterval(() => transport.heartbeat(), 15_000);
      try {
        const result = await interruptible(abort.signal, async () => {
          const [code, history, memory, tokenSettings, assets] = await Promise.all([
            readCode(game.id, tracked?.base ?? game.draft), wishHistory(game.id), projectMemory(game.id),
            tokenNote(game.id), listAssets(user.id),
          ]);
          abort.signal.throwIfAborted();
          // Use exactly the code already pinned for this run; no access to another game,
          // private briefing, player saves or a newer revision. The reference index is advisory.
          const version = tracked?.base ?? game.draft;
          const index = !by || by.builder || by.pool
            ? await gameReferences(game.id, version).catch(() => buildReferenceIndex(game.id, version, code)) : undefined;
          abort.signal.throwIfAborted();
          const projectReferences = index ? {version, digest:index.digest, truncated:index.truncated, references:relevantReferences(index,text)} : undefined;
          acceptingEvents = true;
          return module.grantWish({
            gameId: game.id, owner: user.id, purse, code, wish: text + (ctx?.suffix ?? ''), researchWish: text, history, memory, tokenSettings, projectReferences,
            ...(tracked?.intent === 'new-game' || studioStage?.firstPlayable === true ? {requiredGameplay:true} : {}),
            // only an untouched starter may be thrown away: never a remix, never a game with changes
            ...(tracked?.intent === 'new-game' && game.draft === 1 && game.remixOf === undefined ? {starterCode:code} : {}),
            ...(studioContext ? {studioContext} : {}), ...(studioStage ? {studioStage} : {}),
            assets: (await withFacts([...assets].sort((a,b) => Number(ctx?.assetIds.has(b.id) ?? false) - Number(ctx?.assetIds.has(a.id) ?? false)).slice(0, 60))).map(({ id, name, kind, clips, metres, triangles, skeleton, turn, lies, notes }) => ({ triangles, id, name, kind, clips, metres, skeleton, turn, lies, notes })),
            signal: abort.signal,
            // 'done' and 'error' are the server's to send.
            onEvent: (e) => { if (acceptingEvents && !abort.signal.aborted && e.type !== 'done' && e.type !== 'error' && e.type !== 'review') emit(e); },
          });
        });
        acceptingEvents = false;
        abort.signal.throwIfAborted();
        // A provider may return its last passing version when a bounded job
        // stops before finishing. Keep that validated progress, but make the
        // terminal summary truthful even on older clients and after review.
        const note = result.partial === true ? 'Validated partial update; remaining work not completed. ' : '';
        const summary = redactDiagnostic(cleanText(note + cleanText(result.summary, 2000), 2000));
        const remember = result.remember?.slice(0, 3).map((line) => redactDiagnostic(cleanText(line, 200))).filter(Boolean);
        const validTweaks = cleanTweaks(result.tweaks);
        const tweaks = Object.keys(validTweaks).length ? validTweaks : undefined;
        // Final server boundary: even a provider/cache bug cannot save malformed
        // JavaScript. Review and direct-apply use the same validation.
        if (typeof result.code !== 'string' || Buffer.byteLength(result.code) > MAX_CODE_BYTES) throw new HttpError(400, 'Game code is too large');
        checkSyntax(result.code);
        if (result.researchOnly === true) {
          // A source-only request produces no candidate, no new draft revision,
          // no board release, and no hot-update message. Never accept changed
          // code disguised as research-only output.
          if (result.code !== await readCode(game.id, tracked?.base ?? game.draft)) throw new HttpError(400, 'Research-only output cannot modify game code');
          abort.signal.throwIfAborted();
          settle();
          const event = { type: 'done' as const, summary };
          if (receipt) journal.finish(receipt, 'done', event);
          transmit(event);
        } else if (tracked?.review && receipt) {
          settle();
          const event = { type: 'review' as const, summary, ...(result.partial === true ? {partial:true as const} : {}) };
          journal.finish(receipt, 'review', event, { code: result.code, summary, tweaks, remember });
          transmit(event);
        } else {
          running.get(game.id)!.committing = true;
          const version = await saveVersion(game.id, result.code, text.length > 120 ? `${cleanText(text, 117)}...` : cleanText(text, 120), { wish: text, summary, remember }, tracked?.base ?? game.draft, by?.builder ? by.name : undefined);
          if (onSaved) try { await onSaved(version); }
          catch (error) {
            // The immutable version has been committed; a secondary board update
            // failing must not tell the owner to redo the same generation.
            console.error('Wish board update:', redactDiagnostic(String(error)));
            emit({ type: 'status', text: 'Draft saved, but the wish board update failed. Check the board before granting it again.' });
          }
          settle(); // before the page hears it is done, so normal balance refresh is right
          const event = { type: 'done' as const, version, summary, tweaks, ...(result.partial === true ? {partial:true as const} : {}) };
          if (receipt) journal.finish(receipt, 'done', event);
          transmit(event);
        }
      } catch (err) {
        acceptingEvents = false;
        const event = { type: 'error' as const, message: redactDiagnostic(cleanText((err as Error)?.message, 700)) || 'The wish failed' };
        if (receipt) journal.finish(receipt, failurePhase(), event);
        transmit(safeRunEvent(event));
      }
      transport?.close();
      // Retrieve the exact durable receipt, not a reconstructed summary or
      // a bounded history scan that could omit the requested ID.
      return receipt ? journal.get(game.id, user.id, receipt.id).receipt : undefined;
    } catch (e) {
      if (receipt && receipt.status === 'working') journal.finish(receipt, failurePhase(), { type: 'error', message: redactDiagnostic(cleanText((e as Error).message, 700)) || 'The wish failed' });
      // Detached callers consume the terminal receipt whenever the run was
      // journaled. Before creation they receive a typed/safe preflight error.
      if (detached && receipt) return journal.get(game.id,user.id,receipt.id).receipt;
      if (timedOut && !transport?.headersSent()) throw new HttpError(502, 'The genie took too long');
      if (detached && abort.signal.aborted) throw new HttpError(409, redactDiagnostic(cleanText((abort.signal.reason as Error)?.message, 300)) || 'The wish was cancelled.');
      if (detached && !(e instanceof HttpError)) throw new HttpError(502, redactDiagnostic(cleanText((e as Error)?.message, 300)) || 'The Genie could not start that wish');
      throw e;
    } finally {
      acceptingEvents = false;
      unwatch?.();
      clearTimeout(timer);
      clearInterval(beat);
      try { purse?.end(); }
      catch (error) { console.error('Wish budget settlement:', redactDiagnostic(String(error))); }
      finally { release(); }
    }
  }

  return {
    async mode(user?: string) { return (await genie(user))?.genieMode(user) ?? 'off'; },
    isRunning: (gameId: string) => running.has(gameId) || applyingGames.has(gameId),
    abortAll(): void {
      for (const r of running.values()) {
        // A deliberate server stop is not the creator clicking Cancel; preserve
        // that distinction in the durable receipt. An in-flight commit finishes.
        if (r.committing || r.abort.signal.aborted) continue;
        r.interrupted = true;
        r.abort.abort(new Error('The server aborted this run during shutdown. Check the current draft before retrying.'));
      }
    },
    async closeRunLog(): Promise<void> {
      // Await the interruptible job/commit finalizers before closing the journal connection.
      while (running.size || applyingGames.size) await new Promise(r=>setTimeout(r,10));
      journal.close();
    },
    /** Stops the wish of somebody who does not build the game any more. */
    dismiss(gameId: string, userId: string): void {
      const r = running.get(gameId);
      if (r?.user === userId) r.abort.abort(new Error('You do not build this game any more'));
    },
    runHistory(gameId: string, user: User) { return journal.list(gameId, user.id); },
    runReceipt(gameId: string, user: User, runId: string): RunReceipt {
      return journal.get(gameId,user.id,runId).receipt;
    },
    cancelRun(gameId: string, user: User, runId: string): void {
      const r = running.get(gameId);
      if (r?.user === user.id && r.runId === runId && !r.committing) {
        // The exact live ownership tuple also authorizes cancellation before
        // a detached stage has finished preflight and entered the journal.
        r.abort.abort(new Error('The wish was cancelled.'));
        return;
      }
      journal.get(gameId, user.id, runId); // no cross-user or cross-game receipt lookup
      throw new HttpError(409, 'This run is no longer cancellable');
    },
    async candidate(gameId: string, user: User, runId: string) {
      const { receipt, result } = journal.get(gameId, user.id, runId);
      if (receipt.status !== 'review' || !result) throw new HttpError(409, 'No candidate awaiting review');
      return { id: runId, base: receipt.base, before: await readCode(gameId, receipt.base), after: result.code, summary: result.summary, tweaks: result.tweaks, ...(receipt.partial===true ? {partial:true as const} : {}) };
    },
    async resolveCandidate(game: Game, user: User, runId: string, apply: boolean, by?: string) {
      const { receipt, result } = journal.get(game.id, user.id, runId);
      if (receipt.status !== 'review' || !result) throw new HttpError(409, 'No candidate awaiting review');
      if (!apply) { journal.finish(receipt, 'rejected', { type: 'status', text: 'Candidate rejected. Your draft was not changed.' }); return receipt; }
      if (running.has(game.id) || applyingGames.has(game.id) || game.draft !== receipt.base) throw new HttpError(409, 'The draft changed or Genie is busy. Reject or start a new wish against the current revision.');
      journal.beginApply(receipt);
      applyingGames.add(game.id);
      try {
        let version: number;
        try { version = await saveVersion(game.id, result.code, cleanText(receipt.prompt, 120), { wish: receipt.prompt, summary: result.summary, remember: result.remember }, receipt.base, by); }
        catch(e) { journal.restoreReview(receipt, redactDiagnostic(cleanText((e as Error).message, 300))); throw e; }
        journal.finish(receipt, 'done', { type: 'done', version, summary: result.summary, tweaks: result.tweaks, ...(receipt.partial===true ? {partial:true as const} : {}) });
        return receipt;
      } finally { applyingGames.delete(game.id); }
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
        return { ok: r.ok, errors: r.errors, stats: r.stats, gameplay: r.gameplay, autonomousQA:r.autonomousQA, sync:r.sync, screenshot: r.screenshot?.toString('base64') };
      } catch (err) {
        console.error('playtest:', err);
        throw new HttpError(502, (err as Error).message === RESTING ? RESTING : 'The bot could not play this game');
      } finally {
        testing.delete(user.id);
      }
    },

    /** Runs immutable source in the isolated browser. Abort is propagated to browser cleanup. */
    async playtestRevision(user: User, gameId: string, spec: TestSpec, signal: AbortSignal): Promise<Playtest & Receipt & { screenshot?: string; players?: number; messages?: Record<string,number> }> {
      if (testing.has(user.id) || testing.size >= o.concurrency) throw new HttpError(429, 'A bot is already playing. Try again in a moment.');
      testing.add(user.id);
      const started = Date.now();
      try {
        const code = await readCode(gameId, spec.version);
        const digest = digestCode(code);
        let result: Awaited<ReturnType<NonNullable<GenieModule['playtest']>>> | undefined;
        signal.throwIfAborted();
        try {
          const module = await load();
          if (module?.playtest) result = await module.playtest(code, AbortSignal.any([signal, AbortSignal.timeout(90_000)]), spec);
          if (result?.ok) {
            const live = (await getGame(gameId))?.live ?? null;
            const lost = lostChecks(code, live === null || live === spec.version ? null : await readCode(gameId, live));
            if (lost.length) result = { ...result, ok: false, errors: lost };
          }
        } catch (error) {
          if (signal.aborted) throw error;
          if ((error as Error).message === RESTING) throw new HttpError(503, RESTING);
          // A broken/missing runner is not a game failure, nor a passing test.
        }
        signal.throwIfAborted();
        // A declared probe that could not be observed, or a non-converged
        // simulated network with no proven mismatch, is not a release pass.
        // Distinguish missing evidence from an actual mechanic failure.
        const unverifiedQA=result?.autonomousQA?.contract&&result.autonomousQA.checks.some(c=>c.status==='unverified')
          &&!result.autonomousQA.checks.some(c=>c.status==='failed')
          &&result.errors.every(e=>/^Autonomous QA probe .* did not pass \(unverified\)\.$/.test(e));
        const unverifiedSync=result?.ok&&spec.mode==='duo'&&result.sync?.status==='unverified';
        // Mobile and duo tests do not execute desktop geometry probes. A runner
        // may also be unavailable or return a generic gameplay pass. Never
        // mark those as declared QA evidence.
        let declaredQA: ReturnType<typeof readQA>;
        let malformedQA = false;
        try { declaredQA = readQA(code); }
        catch (err) {
          malformedQA = true;
          if (result) result = { ...result, ok: false, errors: [...result.errors, (err as Error).message.slice(0,600)] };
        }
        const qaVerified = !!(declaredQA && spec.mode==='solo' && result?.ok && observedQA(declaredQA, result.autonomousQA));
        const missingQA = !!(declaredQA && spec.mode==='solo' && result?.ok && !qaVerified);
        if (missingQA && result) result = { ...result, ok:false, errors:['Declared autonomous QA probes were not all observed in this solo test.'] };
        const receipt: Receipt = { ...spec, digest, status: malformedQA ? 'failed' : result&&!missingQA&&!unverifiedQA&&!unverifiedSync ? (result.ok ? 'passed':'failed') : 'skipped', at: started, durationMs: Date.now()-started,
          ...(result?.gameplay ? { gameplayContract: result.gameplay.contract } : {}), ...(qaVerified ? {qaVerified:true as const} : {}) };
        return { ...receipt, ok: receipt.status==='passed', errors: result?.errors ?? ['The isolated browser could not run this test. No result was recorded as passing.'],
          stats: result?.stats, gameplay: result?.gameplay, autonomousQA:result?.autonomousQA, sync:result?.sync, screenshot: result?.screenshot?.toString('base64'), players: result?.players, messages: result?.messages };
      } finally { testing.delete(user.id); }
    },

    /** A plan costs a model call, so it counts as a wish. */
    async plan(ip: string, user: User, game: Game, text: string, by?: Payer): Promise<string[]> {
      const { abort, release } = claim(ip, user.id, game.id);
      const timer = setTimeout(() => abort.abort(new Error('The genie took too long')), 60_000);
      let purse: Purse | undefined;
      try {
        const module = await interruptible(abort.signal, () => genie(user.id));
        if (!module?.plan) throw new HttpError(503, 'The genie is not available on this server');
        abort.signal.throwIfAborted();
        if (module.genieMode(user.id) === 'subscription') {
          if (by || game.ownerId !== user.id) throw new HttpError(403, 'Personal subscription plans require the owner directly');
        } else purse = hold(game, 'plan', text, by);
        await interruptible(abort.signal, () => takeGenieRun(user.id, ip, o.perUser, o.perIp, o.overall, o.unlimited?.has(user.id)));
        return await interruptible(abort.signal, () => module.plan!(text, abort.signal, purse, user.id));
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(502, redactDiagnostic(cleanText((err as Error)?.message, 700)) || 'The genie could not plan that');
      } finally {
        clearTimeout(timer);
        try { purse?.end(); } finally { release(); }
      }
    },

    async run(req: IncomingMessage, res: ServerResponse, ip: string, user: User, game: Game, text: string,
      onSaved?: (version: number) => Promise<unknown>, by?: Payer, tracked?: WishRequest): Promise<void> {
      const writable = () => !res.writableEnded && !res.destroyed;
      const transport: RunTransport = {
        open() {
          if (!writable()) return;
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'X-Accel-Buffering': 'no',
            'X-Content-Type-Options': 'nosniff',
          });
          res.flushHeaders();
        },
        transmit(e) { if (writable()) res.write(`data: ${JSON.stringify(e)}\n\n`); },
        heartbeat() { if (writable()) res.write(': waiting\n\n'); },
        close() { if (writable()) res.end(); },
        watchDisconnect(f) {
          res.on('close',f); if (res.destroyed) f();
          return () => { res.removeListener('close',f); };
        },
        headersSent: () => res.headersSent,
      };
      await executeRun(ip,user,game,text,onSaved,by,tracked,transport);
    },
    /** Owner-approved roadmap stages use the same execution/commit/journal
     * pipeline without an HTTP transport. Each invocation must have a pinned
     * durable run ID, a funded project budget and its originating address. */
    async runDetached(ip: string, user: User, game: Game, text: string, tracked: WishRequest, by?: Payer, options?: DetachedRunOptions): Promise<RunReceipt> {
      if (!tracked || typeof tracked !== 'object') throw new HttpError(400, 'A tracked roadmap run is required');
      if (typeof text !== 'string' || !text.trim() || text.length > 2000) throw new HttpError(400, 'Invalid roadmap stage wish');
      const request = wishRequest({...tracked},game.draft);
      if (!request) throw new HttpError(400, 'A tracked roadmap run is required');
      const detachedOptions = options ? { ...(options.studioStage ? {studioStage:{...options.studioStage}} : {}), ...(options.studioBrief ? {studioBrief:{...options.studioBrief}} : {}) } : undefined;
      const receipt = await executeRun(ip,user,game,text.trim(),undefined,by,request,undefined,detachedOptions);
      if (!receipt) throw new HttpError(500, 'The roadmap run has no recorded receipt');
      return receipt;
    },
  };
}
export type Wisher = ReturnType<typeof createWisher>;
