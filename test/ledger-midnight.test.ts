import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openLedger, POOL, type Ledger } from '../server/ledger.ts';

const before = Date.parse('2030-01-01T23:59:59.000Z');
const after = Date.parse('2030-01-02T00:00:01.000Z');
const third = Date.parse('2030-01-03T00:00:01.000Z');
const fund = (l: Ledger, game: string, day = '4') => {
  l.setRules(game, { on: true, dayLimit: day, jobLimit: '1' });
  l.credit(game, '4', 'reference-1');
};

test('a builder is charged against the UTC settlement day and an open hold is reserved across midnight', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: before });
  const l = openLedger({ file: ':memory:', testCredits: true, markup: 1 });
  try {
    fund(l, 'g');
    const builder = { id: 'builder:g:alice', name: 'Alice', day: 1_000_000 };
    const job = l.hold('g', 'wish', 'old', undefined, builder)!;
    job.spend(0.75);
    assert.equal(l.usedBy(builder.id), '1');
    t.mock.timers.setTime(after);
    assert.equal(l.view('g').usedToday, '0');
    assert.equal(l.usedBy(builder.id), '1', 'the entire hold is still reserved');
    assert.throws(() => l.hold('g', 'wish', 'early new', undefined, builder), /Today.s limit/);
    job.end(); job.end();
    assert.equal(l.usedBy(builder.id), '0.75');
    assert.equal(l.view('g').usedToday, '0.75');
    assert.equal(l.view('g').balance, '3.25');
    const rest = l.hold('g', 'wish', 'new', undefined, builder)!;
    assert.equal(rest.left!(), 0.25);
    rest.spend(1); rest.end();
    assert.equal(l.usedBy(builder.id), '1');
    assert.equal(l.view('g').balance, '3');
    assert.throws(() => l.hold('g', 'wish', 'extra', undefined, builder), /Today.s limit/);
    t.mock.timers.setTime(third);
    assert.equal(l.usedBy(builder.id), '0');
    assert.equal(l.view('g').usedToday, '0');
  } finally { l.close(); }
});

test('API key holds and charges reserve the same personal allowance across games and restart at midnight', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: before });
  const dir = mkdtempSync(path.join(tmpdir(), 'pump-ledger-midnight-'));
  const options = { file: path.join(dir, 'ledger.sqlite'), testCredits: true, markup: 2 };
  let l = openLedger(options);
  const key = { id: 'key:shared', name: 'Shared', day: 1_000_000 };
  try {
    fund(l, 'a'); fund(l, 'b');
    const job = l.hold('a', 'plan', 'crashed near midnight', undefined, key)!;
    job.spend(.375); // $0.75 with markup
    t.mock.timers.setTime(after);
    assert.equal(l.usedBy(key.id), '1');
    assert.throws(() => l.hold('b', 'wish', 'second game', undefined, key), /Today.s limit/);
    l.close();
    l = openLedger(options);
    assert.deepEqual([l.usedBy(key.id), l.view('a').held, l.view('a').usedToday, l.view('a').balance], ['0.75', '0', '0.75', '3.25']);
    l.close();
    l = openLedger(options);
    assert.equal(l.usedBy(key.id), '0.75', 'repeat restart cannot charge again');
    assert.equal(l.view('a').balance, '3.25');
    const rest = l.hold('b', 'wish', 'second game', undefined, key)!;
    assert.equal(rest.left!(), 0.125);
    rest.spend(.125); rest.end();
    assert.equal(l.usedBy(key.id), '1');
    assert.throws(() => l.hold('a', 'wish', 'over cap', undefined, key), /Today.s limit/);
  } finally { l.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('free pool uses the settlement day without markup and denies additional wishes when quota is exhausted', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: before });
  const l = openLedger({ file: ':memory:', testCredits: false, markup: 2, pool: { job: 1, day: 1 } });
  try {
    l.claimSent({ sig: 'synthetic', game: 'maingame01', network: 'fixture', valid: '1', real: true, pool: true, total: 4_000_000n, inference: 4_000_000n, rewards: 0n, creator: 0n, platform: 0n });
    l.claimEnd('synthetic', 'done');
    const spender = l.poolSpender('alice')!;
    const job = l.hold(POOL, 'wish', 'old', undefined, spender)!;
    t.mock.timers.setTime(after);
    assert.equal(l.usedBy(spender.id), '1');
    assert.throws(() => l.hold(POOL, 'wish', 'new', undefined, spender), /free wishes for today/);
    job.spend(.75); job.end();
    const next = l.hold(POOL, 'wish', 'new', undefined, spender)!;
    assert.equal(next.left!(), .25);
    next.spend(.25); next.end();
    assert.equal(l.usedBy(spender.id), '1');
    assert.deepEqual([l.poolView().left, l.poolView().used, l.poolDue()], ['3', '1', 1_000_000n]);
    assert.throws(() => l.hold(POOL, 'wish', 'over cap', undefined, spender), /free wishes for today/);
    assert.equal(l.usedBy(l.poolSpender('bob')!.id), '0');
  } finally { l.close(); }
});

