/** A bot plays the game for some seconds and looks at it: a picture of each moment, and what they show.
 * Everything found is advice. Nothing here can fail a game, and nothing here judges beauty. */
import type { GameplayCheck } from './gameplay-playtest.ts';
import { pngPixels } from './visual-review.ts';

type Text = [left: number, top: number, width: number, height: number, size: number, words: string];
export type Seen = { mode: string; walks: boolean; riding: boolean; frame: number; time: number; at: number[]; eye: number[]; ground: number;
  player: [whole: number, visible: number] | null; close: number; pose: [parts: number, sum: number]; texts: Text[] };
export type Moment = { name: string; picture: Buffer; seen: Seen; width: number; height: number;
  /** what was seen a little earlier in the same movement */ before?: Seen };
export type Playthrough = { moments: string[]; findings: GameplayCheck[]; sheet?: Buffer };

const nums = (x: unknown, n: number): x is number[] => Array.isArray(x) && x.length === n && x.every((v) => typeof v === 'number' && Number.isFinite(v));
/** The page belongs to the game: only numbers and short plain words come out of it. */
export function parseSeen(raw: unknown): Seen | null {
  if (typeof raw !== 'string' || raw.length > 12_000) return null;
  try {
    const s = JSON.parse(raw);
    if (!nums(s.at, 3) || !nums(s.eye, 3) || !nums(s.pose, 2) || !nums([s.frame, s.time, s.ground, s.close], 4) || (s.player !== null && !nums(s.player, 2)) || !Array.isArray(s.texts)) return null;
    const texts = s.texts.slice(0, 40).filter((t: unknown) => Array.isArray(t) && nums(t.slice(0, 5), 5) && typeof t[5] === 'string')
      .map((t: any) => [...t.slice(0, 5), t[5].replace(/[^\p{L}\p{N} .,:%/+-]/gu, '').slice(0, 30)] as Text);
    return { mode: String(s.mode).replace(/\W/g, '').slice(0, 20), walks: s.walks === true, riding: s.riding === true, frame: s.frame, time: s.time, at: s.at, eye: s.eye, ground: s.ground, player: s.player, close: s.close, pose: s.pose, texts };
  } catch { return null; }
}

/** Average brightness 0 to 255, and the share of places that differ from what is beside them. */
export function light(png: Buffer): { mean: number; detail: number; white: number } {
  const { width, height, data, channels } = pngPixels(png), W = 96, H = 54, l = new Float64Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (Math.floor((y + 0.5) * height / H) * width + Math.floor((x + 0.5) * width / W)) * channels;
    l[y * W + x] = 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
  }
  let sum = 0, edges = 0, white = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = l[y * W + x]!; sum += v; if (v > 250) white++;
    if ((x && Math.abs(v - l[y * W + x - 1]!) > 3) || (y && Math.abs(v - l[(y - 1) * W + x]!) > 3)) edges++;
  }
  return { mean: sum / l.length, detail: edges / l.length, white: white / l.length };
}
/** How much of two pictures of the same size differs, 0 to 1. */
export function changed(a: Buffer, b: Buffer): number {
  const x = pngPixels(a), y = pngPixels(b); if (x.width !== y.width || x.height !== y.height) return 1;
  let n = 0, all = 0;
  for (let i = 0; i < x.width * x.height; i += 37) { all++; const p = i * x.channels, q = i * y.channels; if (Math.abs(x.data[p]! - y.data[q]!) + Math.abs(x.data[p + 1]! - y.data[q + 1]!) + Math.abs(x.data[p + 2]! - y.data[q + 2]!) > 12) n++; }
  return n / all;
}

const flat = (a: Seen, b: Seen) => Math.hypot(a.at[0]! - b.at[0]!, a.at[2]! - b.at[2]!);
const list = (names: string[]) => names.map((n) => `"${n}"`).join(', ');

export function overlaps(texts: Text[], width: number, height: number): string[] {
  const said = new Set<string>();
  texts.forEach((a, i) => {
    const [x, y, w, h, , words] = a, inside = Math.max(0, Math.min(width, x + w) - Math.max(0, x)) * Math.max(0, Math.min(height, y + h) - Math.max(0, y));
    if (inside < w * h * 0.85) said.add(`"${words}" runs off the screen`);
    for (const b of texts.slice(i + 1)) {
      const shared = Math.max(0, Math.min(x + w, b[0] + b[2]) - Math.max(x, b[0])) * Math.max(0, Math.min(y + h, b[1] + b[3]) - Math.max(y, b[1]));
      if (shared > Math.min(w * h, b[2] * b[3]) * 0.25) said.add(`"${words}" and "${b[5]}" cover each other`);
    }
  });
  return [...said];
}

