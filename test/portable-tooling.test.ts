import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorld } from '../portable/core/index.mjs';
import {
  AuthoringWorkspace, assessRelease, canonicalJson, createManifest, hashJson,
  releaseRequirements, recordReplay, testDeterminism, validatePortablePackage,
  validatePortableScript, verifyPackage, verifyReplay,
} from '../portable/tooling/index.mjs';

const makeFiles = (source = 'export function tick(world, ctx) { return ctx.random(); }') => [
  { path: 'logic/main.ts', kind: 'logic', content: source },
  { path: 'art/icon.png', kind: 'asset', content: Uint8Array.from([1, 2, 3]) },
];
const pkg = (version: string, files = makeFiles()) => createManifest({ id: 'test-game', version, entry: 'logic/main.ts', tickHz: 60, capabilities: ['render', 'input'], files });

test('portable package manifest hashes exact bytes, paths, versions and declared capabilities', () => {
  const files = makeFiles(), m = pkg('1.0.0', files);
  const a = verifyPackage(m, files), b = verifyPackage(pkg('1.0.0', [...files].reverse()), [...files].reverse());
  assert.equal(a.digest, b.digest);
  assert.throws(() => verifyPackage(m, [...files.slice(0, 1), { ...files[1], content: Uint8Array.of(9) }]), /integrity/);
  assert.throws(() => verifyPackage(m, files.slice(1)), /count/);
  assert.throws(() => createManifest({ id: 'test-game', version: 'latest', entry: 'logic/main.ts', files }), /version/);
  assert.throws(() => createManifest({ id: 'test-game', version: '1.0.0', entry: 'logic/main.ts', capabilities: ['shell'], files }), /capability/);
  for (const path of ['../escape', 'art/../../escape', '/absolute', 'C:\\x', 'NUL.png', 'a//b', 'file.']) assert.throws(() => pkg('1.0.0', [...files, { path, kind: 'asset', content: '' }]), /path/);
  assert.throws(() => pkg('1.0.0', [...files, { path: 'ART/ICON.PNG', kind: 'asset', content: '' }]), /duplicate/);
  assert.throws(() => pkg('1.0.0', [...files, { path: 'art', kind: 'asset', content: '' }]), /conflict/);
});

test('AST portability lint allows comments and deterministic modules but rejects real browser/host usage', () => {
  const ok = validatePortableScript('// window and Math.random are just examples\nimport { n } from "./n.ts"; export function tick(w, ctx) { return n * ctx.random(); }', { path: 'logic/main.ts', logicPaths: ['logic/main.ts', 'logic/n.ts'] });
  assert.equal(ok.ok, true, JSON.stringify(ok.issues));
  const runtime = validatePortableScript('import { createWorld } from "../core/index.mjs"; export const x = createWorld;', { path: 'logic/main.ts', runtimeModules: ['core/index.mjs'] });
  assert.equal(runtime.ok, true);
  for (const source of [
    'import * as TH from "three"; export const x = TH;',
    'export function tick() { return window.document; }',
    'export function tick() { return Math.random(); }',
    'export function tick() { return Math["random"](); }',
    'export function tick() { return globalThis["fetch"]; }',
    'export async function tick() { return 1; }',
    'export function* tick() {}',
    'export const late = import("./local.ts");',
    'export function tick() { return process.env; }',
    'import { a } from "./unlisted.ts"; export const x = a;',
    'export const x = ;',
  ]) {
    const r = validatePortableScript(source);
    assert.equal(r.ok, false, source);
    assert.ok(r.issues.every(x => x.line >= 1 && x.column >= 1));
  }
});

test('package lint checks every declared script rather than only the entry', () => {
  const files = [...makeFiles('import { bad } from "./other.ts"; export const fn = bad;'), { path: 'logic/other.ts', kind: 'logic', content: 'export const bad = document.body;' }];
  const r = validatePortablePackage(pkg('1.0.0', files), files);
  assert.equal(r.ok, false);
  assert.ok(r.issues.some(x => x.path === 'logic/other.ts' && x.code === 'host-global'));
  assert.throws(() => validatePortablePackage(pkg('1.0.0', files), files, { runtimeModules: ['logic/other.ts'] }), /replace/);
});

