// The name over the genie's head: there when she is quiet, gone when her bubble says who talks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createWorld } from '../engine/runtime.js';
// @ts-ignore plain JavaScript
import { createGenie } from '../engine/genie.js';

const g = globalThis as any;
const drawn: string[] = [];
const context = { strokeText() {}, fillText(text: string) { drawn.push(text); } };

/** A page that has canvases and nothing else, for as long as the test runs. */
function page(t: any, getContext: () => unknown = () => context) {
  g.document = { createElement: () => ({ getContext }) };
  g.window = { innerWidth: 390, innerHeight: 844 };
  t.after(() => { delete g.document; delete g.window; });
}

function scene() {
  const world = createWorld({ THREE, headless: true }) as any;
  world.controller.mode = 'none'; // she keeps beside the view, so the camera says where she is
  world.camera.position.set(0, 4, 0);
  world.camera.lookAt(0, 4, -10);
  const bubble = { hidden: true, textContent: '', style: {} as Record<string, string>, offsetWidth: 200, offsetHeight: 40 };
  const her = createGenie(world, bubble, () => 0, null);
  const renderer = { autoClear: true, render() {} };
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 60) her.update(1 / 60);
    her.render(renderer);
  };
  /** Draws her with the camera `flat` metres from her, without giving her time to follow. */
  const from = (flat: number) => {
    world.camera.position.set(her.figure.position.x, her.figure.position.y + 2, her.figure.position.z + flat);
    her.render(renderer);
    return her.tag.visible;
  };
  return { world, bubble, her, run, from };
}

test('her name is over her head when she is quiet, and not while she talks', (t) => {
  page(t);
  const { bubble, her, run } = scene();
  run(2);
  assert.ok(drawn.at(-1)!.endsWith('Genie'));
  assert.equal(her.tag.visible, true);
  const above = her.tag.position.y - her.figure.position.y;
  assert.ok(above > 2 && above < 2.45, `just over her head: ${above}`);
  assert.equal(her.tag.position.x, her.figure.position.x);
  assert.equal(her.tag.position.z, her.figure.position.z);
  assert.deepEqual([her.tag.material.depthWrite, her.tag.material.depthTest, her.tag.material.fog, her.tag.material.toneMapped, her.tag.material.sizeAttenuation], [false, true, false, false, false]);

  her.say('Hello there');
  run(0.1);
  assert.equal(bubble.hidden, false);
  assert.equal(her.tag.visible, false);
  run(6); // the words have had their time
  assert.equal(bubble.hidden, true);
  assert.equal(her.tag.visible, true);
});

test('words hidden because she is out of sight leave her name in place', (t) => {
  page(t);
  const { world, bubble, her, run } = scene();
  run(2);
  her.say('Just chatting');
  world.camera.lookAt(0, 4, 100); // she is behind the view now
  her.render({ autoClear: true, render() {} });
  assert.equal(bubble.style.visibility, 'hidden');
  assert.equal(her.tag.visible, true);
  world.camera.position.set(0, 4, 0);
  world.camera.lookAt(her.figure.position.x, 4, her.figure.position.z);
  her.render({ autoClear: true, render() {} });
  assert.equal(bubble.style.visibility, '');
  assert.equal(her.tag.visible, false);
});

test('not up close or far off, and it does not flicker on the limit', (t) => {
  page(t);
  const { run, from } = scene();
  run(2);
  assert.equal(from(5), true);
  assert.equal(from(2.6), true, 'still there a little over the near limit');
  assert.equal(from(2.4), false);
  assert.equal(from(2.6), false, 'and not back at once');
  assert.equal(from(3), true);
  assert.equal(from(39), true);
  assert.equal(from(41), false);
  assert.equal(from(39), false, 'and not back at once');
  assert.equal(from(30), true);
});

test('not while she flies', (t) => {
  page(t);
  const { world, her, run } = scene();
  run(2);
  world.camera.position.x += 20; // she rushes after the view
  run(0.1);
  assert.equal(her.tag.visible, false);
  run(3);
  assert.equal(her.tag.visible, true);
});

test('it is about 30 pixels tall', (t) => {
  page(t);
  const { world, her } = scene();
  assert.ok(her.tag.scale.y < 0.1, 'not huge in the first frame either');
  her.tag.onBeforeRender(null, null, world.camera);
  const pixels = (her.tag.scale.y * 844) / (2 * Math.tan((world.camera.fov * Math.PI) / 360));
  assert.ok(Math.abs(pixels - 30) < 0.01, String(pixels));
});

test('without pictures there is no tag, and nothing fails', (t) => {
  const { her, run } = scene();
  assert.equal(her.tag, null);
  run(0.5);
  page(t, () => null);
  const blind = scene();
  assert.equal(blind.her.tag, null);
  blind.run(0.5);
});

const SCREENS = [[390, 844], [1366, 680]];

/**
 * A scene on a `w` by `h` screen with her name showing, and players to put around it. The view is wide enough that
 * her place beside it is on the narrow screen too.
 */
