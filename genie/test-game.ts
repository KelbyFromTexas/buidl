/**
 * Runs an untrusted game.js inside headless Chrome (never in Node): sandboxed renderer, the same CSP and
 * opaque origin as the real frame, and no network at all. Every request is either answered from disk here or aborted.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Browser, BrowserContext, CDPSession, Route } from 'playwright-core';
import { launchChrome } from './browser.ts';
import { isRemote, remote } from './remote.ts';
import { checkStep, GAMEPLAY_PROBE, observedKeys, parseGameplaySnapshot, parsePhoneScreen, PHONE_PROBE, phoneControls, phoneKeys, readPlaytest, summarizeGameplay } from './gameplay-playtest.ts';
import type { GameplayCheck, GameplayReport, GameplaySnapshot, PhoneScreen, PlaytestStep } from './gameplay-playtest.ts';
import { assetFile, isAssetId } from '../server/assets.ts';
import { madeFile } from '../server/packed.ts';
import { curatedAssetFile, readCuratedAsset } from '../server/curated-assets.ts';
import { webgpuPage } from '../server/webgpu.ts';
import { parseCost, type CostReport } from './scene-cost.ts';
import { checkRenderers, rendererFaults, type Look, type RendererReport } from './renderer-check.ts';
import { frameCsp } from '../server/csp.ts';
import { reviewScreenshots, parseSceneCraft, type SceneCraft } from './visual-review.ts';
import { judge, parseSeen, type Moment, type Playthrough, type Seen } from './visual-playtest.ts';
import type { VisualReport } from './visual-review.ts';
import { preflightSource } from './preflight.ts';
import { performanceFaults } from './release-rules.ts';
import { assessQA, exploratoryChecks, qaStart, readQA, type AutonomousQAReport, type QAAction, type QAProbe } from './autonomous-qa.ts';

export type Stats = { seconds: number; fps: number; calls: number; triangles: number };
export type TestResult = { ok: boolean; errors: string[]; screenshot?: Buffer; stats?: Stats; gameplay?: GameplayReport; autonomousQA?: AutonomousQAReport; visual?: VisualReport; renderers?: RendererReport; cost?: CostReport; playthrough?: Playthrough; visualEvidence?: { opening?: Buffer; progress?: Buffer } };
type Options = { visual?: boolean; gameplay?: boolean; autonomousQA?: boolean; signal?: AbortSignal; timeoutMs?: number; quick?: boolean; /** A small JPEG in place of a PNG: some model providers charge for a picture by its size. */ small?: boolean; bot?: number; seed?: number; viewport?: { width: number; height: number } };

const ROOT = path.join(import.meta.dirname, '..');
const ENGINE = path.join(ROOT, 'engine');
const THREE_DIR = path.join(ROOT, 'node_modules', 'three');
// *.localhost is a secure context like the real 127.0.0.1 origins; nothing is ever actually connected to.
export const APP = 'http://app.localhost';
export const GAME = 'http://game.localhost';
const GAME_PATH = '/game/testgame00/draft/game.js';

const TIMEOUT_MS = 30_000; // from browser ready to verdict
const BOOT_MS = 15_000;
const MIN_FRAMES = 5;
const MAX_ERRORS = 10;
const MAX_PARALLEL = 2;
/** A viewport this narrow is tested as a phone: with touch, the on-screen stick and buttons. */
const TOUCH_WIDTH = 500;

let running = 0;
const queue: Array<() => void> = [];
/** One browser slot, with cancellation while waiting. Shared by solo and duo tests. */
export async function acquireTestSlot(signal?: AbortSignal): Promise<() => void> {
  signal?.throwIfAborted();
  if (running < MAX_PARALLEL) running++;
  else await new Promise<void>((resolve, reject) => {
    const removeListener = () => signal?.removeEventListener('abort', cancel);
    const ready = () => { removeListener(); resolve(); };
    const cancel = () => {
      const i = queue.indexOf(ready);
      if (i >= 0) queue.splice(i, 1);
      removeListener();
      reject(signal?.reason);
    };
    queue.push(ready);
    signal?.addEventListener('abort', cancel, { once: true });
  });
  // A slot transferred to this waiter must be released exactly once even if
  // it is cancelled between queue dispatch and resuming the caller.
  let done = false;
  return () => {
    if (done) return;
    done = true;
    release();
  };
}
function release(): void {
  const next = queue.shift();
  if (next) next();
  else running--;
}

/** Maps a URL path to a file under `base`, or null if it would escape it. */
export function safeFile(base: string, rel: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  // Keep paths portable: a drive letter or alternate stream is not a relative URL path.
  if (/[\\:\0]/.test(decoded)) return null;
  const file = path.resolve(base, decoded);
  return file.startsWith(path.resolve(base) + path.sep) ? file : null;
}

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

