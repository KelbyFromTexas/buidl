// Turns the recipes of surfaces (engine/industrial-surfaces.js, engine/outdoor-surfaces.js) into WebAssembly:
//   node scripts/build-tiles.mjs [path of an installed assemblyscript/bin/asc.js]
// The recipes are plain arithmetic, so their own source is read and only its types are added. Without a path the compiler is
// fetched by npx; the engine itself does not need it. test/tiles.test.ts compares every byte of every picture with the recipes.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { industrialFacts, industrialKinds, weathered } from '../engine/industrial-surfaces.js';
import { KINDS } from '../engine/outdoor-surfaces.js';

const VERSION = '0.28.21';
const HELPERS = `
@unmanaged class Colour { r: f64; g: f64; b: f64 }
@unmanaged class Cell { near: f64; edge: f64; id: f64 }
// colours and cells live for one pixel, so they take turns in a ring
const RING: usize = memory.data(4096), OUT: usize = memory.data(1048576), HIGH: usize = memory.data(262144);
let turn: usize = 0;
@inline function room(): usize { turn = (turn + 32) & 4095; return RING + turn; }
@inline function C(r: f64, g: f64, b: f64): Colour { const c = changetype<Colour>(room()); c.r = r; c.g = g; c.b = b; return c; }
@inline function clamp(v: f64, lo: f64 = 0, hi: f64 = 1): f64 { return Math.max(lo, Math.min(hi, v)); }
@inline function mix(a: f64, b: f64, x: f64): f64 { return a + (b - a) * x; }
@inline function fade(x: f64): f64 { return x * x * (3 - 2 * x); }
@inline function step(start: f64, end: f64, x: f64): f64 { return fade(clamp((x - start) / (end - start))); }
@inline function fraction(x: f64): f64 { return x - Math.floor(x); }
@inline function wrap(n: f64, m: f64): f64 { const a = <i32>n % <i32>m; return <f64>(a < 0 ? a + <i32>m : a); }
@inline function mixed(x: i32, y: i32, s: i32): f64 { let h = ((x + 17) * 374761393) ^ ((y + 47) * 668265263) ^ (s * <i32>2246822519); h = (h ^ (h >>> 13)) * 1274126177; return <f64><u32>(h ^ (h >>> 16)) / 4294967296.0; }
@inline function hash(x: f64, y: f64, s: f64): f64 { return mixed(<i32>x, <i32>y, <i32>s); }
// A picture asks for the same lattice points tens of thousands of times: each lattice is hashed once, and forgotten with the next picture.
const TAGS: usize = memory.data(16384), TABLES: usize = memory.data(1048576);
let used: usize = 0, picture: i32 = 0;
const SLOTS: usize = 1023;
function hashed(slot: usize, wide: i32, high: i32, s: i32): usize {
  let tag = TAGS + (slot << 4);
  while (load<i32>(tag, 8) == picture) { // taken: by this one, or go on to the next
    if (load<i32>(tag) == ((wide << 16) | high) && load<i32>(tag, 4) == s) return <usize>load<i32>(tag, 12);
    slot = (slot + 1) & SLOTS; tag = TAGS + (slot << 4);
  }
  const t = TABLES + used; used += (<usize>(wide * high)) << 3; if (used > 1048576) unreachable(); // then the recipes paint it themselves
  for (let y = 0, p = t; y < high; y++) for (let x = 0; x < wide; x++, p += 8) store<f64>(p, mixed(x, y, s));
  store<i32>(tag, (wide << 16) | high); store<i32>(tag, s, 4); store<i32>(tag, picture, 8); store<i32>(tag, <i32>t, 12); return t;
}
@inline function lattice(wide: i32, high: i32, s: i32): usize {
  const slot = <usize>((s * 5 + wide) & 1023), tag = TAGS + (slot << 4);
  return load<i32>(tag) == ((wide << 16) | high) && load<i32>(tag, 4) == s && load<i32>(tag, 8) == picture ? <usize>load<i32>(tag, 12) : hashed(slot, wide, high, s);
}
function noise(u: f64, v: f64, gx: f64, gy: f64, seed: f64): f64 {
  const x = u * gx, y = v * gy, ix = Math.floor(x), iy = Math.floor(y), tx = fade(x - ix), ty = fade(y - iy), wide = <i32>gx, high = <i32>gy, s = <i32>seed;
  let x0 = <i32>ix % wide, y0 = <i32>iy % high; if (x0 < 0) x0 += wide; if (y0 < 0) y0 += high;
  const x1 = x0 + 1 == wide ? 0 : x0 + 1, y1 = y0 + 1 == high ? 0 : y0 + 1;
  const t = lattice(wide, high, s), r0 = t + ((<usize>(y0 * wide)) << 3), r1 = t + ((<usize>(y1 * wide)) << 3), a = (<usize>x0) << 3, b = (<usize>x1) << 3;
  return mix(mix(load<f64>(r0 + a), load<f64>(r0 + b), tx), mix(load<f64>(r1 + a), load<f64>(r1 + b), tx), ty);
}
@inline function fbm(u: f64, v: f64, n: f64, s: f64): f64 { return 0.5 * noise(u, v, n, n, s) + 0.27 * noise(u, v, n * 2, n * 2, s + 1) + 0.15 * noise(u, v, n * 4, n * 4, s + 2) + 0.08 * noise(u, v, n * 8, n * 8, s + 3); }
@inline function blend(a: Colour, b: Colour, t: f64): Colour { return C(mix(a.r, b.r, t), mix(a.g, b.g, t), mix(a.b, b.b, t)); }
@inline function dim(c: Colour, k: f64): Colour { return C(c.r * k, c.g * k, c.b * k); }
@inline function add(c: Colour, k: f64): Colour { return C(c.r + k, c.g + k, c.b + k); }
function stones(u: f64, v: f64, n: f64, seed: f64, loose: f64 = 0.8): Cell {
  const x = u * n, y = v * n, X = Math.floor(x), Y = Math.floor(y);
  const wide = <i32>n, s0 = <i32>seed, across = lattice(wide, wide, s0), along = lattice(wide, wide, s0 + 1);
  let a: f64 = 81, b: f64 = 81, id: f64 = 0; // squares
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const c = <i32>wrap(Y + j, n) * wide + <i32>wrap(X + i, n), o = (<usize>c) << 3;
    const p = X + i + 0.5 + (load<f64>(across + o) - 0.5) * loose - x, q = Y + j + 0.5 + (load<f64>(along + o) - 0.5) * loose - y, d = p * p + q * q;
    if (d < a) { b = a; a = d; id = c; } else if (d < b) b = d;
  }
  const s = changetype<Cell>(room()); s.near = Math.sqrt(a); s.edge = Math.sqrt(b) - s.near; s.id = id; return s;
}
let high: f64 = 0, rough: f64 = 0, shade: f64 = 0, metal: f64 = 0;
@inline function out(c: Colour, h: f64, r: f64, s: f64, m: f64 = 0): Colour { high = h; rough = r; shade = s; metal = m; return c; }
@inline function byte(x: f64): u8 { return <u8>Math.round(clamp(x, 0, 255)); }
@inline function put(k: usize, c: Colour, least: f64): void {
  const i = OUT + (k << 2), o = i + 524288; store<f32>(HIGH + (k << 2), <f32>high);
  store<u8>(i, byte(c.r)); store<u8>(i + 1, byte(c.g)); store<u8>(i + 2, byte(c.b)); store<u8>(i + 3, 255);
  store<u8>(o, byte(255 * clamp(shade))); store<u8>(o + 1, byte(255 * clamp(rough, least, 1))); store<u8>(o + 2, byte(255 * clamp(metal))); store<u8>(o + 3, 255);
}
@inline function at(x: i32, y: i32): f64 { return <f64>load<f32>(HIGH + (<usize>((y & 255) * 256 + (x & 255)) << 2)); }
`;
const LOOPS = `
export function outdoor(kind: i32, wear: f64): usize {
  picture++; used = 0;
  for (let y = 0, k = 0; y < 256; y++) for (let x = 0; x < 256; x++, k++) put(k, outdoorAt(kind, <f64>x / 256, <f64>y / 256, wear, mixed(x, y, 5)), 0.05);
  const bump = bumpOf(kind);
  for (let y = 0, i = OUT + 262144; y < 256; y++) for (let x = 0; x < 256; x++, i += 4) {
    const nx = (at(x - 1, y) - at(x + 1, y)) * 0.5 * bump, ny = (at(x, y - 1) - at(x, y + 1)) * 0.5 * bump, inv = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
    store<u8>(i, <u8>Math.round(nx * inv + 127.5)); store<u8>(i + 1, <u8>Math.round(ny * inv + 127.5)); store<u8>(i + 2, <u8>Math.round(inv + 127.5)); store<u8>(i + 3, 255);
  }
  return OUT;
}
export function industrial(kind: i32, wear: f64): usize {
  picture++; used = 0;
  const seed = <f64>(kind + 19);
  for (let y = 0, k = 0; y < 256; y++) for (let x = 0; x < 256; x++, k++) put(k, industrialAt(kind, <f64>x / 256, <f64>y / 256, wear, mixed(x, y, kind + 30), seed), 0.08);
  for (let y = 0, i = OUT + 262144; y < 256; y++) for (let x = 0; x < 256; x++, i += 4) {
    const nx = (at(x - 1, y) - at(x + 1, y)) * 0.7, ny = (at(x, y - 1) - at(x, y + 1)) * 0.7, inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
    store<u8>(i, byte((nx * inv * 0.5 + 0.5) * 255)); store<u8>(i + 1, byte((ny * inv * 0.5 + 0.5) * 255)); store<u8>(i + 2, byte((inv * 0.5 + 0.5) * 255)); store<u8>(i + 3, 255);
  }
  return OUT;
}
`;
/** The body of a recipe with colours and results as the machine has them. */
const typed = (f) => {
  const s = String(f).replace(/\r/g, '');
  return s.slice(s.indexOf('{') + 1, s.lastIndexOf('}'))
    .replace(/return \[([\s\S]*)\];/g, 'return out($1);')
    .replace(/\[\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\]/g, 'C($1, $2, $3)')
    .replace(/Math\.hypot\((\w+),\s*(\w+)\)/g, 'Math.sqrt($1 * $1 + $2 * $2)')
    .replace(/\bTAU\b/g, '(Math.PI * 2)').replace(/===/g, '==').replace(/(^|[^\w.])\.(\d)/g, '$10.$2');
};
const kinds = Object.entries(KINDS), number = (n) => (Number.isInteger(n) ? `${n}.0` : String(n));
const source = [HELPERS,
  ...kinds.map(([name, k]) => `function ${name}(u: f64, v: f64, wear: f64, grit: f64): Colour {${typed(k.paint)}}`),
  `function weathered(u: f64, v: f64, wear: f64, grit: f64, look: i32, seed: f64, base: Colour, rough: f64, metal: f64): Colour {${typed(weathered)}}`,
  `function outdoorAt(kind: i32, u: f64, v: f64, wear: f64, grit: f64): Colour { switch (kind) { ${kinds.map(([name], i) => `case ${i}: return ${name}(u, v, wear, grit);`).join(' ')} } return unreachable(); }`,
  `function bumpOf(kind: i32): f64 { switch (kind) { ${kinds.map(([, k], i) => `case ${i}: return ${number(k.bump)};`).join(' ')} } return unreachable(); }`,
  `function industrialAt(kind: i32, u: f64, v: f64, wear: f64, grit: f64, seed: f64): Colour { switch (kind) { ${industrialKinds.map((name, i) => { const f = industrialFacts(name); return `case ${i}: return weathered(u, v, wear, grit, ${f.look}, seed, C(${f.color}), ${number(f.rough)}, ${number(f.metal)});`; }).join(' ')} } return unreachable(); }`,
  LOOPS].join('\n');

const dir = mkdtempSync(path.join(tmpdir(), 'tiles-')), args = ['tiles.ts', '-O3s', '--noAssert', '--runtime', 'stub', '--use', 'abort=', '-o', 'tiles.wasm'];
try {
  writeFileSync(path.join(dir, 'tiles.ts'), source);
  if (process.argv[2]) execFileSync(process.execPath, [path.resolve(process.argv[2]), ...args], { cwd: dir, stdio: 'inherit' });
  else execFileSync('npx', ['--yes', '--package', `assemblyscript@${VERSION}`, 'asc', ...args], { cwd: dir, stdio: 'inherit', shell: process.platform === 'win32' });
  const wasm = readFileSync(path.join(dir, 'tiles.wasm'));
  writeFileSync(new URL('../engine/tiles-wasm.js', import.meta.url), `// Made by scripts/build-tiles.mjs. Do not edit.\nexport const CODE = '${wasm.toString('base64')}';\n`);
  console.log(`${wasm.length} bytes`);
} finally { rmSync(dir, { recursive: true, force: true }); }