/** What the moments show, as lines like those of the other checks. */
export function judge(moments: Moment[]): GameplayCheck[] {
  const out: GameplayCheck[] = [], say = (name: string, bad: string, good: string) => out.push({ name, status: bad ? 'unverified' : 'passed', detail: bad || good });
  const wide = moments.filter((m) => m.width >= 600), walked = wide.filter((m) => m.before && m.seen.walks);
  if (!wide.length) return out;

  if (walked.length) {
    const far = Math.max(...walked.map((m) => flat(m.before!, m.seen)));
    say('Walking', far < 0.3 ? 'The bot held the walking keys in several directions and the player did not move. If the game waits for something first, say so on the screen; otherwise free the player at the start.' : '', `The player moved when the walking keys were held (${far.toFixed(1)} units).`);
    const strides = walked.filter((m) => flat(m.before!, m.seen) > 0.5 && m.seen.player && m.seen.player[0] > 60 && m.seen.pose[0] > 0);
    if (strides.length) say('Body in motion', strides.every((m) => m.seen.pose[1] === m.before!.pose[1]) ? 'The player slides: the body moves over the ground without moving any part. Drop avatarFactory for the normal body, or give its limbs in userData.limbs.' : '', 'The body moves its parts while walking.');
  }
  const bodies = wide.filter((m) => m.seen.player);
  if (bodies.length) {
    const lost = bodies.filter((m) => m.seen.player![0] < 12), hidden = bodies.filter((m) => m.seen.player![0] >= 12 && m.seen.player![1] < m.seen.player![0] * 0.15);
    say('Player in view', lost.length > bodies.length / 2 ? `The player is outside the picture or tiny at ${list(lost.map((m) => m.name))}. Bring the camera to the player.`
       // one moment behind something is ordinary play
      : hidden.length > 1 ? `The player cannot be seen at ${list(hidden.map((m) => m.name))}: something is in front, or the body looks just like what is behind it. Move what stands between, or give the player a colour that stands out.` : '', 'The player can be seen.');
  }
  const looks = wide.map((m) => ({ m, l: light(m.picture) }));
  const wall = looks.filter(({ m, l }) => m.seen.close >= 0.6 || (l.detail < 0.01 && l.mean > 4)).map(({ m }) => m.name);
  // whoever walks up to a wall in first person sees a wall
  say('Room for the camera', wall.length > (wide[0]!.seen.mode === 'first' ? looks.length / 2 : 1) ? `The picture shows almost nothing but one surface at ${list(wall)}. The camera is against or inside something: leave more room, or raise controller.distance.` : '', 'The camera has room.');
  const dark = looks.filter(({ l }) => l.mean < 12).map(({ m }) => m.name), bright = looks.filter(({ l }) => l.white > 0.6).map(({ m }) => m.name);
  say('Brightness', dark.length > looks.length / 2 ? `Nearly black at ${list(dark)}: a player on a phone in daylight sees nothing. Add light where the player goes.` : bright.length > looks.length / 2 ? `Mostly pure white at ${list(bright)}. Lower the light or darken the ground.` : '', 'Neither nearly black nor washed out.');
  const words = moments.flatMap((m) => overlaps(m.seen.texts, m.width, m.height).map((s) => `${s} (${m.name})`));
  say('Texts on the screen', words.length ? words.slice(0, 4).join('; ') + '. Give them different places or fewer words.' : '', 'No text of the game covers another or leaves the screen.');
  // falling can be part of a game that puts the player back; falling for good is not
  const fell = wide.slice(-3).filter((m) => m.seen.at[1]! < m.seen.ground - 3 && m.seen.walks && m.seen.mode !== 'swim');
  if (fell.length === 3) say('Ground', `The player was below the ground at ${list(fell.map((m) => m.name))}. Something they stand on is not solid.`, '');
  return out;
}

export const describePlaythrough = (p?: Playthrough): string => !p?.moments.length ? '' : `Playthrough by a bot: ${p.moments.length} moments (${p.moments.join(', ')}).\n${p.findings.map((f) => `- ${f.status === 'passed' ? 'OK' : 'LOOK AT THIS'} ${f.name}: ${f.detail}`).join('\n')}`
  + (p.sheet ? '\nThe picture sheet shows these moments in this order. Look at each: is it clear what to do and where to go, does the player stand out, does anything float, sink or repeat, do the texts read well on the narrow phone picture? Fix what a player would notice first; leave what is fine.' : '');
