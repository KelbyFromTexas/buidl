import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInspector, show } from '../engine/inspect.js';
import { parseFrameMessage } from '../web/src/protocol.ts';

test('inspector data from a hostile game is cut down to plain, bounded values', () => {
  const m = parseFrameMessage({
    genie: 1, type: 'inspect', dropped: 'x', count: Infinity,
    lines: [{ level: 'evil', text: 'a'.repeat(9000) }, null, { level: 'warn', text: {} }, ...Array(500).fill({ level: 'log', text: 'l' })],
    things: [{ id: 5, x: NaN, y: '1', z: 2, state: 'x'.repeat(900) }, ...Array(500).fill({ id: 'a' })],
    stats: { fps: '60', ms: 3, calls: NaN },
  });
  assert.ok(m?.type === 'inspect');
  const { lines, things, stats, dropped, count } = m.data;
  assert.deepEqual([lines[0]!.level, lines[0]!.text.length, lines[1]!.text], ['log', 500, '']);
  assert.ok(lines.length <= 30 && things.length <= 100);
  assert.deepEqual({ ...things[0], state: things[0]!.state.length }, { id: '', x: 0, y: 0, z: 2, state: 300 });
  assert.deepEqual([dropped, count, stats.fps, stats.ms, stats.calls, stats.textures], [0, 0, 0, 3, 0, 0]);
  for (const bad of [{ lines: 1 }, { lines: [], things: [], stats: null }]) assert.equal(parseFrameMessage({ genie: 1, type: 'inspect', ...bad }), null);
});

test('the inspector says nothing until asked, and survives a flood and odd values', () => {
  const real = { ...console };
  const sent: any[] = [];
  console.log = () => {};
  const inspector = createInspector((type: string, data: object) => sent.push({ type, ...data }));
  const loop: any = {}; loop.self = loop;
  const world = { things: new Map([['ball', { state: loop, object: null }]]), scene: { traverse: (f: () => void) => f() } };
  const renderer = { info: { memory: { geometries: 1, textures: 2 } } };
  try {
    for (let i = 0; i < 1000; i++) console.log('line', i);
    console.log(loop, undefined, null, 5n, { get x() { throw new Error('no'); } });
    inspector.tick(world, renderer, {});
    assert.equal(sent.length, 0);
    inspector.set(true);
    inspector.frame(4);
    inspector.tick(world, renderer, {});
  } finally {
    Object.assign(console, real);
  }
  assert.equal(sent[0].lines.length, 30);
  assert.ok(sent[0].dropped > 900);
  assert.deepEqual([sent[0].count, sent[0].stats.ms, sent[0].stats.objects], [1, 4, 1]);
  assert.equal(show(loop), '[object Object]');
});
