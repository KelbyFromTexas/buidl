import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createFx } from '../engine/fx.js';

const make = () => { const world: any = { THREE, scene: new THREE.Scene(), add: (o: any) => o, onStep() {}, onFrame() {} }; world.fx = createFx(world); return world; };

test('light probes stay within bounds whatever a game asks for', () => {
  const w = make(), huge = w.fx.probes({ at: [NaN, 5, 'x'], size: [1e9, -4, 200], spacing: 0.0001, strength: 99 });
  assert.deepEqual(huge.at, [0, 5, 0]); assert.deepEqual(huge.size, [200, 1, 200]); assert.equal(huge.strength, 4);
  assert.ok(huge.size.reduce((n: number, s: number) => n * Math.max(1, Math.round(s / huge.spacing)), 1) <= 1500);
  huge.bake(); assert.equal(huge.version, 1);
  for (let i = 0; i < 3; i++) w.fx.probes();
  assert.throws(() => w.fx.probes(), /At most 4/);
  huge.stop(); huge.stop(); assert.equal(w.lightProbes.length, 3);
});

test('occlusion and bounce are off unless asked for, and bounded', () => {
  const w = make(); w.fx.post({ bloom: 0.4 });
  assert.deepEqual(w.postEffects, { bloom: 0.4, threshold: 1.1, occlusion: 0, bounce: 0, reflect: 0, haze: 0, hazeTop: 60 });
  w.fx.post({ bloom: 0, occlusion: 7, bounce: -2, reflect: 3, haze: NaN });
  assert.deepEqual(w.postEffects, { bloom: 0, threshold: 1.1, occlusion: 1, bounce: 0, reflect: 1, haze: 0, hazeTop: 60 });
});
