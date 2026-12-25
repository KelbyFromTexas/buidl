// Making files for the library. Free: the genie's own drawings and sound effects, and tidying a model with a local
// Blender. Paid, and off unless the server has a key: the services in server/services, one file each.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { addAsset, assetFile, ownedAsset, readAsset, thumbFile } from './assets.ts';
import type { Asset } from './assets.ts';
import type { User } from './auth.ts';
import { HttpError } from './errors.ts';
import { newId, ROOT, writeAtomic } from './files.ts';
import type { Purse } from './ledger.ts';
import { takePaidRun } from './limits.ts';
import { PAID, VIEWS } from './services/common.ts';
import type { Options, Paid, Service } from './services/common.ts';
import { elevenlabs } from './services/elevenlabs.ts';
import { meshy } from './services/meshy.ts';
import { tripo } from './services/tripo.ts';
import { cleanText } from './store.ts';
import type { GenieLoader } from './wish.ts';

export const MAKES = ['picture', 'effect', 'tidy', 'model', 'rig', 'voice', 'music', 'sound', 'concept', 'texture', 'sculpt', 'adjust', 'motion'] as const;
export type Make = (typeof MAKES)[number];
export type Job = { id: string; kind: Make; name: string; status: 'working' | 'done' | 'failed'; note: string; at: number; assets: string[]; result?: Record<string, unknown> };
const MAX_PROMPT = 600;
/** The Forge studio takes long descriptions; what a service cannot take is said shorter by the genie, never cut. */
const MAX_FORGE_PROMPT = 9000, MESHY_PROMPT = 800, SHEET_PROMPT = 1500;
const FORGE = ['sculpt', 'adjust', 'motion'] as const;
const isForge = (k: Make): k is (typeof FORGE)[number] => (FORGE as readonly string[]).includes(k);
type ForgeBody = { recipe?: unknown; select?: string[]; model?: unknown; rig?: string };
export type MakerOptions = {
  load: GenieLoader;
  /** Counts a free making against the day's wishes. */
  takeFree(userId: string, ip: string): Promise<void>;
  meshyKey?: string; elevenKey?: string; blender?: string | null; paidPerDay: number; paidPerUser: number;
  /** What one of the service's credits costs, in dollars. */
  meshyCreditUsd?: number; tripoCreditUsd?: number;
  tripoKey?: string; meshyUrl?: string; tripoUrl?: string; elevenUrl?: string; pollMs?: number;
};

/** The newest Blender in its usual place on this computer. */
export function findBlender(): string | null {
  if (process.env.GENIE_BLENDER) return process.env.GENIE_BLENDER;
  const base = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Blender Foundation');
  try {
    const newest = readdirSync(base).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((d) => path.join(base, d, 'blender.exe')).find((f) => existsSync(f));
    if (newest) return newest;
  } catch { /* not Windows, or not installed */ }
  return ['/Applications/Blender.app/Contents/MacOS/Blender', '/usr/bin/blender'].find((f) => existsSync(f)) ?? null;
}

