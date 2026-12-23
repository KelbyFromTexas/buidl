// Meshy: 3D models from words or a picture, and skeletons with a walk and a run. Prices: docs.meshy.ai/api/pricing.
import { HttpError } from '../errors.ts';
import { cleanText } from '../store.ts';
import { download, order, watch } from './common.ts';
import type { Order, Service } from './common.ts';

const CREDITS = { preview: 5, refine: 10, picture: 15, rig: 5 };

export function meshy(o: { key: string; url?: string; creditUsd: number; pollMs: number }): Service {
  const base = o.url ?? 'https://api.meshy.ai/openapi';
  const headers = { Authorization: `Bearer ${o.key}`, 'Content-Type': 'application/json' };
  const usd = (credits: number) => credits * o.creditUsd;
  const file = (url: unknown, signal: AbortSignal) => download(url, (u) => !!o.url || (u.protocol === 'https:' && u.hostname.endsWith('.meshy.ai')), o.pollMs, signal);

  async function task(at: string, body: object, credits: number, job: Order, note: string): Promise<any> {
    job.say(note);
    const { result: id } = await (await order('Meshy', `${base}/${at}`, { method: 'POST', headers, body: JSON.stringify(body) }, job, usd(credits), () => undefined)).json() as { result: string };
    if (!/^[\w-]{1,80}$/.test(String(id))) throw new HttpError(502, 'Meshy gave an unexpected answer');
    return watch(`${base}/${at}/${id}`, headers, o.pollMs, job.signal, (t) => {
      if (t.status === 'SUCCEEDED') {
        if (Number.isFinite(t.consumed_credits)) job.bill(usd(t.consumed_credits - credits)); // what it really took
        return t;
      }
      if (t.status === 'FAILED' || t.status === 'CANCELED') { // not charged by Meshy either
        job.bill(-usd(credits));
        throw new HttpError(502, `Meshy could not make that. ${cleanText(t.task_error?.message, 160)}`.trim());
      }
      job.say(note, Number(t.progress) || 0);
      return undefined;
    });
  }

  return {
    id: 'meshy', name: 'Meshy', makes: ['model', 'rig'],
    price: (kind, _, fromPicture) => usd(kind === 'rig' ? CREDITS.rig : fromPicture ? CREDITS.picture : CREDITS.preview + CREDITS.refine),
    async run(job) {
      const { source, signal } = job;
      if (job.kind === 'rig') {
        const model_url = `data:application/octet-stream;base64,${source!.data.toString('base64')}`;
        const { result } = await task('v1/rigging', { model_url }, CREDITS.rig, job, 'Fitting a skeleton');
        await job.keep(await file(result?.rigged_character_glb_url, signal), 'rigged');
        for (const [url, what] of [[result?.basic_animations?.walking_armature_glb_url, 'walk'], [result?.basic_animations?.running_armature_glb_url, 'run']]) {
          if (url) await job.keep(await file(url, signal), what);
        }
        return;
      }
      // made with few triangles from the start, which suits games better than cutting a heavy model down
      const shape = { model_type: 'smart-topology', ai_model: 'meshy-t2.5', target_polycount: 8000 };
      if (source) {
        const type = { png: 'png', jpg: 'jpeg', webp: 'webp' }[source.asset.id.split('.')[1]!];
        const image_url = `data:image/${type};base64,${source.data.toString('base64')}`;
        return job.keep(await file((await task('v1/image-to-3d', { image_url, should_texture: true, ...shape }, CREDITS.picture, job, 'Sculpting from the picture')).model_urls?.glb, signal));
      }
      const rough = await task('v2/text-to-3d', { mode: 'preview', prompt: job.prompt, ...shape }, CREDITS.preview, job, 'Sculpting');
      return job.keep(await file((await task('v2/text-to-3d', { mode: 'refine', preview_task_id: rough.id }, CREDITS.refine, job, 'Painting')).model_urls?.glb, signal));
    },
  };
}
