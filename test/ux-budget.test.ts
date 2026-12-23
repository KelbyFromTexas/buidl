import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const css = readFileSync(path.join(root, 'web/src/buidl.css'), 'utf8');
const color = (name: string) => {
  const hex = css.match(new RegExp(`--${name}:\\s*#([0-9a-f]{6})\\b`, 'i'))?.[1];
  assert.ok(hex, `Missing hex token ${name}`);
  return hex!;
};
const luminance = (hex: string) => hex.match(/../g)!.map(c => parseInt(c, 16) / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [.2126, .7152, .0722][i]!, 0);
const contrast = (a: string, b: string) => { const x = luminance(color(a)), y = luminance(color(b)); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05); };

test('BUIDL semantic text / control tokens meet their contrast budgets against intended surfaces', () => {
  for (const bg of ['background-deep', 'background-primary', 'background-secondary', 'background-elevated', 'background-interactive']) {
    for (const fg of ['text-primary', 'text-secondary', 'text-tertiary', 'brand-primary', 'brand-gold', 'success', 'warning', 'danger', 'information'])
      assert.ok(contrast(fg,bg) >= 4.5, `${fg} on ${bg}: ${contrast(fg,bg).toFixed(2)}`);
    for (const border of ['border-control', 'border-active', 'brand-highlight'])
      assert.ok(contrast(border,bg) >= 3, `${border} on ${bg}: ${contrast(border,bg).toFixed(2)}`);
  }
  assert.ok(contrast('on-brand','brand-primary') >= 4.5);
  assert.ok(contrast('danger','surface-error') >= 4.5);
});

test('production shell initial static JS budget', t => {
  const dist = path.join(root, 'web/dist');
  if (!existsSync(path.join(dist, 'index.html'))) return t.skip('Run npm run build first.');
  const html = readFileSync(path.join(dist,'index.html'), 'utf8');
  const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^" ]+\.js)"/g)].map(m => m[1]!))];
  assert.ok(assets.length > 0, 'No shell JS found');
  const total = assets.reduce((n,p) => n + gzipSync(readFileSync(path.join(dist,p))).length, 0);
  const baseline = 132_684; // base 10fb5ff, same production build format and node:zlib gzip
  t.diagnostic(`Initial static script/preload gzip: ${total} bytes (base ${baseline}, ${(100 * (1 - total / baseline)).toFixed(1)}% reduction). Dynamic route JS is measured separately by the browser fixture.`);
  assert.ok(total <= Math.floor(baseline * .8), `Static shell exceeds 20%-reduction target: ${total}`);
});