export function createMaker(o: MakerOptions) {
  const jobs = new Map<string, Job & { userId: string }>();
  const stop = new AbortController();
  let photos: Promise<unknown> = Promise.resolve();
  const services: Service[] = [];
  const pollMs = o.pollMs ?? 5000;
  if (o.meshyKey) services.push(meshy({ key: o.meshyKey, url: o.meshyUrl, creditUsd: o.meshyCreditUsd ?? 0.02, pollMs }));
  if (o.tripoKey) services.push(tripo({ key: o.tripoKey, url: o.tripoUrl, creditUsd: o.tripoCreditUsd ?? 0.01, pollMs }));
  if (o.elevenKey) services.push(elevenlabs({ key: o.elevenKey, url: o.elevenUrl, voice: process.env.ELEVENLABS_VOICE }));
  /** Everything that costs money here, cheapest first. Voices are priced for the longest text. */
  const offers = (['model', 'rig', 'voice', 'music', 'sound', 'concept', 'texture'] as Paid[]).flatMap((kind) => services.filter((s) => s.makes.includes(kind))
    .map((s) => ({ kind, service: s.id, name: s.name, price: s.price(kind, 'x'.repeat(MAX_PROMPT), false), fromPicture: s.price(kind, 'x'.repeat(MAX_PROMPT), true) })).sort((a, b) => a.price - b.price));
  const paidFor = (kind: Make): kind is Paid => (PAID as readonly string[]).includes(kind);

  async function tidy(source: Asset, signal: AbortSignal): Promise<Buffer> {
    const dir = await mkdtemp(path.join(tmpdir(), 'genie-tidy-'));
    try {
      const from = path.join(dir, 'in.glb'), to = path.join(dir, 'out.glb');
      await writeFile(from, (await readAsset(source.id))!);
      await new Promise<void>((resolve, reject) => {
        // no server secrets in its environment, and no add-ons or start-up files of the developer's
        const env = Object.fromEntries(['SystemRoot', 'TEMP', 'TMP', 'PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
        const child = spawn(o.blender!, ['-b', '--factory-startup', '--offline-mode', '--python-exit-code', '1', '-P', path.join(ROOT, 'tools', 'tidy.py'), '--', from, to, '15000', '1024'],
          { cwd: dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let tail = '';
        for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { tail = (tail + d).slice(-1500); });
        const kill = () => child.kill();
        const timer = setTimeout(kill, 90_000);
        signal.addEventListener('abort', kill, { once: true });
        child.on('error', reject);
        child.on('close', (code) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', kill);
          if (code === 0) resolve();
          else { console.error('blender:', tail); reject(new HttpError(502, 'Blender could not open that model')); }
        });
      });
      return await readFile(to);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function can(userId?: string): Promise<Record<Make, boolean>> {
    const module = await o.load();
    const awake = !!module?.drawPicture && module.genieMode(userId) !== 'off';
    const paid = (kind: Paid) => offers.some((x) => x.kind === kind);
    return { picture: awake, effect: awake, tidy: !!o.blender, model: paid('model'), rig: paid('rig'), voice: paid('voice'), music: paid('music'), sound: paid('sound'), concept: paid('concept'), texture: paid('texture'),
      sculpt: awake && !!module.forge, adjust: awake && !!module.forge, motion: awake && !!module.forge };
  }

  async function work(job: Job, userId: string, prompt: string, source: Asset | null, service: Service | null, signal: AbortSignal, purse?: Purse, options: Options = {}, body: ForgeBody = {}): Promise<void> {
    const keep = async (data: Buffer, name = job.name) => {
      const a = await addAsset(userId, name, data, job.kind);
      job.assets.push(a.id);
      photo(a);
    };
    if (service && paidFor(job.kind)) {
      const most = job.kind === 'concept' ? SHEET_PROMPT : ['model', 'texture'].includes(job.kind) ? MESHY_PROMPT : Infinity;
      if (prompt.length > most) {
        const module = await o.load(), mode = module?.genieMode(userId);
        if (!module?.condense || !mode || mode === 'off') throw new HttpError(400, `This service takes at most ${most} characters`);
        job.note = 'Reading the description';
        prompt = await module.condense(mode, prompt, most, signal, purse);
      }
      return service.run({
        kind: job.kind, prompt, signal, options, source: source && { asset: source, data: (await readAsset(source.id))! },
        say: (note, percent) => { job.note = percent ? `${note} ${Math.round(percent)}%` : note; },
        bill: (dollars) => purse?.spend(dollars),
        keep: (data, what) => keep(data, what ? `${source?.name ?? job.name} ${what}` : job.name),
      });
    }
    if (job.kind === 'tidy') { job.note = 'Tidying in Blender'; return keep(await tidy(source!, signal), `${source!.name} tidy`); }
    const module = (await o.load())!;
    const mode = module?.genieMode(userId);
    if (!mode || mode === 'off') throw new HttpError(503, 'The Genie is not available on this server');
    if (isForge(job.kind)) {
      job.note = { sculpt: 'The genie is modelling', adjust: 'The genie is changing the model', motion: 'The genie is animating' }[job.kind];
      const pictures = [source && { asset: source, data: (await readAsset(source.id))! }, ...(options.more ?? [])].filter((p) => p !== null)
        .map((p) => ({ data: p.data, type: ({ png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const)[p.asset.id.split('.')[1] as 'png'] }));
      job.result = await module.forge!(mode, job.kind, { prompt, ...body, triangles: options.triangles, pictures }, signal, purse);
      return;
    }
    job.note = job.kind === 'picture' ? 'Drawing' : 'Mixing';
    return keep(await (job.kind === 'picture' ? module.drawPicture! : module.makeEffect!)(mode, prompt, signal, purse));
  }

  /** Pictures of models, one at a time and after the answer: nobody waits for them. */
  function photo(a: Asset): void {
    if (a.kind !== 'model' || existsSync(thumbFile(a.id))) return;
    photos = photos.then(async () => {
      if (stop.signal.aborted) return;
      const png = await (await o.load())?.photograph?.(a.id);
      if (png && existsSync(assetFile(a.id))) await writeAtomic(thumbFile(a.id), png);
    }).catch((e) => console.error('photo:', (e as Error).message));
  }

  return {
    can, photo, offers,
    stop: () => stop.abort(new Error('The server is closing')),
    idle: () => photos,
    list: (userId: string): Job[] => [...jobs.values()].filter((j) => j.userId === userId).map(({ userId: _, ...j }) => j),
    async start(user: User, ip: string, body: Record<string, unknown>, hold?: (kind: Exclude<Make, 'tidy'>, what: string, price?: number) => Purse | null): Promise<Job> {
      const kind = MAKES.find((k) => k === body.kind);
      if (!kind) throw new HttpError(400, 'Pick what to make');
      if (!(await can(user.id))[kind]) throw new HttpError(503, 'This server cannot make that yet');
      const source = body.from === undefined ? null : await ownedAsset(user.id, body.from);
      const wants = kind === 'tidy' || kind === 'rig' || kind === 'texture' ? 'model' : source ? 'picture' : null;
      if (wants && source?.kind !== wants) throw new HttpError(400, `Pick a ${wants} from your library`);
      if (source && !['tidy', 'rig', 'model', 'concept', 'texture', 'sculpt'].includes(kind)) throw new HttpError(400, 'That is made from words');
      const prompt = cleanText(body.prompt, ['model', 'concept', 'texture'].includes(kind) || isForge(kind) ? MAX_FORGE_PROMPT : MAX_PROMPT);
      if ((!source || kind === 'texture') && !prompt) throw new HttpError(400, 'Say what it should be');
      const raw = (body.options && typeof body.options === 'object' ? body.options : {}) as Record<string, unknown>;
      const options: Options = {
        ...(typeof raw.triangles === 'number' && Number.isFinite(raw.triangles) ? { triangles: Math.round(Math.min(200_000, Math.max(200, raw.triangles))) } : {}),
        ...(raw.pbr === true ? { pbr: true } : {}), ...(raw.texture === 4096 ? { texture: 4096 as const } : {}),
        ...(raw.pose === 'a-pose' || raw.pose === 't-pose' ? { pose: raw.pose } : {}),
        ...(kind === 'concept' ? { views: VIEWS.filter((v) => Array.isArray(raw.views) && raw.views.includes(v)) } : {}),
      };
      if (kind === 'concept' && !options.views!.length) options.views = ['front'];
      if (Array.isArray(raw.more) && raw.more.length && source && ['model', 'concept', 'sculpt'].includes(kind)) {
        options.more = await Promise.all(raw.more.slice(0, 3).map(async (id) => { const asset = await ownedAsset(user.id, id); if (asset.kind !== 'picture') throw new HttpError(400, 'Pick pictures from your library'); return { asset, data: (await readAsset(asset.id))! }; }));
      }
      const forgeBody: ForgeBody = isForge(kind) ? { ...(body.recipe && typeof body.recipe === 'object' ? { recipe: body.recipe } : {}), ...(Array.isArray(body.select) ? { select: body.select.filter((s) => typeof s === 'string').slice(0, 40) } : {}), ...(body.model && typeof body.model === 'object' ? { model: body.model } : {}), ...(typeof body.rig === 'string' ? { rig: body.rig.slice(0, 20) } : {}) } : {};
      const cost = (s: Service) => s.price(kind as Paid, prompt, !!source, options);
      const able = services.filter((s) => (s.makes as readonly string[]).includes(kind) && (s.handles?.(kind as Paid, options) ?? true)).sort((a, b) => cost(a) - cost(b));
      const service = (body.service === undefined ? able[0] : able.find((s) => s.id === body.service)) ?? null;
      if (!service && (paidFor(kind) || body.service !== undefined)) throw new HttpError(400, 'That service cannot make this here');
      // asked before the button is pressed: nothing is started, held or counted
      if (body.quote === true) return { price: service ? cost(service) : 0, service: service?.name ?? null } as unknown as Job;
      for (const [id, j] of jobs) if (j.status !== 'working' && Date.now() - j.at > 3600_000) jobs.delete(id);
      const busy = [...jobs.values()].filter((j) => j.status === 'working');
      if (busy.some((j) => j.userId === user.id)) throw new HttpError(409, 'One at a time: something is still being made');
      if (busy.length >= 4) throw new HttpError(503, 'The workshop is busy. Try again in a minute.');
      const job = { id: newId(), kind, name: cleanText(source?.name ?? prompt, 40), status: 'working' as Job['status'], note: 'Starting', at: Date.now(), assets: [] as string[], userId: user.id };
      jobs.set(job.id, job); // claimed before the next await
      let purse: Purse | undefined;
      try {
        // the genie's own work on somebody's own Claude plan takes no money; the paid services still do
        const own = !paidFor(kind) && (await o.load())?.genieMode(user.id) === 'subscription';
        if (kind !== 'tidy' && !own) purse = hold?.(kind, job.name, service && paidFor(kind) ? cost(service) : undefined) ?? undefined;
        if (kind === 'picture' || kind === 'effect' || isForge(kind)) await o.takeFree(user.id, ip);
        else if (kind !== 'tidy') await takePaidRun(user.id, o.paidPerUser, o.paidPerDay);
      } catch (e) { jobs.delete(job.id); purse?.end(); throw e; }
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(['model', 'rig', 'concept', 'texture'].includes(kind) ? 30 * 60_000 : isForge(kind) ? 8 * 60_000 : 5 * 60_000)]);
      void work(job, user.id, prompt, source, service, signal, purse, options, forgeBody).finally(() => purse?.end()).then(
        () => { job.status = 'done'; job.note = 'Ready'; },
        (e) => {
          job.status = 'failed';
          const known = e instanceof HttpError || e?.constructor?.name === 'GenieError';
          if (!known) console.error('make: request failed');
          job.note = known ? cleanText(e.message, 300) : signal.aborted ? 'That took too long' : 'That did not work. Try again.';
        },
      );
      const { userId: _, ...open } = job;
      return open;
    },
  };
}
export type Maker = ReturnType<typeof createMaker>;