export async function serve(route: Route, code: string, frameHtml: string, blocked: (url: string) => void, observeFramedWorld=false): Promise<void> {
  const url = new URL(route.request().url());
  if (url.origin === GAME) {
    const cors = { 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' };
    const p = url.pathname;
    if (p === '/frame') {
      const csp = frameCsp(frameHtml, GAME, APP);
      const body = frameHtml
        .replaceAll('__APP_ORIGIN__', APP)
        .replaceAll('__GAME_URL__', `${GAME}${GAME_PATH}`);
      return route.fulfill({ body, contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': csp } });
    }
    if (p === GAME_PATH) return route.fulfill({ body: code, contentType: MIME['.js']!, headers: cors });
    if (p === '/favicon.ico') return route.fulfill({ status: 204 });
    let file: string | null = null;
    if (p.startsWith('/assets/') && isAssetId(p.slice(8))) {
      const id=p.slice(8);
      if(curatedAssetFile(id)){
        const data=await readCuratedAsset(id);
        if(!data){blocked('Curated asset failed integrity: '+id);return route.fulfill({status:404,body:'',headers:cors});}
        return route.fulfill({body:data,contentType:MIME[path.extname(id)]??'application/octet-stream',headers:cors});
      }
      const as=url.searchParams.get('as'),made=as==='small'||as==='rough'?await madeFile(id,as):as==='light'?await madeFile(id,'light')??await madeFile(id,'small'):null;
      if(as==='rough'&&!made)return route.fulfill({status:204,headers:cors});
      file=made??assetFile(id);
    }
    else if (p === '/vendor/rapier/rapier.mjs') file = path.join(ROOT, 'node_modules', '@dimforge', 'rapier3d-compat', 'dist', 'rapier.mjs');
    else if (p.startsWith('/engine/curated-library/')) { blocked(url.href); return route.abort('blockedbyclient'); }
    else if (p.startsWith('/engine/')) {
      file=safeFile(ENGINE,p.slice('/engine/'.length));
      if(file&&path.relative(ENGINE,file).split(path.sep)[0]?.toLowerCase()==='curated-library'){
        blocked(url.href);return route.abort('blockedbyclient');
      }
    }
    else if (p.startsWith('/vendor/three/build/') || p.startsWith('/vendor/three/examples/jsm/')) {
      file = safeFile(THREE_DIR, p.slice('/vendor/three/'.length));
    }
    if (file) {
      const body = await readFile(file).catch(() => null);
      if (body) {
        // In the isolated two-player QA host only, expose the already-created
        // world to its read-only probe. The normal frame hides this debug field
        // when framed. Do not change production engine modules or the test
        // query that would disable multiplayer.
        if(observeFramedWorld && p==='/engine/client.js'){
          const source=body.toString('utf8'), marker='if (test) status.world = world;';
          if(source.split(marker).length!==2){blocked('Could not instrument isolated replica observer');return route.fulfill({status:500,body:'',headers:cors});}
          return route.fulfill({body:source.replace(marker,'status.world = world;'),contentType:MIME['.js']!,headers:cors});
        }
        return route.fulfill({ body, contentType: MIME[path.extname(file)] ?? 'application/octet-stream', headers: cors });
      }
      blocked(`${p} (no such file)`);
      return route.fulfill({ status: 404, body: '', headers: cors });
    }
  }
  blocked(url.href);
  return route.abort('blockedbyclient');
}

/** Chrome gets no server secrets in its environment. */
function browserEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !/KEY|TOKEN|SECRET|PASSWORD|ANTHROPIC|CLAUDE|PRIVY/i.test(k)) env[k] = v;
  }
  return env;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Resolves or rejects with `work`, but never later than the deadline or the abort. */
function bounded<T>(work: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (deliver: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      deliver();
    };
    const timer = setTimeout(() => finish(() => reject(new TimedOut())), ms);
    const onAbort = () => finish(() => reject(signal!.reason));
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    work.then((result) => finish(() => resolve(result)), (err) => finish(() => reject(err)));
  });
}
class TimedOut extends Error {}

type Probe = { status: string; errors: string[]; frames: number; calls: number; triangles: number } | null;
// Runs in every document before anything else, so the game cannot have replaced what it captures.
// It removes WebRTC (a second layer behind engine/early.js: UDP ignores the proxy and request interception),
// caps what console calls send to this process, and installs the probe. The probe returns one primitive
// string joined by \x01, so no page-controlled method or toJSON shapes or inflates the answer.
const GUARD = `(() => {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCIceTransport', 'RTCIceGatherer']) {
    Object.defineProperty(window, name, { value: undefined, configurable: false, writable: false });
  }
  const apply = Reflect.apply, slice = String.prototype.slice;
  const cut = (v, n) => { try { return apply(slice, '' + v, [0, n]); } catch { return '?'; } };
  for (const name of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir', 'table']) {
    const original = console[name];
    console[name] = (a, b) => apply(original, console, b === undefined ? [cut(a, 600)] : [cut(a, 600), cut(b, 600)]);
  }
  Object.defineProperty(window, '__probe', { configurable: false, writable: false, value: () => {
    const g = window.__genie;
    if (!g) return '';
    let out = cut(g.status, 20) + '\\x01' + (+g.frames || 0) + '\\x01' + (+g.calls || 0) + '\\x01' + (+g.triangles || 0);
    const list = g.errors;
    const n = list ? +list.length || 0 : 0;
    for (let i = 0; i < n && i < 20; i++) {
      const e = list[i];
      const text = e && e.message ? cut(e.message, 600) + (e.stack ? '\\n' + cut(e.stack, 600) : '') : e;
      out += '\\x01' + cut(text, 600);
    }
    return out;
  } });
})()`;

function parseProbe(raw: unknown): Probe {
  if (typeof raw !== 'string' || !raw) return null;
  const [status = '', frames, calls, triangles, ...errors] = raw.split('\x01');
  return { status, frames: Number(frames) || 0, calls: Number(calls) || 0, triangles: Number(triangles) || 0, errors: errors.slice(0, 20) };
}

/**
 * ok:false means the game is at fault. Failures of the tester itself (no Chrome, no engine) throw instead,
 * so that nobody tries to "fix" a good game.
 */
