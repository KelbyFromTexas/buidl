// TypeScript 7's installed native parser is a development-only dependency. This is a portability lint, NOT a sandbox.
import { API } from 'typescript/sync';
import { SyntaxKind } from 'typescript/ast';
import { posix } from 'node:path';
import { assertPackagePath, verifyPackage } from './manifest.mjs';

const DENIED = new Set([
  'window', 'document', 'navigator', 'location', 'history', 'screen', 'globalThis', 'global', 'self',
  'HTMLElement', 'HTMLCanvasElement', 'CanvasRenderingContext2D', 'WebGLRenderingContext', 'WebGL2RenderingContext', 'GPU',
  'AudioContext', 'Audio', 'HTMLAudioElement', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout',
  'setInterval', 'clearInterval', 'queueMicrotask', 'localStorage', 'sessionStorage', 'indexedDB', 'fetch',
  'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'ServiceWorker', 'Notification',
  'File', 'FileReader', 'Blob', 'URL', 'crypto', 'performance', 'Date', 'Intl', 'process', 'require', 'module',
  'exports', 'Buffer', 'Deno', 'Bun', 'eval', 'Function', 'AsyncFunction', 'WebAssembly', 'Atomics',
  'SharedArrayBuffer', 'THREE',
]);
const SCRIPT_EXTENSION = /\.(?:js|mjs|ts)$/;
const MAX_SCRIPT_BYTES = 1_000_000;
const MAX_NODES = 100_000;

function checkScript(api, source, { path = 'logic.ts', logicPaths = [path], runtimeModules = [] } = {}) {
  assertPackagePath(path);
  const issues = [];
  if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > MAX_SCRIPT_BYTES || !SCRIPT_EXTENSION.test(path)) {
    return { ok: false, issues: [{ path, line: 1, column: 1, code: 'source-limit', message: 'Expected a .ts/.js/.mjs script of at most 1 MB' }] };
  }
  const files = new Set([...logicPaths, ...runtimeModules].map(assertPackagePath));
  // No compiler configuration, plugin execution, or import resolution from disk: parse in memory.
  const lease = api.createSourceFile(path, source);
  try {
    const f = lease.sourceFile;
    const add = (node, code, message) => {
      const { line, character } = f.getLineAndCharacterOfPosition(Math.max(0, node?.getStart?.(f) ?? node?.pos ?? 0));
      issues.push({ path, line: line + 1, column: character + 1, code, message });
    };
    const diagnostics = api.transpileModule(source, { fileName: path, reportDiagnostics: true }).diagnostics ?? [];
    for (const d of diagnostics) if (d.category === 1) issues.push({ path, line: (d.startPosition?.line ?? 0) + 1, column: (d.startPosition?.character ?? 0) + 1, code: `syntax-${d.code}`, message: typeof d.text === 'string' ? d.text : 'Script syntax diagnostic' });
    if (f.referencedFiles.length || f.typeReferenceDirectives.length || f.libReferenceDirectives.length) add(f, 'reference', 'Triple-slash file, type, or library references are not portable');
    if (f.commonJsModuleIndicator) add(f, 'commonjs', 'Use ECMAScript modules, not CommonJS');
    let visited = 0;
    const pending = [f];
    while (pending.length) {
      const node = pending.pop();
      if (++visited > MAX_NODES) { add(node, 'source-limit', 'Script syntax tree is too large'); break; }
      const kind = node.kind;
      if (kind === SyntaxKind.Identifier && DENIED.has(node.text)) add(node, 'host-global', `Host-specific or non-deterministic identifier ${node.text}; use portable context/adapters`);
      if (kind === SyntaxKind.ImportDeclaration || kind === SyntaxKind.ExportDeclaration || kind === SyntaxKind.ImportType) {
        const module = node.moduleSpecifier ?? (kind === SyntaxKind.ImportType ? node.argument?.literal : undefined);
        if (module) {
          const spec = module.text;
          const target = typeof spec === 'string' && (spec.startsWith('./') || spec.startsWith('../')) ? posix.normalize(posix.join(posix.dirname(path), spec)) : '';
          if (!target || !files.has(target)) add(module, 'external-import', `Only relative imports of listed portable logic files are allowed: ${String(spec)}`);
        }
      }
      if (kind === SyntaxKind.ImportEqualsDeclaration || kind === SyntaxKind.ExportAssignment || kind === SyntaxKind.ImportKeyword || kind === SyntaxKind.MetaProperty || kind === SyntaxKind.AwaitExpression || kind === SyntaxKind.YieldExpression || kind === SyntaxKind.AsyncKeyword || node.asteriskToken) {
        // `export default` uses ExportAssignment; portable systems are named synchronous exports.
        add(node, 'unsupported-syntax', 'Use named synchronous portable exports; dynamic imports, async and CommonJS are not allowed');
      }
      if ((kind === SyntaxKind.PropertyAccessExpression || kind === SyntaxKind.ElementAccessExpression) && node.expression?.text === 'Math' && (node.name?.text ?? node.argumentExpression?.text) === 'random') add(node, 'random', 'Use the seeded context random() instead of Math.random()');
      // Detect obvious property-based host globals as well. This is deliberately not a proof against obfuscation.
      if (kind === SyntaxKind.ElementAccessExpression && DENIED.has(node.argumentExpression?.text)) add(node, 'host-global', 'Host-specific computed property is not portable');
      const children = [];
      node.forEachChild(child => { children.push(child); });
      for (let i = children.length - 1; i >= 0; --i) pending.push(children[i]);
    }
    return { ok: issues.length === 0, issues };
  } finally { lease.dispose(); }
}

export function validatePortableScript(source, options = {}) {
  const api = new API({ runExternalCode: false });
  try { return checkScript(api, source, options); }
  finally { api.close(); }
}

/** Validate every declared script, not just the entry point. Does not execute any package content. */
export function validatePortablePackage(manifest, files, { runtimeModules = [] } = {}) {
  const integrity = verifyPackage(manifest, files);
  const paths = integrity.manifest.files.filter(f => f.kind === 'logic').map(f => f.path);
  if (integrity.manifest.files.some(f => runtimeModules.includes(f.path))) throw new TypeError('Package cannot replace a host-approved runtime module');
  const byPath = new Map(files.map(f => [f.path, f]));
  const api = new API({ runExternalCode: false });
  try {
    const issues = paths.flatMap(path => {
      const content = byPath.get(path).content;
      let source;
      try { source = typeof content === 'string' ? content : new TextDecoder('utf-8', { fatal: true }).decode(content); }
      catch { return [{ path, line: 1, column: 1, code: 'encoding', message: 'Logic sources must contain valid UTF-8' }]; }
      return checkScript(api, source, { path, logicPaths: paths, runtimeModules }).issues;
    });
    return { ...integrity, ok: !issues.length, issues };
  } finally { api.close(); }
}
