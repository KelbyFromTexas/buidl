// The sandbox page names every file it will need, so the browser asks for them all at once.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { closeGameData } from '../server/game-data.ts';
import { preload, preloadUrls, staticImports, startupImports } from '../server/preload.ts';
import { createGame, publish, saveVersion, setHosting } from '../server/store.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const root = path.resolve(import.meta.dirname, '..');
const engineDir = path.join(root, 'engine');
const threeDir = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('three'))), '..');

let tmp: string;
let data: string | undefined;
before(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'buidl-preload-'));
  data = process.env.DATA_DIR;
  process.env.DATA_DIR = path.join(tmp, 'data');
});
after(async () => {
  closeGameData(path.join(tmp, 'data'));
  if (data === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = data;
  await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function files(dir: string, all: Record<string, string>): Promise<void> {
  for (const [name, body] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), body);
  }
}

async function serve(t: TestContext, extra: Parameters<typeof startServers>[0]) {
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', webDir: path.join(tmp, 'web'), loadGenie: async () => null, privyAppId: '', privyKey: '', threeDir, ...extra });
  t.after(() => s.close());
  const api = async (route: string, body?: unknown, token?: string) => {
    const res = await fetch(`${s.appOrigin}/api/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(res.ok, `${route}: ${res.status}`);
    return await res.json() as any;
  };
  return { s, api };
}

const hinted = (html: string) => [...html.matchAll(/<link rel="modulepreload" href="([^"]*)">/g)].map((m) => m[1]!);
const importMapHash = (csp: string) => /'sha256-[^']+'/.exec(csp)?.[0];

test('only static imports are read, whatever they look like', () => {
  assert.deepEqual(staticImports(`
    // import './comment.js';
    /* import x from './block.js'; */
    import a from './a.js';import b, { c as d } from "./b.js"
    import {
      e, // from './not.js'
      f as g,
    } from './multi.js';
    import * as h from './star.js';
    import './side.js';
    export * from './all.js';
    export * as ns from './ns.js';
    export { i, default as j } from "./again.js";
    export { k };
    export const from = 'no.js';
    export default { import: './key.js' };
    const s = "import x from './string.js'", u = 'http://x/*';
    const t = \`import './template.js' \${ \`\${s}\` + { a: '}' }.a } import './still.js'\`;
    const r = /['"\`]/g, q = 4 / 2 / 1;
    const later = () => import('./dynamic.js'), url = import.meta.url, m = o.import('./method.js');
    import last from './last.js';
  `), ['./a.js', './b.js', './multi.js', './star.js', './side.js', './all.js', './ns.js', './again.js', './last.js']);
});

test('only explicitly awaited backend startup imports are hinted', () => {
  const code = `
    import 'three/addons/lights/SunLight.js';
    const grid = gpu ? null : await import(/* @preload:webgl */ 'three/addons/lighting/LightProbeGridWebGL.js');
    const renderer = gpu ? await import(/* @preload:webgpu */ './webgpu.js') : null;
    const shared = await import(/* @preload:all */ './shared.js');
    const later = () => import('./later.js');
    const notAwaited = import(/* @preload:webgl */ './not-awaited.js');
    const fake = "await import(/* @preload:webgl */ './fake.js')";
  `;
  assert.deepEqual(staticImports(code), ['three/addons/lights/SunLight.js']);
  assert.deepEqual(startupImports(code), ['three/addons/lights/SunLight.js','three/addons/lighting/LightProbeGridWebGL.js','./shared.js']);
  assert.deepEqual(startupImports(code,true), ['three/addons/lights/SunLight.js','./webgpu.js','./shared.js']);
});

