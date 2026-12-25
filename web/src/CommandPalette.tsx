import { useEffect, useState, type KeyboardEvent } from 'react';
import { api, playPath, type Game } from './api.ts';
import { auth } from './auth.ts';
import { navigate } from './router.tsx';
import { uniqueProjects, publicWorlds } from './creator-state.ts';
import { Modal } from './modal.tsx';
import { startTour } from './tour-state.ts';

type Command = { label: string; hint: string; to: string; tour?: boolean };
const PAGES: Command[] = [
  { label: 'Discover games', hint: 'Live community', to: '/discover' },
  { label: 'Pump Engine home', hint: 'Page', to: '/' },
  { label: 'Cross-game parties', hint: 'Community', to: '/parties' },
  { label: 'Player profiles and allies', hint: 'Community', to: '/players' },
  { label: 'Public and private chat', hint: 'Community', to: '/chat' },
  { label: 'Weekly jams and events', hint: 'Community', to: '/events' },
  { label: 'Create a new game', hint: 'Genie', to: '/create' },
  { label: 'Projects · My Games', hint: 'Page', to: '/games' },
  { label: 'Forge: make 3D models, rigs and movements', hint: 'Page', to: '/forge' },
  { label: 'Built-in game mods', hint: 'Packs', to: '/packs' },
  { label: 'Packs marketplace', hint: 'Page', to: '/packs' },
  { label: 'Game development academy', hint: 'Learn', to: '/docs' },
  { label: 'Engine documentation reference', hint: 'Docs', to: '/docs?view=reference' },
  { label: 'Show me how to make a game', hint: 'Tour', to: '/', tour: true },
  { label: 'Your profile', hint: 'Page', to: '/me' },
  { label: 'Outside tools and access keys', hint: 'Page', to: '/tools' },
];

/** Ctrl+K / Cmd+K: every page, your projects and published worlds in one box. */
export function CommandPalette({ open, onOpen, context = 'discover' }: { open: boolean; onOpen(open: boolean): void; context?: 'creator'|'discover' }) {
  const { user } = auth.use();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState(0);
  const [mine, setMine] = useState<{ user: string; games: Game[] } | null>(null);
  const [found, setFound] = useState<Game[]>([]);
  const [scope, setScope] = useState<'all'|'projects'|'worlds'>('all');
  const [issue, setIssue] = useState('');

  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        if (document.querySelector('dialog[open]') || (e.target instanceof HTMLElement && (e.target.matches('input, textarea, select') || e.target.isContentEditable))) return;
        e.preventDefault();
        onOpen(!open);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, onOpen]);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setPick(0);
    setScope('all');
    setIssue('');
    setMine(null);
    let gone = false;
    if (user) Promise.allSettled([api.games(true), api.building()]).then(([owned, shared]) => {
      if (gone) return;
      setMine({user: user.id, games: uniqueProjects(owned.status === 'fulfilled' ? owned.value : [], shared.status === 'fulfilled' ? shared.value : [])});
      if (owned.status === 'rejected' || shared.status === 'rejected') setIssue('Some projects could not be loaded.');
    });
    return () => { gone = true; };
  }, [open, user?.id]);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setFound([]);
    const timer = setTimeout(() => api.discover(q, 'top').then((l) => { if (!stale) setFound(publicWorlds(l, {origin:'all',capacity:'all'}).slice(0, 6)); }, () => { if (!stale) setIssue('World search is unavailable.'); }), 200);
    return () => { stale = true; clearTimeout(timer); };
  }, [open, q]);

  useEffect(() => { if (open) document.getElementById(`command-${pick}`)?.scrollIntoView({ block: 'nearest' }); }, [open,pick]);

  if (!open) return null;
  const has = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const projectCommands = scope !== 'worlds' && mine?.user === user?.id ? mine?.games.filter(g => has(g.title)).slice(0, 8).map(g => ({ label: g.title, hint: g.ownerId === user?.id ? 'Your project · Studio' : 'Shared project · Studio', to: `/g/${g.id}` })) ?? [] : [];
  const worldCommands = scope !== 'projects' ? found.map(g => ({ label: g.title, hint: 'Published world · Play', to: playPath(g) })) : [];
  const commands: Command[] = [...(scope === 'all' ? PAGES.filter(c => has(c.label)) : []), ...(context === 'creator' ? [...projectCommands,...worldCommands] : [...worldCommands,...projectCommands])];
  const at = Math.min(pick, commands.length - 1);
  const run = (c?: Command) => {
    if (!c) return;
    onOpen(false);
    if (c.tour) startTour();
    navigate(c.to);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onOpen(false);
    else if (e.key === 'Enter') run(commands[at]);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setPick((at + (e.key === 'ArrowDown' ? 1 : -1) + commands.length) % (commands.length || 1));
    else return;
    e.preventDefault();
  };
  return (
    <Modal label="Command palette" variant="palette" onDismiss={() => onOpen(false)}>
      <div className="palette creator-palette">
        <input data-initial-focus value={q} maxLength={100} placeholder="Find a game or go to a page" aria-label="Find a game or go to a page" role="combobox" aria-expanded="true" aria-controls="commands" aria-activedescendant={at >= 0 ? `command-${at}` : undefined} onChange={(e) => { setQ(e.target.value); setPick(0); }} onKeyDown={onKey} />
        <div className="palette-scopes" aria-label="Search scope">{(['all','projects','worlds'] as const).map(s => <button key={s} type="button" aria-pressed={scope === s} onClick={() => { setScope(s); setPick(0); }}>{s === 'all' ? 'Everything' : s === 'projects' ? 'Projects' : 'Published worlds'}</button>)}<button className="quiet" type="button" onClick={() => onOpen(false)}>Close</button></div>
        <ul id="commands" role="listbox">
          {commands.map((c, i) => (
            <li key={`${c.hint}${c.to}`} id={`command-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setPick(i)} onClick={() => run(c)}>
              <span>{c.label}</span>
              <small>{c.hint}</small>
            </li>
          ))}
          {!commands.length && <li className="muted">Nothing matches.</li>}
        </ul>
        {issue && <p className="muted" role="status">{issue}</p>}
      </div>
    </Modal>
  );
}
