import { createStore } from './store.ts';

export type User = { id: string; name: string };
export type Config = { gameOrigin: string; privyAppId: string | null; genie: 'api' | 'claude-cli' | 'off'; networks: { id: string; name: string; test: boolean; sends: boolean; sponsored: boolean }[] };

type State = {
  user: User | null;
  /** Changes when an account leaves. Pending sign-in actions can still finish on the same page. */
  session: number;
  mode: 'guest' | 'privy' | null;
  /** True while a remembered wallet session is still being restored. */
  restoring: boolean;
  /** The sign-in dialog is open. */
  asking: boolean;
  /** Mount the Privy bundle (never true for guests). */
  privyWanted: boolean;
  /** Bumped every time the player presses the wallet sign-in button. */
  privyLogin: number;
  privyError: string | null;
};

const KEY = 'genie.session';
type Saved = { mode: 'guest'; token: string; user: User } | { mode: 'privy' };

function load(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s?.mode === 'guest' && s.token && s.user?.id) return s;
    if (s?.mode === 'privy') return s;
  } catch {
    // Private mode or corrupted entry: start signed out.
  }
  return null;
}
function save(s: Saved | null) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: the session lasts for this tab only.
  }
}

const first = load();
// known before the first request, as the site's answer to that one depends on who asks
let guestToken: string | null = first?.mode === 'guest' ? first.token : null;
let privyHandle: { getToken: () => Promise<string | null>; logout: () => Promise<void> } | null = null;
let waiters: { resolve: (u: User) => void; reject: (e: Error) => void }[] = [];
let settleRestore: () => void = () => {};
let restored: Promise<void> = Promise.resolve();

export const auth = createStore<State>({
  user: null,
  session: 0,
  mode: null,
  restoring: false,
  asking: false,
  privyWanted: false,
  privyLogin: 0,
  privyError: null,
});

export function initAuth(config: Config) {
  const saved = load();
  if (saved?.mode === 'guest') {
    guestToken = saved.token;
    auth.set({ user: saved.user, mode: 'guest' });
  } else if (saved?.mode === 'privy' && config.privyAppId) {
    restored = new Promise((r) => (settleRestore = r));
    auth.set({ restoring: true, privyWanted: true });
  }
}

/** Takes over an account that is already on this site. The page then starts again as that account. */
export function become(token: string, user: User) {
  save({ mode: 'guest', token, user });
  location.replace('/games');
}

export async function getToken(): Promise<string | null> {
  await restored;
  if (auth.get().mode === 'privy') return (await privyHandle?.getToken()) ?? null;
  return guestToken;
}

function signedIn(user: User, mode: 'guest' | 'privy') {
  const previous = auth.get();
  const session = previous.user && previous.user.id !== user.id ? previous.session + 1 : previous.session;
  auth.set({ user, session, mode, asking: false, restoring: false, privyError: null });
  for (const w of waiters) w.resolve(user);
  waiters = [];
}

/** Resolves with the signed-in user, asking for a name (or wallet login) if needed. */
export async function requireUser(): Promise<User> {
  await restored;
  const { user } = auth.get();
  if (user) return user;
  auth.set({ asking: true });
  return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
}

export function cancelSignIn() {
  auth.set({ asking: false });
  for (const w of waiters) w.reject(new Cancelled());
  waiters = [];
}
export class Cancelled extends Error {
  constructor() {
    super('Sign in cancelled');
  }
}

export async function guestSignIn(name: string) {
  const res = await fetch('/api/guest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.token || !body?.user?.id) throw new Error(body?.error || 'Could not sign in');
  adoptSession(body.token, body.user);
}

/** Signs in with a token of our own server: a guest, or somebody who proved a wallet. */
export function adoptSession(token: string, user: User) {
  guestToken = token;
  save({ mode: 'guest', token, user });
  signedIn(user, 'guest');
}

export function startPrivyLogin() {
  auth.set({ privyWanted: true, privyError: null, privyLogin: auth.get().privyLogin + 1 });
}

export function privyConnected(id: string, handle: NonNullable<typeof privyHandle>) {
  privyHandle = handle;
  if (auth.get().mode === 'guest') return; // A guest who then dismissed the wallet prompt stays a guest.
  save({ mode: 'privy' });
  guestToken = null;
  signedIn({ id, name: `player-${id.slice(-4)}` }, 'privy');
  settleRestore();
}

export function privySignedOut() {
  privyHandle = null;
  if (auth.get().mode === 'privy') {
    save(null);
    auth.set({ user: null, mode: null, session: auth.get().session + 1 });
  }
  auth.set({ restoring: false });
  settleRestore();
}

export function privyFailed(message: string) {
  auth.set({ privyError: message, privyWanted: false, restoring: false });
  settleRestore();
}

export async function signOut() {
  const { mode } = auth.get();
  save(null);
  guestToken = null;
  auth.set({ user: null, mode: null, session: auth.get().session + 1 });
  if (mode === 'privy') await privyHandle?.logout().catch(() => {});
}

export function randomName(): string {
  const a = ['Brass', 'Amber', 'Smoke', 'Velvet', 'Copper', 'Dusk', 'Ember', 'Saffron'];
  const b = ['Fox', 'Moth', 'Heron', 'Lynx', 'Otter', 'Raven', 'Gecko', 'Ibex'];
  const pick = (l: string[]) => l[Math.floor(Math.random() * l.length)];
  return `${pick(a)} ${pick(b)} ${10 + Math.floor(Math.random() * 90)}`;
}

let anonymous: User | null = null;
/** Identity for someone who is only playing and has not signed in. */
export function playerFor(user: User | null): User {
  if (user) return { id: user.id, name: user.name };
  anonymous ??= { id: `anon-${Math.random().toString(36).slice(2, 10)}`, name: randomName() };
  return anonymous;
}
