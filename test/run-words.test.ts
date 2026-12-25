// The wish history in words a creator understands: the words themselves, and the panel as it is first drawn.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'rolldown/utils';
import type { RunEvent, RunPhase, RunReceipt } from '../genie/run-contract.ts';
import { describeRunEvent, plainSteps, secondsUsed, SERVER_WORDS, serverWords, statusWords, technicalEvent, timeWords, workSeconds } from '../web/src/run-words.ts';

// Node strips types but cannot read JSX, so the panel's file is translated as it loads.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const source = readFileSync(new URL(url), 'utf8');
    return { format: 'module', shortCircuit: true, source: transformSync(new URL(url).pathname, source, { lang: 'tsx', jsx: { runtime: 'automatic' } }).code };
  },
});
const { RunTimeline, CandidateCheck } = await import('../web/src/RunTimeline.tsx');

const phases: Record<RunPhase, string> = {
  working: 'Working on it', review: 'Ready for you to check', applying: 'Using your changes', done: 'Saved',
  failed: 'Did not work', cancelled: 'You stopped it', interrupted: 'Cut off', rejected: 'You said no',
};

test('every phase has plain words, and a strange one does not crash', () => {
  for (const [status, words] of Object.entries(phases)) assert.equal(statusWords(status), words);
  for (const status of ['', 'paused', 'toString', '__proto__']) assert.equal(statusWords(status), 'Unknown');
});

test('every event in words', () => {
  assert.deepEqual(describeRunEvent({ type: 'status', text: 'Writing the game...' }), { what: 'Writing the game...', more: [] });
  assert.deepEqual(describeRunEvent({ type: 'say', text: 'As you wish' }), { what: 'As you wish', more: [] });
  assert.deepEqual(describeRunEvent({ type: 'route', route: 'classify', model: 'some-model' }), { what: 'Started', more: [] });
  assert.deepEqual(describeRunEvent({ type: 'route', route: 'instant' }), { what: 'Started', more: [] });
  assert.equal(technicalEvent({ type: 'route', route: 'instant' }), 'Route: instant');
  assert.equal(technicalEvent({ type: 'route', route: 'classify', model: 'some-model' }), 'Route: classify · some-model');
  assert.deepEqual(describeRunEvent({ type: 'test', ok: true, errors: [] }), { what: 'Tested it: works', more: [] });
  assert.deepEqual(describeRunEvent({ type: 'test', ok: false, errors: ['one', 'two', 'three'] }), { what: 'Tested it: found a problem', said: 'one', more: ['two', 'three'] });
  assert.deepEqual(describeRunEvent({ type: 'test', ok: false, errors: [] }), { what: 'Tested it: found a problem', said: undefined, more: [] });
  assert.deepEqual(describeRunEvent({ type: 'done', version: 4, summary: 'Added snow' }), { what: 'Saved as version 4', said: 'Added snow', more: [] });
  assert.deepEqual(describeRunEvent({ type: 'done', summary: 'Added snow' }), { what: 'Saved', said: 'Added snow', more: [] });
  assert.deepEqual(describeRunEvent({ type: 'review', summary: 'Added snow' }), { what: 'Ready for you to check', said: 'Added snow', more: [] });
  assert.deepEqual(describeRunEvent({ type: 'error', message: 'The genie took too long' }), { what: 'The genie took too long', more: [] });
  assert.equal(describeRunEvent({ type: 'later' } as unknown as RunEvent).what, 'Unknown');
});

test('the server\'s own lines are said plainly, and are still the lines the server writes', () => {
  const server = ['wish.ts', 'wish-run-log.ts'].map((f) => readFileSync(path.join(import.meta.dirname, '..', 'server', f), 'utf8')).join('\n');
  for (const [line, plain] of Object.entries(SERVER_WORDS)) {
    assert.ok(server.includes(`'${line}'`), line);
    assert.doesNotMatch(plain, /candidate|\bbase\b|payload|route|legacy|prompt|\brun\b/i);
    assert.equal(serverWords(line), plain);
  }
});

test('time used is rounded and never below zero', () => {
  assert.deepEqual([-5, 0, 59, 60, 180, 3599, NaN].map(timeWords),
    ['under a minute', 'under a minute', 'under a minute', 'about 1 minute', 'about 3 minutes', 'about 60 minutes', 'under a minute']);
  assert.equal(secondsUsed(1000, 60_400), 59);
  assert.equal(secondsUsed(5000, 1000), 0);
});

const events = (...list: RunEvent[]): RunReceipt['events'] => list.map((event, i) => ({ seq: i + 1, at: 1000 + i, event }));
const fixed = events(
  { type: 'route', route: 'classify', model: 'router-model' }, { type: 'route', route: 'patch', model: 'maker-model' },
  { type: 'test', ok: false, errors: ['first problem', 'second problem'] }, { type: 'status', text: 'Fixing it' },
  { type: 'test', ok: true, errors: [] }, { type: 'done', version: 3, summary: 'Added snow' },
);

