// Published code is readable by everyone, so a key pasted into a game is a key given away.
const SHAPES: [string, RegExp][] = [
  ['a private key file', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['an API key', /\b(?:sk-ant-[\w-]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|AIza[0-9A-Za-z_-]{35})\b/],
  ['a Genie key', /\bgk_[a-z0-9]{10}_[\w-]{43}/],
  ['an Ethereum private key', /\b0x[0-9a-fA-F]{64}\b/],
  ['a Solana private key', /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]|["'`][1-9A-HJ-NP-Za-km-z]{86,88}["'`]/],
];

export const findSecret = (code: string): string | null => SHAPES.find(([, shape]) => shape.test(code))?.[0] ?? null;
