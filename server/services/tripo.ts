// Tripo, API v3 (v2 was shut down on 2026-10-31): the same jobs as Meshy. Docs and prices: developers.tripo3d.ai.
import { HttpError } from '../errors.ts';
import { cleanText } from '../store.ts';
import { download, order, watch } from './common.ts';
import type { Order, Service } from './common.ts';

const MODEL = 'P1-20260311'; // their models for games: few triangles from the start
const CREDITS = { words: 40, picture: 50, rig: 25, move: 10 };

export function tripo(o: { key: string; url?: string; creditUsd: number; pollMs: number }): Service {
  const base = o.url ?? 'https://openapi.tripo3d.ai/v3';
  const auth = { Authorization: `Bearer ${o.key}` };
  const usd = (credits: number) => credits * o.creditUsd;
  const explain = (_: number, body: any) => ({ 2010: 'Tripo is out of credits', 2008: 'Tripo will not make that. Try something else.' } as Record<number, string>)[body?.code];
  // they name no list of file hosts, so any real https name is taken; never an address inside this network
  const file = (url: unknown, signal: AbortSignal) => download(url, (u) => !!o.url || (u.protocol === 'https:' && !u.port && /\.[a-z]{2,}$/i.test(u.hostname) && !/\.(local|internal|localhost|lan|home|arpa)$/i.test(u.hostname)), o.pollMs, signal);

  async function upload(job: Order): Promise<string> {
    const { asset, data } = job.source!;
    const ext = asset.id.split('.')[1]!;
    const type = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', glb: 'model/gltf-binary' }[ext] ?? 'application/octet-stream';
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(data)], { type }), `source.${ext}`);
    const r = await (await order('Tripo', `${base}/files`, { method: 'POST', headers: auth, body: form }, job, 0, explain)).json() as any;
    if (typeof r?.data?.file_token !== 'string') throw new HttpError(502, 'Tripo gave an unexpected answer');
    return r.data.file_token;
  }
  async function task(at: string, body: object, credits: number, job: Order, note: string): Promise<{ id: string; output: any }> {
    job.say(note);
    const made = await (await order('Tripo', `${base}/${at}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, job, usd(credits), explain)).json() as any;
    const id = String(made?.data?.task_id);
    if (made?.code !== 0 || !/^[\w-]{1,80}$/.test(id)) throw new HttpError(502, 'Tripo gave an unexpected answer');
    return watch(`${base}/tasks/${id}`, auth, o.pollMs, job.signal, ({ data: t }) => {
      if (t?.status === 'success') {
        if (Number.isFinite(t.credits_consumed)) job.bill(usd(t.credits_consumed - credits));
        return { id, output: t.output ?? {} };
      }
      if (['failed', 'cancelled', 'banned', 'expired'].includes(t?.status)) { // not charged by Tripo either
        job.bill(-usd(credits));
        throw new HttpError(502, `Tripo could not make that. ${cleanText(t.error_message, 160)}`.trim());
      }
      job.say(note, Number(t?.progress) || 0);
      return undefined;
    });
  }

  return {
    id: 'tripo', name: 'Tripo', makes: ['model', 'rig'],
    handles: (_, o) => !o.more?.length && (o.triangles ?? 0) <= 20_000,
    price: (kind, _, fromPicture) => usd(kind === 'rig' ? CREDITS.rig + 2 * CREDITS.move : fromPicture ? CREDITS.picture : CREDITS.words),
    async run(job) {
      const { signal } = job;
      const look = { model: MODEL, texture: true, pbr: true, texture_quality: 'standard', face_limit: Math.round(Math.max(300, job.options?.triangles ?? 8000)) };
      if (job.kind === 'model') {
        const made = job.source
          ? await task('generation/image-to-model', { input: await upload(job), ...look }, CREDITS.picture, job, 'Sculpting from the picture')
          : await task('generation/text-to-model', { prompt: job.prompt, ...look }, CREDITS.words, job, 'Sculpting');
        return job.keep(await file(made.output.model_url, signal));
      }
      const input = await upload(job);
      const { output: check } = await task('animations/rig-check', { input }, 0, job, 'Looking for arms and legs'); // free, so asked first
      if (check.riggable === false || !['biped', undefined].includes(check.rig_type ?? check.topology)) throw new HttpError(502, 'Tripo found no person-shaped body in that model');
      const rig = await task('animations/rig', { input, model: 'v3.0-20260909', rig_type: 'biped', spec: 'mixamo', out_format: 'glb' }, CREDITS.rig, job, 'Fitting a skeleton');
      await job.keep(await file(rig.output.model_url, signal), 'rigged');
      // one move per task: what several at once come back as is not documented
      for (const what of ['walk', 'run']) {
        const move = await task('animations/retarget', { input: rig.id, animation: `preset:${what}`, out_format: 'glb', animate_in_place: true }, CREDITS.move, job, `Teaching it to ${what}`);
        await job.keep(await file(move.output.model_url, signal), what);
      }
    },
  };
}
