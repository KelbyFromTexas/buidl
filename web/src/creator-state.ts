import type { Game } from './api.ts';
import { discoveryParams, matchesDiscovery, noDiscoveryFilters, parseDiscoveryFilters, type DiscoveryFilters } from '../../sdk/discovery.ts';

/** Creator route shared values, independent of lazily loaded page modules. */
export const justDeleted: { current: { id: string; title: string } | null } = { current: null };
export const TEMPLATE_ART: Record<string, string> = { blank: '/art/skyship.webp', colossus: '/art/maker.webp', field: '/art/isles.webp' };

export type ProjectStatus = 'draft' | 'changes' | 'unlisted' | 'published';
export const projectStatus = (g: Game): ProjectStatus => g.live === null ? 'draft' : g.live !== g.draft ? 'changes' : g.unlisted ? 'unlisted' : 'published';
export const projectStatusLabel: Record<ProjectStatus, string> = { draft: 'Draft', changes: 'Unpublished changes', unlisted: 'Unlisted', published: 'Published' };
export type ViewPreferences = { q: string; sort: 'newest' | 'name' | 'plays' | 'recent'; show: 'all' | ProjectStatus; scope: 'all' | 'owned' | 'shared'; list: boolean };
export const defaultView: ViewPreferences = { q: '', sort: 'recent', show: 'all', scope: 'all', list: false };
export type Recent = Record<string, number>;
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const key = (user: string, item: string) => `buidl.creator.v1.${encodeURIComponent(user)}.${item}`;
function local(): StorageLike | undefined { try { return globalThis.localStorage; } catch { return undefined; } }
function session(): StorageLike | undefined { try { return globalThis.sessionStorage; } catch { return undefined; } }
function load(storage: StorageLike | undefined, k: string): unknown { try { return JSON.parse(storage?.getItem(k) ?? 'null'); } catch { return null; } }
function save(storage: StorageLike | undefined, k: string, value: unknown) { try { storage?.setItem(k, JSON.stringify(value)); } catch { /* private or full storage */ } }
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
export function readView(user: string, storage = local()): ViewPreferences {
  const x = object(load(storage, key(user, 'projects')));
  return { q: typeof x.q === 'string' ? x.q.slice(0, 100) : '', sort: ['newest','name','plays','recent'].includes(String(x.sort)) ? x.sort as ViewPreferences['sort'] : 'recent', show: ['all','draft','changes','unlisted','published'].includes(String(x.show)) ? x.show as ViewPreferences['show'] : 'all', scope: ['all','owned','shared'].includes(String(x.scope)) ? x.scope as ViewPreferences['scope'] : 'all', list: x.list === true };
}
export function writeView(user: string, view: ViewPreferences, storage = local()) { save(storage, key(user,'projects'), view); }
export function readRecent(user: string, storage = local()): Recent {
  const items = Object.entries(object(load(storage, key(user, 'recent')))).filter(([id, n]) => /^[a-z0-9]{10}$/.test(id) && typeof n === 'number' && Number.isFinite(n) && n > 0);
  return Object.fromEntries(items.sort((a,b) => Number(b[1])-Number(a[1])).slice(0,100)) as Recent;
}
export function markOpened(user: string, id: string, storage = local(), now = Date.now()) {
  if (!/^[a-z0-9]{10}$/.test(id)) return;
  const recent = { ...readRecent(user, storage), [id]: now };
  save(storage, key(user,'recent'), Object.fromEntries(Object.entries(recent).sort((a,b)=>b[1]-a[1]).slice(0,100)));
}
export function uniqueProjects(owned: Game[], shared: Game[]) { return [...new Map([...shared, ...owned].map(g => [g.id, g])).values()]; }
export function filterProjects(games: Game[], user: string, view: ViewPreferences, recent: Recent): Game[] {
  const search = view.q.trim().toLowerCase();
  return games.filter(g => (view.scope === 'all' || (view.scope === 'owned') === (g.ownerId === user)) && (view.show === 'all' || (view.show === 'unlisted' ? g.live !== null && !!g.unlisted : projectStatus(g) === view.show)) && `${g.title} ${g.blurb ?? ''}`.toLowerCase().includes(search)).sort((a,b) => {
    const d = view.sort === 'name' ? a.title.localeCompare(b.title) : view.sort === 'plays' ? (b.plays ?? 0)-(a.plays ?? 0) : view.sort === 'recent' ? (recent[b.id] ?? 0)-(recent[a.id] ?? 0) : b.createdAt-a.createdAt;
    return d || b.createdAt-a.createdAt || a.id.localeCompare(b.id);
  });
}

