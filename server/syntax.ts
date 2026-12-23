// Checks that hand-edited code parses, without running any of it.
import { stripTypeScriptTypes } from 'node:module';
import { HttpError } from './errors.ts';

export function checkSyntax(code: string): void {
  let plain: string;
  try {
    plain = stripTypeScriptTypes(code);
  } catch (err) {
    const e = err as Error;
    const line = /^\S*?:(\d+)\r?\n/.exec(e.stack ?? '')?.[1];
    throw new HttpError(400, `Not saved${line ? `, line ${line}` : ''}: ${e.message.slice(0, 200)}`);
  }
  if (plain !== code) throw new HttpError(400, 'Not saved: a game is plain JavaScript, and this has TypeScript types in it');
  if (!/^export default\b/m.test(code)) throw new HttpError(400, 'Not saved: a game needs a line that starts with "export default"');
}
