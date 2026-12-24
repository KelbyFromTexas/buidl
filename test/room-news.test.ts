// The "joined" and "left" messages over a published game.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanName, roomNews } from '../web/src/room-news.ts';

/** Runs the clock and lists each message as it appears. */
function watch(news: ReturnType<typeof roomNews>, from: number, to: number): string[] {
  const said: string[] = [];
  let last = news.tick(from);
  if (last) said.push(last);
  for (let now = from + 200; now <= to; now += 200) {
    const text = news.tick(now);
    if (text && text !== last) said.push(text);
    last = text;
  }
  return said;
}
const raven = { id: 'a', name: 'Brass Raven 39' };
function room(players: object[] = []) {
  const news = roomNews();
  news.welcome('me', players);
  return news;
}

test('people already there are silent, and so are you', () => {
  const news = room([raven, { id: 'b', name: 'Amber Fox 12' }]);
  news.join({ id: 'me', name: 'Me' }, 0);
  news.join(raven, 0);
  news.leave('me', 0);
  news.leave('stranger', 0);
  assert.deepEqual(watch(news, 0, 20_000), []);
});

test('joining and leaving are told, one message at a time for a few seconds', () => {
  const news = room();
  news.join(raven, 0);
  assert.deepEqual(watch(news, 0, 600), ['Brass Raven 39 joined']);
  assert.equal(news.tick(3000), 'Brass Raven 39 joined');
  assert.equal(news.tick(4000), '');
  news.leave('a', 10_000);
  assert.equal(news.tick(14_800), '', 'a leave is held first');
  assert.deepEqual(watch(news, 15_000, 16_000), ['Brass Raven 39 left']);
  assert.equal(news.tick(19_000), '');
});

test('leaving and returning within five seconds is silent', () => {
  const news = room([raven]);
  news.leave('a', 0);
  news.join(raven, 4800);
  assert.deepEqual(watch(news, 4800, 20_000), []);
});

test('five at once are told as one, and a crowd never queues up', () => {
  const news = room();
  for (let i = 0; i < 5; i++) news.join({ id: `p${i}`, name: `P${i}` }, i * 10);
  assert.deepEqual(watch(news, 0, 10_000), ['5 players joined']);
  news.join({ id: 'first', name: 'First' }, 20_000);
  news.tick(20_400);
  for (let i = 0; i < 40; i++) news.join({ id: `q${i}`, name: `Q${i}` }, 20_500 + i);
  for (let i = 0; i < 5; i++) news.leave(`p${i}`, 20_600);
  assert.deepEqual(watch(news, 20_600, 60_000), ['First joined', '40 players joined', '5 players left']);
});

test('your own reconnect is silent, and your old place is not somebody leaving', () => {
  const news = room([raven]);
  news.join({ id: 'b', name: 'Amber Fox 12' }, 0);
  news.leave('a', 0);
  news.hush();
  news.welcome('me2', [{ id: 'me', name: 'Me' }, raven, { id: 'c', name: 'Dusk Ibex 77' }]);
  news.leave('me', 100);
  assert.deepEqual(watch(news, 100, 20_000), []);
});

test('a hidden page keeps nothing to say later', () => {
  const news = room([raven]);
  news.join({ id: 'b', name: 'B' }, 0, true);
  news.leave('a', 0, true);
  assert.deepEqual(watch(news, 0, 20_000), []);
  news.join({ id: 'c', name: 'C' }, 30_000);
  news.leave('b', 30_000);
  news.hush();
  assert.deepEqual(watch(news, 30_000, 50_000), []);
});

test('names from other people are cleaned and shortened', () => {
  assert.equal(cleanName('\u202eevil\u202c\u0000 \n name\u200f'), 'evil name');
  assert.equal(cleanName('x'.repeat(40)), 'x'.repeat(24));
  assert.equal(cleanName('🦊'.repeat(30)), '🦊'.repeat(24));
  for (const empty of ['', '  ', '\u2067\u2069', undefined, 7, {}]) assert.equal(cleanName(empty), 'Guest');
  const news = room();
  news.join({ id: 'z', name: `\u202e${'y'.repeat(30)}` }, 0);
  assert.deepEqual(watch(news, 0, 1000), [`${'y'.repeat(24)} joined`]);
});

test('nothing is said after leaving', () => {
  const news = room([raven]);
  news.join({ id: 'b', name: 'B' }, 0);
  news.leave('a', 0);
  news.clear();
  assert.deepEqual(watch(news, 0, 20_000), []);
});
