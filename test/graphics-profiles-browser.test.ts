// The page finds out what it runs on, and a profile changes how much is drawn, in both renderers.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { cardKind } from '../engine/graphics.js';
import { frames, openGame } from './render-both.ts';

let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
before(async () => { try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; } });
after(async () => { await browser?.close(); });
const GAME = `export default { setup(w) { globalThis.w = w; w.controller.mode = 'none'; w.controller.genie = false; w.kit.sky(); w.kit.terrain({}); w.camera.position.set(0, 3, 9); } };`;

test('profiles in the page', { timeout: 120_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  await Promise.all((['webgl', 'webgpu'] as const).map(async (renderer) => {
    const { page, errors } = await openGame(browser!, GAME, renderer, { width: 2048, height: 1200 }), url = page.url();
    const read = () => page.evaluate(() => { const c = document.getElementById('view') as HTMLCanvasElement, g = (globalThis as any).w.graphics; return { profile: g.profile, tier: g.tier, pixels: c.width * c.height, shadows: g.get().shadows }; });
    const card = await page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl', { powerPreference: 'high-performance' })!, e = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); });
    const own = await read(), kind = cardKind(card); t.diagnostic(`${renderer}: ${card} ${JSON.stringify(own)}`);
    assert.equal(own.profile, kind === 'software' ? 'software' : kind === 'integrated' ? 'integrated' : 'desktop');
    for (const [profile, most] of [['integrated', 3_110_400], ['mobile', 1_600_000], ['software', 518_400]] as const) {
      await page.goto(`${url}&profile=${profile}`); await page.waitForFunction(() => (window as any).__genie?.ready); await frames(page, 5);
      const s = await read(); assert.equal(s.profile, profile); assert.ok(s.pixels <= most * 1.01 && s.pixels > most * 0.3, JSON.stringify(s)); assert.equal(s.shadows, profile !== 'software');
    }
    await page.goto(`${url}&profile=toString`); await page.waitForFunction(() => (window as any).__genie?.ready); assert.equal((await read()).profile !== 'mobile', true);
    assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []); await page.close();
  }));
});
