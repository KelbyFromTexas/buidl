// Draws one game in the real frame with each renderer, for tests that compare what comes out.
import { readFile } from 'node:fs/promises';
import type { Browser, Page } from 'playwright-core';
import { GAME, serve } from '../genie/test-game.ts';
import { webgpuPage } from '../server/webgpu.ts';

export type Pixels = { width: number; height: number; data: Uint8Array };

export async function openGame(browser: Browser, code: string, renderer: 'webgl' | 'webgpu', size = { width: 480, height: 270 }, log?: (text: string) => void) {
  const page = await browser.newPage({ viewport: size });
  await page.addInitScript(() => { let s = 7; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { log?.(m.text()); if (m.type() === 'error') errors.push(m.text()); });
  const html = await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8');
  await page.route('**/*', (r) => serve(r, code, renderer === 'webgpu' ? webgpuPage(html) : html, (u) => errors.push(u)));
  await page.goto(GAME + '/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(() => (window as any).__genie?.ready || (window as any).__genie?.errors.length, undefined, { timeout: 60_000 });
  errors.push(...await page.evaluate(() => (window as any).__genie.errors as string[]));
  return { page, errors };
}

export const frames = (page: Page, n = 3) => page.evaluate((k) => new Promise<void>((done) => {
  const g = (window as any).__genie, until = g.frames + k, look = () => (g.frames >= until ? done() : void setTimeout(look, 15)); look();
}), n);

/** What is on the screen, decoded by the browser itself. */
export async function pixels(browser: Browser, page: Page): Promise<Pixels> {
  const png = (await page.screenshot()).toString('base64'), other = await browser.newPage();
  const out = await other.evaluate(async (b64) => {
    const image = new Image(); image.src = 'data:image/png;base64,' + b64; await image.decode();
    const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
    const x = c.getContext('2d')!; x.drawImage(image, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data; let s = '';
    for (let i = 0; i < d.length; i += 4) s += String.fromCharCode(d[i]!, d[i + 1]!, d[i + 2]!);
    return { width: c.width, height: c.height, data: btoa(s) };
  }, png);
  await other.close();
  return { ...out, data: new Uint8Array(Buffer.from(out.data, 'base64')) };
}

/** Mean difference per channel (0-255), and the share of pixels that differ clearly. */
export function difference(a: Pixels, b: Pixels): { mean: number; far: number } {
  let sum = 0, far = 0;
  for (let i = 0; i < a.data.length; i += 3) {
    const d = [0, 1, 2].map((c) => Math.abs(a.data[i + c]! - b.data[i + c]!));
    sum += d[0]! + d[1]! + d[2]!;
    if (Math.max(...d) > 40) far++;
  }
  return { mean: sum / a.data.length, far: far / (a.data.length / 3) };
}
