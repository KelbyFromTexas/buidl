// Each owner's add-ons, private to them. A block gets in only after it passes the play-test on its own,
// which shows it does not lean on the game it was written in.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { findAddons, installAddon } from '../engine/addons.js';
import type { Addon } from '../engine/addons.js';
import type { Tester } from './types.ts';

const MAX_ADDONS = 50;
const file = (owner: string) => path.join(
  process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data'), 'addons',
  `${createHash('sha256').update(owner).digest('hex').slice(0, 32)}.json`,
);

export async function library(owner: string): Promise<Addon[]> {
  try {
    return JSON.parse(await readFile(file(owner), 'utf8')) as Addon[];
  } catch {
    return [];
  }
}

const BARE = `export default {
  title: 'Add-on check',
  setup(world) { world.kit.terrain(); },
  update() {},
};
`;

let queue: Promise<unknown> = Promise.resolve();

async function put(owner: string, addons: Addon[]): Promise<void> {
  const names = new Set(addons.map((a) => a.name));
  const list = [...(await library(owner)).filter((a) => !names.has(a.name)), ...addons].slice(-MAX_ADDONS);
  await mkdir(path.dirname(file(owner)), { recursive: true });
  await writeFile(`${file(owner)}.tmp`, JSON.stringify(list));
  await rename(`${file(owner)}.tmp`, file(owner));
}

/** Adds add-ons that were tested before, from a pack. */
export function keep(owner: string, addons: Addon[]): Promise<void> {
  const job = queue.then(() => put(owner, addons));
  queue = job.catch(() => {});
  return job;
}

/** Keeps the add-ons this wish wrote or changed. Returns their names. Runs one at a time. */
export function learn(owner: string, code: string, before: string, test: Tester): Promise<string[]> {
  const job = queue.then(async () => {
    const old = new Set(findAddons(before).map((a) => a.block));
    const kept: string[] = [];
    for (const addon of findAddons(code).filter((a) => !old.has(a.block))) {
      if (!(await test(installAddon(BARE, addon))).ok) continue;
      await put(owner, [addon]);
      kept.push(addon.name);
    }
    return kept;
  });
  queue = job.catch(() => {});
  return job;
}
