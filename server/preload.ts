// What the sandbox page loads before its first frame, so the browser can be told about all of it at once
// instead of finding it one file at a time. Static imports count, including import-map add-ons.
// Renderer-specific imports marked @preload are awaited on startup; other dynamic imports
// (editor, physics, model loaders, post-processing) remain on demand.
import { readFile, stat } from 'node:fs/promises';
import { safeJoin } from './static.ts';

// PC expanded engine has 110 WebGL / 116 WebGPU startup modules. Keep a hard
// 160-module limit (including Three dependencies) for request and HTML size.
export const MAX_PRELOADS = 160;
const CHECK_MS = 2000;
const ENTRY = '/engine/boot.js';
const THREE_ENTRY = '/vendor/three/build/three.module.js'; // what 'three' means in the frame's import map...
const THREE_GPU_ENTRY = '/vendor/three/build/three.webgpu.js'; // ...and on a page that draws with WebGPU
const THREE_TSL_ENTRY = '/vendor/three/build/three.tsl.js';
const ADDON_PREFIX = '/vendor/three/examples/jsm/';

const WORD = /[\p{ID_Continue}$\u200c\u200d]+/uy;
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
type Token = { kind: 'word' | 'string' | 'mark' | 'other' | 'preload'; text: string };

/** Just enough of a JavaScript reader to tell code from comments, strings, templates and regular expressions. */
function tokens(code: string, keepPreload = false): Token[] {
  const out: Token[] = [];
  const braces: boolean[] = []; // true: this brace is a ${ inside a template
  let i = 0;
  const template = () => {
    for (; i < code.length; i++) {
      if (code[i] === '\\') i++;
      else if (code[i] === '`') { i++; break; }
      else if (code[i] === '$' && code[i + 1] === '{') { i += 2; braces.push(true); return; }
    }
    out.push({ kind: 'other', text: '`' });
  };
  /** Where a quoted thing ends on its own line, or -1 if it does not. */
  const closing = (end: string) => {
    let inClass = false;
    for (let j = i + 1; j < code.length && code[j] !== '\n'; j++) {
      if (code[j] === '\\') j++;
      else if (end === '/' && code[j] === '[') inClass = true;
      else if (end === '/' && code[j] === ']') inClass = false;
      else if (code[j] === end && !inClass) return j;
    }
    return -1;
  };
  while (i < code.length) {
    const c = code[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && code[i + 1] === '/') {
      const end = code.indexOf('\n', i);
      i = end < 0 ? code.length : end;
      continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      if (keepPreload && end >= 0) {
        const tagged = /^\s*@preload:(webgl|webgpu|all)\s*$/.exec(code.slice(i + 2, end));
        if (tagged) out.push({ kind: 'preload', text: tagged[1]! });
      }
      i = end < 0 ? code.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const end = closing(c);
      if (end >= 0) { out.push({ kind: 'string', text: code.slice(i + 1, end) }); i = end + 1; continue; }
    }
    if (c === '`') { i++; template(); continue; }
    if (c === '/') {
      const last = out[out.length - 1];
      const regex = !last || (last.kind === 'mark' && last.text !== ')' && last.text !== ']') || (last.kind === 'word' && BEFORE_REGEX.has(last.text));
      const end = regex ? closing('/') : -1;
      if (end >= 0) { out.push({ kind: 'other', text: '/' }); i = end + 1; continue; }
    }
    WORD.lastIndex = i;
    const word = WORD.exec(code)?.[0];
    if (word) { out.push({ kind: 'word', text: word }); i += word.length; continue; }
    i++;
    if (c === '{') braces.push(false);
    else if (c === '}' && braces.pop()) { template(); continue; }
    out.push({ kind: 'mark', text: c });
  }
  return out;
}

/** The addresses named by `import … from`, `import '…'` and `export … from`, in the order written. */
export function staticImports(code: string): string[] {
  return importsOf(tokens(code));
}

function importsOf(list: Token[]): string[] {
  const found: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const { kind, text } = list[i]!;
    if (kind !== 'word' || (text !== 'import' && text !== 'export') || list[i - 1]?.text === '.') continue;
    let j = i + 1;
    const first = list[j];
    if (!first) break;
    if (text === 'import') {
      if (first.kind === 'string') { found.push(first.text); continue; }
      // `import(` is on demand and `import.meta` names nothing
      if (first.kind !== 'word' && first.text !== '{' && first.text !== '*') continue;
    } else if (first.text !== '{' && first.text !== '*') continue;
    for (let depth = 0; j < list.length; j++) {
      const t = list[j]!;
      if (t.text === '{') depth++;
      else if (t.text === '}') depth--;
      else if (!depth && t.kind === 'word' && t.text === 'from' && list[j + 1]?.kind === 'string') { found.push(list[j + 1]!.text); break; }
      // anything else means this statement names no other file
      if (!depth && t.kind !== 'word' && t.text !== '}' && t.text !== ',' && t.text !== '*') break;
      if (!depth && text === 'export' && t.text === '}' && list[j + 1]?.text !== 'from') break;
    }
  }
  return found;
}

/** Explicit, literal dynamic imports that a trusted engine module awaits on its
 * selected backend before the first frame. An ordinary dynamic import stays lazy. */
