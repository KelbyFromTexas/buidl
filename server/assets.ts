// Players' own files: checked models, pictures and sounds. A file is named by the hash of its bytes, so a link never
// changes meaning, browsers and a CDN may keep it for ever, and the same file is stored once.
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './errors.ts';
import { dataDir, readJson, withLock, writeAtomic } from './files.ts';
import { checkModel, type ModelFacts } from './model-check.ts';
import { cleanText } from './store.ts';

export type Kind = 'model' | 'picture' | 'sound';
export type Asset = { id: string; name: string; kind: Kind; size: number; at: number; clips?: string[]; triangles?: number; width?: number; height?: number; made?: string } & Partial<ModelFacts>;
type Facts = { ext: string; kind: Kind } & Pick<Asset, 'clips' | 'triangles' | 'width' | 'height' | keyof ModelFacts>;

export const MAX_BYTES = 20 * 1024 * 1024;
const MAX_OWNED = 300;
const MAX_OWNED_BYTES = 300 * 1024 * 1024;
const MAX_SIDE = 4096;
const MAX_TRIANGLES = 500_000;
const ID = /^[0-9a-f]{32}\.(glb|png|jpg|webp|mp3|ogg|wav)$/;
export const isAssetId = (s: unknown): s is string => typeof s === 'string' && ID.test(s);

const bad = (message: string) => new HttpError(400, message);

