import { playPath, type Game } from './api.ts';
import { Link } from './router.tsx';

/** A stable pair of hues per game, standing in for a thumbnail until it has one. */
export function art(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { background: `radial-gradient(circle at 30% 85%, hsl(${h} 62% 38%), transparent 62%), radial-gradient(circle at 82% 12%, hsl(${(h + 80) % 360} 55% 30%), #0c131c 72%)` };
}

export const coverUrl = (g: Game) => (g.live !== null && g.cover ? `/api/games/${g.id}/cover?v=${g.cover}` : null);
export const count = (n = 0, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

export function GameCards({ games, mine, list }: { games: Game[]; mine?: boolean; list?: boolean }) {
  return (
    <div className={list ? 'rows' : 'grid'}>
      {games.map((g) => {
        const cover = coverUrl(g);
        const state = g.live === null ? 'Draft' : g.unlisted ? 'Unlisted' : 'Published';
        return (
          <Link key={g.id} className="card game" href={mine ? `/g/${g.id}` : playPath(g)}>
            <div className="art" style={art(g.id)}>
              {cover && <img src={cover} alt="" loading="lazy" />}
              <span className="go">{mine ? 'Open studio' : 'Play'}</span>
            </div>
            <div>
              <h3>{g.title}</h3>
              {g.blurb && <p className="muted">{g.blurb}</p>}
              <small>
                {mine ? <b className={`tag is-${state.toLowerCase()}`}>{state}</b> : g.remixOf ? 'Remix' : 'Original'}
                {g.live !== null && ` · ${count(g.likes, 'like')} · ${count(g.plays, 'play')}`}
              </small>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
