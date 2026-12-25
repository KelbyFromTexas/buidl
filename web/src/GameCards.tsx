import { playPath, type Game } from './api.ts';
import { Link } from './router.tsx';
import { projectStatus, projectStatusLabel } from './creator-state.ts';
import { genres, modes, styles, readDiscovery } from '../../sdk/discovery.ts';

/** A stable pair of hues per game, standing in for a thumbnail until it has one. */
export function art(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { background: `radial-gradient(circle at 30% 85%, hsl(${h} 62% 38%), transparent 62%), radial-gradient(circle at 82% 12%, hsl(${(h + 80) % 360} 55% 30%), #0c131c 72%)` };
}

export const coverUrl = (g: Game) => (g.live !== null && (g.picture || g.cover) ? `/api/games/${g.id}/cover?v=${g.picture ?? g.cover}` : null);
export const count = (n = 0, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

export function GameCards({ games, mine, list, projectOwner, actions }: { games: Game[]; mine?: boolean; list?: boolean; projectOwner?: string; actions?: boolean }) {
  return (
    <div className={list ? 'rows' : 'grid'}>
      {games.map((g) => {
        const cover = coverUrl(g);
        const state = projectStatus(g);
        const discovery = readDiscovery(g.discovery);
        const shared = !!projectOwner && g.ownerId !== projectOwner;
        const card = (
          <Link key={g.id} className="card game" href={mine ? `/g/${g.id}` : playPath(g)}>
            <div className="art" style={art(g.id)}>
              {cover && <img src={cover} alt="" loading="lazy" />}
              <span className="go">{mine ? 'Open studio' : 'Play'}</span>
            </div>
            <div>
              <h3>{g.title}</h3>
              {!mine && g.by && <small title={g.by} style={{ display: 'block', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>by <bdi>{g.by}</bdi></small>}
              {g.blurb && <p className="muted">{g.blurb}</p>}
              <small>
                {mine ? <b className={`tag is-${state}`}>{projectStatusLabel[state]}</b> : g.remixOf ? 'Remix' : 'Original'}
                {mine && shared && ' · Shared with you'}
                {mine && g.unlisted && state === 'changes' && ' · Unlisted'}
                {!mine && g.hosting?.maxPlayers && ` · Up to ${g.hosting.maxPlayers} per room`}
                {g.live !== null && ` · ${count(g.likes, 'like')} · ${count(g.plays, 'play')}`}
              </small>
              {!mine && !!g.playing && <small className="playing-now">{g.playing.toLocaleString()} playing now</small>}
              {!mine && <small className="creator-public-tags">{[discovery.genre?genres[discovery.genre]:null, discovery.style?styles[discovery.style]:null, ...(discovery.modes??[]).map(m=>modes[m])].filter(Boolean).join(' · ') || 'Categories not specified'}</small>}
            </div>
          </Link>
        );
        return actions && mine ? <article className="project-tile" key={g.id}>{card}<div className="project-actions"><Link className="button" href={`/g/${g.id}`}>Open studio</Link>{g.live!==null && <Link className="button" href={playPath(g)}>Play live</Link>}<Link className="button" href={`/g/${g.id}?view=history`}>History</Link>{!!g.problems && <Link className="project-problems bad" href={`/g/${g.id}?view=test`}>Players had a problem</Link>}</div></article> : card;
      })}
    </div>
  );
}
