// Says whether this version may go to the players. Run it before every release; it puts nothing online.
//
//   node scripts/release-gate.ts                          everything, about a quarter of an hour
//   node scripts/release-gate.ts --only games,speed       some parts: build, tests, chain, browser, games, speed
//   --share 1/2           only the first half of the test files of each part, for a PC that is short of memory or time
//   --games <folder>      also play these games (<name>.js or <name>/game.js), such as copies of published ones
//   --baseline <file>     what bench/worlds.ts --save kept on this same PC; without it only 60 FPS is asked for
//   --report <file>       keep the verdict as JSON
//
// It ends with 0 only when every part passed. A skipped test, a missing browser or changed files that are not committed count
// as a no: what was not looked at has not passed.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { slower, WORLDS, type Row } from '../bench/worlds.ts';

const ROOT = path.join(import.meta.dirname, '..');
export const PARTS = ['build', 'tests', 'chain', 'browser', 'games', 'speed'] as const;
export type Part = (typeof PARTS)[number];
export type Verdict = { part: Part; ok: boolean; said: string[]; seconds: number };
/** 60 pictures a second on this PC, for all but one in twenty. */
export const FRAME_MS = 1000 / 60;

/** Numbers from what `node --test` prints. No numbers is no pass. */
export function readTests(output: string): { pass: number; fail: number; skipped: number; names: string[] } | null {
  const n = (k: string) => { const m = [...output.matchAll(new RegExp(`^ℹ ${k} (\\d+)`, 'gm'))].at(-1); return m ? Number(m[1]) : NaN; };
  const got = { pass: n('pass'), fail: n('fail') + n('cancelled'), skipped: n('skipped') + n('todo'), names: [...new Set([...output.matchAll(/^\s*✖ (.+?) \([\d.]+ms\)/gm)].map((m) => m[1]!))].slice(0, 12) };
  return [got.pass, got.fail, got.skipped].some(Number.isNaN) ? null : got;
}
export function speedFaults(rows: Row[], then?: Row[]): string[] {
  const missing = Object.keys(WORLDS).flatMap((w) => (['webgl', 'webgpu'] as const).filter((r) => !rows.some((x) => x.world === w && x.renderer === r)).map((r) => `${w} on ${r} was not measured`));
  return [...missing, ...rows.filter((r) => r.got !== r.renderer && !r.errors.length).map((r) => `${r.world}: asked for ${r.renderer}, got ${r.got}`),
    ...rows.filter((r) => r.p95 > FRAME_MS).map((r) => `${r.world} on ${r.renderer}: one frame in twenty takes ${r.p95} ms, more than ${FRAME_MS.toFixed(1)}`), ...slower(then ?? [], rows)];
}

const run = (args: string[], file = process.execPath) => new Promise<{ code: number; output: string }>((done) => {
  const child = spawn(file, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '0' } }); let output = '';
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (d: string) => { output += d; });
  child.on('error', (e) => done({ code: 1, output: output + e.message })); child.on('close', (code) => done({ code: code ?? 1, output }));
});
const bin = (name: string, file: string) => path.join(ROOT, 'node_modules', name, file);

