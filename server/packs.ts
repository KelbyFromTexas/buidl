// Packs: assets and add-ons their author shares, under a licence and with a share of income if they ask for one.
// The terms are copied when somebody gets a pack, so changing them later never touches games that already use it.
// Shares are a written record only. Nothing here can move money.
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { findAddons, installAddon } from '../engine/addons.js';
import type { Addon } from '../engine/addons.js';
import { keep, library } from '../genie/library.ts';
import { adoptAssets, listAssets } from './assets.ts';
import type { Asset } from './assets.ts';
import type { User } from './auth.ts';
import { HttpError } from './errors.ts';
import { dataDir, isId, newId, readJson, withLock, writeAtomic } from './files.ts';
import { findSecret } from './secrets.ts';
import { cleanText, getGame, readCode, saveVersion, setUses } from './store.ts';
import type { Game, Use } from './store.ts';
import { checkSyntax } from './syntax.ts';

export const LICENSES = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-NC-4.0'];
const MAX_SHARE = 30; // percent, one pack
const MAX_SHARES = 50; // percent, all packs of a game together
const MAX_PACKS = 50;
const MAX_ITEMS = 40;

export type Pack = {
  id: string; ownerId: string; by: string; title: string; blurb: string; license: string; share: number;
  version: number; at: number; changed: number; gets: number; removed?: boolean; assets: Asset[]; addons: Addon[];
};
type Got = Use & { version: number; at: number };

const packsDir = () => path.join(dataDir(), 'packs');
const packFile = (id: string) => path.join(packsDir(), `${id}.json`);
const gotFile = (userId: string) => path.join(dataDir(), 'got', `${createHash('sha256').update(userId).digest('hex').slice(0, 32)}.json`);
const readGot = (userId: string) => readJson<Record<string, Got>>(gotFile(userId), {});

// read once per data folder, then kept current by save
const shelves = new Map<string, Promise<Map<string, Pack>>>();
function shelf(): Promise<Map<string, Pack>> {
  const dir = packsDir();
  let s = shelves.get(dir);
  if (!s) {
    s = (async () => {
      const out = new Map<string, Pack>();
      const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => { if (err.code === 'ENOENT') return [] as string[]; throw err; });
      for (const n of names) {
        const p = n.endsWith('.json') ? await readJson<Pack | null>(path.join(dir, n), null).catch(() => null) : null;
        if (p) out.set(p.id, p);
      }
      return out;
    })();
    shelves.set(dir, s);
    s.catch(() => shelves.delete(dir));
  }
  return s;
}
async function save(p: Pack): Promise<void> {
  await writeAtomic(packFile(p.id), JSON.stringify(p));
  (await shelf()).set(p.id, p);
}
async function mustGet(id: string): Promise<Pack> {
  const p = isId(id) ? (await shelf()).get(id) : undefined;
  if (!p || p.removed) throw new HttpError(404, 'No such pack');
  return p;
}

