#!/usr/bin/env node
// Work on Genie games from outside. One file, nothing to install, Node 20 or newer. Three ways to use it:
//   import { Genie } from './genie.mjs'          in your own program
//   node genie.mjs help                          on the command line
//   node genie.mjs mcp                           as an MCP server, for Claude and other agents
// The key comes from GENIE_KEY (make one on the site under "Outside tools"), the address from GENIE_URL.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

export class GenieError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export class Genie {
  #key;
  /** @param {{ key?: string, url?: string }} [o] */
  constructor({ key = process.env.GENIE_KEY, url = process.env.GENIE_URL || 'http://localhost:8787' } = {}) {
    if (!key) throw new GenieError(0, 'Set GENIE_KEY to a key from the "Outside tools" page');
    const u = new URL(url);
    if (u.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) throw new GenieError(0, 'The address must start with https://, or the key could be read on the way');
    this.#key = key;
    this.url = u.origin;
  }
  async #send(method, route, body) {
    const bytes = body instanceof Uint8Array;
    const res = await fetch(`${this.url}/api/${route}`, {
      method, redirect: 'error',
      headers: { Authorization: `Bearer ${this.#key}`, ...(body === undefined ? {} : { 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' }) },
      body: body === undefined ? undefined : bytes ? body : JSON.stringify(body),
    });
    if (res.ok) return res;
    const said = await res.json().catch(() => null);
    throw new GenieError(res.status, said?.error ?? `The server answered ${res.status}`);
  }
  async #json(method, route, body) { return (await this.#send(method, route, body)).json(); }
  #game(id, rest = '') { return `games/${encodeURIComponent(id)}${rest}`; }

  /** Your games. */
  games() { return this.#json('GET', 'games?mine=1'); }
  game(id) { return this.#json('GET', this.#game(id)); }
  templates() { return this.#json('GET', 'templates'); }
  create(title, template) { return this.#json('POST', 'games', { title, template }); }
  /** The draft: { version, code }. Hand `version` back to save(). */
  code(id) { return this.#json('GET', this.#game(id, '/code')); }
  /** Saves a new draft. Refused when the draft is no longer `base`, so nobody's work is overwritten. */
  save(id, code, base) { return this.#json('PUT', this.#game(id, '/code'), { code, base }); }
  versions(id) { return this.#json('GET', this.#game(id, '/versions')); }
  undo(id, version) { return this.#json('POST', this.#game(id, '/undo'), { version }); }
  /** A bot plays the draft: { ok, errors, stats, screenshot }. */
  test(id) { return this.#json('POST', this.#game(id, '/playtest'), {}); }
  publish(id, version) { return this.#json('POST', this.#game(id, '/publish'), { version }); }
  unpublish(id) { return this.#json('POST', this.#game(id, '/unpublish'), {}); }
  /** Who would be due what part of this game's income. A record: nothing is paid. */
  shares(id) { return this.#json('GET', this.#game(id, '/shares')); }
  /** The token this game launched, its price and stage. Launching and trading are for a person, on the site. */
  token(id) { return this.#json('GET', this.#game(id, '/launch')); }
  /** How to write game code. */
  async docs() { return (await this.#send('GET', 'docs')).text(); }
  assets() { return this.#json('GET', 'assets'); }
  upload(name, bytes) { return this.#json('POST', `assets?name=${encodeURIComponent(name)}`, bytes); }
  addons() { return this.#json('GET', 'addons'); }
  /** Puts a game's own add-ons in your library, so they can go in a pack. */
  keepAddons(game) { return this.#json('POST', 'addons', { game }); }
  packs(q = '', mine = false) { return this.#json('GET', `packs?${new URLSearchParams({ q, ...(mine ? { mine: '1' } : {}) })}`); }
  /** One pack, with the code of its add-ons. */
  pack(id) { return this.#json('GET', `packs/${encodeURIComponent(id)}`); }
  /** Puts a pack in your library, and its add-ons in a game if you name one.
   * Give the terms the person saw as `seen`, { license, share }: it is refused when they have changed since. */
  getPack(id, game, seen) { return this.#json('POST', `packs/${encodeURIComponent(id)}/get`, { game, seen }); }
  /** { title, blurb, license, share, assets: [id], addons: [name], rights: true } */
  sharePack(pack) { return this.#json('POST', 'packs', pack); }

  /** Asks the genie for a change. Takes seconds to minutes; onEvent hears what it is doing. */
  async wish(id, text, onEvent = () => {}) {
    const res = await this.#send('POST', this.#game(id, '/wish'), { text });
    let rest = '';
    let done = null;
    const read = (chunk) => {
      const blocks = (rest + chunk).split('\n\n');
      rest = blocks.pop();
      for (const b of blocks) {
        if (!b.startsWith('data: ')) continue;
        const e = JSON.parse(b.slice(6));
        if (e.type === 'error') throw new GenieError(502, e.message);
        if (e.type === 'done') done = e;
        else onEvent(e);
      }
    };
    const decode = new TextDecoder();
    for await (const chunk of res.body) read(decode.decode(chunk, { stream: true }));
    read('\n\n');
    if (!done) throw new GenieError(502, 'The connection ended before the genie was done');
    return done;
  }
}

const HELP = `node genie.mjs <command>
  games                      your games
  new "Title"                start a game
  pull <game> [folder]       save its code as <folder>/game.js
  push [folder]              send game.js back as a new draft
  test <game>                let a bot play the draft
  wish <game> "text"         ask the genie for a change
  publish <game>             make the draft the one everybody plays
  upload <file>              add a model, picture or sound to your library
  packs [words]              look for packs
  get <pack> [game]          put a pack in your library, and in a game
  docs                       how to write game code
  mcp                        run as an MCP server
Set GENIE_KEY to your key and GENIE_URL to the site (now ${process.env.GENIE_URL || 'http://localhost:8787'}).`;

const COMMANDS = {
  games: { run: async (g) => (await g.games()).map((x) => `${x.id}  ${x.live === null ? 'draft    ' : 'published'}  ${x.title}`).join('\n') || 'No games yet' },
  new: { needs: 1, run: async (g, title) => { const x = await g.create(title); return `${x.id}  ${x.title}`; } },
  pull: { needs: 1, run: async (g, id, dir = id) => {
    const { version, code } = await g.code(id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'game.js'), code);
    await writeFile(path.join(dir, 'genie.json'), `${JSON.stringify({ game: id, version }, null, 2)}\n`);
    return `Version ${version} is in ${path.join(dir, 'game.js')}`;
  } },
  push: { run: async (g, dir = '.') => {
    const note = path.join(dir, 'genie.json');
    const { game, version } = JSON.parse(await readFile(note, 'utf8').catch(() => { throw new GenieError(0, `There is no ${note}. Pull the game first.`); }));
    const saved = await g.save(game, await readFile(path.join(dir, 'game.js'), 'utf8'), version);
    await writeFile(note, `${JSON.stringify({ game, version: saved.version }, null, 2)}\n`);
    return `Saved as version ${saved.version}`;
  } },
  test: { needs: 1, run: async (g, id) => { const r = await g.test(id); if (!r.ok) process.exitCode = 1; return r.ok ? `It works${r.stats ? `, ${r.stats.fps} frames a second` : ''}` : r.errors.join('\n'); } },
  wish: { needs: 2, run: async (g, id, ...words) => { const r = await g.wish(id, words.join(' '), (e) => { if (e.text) console.error(e.text); }); return `${r.summary}${r.version ? ` (version ${r.version})` : ''}`; } },
  publish: { needs: 1, run: async (g, id) => { const x = await g.publish(id); return `${g.url}/play/${x.slug}`; } },
  upload: { needs: 1, run: async (g, file) => { const a = await g.upload(path.basename(file), await readFile(file)); return `${a.id}  ${a.name}`; } },
  packs: { run: async (g, ...q) => (await g.packs(q.join(' '))).map((p) => `${p.id}  ${p.title} by ${p.by}, ${p.license}${p.share ? `, asks ${p.share}% of income` : ''}`).join('\n') || 'No packs match' },
  get: { needs: 1, run: async (g, id, game) => { const r = await g.getPack(id, game); return `${r.pack.title} is in your library${r.version ? ` and in the game, version ${r.version}` : ''}`; } },
  docs: { run: (g) => g.docs() },
};

const str = (description) => ({ type: 'string', description });
const tool = (description, properties, required, run) => ({ description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, run });
const GAME = str('The game id, from list_games');
const TOOLS = {
  list_games: tool('List the games of this account.', {}, [], (g) => g.games()),
  create_game: tool('Start a new game. It is private until published.', { title: str('Its name') }, ['title'], (g, a) => g.create(a.title)),
  read_docs: tool('How to write game code for this engine. Read it before changing code.', {}, [], (g) => g.docs()),
  read_code: tool('Read the code of a game\'s draft, with its version number.', { game: GAME }, ['game'], (g, a) => g.code(a.game)),
  edit_code: tool('Replace one exact piece of a game\'s draft. old_text must occur exactly once.', { game: GAME, old_text: str('The exact text to replace'), new_text: str('What to put there') }, ['game', 'old_text', 'new_text'], async (g, a) => {
    const { version, code } = await g.code(a.game);
    const n = a.old_text ? code.split(a.old_text).length - 1 : 0;
    if (n !== 1) throw new GenieError(0, `old_text occurs ${n} times in the draft; it must occur exactly once`);
    return g.save(a.game, code.replace(a.old_text, () => a.new_text), version);
  }),
  write_code: tool('Save the whole code of a game as a new draft.', { game: GAME, code: str('All of game.js'), version: { type: 'integer', description: 'The version you read; refused if the draft has changed since' } }, ['game', 'code', 'version'], (g, a) => g.save(a.game, a.code, a.version)),
  test_game: tool('Let a bot play the draft and report errors. Do this after every change.', { game: GAME }, ['game'], async (g, a) => {
    const { screenshot, ...r } = await g.test(a.game);
    return { json: r, image: screenshot };
  }),
  undo: tool('Go back to an earlier version of the draft.', { game: GAME, version: { type: 'integer' } }, ['game', 'version'], (g, a) => g.undo(a.game, a.version)),
  ask_genie: tool('Ask the genie to change the game in words. Uses one of the account\'s daily wishes and can take minutes.', { game: GAME, wish: str('What to change') }, ['game', 'wish'], (g, a, tell) => g.wish(a.game, a.wish, (e) => e.text && tell(e.text))),
  publish_game: tool('Make the draft public. Only when the person asked for it.', { game: GAME }, ['game'], (g, a) => g.publish(a.game)),
  list_assets: tool('List the models, pictures and sounds in the library, with the ids that game code uses.', {}, [], async (g) => (await g.assets()).assets),
  search_packs: tool('Look for packs of assets and add-ons other people share, with licence and share of income.', { words: str('What to look for') }, [], (g, a) => g.packs(a.words)),
  get_pack: tool('Put a pack in the library and, if a game is named, its add-ons in that game. Tell the person its licence and share first.', { pack: str('The pack id'), game: GAME }, ['pack'], (g, a) => g.getPack(a.pack, a.game)),
};

/** MCP over standard input and output: one JSON message a line. */
export function serveMcp(genie, input = process.stdin, output = process.stdout) {
  const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
  const write = (m) => output.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  const text = (v) => ({ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) });
  async function call({ name, arguments: args = {}, _meta }) {
    const t = Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
    if (!t) return { content: [text(`There is no tool called ${name}`)], isError: true };
    try {
      for (const [k, v] of Object.entries(t.inputSchema.properties)) {
        if (args[k] === undefined ? t.inputSchema.required.includes(k) : v.type === 'string' ? typeof args[k] !== 'string' : !Number.isInteger(args[k])) throw new GenieError(0, `${k} is missing or not a ${v.type}`);
      }
      let n = 0;
      const tell = (message) => { if (_meta?.progressToken !== undefined) write({ method: 'notifications/progress', params: { progressToken: _meta.progressToken, progress: ++n, message } }); };
      const r = await t.run(genie, args, tell);
      return { content: r?.image ? [text(r.json), { type: 'image', data: r.image, mimeType: 'image/png' }] : [text(r?.json ?? r)] };
    } catch (err) {
      return { content: [text(err.message)], isError: true };
    }
  }
  const answer = async ({ id, method, params = {} }) => {
    if (id === undefined) return; // a notification
    if (method === 'initialize') return write({ id, result: { protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'genie', version: '1.0.0' } } });
    if (method === 'ping') return write({ id, result: {} });
    if (method === 'tools/list') return write({ id, result: { tools: Object.entries(TOOLS).map(([name, { run: _, ...t }]) => ({ name, ...t })) } });
    if (method === 'tools/call') return write({ id, result: await call(params) });
    write({ id, error: { code: -32601, message: `Unknown method ${String(method).slice(0, 60)}` } });
  };
  createInterface({ input }).on('line', (line) => {
    if (!line.trim()) return;
    let m;
    try { m = JSON.parse(line); } catch { return write({ id: null, error: { code: -32700, message: 'Not JSON' } }); }
    if (!m || typeof m !== 'object' || Array.isArray(m)) return write({ id: null, error: { code: -32600, message: 'Not a request' } });
    void answer(m);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [name = 'help', ...args] = process.argv.slice(2);
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  try {
    if (name === 'mcp') serveMcp(new Genie());
    else if (!command || args.length < (command.needs ?? 0)) { console.log(HELP); process.exitCode = name === 'help' ? 0 : 1; }
    else console.log(await command.run(new Genie(), ...args));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
