import { useState } from 'react';
import { Link } from './router.tsx';
import { startTour } from './tour-state.ts';
import './landing-hero.css';

const capabilities = [
  { title: 'Playable 3D worlds', description: 'Real scenes, characters and gameplay.', icon: 'build' },
  { title: 'Iterate in the browser', description: 'Edit, preview and playtest your draft.', icon: 'idea' },
  { title: 'Multiplayer by link', description: 'Share published games with friends.', icon: 'play' },
] as const;

function CapabilityIcon({ type }: { type: typeof capabilities[number]['icon'] }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    {type === 'idea' ? <><path d="M12 2v5m0 10v5M2 12h5m10 0h5M4.9 4.9l3 3m8.2 8.2 3 3M19.1 4.9l-3 3m-8.2 8.2-3 3"/><path d="M12 7.5 16.5 12 12 16.5 7.5 12Z"/></> : type === 'build' ? <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9m-4-11.25 8-4.5"/></> : <><path d="M3 19v-2.5A4.5 4.5 0 0 1 7.5 12h3a4.5 4.5 0 0 1 4.5 4.5V19m3-7a4.5 4.5 0 0 1 3 4.25V19"/><circle cx="9" cy="6.5" r="3.5"/><path d="M16.5 3.3a3.5 3.5 0 0 1 0 6.4"/></>}
  </svg>;
}

/** Contract address of the platform's own coin. */
const COIN = '9GkAnhVPSVuW67G7if6yCftTGHvoRmdu2fmiR2wwpump';

function CoinAddress() {
  const [said, setSaid] = useState('Copy');
  const copy = async () => {
    // Without clipboard permission the address can still be selected by hand.
    try { await navigator.clipboard.writeText(COIN); setSaid('Copied'); } catch { setSaid('Select it'); }
    setTimeout(() => setSaid('Copy'), 2000);
  };
  return <div className="landing-hero-coin"><span>CA</span><code>{COIN}</code><button type="button" onClick={() => void copy()} aria-label="Copy contract address"><span aria-live="polite">{said}</span></button></div>;
}

/** Public product hero; no network calls, generation, selected-world state or fabricated metrics. */
export function LandingHero() {
  return (
    <section className="landing-hero" aria-labelledby="landing-title">
      <div className="landing-hero-inner">
        <div className="landing-hero-main">
          <div className="landing-hero-copy">
            <p className="landing-hero-kicker"><span aria-hidden="true" />BUIDL <span className="landing-hero-kicker-divider" aria-hidden="true">/</span> Game creation platform</p>
            <h1 id="landing-title">Build the game<br className="landing-hero-desktop-break" /> you <em>wish existed.</em></h1>
            <p className="landing-hero-description">Turn your ideas into playable 3D worlds. Build with Genie, create your own gameplay, and invite friends to explore what you make.</p>
            <div className="landing-hero-actions">
              <Link className="button primary landing-hero-primary" href="/create">Start building <span aria-hidden="true">↗</span></Link>
              <a className="button landing-hero-secondary" href="#worlds">Explore worlds <span aria-hidden="true">↓</span></a>
            </div>
            <p className="landing-hero-note"><Link className="landing-hero-starter" href="/create?mode=manual">Start in the open field ↗</Link><span aria-hidden="true"> · </span>No AI request required. <button type="button" className="landing-hero-tour" onClick={startTour}>New here? Show me how</button></p>
            <CoinAddress />
          </div>
          <figure className="landing-hero-visual">
            <div className="landing-hero-image-wrap">
              <img src="/art/hero-pump-engine.webp" alt="Pump Engine: an illustrated world with floating islands, a flying ship and a maker holding a luminous cube" width={2172} height={724} fetchPriority="high" decoding="async" />
            </div>
            <figcaption><span className="landing-hero-caption-dot" aria-hidden="true" /> Pump Engine concept art <span className="landing-hero-caption-right">IMAGINATION INTO PLAY</span></figcaption>
          </figure>
        </div>
        <ul className="landing-hero-capabilities" aria-label="BUIDL capabilities">
          {capabilities.map(capability => (
            <li key={capability.icon}>
              <div className="landing-hero-cap-icon"><CapabilityIcon type={capability.icon} /></div>
              <div className="landing-hero-cap-copy"><strong>{capability.title}</strong><span>{capability.description}</span></div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