test('a wish that was fixed after a failed test reads in that order, and started once', () => {
  assert.deepEqual(plainSteps(fixed).map((e) => describeRunEvent(e.event).what),
    ['Started', 'Tested it: found a problem', 'Fixing it', 'Tested it: works', 'Saved as version 3']);
});

const receipt = (status: RunPhase, prompt: string, more: Partial<RunReceipt> = {}): RunReceipt => ({
  id: `id-${status}`, gameId: 'g', base: 2, prompt, constraints: '', context: [], review: false, status,
  started: 1000, updated: 181_000, events: [], ...more,
});
const draw = (receipts: RunReceipt[]) => renderToStaticMarkup(createElement(RunTimeline, {
  gameId: 'g', draft: 3, run: { running: false, status: '', finished: 0, receipts, items: [{ key: 1, kind: 'route', text: 'patch · maker-model' }] }, onRetry: () => {},
}));
/** The words on screen while the technical details stay closed. */
const shown = (html: string) => html.split('<details class="creator-technical">')[0]!.replace(/<[^>]*>/g, ' ');

test('the panel keeps the technical words for the technical details', () => {
  const long = `${'make it snow '.repeat(10)}please`;
  const html = draw([
    receipt('done', long, { version: 3, events: fixed.map((e) => ({ ...e, at: e.at + 180_000 })) }),
    receipt('failed', 'a moat', { events: events({ type: 'error', message: 'The genie took too long' }) }),
    receipt('interrupted', 'a tower', { events: events({ type: 'error', message: Object.keys(SERVER_WORDS)[2]! }) }),
    receipt('review', 'a bridge', { events: events({ type: 'review', summary: 'Added a bridge' }) }),
    receipt('working', 'a dragon'),
  ]);
  const text = shown(html);
  assert.doesNotMatch(text, /candidate|\bbase\b|payload|route|legacy|prompt|\brun\b|classify|maker-model/i);
  for (const words of ['Your wishes', long, 'took about 3 minutes', 'saved as version 3', 'Try this wish again', 'See what changes', 'No thanks', 'Stop this wish', 'second problem']) {
    assert.ok(text.includes(words), words);
  }
  for (const words of ['id-done', 'base v2', '180 s', 'Route: patch · maker-model', 'patch · maker-model', 'wish board']) assert.ok(html.includes(words), words);
  assert.ok(draw([]).includes('No wishes yet. Type one in the wish box to start.'));
});

test('the time shown is the work, not the wait for a yes or a restart', () => {
  const at = (event: RunEvent, seconds: number) => ({ seq: seconds, at: 1000 + seconds * 1000, event });
  const asked = at({ type: 'review', summary: 's' }, 120), later = at({ type: 'done', summary: 's' }, 7200);
  const cut = at({ type: 'error', message: 'restarted' }, 7200);
  assert.equal(workSeconds(receipt('done', 'w', { events: [asked, later], updated: later.at })), 120);
  assert.equal(workSeconds(receipt('rejected', 'w', { events: [asked, later], updated: later.at })), 120);
  assert.equal(workSeconds(receipt('interrupted', 'w', { events: [asked, cut], updated: cut.at })), 120);
  assert.equal(workSeconds(receipt('interrupted', 'w', { events: [cut], updated: cut.at })), undefined);
  assert.equal(workSeconds(receipt('failed', 'w', { events: [at({ type: 'error', message: 'no' }, 59)] })), 59);
  assert.equal(workSeconds(receipt('working', 'w')), undefined);
  assert.equal(workSeconds(receipt('done', 'w')), 180);
});

test('checking changes: what they do comes first, the code is closed, and old changes cannot be used', () => {
  const check = (draft: number) => renderToStaticMarkup(createElement(CandidateCheck, {
    candidate: { id: 'x', base: 2, before: 'a\nb', after: 'a\nc', summary: 'Added a bridge', tweaks: { speed: 2 } },
    draft, busy: '', running: false, onUse: () => {}, onRefuse: () => {}, onLater: () => {}, onRetry: () => {},
  }));
  const same = check(2);
  assert.ok(same.indexOf('Added a bridge') < same.indexOf('Use these changes'));
  assert.ok(same.indexOf('Use these changes') < same.indexOf('<details><summary>Show the code'));
  assert.doesNotMatch(same, /disabled|Try this wish again|candidate [a-z]|payload/);
  const moved = check(3);
  assert.match(moved, /Your game changed after this wish started/);
  assert.match(moved, /class="primary" disabled=""[^>]*>Use these changes/);
  assert.ok(moved.includes('Try this wish again'));
});