export async function testGame(code: string, opts: Options = {}): Promise<TestResult> {
  opts.signal?.throwIfAborted();
  const evidence = opts.gameplay ?? !opts.quick;
  const preflight=preflightSource(code,evidence);
  if(preflight.length)return {ok:false,errors:preflight};
  let steps: PlaytestStep[] | undefined;
  let qaProbes: QAProbe[] | undefined;
  if (evidence) {
    try { steps = readPlaytest(code); if(opts.autonomousQA!==false&&(!opts.viewport||opts.viewport.width>TOUCH_WIDTH))qaProbes=readQA(code); }
    catch (error) { return { ok: false, errors: [String((error as Error).message).slice(0, 600)] }; }
  }
  if (isRemote()) { const { signal, ...rest } = opts; return remote<TestResult>('test', { code, opts: rest }, signal); }
  const frameHtml = await readFile(path.join(ENGINE, 'frame.html'), 'utf8');
  const release = await acquireTestSlot(opts.signal);
  let browser: Browser | undefined;
  try {
    opts.signal?.throwIfAborted();
    browser = await takeBrowser();
    const using = browser;
    // Measure the primary playtest without competing browser contexts. Additional
    // advice and renderer comparison are only useful after it passes.
    const result = await run(browser, code, frameHtml, opts, evidence, steps, qaProbes);
    if (!evidence || !result.ok) return result;
    const renderers = await checkRenderers(code, renderer => glance(using, code, renderer === 'webgpu' ? webgpuPage(frameHtml) : frameHtml, opts.signal));
    opts.signal?.throwIfAborted();
    const faults = rendererFaults(renderers);
    const playthrough = !opts.viewport && !faults.length ? await playAndLook(using, code, frameHtml, opts.signal).catch(() => undefined) : undefined;
    opts.signal?.throwIfAborted();
    return { ...result, ok: !faults.length, errors: faults, renderers, ...(playthrough && { playthrough }) };
  } finally {
    if (browser) await bounded(browser.close(), 10_000).catch(() => {});
    release();
  }
}

// Headless Chrome on Windows can fence the real mouse into its hidden window when a page locks the
// pointer, so no automated browser is allowed to. Add this to every context a game runs in.
export const NO_POINTER_LOCK = `{
  // The game is told the lock worked, so it plays as it would for a person; the browser never asks Windows.
  let held = null;
  const change = (element) => { held = element; document.dispatchEvent(new Event('pointerlockchange')); };
  Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => held });
  Element.prototype.requestPointerLock = function () { return Promise.resolve().then(() => change(this)); };
  Document.prototype.exitPointerLock = () => { if (held) change(null); };
}`;

export const launch = () => launchChrome({
      headless: true,
      chromiumSandbox: true,
      env: browserEnv(),
      timeout: 30_000,
      // A dead proxy and no DNS: even traffic that interception cannot see (WebRTC, prefetch) goes nowhere.
      proxy: { server: 'http://127.0.0.1:9' },
      args: [
        '--host-resolver-rules=MAP * ~NOTFOUND',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--enable-unsafe-swiftshader', // WebGL on machines without a GPU
        '--mute-audio',
      ],
    });

// One browser is launched ahead of time. Each is still used for a single test, so tests stay isolated.
let spare: Promise<Browser> | null = null;
let idle: NodeJS.Timeout | undefined;
export function warmBrowser(): void {
  if (isRemote()) return;
  if (!spare) {
    const launchPending = spare = launch();
    launchPending.catch(() => { if (spare === launchPending) spare = null; });
  }
  clearTimeout(idle);
  idle = setTimeout(() => void coolBrowser(), 5 * 60_000);
  idle.unref();
}
export async function coolBrowser(): Promise<void> {
  clearTimeout(idle);
  const old = spare;
  spare = null;
  await old?.then((b) => b.close()).catch(() => {});
}
async function takeBrowser(): Promise<Browser> {
  const ready = spare;
  spare = null;
  const browser = await ready?.catch(() => null);
  return browser?.isConnected() ? browser : launch();
}

/** A few moments of the game, with the same chances each time, for comparing. */
async function glance(browser: Browser, code: string, frameHtml: string, signal?: AbortSignal): Promise<Look> {
  const context = await browser.newContext({ viewport: { width: 480, height: 270 }, serviceWorkers: 'block', acceptDownloads: false });
  try {
    return await bounded((async () => {
      const errors = new Set<string>(), note = (e: string) => { if (errors.size < MAX_ERRORS) errors.add(e.trim().slice(0, 600)); };
      await context.route('**/*', (route) => serve(route, code, frameHtml, () => {}).catch(() => {}));
      await context.routeWebSocket(/.*/, (ws) => void ws.close());
      await context.addInitScript(GUARD); await context.addInitScript(NO_POINTER_LOCK);
      await context.addInitScript('{ let s = 7; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; }');
      const page = await context.newPage();
      context.on('page', (p) => { if (p !== page) void p.close().catch(() => {}); });
      page.on('pageerror', (e) => note(e.message));
      await page.goto(`${GAME}/frame?g=testgame00&v=draft&test=1`, { waitUntil: 'commit', timeout: BOOT_MS });
      let probe: Probe = null;
      for (let ready = 0; !ready || (probe!.frames < 40 && Date.now() - ready < 4000);) {
        await sleep(100); probe = parseProbe(await page.evaluate('window.__probe && window.__probe()'));
        if (probe?.status === 'error') break;
        if (!ready && probe?.status === 'running' && probe.frames > 0) ready = Date.now();
      }
      for (const e of probe?.errors ?? []) note(e.split('\n')[0]!);
      const renderer = await page.evaluate("'' + (window.__genie?.renderer ?? '')") as string;
      return { renderer: renderer.slice(0, 40), errors: [...errors], picture: await page.screenshot({ type: 'png', timeout: 8000 }) };
    })(), 15_000, signal);
  } finally { await context.close().catch(() => {}); }
}

