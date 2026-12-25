import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createWorld } from '../engine/runtime.js';
// @ts-ignore plain JavaScript
import { shirtFor, shirtSeed } from '../engine/kit.js';
import { cleanText } from '../server/store.ts';

const make = () => createWorld({ THREE, headless: true, seed: 7 }) as any;
/** Materials are shared by colour, so the same material means the same clothes. */
const cloth = (body: any) => body.userData.rig.mesh.material;
const ids = Array.from({ length: 200 }, (_, i) => `guest${i}`);

test('a player who chose no look gets a shirt from their id, the same in every world', () => {
  const a = make(), b = make();
  for (const id of ids.slice(0, 20)) {
    for (const world of [a, b]) {
      const worn = cloth(world.kit.avatar({ id }));
      assert.equal(worn, cloth(world.kit.avatar({ avatar: { color: shirtFor(id) } })));
      assert.notEqual(worn, cloth(world.kit.avatar()));
    }
  }
  assert.equal(shirtFor(42), shirtFor('42'));
});

test('the eight shirts are all used, evenly, and are far apart', () => {
  const count = new Map<number, number>();
  for (const id of ids) count.set(shirtFor(id), (count.get(shirtFor(id)) ?? 0) + 1);
  assert.equal(count.size, 8);
  assert.ok(Math.max(...count.values()) <= 50, `one shirt ${Math.max(...count.values())} times`);
  const near = Array.from('abcdefghijklmnop', (c) => shirtFor(`4f9a1c${c}`));
  assert.ok(new Set(near).size >= 5, 'ids one letter apart mostly differ');
  const colours = [...count.keys()].map((c) => [c >> 16, (c >> 8) & 255, c & 255] as const);
  for (const [i, a] of colours.entries()) {
    for (const b of colours.slice(i + 1)) assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 75, `${a} and ${b}`);
  }
});

test('a chosen look stays as it was, and hat "none" is nothing chosen', () => {
  const world = make();
  const id = 'guest1';
  for (const avatar of [{ color: 0x123456 }, { skin: 0x8e5a3c }, { hair: 0 }, { pants: 0x4a6fc4 }, { hat: 'cap' }]) {
    const copy = { ...avatar };
    const mine = world.kit.avatar({ id, avatar }), plain = world.kit.avatar({ avatar });
    assert.equal(cloth(mine), cloth(plain), JSON.stringify(avatar));
    assert.equal(mine.userData.head.children.length, plain.userData.head.children.length);
    assert.deepEqual(avatar, copy);
  }
  for (const avatar of [undefined, {}, { hat: 'none' }]) {
    const player = { id, avatar };
    assert.equal(cloth(world.kit.avatar(player)), cloth(world.kit.avatar({ avatar: { color: shirtFor(id) } })));
    assert.equal(player.avatar, avatar, 'not written back');
  }
});

test("a plain figure keeps the default, and the world's random numbers are not touched", () => {
  const a = make(), b = make();
  assert.equal(cloth(a.kit.avatar()), cloth(a.kit.avatar({ avatar: {} })));
  for (const id of ids.slice(0, 5)) a.kit.avatar({ id });
  assert.equal(a.rand(), b.rand());
});

for (const gpu of [false, true]) test(gpu ? 'with WebGPU, which never says that a material is drawn, a shirt is painted at once' : 'a shirt is painted only once somebody wearing it is drawn, copies included', async () => {
  const world = gpu ? createWorld({ THREE: { ...THREE, WebGPURenderer: class {} }, headless: true, seed: 7 }) as any : make();
  let pictures = 0;
  const page = globalThis as any;
  const pen = { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }), putImageData() {} };
  page.document = { createElement: () => ({ getContext: () => pen }) };
  page.Image = class {
    width = 1; height = 1; onload = () => {};
    constructor() { pictures++; }
    set src(_: string) { queueMicrotask(() => this.onload()); }
  };
  try {
    const worn = cloth(world.kit.avatar({ id: 'bo' }));
    const early = worn.clone(); // a game tinting somebody it has not looked at yet
    assert.equal(pictures, gpu ? 1 : 0);
    if (!gpu) for (const m of [worn, worn, early]) m.onBeforeRender();
    await new Promise((done) => setImmediate(done));
    assert.equal(pictures, 1);
    assert.ok(worn.map);
    assert.equal(early.map, worn.map);
    assert.equal(worn.clone().map, worn.map);
  } finally {
    delete page.document;
    delete page.Image;
  }
});

