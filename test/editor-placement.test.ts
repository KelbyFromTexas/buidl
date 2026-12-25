import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as THREE from 'three';
import { createEditor, FOOTPRINTS, freeSpot, newReach, reachOf, standing } from '../engine/editor.js';
import { createStage, PIECES } from '../engine/layout.js';
// @ts-ignore plain JavaScript
import { createWorld } from '../engine/runtime.js';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { pick } from './studio-menu.ts';
import { startServers } from '../server/app.ts';

type Point = { x: number; z: number };
const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const origin = { x: 0, z: 0, r: 0 };
/** Degrees between a point and straight behind the start, where the game camera stands. */
function fromBehind(p: Point, start: Point & { r: number }) {
  const dot = (p.x - start.x) * Math.sin(start.r) + (p.z - start.z) * Math.cos(start.r);
  return Math.acos(dot / far(p, start)) * 180 / Math.PI;
}
function row(count: number, start = origin, more: object = {}) {
  const taken: Point[] = [];
  for (let i = 0; i < count; i++) taken.push(freeSpot({ x: start.x, z: start.z }, { start, taken, step: .5, ...more }));
  return taken;
}

test('a clear spot is left exactly where it was', () => {
  const want = { x: 30.13, z: -7.77 };
  assert.deepEqual(freeSpot(want, { start: origin, taken: [{ x: 40, z: 0 }], step: .5 }), want);
  // deliberately behind the start point, but far enough from it
  assert.deepEqual(freeSpot({ x: 0, z: 9 }, { start: origin, taken: [] }), { x: 0, z: 9 });
});

test('new things keep off the start point, off each other and from behind the player, at any start angle', () => {
  for (const degrees of [0, 90, 180, 270]) {
    const start = { x: 3, z: -4, r: degrees * Math.PI / 180 };
    const spots = row(10, start);
    spots.forEach((p, i) => {
      assert.ok(far(p, start) >= 5, `${degrees}: ${JSON.stringify(p)} is on the start point`);
      assert.ok(fromBehind(p, start) >= 59, `${degrees}: ${JSON.stringify(p)} is between the player and the camera`);
      for (const q of spots.slice(i + 1)) assert.ok(far(p, q) >= 2.5, `${degrees}: two things on each other`);
    });
    assert.deepEqual(row(10, start), spots, 'same input, same places');
    // the first two are in front, one to each side
    const front = (p: Point) => -(p.x - start.x) * Math.sin(start.r) - (p.z - start.z) * Math.cos(start.r);
    assert.ok(front(spots[0]!) > 0 && front(spots[1]!) > 0);
  }
});

test('snapping, world limits, a crowded layout and the ground rule', () => {
  for (const p of row(6, origin, { step: 2 })) assert.ok(p.x % 2 === 0 && p.z % 2 === 0);
  for (const p of row(4, origin, { step: 100 })) assert.ok(p.x % 100 === 0 && p.z % 100 === 0 && far(p, origin) >= 5);
  for (const p of row(4, origin, { step: undefined })) assert.equal(p.x, Math.round(p.x * 100) / 100);

  const corner = { x: 2000, z: 2000, r: 0 };
  for (const p of row(8, corner)) assert.ok(Math.abs(p.x) <= 2000 && Math.abs(p.z) <= 2000 && far(p, corner) >= 5);

  const many = row(299);
  const next = freeSpot({ x: 0, z: 0 }, { start: origin, taken: many, step: .5 });
  assert.ok(many.every(p => far(p, next) >= 2.5));
  // out of tries: still an answer inside the world
  const stuck = freeSpot({ x: 0, z: 0 }, { start: origin, taken: many, limit: 5 });
  assert.ok(Number.isFinite(stuck.x) && Number.isFinite(stuck.z));

  const usual = freeSpot({ x: 0, z: 0 }, { start: origin, taken: [] });
  const picky = freeSpot({ x: 0, z: 0 }, { start: origin, taken: [], ok: (x: number) => x > 0 });
  assert.ok(usual.x < 0 && picky.x > 0 && far(picky, origin) >= 5);
  // a tiny island: nowhere is ok, so the nearest clear spot is used
  const island = freeSpot({ x: 0, z: 0 }, { start: origin, taken: [], ok: (x: number, z: number) => Math.hypot(x, z) < 3 });
  assert.deepEqual(island, usual);
});