export type DiscoverFilter = DiscoveryFilters & { q: string; sort: 'new'|'top' };
export function discoverFrom(search: string): DiscoverFilter {
  const p = new URLSearchParams(search);
  return { q: (p.get('q') ?? '').slice(0, 100), sort: p.get('sort') === 'top' ? 'top' : 'new', ...parseDiscoveryFilters(p) };
}
export function discoverPath(v: DiscoverFilter) {
  const p = new URLSearchParams(discoveryParams(v)); p.delete('q');p.delete('sort');if(v.q)p.set('q',v.q);if(v.sort!=='new')p.set('sort',v.sort);
  return p.size ? `/?${p}` : '/';
}
/** A capacity is a room limit, never evidence of game mode or genre. */
export function publicWorlds(games: Game[], v: Partial<DiscoveryFilters>): Game[] {
  return games.filter(g => matchesDiscovery(g,{...noDiscoveryFilters,...v}));
}

export type LaunchMode = 'prompt' | 'template' | 'manual';
export type LaunchDraft = { mode: LaunchMode; template: string; title: string; text: string };
export function readLaunch(user: string, storage = session()): LaunchDraft {
  const v = object(load(storage,key(user,'launch')));
  return { mode: v.mode === 'template' || v.mode === 'manual' ? v.mode : 'prompt', template: typeof v.template === 'string' && /^[a-z0-9-]{1,40}$/.test(v.template) ? v.template : 'blank', title: typeof v.title === 'string' ? v.title.slice(0,60) : '', text: typeof v.text === 'string' ? v.text.slice(0,2000) : '' };
}
/** Explicit entry links override only the method/world, never someone's saved idea.
 * A freshly opened form without AI starts on a playable starter, not a blocked button. */
export function launchEntry(user: string, search: string, off: boolean, storage = session()): LaunchDraft {
  const saved = load(storage, key(user,'launch'));
  const hasDraft = !!saved && typeof saved === 'object' && !Array.isArray(saved);
  const draft = hasDraft
    ? readLaunch(user, storage)
    : { mode: off ? 'template' as const : 'prompt' as const, template: off ? 'field' : 'blank', title:'', text:'' };
  const query = new URLSearchParams(search);
  const selected = query.get('template');
  if (selected && /^[a-z0-9-]{1,40}$/.test(selected)) return { ...draft, mode:'template', template:selected };
  if (query.get('mods')) return { ...draft, mode:off?'template':'prompt' };
  const mode = query.get('mode');
  if (mode === 'prompt' || mode === 'template' || mode === 'manual') return { ...draft, mode, template: mode==='template'&&!hasDraft?'field':draft.template };
  return off&&draft.mode==='prompt'?{...draft,mode:'template'}:draft;
}
/** Tracked launch runs also work on non-secure HTTP hosts, where randomUUID
 * can be unavailable but cryptographic random bytes are still supported. */
export function launchRunId(random: Crypto = globalThis.crypto): string {
  if (typeof random.randomUUID === 'function') return random.randomUUID();
  const bytes = random.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
export const launchIdeas = [
  { title:'Neon checkpoint race', template:'field', text:'Create a night-time racing game on a neon track. Players race through eight numbered checkpoints in order, with a timer, best time and restart button. Use simple steering, visible arrows and a satisfying finish.' },
  { title:'Floating island treasure hunt', template:'blank', text:'Create a floating-island platforming adventure. Players jump and climb to collect five visible treasures, unlock a final gate and return to a safe spawn if they fall. Include clear controls, collectible feedback and a win screen.' },
  { title:'Co-op colossus', template:'colossus', text:'Build a cooperative giant boss encounter. Players dodge clearly telegraphed attacks, climb to reach a glowing weak point, and defeat the boss together. Show shared boss health, readable warnings, a victory state and a replay option.' },
  { title:'Firefly forest', template:'field', text:'Build a twilight exploration game in a magical forest. Find ten fireflies before sunrise, with a readable count and timer, gentle sound cues, paths back home, and clear success or retry screens. Use a cohesive warm-gold and deep-blue palette.' },
] as const;
export function writeLaunch(user: string, draft: LaunchDraft, storage = session()) { save(storage,key(user,'launch'),draft); }
export function clearLaunch(user: string, storage = session()) { try { storage?.removeItem(key(user,'launch')); } catch {} }
export type Onboarding = { started: boolean; dismissed: boolean; edited: boolean; tested: boolean; initialDraft: number; played: boolean };
export function readOnboarding(user: string, game: string, draft: number, storage = local()): Onboarding {
  const v = object(load(storage,key(user,`onboard.${game}`)));
  return { started: v.started === true, dismissed: v.dismissed === true, edited: v.edited === true, tested: v.tested === true, initialDraft: typeof v.initialDraft === 'number' && Number.isSafeInteger(v.initialDraft) && v.initialDraft > 0 ? v.initialDraft : draft, played: v.played === true };
}
export function writeOnboarding(user: string, game: string, state: Onboarding, storage = local()) { save(storage,key(user,`onboard.${game}`),state); }