test('import map addons and renderer-dependent startup files have a bounded transitive closure', async () => {
  const rootDir = path.join(tmp, 'backend'), engine = path.join(rootDir,'engine'), three = path.join(rootDir,'three');
  await files(rootDir, {
    'engine/boot.js': "import 'three/addons/lights/SunLight.js'; await import(/* @preload:webgl */ 'three/addons/lighting/LightProbeGridWebGL.js'); await import(/* @preload:webgpu */ './webgpu.js'); import('./lazy.js');",
    'engine/webgpu.js': "import 'three/tsl';",
    'engine/lazy.js': '',
    'three/build/three.module.js': '',
    'three/build/three.webgpu.js': '',
    'three/build/three.tsl.js': '',
    'three/examples/jsm/lights/SunLight.js': "import './SunLightShadow.js';",
    'three/examples/jsm/lights/SunLightShadow.js': '',
    'three/examples/jsm/lighting/LightProbeGridWebGL.js': "import './LightProbeGridUtils.js';",
    'three/examples/jsm/lighting/LightProbeGridUtils.js': '',
  });
  const gl = await preloadUrls(engine,three), gpu = await preloadUrls(engine,three,true);
  assert.deepEqual(gl, ['/engine/boot.js','/vendor/three/examples/jsm/lights/SunLight.js','/vendor/three/examples/jsm/lighting/LightProbeGridWebGL.js','/vendor/three/examples/jsm/lights/SunLightShadow.js','/vendor/three/examples/jsm/lighting/LightProbeGridUtils.js','/vendor/three/build/three.module.js']);
  assert.deepEqual(gpu, ['/engine/boot.js','/vendor/three/examples/jsm/lights/SunLight.js','/engine/webgpu.js','/vendor/three/examples/jsm/lights/SunLightShadow.js','/vendor/three/build/three.tsl.js','/vendor/three/build/three.webgpu.js']);
});

test('each file once, in a steady order, nothing outside the folders, and edits are picked up', async (t) => {
  const engine = path.join(tmp, 'walk', 'engine'), three = path.join(tmp, 'walk', 'three');
  await files(path.join(tmp, 'walk'), {
    'engine/boot.js': "import './a.js';\nimport { b } from './sub/b.js';\nimport('./later.js');",
    'engine/a.js': "import './sub/b.js';\nimport './boot.js';\nimport './missing.js';\nimport 'three';\nimport '../outside.js';\nimport '../../outside.js';\nimport './%2e%2e/outside.js';\nimport './..%2foutside.js';\nimport './.hidden.js';\nimport './data.json';",
    'engine/sub/b.js': "export * from '../a.js';\nexport const b = 1;",
    'engine/later.js': '',
    'engine/new.js': '',
    'engine/.hidden.js': '',
    'engine/data.json': '{}',
    'outside.js': '',
    'three/build/three.module.js': "import { x } from './three.core.js';\nexport { x } from './three.core.js';",
    'three/build/three.core.js': 'export const x = 1;',
  });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const first = ['/engine/boot.js', '/engine/a.js', '/engine/sub/b.js', '/vendor/three/build/three.module.js', '/vendor/three/build/three.core.js'];
  const [one, two] = await Promise.all([preloadUrls(engine, three), preloadUrls(engine, three)]);
  assert.deepEqual(one, first);
  assert.equal(one, two, 'one computation for both');

  await writeFile(path.join(engine, 'sub', 'b.js'), "import '../new.js';");
  now += 1000;
  assert.deepEqual(await preloadUrls(engine, three), first, 'not looked at again within two seconds');
  now += 1500;
  const edited = [...first.slice(0, 3), '/engine/new.js', ...first.slice(3)];
  assert.deepEqual(await preloadUrls(engine, three), edited);

  // a file that was missing appears; only its time differs for one that keeps its size
  await writeFile(path.join(engine, 'missing.js'), '');
  now += 2500;
  assert.ok((await preloadUrls(engine, three)).includes('/engine/missing.js'));
  await writeFile(path.join(engine, 'sub', 'b.js'), "import '../zzz.js';");
  await utimes(path.join(engine, 'sub', 'b.js'), new Date(1e12), new Date(1e12));
  now += 2500;
  assert.ok(!(await preloadUrls(engine, three)).includes('/engine/new.js'));
});

