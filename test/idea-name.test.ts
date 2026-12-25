import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchIdeas } from '../web/src/creator-state.ts';
import { nameFromIdea } from '../web/src/idea-name.ts';

const count = (s: string) => Array.from(new Intl.Segmenter().segment(s)).length;

test('an example idea keeps its own title', () => {
  assert.equal(launchIdeas.length, 4);
  for (const idea of launchIdeas) assert.equal(nameFromIdea(idea.text), idea.title);
});

test('the name is the first sentence or line, without the asking', () => {
  assert.equal(nameFromIdea('Create a game where frogs light lanterns on a pond. They hop from leaf to leaf.'), 'Frogs light lanterns on a pond');
  assert.equal(nameFromIdea('CREATE A GAME WHERE FROGS LIGHT LANTERNS'), 'FROGS LIGHT LANTERNS');
  assert.equal(nameFromIdea('Please can you make me a game about sheep'), 'Sheep');
  assert.equal(nameFromIdea('I want to build a castle defence\nwith slow dragons'), 'Castle defence');
  assert.equal(nameFromIdea('Make a game. Penguins race down a hill!'), 'Penguins race down a hill');
  assert.equal(nameFromIdea("“The frog's picnic”"), "Frog's picnic");
  assert.equal(nameFromIdea('a lighthouse in a storm'), 'Lighthouse in a storm');
  assert.equal(nameFromIdea('Theatre of angry geese'), 'Theatre of angry geese');
  assert.equal(nameFromIdea('I want you to make a game about cats'), 'Cats');
  assert.equal(nameFromIdea('Me and my shadow'), 'Me and my shadow');
  assert.equal(nameFromIdea('A game called Dragon Run'), 'Dragon Run');
  assert.equal(nameFromIdea('Build a game: frogs'), 'Frogs');
  assert.equal(nameFromIdea('Give me a game with boats'), 'Boats');
});

test('a long name is cut between words and between whole characters', () => {
  const long = nameFromIdea('A race across the frozen northern lake with the reindeer and their friends');
  assert.equal(long, 'Race across the frozen northern lake');
  assert.ok(count(long) <= 40);
  assert.equal(nameFromIdea(`${'a'.repeat(39)}🐸🐸`), `A${'a'.repeat(38)}🐸`);
  const family = '👨‍👩‍👧‍👦';
  const crowd = nameFromIdea(`Fun ${family.repeat(30)}`);
  assert.equal(crowd, 'Fun', 'a word that does not fit is left out');
  const word = nameFromIdea(`abc${family.repeat(30)}`);
  assert.ok(word.length <= 60 && count(word) <= 40 && word.endsWith(family), 'no character is split');
  const single = nameFromIdea('z'.repeat(2000));
  assert.equal(single, `Z${'z'.repeat(39)}`);
});

test('other alphabets stay as they are', () => {
  assert.equal(nameFromIdea('лягушки зажигают фонари на пруду. Они прыгают.'), 'Лягушки зажигают фонари на пруду');
  assert.equal(nameFromIdea('青蛙在池塘上点灯笼。它们跳来跳去。'), '青蛙在池塘上点灯笼');
});

test('links, markup and empty words give a plain name', () => {
  assert.equal(nameFromIdea('https://example.com/a.b?c=1'), 'My game');
  assert.equal(nameFromIdea('www.example.org'), 'My game');
  assert.equal(nameFromIdea('Dragon race like https://example.com/dragons'), 'Dragon race like');
  const markup = nameFromIdea('<b>Dragon</b> race <img src=x onerror="go()"> >> now\u0007\u202e');
  assert.equal(markup, 'Dragon race now');
  for (const nothing of ['', '   \n ', 'Please create a game', 'make a game where', 'I want a', '!!! ??', '🐸🐸🐸', 'ok']) assert.equal(nameFromIdea(nothing), 'My game', JSON.stringify(nothing));
});

