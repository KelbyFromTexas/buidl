// 25 km from the middle of a world the picture must be as steady as in the middle: a card's own numbers are 2 mm apart there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

// single things, a group of equal crates, instances and a bent body, close to the camera
const GAME = `import * as THREE from 'three'; export default { setup(w) { w.controller.mode='none'; w.controller.genie=false; w.graphics.configure({quality:'high'}); Object.assign(globalThis,{w,THREE});
 const sun=new THREE.DirectionalLight(0xffffff,3); sun.position.set(3,6,4); w.scene.add(sun,new THREE.HemisphereLight(0xffffff,0x445566,1));
 const all=globalThis.all=new THREE.Group(); const m=[0xcc4444,0x44aa55,0x4466cc].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.6}));
 const place=globalThis.place=(X,Z)=>{ for(const o of things){o.position.set(o.home[0]+X,o.home[1],o.home[2]+Z);} many.position.set(X,0,Z); globalThis.eye=(d)=>{w.camera.position.set(X+.6+d,1.1,Z+3);w.camera.lookAt(X+d,.6,Z);w.camera.updateMatrixWorld();}; eye(0); };
 const things=[]; const g=new THREE.TorusKnotGeometry(.3,.1,80,16); for(let i=0;i<9;i++){const o=new THREE.Mesh(i%3?g:new THREE.SphereGeometry(.3,32,16),m[i%3]);o.home=[i%3-1,.5+Math.floor(i/3)*.7,-Math.floor(i/3)*.4];things.push(o);w.scene.add(o);}
 for(let i=0;i<12;i++){const o=new THREE.Mesh(new THREE.BoxGeometry(.3,.3,.3),m[1]);o.home=[(i%6)*.4-1,.15,.9+Math.floor(i/6)*.5];o.rotation.y=i;things.push(o);w.scene.add(o);}
 const many=new THREE.InstancedMesh(new THREE.ConeGeometry(.1,.4,12),m[2],10),d=new THREE.Object3D();for(let i=0;i<10;i++){d.position.set(i*.3-1.4,.2,.4);d.updateMatrix();many.setMatrixAt(i,d.matrix)}w.scene.add(many); { const g=new THREE.CylinderGeometry(.12,.12,1,16,12),p=g.attributes.position,si=[],sw=[]; for(let i=0;i<p.count;i++){const u=Math.min(1,Math.max(0,p.getY(i)+.5));si.push(0,1,0,0);sw.push(1-u,u,0,0)} g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(si,4));g.setAttribute('skinWeight',new THREE.Float32BufferAttribute(sw,4)); const a=new THREE.Bone(),b=new THREE.Bone();a.add(b);const o=new THREE.SkinnedMesh(g,m[0]);o.add(a);o.bind(new THREE.Skeleton([a,b]));b.rotation.z=.7;o.frustumCulled=false;o.home=[1.2,.6,.3];things.push(o);w.scene.add(o); } place(0,0);
 } };`;

test('nothing shakes far from the middle of the world', { timeout: 240_000 }, async (t) => {
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const { page, errors } = await openGame(browser, GAME, 'webgpu', { width: 640, height: 360 });
  await frames(page, 60);
  const shot = async (code: string) => { await page.evaluate(code); await frames(page, 30); return pixels(browser, page); };
  for (const what of ['plain', 'with effects']) await t.test(what, async () => {
    if (what !== 'plain') { await page.evaluate('w.fx.post({ bloom: .2 })'); await frames(page, 90); }
    const middle = await shot('place(0, 0)'), edge = await shot('place(25440.5, -25440.5)'), d = difference(middle, edge);
    const steps: number[] = []; let last = edge;
    for (let i = 1; i <= 6; i++) { const next = await shot(`eye(${i / 1000})`); steps.push(difference(last, next).mean); last = next; }
    t.diagnostic(`${what}: middle and edge differ by ${d.mean.toFixed(4)}; six steps of a millimetre ${steps.map((s) => s.toFixed(3)).join(' ')}`);
    assert.ok(d.mean < 0.04 && d.far < 0.0005, JSON.stringify(d));
    assert.ok(Math.min(...steps) > Math.max(...steps) * 0.7, 'every millimetre moves the picture as much as the one before'); // was 0, 0.34, 0, 0.34
  });
  assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []);
});
