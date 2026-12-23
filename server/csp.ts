// The sandbox page's Content-Security-Policy, shared with the genie's tester so both enforce the same thing.
import { createHash } from 'node:crypto';

/**
 * No nonce: a nonce passes to everything a nonced module imports, and game code can read it back.
 * 'wasm-unsafe-eval' lets the physics engine compile WebAssembly; it does not allow eval.
 * connect-src: library files, and the textures the model loader unpacks from them (blob:). Nothing else.
 * The only inline script (the import map) is allowed by its hash; all others must come from the game origin.
 */
export function frameCsp(html: string, gameOrigin: string, appOrigin: string): string {
  const hashes = [...html.matchAll(/<script type="importmap">([\s\S]*?)<\/script>/g)]
    // The HTML parser turns CRLF into LF before the browser hashes the text.
    .map((m) => ` 'sha256-${createHash('sha256').update(m[1]!.replace(/\r\n?/g, '\n')).digest('base64')}'`)
    .join('');
  return (
    `default-src 'none'; script-src ${gameOrigin} 'wasm-unsafe-eval'${hashes}; style-src 'unsafe-inline'; ` +
    `img-src ${gameOrigin} data: blob:; connect-src ${gameOrigin}/assets/ blob:; base-uri 'none'; form-action 'none'; ` +
    `frame-src 'none'; frame-ancestors ${appOrigin}; ` +
    // No HTML sinks for game code: a srcdoc child frame would run without engine/early.js and get WebRTC back.
    `require-trusted-types-for 'script'; trusted-types 'none'; ` +
    // In the header so the page is an opaque origin however it is loaded, not only inside the app's iframe.
    `sandbox allow-scripts allow-pointer-lock`
  );
}
