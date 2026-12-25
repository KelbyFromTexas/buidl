import { useEffect, useRef, type ReactNode } from 'react';
import type { Game } from './api.ts';
import { Link } from './router.tsx';

const ICONS = {
  edit: 'M4 7 12 3l8 4v10l-8 4-8-4V7Zm0 0 8 4 8-4m-8 4v10',
  wishes: 'M12 2v5m0 10v5M2 12h5m10 0h5M5 5l3 3m8 8 3 3m0-14-3 3m-8 8-3 3M12 8l4 4-4 4-4-4 4-4Z',
  references: 'M4 4h13v15H4zM8 8h5m-5 4h5m-5 4h5M17 7h3v15H7',
  assets: 'M4 4h4v16H4zM10 4h4v16h-4zM16 5l4-1 3 15-4 1z',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-3-16-2 20',
  inspect: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm4.5 11 5 5M8 10.5h5',
  forge: 'M4 8h11a5 5 0 0 0 5-3v5a6 6 0 0 1-6 5v2h3v3H7v-3h3v-3a6 6 0 0 1-6-6Z',
  test: 'M8 3h8m-2 0v7l6 8a2 2 0 0 1-2 3H6a2 2 0 0 1-2-3l6-8V3m-3 13h10',
  history: 'M3 12a9 9 0 1 1 3 6.7M3 5v7h7m2-5v5l3 2',
  pause: 'M8 5v14m8-14v14',
  play: 'm8 5 11 7-11 7V5Z',
  restart: 'M20 9a8 8 0 1 0 0 6M20 3v6h-6',
} as const;
function Icon({ name }: { name: keyof typeof ICONS }) {
  return <svg aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[name]} /></svg>;
}

export type MenuPick = 'edit' | 'wishes' | 'assets' | 'references' | 'code' | 'inspect' | 'test' | 'history' | 'builders' | 'board' | 'multiplayer' | 'details' | 'token' | 'budget' | 'release' | 'community';
const BUILD: [MenuPick & keyof typeof ICONS, string][] = [['edit', 'Edit world'], ['assets', 'Library'], ['references', 'References'], ['code', 'Code'], ['inspect', 'Inspect'], ['wishes', 'Wishes'], ['history', 'History']];
const PROJECT: [MenuPick, string, boolean?][] = [['builders', 'Builders'], ['board', 'Wish board'], ['multiplayer', 'Multiplayer', true], ['details', 'Details', true], ['community', 'Community', true], ['token', 'Token', true], ['budget', 'Budget', true]];

/** Everything that is not playing or wishing. It is out of sight until asked for, so the game has the whole screen. */
export function StudioMenu({ corner, game, owner, playing, players, open, paused, canPublish, canTest, unsaved, here, onPick, onPause, onRestart, onClose, children }: {
  corner: boolean; game: Game; owner: boolean; playing?: number; players: number; open: string; paused: boolean; canPublish: boolean; canTest: boolean; unsaved: boolean; here: ReactNode;
  onPick(what: MenuPick): void; onPause(): void; onRestart(): void; onClose(): void; children: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest?.('#studio-menu, .studio-more')) close.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close.current(); opener?.focus(); } };
    // A click in the game never reaches this page; losing focus to its frame is how it shows.
    const blur = () => { if (document.activeElement?.tagName === 'IFRAME') close.current(); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    window.addEventListener('blur', blur);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); window.removeEventListener('blur', blur); };
  }, []);
  return (
    <section id="studio-menu" className={`studio-menu${corner ? ' from-corner' : ''}`} aria-label="Studio menu" ref={box} tabIndex={-1}>
      <header>
        <strong>{game.title}</strong>
        <small>Draft v{game.draft} · Playing {playing ? `v${playing}` : '—'} · {game.live === null ? 'Not published' : `Published v${game.live}`}{players > 0 ? ` · ${players} playing` : ''}</small>
        {here}
        {owner && <button className="primary" data-tour="publish" disabled={!canPublish} onClick={() => onPick('release')}>{game.live === game.draft ? 'Published' : 'Publish'}</button>}
      </header>
      <div className="studio-menu-tools" role="group" aria-label="Build">
        {BUILD.map(([d, label]) => {
          const lost = d === 'code' && unsaved;
          return <button key={d} data-tour={d === 'edit' ? 'edit' : undefined} aria-pressed={open === d} aria-label={lost ? 'Code, not saved' : undefined} onClick={() => onPick(d)}><Icon name={d === 'edit' && open === d ? 'play' : d} />{lost ? <span className="code-unsaved">Code <small><span aria-hidden="true">● </span>not saved</small></span> : d === 'edit' && open === d ? 'Play' : label}</button>;
        })}
        <Link className="button" href={`/forge?game=${game.id}`}><Icon name="forge" />Forge</Link>
        <button aria-pressed={open === 'test'} disabled={!canTest} onClick={() => onPick('test')}><Icon name="test" />Test my game</button>
        <button onClick={onPause}><Icon name={paused ? 'play' : 'pause'} />{paused ? 'Resume' : 'Pause'}</button>
        <button onClick={onRestart}><Icon name="restart" />Restart</button>
      </div>
      <div className="studio-menu-tools" role="group" aria-label="Project">
        {game.live !== null && <button aria-pressed={open === 'release'} onClick={() => onPick('release')}>Share</button>}
        {PROJECT.filter(([, , mine]) => owner || !mine).map(([d, label]) => <button key={d} aria-pressed={open === d} onClick={() => onPick(d)}>{label}</button>)}
      </div>
      {children}
      <nav aria-label="Leave the studio"><Link href="/games">Projects</Link><Link href="/discover">Discover</Link><Link href="/packs">Marketplace</Link><Link href="/docs">Docs</Link><Link href="/me">Account</Link></nav>
    </section>
  );
}