function crowd(t: any, w: number, h: number) {
  page(t);
  Object.assign(g.window, { innerWidth: w, innerHeight: h });
  const s = scene();
  const { world, her } = s;
  Object.assign(world.camera, { fov: 100, aspect: w / h });
  world.camera.updateProjectionMatrix();
  s.run(2);
  const renderer = { autoClear: true, render() {} };
  /**
   * Stands a player so that their name lands `dx` pixels right of and `dy` above the place hers stands on, at `part`
   * of her distance from the camera (the camera looks level along -z). A `part` below 0 is behind the camera.
   */
  const stand = (dx: number, dy = 0, part = 0.6, more: object = {}) => {
    const eye = world.camera.position, tag = her.tag.position;
    const metres = ((eye.z - tag.z) * part * 2 * Math.tan((50 * Math.PI) / 180)) / h; // in one pixel there
    const pos = new THREE.Vector3(eye.x + (tag.x - eye.x) * part + dx * metres, eye.y + (tag.y - eye.y) * part + dy * metres - 2.45, eye.z + (tag.z - eye.z) * part);
    world.players.set('em', { id: 'em', name: 'Emma Lynx 58', pos, seen: true, ...more });
  };
  /** Draws `seconds` of frames and says whether her name shows at the end of them. */
  const frames = (seconds = 1 / 60) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) { her.update(1 / 60); her.render(renderer); }
    return her.tag.visible as boolean;
  };
  return { ...s, stand, frames };
}

test('a friend in front of her hides her name, and one with room beside her does not', (t) => {
  for (const [w, h] of SCREENS) {
    const { stand, frames } = crowd(t, w, h);
    assert.equal(frames(), true);
    stand(0);
    assert.equal(frames(), false, `${w}x${h}`);
    stand(130);
    assert.equal(frames(1), true, 'room beside her');
    stand(0, 80);
    assert.equal(frames(), true, 'and above');
  }
});

test('her name never lies on a player\'s', (t) => {
  for (const [w, h] of SCREENS) {
    const { her, stand, frames } = crowd(t, w, h);
    // hers: the words and no more, 24 pixels above its place and 6 below. Theirs: 120 by 30, about its middle
    const wide = her.tag.userData.wide;
    assert.ok(wide > 40 && wide < 100, String(wide));
    for (let dx = -40; dx <= 160; dx += 5) {
      for (let dy = -40; dy <= 50; dy += 5) {
        stand(dx, dy);
        const overlap = Math.abs(dx) < (wide + 120) / 2 && dy - 15 < 24 && dy + 15 > -6;
        if (overlap) assert.equal(frames(), false, `${w}x${h} at ${dx}, ${dy}`);
      }
    }
  }
});

test('a short name in wide letters is allowed its whole width', (t) => {
  const { her, stand, frames } = crowd(t, 1366, 680);
  // eight capital W in bold 34px are about 119 screen pixels
  stand((her.tag.userData.wide + 119) / 2 - 2, 0, 0.6, { name: 'WWWWWWWW' });
  assert.equal(frames(), false);
});

test('players who show no name there do not count', (t) => {
  const { world, stand, frames } = crowd(t, 390, 844);
  stand(0, 0, -0.6);
  assert.equal(frames(), true, 'behind the camera');
  stand(0, 0, 0.3);
  assert.equal(frames(), true, 'so close that the game hides their name');
  stand(0, 0, 0.6, { seen: false });
  assert.equal(frames(), true, 'not yet heard from');
  world.players.clear();
  world.me.pos.copy(world.camera.position).setZ(world.camera.position.z - 5);
  assert.equal(frames(), true, 'nobody but oneself');
  stand(0);
  world.controller.avatars = false;
  assert.equal(frames(), true, 'a game that draws no players');
  world.controller.avatars = true;
  assert.equal(frames(), false);
});

test('a friend who carries something or rides has their name higher up', (t) => {
  const { world, stand, frames } = crowd(t, 390, 844);
  stand(0, -70);
  assert.equal(frames(), true);
  world.things.set('ball', { id: 'ball', spec: { carry: {} }, state: { by: 'em' } });
  assert.equal(frames(), false);
  world.things.clear();
  assert.equal(frames(1), true);
  stand(0, -70, 0.6, { ride: ['horse'] });
  assert.equal(frames(), false);
  // on a horse and carrying, their name is higher still (4.5 m up): 2 m over its usual place
  assert.equal(frames(1), false);
  stand(0, -150, 0.6, { ride: ['horse'] });
  assert.equal(frames(1), true, 'riding only: well below her');
  world.things.set('ball', { id: 'ball', spec: { carry: {} }, state: { by: 'em' } });
  assert.equal(frames(), false);
});

test('it comes back half a second after they move off, and does not flicker on the way', (t) => {
  for (const [w, h] of SCREENS) {
    const { her, stand, frames } = crowd(t, w, h);
    const edge = (her.tag.userData.wide + 120) / 2; // the two names touch
    let shown = true, changes = 0;
    const walk = (dx: number) => {
      stand(dx);
      if (frames() !== shown) { shown = !shown; changes++; }
    };
    for (let dx = edge + 60; dx > edge - 20; dx--) walk(dx);
    assert.deepEqual([shown, changes], [false, 1], 'walking up to her');
    for (let i = 0; i < 180; i++) walk(edge + (i % 2 ? 6 : -6)); // to and fro on the border
    assert.deepEqual([shown, changes], [false, 1]);
    for (let dx = edge - 20; dx < edge + 60; dx += 4) walk(dx);
    assert.equal(changes, 1, 'not at once');
    for (let i = 0; i < 30; i++) walk(edge + 60);
    assert.deepEqual([shown, changes], [true, 2], 'back within half a second');
    stand(0);
    frames();
    stand(edge + 60);
    assert.equal(frames(0.3), false, 'not before 0.4 s');
    assert.equal(frames(0.2), true);
  }
});
