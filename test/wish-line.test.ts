import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RunPhase, RunReceipt, RunEvent } from '../genie/run-contract.ts';
import { bubbleWords, CANCEL_REASON, canStop, formatElapsed, framedWords, LOOK_WORDS, newestReceipt, pickStatus, startedAt, stoppedByPerson, summaryToShow, undoable, undoPlace, WORKING } from '../web/src/wish-line.ts';

const receipt = (status: RunPhase, events: RunEvent[] = [], more: Partial<RunReceipt> = {}): RunReceipt => ({
  id: 'a', gameId: 'g', base: 3, prompt: 'a tower', constraints: '', context: [], review: false, status, started: 1000, updated: 2000,
  events: events.map((event, i) => ({ seq: i + 1, at: i, event })), ...more,
});

test('the stage is the newest thing the run said, and never goes backwards under a live stream', () => {
  const r = receipt('working', [{ type: 'status', text: 'Reading your game…' }, { type: 'say', text: 'Fetching a tower.' }, { type: 'route', route: 'build' }]);
  assert.deepEqual(pickStatus({ status: '' }, r, false), { status: 'Fetching a tower.', statusFrom: 'receipt' });
  assert.deepEqual(pickStatus({ status: 'Trying the game out…', from: 'stream' }, r, true), { status: 'Trying the game out…', statusFrom: 'stream' });
  // the stream is gone, so the receipt is what there is
  assert.equal(pickStatus({ status: 'Trying the game out…', from: 'stream' }, r, false).status, 'Fetching a tower.');
  assert.equal(pickStatus({ status: 'Sending to Genie…', from: 'local' }, r, true).status, 'Fetching a tower.');
  assert.equal(pickStatus({ status: '' }, receipt('working'), false).status, WORKING);
});

test('running time reads plainly and is never negative', () => {
  assert.deepEqual([0, 59_000, 60_000, 80_000, 3_600_000, -5000].map(formatElapsed), ['0 s', '59 s', '1 min 0 s', '1 min 20 s', '1 h 0 min', '0 s']);
  assert.equal(startedAt(1000, undefined, 5000), 1000);
  assert.equal(startedAt(9000, undefined, 5000), 5000); // a server ahead of this clock
  assert.equal(startedAt(9000, 4000, 5000), 4000); // keeps counting from when the page learned of it
});

test('Stop is offered only for this user\'s own tracked wish while it works', () => {
  const run = { running: true, tracked: true, requestId: 'a', receipts: [receipt('working')] };
  assert.equal(canStop(run), true);
  assert.equal(canStop({ ...run, receipts: [] }), true); // just sent
  assert.equal(canStop({ ...run, running: false }), false);
  assert.equal(canStop({ running: true, tracked: false }), false); // a wish-board grant
  assert.equal(canStop({ ...run, receipts: [receipt('applying')] }), false);
});

test('only a wish its wisher stopped counts as stopped', () => {
  assert.equal(stoppedByPerson(receipt('cancelled', [{ type: 'error', message: CANCEL_REASON }])), true);
  assert.equal(stoppedByPerson(receipt('cancelled', [{ type: 'error', message: 'The genie took too long' }])), false);
  assert.equal(stoppedByPerson(receipt('failed', [{ type: 'error', message: CANCEL_REASON }])), false);
});

test('Undo is offered for the latest wish only while its version is the draft', () => {
  const done = receipt('done', [], { version: 4 });
  const o = { receipts: [done], draft: 4, running: false, locked: false, news: false, mayBuild: true };
  assert.equal(undoable(o)?.base, 3);
  assert.equal(undoable({ ...o, draft: 5 }), undefined); // edited by hand since, or already undone
  assert.equal(undoable({ ...o, running: true }), undefined);
  assert.equal(undoable({ ...o, locked: true }), undefined);
  assert.equal(undoable({ ...o, news: true }), undefined); // another builder saved
  assert.equal(undoable({ ...o, mayBuild: false }), undefined);
  for (const status of ['review', 'cancelled', 'failed'] as const) {
    const later = receipt(status, [], { id: 'b', updated: 3000 });
    assert.equal(newestReceipt([done, later])?.id, 'b');
    assert.equal(undoable({ ...o, receipts: [done, later] }), undefined, status);
  }
});

