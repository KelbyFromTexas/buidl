// A crowd whose bones the graphics card reads from a picture looks like bodies with real bones, shadows too, in both renderers.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
before(async () => { try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; } });
after(async () => { await browser?.close(); });

const GAME = `import * as THREE from 'three';
const AT = { pelvis: [0,.95,0], spine_01: [0,1.1,0,'pelvis'], neck_01: [0,1.48,0,'spine_01'], head: [0,1.58,0,'neck_01'] };
for (const [n, s] of [['l', -1], ['r', 1]]) Object.assign(AT, { ['upperarm_'+n]: [s*.22,1.4,0,'spine_01'], ['lowerarm_'+n]: [s*.49,1.4,0,'upperarm_'+n], ['hand_'+n]: [s*.74,1.4,0,'lowerarm_'+n],
  ['thigh_'+n]: [s*.1,.9,0,'pelvis'], ['calf_'+n]: [s*.1,.5,0,'thigh_'+n], ['foot_'+n]: [s*.1,.09,0,'calf_'+n] });
function body() {
  const root = new THREE.Group(), bones = {}, list = [], p = [], n = [], bi = [], bw = [], index = [];
  Object.entries(AT).forEach(([name, [x, y, z, up]], i) => { const b = bones[name] = new THREE.Bone(); b.name = name; const q = up ? AT[up] : [0,0,0]; b.position.set(x-q[0], y-q[1], z-q[2]); (up ? bones[up] : root).add(b); list.push(b);
    const box = new THREE.BoxGeometry(/arm|hand/.test(name) ? .24 : .15, /thigh|calf/.test(name) ? .38 : /spine/.test(name) ? .34 : .13, .13).translate(x + (/arm/.test(name) ? Math.sign(x)*.13 : 0), y + (/thigh|calf/.test(name) ? -.2 : .08), z), base = p.length / 3;
    p.push(...box.attributes.position.array); n.push(...box.attributes.normal.array); for (let k = 0; k < box.attributes.position.count; k++) { bi.push(i, 0, 0, 0); bw.push(1, 0, 0, 0); } index.push(...Array.from(box.index.array, (v) => v + base)); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(bi, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(bw, 4)); g.setIndex(index);
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ color: 0xc06040 })); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; root.add(mesh); root.updateMatrixWorld(true); mesh.bind(new THREE.Skeleton(list)); return root;
}
export default { setup(w) { Object.assign(globalThis, { w, THREE }); w.controller.mode = 'none'; w.controller.genie = false; w.graphics.configure({ quality: 'high' }); w.scene.background = new THREE.Color(0xa9c6e4);
  const sun = new THREE.DirectionalLight(0xfff0d8, 3); sun.position.set(-8, 14, 10); sun.castShadow = true; w.scene.add(sun, new THREE.HemisphereLight(0xbfd8f2, 0x6b5c45, .8));
  const o = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x7a8f5a })); o.rotation.x = -Math.PI / 2; o.receiveShadow = true; w.add(o);
  w.camera.fov = 32; w.camera.updateProjectionMatrix(); w.camera.position.set(0, 2, 6); w.camera.lookAt(0, 1, 0);
  // the moments fall on whole rows of the picture
  const who = [['walk', 0.8, 5, -1.6, 0.4], ['dance', 1, 9, 0, 0], ['cheer', 0.62, 4, 1.6, -0.5]].map(([clip, seconds, row, x, rot]) => ({ clip, x, z: 0, rot, speed: 0, phase: (row + 0.01) / Math.round(seconds * 24) }));
  globalThis.bodies = () => { for (const e of who) { const b = body(), c = w.anim.motion.lent(b, e.clip), m = new THREE.AnimationMixer(b); m.clipAction(c).play(); m.setTime(Math.floor(e.phase * Math.round(c.duration * 24)) / Math.round(c.duration * 24) * c.duration); b.position.x = e.x; b.rotation.y = e.rot; w.add(b); (globalThis.all ??= []).push(b); } };
  globalThis.crowd = () => { for (const b of all) w.remove(b); const b = body(); w.add(b); globalThis.c = w.anim.crowd(b, { members: who }); };
} };`;

test('a crowd looks like bodies with bones, in both renderers', { timeout: 120_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  const shots = await Promise.all((['webgl', 'webgpu'] as const).map(async (renderer) => {
    const { page, errors } = await openGame(browser!, GAME, renderer, { width: 640, height: 360 });
    const bare = await pixels(browser!, page);
    await page.evaluate('bodies()'); await frames(page, 30); const bones = await pixels(browser!, page);
    await page.evaluate('crowd()'); await frames(page, 30); const crowd = await pixels(browser!, page);
    assert.ok(difference(bare, bones).far > 0.02, 'there is somebody to see');
    const d = difference(bones, crowd); t.diagnostic(`${renderer} bones and crowd ${JSON.stringify(d)}`);
    assert.ok(d.mean < 0.4 && d.far < 0.003, renderer + JSON.stringify(d));
    assert.equal(await page.evaluate('c.stats.draws'), 1); assert.equal(await page.evaluate('w.materials.check().length'), 0);
    // they move by themselves, and one can be told something else
    await page.evaluate("c.set(1, { clip: 'walk', speed: 1, x: 0.4 }); 1"); await frames(page, 4); const a = await pixels(browser!, page); await page.waitForTimeout(250); const b = await pixels(browser!, page);
    assert.ok(difference(a, b).far > 0.001, 'one of them walks now');
    await page.evaluate('c.remove(); 1'); await frames(page, 5); assert.ok(difference(await pixels(browser!, page), bare).far < 0.001, 'all gone');
    assert.deepEqual(errors.filter((e) => !/powerPreference/.test(e)), []);
    await page.close(); return crowd;
  }));
  const d = difference(shots[0]!, shots[1]!); t.diagnostic(`both renderers ${JSON.stringify(d)}`);
  assert.ok(d.mean < 1 && d.far < 0.008, JSON.stringify(d));
});
