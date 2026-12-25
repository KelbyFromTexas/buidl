// How long sculpting takes at each quality. node bench/forge-speed.ts
import { sculpt } from '../engine/forge.js';
import { SWORD, WOLF } from '../test/forge-models.ts';
for (const r of [WOLF, SWORD]) for (const t of [1000, 5000, 25_000, 100_000]) { const a = performance.now(), m = sculpt(r, { triangles: t }); console.log(r.name, t, '->', m.triangles, `${Math.round(performance.now() - a)} ms`); }