/** A bot plays for some seconds and keeps a picture of each moment; visual-playtest.ts says what they show. */
export async function playAndLook(browser: Browser, code: string, frameHtml: string, signal?: AbortSignal): Promise<Playthrough | undefined> {
  const size = { width: 800, height: 450 }, narrow = { width: 390, height: 700 };
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', acceptDownloads: false });
  try {
    return await bounded((async () => {
      await context.route('**/*', (route) => serve(route, code, frameHtml, () => {}).catch(() => {}));
      await context.routeWebSocket(/.*/, (ws) => void ws.close());
      await context.addInitScript(GUARD); await context.addInitScript(NO_POINTER_LOCK);
      await context.addInitScript('{ let s = 11; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; }');
      const page = await context.newPage(), moments: Moment[] = [];
      context.on('page', (p) => { if (p !== page) void p.close().catch(() => {}); });
      await page.goto(`${GAME}/frame?g=testgame00&v=draft&test=1`, { waitUntil: 'commit', timeout: BOOT_MS });
      for (let from = Date.now(), ready = false; !ready;) {
        await sleep(100); if (Date.now() - from > BOOT_MS) return undefined;
        const probe = parseProbe(await page.evaluate('window.__probe && window.__probe()')); if (probe?.status === 'error') return undefined;
        const waiting = await page.evaluate('+(window.__genie?.curated?.loading ?? 0) + +(window.__genie?.world?.modelStats?.waiting ?? 0)');
        ready = probe?.status === 'running' && probe.frames > 20 && (!waiting || Date.now() - from > 8000);
      }
      const see = async (): Promise<Seen | null> => parseSeen(await page.evaluate("window.__genie.witness ? '' + window.__genie.witness() : ''"));
      const keep = async (name: string, before?: Seen | null) => {
        const seen = await see(); if (!seen) return;
        moments.push({ name, seen, picture: await page.screenshot({ type: 'png', timeout: 8000 }), ...page.viewportSize()!, ...(before && { before }) });
      };
      /** Holds a key and looks while it is still down. Where the way is blocked, tries another one. */
      const walk = async (name: string, keys: string[], ms: number) => {
        for (const [i, key] of keys.entries()) {
          await page.keyboard.down(key); await sleep(150); const before = await see(); await sleep(ms); const now = await see();
          const moved = !!before && !!now && Math.hypot(before.at[0]! - now.at[0]!, before.at[2]! - now.at[2]!) > 0.5;
          if (moved || i === keys.length - 1) await keep(name, before);
          await page.keyboard.up(key); if (moved) return;
        }
      };
      let x = size.width / 2; const y = size.height / 2;
      const turn = async (by: number) => { await page.mouse.down(); for (let i = 0; i < 6; i++) await page.mouse.move(x += by / 6, y); await page.mouse.up(); await sleep(250); };
      await keep('the start');
      await page.mouse.click(x, y); await sleep(200);
      await walk('walking on', ['KeyW', 'KeyD', 'KeyA', 'KeyS'], 900);
      await turn(300); await walk('turned aside', ['KeyW', 'KeyA', 'KeyD'], 900);
      await page.keyboard.down('Space'); await sleep(180); await keep('jumping'); await page.keyboard.up('Space');
      await walk('going back', ['KeyS', 'KeyD'], 1200);
      await turn(-350); await walk('further on', ['KeyW', 'KeyD', 'KeyA'], 1500);
      await page.setViewportSize(narrow); await sleep(500); await keep('on a narrow phone');
      if (!moments.length) return undefined;
      return { moments: moments.map((m) => m.name), findings: judge(moments), sheet: await sheetOf(context, moments) };
    })(), 25_000, signal);
  } finally { await context.close().catch(() => {}); }
}

/** All pictures on one, small, as a model pays for every pixel it is shown. */
async function sheetOf(context: BrowserContext, moments: Moment[]): Promise<Buffer | undefined> {
  const other = await context.browser()!.newContext({ viewport: { width: 1200, height: 400 }, javaScriptEnabled: false });
  try {
    const page = await other.newPage();
    await page.setContent(`<style>body{margin:0;background:#111;display:grid;grid-template-columns:repeat(4,300px);grid-auto-rows:200px;font:bold 14px sans-serif;color:#fff}div{text-align:center;overflow:hidden}img{display:block;height:169px;margin:0 auto 4px}</style>`
      + moments.map((m, i) => `<div><img src="data:image/png;base64,${m.picture.toString('base64')}">${i + 1}. ${m.name}</div>`).join(''));
    return await page.screenshot({ type: 'jpeg', quality: 80, timeout: 8000 });
  } catch { return undefined; } finally { await other.close().catch(() => {}); }
}

