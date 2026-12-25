// Where the genie's speech bubble goes: off the thumb buttons and the game's texts, without hopping about.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeBubble } from '../engine/genie.js';

type Rect = { left: number; top: number; right: number; bottom: number };
const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, right: left + width, bottom: top + height });
const base = { x: 100, y: 300, width: 200, height: 80, screenWidth: 390, screenHeight: 844 };
const apart = (p: { left: number; top: number }, o: Rect, size = base) =>
  p.left + size.width <= o.left - 6 + 0.01 || p.left >= o.right + 6 - 0.01 || p.top + size.height <= o.top - 6 + 0.01 || p.top >= o.bottom + 6 - 0.01;
const onScreen = (p: { left: number; top: number }, size = base) =>
  p.left >= 8 && p.top >= 8 && p.left + size.width <= size.screenWidth - 8 && p.top + size.height <= size.screenHeight - 8;

test('with nothing in the way it stays where it wished to be', () => {
  assert.deepEqual(placeBubble({ ...base, obstacles: [] }), { left: 100, top: 300 });
  assert.deepEqual(placeBubble({ ...base, x: 100.3, y: 300.7, obstacles: [rect(0, 700, 100, 100)] }), { left: 100.3, top: 300.7 });
});

test('something at the wished place: it moves up or down past it, the nearer way', () => {
  const low = rect(150, 340, 60, 60);
  assert.deepEqual(placeBubble({ ...base, obstacles: [low] }), { left: 100, top: 254 });
  const high = rect(150, 290, 60, 30);
  assert.deepEqual(placeBubble({ ...base, obstacles: [high] }), { left: 100, top: 326 });
});

test('it moves left or right when up and down are both taken', () => {
  const column = rect(250, 0, 140, 844);
  assert.deepEqual(placeBubble({ ...base, obstacles: [column] }), { left: 44, top: 300 });
});

test('two things at once: it covers neither', () => {
  const obstacles = [rect(120, 320, 72, 72), rect(120, 220, 72, 72)];
  const p = placeBubble({ ...base, obstacles });
  assert.ok(obstacles.every((o) => apart(p, o)) && onScreen(p), JSON.stringify(p));
});

test('in a corner it stays on screen and off the button there', () => {
  const button = rect(300, 750, 76, 76);
  const p = placeBubble({ ...base, x: 900, y: 900, obstacles: [button] });
  assert.ok(apart(p, button) && onScreen(p), JSON.stringify(p));
  assert.deepEqual(placeBubble({ ...base, x: -50, y: -50 }), { left: 8, top: 8 });
});

test('when nothing fits, it covers as little as it can', () => {
  const obstacles = [rect(0, 0, 390, 400), rect(0, 430, 390, 414)];
  const p = placeBubble({ ...base, obstacles });
  assert.ok(onScreen(p), JSON.stringify(p));
  const area = (o: Rect) => Math.max(0, Math.min(p.top + 80, o.bottom + 6) - Math.max(p.top, o.top - 6)) * 200;
  assert.equal(obstacles.reduce((sum, o) => sum + area(o), 0), 62 * 200, 'all but the 18px gap is covered, and no more');
});

test('bigger than the screen, odd sizes and NaN still give numbers', () => {
  assert.deepEqual(placeBubble({ ...base, width: 900, height: 2000 }), { left: 8, top: 8 });
  assert.deepEqual(placeBubble({ ...base, width: 900, height: 2000, obstacles: [rect(0, 0, 50, 50)] }), { left: 8, top: 8 });
  assert.deepEqual(placeBubble({ ...base, obstacles: [rect(150, 320, 0, 0)] }), { left: 100, top: 300 });
  assert.deepEqual(placeBubble({ ...base, x: NaN }), { left: 95, top: 8 });
  for (const key of ['x', 'y', 'width', 'height', 'screenWidth', 'screenHeight'] as const) {
    const p = placeBubble({ ...base, [key]: NaN, obstacles: [rect(NaN, 0, 10, 10)] });
    assert.ok(Number.isFinite(p.left) && Number.isFinite(p.top), `${key}: ${JSON.stringify(p)}`);
  }
});

test('it keeps to its side while the genie moves between two places that are as good', () => {
  const obstacles = [rect(150, 300, 60, 80)]; // the wished place is level with it: above and below are as far
  for (const [start, side] of [[208, 'above'], [392, 'below']] as const) {
    let previous = { left: 100, top: start as number };
    for (const wobble of [0, 3, -3, 6, -6, 9, -9]) {
      previous = placeBubble({ ...base, y: 300 + wobble, obstacles, previous });
      assert.equal(previous.top < 300 ? 'above' : 'below', side, `wobble ${wobble}: ${JSON.stringify(previous)}`);
    }
  }
  // without a last place, a small move changes sides
  assert.ok(placeBubble({ ...base, y: 297, obstacles }).top < 300);
  assert.ok(placeBubble({ ...base, y: 303, obstacles }).top > 300);
});
