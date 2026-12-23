import type { Action, ActionParameter, ActionResult, EffectReceipt, HandlerOptions } from '@elizaos/core';
import { type Game, type GenieService, genieOf } from './service.ts';

type Done = { text: string; data?: Record<string, unknown>; did?: EffectReceipt };
type Args = Record<string, unknown>;
const GAME: ActionParameter = { name: 'game', description: 'The name or id of the game. Leave it out when there is only one.', required: false, schema: { type: 'string', maxLength: 100 } };
const MOST_CODE = 40_000; // letters of code handed to the model at once

function action(name: string, description: string, similes: string[], parameters: ActionParameter[], user: string, params: Record<string, string | number>, run: (g: GenieService, a: Args, tell: (text: string) => Promise<unknown>) => Promise<Done>): Action {
  return {
    name, description, similes, parameters,
    contexts: ['game'],
    // the key is one person's, and an agent talks to anybody: by default only its admins may use it.
    // ACTION_ROLE_POLICY is elizaOS's own setting for changing that.
    roleGate: { minRole: 'ADMIN' },
    validate: async (runtime) => !!genieOf(runtime),
    exampleCalls: [{ user, actions: [name], params: { [name]: params } }],
    handler: async (runtime, _message, _state, options, callback): Promise<ActionResult> => {
      const g = genieOf(runtime);
      try {
        if (!g) throw new Error('Genie is not set up. It needs GENIE_KEY.');
        const args = ((options as HandlerOptions | undefined)?.parameters ?? {}) as Args;
        for (const p of parameters) if (p.required && (args[p.name] === undefined || args[p.name] === '')) throw new Error(`${p.name} is missing`);
        const r = await run(g, args, async (text) => callback?.({ text }));
        return { success: true, text: r.text, ...(r.did && { effectReceipts: [r.did] }), data: { actionName: name, ...r.data } as ActionResult['data'] };
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        return { success: false, text, error: text, data: { actionName: name } };
      }
    },
  };
}
/** Proof that the site stored a change. Without one elizaOS does not let an agent say that it is done. */
function did(operation: string, game: string, version: number | null): EffectReceipt {
  const at = new Date().toISOString(), id = `${game}:${version ?? 0}`;
  return {
    receiptId: `genie.${operation}:${id}:${Date.now()}`, operation: `genie.game.${operation}`, outcome: 'applied',
    resource: { kind: 'genie.game', id: game, ...(version && { version: String(version) }) }, artifacts: [],
    idempotency: { key: null, replayed: false }, observedAt: at, commit: { kind: 'provider_accepted', id, committedAt: at },
  };
}
const about = (g: Game) => ({ game: g.id, title: g.title });

export const createGame = action('GENIE_CREATE_GAME', 'Start a new 3D multiplayer browser game on Genie. It is private until it is published. Follow with GENIE_WISH to turn it into something.',
  ['NEW_GAME', 'START_GAME', 'MAKE_A_GAME'], [{ name: 'title', description: 'What the game is called', required: true, schema: { type: 'string', minLength: 1, maxLength: 60 } }],
  'Make a new game called Moon Farm', { title: 'Moon Farm' },
  async (g, a) => { const x = await g.api.create(String(a.title)); return { text: `${x.title} is started (${x.id}). It is private until you publish it.`, data: about(x), did: did('create', x.id, x.draft) }; });

export const wish = action('GENIE_WISH', 'Change a Genie game by asking for it in plain words: characters, places, rules, looks, sounds. The change is tested before it is kept. Takes up to a few minutes and uses the owner’s wishes or budget, so ask for everything that belongs together in one wish.',
  ['CHANGE_GAME', 'EDIT_GAME', 'ADD_TO_GAME', 'WISH'], [GAME, { name: 'wish', description: 'What should change, complete and in the person’s own words', required: true, schema: { type: 'string', minLength: 3, maxLength: 2000 } }],
  'In Moon Farm, add a rover we can drive', { game: 'Moon Farm', wish: 'Add a rover that players can drive' },
  async (g, a, tell) => {
    const game = await g.find(a.game);
    await tell(`The genie is working on ${game.title}. This can take a few minutes.`);
    const r = await g.api.wish(game.id, String(a.wish));
    return { text: r.version ? `${r.summary} (${game.title}, version ${r.version}, not published)` : r.summary, data: { ...about(game), version: r.version }, ...(r.version && { did: did('wish', game.id, r.version) }) };
  });

export const playtest = action('GENIE_PLAYTEST', 'Let a bot play the draft of a Genie game and report whether it works.',
  ['TEST_GAME', 'CHECK_GAME'], [GAME], 'Does Moon Farm still work?', { game: 'Moon Farm' },
  async (g, a) => {
    const game = await g.find(a.game), r = await g.api.test(game.id);
    return { text: r.ok ? `${game.title} works${r.stats?.fps ? `, at ${Math.round(r.stats.fps)} pictures a second` : ''}.` : `${game.title} has problems:\n${r.errors.slice(0, 5).join('\n').slice(0, 2000)}`, data: { ...about(game), ok: r.ok } };
  });

export const publish = action('GENIE_PUBLISH', 'Make the draft of a Genie game public, for everybody to play. Only when the person clearly asked for it to be published.',
  ['PUBLISH_GAME', 'RELEASE_GAME'], [GAME], 'Publish Moon Farm', { game: 'Moon Farm' },
  async (g, a) => { const game = await g.find(a.game), x = await g.api.publish(game.id); return { text: `${game.title} is public: ${g.api.url}/play/${x.slug}`, data: { ...about(game), url: `${g.api.url}/play/${x.slug}` }, did: did('publish', game.id, game.draft) }; });

export const undo = action('GENIE_UNDO', 'Put the draft of a Genie game back to an earlier version. Without a version, the one before the last change. What is published stays as it is.',
  ['UNDO_GAME', 'REVERT_GAME'], [GAME, { name: 'version', description: 'The number of the version to go back to', required: false, schema: { type: 'integer', minimum: 1 } }],
  'Undo the last change to Moon Farm', { game: 'Moon Farm' },
  async (g, a) => {
    const game = await g.find(a.game);
    // the version this one was made from, which is not always the number before it
    const to = a.version === undefined || a.version === null ? (await g.api.versions(game.id)).find((v) => v.n === game.draft)?.parent ?? 0 : Number(a.version);
    if (!Number.isInteger(to) || to < 1) throw new Error(`${game.title} has nothing to undo`);
    await g.api.undo(game.id, to);
    return { text: `The draft of ${game.title} is back to version ${to}. Version ${game.draft} is kept, in case you want it again.`, data: { ...about(game), version: to }, did: did('undo', game.id, to) };
  });

export const readCode = action('GENIE_READ_CODE', 'Read the code of a Genie game’s draft, to explain how it works or answer questions about it.',
  ['SHOW_GAME_CODE'], [GAME], 'How does scoring work in Moon Farm?', { game: 'Moon Farm' },
  async (g, a) => {
    const game = await g.find(a.game), { version, code } = await g.api.code(game.id);
    return { text: `${game.title}, version ${version}${code.length > MOST_CODE ? `, the first ${MOST_CODE} of ${code.length} letters` : ''}:\n${code.slice(0, MOST_CODE)}`, data: { ...about(game), version } };
  });

export const actions = [createGame, wish, playtest, publish, undo, readCode];
