import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GAME, serve, launch } from '../genie/test-game.ts';

test('real WebGL: high bloom is antialiased and changing to low releases targets without resetting the world', { timeout:120_000 }, async t => {
  let browser;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:400,height:224}, deviceScaleFactor:2});
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' || m.text().includes('Optional glow unavailable')) errors.push(m.text()); });
  const html = await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8');
  const fixture = `import * as T from 'three'; export default {setup(w){
    w.graphics.configure({quality:'high',exposure:1.3}); w.fx.post({bloom:.55,threshold:.7});
    w.me.data.displayProbe=419; w.controller.genie=false;
    const m=new T.Mesh(new T.BoxGeometry(1,1,1), new T.MeshStandardMaterial({emissive:0xff6220,emissiveIntensity:2})); w.add(m);
  }};`;
  await page.route('**/*', r => serve(r, fixture, html, u => errors.push(u)));
  await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(() => (window as any).__genie?.ready, undefined, {timeout:45_000});
  const read = () => page.evaluate(() => {
    const s=(window as any).__genie, w=s.world, r=w.renderer;
    return {q:s.graphics, ratio:r.getPixelRatio(), calls:s.calls, exposure:r.toneMappingExposure, textures:r.info.memory.textures,
      id:w.me.data.displayProbe, frame:s.frames, errors:s.errors, drawWidth:r.domElement.width};
  });
  const high=await read();
  assert.equal(high.q.tier,'high'); assert.equal(high.ratio,2); assert.equal(high.drawWidth,800);
  assert.equal(high.exposure,1.3); assert.ok(high.calls >= 8, 'glow chain actually draws'); assert.equal(high.id,419);
  await page.evaluate(() => (window as any).__genie.world.graphics.configure({quality:'low'}));
  await page.waitForFunction((f:number) => (window as any).__genie.frames>f+2,high.frame);
  const low=await read(); assert.equal(low.q.tier,'low'); assert.equal(low.drawWidth,400);
  assert.ok(low.calls < high.calls); assert.ok(low.textures < high.textures); assert.equal(low.id,419);
  await page.evaluate(() => (window as any).__genie.world.graphics.configure({quality:'balanced'}));
  await page.waitForFunction((c:number) => (window as any).__genie.calls>c,low.calls);
  const balanced=await read(); assert.equal(balanced.drawWidth,600); assert.ok(balanced.calls < high.calls, 'FXAA only runs on high');
  assert.deepEqual([...high.errors,...low.errors,...balanced.errors,...errors],[]);
  t.diagnostic(JSON.stringify({high,low,balanced}));
});
