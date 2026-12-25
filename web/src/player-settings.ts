// How loud games are and how fast the view turns on this device, set once for every game.
// Never a game save, network command or draft revision. Nothing here is secret, and nothing is read from a game.
import { useSyncExternalStore } from 'react';

export const PLAYER_SETTINGS_KEY = 'pump-engine.player-settings';
export const LOOK_MIN = 0.25, LOOK_MAX = 3;
export type PlayerSettings = { sound: number; muted: boolean; look: number };
export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = { sound: 1, muted: false, look: 1 };

const within = (value: unknown, min: number, max: number, otherwise: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : otherwise;

export function cleanPlayerSettings(value: unknown): PlayerSettings {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof PlayerSettings, unknown>>;
  return { sound: within(v.sound, 0, 1, 1), muted: v.muted === true, look: within(v.look, LOOK_MIN, LOOK_MAX, 1) };
}
export function parsePlayerSettings(text: string | null | undefined): PlayerSettings {
  try { return cleanPlayerSettings(JSON.parse(text ?? 'null')); } catch { return cleanPlayerSettings(null); }
}
export function readPlayerSettings(storage: Pick<Storage, 'getItem'>): PlayerSettings {
  try { return parsePlayerSettings(storage.getItem(PLAYER_SETTINGS_KEY)); } catch { return cleanPlayerSettings(null); }
}
export function savePlayerSettings(storage: Pick<Storage, 'setItem'>, value: unknown): PlayerSettings {
  const valid = cleanPlayerSettings(value);
  try { storage.setItem(PLAYER_SETTINGS_KEY, JSON.stringify(valid)); } catch { /* kept for this visit */ }
  return valid;
}
/** What a game is told. It does not need to know whether quiet means muted or turned down. */
export function playerSettingsMessage(s: PlayerSettings) {
  return { genie: 1, type: 'player-settings', sound: s.muted ? 0 : s.sound, look: s.look };
}

// ---- this page ----
const GAME_FRAMES = 'iframe[title="Game"], iframe[data-game-frame]';
let current = DEFAULT_PLAYER_SETTINGS;
const listeners = new Set<() => void>();
const frames = () => [...document.querySelectorAll<HTMLIFrameElement>(GAME_FRAMES)];
// A game frame has an opaque origin, so '*' is the only target that reaches it.
const tell = (target: Window) => target.postMessage(playerSettingsMessage(current), '*');

function apply(next: PlayerSettings) {
  current = next;
  for (const frame of frames()) if (frame.contentWindow) tell(frame.contentWindow);
  for (const listener of listeners) listener();
}
export function setPlayerSettings(change: Partial<PlayerSettings>) {
  const next = cleanPlayerSettings({ ...current, ...change });
  try { savePlayerSettings(window.localStorage, next); } catch { /* privacy mode: kept for this visit */ }
  apply(next);
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function usePlayerSettings(): PlayerSettings {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

// Installed once, when the page first loads this. A game says 'ready' each time it starts,
// also in the new frame of a draft update, and only our own game frames are answered.
if (typeof window !== 'undefined') {
  try { current = readPlayerSettings(window.localStorage); } catch { /* blocked storage */ }
  window.addEventListener('message', (event) => {
    const m = event.data as { genie?: unknown; type?: unknown } | null;
    if (m?.genie !== 1 || m.type !== 'ready' || !event.source) return;
    if (frames().some((frame) => frame.contentWindow === event.source)) tell(event.source as Window);
  });
  window.addEventListener('storage', (event) => {
    if (event.key === PLAYER_SETTINGS_KEY || event.key === null) apply(parsePlayerSettings(event.newValue));
  });
}