const SHEEP = 'I want you to make a game where me and my friends herd sheep into a glowing pen before nightfall';
const TABLE: [string, string][] = [
  [SHEEP, 'Herd sheep into a glowing pen'],
  ['a game where you are a cat who runs a bakery', 'Cat who runs a bakery'],
  ['My friends and I want a game where we escape a haunted library', 'Escape a haunted library'],
  ['where we can deliver pizza by catapult', 'Deliver pizza by catapult'],
  ['Players can trade fish at a floating market while storms roll in from the west', 'Trade fish at a floating market'],
  ['You and your friends have to keep a campfire burning until sunrise', 'Keep a campfire burning until sunrise'],
  ['two players sword fight on a rope bridge', 'Sword fight on a rope bridge'],
  ['Everyone tries to catch the golden chicken', 'Catch the golden chicken'],
  ['the player must climb a giant beanstalk', 'Climb a giant beanstalk'],
  ['you play as a grumpy wizard sorting potions', 'Grumpy wizard sorting potions'],
  ['We are going to race snails', 'Race snails'],
  ["we're penguins sliding down a glacier", 'Penguins sliding down a glacier'],
  ['a simple online game where we build a tower', 'Build a tower'],
  ['Make something where we paint a mural together', 'Paint a mural together'],
  ['I would like a game in which you guard a museum at night with a torch and your wits', 'Guard a museum at night with a torch'],
  ['a racing game called Dragon Run where you dodge rocks', 'Dragon Run'],
  ['Make a game called "Moon Soup" about ladles', 'Moon Soup'],
  ['Make "Moon Soup", a game about ladles', 'Moon Soup'],
  ['Build me a game. Call it Tin Can Alley.', 'Tin Can Alley'],
  ['A platformer named The Last Stand with lava', 'The Last Stand'],
  ['A game called Cat With A Hat', 'Cat With A Hat'],
  ['a game where you find a dog called Max', 'Find a dog called Max'],
  ['a game where you call it quits', 'Call it quits'],
  ['A game about bees, call it Hive Mind', 'Hive Mind'],
  ['Make a racing game and call it Zoom', 'Zoom'],
  ['a fun multiplayer game about cats', 'Cats'],
  ['Make a 3D game about submarines', 'Submarines'],
  ['a cool little co-op game about moving a piano', 'Moving a piano'],
  ['Collect shiny acorns so that your squirrel family can survive the long winter', 'Collect shiny acorns'],
  ['Drive an ice cream truck through a volcano but the ice cream keeps melting', 'Drive an ice cream truck'],
  ['Me and my shadow', 'Me and my shadow'],
  ['You and Me', 'You and Me'],
  ['We Are Bees', 'We Are Bees'],
  ['WE ARE BEES', 'WE ARE BEES'],
  ['Players of Fortune', 'Players of Fortune'],
  ['a tin can', 'Tin can'],
  ['Thank you', 'Thank you'],
  ['a game where you can', 'My game'],
  ['we have to', 'My game'],
  ['Игра про кота', 'Игра про кота'],
  ['ゲームを作って', 'ゲームを作って'],
  ['asdf qwer zxcv', 'Asdf qwer zxcv'],
  ['?!?! ;;;; ----', 'My game'],
];

/** Titles somebody chose, which start with a word that is otherwise taken off. */
const KEPT_TITLES = ['You and Me', 'We Are Bees', 'WE ARE BEES'];

test('a description reads like a name', () => {
  assert.ok(TABLE.length >= 30);
  for (const [idea, name] of TABLE) {
    const got = nameFromIdea(idea);
    assert.equal(got, name, idea);
    assert.ok(got === 'My game' || (count(got) >= 3 && count(got) <= 40), got);
    assert.doesNotMatch(got, /^(?:me and my friends|players can)/i, got);
    if (!KEPT_TITLES.includes(got)) assert.doesNotMatch(got, /^(?:you|we) /i, got);
    if (got !== 'Tin can') assert.doesNotMatch(got, / (?:a|an|the|with|and|or|of|to|for|in|on|my|your|can|must)$/i, got);
  }
});

test('long repetitive input is quick', () => {
  for (const piece of ['you ', 'a ', 'fun ', 'me and my friends ', ', ', 'a-', 'who ', 'game called ', '"', '- ', 'we are ']) {
    const text = piece.repeat(Math.ceil(2000 / piece.length)).slice(0, 2000);
    const from = performance.now();
    nameFromIdea(text);
    assert.ok(performance.now() - from < 50, `${JSON.stringify(piece)} took ${performance.now() - from} ms`);
  }
});