/** What everybody may see. The code of its add-ons comes only when one pack is asked for, to be read before use. */
export const publicPack = ({ ownerId, addons, removed: _, ...p }: Pack, viewer: User | null, code = false) => ({
  ...p, mine: ownerId === viewer?.id, addons: addons.map((a) => (code ? a : { name: a.name, title: a.title })),
});
export const findPack = mustGet;
export async function listPacks(f: { q?: string; ownerId?: string }): Promise<Pack[]> {
  const words = (f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  return [...(await shelf()).values()].filter((p) => {
    const text = [p.title, p.blurb, p.by, ...p.assets.map((a) => `${a.name} ${a.kind}`), ...p.addons.map((a) => a.title)].join(' ').toLowerCase();
    return !p.removed && (f.ownerId === undefined || p.ownerId === f.ownerId) && words.every((w) => text.includes(w));
  }).sort((a, b) => b.gets - a.gets || b.changed - a.changed).slice(0, 100);
}

async function contents(user: User, d: Record<string, unknown>) {
  const title = cleanText(d.title, 60);
  if (!title) throw new HttpError(400, 'Give the pack a name');
  if (d.rights !== true) throw new HttpError(400, 'Confirm that you made this, or are allowed to share it');
  if (!LICENSES.includes(d.license as string)) throw new HttpError(400, `Choose a licence: ${LICENSES.join(', ')}`);
  const share = d.share ?? 0;
  if (!Number.isInteger(share) || (share as number) < 0 || (share as number) > MAX_SHARE) throw new HttpError(400, `The share is a whole number from 0 to ${MAX_SHARE} percent`);
  const names = (v: unknown) => new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  const wantAssets = names(d.assets), wantAddons = names(d.addons);
  if (!wantAssets.size && !wantAddons.size) throw new HttpError(400, 'Put at least one thing in the pack');
  if (wantAssets.size + wantAddons.size > MAX_ITEMS) throw new HttpError(400, `A pack holds at most ${MAX_ITEMS} things`);
  const files = (await listAssets(user.id)).filter((a) => wantAssets.has(a.id));
  const addons = (await library(user.id)).filter((a) => wantAddons.has(a.name));
  if (files.length !== wantAssets.size || addons.length !== wantAddons.size) throw new HttpError(400, 'Some of that is not in your library');
  // someone else's work stays theirs, unless they gave it away for anything
  for (const g of Object.values(await readGot(user.id))) {
    if (g.license === 'CC0-1.0') continue;
    const taken = files.find((a) => g.items.includes(a.id))?.name ?? addons.find((a) => g.items.includes(a.name))?.title;
    if (taken) throw new HttpError(403, `"${taken}" came from the pack "${g.title}" by ${g.by}, so it cannot go into yours`);
  }
  for (const a of addons) {
    const secret = findSecret(a.block);
    if (secret) throw new HttpError(400, `"${a.title}" contains what looks like ${secret}. Anyone could read it.`);
  }
  return { title, blurb: cleanText(d.blurb, 300), license: d.license as string, share: share as number, assets: files, addons };
}

export async function makePack(user: User, d: Record<string, unknown>): Promise<Pack> {
  const c = await contents(user, d);
  return withLock(`packs:${user.id}`, async () => {
    if ((await listPacks({ ownerId: user.id })).length >= MAX_PACKS) throw new HttpError(429, `You can share ${MAX_PACKS} packs`);
    const at = Date.now();
    const p: Pack = { id: newId(), ownerId: user.id, by: cleanText(user.name, 40) || 'Someone', ...c, version: 1, at, changed: at, gets: 0 };
    await save(p);
    return p;
  });
}
async function mine(user: User, id: string): Promise<Pack> {
  const p = await mustGet(id);
  if (p.ownerId !== user.id) throw new HttpError(403, 'Only its author can do that');
  return p;
}
export async function changePack(user: User, id: string, d: Record<string, unknown>): Promise<Pack> {
  await mine(user, id);
  const c = await contents(user, d);
  return withLock(`pack:${id}`, async () => {
    const p = await mine(user, id);
    const next = { ...p, ...c, version: p.version + 1, changed: Date.now() };
    await save(next);
    return next;
  });
}
/** Off the shelf. Whoever has it keeps it. */
export const removePack = (user: User, id: string) => withLock(`pack:${id}`, async () => save({ ...(await mine(user, id)), removed: true }));

/** Puts a pack in the user's library and, if they name a game, its add-ons in the draft. */
export async function getPack(user: User, id: string, game: Game | null, seen?: unknown): Promise<{ pack: Pack; version: number | null }> {
  const pack = await mustGet(id);
  const before = (await readGot(user.id))[id];
  const own = pack.ownerId === user.id;
  // the author may have changed the terms while somebody was reading them; whoever already has it keeps the old ones
  if (seen !== undefined && !own && !before) {
    const { license, share } = (seen ?? {}) as Record<string, unknown>;
    if (license !== pack.license || share !== pack.share) throw new HttpError(409, `The terms of "${pack.title}" have changed: now ${pack.license} and ${pack.share}% of income. Look at them again first.`);
  }
  const mineAlready = new Set((await library(user.id)).filter((a) => !own && !before?.items.includes(a.name)).map((a) => a.name));
  const clash = (names: Set<string>, where: string) => {
    const a = pack.addons.find((x) => names.has(x.name));
    if (a) throw new HttpError(409, `${where} already has an add-on called "${a.name}". Remove or rename it first.`);
  };
  clash(mineAlready, 'Your library');
  let code: string | null = null;
  if (game && pack.addons.length) {
    const draft = await readCode(game.id, game.draft);
    clash(new Set(findAddons(draft).filter((a) => !own && !before?.items.includes(a.name)).map((a) => a.name)), 'That game');
    code = pack.addons.reduce(installAddon, draft);
    checkSyntax(code);
  }
  const added = await adoptAssets(user.id, pack.assets);
  if (pack.addons.length) await keep(user.id, pack.addons);
  if (!own) {
    await withLock(`got:${user.id}`, async () => {
      const got = await readGot(user.id);
      const old = got[id];
      // an update never raises what was agreed to
      got[id] = {
        pack: id, title: pack.title, by: pack.by, license: old?.license ?? pack.license, share: Math.min(old?.share ?? pack.share, pack.share), version: pack.version, at: Date.now(),
        items: [...new Set([...(old?.items ?? []), ...added, ...pack.addons.map((a) => a.name)])],
      };
      await writeAtomic(gotFile(user.id), JSON.stringify(got));
    });
    if (!before) await withLock(`pack:${id}`, async () => { const p = (await shelf()).get(id)!; await save({ ...p, gets: p.gets + 1 }); });
  }
  const version = code === null ? null : await saveVersion(game!.id, code, `Added the pack ${pack.title}`, undefined, game!.draft);
  return { pack, version };
}

/** Works out which packs a version really uses and writes that on the game, for its credits and shares. */
export async function settle(game: Game, version: number): Promise<Use[]> {
  const code = await readCode(game.id, version);
  const names = new Set(findAddons(code).map((a) => a.name));
  const got = await readGot(game.ownerId);
  const known = new Map<string, Use>((game.uses ?? []).map((u) => [u.pack, u])); // a remix brings its own
  for (const { pack, title, by, license, share, items } of Object.values(got)) known.set(pack, { pack, title, by, license, share, items: [...new Set([...items, ...(known.get(pack)?.items ?? [])])] });
  const uses = [...known.values()].filter((u) => u.items.some((i) => (i.includes('.') ? code.includes(i) : names.has(i)))); // an asset id has a dot
  await setUses(game.id, uses);
  return uses;
}

export type Part = { userId: string; name: string; why: string; percent: number };
/** Who is due what part of a game's income. Packs together never take more than half. */
export async function shares(game: Game): Promise<{ parts: Part[]; notForSale: string[] }> {
  const all = await shelf();
  const asked = (game.uses ?? []).filter((u) => u.share > 0 && all.has(u.pack));
  const sum = asked.reduce((n, u) => n + u.share, 0);
  const scale = sum > MAX_SHARES ? MAX_SHARES / sum : 1;
  const parts = asked.map((u) => ({ userId: all.get(u.pack)!.ownerId, name: u.by, why: `the pack ${u.title}`, percent: Math.floor(u.share * scale * 100) / 100 }));
  const rest = Math.round((100 - parts.reduce((n, p) => n + p.percent, 0)) * 100) / 100;
  return {
    parts: [{ userId: game.ownerId, name: 'You', why: 'the game', percent: rest }, ...parts],
    notForSale: (game.uses ?? []).filter((u) => u.license === 'CC-BY-NC-4.0').map((u) => u.title),
  };
}

type Entry = { ref: string; gameId: string; at: number; currency: string; amount: number; parts: { userId: string; why: string; amount: number }[] };
const incomeFile = () => path.join(dataDir(), 'income.json');
/**
 * Writes down who is due what from income that has already arrived. `amount` is in the currency's smallest unit;
 * `ref` names the payment, so the same one is never counted twice. No route calls this: only server code that has
 * itself seen the payment may.
 */
export async function recordIncome(o: { gameId: string; ref: string; amount: number; currency: string }): Promise<Entry> {
  if (!Number.isSafeInteger(o.amount) || o.amount <= 0 || !o.ref || !/^[A-Z0-9]{2,10}$/.test(o.currency)) throw new Error('recordIncome: bad amount, ref or currency');
  return withLock('income', async () => {
    const list = await readJson<Entry[]>(incomeFile(), []);
    const known = list.find((e) => e.ref === o.ref);
    if (known) return known;
    const game = await getGame(o.gameId);
    if (!game) throw new Error('recordIncome: no such game');
    const [owner, ...packs] = (await shares(game)).parts;
    const parts = packs.map((p) => ({ userId: p.userId, why: p.why, amount: Number(BigInt(o.amount) * BigInt(Math.round(p.percent * 100)) / 10_000n) }));
    parts.unshift({ userId: owner!.userId, why: owner!.why, amount: o.amount - parts.reduce((n, p) => n + p.amount, 0) }); // rounding stays with the game
    const entry = { ref: o.ref, gameId: o.gameId, at: Date.now(), currency: o.currency, amount: o.amount, parts };
    await writeAtomic(incomeFile(), JSON.stringify([...list, entry]));
    return entry;
  });
}
export async function earnings(userId: string): Promise<{ currency: string; amount: number; why: string }[]> {
  const sums = new Map<string, { currency: string; amount: number; why: string }>();
  for (const e of await readJson<Entry[]>(incomeFile(), [])) {
    for (const p of e.parts.filter((x) => x.userId === userId)) {
      const key = `${e.currency} ${p.why} ${e.gameId}`;
      const s = sums.get(key) ?? { currency: e.currency, amount: 0, why: p.why };
      s.amount += p.amount;
      sums.set(key, s);
    }
  }
  return [...sums.values()];
}