test('a copied group moves by one offset that clears every member', () => {
  const group = [{ x: 8, z: 0 }, { x: 11, z: 0 }, { x: 14, z: 0 }];
  const shape = group.map(p => ({ x: p.x - 8, z: p.z }));
  const taken = [...group];
  for (let copy = 0; copy < 3; copy++) {
    const to = freeSpot({ x: 10, z: 2 }, { start: origin, taken, shape });
    const made = shape.map(m => ({ x: to.x + m.x, z: to.z + m.z }));
    for (const p of made) assert.ok(far(p, origin) >= 5 && taken.every(q => far(p, q) >= 2.5));
    taken.push(...made);
  }
});

/** A flat headless world with the real kit, as a new game has. */
function field() {
  const world: any = createWorld({ THREE, headless: true });
  world.kit.sky();
  world.kit.terrain({ size: 80 });
  return createStage(world);
}
const boxOf = (stage: any, id: string) => new THREE.Box3().setFromObject(stage.object('a:' + id));
const overlap = (a: THREE.Box3, b: THREE.Box3) => a.min.x < b.max.x && b.min.x < a.max.x && a.min.z < b.max.z && b.min.z < a.max.z;
/** Adds one piece the way the editor's buttons do. */
function add(stage: any, what: string, id: string) {
  const taken = standing(stage);
  const spot = freeSpot({ x: 0, z: 0 }, { start: origin, taken, step: .5, shape: [{ x: 0, z: 0, r: newReach(what, taken) }] });
  stage.load({ ...stage.layout, added: [...(stage.layout.added ?? []), { id, what, ...spot, r: 0, s: 1 }] });
}
function assertApart(stage: any) {
  const added = stage.layout.added;
  added.forEach((a: any, i: number) => {
    const box = boxOf(stage, a.id);
    assert.ok(!box.containsPoint(new THREE.Vector3(0, box.min.y, 0)), `${a.what} covers the start point`);
    for (const b of added.slice(i + 1)) assert.ok(!overlap(box, boxOf(stage, b.id)), `${a.what} and ${b.what} are inside one another`);
  });
}

test('how far things reach keeps them apart and off the start point', () => {
  const at = { x: 0, z: 0 };
  const barn = { x: 20, z: 20, r: 6 };
  // beside a barn, a sheep needs both reaches and half a metre
  const sheep = freeSpot({ x: 25, z: 20 }, { start: origin, taken: [barn], shape: [{ ...at, r: 1.2 }] });
  assert.ok(far(sheep, barn) >= 7.7);
  assert.deepEqual(freeSpot({ x: 27.75, z: 20 }, { start: origin, taken: [barn], shape: [{ ...at, r: 1.2 }] }), { x: 27.75, z: 20 });
  assert.ok(far(freeSpot(at, { start: origin, shape: [{ ...at, r: 6 }] }), origin) >= 8);
  // the way the start point faces is not a reach
  const turned = { x: 0, z: 0, r: 6 };
  assert.deepEqual(freeSpot({ x: 5, z: 0 }, { start: turned }), { x: 5, z: 0 });

  for (const corner of [origin, { x: 2000, z: 2000, r: 0 }]) {
    const barns: (Point & { r: number })[] = [];
    for (let i = 0; i < 12; i++) barns.push({ ...freeSpot({ x: corner.x, z: corner.z }, { start: corner, taken: barns, step: .5, shape: [{ ...at, r: 6 }] }), r: 6 });
    barns.forEach((p, i) => {
      assert.ok(far(p, corner) >= 8 && Math.abs(p.x) <= 2000 && Math.abs(p.z) <= 2000);
      for (const q of barns.slice(i + 1)) assert.ok(far(p, q) >= 12.5, `barns ${far(p, q)} m apart`);
    });
  }
});

