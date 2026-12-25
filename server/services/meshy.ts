// Meshy: 3D models from words or a picture, and skeletons with a walk and a run. Prices: docs.meshy.ai/api/pricing.
import { HttpError } from '../errors.ts';
import { cleanText } from '../store.ts';
import { download, order, watch } from './common.ts';
import type { Options, Order, Service, View } from './common.ts';

const CREDITS = { preview: 5, refine: 10, picture: 15, rig: 5, fine: 20, view: 3, texture: 10 };
const SMART = 30_000; // the most triangles of the models that are made light from the start
const heavy = (o: Options = {}) => (o.triangles ?? 0) > SMART || (o.more?.length ?? 0) > 0;
const ANGLE: Record<View, string> = {
  front: 'exact front view, facing the viewer', back: 'exact rear view, facing away from the viewer', left: "exact side view in profile, showing the subject's own left side", right: "exact side view in profile, showing the subject's own right side",
  'three-quarter': 'three-quarter view from the front, slightly above', top: 'exact top view, looking straight down', bottom: 'exact view from below, looking straight up',
};
const SHEET = 'Orthographic model reference sheet image of one single subject, whole subject visible with margin, centred, neutral pose, even flat studio light, plain light grey background, no text, no other objects.';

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
    id: 'meshy', name: 'Meshy', makes: ['model', 'rig', 'concept', 'texture'],
    price: (kind, _, fromPicture, options) => usd(kind === 'rig' ? CREDITS.rig : kind === 'texture' ? CREDITS.texture : kind === 'concept' ? CREDITS.view * (options?.views?.length ?? 1)
      : heavy(options) ? CREDITS.fine + CREDITS.refine : fromPicture ? CREDITS.picture : CREDITS.preview + CREDITS.refine),
    async run(job) {
      const { source, signal, options = {} } = job;
      const uri = (s: NonNullable<Order['source']>) => `data:image/${{ png: 'png', jpg: 'jpeg', webp: 'webp' }[s.asset.id.split('.')[1]!]};base64,${s.data.toString('base64')}`;
      if (job.kind === 'concept') { // the first view is drawn from words, the others from that picture, so they show the same thing
        const views = options.views?.length ? options.views : ['front' as View];
        const known = [source, ...(options.more ?? [])].filter((s) => s !== null).map(uri);
        for (const view of views) {
          const ask = { ai_model: 'nano-banana', aspect_ratio: '1:1' };
          const note = `Drawing the ${view} view`;
          const { image_urls } = known.length
            ? await task('v1/image-to-image', { ...ask, prompt: `${SHEET} Show the very same subject as in the reference, with identical proportions, colours, materials and details: ${ANGLE[view]}. ${job.prompt}`, reference_image_urls: known.slice(0, 5) }, CREDITS.view, job, note)
            : await task('v1/text-to-image', { ...ask, prompt: `${SHEET} ${ANGLE[view]}. Subject: ${job.prompt}` }, CREDITS.view, job, note);
          const data = await file(image_urls?.[0], signal);
          await job.keep(data, view);
          if (!known.length) known.push(`data:image/${data[0] === 0x89 ? 'png' : data[0] === 0xff ? 'jpeg' : 'webp'};base64,${data.toString('base64')}`);
        }
        return;
      }
      const maps = { enable_pbr: !!options.pbr, ...(options.texture === 4096 ? { texture_resolution: '4k' } : {}) };
      if (job.kind === 'texture') {
        const model_url = `data:application/octet-stream;base64,${source!.data.toString('base64')}`;
        return job.keep(await file((await task('v1/retexture', { model_url, text_style_prompt: job.prompt, target_formats: ['glb'], ...maps }, CREDITS.texture, job, 'Painting')).model_urls?.glb, signal), 'painted');
      }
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
      const fine = heavy(options), target_polycount = Math.round(Math.min(200_000, Math.max(300, options.triangles ?? 8000)));
      const shape = { ...(fine ? { ai_model: 'meshy-7.1', should_remesh: true } : { model_type: 'smart-topology', ai_model: 'meshy-t2.5' }), target_polycount, ...(options.pose ? { pose_mode: options.pose } : {}), target_formats: ['glb'] };
      if (source && options.more?.length) {
        const { pose_mode: _, ...plain } = shape as Record<string, unknown>;
        return job.keep(await file((await task('v1/multi-image-to-3d', { image_urls: [source, ...options.more].slice(0, 4).map(uri), should_texture: true, ...plain, ...maps }, CREDITS.fine + CREDITS.refine, job, 'Sculpting from the pictures')).model_urls?.glb, signal));
      }
      if (source) {
        return job.keep(await file((await task('v1/image-to-3d', { image_url: uri(source), should_texture: true, ...shape, ...maps }, fine ? CREDITS.fine + CREDITS.refine : CREDITS.picture, job, 'Sculpting from the picture')).model_urls?.glb, signal));
      }
      const rough = await task('v2/text-to-3d', { mode: 'preview', prompt: job.prompt, ...shape }, fine ? CREDITS.fine : CREDITS.preview, job, 'Sculpting');
      return job.keep(await file((await task('v2/text-to-3d', { mode: 'refine', preview_task_id: rough.id, target_formats: ['glb'], ...maps }, CREDITS.refine, job, 'Painting')).model_urls?.glb, signal));
    },
  };
}
