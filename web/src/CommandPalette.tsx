import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { api, playPath, type Game } from './api.ts';
import { auth } from './auth.ts';
import { navigate } from './router.tsx';

type Command = { label: string; hint: string; to: string };
const PAGES: Command[] = [
  { label: 'Discover games', hint: 'Page', to: '/' },
  { label: 'Create a new game', hint: 'Genie', to: '/create' },
  { label: 'My Games', hint: 'Page', to: '/games' },
  { label: 'Marketplace', hint: 'Page', to: '/packs' },
  { label: 'Docs: how it all works', hint: 'Page', to: '/docs' },
  { label: 'Your profile', hint: 'Page', to: '/me' },
  { label: 'Outside tools and access keys', hint: 'Page', to: '/tools' },
];

/** Ctrl+K / Cmd+K: every page, your projects and published worlds in one box. */
export function CommandPalette({ open, onOpen }: { open: boolean; onOpen(open: boolean): void }) {
  const { user } = auth.use();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState(0);
  const [mine, setMine] = useState<Game[]>([]);
  const [found, setFound] = useState<Game[]>([]);
  const back = useRef<Element | null>(null);

  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpen(!open);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, onOpen]);

  useEffect(() => {
    if (!open) return;
    back.current = document.activeElement;
    setQ('');
    setPick(0);
    if (user) api.games(true).then(setMine, () => {});
    else setMine([]);
    return () => (back.current as HTMLElement | null)?.focus?.();
  }, [open, user?.id]);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    const timer = setTimeout(() => api.discover(q, 'top').then((l) => { if (!stale) setFound(l.slice(0, 6)); }, () => {}), 200);
    return () => { stale = true; clearTimeout(timer); };
  }, [open, q]);

  if (!open) return null;
  const has = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const commands: Command[] = [
    ...PAGES.filter((c) => has(c.label)),
    ...mine.filter((g) => has(g.title)).slice(0, 6).map((g) => ({ label: g.title, hint: 'Open in studio', to: `/g/${g.id}` })),
    ...found.map((g) => ({ label: g.title, hint: 'Play', to: playPath(g) })),
  ];
  const at = Math.min(pick, commands.length - 1);
  const run = (c?: Command) => {
    if (!c) return;
    onOpen(false);
    navigate(c.to);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onOpen(false);
    else if (e.key === 'Enter') run(commands[at]);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setPick((at + (e.key === 'ArrowDown' ? 1 : -1) + commands.length) % (commands.length || 1));
    else if (e.key !== 'Tab') return;
    e.preventDefault(); // Tab stays in the box: the list is driven by the arrows
  };
  return (
    <div className="veil top" onMouseDown={(e) => e.target === e.currentTarget && onOpen(false)}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <input autoFocus value={q} placeholder="Find a game or go to a page" aria-label="Find a game or go to a page" role="combobox" aria-expanded="true" aria-controls="commands" aria-activedescendant={at >= 0 ? `command-${at}` : undefined} onChange={(e) => { setQ(e.target.value); setPick(0); }} onKeyDown={onKey} />
        <ul id="commands" role="listbox">
          {commands.map((c, i) => (
            <li key={`${c.hint}${c.to}`} id={`command-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setPick(i)} onClick={() => run(c)}>
              <span>{c.label}</span>
              <small>{c.hint}</small>
            </li>
          ))}
          {!commands.length && <li className="muted">Nothing matches.</li>}
        </ul>
      </div>
    </div>
  );
}
