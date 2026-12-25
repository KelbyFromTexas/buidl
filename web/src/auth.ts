import { createStore } from './store.ts';

export type User = { id: string; name: string };
export type Config = { appOrigin: string; oldOrigins?: string[]; gameOrigin: string; privyAppId: string | null; genie: 'api' | 'claude-cli' | 'subscription' | 'off'; webResearch?: boolean; networks: { id: string; name: string; test: boolean; sends: boolean; sponsored: boolean }[] };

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
  /** Privy's window has the player's attention (or is on its way). */
  privyOpen: boolean;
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
let linking = false; // the open Privy window is to add a login to this account, not to sign in
const LINK = 'genie.linking'; // the same, for the trip to Google and back: the account's id, in this tab only
function setLinking(userId: string | null) {
  linking = !!userId;
  try {
    if (userId) sessionStorage.setItem(LINK, userId);
    else sessionStorage.removeItem(LINK);
  } catch {
    // Storage unavailable: adding an email still works, as that never leaves the page.
  }
}
/** Google sends people back to the page they left with its answer in the address, which only Privy can read. */
const backFromProvider = () => new URLSearchParams(location.search).has('privy_oauth_code');
let connecting = 0; // only the newest answer from Privy counts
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
  privyOpen: false,
  privyError: null,
});

export function initAuth(config: Config) {
  const saved = load();
  if (saved?.mode === 'guest') {
    guestToken = saved.token;
    auth.set({ user: saved.user, mode: 'guest' });
    try { linking = backFromProvider() && sessionStorage.getItem(LINK) === saved.user.id; } catch { /* storage unavailable */ }
  } else if (saved?.mode === 'privy' && config.privyAppId) {
    restored = new Promise((r) => (settleRestore = r));
    auth.set({ restoring: true, privyWanted: true });
    // every request waits for this, so a Privy that never answers must not hold the page. If it answers later, that still signs in.
    setTimeout(() => {
      if (!auth.get().restoring) return;
      auth.set({ restoring: false, privyError: 'Sign-in is not answering. Try again, or reload the page.' });
      settleRestore();
    }, 12_000);
  }
  if (config.privyAppId && backFromProvider()) auth.set({ privyWanted: true });
}

/** Takes over an account that is already on this site. The page then starts again as that account. */
export function become(token: string, user: User) {
  save({ mode: 'guest', token, user });
  location.replace('/games');
}

/** How this browser was last signed in, known before initAuth. */
export const remembered = () => load()?.mode ?? null;

export async function getToken(): Promise<string | null> {
  await restored;
  if (auth.get().mode === 'privy') return (await privyHandle?.getToken()) ?? null;
  return guestToken;
}

function signedIn(user: User, mode: 'guest' | 'privy') {
  const previous = auth.get();
  const session = previous.user && previous.user.id !== user.id ? previous.session + 1 : previous.session;
  auth.set({ user, session, mode, asking: false, restoring: false, privyError: null, privyOpen: false });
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

/** Resolves with the signed-in user, or quietly makes a guest account, so that nobody has to sign in to start building. */
let arriving: Promise<void> | null = null;
export async function ensureUser(): Promise<User> {
  await restored;
  if (!auth.get().user) await (arriving ??= guestSignIn(randomName()).finally(() => { arriving = null; }));
  return auth.get().user!;
}

export function cancelSignIn() {
  auth.set({ asking: false, privyOpen: false });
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

/** Opens Privy's window (Google or email): to sign in, or when somebody is signed in already, to add that to their account. */
export function startPrivyLogin() {
  setLinking(auth.get().user?.id ?? null);
  auth.set({ privyWanted: true, privyOpen: true, privyError: null, privyLogin: auth.get().privyLogin + 1 });
}

/** Privy's window was closed before anybody signed in. `problem`: something went wrong, rather than the player changing their mind. */
export function privyClosed(problem: boolean) {
  if (auth.get().mode !== 'privy') setLinking(null);
  auth.set({ privyOpen: false, ...(problem ? { privyError: 'Sign-in did not finish. Try again.' } : {}) });
}

/** Privy has somebody signed in. Our server says which account that is. */
export async function privyConnected(handle: NonNullable<typeof privyHandle>) {
  privyHandle = handle;
  const { mode, session } = auth.get();
  if (mode === 'privy' || (mode === 'guest' && !linking)) return; // Somebody who chose to play as a guest meanwhile stays a guest.
  const turn = ++connecting;
  const current = () => turn === connecting && auth.get().session === session && auth.get().mode === mode;
  let refused = false;
  try {
    const token = await handle.getToken();
    if (!token) throw new Error('Sign-in did not finish. Try again.');
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (mode === 'guest') headers.authorization = `Bearer ${guestToken}`;
    const res = await fetch('/api/email', { method: 'POST', headers, body: JSON.stringify({ token }) });
    const body = await res.json().catch(() => null);
    refused = res.status === 401 || res.status === 409;
    if (!res.ok || !body?.user?.id) throw new Error(body?.error || 'Could not sign in');
    if (!current()) return;
    setLinking(null);
    save({ mode: 'privy' });
    guestToken = null;
    signedIn(body.user, 'privy');
  } catch (err) {
    if (!current()) return;
    setLinking(null);
    auth.set({ restoring: false, privyOpen: false, privyError: err instanceof Error ? err.message : String(err) });
    if (refused) await handle.logout().catch(() => {}); // so that the next try can use another email
  } finally {
    settleRestore();
  }
}

export function privySignedOut() {
  privyHandle = null;
  connecting++;
  if (auth.get().mode === 'privy') {
    save(null);
    auth.set({ user: null, mode: null, session: auth.get().session + 1 });
  }
  auth.set({ restoring: false });
  settleRestore();
}

export function privyFailed(message: string) {
  auth.set({ privyError: message, privyWanted: false, privyOpen: false, restoring: false });
  settleRestore();
}

export async function signOut() {
  save(null);
  guestToken = null;
  setLinking(null);
  auth.set({ user: null, mode: null, session: auth.get().session + 1 });
  await privyHandle?.logout().catch(() => {}); // also when it was left open behind a guest
}

const FIRST = ['Brass', 'Amber', 'Smoke', 'Velvet', 'Copper', 'Dusk', 'Ember', 'Saffron'];
const SECOND = ['Fox', 'Moth', 'Heron', 'Lynx', 'Otter', 'Raven', 'Gecko', 'Ibex'];
export function randomName(): string {
  const pick = (l: string[]) => l[Math.floor(Math.random() * l.length)];
  return `${pick(FIRST)} ${pick(SECOND)} ${10 + Math.floor(Math.random() * 90)}`;
}

const NAME_KEY = 'genie.visitor-name';
const RANDOM_NAME = new RegExp(`^(${FIRST.join('|')}) (${SECOND.join('|')}) [1-9][0-9]$`);
/** A visitor's name stays with the tab, so that friends know who is back after a reload. */
function tabName(): string {
  try {
    const kept = sessionStorage.getItem(NAME_KEY);
    if (kept && RANDOM_NAME.test(kept)) return kept;
  } catch {
    // Storage blocked: a new name for this visit.
  }
  const name = randomName();
  try {
    sessionStorage.setItem(NAME_KEY, name);
  } catch {
    // Storage blocked or full.
  }
  return name;
}

let anonymous: User | null = null;
/** Identity for someone who is only playing and has not signed in. */
export function playerFor(user: User | null): User {
  if (user) return { id: user.id, name: user.name };
  anonymous ??= { id: `anon-${Math.random().toString(36).slice(2, 10)}`, name: tabName() };
  return anonymous;
}
