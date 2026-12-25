import { sculpt } from '../../../engine/forge.js';

self.onmessage = (e: MessageEvent<{ id: number; recipe: unknown }>) => {
  const { id, recipe } = e.data, post = self.postMessage.bind(self) as (m: unknown, t?: Transferable[]) => void;
  try { const made = sculpt(recipe); post({ id, made }, made.parts.flatMap((p) => [p.position.buffer, p.normal.buffer, p.index.buffer, ...(p.color ? [p.color.buffer] : [])])); } catch (err) { post({ id, error: (err as Error).message }); }
};