test('the list is never longer than 160, and empty without an engine', async () => {
  const engine = path.join(tmp, 'many', 'engine');
  await files(engine, {
    'boot.js': Array.from({ length: 200 }, (_, i) => `import './${i}.js';`).join('\n'),
    ...Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${i}.js`, ''])),
  });
  assert.equal((await preloadUrls(engine, threeDir)).length, 160);
  assert.deepEqual(await preloadUrls(path.join(tmp, 'nowhere'), threeDir), []);
});

test('an engine that cannot be read gives the page as before', async (t) => {
  const bare = path.join(tmp, 'bare', 'engine');
  await files(bare, { 'frame.html': '<head><script type="importmap">{}</script>\n</head><body data-app-origin="__APP_ORIGIN__" data-game-url="__GAME_URL__">' });
  await mkdir(path.join(bare, 'boot.js'), { recursive: true }); // a folder where the entry should be
  const { s, api } = await serve(t, { engineDir: bare });
  const owner = await api('guest', { name: 'Bare' });
  const game = await createGame({ ownerId: owner.user.id, title: 'Bare', template: 'blank' });
  await publish(game.id, game.draft);
  const res = await fetch(`${s.gameOrigin}/frame?g=${game.id}&v=live`);
  assert.equal(res.status, 200);
  assert.deepEqual(hinted(await res.text()), []);
});

test('on the real engine: the hints are what the browser would load, in the right place', async (t) => {
  const { s, api } = await serve(t, { engineDir });
  const owner = await api('guest', { name: 'Owner' });
  const game = await createGame({ ownerId: owner.user.id, title: 'Hinted', template: 'blank' });
  const { key } = await api(`games/${game.id}/key`, undefined, owner.token);
  const address = `${s.gameOrigin}/frame?g=${game.id}&v=draft&k=${encodeURIComponent(key)}`;
  const res = await fetch(address);
  const html = await res.text(), urls = hinted(html);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.ok(res.headers.get('content-encoding'));

  // after the import map, just before </head>, with early.js still the first script
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.indexOf('rel="modulepreload"') > head.indexOf('type="importmap"'));
  assert.ok(head.trimEnd().endsWith(`href="${urls.at(-1)}">`));
  assert.equal(/<script[^>]*>/.exec(html)![0], '<script src="/engine/early.js">');
  assert.equal(urls.at(-1), /data-game-url="([^"]*)"/.exec(html)![1], 'the game, by the very same address');

  // the draft key stays inside the page
  assert.ok(urls.at(-1)!.includes(encodeURIComponent(key)));
  for (const [name, value] of res.headers) assert.ok(!value.includes(key) && !value.includes(encodeURIComponent(key)), name);
  assert.equal(res.headers.get('link'), null);
  const stranger = await fetch(`${s.gameOrigin}/frame?g=${game.id}&v=draft`);
  assert.equal(stranger.status, 404);
  assert.deepEqual(hinted(await stranger.text()), []);

  // the same page and the same policy without the hints
  preload.on = false;
  t.after(() => { preload.on = true; });
  const plain = await fetch(address);
  assert.equal(await plain.text(), html.replace(/<link rel="modulepreload"[^>]*>\n/g, ''));
  assert.equal(plain.headers.get('content-security-policy'), res.headers.get('content-security-policy'));
  const inline = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)![1]!.replace(/\r\n?/g, '\n');
  assert.equal(importMapHash(res.headers.get('content-security-policy')!), `'sha256-${createHash('sha256').update(inline).digest('base64')}'`);
  preload.on = true;

  const engineUrls = urls.slice(0, -1);
  assert.equal(new Set(engineUrls).size, engineUrls.length);
  for (const url of engineUrls) {
    const file = await fetch(s.gameOrigin + url);
    assert.equal(file.status, 200, url);
    assert.match(file.headers.get('content-type')!, /^text\/javascript/, url);
    await file.arrayBuffer();
    // a repeat visit is still answered "not changed"
    assert.equal((await fetch(s.gameOrigin + url, { headers: { 'if-none-match': file.headers.get('etag')! } })).status, 304, url);
  }

  // Node's own module reader says what each file imports, to check ours against
  const script = `
    import { readFile } from 'node:fs/promises';
    import { SourceTextModule } from 'node:vm';
    const out = {};
    for (const [url, file] of JSON.parse(process.argv[1])) {
      const m = new SourceTextModule(await readFile(new URL(file), 'utf8'));
      out[url] = (m.moduleRequests?.map((r) => r.specifier) ?? m.dependencySpecifiers);
    }
    console.log(JSON.stringify(out));`;
  const fileFor = (url: string) => pathToFileURL(url.startsWith('/engine/') ? path.join(engineDir, url.slice(8)) : path.join(threeDir, url.slice('/vendor/three/'.length))).href;
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', script, JSON.stringify(engineUrls.map((u) => [u, fileFor(u)]))]);
  const requests: Record<string, string[]> = JSON.parse(stdout);
  // The sole awaited WebGL startup import is a separate root, unlike ordinary
  // dynamic imports. Node's own static module reader supplies its transitive
  // closure, including the frame's bare addon namespace.
  const reached = new Set(['/engine/boot.js', '/vendor/three/build/three.module.js',
    '/vendor/three/examples/jsm/lighting/LightProbeGridWebGL.js']);
  for (const url of reached) {
    for (const spec of requests[url] ?? []) {
      if (spec.startsWith('.')) reached.add(new URL(spec, `http://x${url}`).pathname);
      else if (spec.startsWith('three/addons/')) reached.add('/vendor/three/examples/jsm/' + spec.slice('three/addons/'.length));
    }
  }
  assert.deepEqual([...reached].sort(), [...engineUrls].sort());
  // Renderer-specific startup roots must not request a module that cannot link
  // with the selected build. Deferred editor and genie assets remain lazy.
  assert.ok(!engineUrls.includes('/engine/webgpu.js'));
  const gpuUrls = await preloadUrls(engineDir,threeDir,true);
  assert.ok(gpuUrls.includes('/engine/webgpu.js') && gpuUrls.includes('/vendor/three/build/three.tsl.js'));
  assert.ok(!gpuUrls.some(u => u.includes('LightProbeGridWebGL') || u.includes('LightProbeGridUtils') || u.endsWith('three.module.js')));
  for(const urls of [engineUrls,gpuUrls])assert.ok(!urls.includes('/engine/editor.js')&&!urls.includes('/engine/bodies/genie.js'));
});