async function run(browser: Browser, code: string, frameHtml: string, opts: Options, evidence: boolean, steps?: PlaytestStep[], qaProbes?: QAProbe[]): Promise<TestResult> {
  const errors = new Set<string>();
  const note = (text: string) => {
    if (errors.size < MAX_ERRORS) errors.add(text.trim().slice(0, 600));
  };

  const viewport = opts.viewport ?? { width: 800, height: 450 };
  const touch = !!opts.viewport && opts.viewport.width <= TOUCH_WIDTH;
  const context = await browser.newContext({
    viewport,
    ...(touch && { hasTouch: true, isMobile: true }),
    serviceWorkers: 'block',
    acceptDownloads: false,
  });
  await context.route('**/*', (route) =>
    serve(route, code, frameHtml, (url) => note(`Blocked request (the game may not use the network or missing files): ${url}`))
      .catch(() => {})); // the page closed underneath us
  await context.routeWebSocket(/.*/, (ws) => {
    note(`Blocked WebSocket (the game may not use the network): ${ws.url()}`);
    void ws.close();
  });
  await context.addInitScript(GUARD);
  await context.addInitScript(NO_POINTER_LOCK);
  if (evidence) await context.addInitScript(GAMEPLAY_PROBE);
  if (touch) await context.addInitScript(PHONE_PROBE);
  const page = await context.newPage();
  context.on('page', (p) => { if (p !== page) void p.close().catch(() => {}); });
  page.on('pageerror', (err) => note(err.stack || err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const { url, lineNumber } = msg.location();
    note(`console.error: ${msg.text()}${url ? ` (${url.replace(GAME, '')}:${lineNumber + 1})` : ''}`);
  });
  page.on('crash', () => note('The page crashed (probably out of memory).'));

  let screenshot: Buffer | undefined;
  let opening: Buffer | undefined, progress: Buffer | undefined;
  const sceneCraft:SceneCraft[]=[];
  const captureFrame = async (phase: 'opening'|'progress') => {
    if (!opts.visual || (phase==='opening'?opening:progress)) return;
    try {
      // The engine captures immutable curated.status() before game setup and publishes bounded counts
      // after rendering. Wait for requested assets, including progress-introduced assets, plus a
      // rendered frame; never call a game-replaceable function from the trusted host.
      const until=Date.now()+16_000;
      let ready=false;
      while(Date.now()<until){
        const state=await bounded(page.evaluate(()=>{
          const g=(window as any).__genie;
          const c=g?.curated;
          return [Number(g?.frames)||0,c?Number(c.loading)||0:0,c?Number(c.failed)||0:0,!!c?1:0].join(':');
        }),8000,opts.signal);
        const [frame,loading,failed,renderedStatus]=state.split(':').map(Number);
        if(failed){note('Curated asset loading failed before '+phase+' screenshot.');return;}
        // curated counts are published after draw; a zero-loading drawn frame is readiness evidence.
        if(renderedStatus&&!loading&&frame>0){ready=true;break;}
        await sleep(100);
      }
      if(!ready){note('Rendered asset readiness was not observed before '+phase+' screenshot.');return;}
      const image=await bounded(page.screenshot({ type:'png', timeout:16_000 }),16_000,opts.signal);
      if(phase==='opening')opening=image;else progress=image;
      // An advisory, bounded scene graph sample supplements the screenshot,
      // never turns absent telemetry into failure or claims to grade aesthetics.
      try{
        const raw=await bounded(page.evaluate(async()=>{
          const spec='/engine/visual-scene-review.js';
          const {observeSceneCraft}=await import(spec);
          return JSON.stringify(observeSceneCraft((window as any).__genie?.world)).slice(0,2048);
        }),4000,opts.signal);
        const sample=parseSceneCraft(raw,phase);if(sample)sceneCraft.push(sample);
      }catch{opts.signal?.throwIfAborted();}

    } catch { opts.signal?.throwIfAborted(); }
  };
  let probe: Probe = null;
  const look = async () => (probe = parseProbe(await page.evaluate('window.__probe && window.__probe()')));

  const samples: GameplaySnapshot[] = [];
  const checks: GameplayCheck[] | undefined = steps ? [] : undefined;
  const wanted = observedKeys(steps ?? []);
  const sample = async (): Promise<GameplaySnapshot | null> => {
    if (!evidence) return null;
    // Arguments are validated, never executable page code. The probe returns a capped primitive string.
    const raw = await page.evaluate((names: typeof wanted) => {
      const probe = (window as unknown as {__gameplayProbe?: (names: typeof wanted) => string}).__gameplayProbe;
      return probe?.(names);
    }, wanted);
    const result = parseGameplaySnapshot(raw);
    if (result && samples.length < 48) samples.push(result);
    return result;
  };
  // Fingers, as a phone sends them. The controls are only found and pressed, never changed.
  let cdp: CDPSession | undefined;
  const fingers = new Set<number>();
  const seenButtons = new Set<string>();
  const pressedButtons = new Set<number | 'prompt'>();
  let stickUsed = false;
  const finger = async (type: 'touchStart' | 'touchMove' | 'touchEnd', id: number, x: number, y: number) => {
    cdp ??= await context.newCDPSession(page);
    if (type === 'touchStart') fingers.add(id);
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ id, x, y }] });
    if (type === 'touchEnd') fingers.delete(id);
  };
  /** Cancelled, not ended: a finger left down by an error must not turn into a tap. */
  const liftAll = async () => {
    if (!cdp || !fingers.size) return;
    fingers.clear();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  };
  const tap = async (x: number, y: number, ms = 80) => {
    await finger('touchStart', 2, x, y);
    await sleep(ms);
    await finger('touchEnd', 2, x, y);
  };
  const phone = async (): Promise<PhoneScreen> => {
    const screen = parsePhoneScreen(await page.evaluate('window.__phone && window.__phone()'));
    for (const code of screen.codes) if (seenButtons.size < 100) seenButtons.add(code);
    stickUsed ||= screen.stick && fingers.has(1);
    return screen;
  };
  const stickAt = { x: viewport.width * .22, y: viewport.height * .6 };
  const holdStick = async (dx: number, dz: number) => {
    await finger('touchStart', 1, stickAt.x, stickAt.y);
    await finger('touchMove', 1, stickAt.x + dx * 60, stickAt.y + dz * 60);
  };
  const liftStick = (dx: number, dz: number) => finger('touchEnd', 1, stickAt.x + dx * 60, stickAt.y + dz * 60);
  const drag = async (from: [number, number], to: [number, number], ms: number) => {
    const at = (t: number): [number, number] => [viewport.width * (from[0] + (to[0] - from[0]) * t), viewport.height * (from[1] + (to[1] - from[1]) * t)];
    await finger('touchStart', 2, ...at(0));
    for (let i = 1; i <= 4; i++) await finger('touchMove', 2, ...at(i / 4));
    await sleep(ms);
    await finger('touchEnd', 2, ...at(1));
  };
  const playByTouch = async (pace: number) => {
    const middle = () => tap(viewport.width / 2, viewport.height / 2);
    await sleep(500 * pace);
    await middle();
    for (const [i, [dx, dz]] of ([[0, -1], [1, 0], [0, 1], [-1, 0]] as const).entries()) {
      await holdStick(dx, dz);
      await sleep(350 * pace);
      await phone();
      await liftStick(dx, dz);
      if (i < 2) await sample();
    }
    // the right side of the screen looks around
    await drag([.8, .4], [.58, .52], 200 * pace);
    // one press each, looked up again every time: a press may bring new buttons or take some away
    for (let n = 0; n < 12; n++) {
      const next = (await phone()).buttons.find((b) => !pressedButtons.has(b.id));
      if (!next) break;
      await tap(next.x, next.y, 60 + 100 * pace);
      pressedButtons.add(next.id);
      await sleep(80);
    }
    const { prompt } = await phone();
    if (prompt) {
      await tap(prompt.x, prompt.y, 60 + 100 * pace);
      pressedButtons.add('prompt');
    }
    await sleep(600 * pace);
    await middle();
    await sleep(400 * pace);
    await phone();
    await look();
    await sample();
  };

  const scripted = async () => {
    if (!steps || !checks) return;
    for (const step of steps) {
      const before = await sample();
      // Use the same browser input pipeline as a player. Never modify game state.
      if (step.key) {
        await page.keyboard.down(step.key);
        await sleep(step.holdMs);
        await page.keyboard.up(step.key);
      } else if (step.click && touch) {
        // A tap: a finger held for long is not a click.
        const ms = Math.min(step.holdMs, 100);
        await tap(viewport.width * Math.min(.999, step.click[0]), viewport.height * Math.min(.999, step.click[1]), ms);
        await sleep(step.holdMs - ms);
      } else if (step.click) {
        await page.mouse.move(viewport.width * Math.min(.999, step.click[0]), viewport.height * Math.min(.999, step.click[1]));
        await page.mouse.down();
        await sleep(step.holdMs);
        await page.mouse.up();
      } else await sleep(step.holdMs);
      await sleep(step.settleMs);
      let after = await sample();
      // On a slow software renderer, wait briefly for the simulation rather
      // than declaring a reaction to an input that hasn't reached one frame.
      for (let n=0; before && after && after.frame <= before.frame && n<4; n++) {
        await sleep(100);
        after=await sample();
      }
      const check=checkStep(step,before,after);
      checks.push(check);
      if(check.status==='passed'&&(step.stage==='progress'||(!steps.some(s=>s.stage==='progress')&&(step.key||step.click)))) await captureFrame('progress');
      if (touch) await phone();
      await look();
      if ((probe as Probe)?.status !== 'running') break;
    }
  };

  // Separate from the four-step gameplay contract: location-aware routes capture
  // trajectory samples during held key combinations, never move or modify the game directly.
  const doQA = evidence && !touch && opts.autonomousQA !== false && (!!qaProbes || opts.autonomousQA === true);
  const qaChecks: GameplayCheck[] = [];
  let qaSamples=0,qaActions=0;
  const heldKeys=new Set<string>();
  const releaseKeys=async()=>{
    for(const k of heldKeys){await page.keyboard.up(k).catch(()=>{});heldKeys.delete(k);}
  };
  const traceAction=async(action:QAAction,trace:GameplaySnapshot[])=>{
    if(qaActions>=12)return;
    qaActions++;
    try{
      for(const key of action.keys){await page.keyboard.down(key);heldKeys.add(key);}
      // Sample while the movement is happening, not solely at its end.
      const slices=Math.ceil(action.holdMs/125);
      for(let i=0;i<slices;i++){
        await sleep(action.holdMs/slices);
        const s=await sample();if(s&&trace.length<72){trace.push(s);qaSamples++;}
      }
    }finally{await releaseKeys();}
    if(action.settleMs){await sleep(action.settleMs);const s=await sample();if(s&&trace.length<72){trace.push(s);qaSamples++;}}
  };
  const autonomous=async()=>{
    if(!doQA)return;
    if(qaProbes){
      for(const p of qaProbes){
        const start=await sample();
        if(start)qaSamples++;
        const trace:GameplaySnapshot[]=[];
        if(qaStart(p,start)){
          for(const action of p.actions){await traceAction(action,trace);await look();if((probe as Probe)?.status!=='running')break;}
        }
        qaChecks.push(assessQA(p,start,trace));
        if((probe as Probe)?.status!=='running')break;
      }
    }else{
      const trace:GameplaySnapshot[]=[];
      const start=await sample();if(start){trace.push(start);qaSamples++;}
      for(const action of [
        {keys:['KeyW'],holdMs:400,settleMs:100},
        {keys:['KeyW','Space'],holdMs:400,settleMs:250},
        {keys:['KeyD'],holdMs:400,settleMs:100},
        {keys:['KeyE'],holdMs:120,settleMs:100},
      ]){await traceAction(action,trace);await look();if((probe as Probe)?.status!=='running')break;}
      qaChecks.push(...exploratoryChecks(trace));
    }
  };

  const play = async () => {
    await page.goto(`${GAME}/frame?g=testgame00&v=draft&test=1`, { waitUntil: 'commit', timeout: BOOT_MS });
    const bootBy = Date.now() + BOOT_MS;
    for (;;) {
      await look();
      const state = probe as Probe;
      if (state && (state.status === 'error' || (state.status === 'running' && state.frames > 0))) break;
      if (errors.size && Date.now() > bootBy - BOOT_MS + 3000) break; // it is not going to start
      if (Date.now() > bootBy) break;
      await sleep(100);
    }
    const booted = probe as Probe;
    if (booted?.status !== 'running') return;
    await captureFrame('opening');
    await sample();
    await scripted();
    if ((probe as Probe)?.status !== 'running') return;
    await autonomous();
    if ((probe as Probe)?.status !== 'running') return;

    // a small edit gets a shorter run
    const pace = opts.quick ? 0.4 : 1;
    if (touch) {
      await playByTouch(pace);
      if ((probe as Probe)?.status === 'running' && !steps?.some(s => s.stage === 'progress')) await captureFrame('progress');
      return;
    }
    // Play a little: move, jump, look around, click, press the usual action keys.
    await sleep(500 * pace);
    await page.mouse.click(viewport.width / 2, viewport.height / 2);
    for (const key of ['KeyW', 'KeyD', 'KeyS', 'KeyA']) {
      await page.keyboard.down(key);
      await sleep(350 * pace);
      await page.keyboard.up(key);
      if (key === 'KeyW' || key === 'KeyD') await sample();
      if(key==='KeyW'&&!steps?.some(s=>s.stage==='progress'))await captureFrame('progress');
    }
    await page.keyboard.press('Space', { delay: 80 });
    await page.mouse.move(viewport.width * .625, viewport.height * .44, { steps: 5 });
    await page.mouse.down();
    await page.mouse.move(viewport.width * .375, viewport.height * .58, { steps: 5 });
    await sleep(200 * pace);
    await page.mouse.up();
    for (const key of ['KeyE', 'KeyF', 'KeyQ', 'KeyR', 'ShiftLeft', 'ArrowUp']) await page.keyboard.press(key, { delay: 60 });
    await page.keyboard.down('ArrowUp');
    await sleep(600 * pace);
    await page.keyboard.up('ArrowUp');
    await page.mouse.click(viewport.width / 2, viewport.height / 2);
    await sleep(400 * pace);
    await look();
    await sample();
  };

  // A player with no plan: holds keys, jumps, presses the action keys and drags the camera about.
  let stats: Stats | undefined;
  const wander = async (seconds: number) => {
    let n = opts.seed ?? 1;
    const rand = () => (n = (n * 48271) % 2147483647) / 2147483647;
    const pick = <T>(list: T[]) => list[Math.floor(rand() * list.length)]!;
    if (touch) await tap(viewport.width / 2, viewport.height / 2);
    else await page.mouse.click(viewport.width / 2, viewport.height / 2);
    await look();
    const first = (probe as Probe)?.frames ?? 0;
    const from = Date.now();
    while (Date.now() - from < seconds * 1000) {
      if (touch) {
        // The same draws every turn, whatever is on screen, so that a seed repeats.
        const [dx, dz] = pick([[0, -1], [0, -1], [-1, 0], [0, 1], [1, 0]] as [number, number][]);
        const which = rand(), looks = rand() < 0.3, hold = 200 + rand() * 600;
        const a: [number, number] = [0.55 + rand() * 0.35, 0.2 + rand() * 0.35], b: [number, number] = [0.55 + rand() * 0.35, 0.2 + rand() * 0.35];
        await holdStick(dx, dz);
        const { buttons, prompt } = await phone();
        const targets = [...buttons, ...(prompt ? [{ id: 'prompt' as const, ...prompt }] : [])];
        const target = targets[Math.floor(which * targets.length)];
        if (target) {
          await tap(target.x, target.y, 60);
          pressedButtons.add(target.id);
        }
        if (looks) await drag(a, b, 0);
        await sleep(hold);
        await phone();
        await liftStick(dx, dz);
        await look();
        if (samples.length < 24) await sample();
        if ((probe as Probe)?.status !== 'running') break;
        continue;
      }
      const move = pick(['KeyW', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
      await page.keyboard.down(move);
      await page.keyboard.press(pick(['Space', 'KeyE', 'KeyF', 'KeyQ', 'KeyR', 'ShiftLeft', 'Digit1']), { delay: 40 });
      if (rand() < 0.3) {
        await page.mouse.move(viewport.width * (0.125 + rand() * 0.75), viewport.height * (0.17 + rand() * 0.66));
        await page.mouse.down();
        await page.mouse.move(viewport.width * (0.125 + rand() * 0.75), viewport.height * (0.17 + rand() * 0.66), { steps: 4 });
        await page.mouse.up();
      }
      await sleep(200 + rand() * 600);
      await page.keyboard.up(move);
      await look();
      if (samples.length < 24) await sample();
      if ((probe as Probe)?.status !== 'running') break;
    }
    const took = (Date.now() - from) / 1000;
    const end = probe as Probe;
    if (end) stats = { seconds: Math.round(took), fps: Math.round((end.frames - first) / took), calls: end.calls, triangles: end.triangles };
  };
  const boot = async () => {
    await page.goto(`${GAME}/frame?g=testgame00&v=draft&test=1`, { waitUntil: 'commit', timeout: BOOT_MS });
    const bootBy = Date.now() + BOOT_MS;
    while (Date.now() < bootBy) {
      await look();
      const state = probe as Probe;
      if (state && (state.status === 'error' || (state.status === 'running' && state.frames > 0))) return;
      await sleep(100);
    }
  };
  const bot = opts.bot ? async () => {
    await boot();
    if ((probe as Probe)?.status !== 'running') return;
    await captureFrame('opening');
    await sample();
    await scripted();
    if ((probe as Probe)?.status === 'running') await autonomous();
    if ((probe as Probe)?.status === 'running') {
      await wander(opts.bot!);
      if ((probe as Probe)?.status === 'running' && !steps?.some(s => s.stage === 'progress')) await captureFrame('progress');
    }
  } : null;

  let froze = false;
  try {
    await bounded((bot ?? play)(), opts.timeoutMs ?? TIMEOUT_MS + (opts.bot ?? 0) * 1000 + (steps ? 8_000 : 0) + (doQA ? 12_000 : 0) + (opts.visual ? 64_000 : 0), opts.signal);
  } catch (err) {
    opts.signal?.throwIfAborted();
    if (err instanceof TimedOut || (err as Error).name === 'TimeoutError') froze = true;
    else if (!errors.size) throw err; // the tester broke, not the game
  } finally {
    // on every way out, so that no finger is left on the glass
    await bounded(liftAll(), 2000).catch(() => {});
    await bounded(releaseKeys(), 2000).catch(() => {});
  }

  if (!froze) {
    try {
      screenshot = await bounded(page.screenshot(opts.small ? { type: 'jpeg', quality: 45, scale: 'css', timeout: 8000 } : { type: 'png', timeout: 8000 }), 8000, opts.signal);
    } catch {
      opts.signal?.throwIfAborted();
    }
  }

  // the scene as it is at the end of the test; only advice, so its failure is nobody's fault
  const cost = froze || !evidence ? undefined : await bounded(page.evaluate("'' + (window.__genie?.cost?.() ?? '')"), 3000).then(parseCost, () => undefined);
  const state = probe as Probe;
  for (const e of state?.errors ?? []) note(e);
  if (froze) note('Game preview validation timed out; the scene may be too heavy or the test host under pressure. No successful validation was observed. Reduce excessive per-frame work if proven; do not assume a source bug.');
  else if (!errors.size) {
    if (!state) note('The game never started (window.__genie is missing).');
    else if (state.status !== 'running') note(`The game did not reach the running state (status: ${state.status}).`);
    else if (state.frames < MIN_FRAMES) note(`The game drew only ${state.frames} frames in several seconds: it is far too slow.`);
  }
  if (evidence && !froze && state?.status === 'running') {
    const profile = await bounded(page.evaluate("'' + (window.__genie?.world?.graphics?.get?.().profile ?? '')"), 3000).catch(() => '');
    // a phone-sized window or a machine without a card is slow for other reasons
    for (const e of performanceFaults(state, cost, stats && { fps: stats.fps, software: profile === 'software' })) note(e);
  }
  // A contract that could not run is not a successful test. For non-contract
  // games, observations alone are advisory (not every genre uses player motion).
  if (steps && checks) {
    for (const step of steps.slice(checks.length)) checks.push({ name:step.name,status:'unverified',detail:'Not reached due to an earlier runtime error or timeout.' });
    for (const c of checks) if (c.status !== 'passed') note(`Gameplay ${c.status}: ${c.name}: ${c.detail}`);
  }
  if(doQA&&qaProbes){
    for(const p of qaProbes.slice(qaChecks.length))qaChecks.push({name:p.name,status:'unverified',detail:'Not reached due to an earlier runtime error or timeout.'});
    for(const c of qaChecks)if(c.status==='failed')note('Autonomous QA failed: '+c.name+': '+c.detail);
  }
  const autonomousQA:AutonomousQAReport|undefined=doQA?{version:1,contract:!!qaProbes,samples:qaSamples,actions:qaActions,checks:qaChecks}:undefined;
  const phoneLine = touch && evidence ? phoneControls(phoneKeys(code, seenButtons), { stick: stickUsed, buttons: pressedButtons.size }) : undefined;
  const gameplay = evidence ? summarizeGameplay(samples, checks, phoneLine) : undefined;
  opts.signal?.throwIfAborted();
  const visual = opts.visual ? reviewScreenshots([{ phase: 'opening', image: opening }, { phase: 'progress', image: progress }],sceneCraft) : undefined;
  return { ok: errors.size === 0, errors: [...errors], screenshot, stats, gameplay, autonomousQA, visual, cost, ...(opts.visual ? {visualEvidence:{opening,progress}} : {}) };
}
