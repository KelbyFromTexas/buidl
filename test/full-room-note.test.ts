// What a player in a full room is told: the words on their own, the buttons in a row under them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'rolldown/utils';

// Node strips types but cannot read JSX, so the note's file is translated as it loads.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const source = readFileSync(new URL(url), 'utf8');
    return { format: 'module', shortCircuit: true, source: transformSync(new URL(url).pathname, source, { lang: 'tsx', jsx: { runtime: 'automatic' } }).code };
  },
});
const { FullNote } = await import('../web/src/FullWait.tsx');

const WAITING = 'This room is full. We will let you in as soon as a place is free.';
const OLD = 'You were just here: your old place frees up in about half a minute.';
type Props = Parameters<typeof FullNote>[0];
const render = (props: Omit<Props, 'onNow'>) => renderToStaticMarkup(createElement(FullNote, { onNow() {}, ...props }));
// the live region is the first element, and holds no element of its own
const words = (html: string) => {
  const found = /^<div(?: class="room-full__text")? role="status">([^<]*(?:<!-- -->[^<]*)*)<\/div>/.exec(html);
  assert.ok(found, 'the words are alone in the status element: ' + html);
  return found[1].replaceAll('<!-- -->', '');
};

test('the words stand alone for every view, and the old place is only for someone who had one', () => {
  for (const view of ['new', 'waiting', 'stopped'] as const) for (const watch of [false, true]) for (const hadPlace of [false, true]) {
    const html = render({ view, watch, hadPlace });
    const main = view === 'stopped' ? 'Still full.' : WAITING;
    assert.equal(words(html), view === 'new' && hadPlace && !watch ? `${main} ${OLD}` : main);
    assert.equal(html.match(/role="status"/g)?.length, 1);
    assert.match(html, view === 'stopped' ? /<div class="room-full__actions"><button>Try again<\/button><\/div>/ : /<div class="room-full__actions"><button>Try now<\/button><\/div>/);
    assert.doesNotMatch(html, /friend/);
  }
  assert.doesNotMatch(render({ view: 'new' }), /old place/);
});

test('an invited player gets another room in the same row, with what it costs tied to the button', () => {
  const html = render({ view: 'new', onElsewhere() {}, children: createElement('a', { className: 'button', href: '/p/x' }, 'Play in a public room') });
  const found = /<div class="room-full__actions"><button>Try now<\/button><button aria-describedby="([^"]+)">Play in another room<\/button><a class="button" href="\/p\/x">Play in a public room<\/a><\/div><p class="room-full__note" id="([^"]+)">Another room means playing without your friend\.<\/p>$/.exec(html);
  assert.ok(found, html);
  assert.equal(found[1], found[2]);
  assert.equal(words(html), WAITING);
});

test('other connection messages keep the same live region, with no row of buttons', () => {
  const html = render({ view: null, otherwise: 'Connecting to room…', onElsewhere() {} });
  assert.equal(html, '<div role="status">Connecting to room…</div>');
});
