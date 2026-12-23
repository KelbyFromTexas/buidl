// Starts the genie in the chats that are set up.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { AgentRuntime, type Plugin } from '@elizaos/core';
import { aboutPlugin } from './about.ts';
import { setup } from './character.ts';

const CHATS = {
  discord: () => import('@elizaos/plugin-discord'),
  telegram: () => import('@elizaos/plugin-telegram'),
  x: () => import('@elizaos/plugin-x'),
};
const { character, chats } = setup(process.env);
const load = async (m: Promise<{ default: unknown }>) => (await m).default as Plugin;
const { default: sql, createDatabaseAdapter } = await import('@elizaos/plugin-sql');
const dataDir = path.resolve(process.env.GENIE_AGENT_DATA ?? 'data');
await mkdir(dataDir, { recursive: true });
const adapter = createDatabaseAdapter({ dataDir }, character.id);
const plugins = [sql, ...await Promise.all([
  load(import('@elizaos/plugin-assistant')), load(import('@elizaos/plugin-anthropic')), load(import('plugin-genie')), ...chats.map((c) => load(CHATS[c]())),
]), aboutPlugin];
const runtime = new AgentRuntime({ agentId: character.id, character, plugins, adapter });

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await runtime.stop();
  await adapter.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
await runtime.initialize();
console.log(`The genie is in: ${chats.join(', ')}`);
if (!process.env.GENIE_ADMINS) console.log('GENIE_ADMINS is empty: she talks, and builds for nobody but the owner of the Discord application.');
