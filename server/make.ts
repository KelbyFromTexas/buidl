// Making files for the library. Free: the genie's own drawings and sound effects, and tidying a model with a local
// Blender. Paid, and off unless the server has a key: Meshy (3D models, rigging) and ElevenLabs (voices, music, effects).
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { addAsset, assetFile, MAX_BYTES, ownedAsset, readAsset, thumbFile } from './assets.ts';
import type { Asset } from './assets.ts';
import type { User } from './auth.ts';
import { HttpError } from './errors.ts';
import { newId, ROOT, writeAtomic } from './files.ts';
import type { Purse } from './ledger.ts';
import { takePaidRun } from './limits.ts';
import { cleanText } from './store.ts';
import type { GenieLoader } from './wish.ts';

export const MAKES = ['picture', 'effect', 'tidy', 'model', 'rig', 'voice', 'music', 'sound'] as const;
export type Make = (typeof MAKES)[number];
export type Job = { id: string; kind: Make; name: string; status: 'working' | 'done' | 'failed'; note: string; at: number; assets: string[] };
export type MakerOptions = {
  load: GenieLoader;
  /** Counts a free making against the day's wishes. */
  takeFree(userId: string, ip: string): Promise<void>;
  meshyKey?: string; elevenKey?: string; blender?: string | null; paidPerDay: number; paidPerUser: number;
  /** What a job costs the game that pays for it, in dollars. */
  prices?: Partial<Record<Make, number>>;
  meshyUrl?: string; elevenUrl?: string; pollMs?: number;
};

/** Adds or takes back the price of one request. */
type Bill = (times: 1 | -1) => void;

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

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
});

