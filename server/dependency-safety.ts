// CVE-2025-3194 / GHSA-3gc7-fjrx-p6mg: the native bigint-buffer binding
// has no upstream patch. Our clean install disables lifecycle compilation.
// At protected startup confirm the optional native module cannot resolve;
// the package's existing portable JavaScript fallback is used instead.
// Never load or execute a discovered native file to check this.
import { createRequire } from 'node:module';
import path from 'node:path';

const localRequire = createRequire(import.meta.url);

export function assertNoVulnerableNativeBinding(moduleRoot?: string): void {
  const fromLayout = createRequire(localRequire.resolve('@solana/buffer-layout-utils'));
  const packageFile = fromLayout.resolve('bigint-buffer/package.json');
  const packageRequire = createRequire(packageFile);
  const root = moduleRoot ?? path.dirname(packageFile);
  const bindings = packageRequire('bindings') as (opts: { module_root: string; bindings: string; path: true }) => string;
  let found: string;
  try {
    found = bindings({ module_root: root, bindings: 'bigint_buffer', path: true });
  } catch (error) {
    // bindings reports all candidate paths in this exact missing-addon case.
    // Other resolution errors are not evidence that the native code is absent.
    if (Array.isArray((error as { tries?: unknown })?.tries)) return;
    throw new Error('Could not verify the optional bigint-buffer native binding is absent');
  }
  if (found) throw new Error('Unsafe optional bigint-buffer native binding found. Run a clean npm ci with dependency lifecycle scripts disabled before starting a protected deployment.');
}
