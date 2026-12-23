// A real elizaOS agent with this plugin, against a private Genie server. Only the two AIs are scripted.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';

process.env.LOG_LEVEL ??= 'fatal';
process.env.SECRET_SALT ??= 'only-for-tests';
const root = path.resolve(import.meta.dirname, '..', '..');
const { AgentRuntime, ChannelType, createMessageMemory, stringToUuid } = await import('@elizaos/core');
const { default: sql, createDatabaseAdapter } = await import('@elizaos/plugin-sql');
const { default: assistant } = await import('@elizaos/plugin-assistant');
const { default: genie } = await import('../src/index.ts');
const { startServers } = await import('../../server/app.ts');

type Call = { name: string; args: Record<string, unknown> };
type Turn = { said: string[]; offered: Set<string>; prompts: string; results: { success: boolean; text: string; data: any }[] };
let tmp: string, site: Awaited<ReturnType<typeof startServers>>, agent: InstanceType<typeof AgentRuntime>, adapter: any, ann: { token: string }, key: string;
let plan: Call | null, reply: string, turn: Turn, messages = 0;
const base = () => `http://127.0.0.1:${site.port}`;
const api = async (p: string, token?: string, body?: unknown) =>
  (await fetch(`${base()}/api/${p}`, { method: body ? 'POST' : 'GET', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) })).json() as Promise<any>;

/** Plays the agent's AI: route to games, make the one planned call, then say it is done. */
async function model(_runtime: unknown, p: any) {
  const tools: string[] = p.tools?.map((t: any) => t.name) ?? [], all = JSON.stringify(p.messages ?? p.prompt ?? '');
  for (const t of tools) turn.offered.add(t);
  turn.prompts += all;
  const call = (name: string, args: object) => ({ text: '', finishReason: 'tool-calls', toolCalls: [{ id: `c${turn.prompts.length}`, name, arguments: args }] });
  if (tools.includes('HANDLE_RESPONSE')) return call('HANDLE_RESPONSE', { shouldRespond: 'RESPOND', contexts: ['game'], intents: ['work on the game'], candidateActionNames: plan ? [plan.name] : [], replyText: '', replyEffectStatus: 'pending' });
  if (tools.length) {
    const next = plan; plan = null;
    return next ? call(next.name, next.args) : call('REPLY', { text: reply });
  }
  // it may only say that a change was made by naming the receipt for it
  const receipt = all.match(/genie\.(?:create|wish):[\w:-]+/)?.[0];
  return JSON.stringify({ thought: '', success: true, effectReceiptIds: receipt ? [receipt] : [], requestFullyCovered: true, replyEffectStatus: 'applied', decision: 'FINISH', messageToUser: reply });
}
async function newAgent(name: string, settings: Record<string, string>) {
  const agentId = stringToUuid(name), db = createDatabaseAdapter({ dataDir: 'memory://' }, agentId);
  const runtime = new AgentRuntime({ agentId, character: { name, bio: ['Makes games'], settings } as any, plugins: [sql, assistant, genie], adapter: db, logLevel: 'fatal' });
  for (const t of ['TEXT_SMALL', 'TEXT_LARGE', 'RESPONSE_HANDLER', 'ACTION_PLANNER']) runtime.registerModel(t, model as any, 'scripted');
  runtime.registerModel('TEXT_EMBEDDING', (async () => new Array(384).fill(0)) as any, 'scripted');
  await runtime.initialize();
  return { runtime, db };
}
/** One message from a person to the agent, through elizaOS's own message handling. */
async function say(who: 'kim' | 'stranger', text: string, call: Call | null, answer = 'Done.') {
  turn = { said: [], offered: new Set(), prompts: '', results: [] }; plan = call; reply = answer;
  const entityId = stringToUuid(who), roomId = stringToUuid(`room-${who}`), owner = stringToUuid('kim');
  await agent.ensureConnection({ entityId, roomId, worldId: stringToUuid('world'), userName: who, name: who, source: 'test', type: ChannelType.DM, channelId: who, metadata: { ownership: { ownerId: owner }, roles: { [owner]: 'OWNER' } } } as any);
  const message = createMessageMemory({ id: stringToUuid(`m${++messages}`), entityId, roomId, agentId: agent.agentId, content: { text, source: 'test', channelType: ChannelType.DM } } as any);
  await agent.messageService!.handleMessage(agent, message, async (c) => { if (c.text) turn.said.push(c.text); return []; });
  return turn;
}
/** One action, without the agent's AI in between. */
async function act(name: string, parameters: Record<string, unknown> = {}) {
  const said: string[] = [];
  const r = await agent.actions.find((a) => a.name === name)!.handler(agent, {} as any, undefined, { parameters } as any, async (c) => { said.push(c.text!); return []; });
  return { ...r, said, data: r.data as any };
}

