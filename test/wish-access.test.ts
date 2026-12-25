import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pool } from '../web/src/api.ts';
import { wishAccess } from '../web/src/wish-access.ts';

const pool = (p: Partial<Pool> = {}): Pool => ({ all: false, open: true, left: '2', filled: '3', used: '1', wishes: 1, day: '0.5', mine: '0', coin: null, wallet: null, ...p });
const guest = { id: 'g_abc', name: 'Guest' }, wallet = { id: 'w_abc', name: 'Wallet' }, email = { id: 'did:privy:abc', name: 'Email' };
const ask = (o: Partial<Parameters<typeof wishAccess>[0]> = {}) => wishAccess({ off: false, pool: pool(), user: guest, emailLinked: false, privy: true, ...o });

test('without a model nothing else matters', () => {
  for (const p of [undefined, null, pool(), pool({ all: true })]) for (const user of [null, guest, wallet]) assert.equal(ask({ off: true, pool: p, user }), 'closed');
});

test('a site without a pool, or one open to all, asks for nothing', () => {
  for (const user of [null, guest, wallet, email]) {
    assert.equal(ask({ pool: null, user, emailLinked: undefined }), 'ready');
    assert.equal(ask({ pool: pool({ all: true }), user, emailLinked: undefined }), 'ready');
    assert.equal(ask({ pool: pool({ all: true, open: false, mine: '9' }), user }), 'ready');
  }
});

test('free wishes from the pool need an email or a wallet', () => {
  assert.equal(ask({ user: null, pool: pool({ mine: null }) }), 'sign-in');
  assert.equal(ask(), 'needs-email');
  assert.equal(ask({ privy: false, emailLinked: undefined }), 'needs-email');
  assert.equal(ask({ emailLinked: true }), 'ready');
  assert.equal(ask({ user: wallet, emailLinked: undefined }), 'ready');
  assert.equal(ask({ user: email, emailLinked: undefined }), 'ready');
});

test('an empty pool is closed to everybody', () => {
  for (const user of [null, guest, wallet]) assert.equal(ask({ pool: pool({ open: false }), user }), 'closed');
});

test('your own day of free wishes can be used up', () => {
  for (const mine of ['0.5', '0.500000', '0.75']) assert.equal(ask({ user: wallet, pool: pool({ mine }) }), 'used-up');
  assert.equal(ask({ emailLinked: true, pool: pool({ mine: '0.5' }) }), 'used-up');
  assert.equal(ask({ user: wallet, pool: pool({ mine: '0.49' }) }), 'ready');
  assert.equal(ask({ pool: pool({ mine: '0.5' }) }), 'needs-email', 'the email comes first');
});

test('figures that are missing or without a limit claim nothing', () => {
  for (const p of [pool({ mine: null }), pool({ mine: undefined }), pool({ day: undefined, mine: '3' }), pool({ day: 'Infinity', mine: '3' }), pool({ day: '0', mine: '0' }), pool({ day: '', mine: '' }), pool({ mine: 'lots' })])
    assert.equal(ask({ user: wallet, pool: p }), 'ready');
});

test('while loading, or after a request failed, nothing is claimed', () => {
  for (const user of [null, guest, wallet]) assert.equal(ask({ pool: undefined, user }), 'unknown');
  assert.equal(ask({ emailLinked: undefined }), 'unknown');
});
