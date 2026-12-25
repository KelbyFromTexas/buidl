import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { playPath, type Game } from './api.ts';
import { auth } from './auth.ts';
import { readLaunch, writeLaunch } from './creator-state.ts';
import { exampleMayReplace, ideaLimit, startDraft, startExamples } from './landing-start.ts';
import { Link, navigate } from './router.tsx';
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
export const COIN = '9GkAnhVPSVuW67G7if6yCftTGHvoRmdu2fmiR2wwpump';

function CoinAddress() {
  const [said, setSaid] = useState('Copy');
  const copy = async () => {
    // Without clipboard permission the address can still be selected by hand.
    try { await navigator.clipboard.writeText(COIN); setSaid('Copied'); } catch { setSaid('Select it'); }
    setTimeout(() => setSaid('Copy'), 2000);
  };
  return <div className="landing-hero-coin"><span>CA</span><code>{COIN}</code><button type="button" onClick={() => void copy()} aria-label="Copy contract address"><span aria-live="polite">{said}</span></button></div>;
}

const ideaKey = () => auth.get().user?.id ?? 'signed-out';

/** The idea box. It only keeps the words in this tab and opens Create: nothing is made or sent here. */
function IdeaStart({ play }: { play?: Game }) {
  const { user, restoring } = auth.use();
  const [text, setText] = useState(() => auth.get().restoring ? '' : readLaunch(ideaKey()).text);
  const [waiting, setWaiting] = useState(false);
  const typed = useRef(false);
  const edit = (value: string) => { typed.current = true; setText(value); };
  // Once we know who is here, show the idea they kept, unless the box was already used.
  useEffect(() => {
    if (!restoring && !typed.current) setText(readLaunch(ideaKey()).text);
  }, [user?.id, restoring]);
  const go = () => {
    // The account is read now, after any sign-in being restored, so the idea goes to the right one.
    const key = ideaKey();
    if (text.trim()) writeLaunch(key, startDraft(readLaunch(key), text));
    navigate('/create');
  };
  useEffect(() => { if (waiting && !restoring) go(); }, [waiting, restoring]);
  const submit = (e: FormEvent | KeyboardEvent) => {
    e.preventDefault();
    if (waiting) return;
    if (auth.get().restoring) setWaiting(true);
    else go();
  };
  const replaceable = exampleMayReplace(text);
  // Cut by characters, so an emoji is never split in half.
  const letters = Array.from(play?.title ?? '');
  const title = letters.length > 36 ? `${letters.slice(0, 35).join('')}…` : play?.title;
  return (
    <form className="landing-hero-start" onSubmit={submit}>
      <label htmlFor="landing-idea">What game do you want to make?</label>
      <textarea
        id="landing-idea"
        rows={2}
        maxLength={ideaLimit}
        placeholder="A race on floating islands where you collect stars…"
        value={text}
        readOnly={waiting}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          // Enter that finishes composing a character (keyCode 229 in Safari) is left to the input method.
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) submit(e);
        }}
      />
      <p className="landing-hero-hint">Your game starts in a wide open field. Nothing is published until you say so.</p>
      <div className="landing-hero-actions">
        <button type="submit" className="button primary landing-hero-primary" disabled={waiting}>{waiting ? 'One moment…' : <>Make my game <span aria-hidden="true">↗</span></>}</button>
        {play ? <Link className="button landing-hero-secondary" href={playPath(play)} aria-describedby="landing-play-note">Play now <span aria-hidden="true">▶</span></Link>
          : <a className="button landing-hero-secondary" href="#worlds">Explore worlds <span aria-hidden="true">↓</span></a>}
        {/* Always there, so the sentence has its place before the worlds have loaded. */}
        <p id="landing-play-note" className="landing-hero-play-note">{play && `Play “${title}” in your browser. No account needed.`}</p>
      </div>
      <div className="landing-hero-examples" role="group" aria-label="Example ideas">
        <span>Or try:</span>
        {startExamples.map((idea) => <button type="button" key={idea.title} disabled={!replaceable || waiting} aria-pressed={text === idea.text} onClick={() => edit(idea.text)}>{idea.title}</button>)}
      </div>
    </form>
  );
}

/** Public product hero with the idea box. It makes no network calls or fabricated metrics; the game
 * to play is chosen by the page from the worlds it has already loaded. */
export function LandingHero({ play }: { play?: Game }) {
  return (
    <section className="landing-hero" aria-labelledby="landing-title">
      <div className="landing-hero-inner">
        <div className="landing-hero-main">
          <div className="landing-hero-copy">
            <p className="landing-hero-kicker"><span aria-hidden="true" />BUIDL <span className="landing-hero-kicker-divider" aria-hidden="true">/</span> Game creation platform</p>
            <h1 id="landing-title">Build the game<br className="landing-hero-desktop-break" /> you <em>wish existed.</em></h1>
            <p className="landing-hero-description">Turn your ideas into playable 3D worlds.<span className="landing-hero-description-more"> Build with Genie, create your own gameplay, and invite friends to explore what you make.</span></p>
            <IdeaStart play={play} />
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
