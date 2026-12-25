import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockerWords, changedDetails, copyHelp, nameMissing, notPassedWords, outcomeWords, phoneKeyNote, playingWords, testFailedWords, testedWords, totalWords, unpublishedWords, type Outcome } from '../web/src/release-words.ts';

const receipt = (status: 'passed' | 'failed' | 'skipped', version = 2, digest = 'now') => ({ status, version, digest });
const summary = (...receipts: ReturnType<typeof receipt>[]) => ({ revision: 2, digest: 'now', receipts });

test('tested: never, passed, failed, and only for exactly this version', () => {
  const not = 'Not yet. It is tested when you publish';
  assert.equal(testedWords(summary(), 2), not);
  assert.equal(testedWords(summary(receipt('passed')), 2), 'Yes, it passed');
  assert.equal(testedWords(summary(receipt('passed'), receipt('failed')), 2), 'The last test found a problem');
  assert.equal(testedWords(summary(receipt('skipped')), 2), not, 'a test that could not run found nothing');
  assert.equal(testedWords(summary(receipt('passed', 1)), 2), not, 'an older version');
  assert.equal(testedWords(summary(receipt('passed', 2, 'old')), 2), not, 'older code');
  assert.equal(testedWords(summary(receipt('passed')), 3), not, 'the summary is of an older draft');
  assert.equal(testedWords(null, 2), 'Checking…');
  assert.equal(testedWords(null, 2, true), 'Could not check');
});

test('why publishing waits: not the owner, still loading', () => {
  assert.deepEqual(blockerWords(true, true), []);
  assert.deepEqual(blockerWords(false, true), ['Only the owner can publish this game']);
  assert.deepEqual(blockerWords(true, false), ['The newest version is still loading']);
  assert.equal(blockerWords(false, false).length, 2);
});

test('who sees what: never published, published, changed since', () => {
  assert.equal(unpublishedWords(null, 1), 'Until you publish, only you and your builders can open this game.');
  assert.equal(unpublishedWords(2, 2), '');
  assert.equal(unpublishedWords(2, 3), 'Until you publish, players still get v2.');
  assert.equal(playingWords(3), '3 playing now');
  assert.notEqual(copyHelp(true), copyHelp(false));
});

test('only a changed name or description is saved, and an empty name is none', () => {
  const game = { title: 'Lanterns', blurb: 'Find them' };
  assert.equal(changedDetails(game, ' Lanterns ', 'Find them'), null);
  assert.deepEqual(changedDetails(game, 'Lamps', 'Find them'), { title: 'Lamps' });
  assert.deepEqual(changedDetails(game, 'Lanterns', ''), { blurb: '' });
  assert.equal(changedDetails({ title: 'x' }, 'x', ''), null);
  assert.equal(changedDetails(game, 'a'.repeat(90), 'b'.repeat(250))!.title!.length, 80);
  assert.equal(nameMissing('  \u202e '), true);
  assert.equal(nameMissing('A'), false);
});

test('why a publish stopped at its test: whole sentences, and only an offer that can be taken', () => {
  const start = 'Not published. The test found a problem: ';
  const ask = ' Press Get a fix ready, send the wish, then publish again.';
  assert.equal(testFailedWords('failed', [], true), start + 'no details.' + ask);
  assert.equal(testFailedWords('failed', ['the floor is missing'], true), start + 'the floor is missing.' + ask);
  assert.equal(testFailedWords('failed', ['It fell.', 'Why?', 'Stop!', 'and then…', 'no door'], true), start + 'It fell. Why? Stop! and then… no door.' + ask);
  assert.equal(testFailedWords('skipped', ['no browser'], true), 'Not published. The test could not run: no browser. Try again in a moment.');
  assert.equal(testFailedWords('failed', ['no door'], false), start + 'no door. Fix it, then publish again.');
});

test('the three test lines say only what happened', () => {
  const works: Outcome = { state: 'works' }, bad: Outcome = { state: 'problem', why: 'no door' }, not: Outcome = { state: 'untested', why: 'resting' };
  assert.deepEqual([{ state: 'waiting' } as Outcome, { state: 'testing' } as Outcome, works, bad, not].map(outcomeWords),
    ['Waiting', 'Testing...', 'Works', 'Found a problem: no door', 'Could not test: resting']);
  assert.equal(totalWords([works, works, works], 2, true, false), 'All 3 tests of v2 work.');
  assert.equal(totalWords([works, bad, not], 2, true, false), 'v2: 1 works, 1 found a problem, 1 could not be tested.');
  assert.equal(totalWords([not, not, not], 2, true, false), 'v2: 3 could not be tested.');
  assert.equal(totalWords([works, { state: 'testing' }, { state: 'waiting' }], 2, false, false), 'Testing v2: 1 of 3 done. Keep this panel open.');
  assert.match(totalWords([works, not, not], 2, true, true), /^Stopped\. .*v2: 1 works, 2 could not be tested\.$/);
});

test('phone keys are a note, and a failed phone or two-player test is named', async () => {
  // the words are read out of the tester's own line, so they are checked against it
  const { phoneControls } = await import('../genie/gameplay-playtest.ts');
  const pressed = { stick: true, buttons: 1 };
  assert.equal(phoneKeyNote(phoneControls(['KeyK'], pressed).detail), 'These keys have no button on a phone: K.');
  assert.equal(phoneKeyNote(phoneControls(['KeyK', 'ShiftLeft'], pressed).detail), 'These keys have no button on a phone: K, Shift.');
  assert.equal(phoneKeyNote(phoneControls([], pressed).detail), '');
  assert.equal(phoneKeyNote(phoneControls([], { stick: false, buttons: 0 }).detail), 'No stick or on-screen button was pressed during this test.');
  assert.equal(notPassedWords('phone test', 'failed', 3), 'The phone test of v3 found a problem.');
  assert.equal(notPassedWords('two-player test', 'skipped', 3), 'The two-player test of v3 could not run.');
  assert.match(testFailedWords('failed', ['no door'], true, 'phone test'), /^Not published\. The phone test found a problem: no door\./);
});
