import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { captureHandoff, markHandoffBaseline } from '../engine/handoff.js';
import { lookOf } from '../engine/forming.js';
import { choose, createSite, PLANS } from '../engine/site.js';

const make = () => {
  const w = createWorld({ THREE, headless: true, player: { id: 'p', name: 'Player' } });
  w.ground(() => 0);
  w.camera.position.set(0, 4, 6);
  w.camera.lookAt(0, 1, 0);
  w.camera.updateMatrixWorld();
  return w;
};
const seeded = () => { let a = 7; return () => ((a = (a * 16807) % 2147483647) / 2147483647); };
const run = (s: any, seconds: number) => { for (let i = 0; i < seconds * 30; i++) s.update(1 / 30); };

test('every plan has a block on the ground and none twice, and fits the budget of blocks', () => {
  for (const [name, { blocks }] of Object.entries(PLANS) as any) {
    assert.ok(blocks.length > 60 && blocks.length <= 300, `${name}: ${blocks.length} blocks`);
    assert.equal(blocks[0].y, 0);
    assert.equal(new Set(blocks.map((b: any) => [b.x, b.y, b.z].join())).size, blocks.length);
  }
  assert.equal(choose('add a lava pit', 0), 'volcano');
  assert.equal(choose('a castle with a dragon', 0), 'castle');
  assert.equal(new Set([0, 1, 2, 3, 4].map((n) => choose('something else', n))).size, 5);
});

test('it builds by itself, starts another when one is done, and never touches the game', () => {
  const w = make(), sign = { textContent: '', hidden: true };
  markHandoffBaseline(w);
  const look = lookOf(w), children = w.scene.children.length, saved = JSON.stringify(captureHandoff(w, {}));
  const s = createSite(w, sign as any, { rand: seeded() });
  s.update(1 / 30);
  assert.equal(s.state, 'off');
  s.mood('work', 'a castle');
  run(s, 1);
  assert.equal(sign.hidden, true, 'a wish that is over at once shows nothing');
  run(s, 20);
  const first = s.stats;
  assert.equal(first.name, 'castle');
  assert.ok(first.laid > 35 && first.laid < 60, String(first.laid));
  assert.match(sign.textContent, /Tower \d+%/);
  s.mood('work', 'a castle'); // the genie says something else: carry on
  assert.equal(s.stats.laid, first.laid);
  run(s, 540); // the longest wish so far
  assert.notEqual(s.stats.name, 'castle');
  assert.equal(lookOf(w), look);
  assert.equal(w.scene.children.length, children);
  assert.equal(JSON.stringify(captureHandoff(w, {})), saved);
  s.mood('happy');
  assert.equal(sign.hidden, true);
  run(s, 2.5);
  assert.equal(s.state, 'off');
  assert.equal(s.stats.laid, 0);
});

test('walking into a glowing block picks it up, and bringing it to the site builds faster', () => {
  const help = { hidden: true };
  const w = make(), s = createSite(w, null, { rand: seeded(), help: help as any });
  s.mood('work', 'a house');
  run(s, 5);
  assert.equal(help.hidden, false, 'it asks for help');
  assert.ok(s.stats.loose.length >= 3);
  for (const l of s.stats.loose.slice(0, 2)) { w.me.pos.set(l.x, 0, l.z); s.update(1 / 30); }
  assert.ok(s.stats.hands >= 2);
  const { laid, hands, plot } = s.stats;
  w.me.pos.set(plot.x + plot.half + 1, 0, plot.z);
  s.update(1 / 30);
  assert.equal(s.stats.brought, hands);
  assert.equal(help.hidden, true, 'and stops asking once it is given');
  s.mood('happy'); run(s, 3); s.mood('work', 'a house'); run(s, 3);
  assert.equal(help.hidden, false, 'it asks again with the next wish');
  run(s, 15);
  assert.equal(help.hidden, true, 'but not for ever');
  assert.ok(s.stats.laid >= laid + hands * 4);
  w.me.pos.set(200, 0, 200);
  w.camera.position.set(200, 4, 206);
  run(s, 1);
  assert.ok(Math.hypot(s.stats.plot.x - 200, s.stats.plot.z - 200) < 20, 'the work follows the player');
});

test('games without a walking player or without ground still get a show, and nothing breaks', () => {
  const w = createWorld({ THREE, headless: true, player: { id: 'p', name: 'Player' } });
  w.controller.mode = 'none';
  const help = { hidden: true }, s = createSite(w, null, { calm: true, help: help as any });
  s.mood('work', '');
  run(s, 10);
  assert.ok(s.stats.laid > 5);
  assert.equal(help.hidden, true, 'nobody is asked who cannot walk');
  assert.equal(s.stats.loose.length, 0);
  s.mood('sad');
  run(s, 1);
  s.mood('work', '');
  run(s, 3);
  assert.equal(s.state, 'on', 'a second wish during the clean-up');
});
