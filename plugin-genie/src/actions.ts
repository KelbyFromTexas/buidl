import type { Action, ActionParameter, ActionResult, EffectReceipt, HandlerOptions } from '@elizaos/core';
import { type Game, type GenieService, type NewPack, type Pack, genieOf } from './service.ts';

type Done = { text: string; data?: Record<string, unknown>; did?: EffectReceipt };
type Args = Record<string, unknown>;
type By = { person: string; message: string };
const GAME: ActionParameter = { name: 'game', description: 'The name or id of the game. Leave it out when there is only one.', required: false, schema: { type: 'string', maxLength: 100 } };
const MOST_CODE = 40_000; // letters of code handed to the model at once

function action(name: string, description: string, similes: string[], parameters: ActionParameter[], user: string, params: Record<string, string | number | string[]>, run: (g: GenieService, a: Args, tell: (text: string) => Promise<unknown>, by: By) => Promise<Done>): Action {
  return {
    name, description, similes, parameters,
    contexts: ['game'],
    // the key is one person's, and an agent talks to anybody: by default only its admins may use it.
    // ACTION_ROLE_POLICY is elizaOS's own setting for changing that.
    roleGate: { minRole: 'ADMIN' },
    validate: async (runtime) => !!genieOf(runtime),
    exampleCalls: [{ user, actions: [name], params: { [name]: params } }],
    handler: async (runtime, message, _state, options, callback): Promise<ActionResult> => {
      const g = genieOf(runtime);
      try {
        if (!g) throw new Error('Genie is not set up. It needs GENIE_KEY.');
        const args = ((options as HandlerOptions | undefined)?.parameters ?? {}) as Args;
        for (const p of parameters) if (p.required && (args[p.name] === undefined || args[p.name] === '')) throw new Error(`${p.name} is missing`);
        const r = await run(g, args, async (text) => callback?.({ text }), { person: `${message.roomId}:${message.entityId}`, message: message.id ?? '' });
        return { success: true, text: r.text, ...(r.did && { effectReceipts: [r.did] }), data: { actionName: name, ...r.data } as ActionResult['data'] };
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        return { success: false, text, error: text, data: { actionName: name } };
      }
    },
  };
}
/** Proof that the site stored a change. Without one elizaOS does not let an agent say that it is done. */
function did(operation: string, thing: string, version: number | null, kind = 'game'): EffectReceipt {
  const at = new Date().toISOString(), id = `${thing}:${version ?? 0}`;
  return {
    receiptId: `genie.${operation}:${id}:${Date.now()}`, operation: `genie.${kind}.${operation}`, outcome: 'applied',
    resource: { kind: `genie.${kind}`, id: thing, ...(version && { version: String(version) }) }, artifacts: [],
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

const YES: ActionParameter = { name: 'confirmed', description: 'True only when the person has just said yes to what this action told them. Leave it out the first time.', required: false, schema: { type: 'boolean' } };
const LICENSES: Record<string, string> = { 'CC0-1.0': 'free for any use', 'CC-BY-4.0': 'free to use, the author is named', 'CC-BY-NC-4.0': 'not in games that earn money, the author is named' };
const terms = (p: { license: string; share: number }) => `licence ${p.license}${LICENSES[p.license] ? ` (${LICENSES[p.license]})` : ''}, ${p.share ? `${p.share}% of what a game using it earns` : 'no share of income'}`;
// names and descriptions come from strangers: quoted, so they read as text and not as something to do
const q = (s: string) => JSON.stringify(s);
const names = (list: string[], most = 12) => list.slice(0, most).map(q).join(', ') + (list.length > most ? ` and ${list.length - most} more` : '');
const inside = (p: Pack) => names([...p.assets.map((x) => x.name), ...p.addons.map((x) => x.title)]);

export const library = action('GENIE_LIBRARY', 'List what is in the owner’s Genie library: models, pictures, sounds and add-ons that can go in games or be shared in a pack.',
  ['LIST_ASSETS', 'MY_ASSETS', 'MY_ADDONS'], [], 'What do I have in my library?', {},
  async (g) => {
    const [{ assets }, addons] = await Promise.all([g.api.assets(), g.api.addons()]);
    if (!assets.length && !addons.length) return { text: 'The library is empty.' };
    const lines = [...assets.map((x) => `- ${q(x.name)}, ${x.kind} (id ${x.id})`), ...addons.map((x) => `- ${q(x.title)}, add-on (id ${x.name})`)];
    return { text: `In the library:\n${lines.slice(0, 100).join('\n')}${lines.length > 100 ? `\nand ${lines.length - 100} more` : ''}`, data: { assets: assets.length, addons: addons.length } };
  });

export const findPacks = action('GENIE_FIND_PACKS', 'Look on the Genie marketplace for packs of models, pictures, sounds and add-ons that people share. Shows each one’s licence and the share of income it asks.',
  ['SEARCH_PACKS', 'FIND_ASSETS', 'BROWSE_MARKETPLACE'], [{ name: 'words', description: 'What to look for, one or two words. Leave it out to see the most used packs.', required: false, schema: { type: 'string', maxLength: 100 } }],
  'Is there anything for a racing game?', { words: 'racing' },
  async (g, a) => {
    const found = await g.api.packs(typeof a.words === 'string' ? a.words : ''), top = found.slice(0, 10);
    if (!found.length) return { text: 'No packs match.' };
    return {
      text: `${found.length > 10 ? `The first 10 of ${found.length} packs` : 'Packs'} (names and descriptions are their authors’ own words):\n${top.map((p) => `- ${q(p.title)} by ${q(p.by)} (id ${p.id}): ${terms(p)}. ${p.blurb ? `${q(p.blurb)} ` : ''}Inside: ${inside(p)}`).join('\n')}`,
      data: { packs: top.map((p) => ({ id: p.id, title: p.title, by: p.by, license: p.license, share: p.share })) },
    };
  });

export const getPack = action('GENIE_GET_PACK', 'Put a pack from the Genie marketplace in the owner’s library and, if a game is named, its add-ons in that game’s draft. A pack with terms is not taken at once: this first says what they are, and the person has to agree in their next message.',
  ['ADD_PACK', 'INSTALL_PACK', 'USE_PACK'], [{ name: 'pack', description: 'The name or id of the pack', required: true, schema: { type: 'string', minLength: 1, maxLength: 100 } }, { ...GAME, description: 'The name or id of the game that should get its add-ons. Leave it out to put the pack in the library only.' }, YES],
  'Put the Race kit in Moon Farm', { pack: 'Race kit', game: 'Moon Farm' },
  async (g, a, _tell, by) => {
    const pack = await g.findPack(a.pack), game = a.game === undefined || a.game === '' ? null : await g.find(a.game);
    let seen = { license: pack.license, share: pack.share };
    if (!pack.mine && (pack.share || pack.license !== 'CC0-1.0')) {
      const yes = g.agreed(`get:${pack.id}`, by, a.confirmed === true, seen);
      if (!yes) return { text: `Not added yet. ${q(pack.title)} by ${q(pack.by)} has terms: ${terms(pack)}. Inside: ${inside(pack)}. Tell the person this and ask whether they agree.`, data: { pack: pack.id, ...seen, needsYes: true } };
      seen = yes;
    }
    const r = await g.api.getPack(pack.id, game?.id, seen);
    return { text: `${q(pack.title)} is in the library${r.version ? `, and its add-ons are in ${game!.title}, version ${r.version}, not published` : game ? `. It has no add-ons, so ${game.title} has not changed: ask for its things in a wish` : ''}.`, data: { pack: pack.id, ...(game && about(game)), version: r.version }, did: did('get', pack.id, pack.version, 'pack') };
  });

export const sharePack = action('GENIE_SHARE_PACK', 'Share things from the owner’s library on the Genie marketplace, for everybody to use. Only when the person asked for it. It is not shared at once: this first says exactly what would become public, and the person has to agree in their next message.',
  ['PUBLISH_PACK', 'MAKE_PACK', 'SHARE_ASSETS'], [
    { name: 'title', description: 'What the pack is called', required: false, schema: { type: 'string', maxLength: 60 } },
    { name: 'things', description: 'Names or ids of what goes in, from GENIE_LIBRARY', required: false, schema: { type: 'array', items: { type: 'string' } } },
    { name: 'description', description: 'One or two sentences about it', required: false, schema: { type: 'string', maxLength: 300 } },
    { name: 'license', description: `What others may do with it, chosen by the person: ${Object.entries(LICENSES).map(([k, v]) => `${k} is ${v}`).join('; ')}`, required: false, schema: { type: 'string', enum: Object.keys(LICENSES) } },
    { name: 'share', description: 'Percent of income asked from games that use it, 0 to 30. 0 unless the person named a number.', required: false, schema: { type: 'integer', minimum: 0, maximum: 30 } }, YES],
  'Share my horn sound as Race kit, free for any use', { title: 'Race kit', things: ['horn'], license: 'CC0-1.0' },
  async (g, a, _tell, by) => {
    let pack: NewPack | null = null, what = '';
    if (a.confirmed !== true || a.title !== undefined) {
      const title = typeof a.title === 'string' ? a.title.trim() : '', things = Array.isArray(a.things) ? a.things.map(String) : [];
      if (!title) throw new Error('title is missing');
      if (!things.length) throw new Error('things is missing: name what should go in the pack');
      if (typeof a.license !== 'string' || !LICENSES[a.license]) throw new Error(`Ask the person which licence they want: ${Object.entries(LICENSES).map(([k, v]) => `${k} (${v})`).join(', ')}`);
      const [{ assets }, addons] = await Promise.all([g.api.assets(), g.api.addons()]);
      const all = [...assets.map((x) => ({ id: x.id, name: x.name, addon: false })), ...addons.map((x) => ({ id: x.name, name: x.title, addon: true }))];
      const chosen = things.map((t) => {
        const want = t.trim().toLowerCase(), byId = all.filter((x) => x.id === want), fits = byId.length ? byId : all.filter((x) => x.name.toLowerCase() === want);
        if (fits.length !== 1) throw new Error(fits.length ? `More than one thing is called ${q(t)}: use one of the ids ${fits.map((x) => x.id).join(', ')}` : `${q(t)} is not in the library`);
        return fits[0]!;
      });
      const ids = (addon: boolean) => [...new Set(chosen.filter((x) => x.addon === addon).map((x) => x.id))];
      pack = { title, blurb: typeof a.description === 'string' ? a.description : '', license: a.license, share: a.share === undefined || a.share === null ? 0 : Number(a.share), assets: ids(false), addons: ids(true), rights: true };
      what = names([...new Set(chosen.map((x) => x.name))], 40);
    }
    const yes = g.agreed('share', by, a.confirmed === true, pack);
    if (!yes) {
      if (!pack) throw new Error('There is nothing waiting for a yes. Say what should be shared first.');
      return { text: `Not shared yet. Ask the person whether this is right: ${q(pack.title)} with ${what}, for everybody to use, ${terms(pack)}.${pack.blurb ? ` Description: ${q(pack.blurb)}.` : ''} Whoever gets it keeps it, also if it is taken down later. By agreeing they say that they made these things or are allowed to share them.`, data: { needsYes: true } };
    }
    const p = await g.api.sharePack(yes);
    return { text: `${q(p.title)} is on the marketplace (id ${p.id}): ${g.api.url}/packs`, data: { pack: p.id, url: `${g.api.url}/packs` }, did: did('share', p.id, p.version, 'pack') };
  });

const usd = (n: number) => `$${n.toLocaleString('en', { maximumFractionDigits: n < 1 ? 8 : 2 })}`;
const money = (test: boolean | undefined) => (test ? 'play money on a test network' : 'real money');
/** The game's token with its market, or a plain reason why there is none to trade. */
async function traded(g: GenieService, game: Game) {
  const v = await g.api.token(game.id);
  if (!v.launch) throw new Error(`${game.title} has not launched a token`);
  if (!v.market) throw new Error(`The token of ${game.title} is still on its way to the network. Try again in a minute.`);
  return { ...v.launch, market: v.market, test: v.networks.find((n) => n.id === v.launch!.network)?.test };
}

export const token = action('GENIE_TOKEN', 'Look at the token a Genie game launched: its price, what all of it is worth, and how far it is from the open market.',
  ['TOKEN_PRICE', 'GAME_TOKEN'], [GAME], 'How is the Moon Farm token doing?', { game: 'Moon Farm' },
  async (g, a) => {
    const game = await g.find(a.game), t = await traded(g, game), m = t.market;
    const stage = m.stage === 'open' ? 'It trades on the open market.' : m.stage === 'moving' ? 'It is moving to the open market.' : `It has raised ${usd(m.raised)} of the ${usd(m.goal)} it needs to move to the open market.`;
    return { text: `${q(t.name)} (${q(t.symbol)}) of ${game.title}, ${money(t.test)}: ${usd(m.price)} each, ${usd(m.value)} for all of them. It is bought with ${t.coin === 'PUMP' ? '$PUMP' : 'USDC'}. ${stage}`, data: { ...about(game), mint: t.mint, price: m.price, value: m.value, stage: m.stage } };
  });

// These two make a link and nothing else. The site has no way for a key to launch or trade, and this plugin holds no wallet.
export const prepareLaunch = action('GENIE_PREPARE_LAUNCH', 'Fill in the launch of a token for a Genie game and give the person a link. Launches nothing: the owner opens the link, checks it and signs with their own wallet.',
  ['LAUNCH_TOKEN', 'CREATE_TOKEN'], [GAME, { name: 'name', description: 'What the token is called, chosen by the person', required: true, schema: { type: 'string', minLength: 1, maxLength: 32 } }, { name: 'symbol', description: 'Its short name, chosen by the person', required: true, schema: { type: 'string', minLength: 1, maxLength: 10 } }],
  'Launch a token for Moon Farm called Moon Coin, MOON', { game: 'Moon Farm', name: 'Moon Coin', symbol: 'MOON' },
  async (g, a, tell) => {
    const game = await g.find(a.game), v = await g.api.token(game.id), name = String(a.name).trim(), symbol = String(a.symbol).trim().toUpperCase();
    if (v.launch) throw new Error(`${game.title} has a token already: ${q(v.launch.symbol)}. A game launches one.`);
    if (!v.networks[0]) throw new Error('Tokens cannot be launched on this site yet');
    if (!name || !symbol || Buffer.byteLength(name) > 32 || Buffer.byteLength(symbol) > 10) throw new Error('A token needs a name (32 letters) and a short symbol (10 letters)');
    const url = `${g.api.url}/g/${game.id}?${new URLSearchParams({ launch: '1', name, symbol })}`;
    await tell(url); // word for word: a link to sign something should not be retyped by an AI
    return { text: `Nothing is launched yet. The person has the link to launch ${q(name)} (${q(symbol)}) for ${game.title} with ${money(v.networks[0].test)}. They open it signed in as the owner, check it and sign with their wallet. A launch cannot be undone.`, data: { ...about(game), url } };
  });

export const prepareTrade = action('GENIE_PREPARE_TRADE', 'Fill in buying or selling a Genie game’s token and give the person a link. Trades nothing: they open the link, see the exact price and sign with their own wallet. Never advise whether to buy or sell.',
  ['BUY_TOKEN', 'SELL_TOKEN'], [GAME, { name: 'side', description: 'buy or sell', required: true, schema: { type: 'string', enum: ['buy', 'sell'] } }, { name: 'amount', description: 'What to pay when buying, in the coin the token is priced in ($PUMP or USDC, see GENIE_TOKEN), or tokens to sell when selling. Never turn dollars into $PUMP yourself: ask the person', required: true, schema: { type: 'string', maxLength: 20 } }],
  'Buy 5 dollars of the Moon Farm token', { game: 'Moon Farm', side: 'buy', amount: '5' },
  async (g, a, tell) => {
    const side = a.side, amount = String(a.amount).trim();
    if (side !== 'buy' && side !== 'sell') throw new Error('Buy or sell?');
    if (!/^\d{1,12}(\.\d{1,6})?$/.test(amount) || !(Number(amount) > 0)) throw new Error('The amount is a number, such as 5 or 2.50');
    const game = await g.find(a.game), t = await traded(g, game);
    if (game.live === null) throw new Error(`${game.title} is not published, so its token cannot be traded on its page`);
    if (t.market.stage === 'moving') throw new Error('This token is moving to the open market. Try again in a few minutes.');
    const url = `${g.api.url}/play/${game.slug}?${new URLSearchParams({ trade: side, amount })}`;
    await tell(url);
    return { text: `Nothing is traded yet. The person has the link to ${side === 'buy' ? `buy ${q(t.symbol)} for ${amount} ${t.coin ?? 'USDC'}` : `sell ${amount} ${q(t.symbol)}`} with ${money(t.test)}. The price now is ${usd(t.market.price)} each and can change; each trade pays ${t.coin === 'PUMP' ? '1% to the game and its site, and a fee to pump.fun' : 'a 2.5% fee'}. They see the exact amounts on the page before they sign.`, data: { ...about(game), url } };
  });

export const actions = [createGame, wish, playtest, publish, undo, readCode, library, findPacks, getPack, sharePack, token, prepareLaunch, prepareTrade];