// Known and left alone: with eight shirts, two friends match one time in eight. A rule that depends on who joined
// first would show different players different colours.

const worn = (world: any, player: object) => cloth(world.kit.avatar(player));
const shirt = (world: any, seed: string) => worn(world, { avatar: { color: shirtFor(seed) } });

test('the same name wears the same shirt under any id', () => {
  const world = make(), name = 'Ember Heron 92';
  for (const id of ids.slice(0, 20)) assert.equal(worn(world, { id, name }), shirt(world, 'name:' + name));
});

test('no name, or one given to whoever has none, falls back to the id', () => {
  const world = make();
  for (const name of [undefined, '', '   ', 'Guest', ' Guest ', 'Player', 'Tester']) {
    assert.equal(shirtSeed({ id: 'guest1', name }), 'guest1', String(name));
    for (const id of ids.slice(0, 5)) assert.equal(worn(world, { id, name }), shirt(world, id));
  }
  assert.equal(worn(world, { name: 'Ember Heron 92' }), cloth(world.kit.avatar()), 'a figure with no id stays plain');
});

test('your own uncut name and the one the room hands out give the same shirt', () => {
  const names = ['x'.repeat(40), '  Ember   Heron  92  ', 'Ember  Heron and a very long  tail', 'abcdefghijklmnopqrstuvw\u{1F98A}z',
    'abcdefghijklmnopqrstuv \u{1F98A}z', 'abcdefghijklmnopqrstuvw  z', 'Em\tber\u202eHeron\n92', '\u0007  Bo'];
  for (const name of names) {
    // the game page keeps the first 24 and says hello with them; the room cleans what it is told
    for (const mine of [name, name.slice(0, 24)]) {
      const theirs = cleanText(mine, 24);
      assert.equal(shirtSeed({ id: 'a', name: mine }), shirtSeed({ id: 'b', name: theirs }), JSON.stringify(mine));
    }
  }
  assert.equal(shirtSeed({ id: 'a', name: 'Ember   Heron' }), 'name:Ember Heron');
});

test('guest names use all eight shirts, none far more than the others', () => {
  const count = new Map<number, number>();
  let all = 0;
  for (const first of ['Brass', 'Amber', 'Smoke', 'Velvet', 'Copper', 'Dusk', 'Ember', 'Saffron']) {
    for (const second of ['Fox', 'Moth', 'Heron', 'Lynx', 'Otter', 'Raven', 'Gecko', 'Ibex']) {
      for (let n = 10; n < 100; n++, all++) {
        const c = shirtFor(shirtSeed({ id: 'x', name: `${first} ${second} ${n}` }));
        count.set(c, (count.get(c) ?? 0) + 1);
      }
    }
  }
  assert.equal(count.size, 8);
  assert.ok(Math.max(...count.values()) <= all * 0.2, `one shirt ${Math.max(...count.values())} of ${all}`);
});

test('a chosen look wins over the name', () => {
  const world = make();
  const avatar = { color: 0x123456 };
  assert.equal(worn(world, { id: 'a', name: 'Ember Heron 92', avatar }), worn(world, { avatar }));
});

test('a new id from the room keeps your colour, and others draw you in it too', () => {
  const name = 'Ember Heron 92';
  const online = (player: object) => createWorld({ THREE, headless: true, transport() {}, player }) as any;
  const own = online({ id: 'tab', name }), other = online({ id: 'o', name: 'Dusk Fox 11' });
  const wears = (world: any, id: string) => assert.equal(cloth(world.avatar(id).children[0].children[0]), shirt(world, 'name:' + name));
  wears(own, 'tab');
  for (const id of ['4f9a1c', 'b07d22', 'c3']) {
    own.receive({ t: 'welcome', id, hostId: id, players: [] });
    assert.equal(own.me.id, id);
    wears(own, id);
    other.receive({ t: 'welcome', id: 'o', hostId: 'o', players: [{ id, name }] });
    wears(other, id);
  }
});