async function bytes(res: Response): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += part.length) > MAX_BYTES) throw new HttpError(502, 'The result was too big for a game');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export function createMaker(o: MakerOptions) {
  const jobs = new Map<string, Job & { userId: string }>();
  const stop = new AbortController();
  let photos: Promise<unknown> = Promise.resolve();
  const meshy = o.meshyUrl ?? 'https://api.meshy.ai/openapi';
  const eleven = o.elevenUrl ?? 'https://api.elevenlabs.io';

  /** One request to a paid service. Never repeated by itself: a second try could be charged twice. */
  async function call(service: string, url: string, key: Record<string, string>, body: unknown, signal: AbortSignal, bill?: Bill): Promise<Response> {
    // counted before it leaves: when no answer comes back, the service may well have done the work
    if (body !== undefined) bill?.(1);
    const res = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: { ...key, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal, redirect: 'error' });
    if (res.ok) return res;
    if (body !== undefined) bill?.(-1); // a plain no costs nothing
    console.error(service, res.status, (await res.text().catch(() => '')).slice(0, 300));
    throw new HttpError(502, res.status === 402 ? `${service} is out of credits` : res.status === 401 ? `${service} refused the server's key` : `${service} could not make that (${res.status})`);
  }
  async function meshyTask(at: string, body: unknown, job: Job, signal: AbortSignal, bill: Bill): Promise<any> {
    const key = { Authorization: `Bearer ${o.meshyKey}` };
    const { result: id } = await (await call('Meshy', `${meshy}/${at}`, key, body, signal, bill)).json() as { result: string };
    if (!/^[\w-]{1,80}$/.test(String(id))) throw new HttpError(502, 'Meshy gave an unexpected answer');
    for (;;) {
      await sleep(o.pollMs ?? 5000, signal);
      const res = await fetch(`${meshy}/${at}/${id}`, { headers: key, signal, redirect: 'error' }).catch(() => null);
      if (!res?.ok) continue; // a failed look says nothing about the task itself
      const task = await res.json() as any;
      if (task.status === 'SUCCEEDED') return task;
      if (task.status === 'FAILED' || task.status === 'CANCELED') bill(-1);
      if (task.status === 'FAILED' || task.status === 'CANCELED') throw new HttpError(502, `Meshy could not make that. ${cleanText(task.task_error?.message, 160)}`.trim());
      job.note = `${job.note.replace(/ \d+%$/, '')} ${Math.round(Number(task.progress) || 0)}%`;
    }
  }
  async function download(url: unknown, signal: AbortSignal): Promise<Buffer> {
    const u = new URL(String(url));
    if (!o.meshyUrl && (u.protocol !== 'https:' || !u.hostname.endsWith('.meshy.ai'))) throw new HttpError(502, 'Meshy gave an unexpected address');
    const res = await fetch(u, { signal, redirect: 'error' });
    if (!res.ok) throw new HttpError(502, 'The finished model could not be fetched');
    return bytes(res);
  }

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

  async function able(): Promise<Record<Make, boolean>> {
    const module = await o.load();
    const awake = !!module?.drawPicture && module.genieMode() !== 'off';
    return { picture: awake, effect: awake, tidy: !!o.blender, model: !!o.meshyKey, rig: !!o.meshyKey, voice: !!o.elevenKey, music: !!o.elevenKey, sound: !!o.elevenKey };
  }

  async function work(job: Job, userId: string, prompt: string, source: Asset | null, signal: AbortSignal, purse?: Purse): Promise<void> {
    // the price of a job is shared out over the requests it takes
    const each = (o.prices?.[job.kind] ?? 0) / (job.kind === 'model' && !source ? 2 : 1);
    const bill: Bill = (times) => purse?.spend(times * each);
    const keep = async (data: Buffer, name = job.name) => {
      const a = await addAsset(userId, name, data, job.kind);
      job.assets.push(a.id);
      photo(a);
    };
    const say = (note: string) => { job.note = note; };
    const xi = { 'xi-api-key': o.elevenKey! };
    switch (job.kind) {
      case 'picture': case 'effect': {
        const module = (await o.load())!;
        const mode = module.genieMode() as 'api' | 'claude-cli';
        say(job.kind === 'picture' ? 'Drawing' : 'Mixing');
        return keep(await (job.kind === 'picture' ? module.drawPicture! : module.makeEffect!)(mode, prompt, signal, purse));
      }
      case 'tidy': say('Tidying in Blender'); return keep(await tidy(source!, signal), `${source!.name} tidy`);
      case 'model': {
        // made with few triangles from the start, which suits games better than cutting a heavy model down
        const shape = { model_type: 'smart-topology', ai_model: 'meshy-t2.5', target_polycount: 8000 };
        if (source) {
          say('Sculpting from the picture');
          const type = { png: 'png', jpg: 'jpeg', webp: 'webp' }[source.id.split('.')[1]!];
          const image_url = `data:image/${type};base64,${(await readAsset(source.id))!.toString('base64')}`;
          return keep(await download((await meshyTask('v1/image-to-3d', { image_url, should_texture: true, ...shape }, job, signal, bill)).model_urls?.glb, signal));
        }
        say('Sculpting');
        const rough = await meshyTask('v2/text-to-3d', { mode: 'preview', prompt, ...shape }, job, signal, bill);
        say('Painting');
        return keep(await download((await meshyTask('v2/text-to-3d', { mode: 'refine', preview_task_id: rough.id }, job, signal, bill)).model_urls?.glb, signal));
      }
      case 'rig': {
        say('Fitting a skeleton');
        const model_url = `data:application/octet-stream;base64,${(await readAsset(source!.id))!.toString('base64')}`;
        const { result } = await meshyTask('v1/rigging', { model_url }, job, signal, bill);
        await keep(await download(result?.rigged_character_glb_url, signal), `${source!.name} rigged`);
        for (const [url, what] of [[result?.basic_animations?.walking_armature_glb_url, 'walk'], [result?.basic_animations?.running_armature_glb_url, 'run']]) {
          if (url) await keep(await download(url, signal), `${source!.name} ${what}`);
        }
        return;
      }
      case 'voice': {
        say('Speaking');
        const { voices } = await (await call('ElevenLabs', `${eleven}/v2/voices?page_size=1`, xi, undefined, signal)).json() as { voices: { voice_id: string }[] };
        const voice = process.env.ELEVENLABS_VOICE || voices[0]?.voice_id;
        if (!voice) throw new HttpError(502, 'The ElevenLabs account has no voices');
        return keep(await bytes(await call('ElevenLabs', `${eleven}/v1/text-to-speech/${encodeURIComponent(voice)}`, xi, { text: prompt, model_id: 'eleven_multilingual_v2' }, signal, bill)));
      }
      case 'music': say('Composing'); return keep(await bytes(await call('ElevenLabs', `${eleven}/v1/music`, xi, { prompt, music_length_ms: 30_000, force_instrumental: true }, signal, bill)));
      case 'sound': say('Recording'); return keep(await bytes(await call('ElevenLabs', `${eleven}/v1/sound-generation`, xi, { text: prompt }, signal, bill)));
    }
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
    able, photo,
    stop: () => stop.abort(new Error('The server is closing')),
    idle: () => photos,
    list: (userId: string): Job[] => [...jobs.values()].filter((j) => j.userId === userId).map(({ userId: _, ...j }) => j),
    async start(user: User, ip: string, body: Record<string, unknown>, hold?: (kind: Exclude<Make, 'tidy'>, what: string) => Purse | null): Promise<Job> {
      const kind = MAKES.find((k) => k === body.kind);
      if (!kind) throw new HttpError(400, 'Pick what to make');
      if (!(await able())[kind]) throw new HttpError(503, 'This server cannot make that yet');
      const source = body.from === undefined ? null : await ownedAsset(user.id, body.from);
      const wants = kind === 'tidy' || kind === 'rig' ? 'model' : source ? 'picture' : null;
      if (wants && source?.kind !== wants) throw new HttpError(400, `Pick a ${wants} from your library`);
      if (source && !['tidy', 'rig', 'model'].includes(kind)) throw new HttpError(400, 'That is made from words');
      const prompt = cleanText(body.prompt, 600);
      if (!source && !prompt) throw new HttpError(400, 'Say what it should be');
      for (const [id, j] of jobs) if (j.status !== 'working' && Date.now() - j.at > 3600_000) jobs.delete(id);
      const busy = [...jobs.values()].filter((j) => j.status === 'working');
      if (busy.some((j) => j.userId === user.id)) throw new HttpError(409, 'One at a time: something is still being made');
      if (busy.length >= 4) throw new HttpError(503, 'The workshop is busy. Try again in a minute.');
      const job = { id: newId(), kind, name: cleanText(source?.name ?? prompt, 40), status: 'working' as Job['status'], note: 'Starting', at: Date.now(), assets: [] as string[], userId: user.id };
      jobs.set(job.id, job); // claimed before the next await
      let purse: Purse | undefined;
      try {
        if (kind !== 'tidy') purse = hold?.(kind, job.name) ?? undefined;
        if (kind === 'picture' || kind === 'effect') await o.takeFree(user.id, ip);
        else if (kind !== 'tidy') await takePaidRun(user.id, o.paidPerUser, o.paidPerDay);
      } catch (e) { jobs.delete(job.id); purse?.end(); throw e; }
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(kind === 'model' || kind === 'rig' ? 30 * 60_000 : 5 * 60_000)]);
      void work(job, user.id, prompt, source, signal, purse).finally(() => purse?.end()).then(
        () => { job.status = 'done'; job.note = 'Ready'; },
        (e) => {
          job.status = 'failed';
          const known = e instanceof HttpError || e?.constructor?.name === 'GenieError';
          if (!known) console.error('make:', e);
          job.note = known ? cleanText(e.message, 300) : signal.aborted ? 'That took too long' : 'That did not work. Try again.';
        },
      );
      const { userId: _, ...open } = job;
      return open;
    },
  };
}
export type Maker = ReturnType<typeof createMaker>;
