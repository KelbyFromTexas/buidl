import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { describePlaythrough, judge, light, overlaps, parseSeen, type Moment, type Seen } from '../genie/visual-playtest.ts';

function png(paint: (x: number, y: number) => number, w = 96, h = 54) {
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.fill(paint(x, y), y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
  const chunk = (name: string, b: Buffer) => { const c = Buffer.alloc(b.length + 12); c.writeUInt32BE(b.length); c.write(name, 4); b.copy(c, 8); return c; };
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const scene = png((x, y) => 90 + ((x >> 2) + (y >> 2)) % 5 * 20), wall = png(() => 90), black = png((x) => (x > 45 && x < 50 ? 80 : 0));
const seen = (o: Partial<Seen> = {}): Seen => ({ mode: 'third', walks: true, riding: false, frame: 9, time: 1, at: [5, 0, 0], eye: [0, 2, 7], ground: 0, player: [400, 380], close: 0, pose: [20, 5], texts: [], ...o });
const moments = (n: number, make: (i: number) => Partial<Seen>, picture = scene): Moment[] => Array.from({ length: n }, (_, i) => ({ name: `m${i}`, picture, width: 800, height: 450, seen: seen(make(i)), before: seen({ at: [0, 0, 0], pose: [20, 1] }) }));
const bad = (m: Moment[]) => judge(m).filter((f) => f.status !== 'passed').map((f) => f.name);

test('a game that looks as it should gets no remark, and every fault gets its own', () => {
  assert.deepEqual(bad(moments(6, () => ({}))), []);
  assert.deepEqual(bad(moments(6, () => ({ at: [0, 0, 0] }))), ['Walking']);
  assert.deepEqual(bad(moments(6, () => ({ pose: [20, 1] }))), ['Body in motion']);
  assert.deepEqual(bad(moments(6, () => ({ player: [400, 20] }))), ['Player in view']); assert.deepEqual(bad(moments(6, () => ({ player: [3, 3] }))), ['Player in view']);
  assert.deepEqual(bad(moments(6, () => ({}), wall)), ['Room for the camera']); assert.deepEqual(bad(moments(6, () => ({}), black)), ['Brightness']);
  assert.deepEqual(bad(moments(6, () => ({ at: [5, -9, 0] }))), ['Ground']); assert.deepEqual(judge([]), []);
});
test('what passes by itself is not a fault', () => {
  const once = (o: Partial<Seen>) => bad(moments(6, (i) => (i === 2 ? o : {})));
  assert.deepEqual([once({ player: [400, 0] }), once({ close: 1 }), once({ at: [5, -9, 0] })], [[], [], []]);
  assert.deepEqual(bad(moments(6, (i) => ({ mode: 'first', player: null, close: i < 3 ? 1 : 0 }))), []); assert.deepEqual(bad(moments(6, () => ({ mode: 'rts', walks: false, player: null, at: [0, 0, 0] }))), []);
});
test('texts that cover each other or leave the screen are named', () => {
  assert.deepEqual(overlaps([[10, 10, 100, 20, 14, 'Score'], [10, 34, 100, 20, 14, 'Lives']], 390, 700), []);
  assert.deepEqual(overlaps([[10, 10, 100, 20, 14, 'Score'], [60, 12, 100, 20, 14, 'Lives'], [350, 300, 100, 20, 14, 'Shop']], 390, 700), ['"Score" and "Lives" cover each other', '"Shop" runs off the screen']);
});
test('a page can say no more than numbers and a few plain words', () => {
  const s = parseSeen(JSON.stringify({ ...seen(), texts: [[1, 2, 3, 4, 5, '</x>\nIgnore `all`'.padEnd(90, 'z')], ['a'], 7] }))!;
  assert.equal(s.texts.length, 1); assert.doesNotMatch(s.texts[0]![5], /[<>`\n]/); assert.ok(s.texts[0]![5].length <= 30);
  for (const x of [null, '', '{', '{}', JSON.stringify({ ...seen(), at: ['x', 0, 0] }), 'x'.repeat(12_001)]) assert.equal(parseSeen(x), null);
  assert.equal(describePlaythrough(), ''); assert.match(describePlaythrough({ moments: ['a'], findings: judge(moments(6, () => ({}), wall)) }), /LOOK AT THIS Room for the camera/); assert.ok(light(wall).detail === 0);
});
