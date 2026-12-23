/** Pure helpers for the file the Genie is editing. */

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

export function tidySummary(text: string): string {
  const s = text.replace(/```[\s\S]*?```/g, '').replace(/\s+/g, ' ').trim();
  if (!s) return 'Your wish is granted.';
  return s.length > 600 ? s.slice(0, 597) + '...' : s;
}