test('verified x402 refunds restore only the charged job’s personal usage and never double credit', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: before });
  const l = openLedger({ file: ':memory:', testCredits: true, markup: 2 });
  try {
    fund(l, 'g');
    const key = { id: 'key:refundable', name: 'Refundable', day: 1_000_000 };
    const pay = (id: string, job: string, quoted: number) => {
      assert.ok(l.payments.open({ id, job, provider: 'fixture', model: 'fixture', wallet: 'fixture', quoted, how: 'chain' }, 10_000_000));
      l.payments.end(id, 'review');
    };
    const old = l.hold('g', 'wish', 'old', undefined, key)!;
    old.spend(.25);
    pay('first', old.id!, 250_000);
    t.mock.timers.setTime(after);
    old.end();
    assert.equal(l.usedBy(key.id), '0.5');
    l.payments.resolve('first', false);
    l.payments.resolve('first', false);
    assert.equal(l.usedBy(key.id), '0');
    assert.equal(l.view('g').balance, '4', 'refunded once');
    // Retain the game's existing gross daily limit, independent of the personal net allowance.
    assert.equal(l.view('g').usedToday, '0.5');
    const old2 = l.hold('g', 'wish', 'old 2', undefined, key)!;
    old2.spend(.25); pay('second', old2.id!, 250_000); old2.end();
    t.mock.timers.setTime(third);
    const current = l.hold('g', 'wish', 'current', undefined, key)!;
    current.spend(.375); current.end();
    assert.equal(l.usedBy(key.id), '0.75');
    l.payments.resolve('second', false);
    assert.equal(l.usedBy(key.id), '0.75', 'a previous-day refund cannot expand today’s quota');
    l.payments.resolve('second', false);
    assert.equal(l.view('g').balance, '3.25');
    assert.equal(l.view('g').lines.filter(line => line.kind === 'refund').length, 2);
  } finally { l.close(); }
});

test('owner-funded Studio retains its project daily cap even across midnight', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: before });
  const l = openLedger({ file: ':memory:', testCredits: true, markup: 1 });
  try {
    fund(l, 'project', '1');
    const active = l.hold('project', 'wish', 'roadmap stage', undefined, undefined, true)!;
    t.mock.timers.setTime(after);
    assert.throws(() => l.hold('project', 'wish', 'second stage', undefined, undefined, true), /budget for today/);
    active.spend(.75); active.end();
    assert.equal(l.view('project').usedToday, '0.75');
    const remaining = l.hold('project', 'wish', 'manual')!;
    assert.equal(remaining.left!(), .25);
    remaining.spend(.25); remaining.end();
    assert.throws(() => l.hold('project', 'wish', 'extra'), /budget for today/);
    t.mock.timers.setTime(third);
    assert.equal(l.view('project').usedToday, '0');
    assert.equal(l.hold('project', 'wish', 'next day')!.left!(), 1);
  } finally { l.close(); }
});