export function startupImports(code: string, gpu = false): string[] {
  const list = tokens(code, true);
  const found = importsOf(list.filter(t => t.kind !== 'preload'));
  for (let i = 0; i + 4 < list.length; i++) {
    const start = list[i];
    if (start?.kind !== 'word' || start.text !== 'import') continue;
    const open = list[i + 1], tag = list[i + 2], spec = list[i + 3], close = list[i + 4];
    if (open?.text !== '(' || tag?.kind !== 'preload' || spec?.kind !== 'string' || close?.text !== ')' || list[i - 1]?.text !== 'await') continue;
    if (tag.text === 'all' || tag.text === (gpu ? 'webgpu' : 'webgl')) found.push(spec.text);
  }
  return found;
}

/** Resolve only the import-map namespaces the frame actually serves. 'three'
 * itself is the separate renderer root of the walk, not another fetch here. */
function importAddress(spec: string, from: string, gpu: boolean): string | null {
  if (spec === 'three/tsl') return gpu ? THREE_TSL_ENTRY : null;
  if (spec === 'three/webgpu') return gpu ? THREE_GPU_ENTRY : null;
  if (spec.startsWith('three/addons/')) {
    const suffix = spec.slice('three/addons/'.length);
    if (suffix.split('/').some(p => !p || p.startsWith('.') || /[%\\:?#]/.test(p))) return null;
    return ADDON_PREFIX + suffix;
  }
  if (!/^\.\.?\//.test(spec)) return null;
  const next = new URL(spec, `http://game.invalid${from}`);
  return next.pathname + next.search;
}

/** The file behind a frame module address, or null. Same served module roots. */
function fileOf(url: string, engineDir: string, threeDir: string): string | null {
  if (!/\.m?js$/.test(url)) return null;
  if (url.startsWith('/engine/')) return safeJoin(engineDir, url.slice('/engine/'.length));
  if (url.startsWith('/vendor/three/build/') || url.startsWith(ADDON_PREFIX)) return safeJoin(threeDir, url.slice('/vendor/three/'.length));
  return null;
}

const stampOf = async (file: string) => {
  try {
    const info = await stat(file);
    return info.isFile() ? `${info.mtimeMs}:${info.size}` : '';
  } catch {
    return '';
  }
};

type Found = { urls: string[]; stamps: [file: string, stamp: string][] };

async function walk(engineDir: string, threeDir: string, three: string): Promise<Found> {
  const urls: string[] = [];
  const stamps: Found['stamps'] = [];
  const seen = new Set<string>();
  for (const entry of [ENTRY, three]) {
    const queue = [entry];
    for (let i = 0; i < queue.length && urls.length < MAX_PRELOADS; i++) {
      const url = queue[i]!;
      const file = seen.has(url) ? null : fileOf(url, engineDir, threeDir);
      seen.add(url);
      if (!file) continue;
      // taken before reading, so that an edit made meanwhile is seen next time
      const stamp = await stampOf(file);
      stamps.push([file, stamp]); // a missing one too: it may appear
      if (!stamp) continue;
      const code = await readFile(file, 'utf8');
      urls.push(url);
      for (const spec of startupImports(code, three === THREE_GPU_ENTRY)) {
        const next = importAddress(spec, url, three === THREE_GPU_ENTRY);
        if (next) queue.push(next);
      }
    }
    // without the engine there is nothing to hint at
    if (entry === ENTRY && !urls.length) break;
  }
  return { urls, stamps };
}

type Kept = { found?: Found; checked: number; job?: Promise<string[]> };
const kept = new Map<string, Kept>();

async function refresh(entry: Kept, engineDir: string, threeDir: string, three: string): Promise<string[]> {
  try {
    const old = entry.found;
    const same = old && (await Promise.all(old.stamps.map(async ([file, stamp]) => (await stampOf(file)) === stamp))).every(Boolean);
    if (!same) entry.found = await walk(engineDir, threeDir, three);
  } catch {
    entry.found = undefined; // no hints this time; looked for again later
  }
  entry.checked = Date.now();
  return entry.found?.urls ?? [];
}

/** Every address the engine loads at start, in a stable order. Empty if that cannot be told. Never rejects. */
export function preloadUrls(engineDir: string, threeDir: string, gpu = false): Promise<string[]> {
  const three = gpu ? THREE_GPU_ENTRY : THREE_ENTRY;
  const key = `${engineDir}\0${threeDir}\0${three}`;
  let entry = kept.get(key);
  if (!entry) kept.set(key, (entry = { checked: 0 }));
  if (entry.job) return entry.job;
  // a failed look waits its turn too, so a file that cannot be read is not tried again for every visitor
  if (Date.now() - entry.checked < CHECK_MS) return Promise.resolve(entry.found?.urls ?? []);
  return (entry.job = refresh(entry, engineDir, threeDir, three).finally(() => { entry.job = undefined; }));
}

/** Tests switch this off to measure what the hints are worth. */
export const preload = { on: true };

const attribute = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The page with a modulepreload line for each engine file and for the game's code, just before </head>.
 * It only fetches: nothing runs earlier or in another order. After the import map, which some browsers
 * ignore once a module has started loading. */
export async function withPreloads(html: string, engineDir: string, threeDir: string, gameUrl: string): Promise<string> {
  if (!preload.on) return html;
  const urls = await preloadUrls(engineDir, threeDir, html.includes(THREE_GPU_ENTRY));
  if (!urls.length) return html;
  const lines = [...urls, gameUrl].map((url) => `<link rel="modulepreload" href="${attribute(url)}">\n`).join('');
  return html.replace('</head>', () => `${lines}</head>`);
}