test('the reach table is not smaller than what the real kit builds', () => {
  assert.deepEqual(Object.keys(FOOTPRINTS).sort(), Object.keys(PIECES).sort());
  const stage = field();
  for (const what of Object.keys(PIECES)) {
    let most = 0;
    for (let i = 0; i < 40; i++) {
      stage.load({ added: [{ id: 'p' + i, what, x: 0, z: 0, r: 0, s: 1, ...(what === 'sign' ? { text: 'WWWWWWWWWWWW WWWWWWWWWWWW' } : {}) }] });
      const object: any = stage.object('a:p' + i);
      for (let turn = 0; turn < (object.userData.sails ? 90 : 1); turn++) {
        if (object.userData.sails) object.userData.sails.rotation.z = turn * Math.PI / 180;
        most = Math.max(most, reachOf(object)!);
      }
    }
    const table = (FOOTPRINTS as Record<string, number>)[what]!;
    assert.ok(most <= table && table <= most + .25, `${what} reaches ${most}, the table says ${table}`);
  }
});

test('tree placement includes every wind-padded canopy variant at maximum natural scale', () => {
  const stage = field();
  for (const what of ['tree', 'pine', 'blossom'] as const) {
    const variants = new Set<string>();
    for (let i = 0; i < 40; i++) {
      stage.load({ added: [{ id: 't' + i, what, x: 0, z: 0, r: 0, s: 1 }] });
      const object = stage.object('a:t' + i) as THREE.Group;
      const canopy = object.children[0] as THREE.Mesh;
      variants.add(canopy.geometry.uuid);
      // The editor's authored scale is 1, but kit trees independently choose
      // a natural scale in [0.88, 1.18). Do not rely on sampled sizes alone.
      const reachAtMaxScale = reachOf(object)! / canopy.scale.x * 1.18;
      assert.ok(FOOTPRINTS[what] >= reachAtMaxScale, `${what} at maximum scale reaches ${reachAtMaxScale}, table ${FOOTPRINTS[what]}`);
    }
    assert.equal(variants.size, 3, 'all authored mesh variants covered');
  }
});

test('a tree, house, barn, sheep and windmill added in turn stand beside each other, and so does a copy', () => {
  const stage = field();
  ['tree', 'house', 'barn', 'sheep', 'windmill'].forEach((what, i) => add(stage, what, 'n' + i));
  assert.equal(stage.layout.added.length, 5);
  assertApart(stage);
  // Duplicate, as the editor does it: from two metres off, moving on while it would overlap
  const taken = standing(stage), barn = stage.layout.added[2];
  const to = freeSpot({ x: barn.x + 2, z: barn.z + 2 }, { start: origin, taken, shape: [{ x: 0, z: 0, r: taken[2]!.r }] });
  stage.load({ ...stage.layout, added: [...stage.layout.added, { ...barn, id: 'copy', ...to }] });
  assertApart(stage);
});

