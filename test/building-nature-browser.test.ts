// A street and a wood, drawn by both renderers: alike, without errors, and cheap enough to stand in.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
before(async () => { try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; } });
after(async () => { await browser?.close(); });
const GAME = `import * as THREE from 'three'; export default { setup(w) { globalThis.w=w; w.controller.mode='none'; w.controller.genie=false; w.graphics.configure({quality:'high'}); w.scene.background=new THREE.Color(0xa9c4dd); w.surfaces.environment('daylight'); w.scene.environmentIntensity=.55;
 const sun=new THREE.DirectionalLight(0xfff0d8,3.2);sun.position.set(-25,38,30);w.scene.add(sun,new THREE.HemisphereLight(0xbfd8f2,0x6b5c45,.5));
 const o=new THREE.Mesh(w.surfaces.meterUV(new THREE.PlaneGeometry(160,160)),w.surfaces.material('turf'));o.rotation.x=-Math.PI/2;w.add(o); w.time=0;
 globalThis.hs=[['cottage',-13],['townhouse',0]].map(([style,x],i)=>w.building.build({style,at:[x,0],seed:i+3})); globalThis.f=w.nature.scatter({kinds:['oak','pine','birch','bush','fern','boulder'],count:160,area:{x:0,z:-12,w:90,d:70},avoid:hs,seed:4});
 globalThis.look=(p,q)=>{w.camera.position.set(...p);w.camera.lookAt(...q)}; look([-14,4,18],[-5,3.5,0]); } };`;
const VIEWS = { street: '[-14,4,18],[-5,3.5,0]', kitchen: '[hs[1].rooms[1].x-2,1.8,hs[1].rooms[1].z+1.4],[hs[1].rooms[1].x+2,.8,hs[1].rooms[1].z-1]', wood: '[24,1.8,-8],[30,2.4,-30]' };

test('both renderers show the same street, rooms and wood', { timeout: 120_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  const shots: Record<string, any>[] = [];
  for (const renderer of ['webgl', 'webgpu'] as const) {
    const { page, errors } = await openGame(browser, GAME, renderer, { width: 640, height: 360 }), out: Record<string, any> = {};
    await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForFunction(() => (globalThis as any).w.graphics.reducedMotion); // no wind: both at the same moment
    for (const [name, v] of Object.entries(VIEWS)) {
      await page.evaluate(`look(${v})`); await frames(page, 30); out[name] = await pixels(browser, page);
      const cost = await page.evaluate('({ calls: __genie.calls, triangles: __genie.triangles, late: __genie.shaders?.late ?? 0, tier: w.graphics.tier })') as any;
      t.diagnostic(`${renderer} ${name} ${JSON.stringify(cost)}`);
      assert.ok(cost.calls < 170, JSON.stringify(cost));
    }
    assert.equal(await page.evaluate('w.materials.check().length'), 0);
    assert.equal(await page.evaluate('look([-14,4,140],[0,0,0]); 1'), 1); await page.waitForTimeout(400);
    assert.equal(await page.evaluate("hs.every((h) => !h.root.getObjectByName('building inside').visible)"), true, 'furniture is left out from far away');
    assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []);
    shots.push(out); await page.close();
  }
  for (const name of Object.keys(VIEWS)) {
    const d = difference(shots[0]![name], shots[1]![name]); t.diagnostic(`${name} ${JSON.stringify(d)}`);
    assert.ok(d.mean < 1.5 && d.far < 0.015, name + JSON.stringify(d));
    const lit = shots[1]![name].data as Uint8Array; assert.ok(new Set(lit).size > 100, 'a picture, not a blank');
  }
});
