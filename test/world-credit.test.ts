import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Game } from '../web/src/api.ts';
import { worldCredit } from '../web/src/world-credit.ts';

const game = (over: Partial<Game> = {}): Game => ({ id: 'aaaaaaaaaa', title: 'A world', ownerId: 'o', createdAt: 0, draft: 1, live: 1, ...over });
const source = (over: Partial<Game> = {}) => game({ id: 'bbbbbbbbbb', title: 'The first one', ...over });
const remix = (over: Partial<Game> = {}) => game({ remixOf: 'bbbbbbbbbb', ...over });

test('the maker is printed only when the game says who it is', () => {
  assert.deepEqual(worldCredit(game({ by: 'Ada' })), { maker: 'Ada', origin: { kind: 'original' } });
  assert.equal(worldCredit(game()).maker, undefined);
  assert.equal(worldCredit(game({ by: '' })).maker, undefined);
});

test('a remix stays a community remix while its source loads or cannot be had', () => {
  for (const answer of [undefined, null]) assert.deepEqual(worldCredit(remix(), answer).origin, { kind: 'remix' });
  assert.deepEqual(worldCredit(remix(), source({ live: null })).origin, { kind: 'remix' }, 'not published');
  assert.deepEqual(worldCredit(remix(), source({ unlisted: true, by: 'Grace' })).origin, { kind: 'remix' }, 'unlisted: a remix must not hand out its link');
});

test('a published source is named, with its maker when known', () => {
  const by = source({ by: 'Grace' }), nameless = source();
  assert.deepEqual(worldCredit(remix({ by: 'Ada' }), by), { maker: 'Ada', origin: { kind: 'remix-of', source: by, by: 'Grace' } });
  assert.deepEqual(worldCredit(remix(), nameless).origin, { kind: 'remix-of', source: nameless });
});

test('an answer about another game, or a game that names itself, is not used', () => {
  assert.deepEqual(worldCredit(remix(), source({ id: 'cccccccccc' })).origin, { kind: 'remix' });
  assert.deepEqual(worldCredit(remix({ remixOf: 'aaaaaaaaaa' }), game()).origin, { kind: 'remix' });
  assert.deepEqual(worldCredit(game(), source()).origin, { kind: 'original' });
});

test('long names are passed on whole: the page wraps them', () => {
  const name = 'Ж'.repeat(32), title = 'W'.repeat(80);
  const credit = worldCredit(remix({ by: name }), source({ by: name, title }));
  assert.equal(credit.maker, name);
  assert.ok(credit.origin.kind === 'remix-of' && credit.origin.by === name && credit.origin.source.title === title);
});