function pictureSize(b: Buffer): { ext: string; width: number; height: number } | null {
  if (b.length > 33 && b.readUInt32BE(0) === 0x89504e47 && b.toString('latin1', 12, 16) === 'IHDR') return { ext: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const type = b.toString('latin1', 12, 16);
    if (type === 'VP8X') return { ext: 'webp', width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (type === 'VP8L') { const n = b.readUInt32LE(21); return { ext: 'webp', width: (n & 0x3fff) + 1, height: ((n >>> 14) & 0x3fff) + 1 }; }
    if (type === 'VP8 ') return { ext: 'webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    return null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      if (marker === 0xff) { i++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { ext: 'jpg', width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}
/** A small file can unpack into gigabytes of pixels, so the size is read before any browser sees it. */
function picture(b: Buffer) {
  const p = pictureSize(b);
  if (!p) return null;
  if (!p.width || !p.height || p.width > MAX_SIDE || p.height > MAX_SIDE) throw bad(`Pictures can be at most ${MAX_SIDE} pixels a side`);
  return p;
}

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
function model(b: Buffer): Facts {
  const broken = bad('That .glb file is damaged');
  if (b.length < 20 || b.readUInt32LE(4) !== 2 || b.readUInt32LE(8) !== b.length || b.toString('latin1', 16, 20) !== 'JSON') throw broken;
  const end = 20 + b.readUInt32LE(12);
  if (end > b.length) throw broken;
  let j: any;
  try { j = JSON.parse(b.toString('utf8', 20, end)); } catch { throw broken; }
  if (!j || typeof j !== 'object') throw broken;
  if ([...list(j.buffers), ...list(j.images)].some((x) => x?.uri !== undefined)) throw bad('The model points at other files. Export it as one .glb with everything inside.');
  const packed = list(j.extensionsRequired).find((e) => /draco|meshopt|basisu/i.test(String(e)));
  if (packed) throw bad(`The model uses ${String(packed).slice(0, 40)} compression, which games cannot open. Export it without compression.`);
  let triangles = 0;
  for (const m of list(j.meshes)) {
    for (const p of list(m?.primitives)) {
      const n = Number(j.accessors?.[p?.indices ?? p?.attributes?.POSITION]?.count);
      if (!Number.isFinite(n) || n < 0) throw broken;
      triangles += Math.round(n / 3);
    }
  }
  if (triangles > MAX_TRIANGLES) throw bad(`The model has ${triangles.toLocaleString('en')} triangles; the most a game can use is ${MAX_TRIANGLES.toLocaleString('en')}`);
  for (const image of list(j.images)) {
    const view = j.bufferViews?.[image?.bufferView];
    const from = end + 8 + (Number(view?.byteOffset) || 0);
    if (!view || !picture(b.subarray(from, from + Number(view.byteLength)))) throw bad('A texture in the model is not a PNG, JPEG or WebP');
  }
  if (end + 8 > b.length || b.toString('latin1', end + 4, end + 7) !== 'BIN') throw broken;
  let facts: ModelFacts;
  try { facts = checkModel(j, b.subarray(end + 8, end + 8 + b.readUInt32LE(end)), (why) => bad(`That .glb file is damaged: ${why}`)); }
  catch (e) { throw e instanceof HttpError ? e : broken; }
  const clips = list(j.animations).slice(0, 40).map((a, i) => cleanText(String(a?.name ?? '').split('|').find((p) => p && !/^(armature|rig|root|scene|base ?layer)$/i.test(p)), 40) || `clip ${i + 1}`);
  return { ext: 'glb', kind: 'model', triangles, ...facts, ...(clips.length ? { clips } : {}) };
}

/** What a file really is, by its bytes: its name and the type the browser claims are never trusted. */
export function inspectFile(b: Buffer): Facts {
  if (b.length > MAX_BYTES) throw new HttpError(413, `Files can be at most ${MAX_BYTES / 1024 / 1024} MB`);
  const start = b.toString('latin1', 0, 4);
  if (start === 'glTF') return model(b);
  if (start === 'OggS') return { ext: 'ogg', kind: 'sound' };
  if (start === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') return { ext: 'wav', kind: 'sound' };
  const p = picture(b);
  if (p) return { ...p, kind: 'picture' };
  if (b.length > 100 && (start.startsWith('ID3') || (b[0] === 0xff && (b[1]! & 0xe6) === 0xe2))) return { ext: 'mp3', kind: 'sound' };
  throw bad('Use a .glb model, a PNG, JPEG or WebP picture, or an MP3, OGG or WAV sound');
}

const filesDir = () => path.join(dataDir(), 'assets');
export const assetFile = (id: string) => path.join(filesDir(), id.slice(0, 2), id);
export const thumbFile = (id: string) => `${assetFile(id)}.thumb.png`;
export const readAsset = (id: string): Promise<Buffer | null> => (isAssetId(id) ? readFile(assetFile(id)).catch(() => null) : Promise.resolve(null));

// a user id can hold any character (did:privy:...), so its hash names the file
const libraryFile = (userId: string) => path.join(dataDir(), 'libraries', `${createHash('sha256').update(userId).digest('hex').slice(0, 32)}.json`);
export const listAssets = (userId: string) => readJson<Asset[]>(libraryFile(userId), []);

export async function addAsset(userId: string, name: unknown, bytes: Buffer, made?: string): Promise<Asset> {
  const { ext, ...facts } = inspectFile(bytes);
  const id = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`;
  return withLock(`library:${userId}`, async () => {
    const all = await listAssets(userId);
    const known = all.find((a) => a.id === id);
    if (known) return known;
    if (all.length >= MAX_OWNED || all.reduce((n, a) => n + a.size, bytes.length) > MAX_OWNED_BYTES) throw new HttpError(429, 'Your library is full. Delete something first.');
    if (!(await stat(assetFile(id)).catch(() => null))) {
      await mkdir(path.dirname(assetFile(id)), { recursive: true });
      await writeAtomic(assetFile(id), bytes);
    }
    const title = cleanText(name, 60).replace(/\.\w{2,4}$/, '').replace(/[<>"`]/g, '') || facts.kind;
    const asset: Asset = { id, name: title, size: bytes.length, at: Date.now(), ...facts, ...(made ? { made } : {}) };
    await writeAtomic(libraryFile(userId), JSON.stringify([asset, ...all]));
    return asset;
  });
}

const older = new Map<string, Promise<Partial<ModelFacts>>>();
/** Adds the measures to models that came in before models were measured, a few at a time. */
export function withFacts(all: Asset[], most = 8): Promise<Asset[]> {
  return Promise.all(all.map(async (a) => {
    if (a.kind !== 'model' || a.metres) return a;
    if (!older.has(a.id)) {
      if (most-- <= 0) return a;
      if (older.size > 5000) older.clear();
      // what was let in stays usable, even if it would be refused today
      older.set(a.id, readAsset(a.id).then((b) => { if (!b) return {}; const { metres, bones, skeleton, turn, lies, notes } = inspectFile(b); return { metres, bones, skeleton, turn, lies, notes }; }).catch(() => ({})));
    }
    return { ...a, ...await older.get(a.id)! };
  }));
}

/** Puts files the server already holds into another library. Returns the ones that were new to it. */
export function adoptAssets(userId: string, assets: Asset[]): Promise<string[]> {
  return withLock(`library:${userId}`, async () => {
    const all = await listAssets(userId);
    const fresh = assets.filter((a) => !all.some((x) => x.id === a.id)).map((a) => ({ ...a, at: Date.now() }));
    if (!fresh.length) return [];
    const next = [...fresh, ...all];
    if (next.length > MAX_OWNED || next.reduce((n, a) => n + a.size, 0) > MAX_OWNED_BYTES) throw new HttpError(429, 'Your library is full. Delete something first.');
    await writeAtomic(libraryFile(userId), JSON.stringify(next));
    return fresh.map((a) => a.id);
  });
}

function change(userId: string, id: string, edit: (a: Asset) => Asset | null): Promise<void> {
  return withLock(`library:${userId}`, async () => {
    const all = await listAssets(userId);
    if (!all.some((a) => a.id === id)) throw new HttpError(404, 'That is not in your library');
    await writeAtomic(libraryFile(userId), JSON.stringify(all.flatMap((a) => (a.id === id ? edit(a) ?? [] : [a]))));
  });
}
export const renameAsset = (userId: string, id: string, name: unknown) => change(userId, id, (a) => ({ ...a, name: cleanText(name, 60).replace(/[<>"`]/g, '') || a.name }));
/** Leaves the library only. The file stays: published games and copies made by others may still show it. */
export const removeAsset = (userId: string, id: string) => change(userId, id, () => null);

export async function ownedAsset(userId: string, id: unknown): Promise<Asset> {
  const a = (await listAssets(userId)).find((x) => x.id === id);
  if (!a) throw new HttpError(404, 'That is not in your library');
  return a;
}
