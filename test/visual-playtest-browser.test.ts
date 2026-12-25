import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchChrome } from '../genie/browser.ts';
import { playAndLook } from '../genie/test-game.ts';

const browser = await launchChrome({ args: ['--mute-audio'] }).catch(() => null);
test.after(() => browser?.close());
const html = readFileSync(new URL('../engine/frame.html', import.meta.url), 'utf8');
const game = (setup: string, update = '') => `import * as THREE from 'three'; export default { setup(w) { w.sky(0x4488cc, 0xddeeff); w.ground(() => 0); for (let i = 0; i < 12; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 2), new THREE.MeshStandardMaterial({ color: 0xcc7733 })); b.position.set(Math.sin(i) * 25, 1.5, Math.cos(i) * 25); w.add(b); } ${setup} }, update(w, dt) { ${update} } };`;
const cases: [string, string, string[]][] = [
  ['a good game', game("w.hud.text('goal', 'Find the well', 'top-left');"), []],
  ['nobody can walk', game('w.controller.speed = 0;'), ['Walking']],
  ['a body without limbs, which the engine makes hop', game("w.avatarFactory = () => { const g = new THREE.Group(), b = new THREE.Mesh(new THREE.CapsuleGeometry(0.4, 1), new THREE.MeshStandardMaterial({ color: 0xff2255 })); b.position.y = 0.9; g.add(b); return g; };"), []],
  ['a wall between camera and player', game('globalThis.s = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ color: 0x226622, side: 2 })); s.userData.camera = false; s.raycast = () => {}; w.scene.add(s);', 's.position.copy(w.camera.position).lerp(w.me.pos.clone().setY(w.me.pos.y + 1), 0.7); s.lookAt(w.camera.position);'), ['Player in view']],
  ['a box around the camera', game('globalThis.s = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0x777777, side: 2 })); s.userData.camera = false; w.scene.add(s); w.scene.onBeforeRender = (r, sc, c) => { s.position.copy(c.position); s.updateMatrixWorld(); };'), ['Player in view', 'Room for the camera']],
  ['a black world', 'export default { setup() {} };', ['Brightness']],
  ['texts on top of each other', game("const d = document.createElement('div'); d.textContent = 'Second text here'; d.style.cssText = 'position:fixed;left:20px;top:14px;font-size:18px'; w.hud.text('a', 'The first text', 'top-left'); document.getElementById('hud').append(d);"), ['Texts on the screen']],
];

test('a bot finds what is wrong in each broken game, and nothing in a good one', { timeout: 210_000 }, async (t) => {
  if (!browser) return t.skip('Chrome-compatible browser not available');
  // Direct calls bypass the production validator admission guard.
  // Avoid oversubscribing one renderer; keep each real 25s-bounded tour intact.
  for (const c of cases) {
    const r = await playAndLook(browser, c[1], html); assert.ok(r, c[0]); assert.equal(r.moments.length, 7, c[0]);
    assert.deepEqual(r.findings.filter((f) => f.status !== 'passed').map((f) => f.name), c[2], c[0] + ': ' + JSON.stringify(r.findings));
    assert.ok(r.sheet!.length > 5000 && r.sheet![0] === 0xff, c[0]);
  }
});