/** The longest chain of requests in which each began only after the one before had ended. */
function waves(requests: { start: number; end: number }[]): number {
  let count = 0, ended = -Infinity;
  for (const r of [...requests].sort((a, b) => a.end - b.end)) if (r.start >= ended) { count++; ended = r.end; }
  return count;
}

test('in a browser: each file is asked for once, in fewer waves', { timeout: 240_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('A Chrome-compatible browser is required.'); }
  t.after(async () => { preload.on = true; await browser.close(); });
  const { s, api } = await serve(t, { engineDir });
  const owner = await api('guest', { name: 'Friend' });
  const game = await createGame({ ownerId: owner.user.id, title: 'Shared', template: 'blank' });
  await publish(game.id, await saveVersion(game.id, `export default { title: 'Shared', setup(w) { w.ground(() => 0); }, update() {} };`, 'fixture'));
  await setHosting(game.id, { maxPlayers: 4, access: 'open' });
  // the app's side of the hand-shake, as much of it as the game needs to start
  const parent = `<!doctype html><iframe sandbox="allow-scripts allow-pointer-lock" src="${s.gameOrigin}/frame?g=${game.id}&v=live"></iframe><script>
    addEventListener('message', (e) => {
      const staged = e.source !== document.querySelector('iframe').contentWindow;
      if (e.data?.type === 'ready') e.source.postMessage({ genie: 1, type: 'init', staged, player: { id: 'friend', name: 'Friend' } }, '*');
      if (e.data?.type === 'prepared' && staged) document.title = 'second frame prepared';
    });
  </script>`;

  const load = async () => {
    const context = await browser.newContext();
    t.after(() => context.close());
    await context.addInitScript(NO_POINTER_LOCK);
    const page = await context.newPage();
    const problems: string[] = [];
    const requests: { path: string; start: number; end: number }[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' || /preload/i.test(m.text())) problems.push(m.text()); });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.href === `${s.appOrigin}/harness`) return route.fulfill({ contentType: 'text/html', body: parent });
      if (url.origin !== s.gameOrigin) return route.abort();
      const request = { path: url.pathname, start: performance.now(), end: 0 };
      requests.push(request);
      await new Promise((r) => setTimeout(r, 80));
      try {
        const response = await route.fetch();
        request.end = performance.now();
        await route.fulfill({ response });
      } catch { /* the page was closed while this one was still on its way */ }
    });
    await page.goto(`${s.appOrigin}/harness`);
    const frame = await (await page.waitForSelector('iframe')).contentFrame();
    assert.ok(frame);
    for (let i = 0; ; i++) {
      const state = await frame.evaluate(() => (globalThis as any).__genie && { status: (globalThis as any).__genie.status, errors: (globalThis as any).__genie.errors }).catch(() => undefined);
      if (state?.status === 'running') break;
      assert.ok(i < 600 && state?.status !== 'error', `the game did not start: ${JSON.stringify(state)} ${problems.join(' | ')}`);
      await page.waitForTimeout(100);
    }
    await page.waitForTimeout(500); // late warnings and second requests
    assert.deepEqual(problems, []);
    return { page, problems, requests: [...requests] };
  };

  const hintedLoad = await load();
  // the studio's second frame, made ready behind the first while a draft changes
  const { key } = await api(`games/${game.id}/key`, undefined, owner.token);
  await hintedLoad.page.evaluate((src) => {
    const frame = document.createElement('iframe');
    frame.sandbox.value = 'allow-scripts allow-pointer-lock';
    frame.src = src;
    document.body.append(frame);
  }, `${s.gameOrigin}/frame?g=${game.id}&v=draft&k=${encodeURIComponent(key)}`);
  await hintedLoad.page.waitForFunction(() => document.title === 'second frame prepared', undefined, { timeout: 60_000 });
  assert.deepEqual(hintedLoad.problems, []);
  preload.on = false;
  const fast = hintedLoad.requests, slow = (await load()).requests;
  preload.on = true;

  // her body is asked for on demand, and stays that way
  const later = '/engine/bodies/genie.js';
  const paths = (list: typeof fast) => list.map((r) => r.path).filter((p) => p !== later).sort();
  const wanted = [...await preloadUrls(engineDir, threeDir), `/game/${game.id}/live/game.js`, '/engine/early.js', '/frame'];
  assert.deepEqual(paths(fast), wanted.sort(), 'each file exactly once, and nothing else');
  assert.deepEqual(paths(slow), paths(fast), 'the hints add no request');
  for (const list of [fast, slow]) assert.ok(list.filter((r) => r.path === later).length <= 1);
  const first = (list: typeof fast) => waves(list.filter((r) => r.path !== later));
  const [hintedWaves, plainWaves] = [first(fast), first(slow)];
  t.diagnostic(`request waves: ${hintedWaves} with hints, ${plainWaves} without`);
  assert.ok(hintedWaves < plainWaves, `${hintedWaves} waves with hints, ${plainWaves} without`);
});
