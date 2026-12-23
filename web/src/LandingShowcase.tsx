import { useId, useState } from 'react';
import { playPath, type Game, type Template } from './api.ts';
import { art, coverUrl } from './GameCards.tsx';
import { TEMPLATE_ART } from './creator-state.ts';
import { Link } from './router.tsx';
import './landing-showcase.css';

function Arrow({ diagonal = false }: { diagonal?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" width="18" height="18" aria-hidden="true" focusable="false">
      {diagonal ? <path d="M6 18 18 6M8 6h10v10" /> : <path d="M4 12h15m-6-6 6 6-6 6" />}
    </svg>
  );
}
const validCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Editorial discovery, below the brand's hero. Never feature a placeholder game
 * or a draft, and never manufacture activity when there is no published cover. */
export function LandingShowcase({ game }: { game?: Game }) {
  const label = useId();
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const cover = game && !game.unlisted && game.live !== null ? coverUrl(game) : null;
  if (!game || !cover || failedCover === cover) return null;
  const stats = [
    ...(validCount(game.plays) ? [{ name: 'Plays', value: game.plays.toLocaleString() }] : []),
    ...(validCount(game.likes) ? [{ name: 'Likes', value: game.likes.toLocaleString() }] : []),
    ...(validCount(game.hosting?.maxPlayers) && game.hosting.maxPlayers > 0 ? [{ name: 'Max per room', value: game.hosting.maxPlayers.toLocaleString() }] : []),
  ];

  return (
    <section className="landing-feature" aria-labelledby={label}>
      <div className="landing-feature__card">
        <div className="landing-feature__copy">
          <div className="landing-feature__eyebrow">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <path d="M12 1.5 14.8 9.2l7.7 2.8-7.7 2.8-2.8 7.7-2.8-7.7-7.7-2.8 7.7-2.8L12 1.5Z" fill="currentColor" />
            </svg>
            <span>Featured world</span>
          </div>
          <h2 id={label}>{game.title}</h2>
          {game.blurb && <p className="landing-feature__blurb">{game.blurb}</p>}
          {stats.length > 0 && (
            <dl className="landing-feature__stats">
              {stats.map(stat => (
                <div key={stat.name}>
                  <dt>{stat.name}</dt>
                  <dd>{stat.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="landing-feature__actions">
            <Link className="button primary large landing-feature__play" href={playPath(game)}>
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 4.5v15l12-7.5L8 4.5Z" /></svg>
              Play world
              <Arrow />
            </Link>
            <span className="landing-feature__origin">{game.remixOf ? 'Community remix' : 'Original world'}</span>
          </div>
        </div>
        <Link className="landing-feature__media" href={playPath(game)} aria-label={`Play ${game.title}`} style={art(game.id)}>
          <img src={cover} alt="" width="1280" height="720" loading="lazy" decoding="async" onError={() => setFailedCover(cover)} />
          <span className="landing-feature__media-mark" aria-hidden="true"><Arrow diagonal /></span>
        </Link>
      </div>
    </section>
  );
}

/** Only render starter cards actually returned by the templates API. An empty
 * array can mean a pending request or no templates; keep creation available. */
export function LandingStarters({ templates }: { templates: Template[] }) {
  const label = useId();
  return (
    <section className="landing-starters" aria-labelledby={label}>
      <div className="landing-starters__heading">
        <div>
          <span className="landing-starters__eyebrow">Creator starting points</span>
          <h2 id={label}>Playable starting worlds</h2>
          <p>Choose a template to open the create form. Selecting it does not send an AI request.</p>
          <p className="landing-starters__art-note">Starter images are concept illustrations, not gameplay captures.</p>
        </div>
        <Link className="button landing-starters__custom" href="/create">
          Describe your own <Arrow />
        </Link>
      </div>
      {templates.length ? (
        <ul className="landing-starters__grid">
          {templates.map(template => (
            <li key={template.name}>
              <Link className="landing-starter" href={`/create?template=${encodeURIComponent(template.name)}`}>
                <div className="landing-starter__art" style={art(template.name)}>
                  {Object.hasOwn(TEMPLATE_ART, template.name) && (
                    <>
                      <img src={TEMPLATE_ART[template.name]} alt="" width="640" height="360" loading="lazy" decoding="async" />
                      <span className="landing-starter__concept">Concept art</span>
                    </>
                  )}
                  <span className="landing-starter__glyph" aria-hidden="true"><Arrow diagonal /></span>
                </div>
                <div className="landing-starter__body">
                  <h3>{template.title}</h3>
                  {template.blurb && <p>{template.blurb}</p>}
                  <span className="landing-starter__action">Choose starter <Arrow /></span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="landing-starters__empty" role="status">
          <svg viewBox="0 0 32 32" fill="none" width="42" height="42" aria-hidden="true" focusable="false">
            <path d="m16 3 12 7v12l-12 7-12-7V10l12-7Zm0 14 12-7M16 17 4 10m12 7v12" />
          </svg>
          <div><strong>Starting worlds will appear here when available.</strong><p>You can still describe an original idea to begin.</p></div>
        </div>
      )}
    </section>
  );
}
