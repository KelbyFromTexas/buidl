import { Link } from './router.tsx';
import './landing-story.css';

function PromptDiagram() {
  return <div className="landing-story-visual landing-story-prompt">
    <div className="landing-story-prompt-card">
      <span className="landing-story-visual-label"><i aria-hidden="true" /> Example game idea</span>
      <p>“A moonlit race across floating islands, with checkpoints and a finish line.”</p>
      <span className="landing-story-prompt-mark" aria-hidden="true">✦</span>
    </div>
    <span className="landing-story-caption">Illustrative starting prompt</span>
  </div>;
}

function SceneDiagram() {
  return <div className="landing-story-visual landing-story-scene">
    <svg viewBox="0 0 300 150" fill="none" aria-hidden="true" focusable="false">
      <g stroke="currentColor" strokeOpacity=".28" strokeWidth="1">
        <path d="M25 105 150 35 275 105 150 150Z"/><path d="m50 91 125 49M75 77l125 54M100 63l125 54M125 49l125 59M150 35l125 70M50 114l125-65M75 123l125-60M100 132l125-55M125 141l125-50"/>
      </g>
      <path d="M64 104 112 77 166 104 220 74" stroke="var(--brand-primary)" strokeWidth="2" strokeDasharray="5 5" strokeLinecap="round"/>
      <path d="M97 58 112 49 127 58 112 67Z" fill="#244b49" stroke="var(--brand-primary)"/><path d="M97 58v18l15 9V67m15-9v18l-15 9" fill="#122b2d" stroke="var(--brand-primary)"/>
      <path d="M205 55 220 46 235 55 220 64Z" fill="#675231" stroke="var(--brand-gold)"/><path d="M205 55v18l15 9V64m15-9v18l-15 9" fill="#302819" stroke="var(--brand-gold)"/>
      <circle cx="64" cy="104" r="4.5" fill="var(--brand-primary)"/><circle cx="166" cy="104" r="5" fill="var(--background-deep)" stroke="var(--brand-primary)" strokeWidth="2"/>
      <path d="M150 17v12m-6-6h12M257 43v10m-5-5h10M43 49v8m-4-4h8" stroke="var(--brand-primary)" strokeOpacity=".6" strokeLinecap="round"/>
      <path d="M12 16h30M12 16v18m276-18h-30m30 0v18M12 135h30m-30 0v-18m276 18h-30m30 0v-18" stroke="currentColor" strokeOpacity=".5"/>
    </svg>
    <span className="landing-story-caption">Scene-editing concept illustration</span>
  </div>;
}

function ReleaseDiagram() {
  return <div className="landing-story-visual landing-story-release">
    <div className="landing-story-release-track" aria-hidden="true">
      <span className="landing-story-release-node"><svg viewBox="0 0 32 32" fill="none"><rect x="7" y="6" width="18" height="20" rx="3"/><path d="M12 12h8m-8 4h8m-8 4h5"/></svg></span>
      <span className="landing-story-release-line" />
      <span className="landing-story-release-node landing-story-release-live"><svg viewBox="0 0 32 32" fill="none"><path d="M16 4v24M4 16h24" opacity=".35"/><circle cx="16" cy="16" r="10"/><path d="m12 16 3 3 6-6"/></svg></span>
    </div>
    <div className="landing-story-release-labels"><span>Private draft</span><span>Published world</span></div>
    <span className="landing-story-caption">Illustration of the release workflow</span>
  </div>;
}

/** The public landing story explains real product workflows, never simulated UI actions. */
export function LandingStory() {
  return <section className="landing-story" id="how-it-works" aria-labelledby="landing-story-heading">
    <div className="landing-story-intro">
      <div>
        <p className="landing-story-kicker"><span /> Your idea. Your game.</p>
        <h2 id="landing-story-heading">From a thought<br className="landing-story-break" /> to a playable world.</h2>
      </div>
      <p>Begin with a game idea, then keep shaping it in Studio. You decide what to build, what to change, and when the game is ready to share.</p>
    </div>
    <ol className="landing-story-workflow">
      <li className="landing-story-step">
        <div className="landing-story-step-label"><span>01</span><span>IMAGINE</span></div>
        <PromptDiagram />
        <h3>Describe what you want.</h3>
        <p>Every game begins in the same open field. Ask Genie to shape it or build it by hand. Your AI-generated build can be a starting point, not the final word.</p>
      </li>
      <li className="landing-story-step">
        <div className="landing-story-step-label"><span>02</span><span>BUILD &amp; PLAY</span></div>
        <SceneDiagram />
        <h3>Play it. Make it better.</h3>
        <p>Try your game in Studio, request changes, arrange objects, inspect code and add assets. Test the actual experience before moving on.</p>
      </li>
      <li className="landing-story-step">
        <div className="landing-story-step-label"><span>03</span><span>RELEASE</span></div>
        <ReleaseDiagram />
        <h3>Let other people play.</h3>
        <p>Keep experimenting in your draft, then publish the version you choose. Share a play link and invite friends into your multiplayer world.</p>
      </li>
    </ol>
    <div className="landing-story-quality">
      <div className="landing-story-quality-heading">
        <p className="landing-story-kicker"><span /> Built for iteration</p>
        <h2>A creative workspace,<br /> not a one-shot generator.</h2>
        <p>Good games take iteration. BUIDL gives you the tools to build, evaluate and refine your own work, with AI assistance where it is available.</p>
        <Link className="landing-story-textlink" href="/docs">Explore the game development academy <span aria-hidden="true">↗</span></Link>
      </div>
      <dl className="landing-story-quality-list">
        <div><dt><span aria-hidden="true">◇</span> Make real game systems</dt><dd>Movement, gameplay rules, shared objects and multiplayer building blocks give an idea room to grow.</dd></div>
        <div><dt><span aria-hidden="true">◎</span> Test before sharing</dt><dd>Play the current draft, review test results and use version history to recover earlier work.</dd></div>
        <div><dt><span aria-hidden="true">▧</span> Make it yours</dt><dd>Import assets and work with the scene or code, or discover community packs to extend your project.</dd><dd><Link className="landing-story-textlink" href="/packs">Browse the marketplace <span aria-hidden="true">↗</span></Link></dd></div>
      </dl>
    </div>
  </section>;
}

export function LandingFooter() {
  return <footer className="landing-footer">
    <div className="landing-footer-cta">
      <div><p className="landing-story-kicker"><span /> Make your next move</p><h2>What world will you build?</h2><p>A new project is the first step. Start with your idea or explore the tools.</p></div>
      <div className="landing-footer-actions"><Link className="button primary large" href="/create">Start building <span aria-hidden="true">↗</span></Link><Link className="button large" href="/docs">Learn game development</Link></div>
    </div>
    <div className="landing-footer-bottom">
      <div><Link className="landing-footer-brand" href="/">BUIDL<span aria-hidden="true">.</span></Link><p>AI-assisted game creation.</p></div>
      <nav aria-label="BUIDL footer"><Link href="/create">Create</Link><Link href="/games">My Games</Link><Link href="/discover">Discover</Link><Link href="/packs">Packs</Link><Link href="/docs">Learning library</Link><a href="https://x.com/PumpGameEngine" target="_blank" rel="noreferrer" aria-label="@PumpGameEngine on X"><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ marginRight: 7 }}><path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.67l7.73-8.84L1.25 2.25h6.83l4.71 6.23zm-1.16 17.52h1.83L7.08 4.13H5.12z" /></svg>@PumpGameEngine</a></nav>
    </div>
  </footer>;
}
