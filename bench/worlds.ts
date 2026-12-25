// How fast the engine draws five kinds of game: a realistic forest, an underground facility, a town, a stylized
// platformer and a full room. Each is a small real game, walked through along the same way every time.
//
//   node bench/worlds.ts                       all scenes on WebGL and WebGPU, 1280x720, no frame limit
//   node bench/worlds.ts forest city           only these
//   --size 1920x1080   --profile mobile        another picture size, or the settings a phone gets (not the speed of one!)
//   --save now.json    --against then.json     keep the results, or say what became slower than in an earlier file
//
// Numbers of two PCs cannot be compared. Close other programs that use the graphics card.
import { readFile, writeFile } from 'node:fs/promises';
import type { Browser } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { frames, openGame } from '../test/render-both.ts';

type Point = [number, number];
type World = { file: string; /** walked in the time measured */ way?: Point[]; others?: number };
export const WORLDS: Record<string, World> = {
  forest: { file: 'worlds/forest.js', way: [[0, 5], [4, -14], [-3, -34], [3, -56], [0, -80]] },
  facility: { file: '../games-templates/underground-facility/game.js', way: [[0, -1.5], [0, -5], [0, -9], [-4, -10], [0, -10], [4, -10]] },
  city: { file: 'worlds/city.js', way: [[0, 16], [0, -30], [13, -34], [13, -60], [0, -64], [0, -100]] },
  platformer: { file: 'worlds/platformer.js', way: Array.from({ length: 26 }, (_, i) => [Math.sin(i * 0.8) * 5, -i * 5.2] as Point) },
  crowd: { file: 'worlds/crowd.js', way: [[0, 27], [0, 8]], others: 23 },
};
export type Renderer = 'webgl' | 'webgpu';
export type Row = { world: string; renderer: Renderer; got: string; readyMs: number; frames: number; ms: number; p95: number; worst: number; draws: number; triangles: number; textures: number; tier: string; errors: string[] };

/** Runs in the page: moves the player along the way, the others in circles, and writes down when frames came. */
const WALK = `(way, seconds, others) => new Promise((done) => {
  const g = window.__genie, w = g.world, me = w.me, times = [], parts = [0]; let draws = 0, triangles = 0, was = 0, said = 0;
  for (let i = 1; i < way.length; i++) parts.push(parts[i - 1] + Math.hypot(way[i][0] - way[i - 1][0], way[i][1] - way[i - 1][1]));
  const long = parts.at(-1), began = performance.now(), first = g.frames; let last = first;
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - began) / 1000 / seconds)), d = t * long; let i = 1; while (i < parts.length - 1 && parts[i] < d) i++;
    const k = (d - parts[i - 1]) / (parts[i] - parts[i - 1] || 1), [ax, az] = way[i - 1], [bx, bz] = way[i], x = ax + (bx - ax) * k, z = az + (bz - az) * k, y = w.groundAt(x, z);
    me.pos.set(x, Number.isFinite(y) ? Math.max(y, 0) : me.pos.y, z); if (w.bench) me.pos.y = w.bench(x, z);
    const turn = Math.atan2(ax - bx, az - bz) - me.yaw; me.yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.05;
    if (others && now - said > 100) { said = now; for (let n = 0; n < others; n++) { const a = n * 0.7 + (now - began) / 1000 * (0.35 + n % 3 * 0.1), r = 4 + n % 8 * 1.6; w.receive({ t: 'state', id: 'p' + n, s: { p: [Math.cos(a) * r, 0, Math.sin(a) * r], y: -a + Math.PI } }); } }
    if (g.frames !== last) { if (was) times.push((now - was) / (g.frames - last)); was = now; last = g.frames; draws = Math.max(draws, g.calls); triangles = Math.max(triangles, g.triangles); }
    if (t < 1) return requestAnimationFrame(step);
    const gl = w.renderer.getContext?.(); gl?.finish?.();
    const took = performance.now() - began, s = times.sort((a, b) => a - b), at = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0, q = w.graphics.get();
    done({ frames: g.frames - first, ms: took / Math.max(1, g.frames - first), p95: at(0.95), worst: s.at(-1) ?? 0, draws, triangles, textures: w.renderer.info.memory.textures, tier: q.profile + ' ' + q.tier });
  };
  requestAnimationFrame(step);
})`;