test('the editor itself adds and duplicates side by side, one saved change each time', t => {
  // only as much of a page as createEditor and its camera controls touch
  const element = () => { const e: any = new EventTarget(); e.style = {}; e.ownerDocument = e; e.getRootNode = () => e; e.append = e.remove = e.focus = () => {}; return e; };
  const page = element();
  page.createElement = element; page.body = element(); page.body.classList = { add() {}, remove() {} };
  const before = ['document', 'window', 'innerWidth', 'innerHeight'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  Object.assign(globalThis, { document: page, window: element(), innerWidth: 1280, innerHeight: 800 });
  let editor: ReturnType<typeof createEditor> | undefined;
  t.after(() => { editor?.close(); for (const [name, old] of before) if (old) Object.defineProperty(globalThis, name, old); else delete (globalThis as any)[name]; });
  const world: any = createWorld({ THREE, headless: true });
  world.kit.sky();
  world.kit.terrain({ size: 80 });
  const stage = createStage(world), sent: any[] = [];
  let scene: any;
  editor = createEditor({ world, stage, isolated: true, post: (type: string, data: any) => { if (type === 'layout') sent.push(data); else if (type === 'scene') scene = data; } });
  editor.open();
  const run = (m: unknown) => { const n = sent.length; editor!.run(m); assert.equal(scene.editError, ''); assert.equal(sent.length, n + 1, 'one change saved'); };
  for (const what of ['tree', 'house', 'barn', 'sheep', 'windmill']) run({ do: 'add', what });
  assertApart(stage);
  editor.run({ do: 'select', key: 'a:' + stage.layout.added![2]!.id });
  run({ do: 'copy' });
  assert.equal(stage.layout.added!.length, 6);
  assertApart(stage);
});

test('an object with no shape yet, hidden or broken still has a sensible reach', () => {
  const huge = new THREE.Mesh(new THREE.BoxGeometry(500, 1, 500));
  const hidden = new THREE.Mesh(new THREE.BoxGeometry(6, 1, 8));
  hidden.visible = false;
  const objects: Record<string, THREE.Object3D | undefined> = { 'a:empty': new THREE.Group(), 'a:bare': new THREE.Group(), 'a:huge': huge, 'a:hidden': hidden };
  const thing = (id: string, what: string, s = 1) => ({ id, what, x: 0, z: 0, r: 2, s });
  const taken = standing({ layout: { added: [thing('empty', 'barn', 2), thing('bare', 'asset:x.glb'), thing('huge', 'prefab:wall'), thing('hidden', 'prefab:hut', 2)] }, object: (key: string) => objects[key] });
  assert.deepEqual(taken.map(t => t.r), [12, 1.25, 60, 5]);
  assert.equal(newReach('prefab:hut', taken), 2.5);
  assert.equal(newReach('asset:x.glb', taken), 1.25);
  assert.equal(newReach('barn', taken), 6);
});

const root = path.resolve(import.meta.dirname, '..');
// wherever node finds three: a worktree may use the packages of a folder above
const threeDir = path.dirname(path.dirname(createRequire(import.meta.url).resolve('three')));
test('in a new game, a tree and a sheep land clear of the start point and in view', { timeout: 120000 }, async t => {
  if (!existsSync(path.join(root, 'web', 'dist', 'index.html'))) { t.skip('web app not built (npm run build)'); return; }
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }).catch(() => null);
  if (!browser) { t.skip('Chrome-compatible browser could not launch in this environment'); return; }
  const dir = await mkdtemp(path.join(tmpdir(), 'buidl-placement-'));
  const oldData = process.env.DATA_DIR, oldTemplates = process.env.TEMPLATES_DIR;
  process.env.DATA_DIR = dir; delete process.env.TEMPLATES_DIR;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  t.after(async () => {
    try { await browser.close(); await server?.close(); } finally {
      if (oldData === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = oldData;
      if (oldTemplates !== undefined) process.env.TEMPLATES_DIR = oldTemplates;
      await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  });
  const s = server = await startServers({ port: 0, gamePort: 0, threeDir, host: '127.0.0.1', privyAppId: '', privyKey: '', loadGenie: async () => ({ genieMode: () => 'off', async grantWish() { throw Error('No external model'); } }) });
  async function api(route: string, method = 'GET', body?: unknown, token?: string) {
    const res = await fetch(s.appOrigin + route, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await res.json(); assert.ok(res.ok, JSON.stringify(data)); return data;
  }
  const guest = await api('/api/guest', 'POST', { name: 'Placing tester' });
  const game = await api('/api/games', 'POST', { title: 'Placing test', template: 'blank' }, guest.token);
  const context = await browser.newContext({ viewport: { width: 1360, height: 880 } });
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({ origin, session }) => {
    if (location.origin !== origin) return;
    localStorage.setItem('genie.session', JSON.stringify(session));
    window.addEventListener('message', e => { if (e.data?.type === 'scene') (window as any).lastScene = e.data; if (['ready', 'scene', 'layout'].includes(e.data?.type)) (window as any).changed = Date.now(); });
  }, { origin: s.appOrigin, session: { mode: 'guest', token: guest.token, user: guest.user } });
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(s.appOrigin + '/g/' + game.id);
  await page.locator('iframe[data-game-frame="active"]').waitFor({ state: 'attached', timeout: 30000 });
  await pick(page, 'Edit world');
  const editor = page.locator('iframe[data-game-frame="editor"]'); await editor.waitFor({ state: 'visible', timeout: 30000 });
  await page.getByRole('heading', { name: /Scene explorer/ }).waitFor({ timeout: 30000 });
  // The starter stands each player at a random point, so take the one the editor opened on.
  await page.waitForFunction(() => (window as any).lastScene?.camera);
  const [x, , z] = await page.evaluate(() => (window as any).lastScene.camera.target);
  const start = { x, z };
  await page.getByRole('button', { name: 'tree', exact: true }).click();
  await page.getByRole('button', { name: 'sheep', exact: true }).click();
  let layout: any;
  for (let i = 0; i < 100; i++) {
    layout = (await api('/api/games/' + game.id + '/layout', 'GET', undefined, guest.token)).layout;
    if (layout?.added?.length === 2) break;
    await page.waitForTimeout(300);
  }
  assert.deepEqual(layout?.added?.map((a: any) => a.what), ['tree', 'sheep'], 'both saved');
  for (const a of layout.added) assert.ok(far(a, start) >= 5, `${a.what} is ${far(a, start)} m from the start`);
  assert.ok(far(layout.added[0], layout.added[1]) >= 2.5);
  // copy the sheep, then copy it again from the same original
  await page.getByRole('textbox', { name: 'Filter the scene' }).or(page.getByRole('searchbox', { name: 'Filter the scene' })).fill('sheep');
  const sheep = 'a:' + layout.added[1].id;
  for (const count of [3, 4]) {
    // saving reloads the isolated editor, so let that finish before selecting
    await page.waitForFunction(() => Date.now() - (window as any).changed > 4000, undefined, { timeout: 30000 });
    await page.locator('.world-tree button.scene-name').filter({ hasText: /sheep/i }).first().click();
    await page.waitForFunction(key => (window as any).lastScene?.selected?.key === key, sheep);
    await page.getByRole('button', { name: /^Duplicate/ }).click();
    for (let i = 0; i < 100; i++) {
      layout = (await api('/api/games/' + game.id + '/layout', 'GET', undefined, guest.token)).layout;
      if (layout?.added?.length === count) break;
      await page.waitForTimeout(300);
    }
    assert.equal(layout.added.length, count, 'copy saved ' + JSON.stringify(await page.evaluate(() => { const s = (window as any).lastScene; return { e: s.editError, sel: s.selection?.map((x: any) => x.key), n: s.items.length, buttons: [...document.querySelectorAll('button')].map(b => b.textContent).filter(t => /Dupl/.test(t!)) }; })));
  }
  layout.added.forEach((a: any, i: number) => {
    for (const b of layout.added.slice(i + 1)) assert.ok(far(a, b) >= 2.5, 'no copy inside another thing');
  });
  const view = await page.evaluate(() => (window as any).lastScene?.camera);
  const size = (await editor.boundingBox())!;
  const camera = new THREE.PerspectiveCamera(60, size.width / size.height, .05, 10000);
  camera.position.fromArray(view.position); camera.lookAt(new THREE.Vector3(...view.target as [number, number, number])); camera.updateMatrixWorld();
  for (const a of layout.added) {
    const p = new THREE.Vector3(a.x, 0, a.z).project(camera);
    assert.ok(Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && p.z <= 1, `${a.what} is out of view`);
  }
  await context.close();
});