test('Undo floats over the game only while the answer of that wish is open and unpublished', () => {
  const o = { undoable: true, answer: 'a', closed: undefined, live: null, draft: 4 };
  const table: [string, Partial<Parameters<typeof undoPlace>[0]>, ReturnType<typeof undoPlace>][] = [
    ['open answer', {}, 'floating'],
    ['an older version is published', { live: 3 }, 'floating'],
    ['another answer was closed', { closed: 'z' }, 'floating'],
    ['closed answer', { closed: 'a' }, 'menu'],
    ['published', { live: 4 }, 'menu'],
    ['published and closed', { live: 4, closed: 'a' }, 'menu'],
    ['not undoable', { undoable: false }, 'none'],
    ['not undoable, closed', { undoable: false, closed: 'a' }, 'none'],
    ['a new wish after a closed one', { answer: 'b', closed: 'a', draft: 5 }, 'floating'],
    ['no answer', { answer: undefined }, 'menu'],
    ['no answer and nothing stored', { answer: undefined, closed: null }, 'menu'],
    ['nothing stored', { closed: null }, 'floating'],
  ];
  for (const [name, change, place] of table) assert.equal(undoPlace({ ...o, ...change }), place, name);
});

test('the bubble says how the wish went', () => {
  const o = { running: false, status: '', draft: 4, wishes: true, off: false };
  const done = { key: 2, kind: 'done', text: 'Added: a tower.' };
  assert.deepEqual(bubbleWords(o), { mood: 'idle', text: 'What do you wish for?' });
  assert.deepEqual(bubbleWords({ ...o, running: true, status: 'Reading your game…' }), { mood: 'work', text: 'Reading your game…' });
  assert.deepEqual(bubbleWords({ ...o, running: true, status: 'x', last: { key: 1, kind: 'say', text: 'Fetching.' } }), { mood: 'work', text: 'Fetching.' });
  assert.deepEqual(bubbleWords({ ...o, last: done }), { mood: 'happy', text: 'Added: a tower.' });
  assert.equal(bubbleWords({ ...o, last: { key: 2, kind: 'error', text: 'why' } }).mood, 'sad');
  assert.deepEqual(bubbleWords({ ...o, last: { key: 2, kind: 'stopped', text: 'Stopped.' } }), { mood: 'idle', text: 'Stopped.' });
  assert.deepEqual(bubbleWords({ ...o, off: true }), { mood: 'idle', text: 'Zzz… wishes are closed here for now.' });
});

test('an undone wish is not announced again', () => {
  const done = { key: 2, kind: 'done', text: 'Added: a tower.' };
  const takenBack = { draft: 5, upTo: 2 };
  const o = { running: false, status: '', draft: 5, wishes: true, off: false, last: done, takenBack };
  const undone = { mood: 'idle' as const, text: 'Undone. What do you wish for?' };
  assert.deepEqual(bubbleWords(o), undone);
  assert.deepEqual(bubbleWords({ ...o, takenBack: { ...takenBack, read: true } }), undone); // OK was pressed
  assert.deepEqual(bubbleWords({ ...o, last: undefined }), undone);
  assert.equal(bubbleWords({ ...o, draft: 6 }).text, 'What do you wish for?'); // the draft moved on
  assert.equal(bubbleWords({ ...o, draft: 4 }).text, 'What do you wish for?'); // the undo is not on the page yet
  // a new wish always wins, and nothing old comes back with it
  assert.deepEqual(bubbleWords({ ...o, running: true, status: 'Sending to Genie…', takenBack: { ...takenBack, draft: null } }), { mood: 'work', text: 'Sending to Genie…' });
  assert.deepEqual(bubbleWords({ ...o, draft: 6, takenBack: { ...takenBack, draft: null }, last: { key: 4, kind: 'done', text: 'Added: a moat.' } }), { mood: 'happy', text: 'Added: a moat.' });
  for (const closed of [{ off: true }, { wishes: false }]) {
    const { text } = bubbleWords({ ...o, ...closed });
    assert.ok(text.startsWith('Undone.') && !text.includes('wish for'), text);
  }
});