export async function measure(browser: Browser, name: string, renderer: Renderer, o: { size?: { width: number; height: number }; seconds?: number; settle?: number; profile?: string; picture?: string } = {}): Promise<Row> {
  const world = WORLDS[name]!, began = Date.now();
  const { page, errors } = await openGame(browser, await readFile(new URL(world.file, import.meta.url), 'utf8'), renderer, o.size ?? { width: 1280, height: 720 });
  const none = { got: '', readyMs: 0, frames: 0, ms: 0, p95: 0, worst: 0, draws: 0, triangles: 0, textures: 0, tier: '' };
  try {
    if (errors.length) return { world: name, renderer, ...none, errors: errors.slice(0, 5) }; // a broken scene draws nothing, so there is nothing to wait for
    if (o.profile) { await page.goto(`${page.url()}&profile=${o.profile}`); await page.waitForFunction(() => (window as any).__genie?.ready, undefined, { timeout: 60_000 }); }
    const readyMs = Date.now() - began;
    if (world.others) await page.evaluate((n) => { const w = (window as any).__genie.world; for (let i = 0; i < n; i++) w.receive({ t: 'join', player: { id: 'p' + i, name: 'Player ' + i, state: { p: [i % 8, 0, 4 + i / 8], y: 0 } } }); }, world.others);
    const heights = name === 'platformer' ? `(x, z) => { const i = Math.max(0, Math.min(25, -z / 5.2)), h = (k) => Math.sin(k * 0.5) * 1.2 + k * 0.25, a = Math.floor(i), k = i - a; return h(a) + (h(Math.min(25, a + 1)) - h(a)) * k + Math.sin(k * Math.PI) * 1.4; }` : '';
    if (heights) await page.evaluate(`window.__genie.world.bench = ${heights}`);
    // everything that comes in late has come before anything is measured
    await frames(page, 30); await page.evaluate(`(${WALK})(${JSON.stringify(world.way)}, ${o.settle ?? 2.5}, ${world.others ?? 0})`);
    const got = await page.evaluate(`(${WALK})(${JSON.stringify(world.way)}, ${o.seconds ?? 5}, ${world.others ?? 0})`) as Omit<Row, 'world' | 'renderer' | 'got' | 'readyMs' | 'errors'>;
    if (o.picture) await page.screenshot({ path: o.picture });
    const round = (v: number) => Math.round(v * 100) / 100;
    errors.push(...await page.evaluate('window.__genie.errors.map(String)') as string[]);
    return { world: name, renderer, got: await page.evaluate('window.__genie.renderer') as string, readyMs, ...got, ms: round(got.ms), p95: round(got.p95), worst: round(got.worst), errors: [...new Set(errors)].slice(0, 5) };
  } finally { await page.close(); }
}

/** What got worse. Small differences are noise: a quarter more and at least half a millisecond counts, or a fifth more draws or triangles. */
export function slower(then: Row[], now: Row[]): string[] {
  return now.flatMap((n) => {
    const t = then.find((r) => r.world === n.world && r.renderer === n.renderer), at = `${n.world} on ${n.renderer}`;
    if (n.errors.length) return [`${at}: ${n.errors[0]}`];
    if (!t) return [];
    return [...(['ms', 'p95'] as const).filter((k) => n[k] > t[k] * 1.25 && n[k] > t[k] + 0.5).map((k) => `${at}: ${k === 'ms' ? 'a frame' : 'one frame in twenty'} takes ${n[k]} ms, was ${t[k]}`),
      ...(['draws', 'triangles'] as const).filter((k) => n[k] > t[k] * 1.2 + 20).map((k) => `${at}: ${n[k]} ${k}, was ${t[k]}`)];
  });
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2), option = (name: string) => { const i = args.indexOf('--' + name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
  const [width, height] = (option('size') ?? '1280x720').split('x').map(Number) as Point, profile = option('profile'), save = option('save'), against = option('against'), pictures = option('pictures');
  const unknown = args.filter((a) => !WORLDS[a]); if (unknown.length || !width || !height) { console.error('Unknown: ' + unknown.join(' ')); process.exit(2); }
  const browser = await launchChrome({ args: ['--mute-audio', '--disable-gpu-vsync', '--disable-frame-rate-limit'] }), rows: Row[] = [];
  // one at a time: they share the graphics card
  for (const name of args.length ? args : Object.keys(WORLDS)) for (const renderer of ['webgl', 'webgpu'] as const) {
    const r = await measure(browser, name, renderer, { size: { width, height }, profile, ...(pictures && { picture: `${pictures}/${name}-${renderer}.png` }) }); rows.push(r);
    console.log(`${name.padEnd(11)}${r.got.padEnd(8)}${r.ms.toFixed(2).padStart(7)} ms  p95 ${r.p95.toFixed(2).padStart(6)}  worst ${r.worst.toFixed(1).padStart(6)}  ${String(r.draws).padStart(5)} draws ${String(r.triangles).padStart(8)} triangles  ready ${r.readyMs} ms  ${r.tier}${r.errors.length ? '  ERRORS ' + r.errors.join(' | ').slice(0, 300) : ''}`);
  }
  await browser.close();
  if (save) await writeFile(save, JSON.stringify({ width, height, profile, rows }, null, 1) + '\n');
  if (against) { const worse = slower(JSON.parse(await readFile(against, 'utf8')).rows, rows); console.log(worse.length ? 'Slower than before:\n' + worse.join('\n') : 'Nothing is slower than before.'); process.exitCode = worse.length ? 1 : 0; }
}
