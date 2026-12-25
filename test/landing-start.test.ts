import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Game } from '../web/src/api.ts';
import { launchIdeas, readLaunch, writeLaunch } from '../web/src/creator-state.ts';
import { exampleMayReplace, pickPlayable, startDraft, startExamples } from '../web/src/landing-start.ts';

const game = (id: string, v: Partial<Game> = {}) => ({ id, title: id, live: 1, draft: 1, ...v }) as Game;

test('play now opens only a game anybody can join, a covered one first, in the order given', () => {
  assert.equal(pickPlayable([]), undefined);
  const closed = [game('draft', { live: null, cover: 1 }), game('unlisted', { unlisted: true, cover: 1 }), game('invite', { hosting: { maxPlayers: 4, access: 'invite' }, cover: 1 })];
  assert.equal(pickPlayable(closed), undefined);
  const plain = game('plain', { hosting: { maxPlayers: 4, access: 'open' } });
  assert.equal(pickPlayable([...closed, plain, game('second')])?.id, 'plain');
  assert.equal(pickPlayable([...closed, plain, game('covered', { cover: 1 }), game('later', { cover: 1 })])?.id, 'covered');
});

test('the stored draft keeps the title, limits the length and never wipes a kept idea', () => {
  const kept = { mode: 'manual' as const, template: 'field', title: 'My name', text: 'old idea' };
  assert.deepEqual(startDraft(kept, 'A new idea'), { mode: 'prompt', template: 'field', title: 'My name', text: 'A new idea' });
  assert.equal(startDraft(kept, 'x'.repeat(2500)).text.length, 2000);
  assert.equal(startDraft(kept, '  \n '), kept);
  const example = launchIdeas[2]!;
  assert.equal(startDraft(kept, example.text).template, example.template);
  assert.equal(startDraft(kept, `${example.text} With dragons.`).template, 'field');

  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v), removeItem: (k: string) => void values.delete(k) };
  writeLaunch('someone', startDraft(readLaunch('someone', storage), 'Kept for Create'), storage);
  assert.equal(readLaunch('someone', storage).text, 'Kept for Create');
  assert.equal(readLaunch('signed-out', storage).text, '');
});

test('an example replaces only an empty box or an unedited example', () => {
  assert.equal(startExamples.length, 3);
  assert.equal(exampleMayReplace(''), true);
  assert.equal(exampleMayReplace('   '), true);
  for (const idea of launchIdeas) assert.equal(exampleMayReplace(idea.text), true);
  assert.equal(exampleMayReplace(`${startExamples[0]!.text} and more`), false);
  assert.equal(exampleMayReplace('my own words'), false);
});

test('play now goes where people are, if anybody can join them', () => {
  const covered = game('covered', { cover: 1 });
  const busy = game('busy', { playing: 2 });
  assert.equal(pickPlayable([covered, game('empty', { playing: 0 }), busy])?.id, 'busy');
  const closed = [game('unlisted', { unlisted: true, playing: 9 }), game('invite', { playing: 9, hosting: { maxPlayers: 4, access: 'invite' } })];
  assert.equal(pickPlayable([...closed, game('plain'), covered])?.id, 'covered');
});
