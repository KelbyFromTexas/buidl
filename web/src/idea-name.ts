// A name for a game, taken from the words that describe it. Nothing is asked of a model, and there is no DOM in here.
import { launchIdeas } from './creator-state.ts';

const LONGEST = 40;   // characters as people count them
const MOST_UNITS = 60; // and no more than the name box takes, however wide those characters are

/** How people begin a request. Taken off one at a time until none is left. */
const OPENING = /^(?:please|pls|can you|could you|let['’]?s|(?:i|we|me and my friends|my friends and i)(?: want| would like|['’]d like)(?: you)?(?: to)?|(?:fun|multiplayer|3d|2d|simple|online|cool|little|small|new|awesome|casual|browser|co-?op|cooperative),?(?: (?:and )?(?:fun|multiplayer|3d|2d|simple|online|cool|little|small|new|awesome|casual|browser|co-?op|cooperative),?)* game(?: (?:where|about|in which|with|called|named)| ?:|(?=[\s.!?]*$))|something(?= (?:where|about|in which) )|(?:where|about|in which)(?= (?:you|we|me|my|players|the player|everyone) )|(?:create|build|make|design|generate)(?: (?:me|us))?|give (?:me|us)|(?:a |an )?game(?: (?:where|about|in which|with|called|named)| ?:)|an?|the|game(?=[\s.!?]*$))(?=[\s,:;]|[.!?]*$)/iu;
const SMALL = new Set(['a', 'an', 'the', 'with', 'and', 'or', 'but', 'of', 'in', 'on', 'at', 'to', 'for', 'by', 'from', 'into', 'as', 'where', 'that', 'which', 'who', 'is', 'are', 'their', 'its']);
/** Who plays. Taken off only when what they do, or what they are, comes after. */
const PLAYERS = /^(?:me and (?:my |some )?(?:friends?|mates)|my (?:friends?|mates) and (?:i|me)|you and (?:(?:your|my) )?(?:friends?|mates)|you and i|(?:one|two|three|four|2|3|4) players|the players?|players|everyone|everybody|we['’]re|you['’]re|we|you)(?= )/iu;
const LINKING = /^(?: (?:all|both|each|together|also|can|could|will|would|should|must|have to|has to|need to|needs to|get to|gets to|got to|try to|tries to|are trying to|are going to|is going to|are|is|get|where|in which|work together to|team up to|play as)(?![\p{L}\p{N}'’]))*/iu;
/** After a group of players, these say the words were not about players at all: "You and Me", "Players of Fortune". */
const NO_ACTIVITY = /^(?:and|or|of|vs|versus|were|was|not|never|don['’]t|can['’]t|won['’]t|want|would like|only|alone|in|on|at|with|without|from|to|for|by|&)(?![\p{L}\p{N}])/iu;
/** A name the person gave: after "game called", or "call it" where a sentence starts or after "and", or in quotes where the name goes. */
const NAMING = /(?:\b(?:game|platformer|shooter|racer|rpg|simulator|tycoon|clicker),? (?:called|named|titled)|(?:^|[.!?…,;:] ?|\band )(?:please )?(?:call|name) it|^ ?(?:called|named|titled))(?![\p{L}\p{N}]) ?:? ?/imu;
const QUOTED = /^(?:["“„«「『]([^"“”„«»「」『』\n]{1,100})["”“»」』]|(?<![\p{L}\p{N}])['‘]((?:[^'‘’\n]|['’](?=\p{L})){1,100})['’](?![\p{L}\p{N}]))/u;
const NAME_ENDS = / (?:where|with|about|that|which|who|when|while|before|until|so that|and then|but|in which|featuring|for (?:me|us|my|two|2)|and (?:you|we))(?![\p{L}\p{N}])|[.!?…,;:()\[\]。！？、，]| [-–—] /u;
/** Where a long sentence can stop and still read whole. */
const CLAUSE = / (?:before|until|while|when|so that|and then|but|which|who|that)(?= )|[,;:，、]/giu;
const HELPERS = new Set(['my', 'your', 'our', 'his', 'her', 'can', 'must', 'will', 'should', 'could', 'would', 'have', 'has', 'need', 'needs']);
const ALSO_NOUNS = new Set(['can', 'will']); // "a tin can": left alone unless something shows it is the verb
const LEFT_BY_A_CUT = new Set(['before', 'until', 'while', 'when', 'so', 'then', 'if', 'each', 'every', 'they', 'we', 'you', 'i', 'get', 'gets', 'be', 'am', 'was', 'were', 'through', 'over', 'under', 'between', 'across', 'around', 'near', 'past', 'toward', 'towards', 'onto', 'inside', 'against', 'without', 'about', 'like', 'than']);
const ARTICLE = /^(?:an?|the)(?= )/iu;
const JUNK_AT_START = /^[^\p{L}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator}]+/u;
const JUNK_AT_END = /[\s,.:;!?。！？、，…\-–—(\[{/&+]+$/u;

const characters = (s: string) => Array.from(new Intl.Segmenter().segment(s), (c) => c.segment);
const fits = (s: string) => s.length <= MOST_UNITS && characters(s).length <= LONGEST;

// quotes go, but not the apostrophe inside a word
const unquote = (s: string) => s.replace(/["“”„«»‹›`「」『』]|(?<![\p{L}\p{N}])['‘’]|['‘’](?![\p{L}\p{N}])/gu, '').replace(/\s+/gu, ' ').trim();

/** A few words that all start with a capital are a title somebody chose: "We Are Bees". */
function isTitle(s: string): boolean {
  if (s.length > MOST_UNITS) return false;
  const words = s.split(' ');
  return words.length <= 4 && words.every((w) => SMALL.has(w.toLowerCase()) || !/^\p{Ll}/u.test(w));
}

/** What is left without the players in front, or null when the words should stay. */
function withoutPlayers(s: string): string | null {
  const who = PLAYERS.exec(s)?.[0];
  if (!who) return null;
  const after = s.slice(who.length);
  const rest = after.slice(LINKING.exec(after)![0].length).replace(JUNK_AT_START, '');
  return /\p{L}{3}/u.test(rest) && !NO_ACTIVITY.test(rest) ? rest : null;
}

function tidy(sentence: string): string {
  const whole = sentence.replace(/\s+/gu, ' ').trim();
  let s = whole.replace(JUNK_AT_START, '');
  let players = false; // once they are gone, "build" is what they do, not what is being asked
  for (;;) {
    const rest: string | null = s === whole && isTitle(s) ? null : withoutPlayers(s);
    const asking = players ? ARTICLE : OPENING;
    if (rest !== null) { s = rest; players = true; }
    else if (asking.test(s)) s = s.replace(asking, '').replace(JUNK_AT_START, '');
    else break;
  }
  return unquote(s);
}

const readable = (s: string) => (s.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 3;

/** The name in "a game called X", "call it X" or 'a game "X"', or nothing. */
function givenName(plain: string): string {
  const text = plain.replace(/[^\S\n]+/gu, ' ').trim();
  const naming = NAMING.exec(text);
  let at = naming ? text.slice(naming.index + naming[0].length) : '';
  if (!naming) {
    // quotes at the start with more after them, or straight after "game"
    const lead = /^(?:(?:please )?(?:create|build|make|design)(?: me| us)? )?(?:(?:a |an )?game,? )?/iu.exec(text)![0];
    const quoted = QUOTED.exec(text.slice(lead.length));
    if (!quoted || (!/game,? $/iu.test(lead) && !readable(text.slice(lead.length + quoted[0].length)))) return '';
    at = quoted[0];
  }
  const quoted = QUOTED.exec(at);
  let name = quoted ? quoted[1] ?? quoted[2]! : at.split('\n')[0]!;
  if (!quoted) {
    // in a title "With" stays; a lower-case "with" begins the description
    const end = NAME_ENDS.exec(/\p{Ll}/u.test(name) ? name : name.toLowerCase());
    if (end) name = name.slice(0, end.index);
  }
  name = unquote(name);
  return readable(name) ? name : '';
}

/** The longest start that fits and stops before a new clause, with at least two words that mean something. */
function atClause(s: string): string {
  let best = '';
  for (const stop of s.matchAll(CLAUSE)) {
    const head = s.slice(0, stop.index);
    if (!fits(head)) break;
    if (head.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w) && !SMALL.has(w.toLowerCase()) && !HELPERS.has(w.toLowerCase())).length >= 2) best = head;
  }
  return best;
}

/** Whole words while they fit; a single word that is too long is cut between characters. */
function shorten(s: string): string {
  if (fits(s)) return s;
  const clause = atClause(s);
  if (clause) return clause;
  let out = '';
  for (const word of s.split(' ')) {
    const more = out ? `${out} ${word}` : word;
    if (!fits(more)) break;
    out = more;
  }
  if (out) return out;
  for (const c of characters(s)) {
    if (!fits(out + c)) break;
    out += c;
  }
  return out;
}

export function nameFromIdea(text: string): string {
  const idea = launchIdeas.find((i) => i.text === text.trim());
  if (idea) return idea.title;
  const plain = text
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>"]+|\b[\w-]+\.(?:com|net|org|io|gg|xyz|app|dev)\b(?:\/[^\s<>"]*)?/giu, ' ')
    .replace(/<\/?[a-z!][^<>]*>/giu, ' ')
    .replace(/[<>]/g, ' ')
    // control characters and the marks that turn text around; line breaks stay, to end the first line
    .replace(/(?![\r\n])[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, ' ');
  // the first sentence or line that says something
  const said = givenName(plain) || (plain.split(/[\r\n\u2028\u2029]+|[.!?…]+(?=\s|$)|[。！？]+/u).map(tidy).find(readable) ?? '');
  const short = shorten(said);
  const words = short.replace(JUNK_AT_END, '').split(' ');
  // never end on a word that wants another after it; a capital says a whole title means it ("Tin Can")
  const cut = short !== said;
  const dangling = (word: string, before = '') => {
    const w = word.toLowerCase();
    if (SMALL.has(w) || (cut && (HELPERS.has(w) || LEFT_BY_A_CUT.has(w)))) return true;
    return w === word && HELPERS.has(w) && (!ALSO_NOUNS.has(w) || /^(?:you|we|they|players|everyone)$/iu.test(before));
  };
  while (words.length && dangling(words.at(-1)!, words.at(-2))) words.pop();
  const name = words.join(' ').replace(JUNK_AT_END, '');
  if (!readable(name) || /^(?:you|we|players?|everyone)$/u.test(name)) return 'My game';
  const [first = '', ...rest] = characters(name);
  return first.toUpperCase() + rest.join('');
}
