/** Pure helpers for the file the Genie is editing. */
import { describeLayout, readLayout, writeLayout } from '../engine/layout.js';
import { readTweaks, writeTweaks } from '../engine/tweaks.js';

/** The model only needs a summary of hand placements. The tester and the saved game need the same file. */
export function gameSource(original: string) {
  const layout = readLayout(original);
  const placed = Object.keys(layout).length > 0;
  const tweaks = readTweaks(original);
  return {
    code: placed ? writeLayout(original, {}) : original,
    layoutDescription: placed ? describeLayout(layout) : undefined,
    assemble(candidate: string) {
      if (Object.keys(tweaks).length && !Object.keys(readTweaks(candidate)).length) candidate = writeTweaks(candidate, tweaks);
      return placed ? writeLayout(candidate, layout) : candidate;
    },
  };
}

export function applyEdit(code: string, oldText: string, newText: string, all = false): string {
  if (!oldText) throw new Error('old_string is empty');
  const parts = code.split(oldText);
  if (parts.length === 1) throw new Error('old_string was not found in game.js (it must match exactly, including whitespace)');
  if (parts.length > 2 && !all) {
    throw new Error(`old_string matches ${parts.length - 1} places; include more surrounding lines or set replace_all`);
  }
  // join, not String.replace: replacement text may contain `$` patterns.
  return parts.join(newText);
}

/** Splits a model reply into the game file and the words around it. */
export function extractCode(reply: string): { code: string | null; text: string } {
  const fence = /^```[ \t]*(?:js|javascript|mjs)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gm;
  let best: RegExpExecArray | null = null;
  for (let m = fence.exec(reply); m; m = fence.exec(reply)) {
    if (/\bexport\s+default\b/.test(m[1]!) && (!best || m[1]!.length > best[1]!.length)) best = m;
  }
  if (!best) return { code: null, text: reply.trim() };
  const text = (reply.slice(0, best.index) + reply.slice(best.index + best[0].length)).trim();
  return { code: best[1]! + '\n', text };
}

/** Applies `<<<<<<< SEARCH / ======= / >>>>>>> REPLACE` blocks in order; the words around them are the reply. */
export function applyBlocks(code: string, reply: string): { code: string; text: string } {
  const block = /^<<<<<<< SEARCH\r?\n([\s\S]*?)\r?\n=======\r?\n([\s\S]*?)\r?\n?^>>>>>>> REPLACE[ \t]*$/gm;
  let out = code.replace(/\r\n/g, '\n');
  let count = 0;
  for (const m of reply.matchAll(block)) {
    out = applyEdit(out, m[1]!.replace(/\r\n/g, '\n'), m[2]!.replace(/\r\n/g, '\n'));
    count++;
  }
  if (!count) throw new Error('no complete edit block was found');
  return { code: out, text: reply.replace(block, '').replace(/^```\w*[ \t]*$/gm, '').trim() };
}

/** Takes the `REMEMBER: ...` lines out of a reply. */
export function takeMemory(text: string): { text: string; remember: string[] } {
  const line = /^REMEMBER:[ \t]*(.+?)[ \t]*$/gm;
  const remember = [...text.matchAll(line)].map((m) => m[1]!.slice(0, 200)).slice(0, 3);
  return { text: text.replace(line, '').trim(), remember };
}

export function tidySummary(text: string): string {
  const s = text.replace(/```[\s\S]*?```/g, '').replace(/\s+/g, ' ').trim();
  if (!s) return 'Your wish is granted.';
  return s.length > 600 ? s.slice(0, 597) + '...' : s;
}