test('her answer stays only for the last wish while its version is the draft', () => {
  const done = receipt('done', [{ type: 'done', version: 4, summary: 'Added: a tower. Two players see it differently.' }], { version: 4 });
  const o = { receipts: [done], draft: 4, running: false };
  const full = { id: 'a', text: 'Added: a tower. Two players see it differently.' };
  assert.deepEqual(summaryToShow(o), full); // as after a reload: nothing heard in this tab
  assert.deepEqual(summaryToShow({ ...o, tracked: true, last: { key: 3, kind: 'error', text: 'Connection dropped. Checking the recorded run…' } }), full);
  assert.deepEqual(summaryToShow({ ...o, tracked: true, requestId: 'a', last: { key: 3, kind: 'error', text: 'Connection dropped. Checking the recorded run…' } }), full);
  // the next wish was refused before it was written down: the older answer is not about it
  assert.equal(summaryToShow({ ...o, tracked: true, requestId: 'b', last: { key: 3, kind: 'error', text: 'No budget left.' } }), undefined);
  assert.equal(summaryToShow({ ...o, running: true }), undefined);
  assert.equal(summaryToShow({ ...o, draft: 5 }), undefined); // undone, or an older draft's receipt
  for (const status of ['failed', 'cancelled', 'review', 'rejected'] as const) {
    assert.equal(summaryToShow({ ...o, receipts: [done, receipt(status, [], { id: 'b', updated: 3000 })] }), undefined, status);
  }
  // no receipt: what this tab heard, while the version it made is the draft
  const heard = { draft: 6, running: false, tracked: false, made: 6, last: { key: 7, kind: 'done', text: 'Added: a moat.' } };
  assert.deepEqual(summaryToShow(heard), { id: 'tab:7', text: 'Added: a moat.' });
  assert.deepEqual(summaryToShow({ ...heard, receipts: [done] }), { id: 'tab:7', text: 'Added: a moat.' }); // a wish-board grant after it
  assert.equal(summaryToShow({ ...heard, draft: 7 }), undefined);
  assert.equal(summaryToShow({ ...heard, takenBack: { draft: null, upTo: 7 } }), undefined);
  assert.equal(summaryToShow({ ...o, tracked: false, last: { key: 9, kind: 'error', text: 'No.' } }), undefined); // a grant that failed
});

test('the bubble does not repeat the answer the page shows', () => {
  const o = { running: false, status: '', draft: 4, wishes: true, off: false };
  const done = { key: 1, kind: 'done', text: 'Added: a tower.' };
  const idle = { mood: 'idle', text: 'What do you wish for?' };
  const working = bubbleWords({ ...o, running: true, status: 'Reading your game…' });
  assert.deepEqual(framedWords(working, 'open', false), working);
  assert.deepEqual(framedWords(bubbleWords({ ...o, last: done }), 'open', false), { mood: 'happy', text: LOOK_WORDS });
  assert.deepEqual(framedWords(bubbleWords({ ...o, last: done }), 'closed', false), idle);
  assert.deepEqual(framedWords(bubbleWords({ ...o, last: done }), 'closed', true), { mood: 'idle', text: 'Zzz… wishes are closed here for now.' });
  assert.deepEqual(framedWords(bubbleWords({ ...o, last: done }), 'none', false), { mood: 'happy', text: done.text });
  for (const words of [
    bubbleWords({ ...o, takenBack: { draft: 4, upTo: 1 }, last: done }), // undone
    bubbleWords({ ...o, last: { key: 2, kind: 'error', text: 'why' } }),
    bubbleWords({ ...o, last: { key: 2, kind: 'stopped', text: 'Stopped.' } }),
    bubbleWords({ ...o, off: true }),
  ]) for (const card of ['open', 'closed'] as const) assert.deepEqual(framedWords(words, card, false), words);
});
