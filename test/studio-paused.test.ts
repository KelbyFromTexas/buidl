import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bubbleWords, unrepeated, type Bubble } from '../web/src/wish-line.ts';

const running = { running: true, draft: 4, wishes: true, off: false };

test('her bubble does not say the stage that is already beside the wish box', () => {
  const status = 'Reading your game…';
  const quiet = { mood: 'work', text: '' };
  assert.deepEqual(unrepeated(bubbleWords({ ...running, status }), status), quiet); // she dances, without words
  const said = 'Fetching a tower.';
  assert.deepEqual(unrepeated(bubbleWords({ ...running, status: `${said} `, last: { key: 1, kind: 'say', text: said } }), `${said} `), quiet);
});

test('other words of hers still show', () => {
  const words = bubbleWords({ ...running, status: 'Trying the game out…', last: { key: 1, kind: 'say', text: 'Fetching a tower.' } });
  assert.deepEqual(unrepeated(words, 'Trying the game out…'), words);
  for (const mood of ['happy', 'sad', 'idle'] as const) {
    const after: Bubble = { mood, text: 'Added: a tower.' };
    assert.deepEqual(unrepeated(after, 'Added: a tower.'), after);
  }
});
