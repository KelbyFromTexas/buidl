// What the release panel and the share link say. Plain facts only, and no imports, so it can be tested.

export const NAME_MAX = 80; // as the server cuts them
export const BLURB_MAX = 200;
export const GO_BACK = 'To go back, restore an older version in History and publish it.';
export const PLAYERS_KEEP = 'People already playing finish on the version they started. New players get the new one.';
export const NAME_NEEDED = 'Give your game a name first.';

type Checked = { revision: number; digest: string; receipts: { version: number; digest: string; status: 'passed' | 'failed' | 'skipped' }[] };

/** Only a test of exactly this draft counts: an older version, or older code, says nothing about it. */
export function testedWords(summary: Checked | null, draft: number, unavailable = false): string {
  if (!summary) return unavailable ? 'Could not check' : 'Checking…';
  const exact = summary.revision === draft ? summary.receipts.filter((r) => r.version === draft && r.digest === summary.digest) : [];
  if (exact.some((r) => r.status === 'failed')) return 'The last test found a problem';
  return exact.length && exact.every((r) => r.status === 'passed') ? 'Yes, it passed' : 'Not yet. It is tested when you publish';
}

/** Why the publish button cannot be pressed. */
export function blockerWords(owner: boolean, draftOnScreen: boolean): string[] {
  return [
    ...(owner ? [] : ['Only the owner can publish this game']),
    ...(draftOnScreen ? [] : ['The newest version is still loading']),
  ];
}

/** Who sees what until the next publish. Nothing to say when players already get the newest. */
export function unpublishedWords(live: number | null, draft: number): string {
  if (live === null) return 'Until you publish, only you and your builders can open this game.';
  return live === draft ? '' : `Until you publish, players still get v${live}.`;
}

export const playingWords = (online: number) => `${online} playing now`;

export const FIX_LABEL = 'Get a fix ready';
export const FIX_HELP = 'Fills in the wish box. You press the button to send it.';
/** What the phone test is, and is not. */
export const NOT_A_PHONE = 'A small screen with emulated touch, not a real phone. It cannot show that every phone will work.';
export const TEST_NAMES = { solo: 'one-player test', duo: 'two-player test', mobile: 'phone test' } as const;

/** One line of "Test my game". */
export type Outcome = { state: 'waiting' | 'testing' | 'works' } | { state: 'problem' | 'untested'; why: string };
export function outcomeWords(o: Outcome): string {
  if (o.state === 'problem') return `Found a problem: ${o.why}`;
  if (o.state === 'untested') return `Could not test: ${o.why}`;
  return o.state === 'works' ? 'Works' : o.state === 'testing' ? 'Testing...' : 'Waiting';
}

export function totalWords(lines: Outcome[], version: number, done: boolean, stopped: boolean): string {
  const count = (state: Outcome['state']) => lines.filter((l) => l.state === state).length;
  const works = count('works'), problems = count('problem'), untested = count('untested');
  if (!done) return `Testing v${version}: ${works + problems + untested} of ${lines.length} done. Keep this panel open.`;
  if (works === lines.length) return `All ${lines.length} tests of v${version} work.`;
  const parts = [
    works ? `${works} ${works === 1 ? 'works' : 'work'}` : '',
    problems ? `${problems} found a problem` : '',
    untested ? `${untested} could not be tested` : '',
  ].filter(Boolean).join(', ');
  return `${stopped ? 'Stopped. The running test was cancelled and no more were started. ' : ''}v${version}: ${parts}.`;
}

/** What to add under the phone line, out of the tester's line about phone controls: the keys with no button, or that
 * touch pressed nothing at all. Empty otherwise. */
export function phoneKeyNote(detail: string): string {
  const keys = /^Th(?:is key has|ese keys have) no button on a phone: (.+?)\. Add /.exec(detail)?.[1];
  if (keys) return `These keys have no button on a phone: ${keys}.`;
  return detail.startsWith('No stick or on-screen button was pressed') ? detail : '';
}

export function notPassedWords(test: string, status: 'passed' | 'failed' | 'skipped', version: number): string {
  return `The ${test} of v${version} ${status === 'failed' ? 'found a problem' : 'could not run'}.`;
}

/** Why a publish stopped at its test. `canAsk`: this person can have the genie fix it. */
export function testFailedWords(status: 'failed' | 'skipped', errors: string[], canAsk: boolean, test = 'test'): string {
  const said = errors.map((e) => e.trim()).filter(Boolean);
  const reasons = (said.length ? said : ['no details']).map((e) => /[.!?…]$/.test(e) ? e : `${e}.`).join(' ');
  if (status !== 'failed') return `Not published. The ${test} could not run: ${reasons} Try again in a moment.`;
  return `Not published. The ${test} found a problem: ${reasons} ${canAsk ? `Press ${FIX_LABEL}, send the wish` : 'Fix it'}, then publish again.`;
}

/** As the server cleans a name, so that one it would throw away counts as empty here too. */
const clean = (s: string, max: number) => s.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, max).trim();

/** What to save before the first publish: only what was changed, or null when nothing was. */
export function changedDetails(game: { title: string; blurb?: string }, name: string, blurb: string): { title?: string; blurb?: string } | null {
  const title = clean(name, NAME_MAX), about = clean(blurb, BLURB_MAX);
  const changed = {
    ...(title && title !== game.title ? { title } : {}),
    ...(about !== (game.blurb ?? '') ? { blurb: about } : {}),
  };
  return Object.keys(changed).length ? changed : null;
}

export const nameMissing = (name: string) => !clean(name, NAME_MAX);

export const copyHelp = (touch: boolean, what = 'link') => touch ? `Hold the ${what} to copy` : 'Press Ctrl+C to copy';