const worldFactory = (snapshot?: unknown) => {
  const world = createWorld({ counter: { version: 1, fields: { n: 'integer' } } }, { seed: 42, tickHz: 60 });
  if (snapshot) world.restore(snapshot);
  else world.spawn('counter', { counter: { n: 0 } });
  return world;
};
const increment = (world: ReturnType<typeof worldFactory>, { inputs, random }: any) => world.set('counter', 'counter', { n: world.get('counter').components.counter.n + inputs.amount + Math.floor(random() * 100) });
const packageDigest = hashJson({ example: 1 }), commands = [{ amount: 1 }, { amount: 2 }, { amount: 3 }];

test('headless replay uses fixed-tick inputs, seeded RNG and restores a real core snapshot', () => {
  const r = testDeterminism({ packageDigest, worldFactory, systems: [increment], inputs: commands });
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.tick, 3);
  assert.equal(r.replay.checkpoints.length, 3);
  assert.equal(r.replay.finalDigest, r.finalDigest);
  const replay = recordReplay({ packageDigest, worldFactory, systems: [increment], inputs: commands });
  assert.deepEqual(replay, r.replay);
  const changed = { ...replay, inputs: [{ amount: 1 }, { amount: 100 }, { amount: 3 }] };
  const check = verifyReplay({ packageDigest, worldFactory, systems: [increment], replay: changed });
  assert.equal(check.ok, false);
  assert.equal(check.tick, 2);
  assert.throws(() => verifyReplay({ packageDigest: hashJson('wrong'), worldFactory, systems: [increment], replay }), /wrong package/);
  assert.throws(() => recordReplay({ packageDigest, worldFactory, inputs: [commands[0]], step() {} }), /exactly one/);
  assert.throws(() => canonicalJson({ n: Infinity }), /JSON/);
  assert.equal(canonicalJson({ b: 1, a: -0 }), '{"a":0,"b":1}');
});

test('independent fixture setup and step checks detect divergent logic', () => {
  let n = 0;
  const alteredFactory = (s?: unknown) => {
    const world = worldFactory(s);
    if (!s) world.set('counter', 'counter', { n: n++ });
    return world;
  };
  const result = testDeterminism({ packageDigest, worldFactory: alteredFactory, systems: [increment], inputs: commands });
  assert.equal(result.ok, false);
  assert.equal(result.tick, 0);
});

test('authoring workspace requires tested preview, protects accepted versions and rolls back exact bytes', async () => {
  const workspace = new AuthoringWorkspace();
  const files = makeFiles(), m = pkg('1.0.0', files);
  const missingCheck = await workspace.preview(m, files);
  assert.equal(missingCheck.ok, false);
  assert.throws(() => workspace.promote(missingCheck.previewId), /successful preview/);
  const check = () => ({ ok: true, evidence: 'Three seeded core steps and restored replay match' });
  const first = await workspace.preview(m, files, { check });
  assert.equal(first.ok, true);
  (files[1].content as Uint8Array)[0] = 255;
  const accepted = workspace.promote(first.previewId);
  assert.equal((accepted.files[1].content as Uint8Array)[0], 1);
  const newFiles = makeFiles('export function tick(w, ctx) { return ctx.tick; }');
  const second = await workspace.preview(pkg('1.1.0', newFiles), newFiles, { check });
  const conflicting = await workspace.preview(pkg('1.2.0', newFiles), newFiles, { check });
  workspace.promote(second.previewId);
  assert.throws(() => workspace.promote(conflicting.previewId), /successful preview|stale/);
  await assert.rejects(workspace.preview(pkg('1.0.0', newFiles), newFiles, { check }), /overwritten/);
  const old = workspace.rollback(first.digest);
  assert.equal(old.digest, accepted.digest);
  assert.equal(old.manifest.version, '1.0.0');
  assert.deepEqual([...old.files[1].content], [1, 2, 3]);
  assert.equal(workspace.history().length, 2);
});

test('release gates do not certify missing device evidence or no target', () => {
  const targets = ['desktop-web', 'mobile-web'];
  const requirements = releaseRequirements(targets);
  assert.equal(assessRelease({ targets }).ready, false);
  assert.equal(assessRelease({ targets }).checks.filter(x => x.status === 'pending').length, requirements.length);
  const desktopOnly = requirements.filter(x => x.target !== 'mobile-web').map(x => ({ ...x, status: 'passed', evidence: 'test fixture' }));
  assert.equal(assessRelease({ targets, evidence: desktopOnly }).ready, false);
  assert.equal(assessRelease({ targets, evidence: requirements.map(x => ({ ...x, status: 'passed', evidence: 'test fixture' })) }).ready, true);
  assert.equal(assessRelease({ evidence: releaseRequirements().map(x => ({ ...x, status: 'passed', evidence: 'test fixture' })) }).ready, false);
});