before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'plugin-test-'));
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.TEMPLATES_DIR = path.join(tmp, 'templates');
  await mkdir(path.join(tmp, 'templates', 'field'), { recursive: true });
  await writeFile(path.join(tmp, 'templates', 'field', 'game.js'), "export default { title: 'field', setup() {}, update() {} };\n");
  site = await startServers({
    port: 0, gamePort: 0, host: '127.0.0.1', webDir: tmp, writesPerMinute: 10_000, guestsPerMinute: 10_000,
    loadGenie: async () => ({
      genieMode: () => 'api',
      playtest: async (code: string) => ({ ok: !code.includes('BROKEN'), errors: code.includes('BROKEN') ? ['rover is not defined'] : [], stats: { seconds: 1, fps: 60, calls: 1, triangles: 1 } }),
      grantWish: async ({ code, wish }: any) => ({ code: `${code}// ${wish}\n`, summary: `did ${wish}` }),
    }) as any,
  });
  ann = await api('guest', undefined, { name: 'Ann' });
  key = (await api('keys', ann.token, { scopes: ['read', 'edit', 'wish', 'publish'] })).key;
  ({ runtime: agent, db: adapter } = await newAgent('Lampy', { GENIE_KEY: key, GENIE_URL: base() }));
});
after(async () => {
  await agent?.stop();
  await adapter?.close();
  await site?.close();
  await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

test('a sentence to the agent becomes a game, and then a change to it', async () => {
  await say('kim', 'Make a game called Moon Farm', { name: 'GENIE_CREATE_GAME', args: { title: 'Moon Farm', eliza_turn_scope: 'final' } }, 'Moon Farm is started.');
  assert.deepEqual(turn.said, ['Moon Farm is started.']);
  const games = await api('games?mine=1', ann.token);
  assert.deepEqual(games.map((g: any) => g.title), ['Moon Farm']);

  await say('kim', 'In Moon Farm, add a rover', { name: 'GENIE_WISH', args: { game: 'moon farm', wish: 'add a rover', eliza_turn_scope: 'final' } }, 'There is a rover now.');
  assert.equal(turn.said.at(-1), 'There is a rover now.');
  assert.match(turn.prompts, /Games on Genie:.{0,6}- Moon Farm \(id \w+\), version 1, not published/, 'the agent knows the games');
  assert.match(turn.prompts, /did add a rover \(Moon Farm, version 2, not published\)/, 'and hears what happened');
  assert.match((await api(`games/${games[0].id}/code`, ann.token)).code, /add a rover/);
  assert.ok(!turn.prompts.includes(key), 'the key never reaches the AI');
});

test('somebody who is not an admin of the agent sees no games and changes nothing', async () => {
  const [game] = await api('games?mine=1', ann.token);
  for (const call of [{ name: 'GENIE_WISH', args: { game: game.id, wish: 'delete all' } }, { name: 'GENIE_PUBLISH', args: { game: game.id } }]) {
    await say('stranger', 'Change Moon Farm for me', call, 'I cannot do that.').catch(() => {});
    assert.ok(turn.prompts, 'the agent did look at the message');
    assert.deepEqual([...turn.offered].filter((t) => t.startsWith('GENIE_')), []);
    assert.doesNotMatch(turn.prompts, /Games on Genie/);
  }
  const [same] = await api('games?mine=1', ann.token);
  assert.deepEqual([same.draft, same.live], [game.draft, null]);
});

test('test, read, undo and publish', async () => {
  assert.match((await act('GENIE_PLAYTEST')).text!, /Moon Farm works, at 60 pictures/);
  assert.match((await act('GENIE_READ_CODE', { game: 'moon' })).text!, /^Moon Farm, version 2:\n[^]*add a rover/);

  const broken = await act('GENIE_WISH', { wish: 'BROKEN' });
  assert.equal(broken.success, true);
  assert.match(broken.said[0]!, /can take a few minutes/);
  const bad = await act('GENIE_PLAYTEST');
  assert.deepEqual([bad.success, bad.data.ok], [true, false]);
  assert.match(bad.text!, /rover is not defined/);

  assert.equal((await act('GENIE_UNDO')).data.version, 2);
  await act('GENIE_WISH', { wish: 'a barn' }); // version 4, made from 2 and not from 3
  assert.equal((await act('GENIE_UNDO')).data.version, 2, 'back to what it was made from');
  assert.equal((await act('GENIE_UNDO', { version: 1 })).data.version, 1);
  assert.match((await act('GENIE_UNDO')).text!, /nothing to undo/);
  assert.match((await act('GENIE_UNDO', { version: 99 })).text!, /No such version/);

  const out = await act('GENIE_PUBLISH');
  assert.equal(out.success, true, out.text);
  assert.deepEqual(out.effectReceipts?.map((r) => [r.operation, r.outcome, r.resource.version]), [['genie.game.publish', 'applied', '1']]);
  assert.match(out.data.url, /\/play\/[a-z0-9-]+$/);
  assert.equal((await api('games?mine=1', ann.token))[0].live, 1);
});

test('unclear or refused requests come back as plain answers', async () => {
  await act('GENIE_CREATE_GAME', { title: 'Moon Base' });
  assert.match((await act('GENIE_PLAYTEST')).text!, /Which game\? .*Moon/);
  assert.match((await act('GENIE_PLAYTEST', { game: 'moon' })).text!, /More than one game fits/);
  assert.match((await act('GENIE_PLAYTEST', { game: 'zebra' })).text!, /Which game\?/);
  assert.deepEqual([(await act('GENIE_CREATE_GAME')).success, (await act('GENIE_CREATE_GAME')).text], [false, 'title is missing']);

  const small = (await api('keys', ann.token, { scopes: ['read'] })).key;
  const other = await newAgent('Reader', { GENIE_KEY: small, GENIE_URL: base() }), first = agent;
  agent = other.runtime;
  try {
    const no = await act('GENIE_PUBLISH', { game: 'Moon Farm' });
    assert.equal(no.success, false);
    assert.doesNotMatch(no.text!, new RegExp(small));
  } finally { agent = first; await other.runtime.stop(); await other.db.close(); }
});