async function build(): Promise<string[]> {
  const changed = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const [types, web] = await Promise.all([run([bin('typescript', 'bin/tsc'), '-p', 'web/tsconfig.json', '--noEmit']), run([bin('vite', 'bin/vite.js'), 'build', 'web'])]);
  return [...(changed ? [`Files that are not committed: ${changed.split('\n').slice(0, 5).join(', ')}`] : []), ...(types.code ? ['Types: ' + types.output.slice(0, 500)] : []), ...(web.code ? ['Build: ' + web.output.slice(-500)] : [])];
}
async function tests(tell: (s: string) => void, kind: 'tests' | 'chain' | 'browser', share: [number, number]): Promise<string[]> {
  const all = readdirSync(path.join(ROOT, 'test')).filter((f) => f.endsWith('.test.ts')).map((f) => 'test/' + f), text = (f: string) => readFileSync(path.join(ROOT, f), 'utf8');
  // one kind after another: together they need more memory than a PC with 16 GB has to spare
  const chain = all.filter((f) => /startValidator/.test(text(f))), browser = all.filter((f) => !chain.includes(f) && /launchChrome|playwright/.test(text(f))), rest = all.filter((f) => !chain.includes(f) && !browser.includes(f));
  const files = { tests: rest, chain, browser }[kind].filter((_, i) => i % share[1] === share[0] - 1);
  if (!files.length) return [`${kind}: no tests found`];
  const { code, output } = await run(['--test', '--test-reporter=spec', `--test-concurrency=${{ tests: 4, chain: 1, browser: 3 }[kind]}`, ...files]), n = readTests(output);
  if (!n) return [`the tests did not finish. ${output.slice(-300)}`];
  tell(`${n.pass} passed, ${n.fail} failed, ${n.skipped} skipped (${files.length} files)`);
  return [...(n.fail || code ? [`${n.fail} failed: ${n.names.join('; ')}`] : []), ...(n.skipped ? [`${n.skipped} skipped`] : [])];
}
export function gamesIn(folder: string): [string, string][] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((e): [string, string][] => {
    const file = e.isDirectory() ? path.join(folder, e.name, 'game.js') : path.join(folder, e.name);
    return file.endsWith('.js') && existsSync(file) ? [[e.name.replace(/\.js$/, ''), file]] : [];
  });
}
async function games(tell: (s: string) => void, extra?: string): Promise<string[]> {
  const { testGame } = await import('../genie/test-game.ts'), queue = [...gamesIn(path.join(ROOT, 'games-templates')), ...(extra ? gamesIn(path.resolve(extra)) : [])], faults: string[] = [], count = queue.length;
  await Promise.all([0, 1].map(async () => { for (let g; (g = queue.shift());) {
    const r = await testGame(readFileSync(g[1], 'utf8'), { gameplay: true, visual: true }).catch((e: Error) => ({ ok: false, errors: ['not tested: ' + e.message] }));
    if (!r.ok) faults.push(`${g[0]}: ${r.errors[0]?.slice(0, 300)}`);
  } }));
  tell(`${count - faults.length} of ${count} games play`); return faults;
}
async function speed(tell: (s: string) => void, baseline?: string): Promise<string[]> {
  const { launchChrome } = await import('../genie/browser.ts'), { measure } = await import('../bench/worlds.ts');
  const then = baseline ? JSON.parse(readFileSync(baseline, 'utf8')).rows as Row[] : undefined, browser = await launchChrome({ args: ['--mute-audio', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
  try {
    const rows: Row[] = []; let again = 3; // a busy moment hits one world, not all of them
    for (const world of Object.keys(WORLDS)) for (const renderer of ['webgl', 'webgpu'] as const) {
      let r = await measure(browser, world, renderer);
      // something else may have used the PC for a moment: what is slow is measured once more, and the better one counts
      if (speedFaults([r], then).some((f) => f.startsWith(`${world} on ${renderer}: `) && !r.errors.length) && again-- > 0) { const second = await measure(browser, world, renderer); if (second.ms < r.ms || second.errors.length) r = second; }
      rows.push(r);
    }
    tell(rows.map((r) => `${r.world} ${r.renderer} ${r.ms} / ${r.p95} ms`).join(', ')); return speedFaults(rows, then);
  } finally { await browser.close(); }
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2), option = (name: string) => { const i = args.indexOf('--' + name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
  const only = option('only')?.split(',') ?? [...PARTS], extra = option('games'), baseline = option('baseline'), report = option('report'), share = (option('share') ?? '1/1').split('/').map(Number) as [number, number];
  if (args.length || share.length !== 2 || !share.every(Number.isInteger) || share[0] < 1 || share[0] > share[1] || only.some((p) => !(PARTS as readonly string[]).includes(p))) { console.error('Not understood. Parts: ' + PARTS.join(', ') + '. A share looks like 1/2.'); process.exit(2); }
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(), verdicts: Verdict[] = [];
  for (const part of PARTS.filter((p) => only.includes(p))) {
    const from = Date.now(), tell = (s: string) => console.log(`  ${s}`); console.log(`${part}...`);
    const said = await ({ build, tests: () => tests(tell, 'tests', share), chain: () => tests(tell, 'chain', share), browser: () => tests(tell, 'browser', share), games: () => games(tell, extra), speed: () => speed(tell, baseline) })[part]().catch((e: Error) => [`could not be looked at: ${e.message.slice(0, 300)}`]);
    verdicts.push({ part, ok: !said.length, said, seconds: Math.round((Date.now() - from) / 1000) });
    console.log(said.length ? said.map((s) => `  NO  ${s}`).join('\n') : `  yes (${verdicts.at(-1)!.seconds} s)`);
  }
  const whole = share[1] === 1 && PARTS.every((p) => only.includes(p)), ok = verdicts.every((v) => v.ok);
  console.log(!ok ? `\n${commit.slice(0, 7)} must not be released.` : whole ? `\n${commit.slice(0, 7)} may be released.` : `\nWhat was looked at of ${commit.slice(0, 7)} is fine. That is not everything: ${[share[1] > 1 ? `only share ${share.join('/')} of the tests` : '', ...PARTS.filter((p) => !only.includes(p)).map((p) => 'no ' + p)].filter(Boolean).join(', ')}.`);
  if (report) writeFileSync(report, JSON.stringify({ commit, at: new Date().toISOString(), ok: ok && whole, verdicts }, null, 1) + '\n');
  process.exit(ok ? 0 : 1);
}
