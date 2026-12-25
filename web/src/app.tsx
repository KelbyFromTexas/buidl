import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api.ts';
import { auth, become, initAuth, privyFailed, remembered, requireUser, signOut, type Config } from './auth.ts';
import { CommandPalette } from './CommandPalette.tsx';
import './player-settings.ts'; // every page with a game in it answers the game with the player's sound and look speed
import { Cubes } from './Cubes.tsx';
import { Link, usePath } from './router.tsx';
import { Notice, SignInDialog } from './ui.tsx';
import { offersTour, tour } from './tour-state.ts';
import { startWallets } from './wallet.ts';
import { WalletDesk } from './WalletDesk.tsx';
import './creator.css';
import './landing-shell.css';
import './sitewide.css';
import './social/community.css';

const Tour = lazy(() => import('./Tour.tsx'));
const PrivyBridge = lazy(() => import('./PrivyBridge.tsx'));
// Download the current route only. The creator's edit/hosting/token panels
// are not dependencies of someone browsing or playing a public world.
const Home = lazy(() => import('./pages/Home.tsx').then(m => ({ default: m.Home })));
const Create = lazy(() => import('./pages/Create.tsx').then(m => ({ default: m.Create })));
const Games = lazy(() => import('./pages/Games.tsx').then(m => ({ default: m.Games })));
const Dev = lazy(() => import('./pages/Dev.tsx').then(m => ({ default: m.Dev })));
const Join = lazy(() => import('./pages/Join.tsx').then(m => ({ default: m.Join })));
const Packs = lazy(() => import('./pages/Packs.tsx').then(m => ({ default: m.Packs })));
const Mods = lazy(() => import('./pages/Mods.tsx').then(m => ({ default: m.Mods })));
const Play = lazy(() => import('./pages/Play.tsx').then(m => ({ default: m.Play })));
const PlayNamed = lazy(() => import('./pages/Play.tsx').then(m => ({ default: m.PlayNamed })));
const Profile = lazy(() => import('./pages/Profile.tsx').then(m => ({ default: m.Profile })));
const Studio = lazy(() => import('./pages/Studio.tsx').then(m => ({ default: m.Studio })));
const Tools = lazy(() => import('./pages/Tools.tsx').then(m => ({ default: m.Tools })));
const Forge = lazy(() => import('./pages/Forge.tsx').then(m => ({ default: m.Forge })));
const Docs = lazy(() => import('./pages/Docs.tsx').then(m => ({ default: m.Docs })));
const SocialDiscovery = lazy(()=>import('./social/Discovery.tsx').then(m=>({default:m.SocialDiscovery})));
const SocialProfiles = lazy(()=>import('./social/Profiles.tsx').then(m=>({default:m.SocialProfiles})));
const SocialParties = lazy(()=>import('./social/Parties.tsx').then(m=>({default:m.SocialParties})));
const SocialChat = lazy(()=>import('./social/Chat.tsx').then(m=>({default:m.SocialChat})));
const SocialEvents = lazy(()=>import('./social/Events.tsx').then(m=>({default:m.SocialEvents})));
const COMMUNITY_NAV = [['/discover','Live worlds'],['/parties','Parties'],['/players','Players'],['/chat','Chat'],['/events','Events']] as const;


class RouteBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <main className="center sitewide-state"><div className="sitewide-state-card"><Cubes size={62} state="sad" /><p className="sitewide-kicker">Page unavailable</p><h1>Try again.</h1><Notice bad>This page could not load. Your saved games are still on the server.</Notice><button className="primary" onClick={() => location.reload()}>Reload page</button></div></main> : this.props.children;
  }
}

/** The tour is a helper: if it breaks, the page goes on without it. */
class TourBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

class PrivyBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    privyFailed('Wallet sign-in could not load. You can still play as a guest.');
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Only the game origin (and Privy's own frames) may be framed, so a game cannot navigate elsewhere. */
function restrictFrames(config: Config) {
  const allowed = [new URL(config.gameOrigin).origin];
  if (config.privyAppId)
    allowed.push('https://auth.privy.io', 'https://verify.walletconnect.com', 'https://verify.walletconnect.org', 'https://challenges.cloudflare.com');
  const meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = `frame-src ${allowed.join(' ')}`;
  document.head.append(meta);
}

/** A link from whoever runs the site, that signs this browser in to an account that is already here. */
async function move(): Promise<void> {
  const code = /^#move=([\w.-]+)$/.exec(location.hash)?.[1];
  if (!code) return;
  history.replaceState(null, '', location.pathname); // it works once, and has no business in the history
  if (!confirm('Use the account from this link in this browser? Only say yes if you asked for the link.')) return;
  const { token, user } = await api.move(code);
  become(token, user);
}

/** The site has a new address: go there, on the same page, and take the account along. Resolves with false if this is the address. */
async function goToNewAddress(config: Config): Promise<boolean> {
  if (!config.oldOrigins?.includes(location.origin)) return false;
  const rest = location.hash.slice(1);
  let hash = location.hash;
  // An account signed in with Privy signs in again there; the others live only in this browser's storage.
  if (remembered() === 'guest') {
    try { hash = `#moved=${(await api.moveCode()).code}${rest ? `~${rest}` : ''}`; } catch { /* the session ran out */ }
  }
  location.replace(config.appOrigin + location.pathname + location.search + hash);
  return true;
}

/** Coming from the old address with an account. */
async function arrive(): Promise<void> {
  const [, code, rest] = /^#moved=([\w.-]+)(?:~(.*))?$/.exec(location.hash) ?? [];
  if (!code) return;
  history.replaceState(null, '', location.pathname + location.search + (rest ? `#${rest}` : ''));
  if (remembered()) return; // somebody is signed in here already
  // Asked, because anybody can make a link like this to their own account.
  if (!confirm(`BUIDL has moved to ${location.host}. Stay signed in here? Say no if you did not come from the old address.`)) return;
  const { token, user } = await api.move(code);
  become(token, user);
}

let boot: Promise<Config> | null = null;
const start = () =>
  (boot ??= move().then(() => arrive().catch(() => { /* too late or used: they can sign in */ })).then(api.config).then(async (config) => {
    if (await goToNewAddress(config)) return new Promise<Config>(() => {}); // the page is leaving
    restrictFrames(config);
    initAuth(config);
    startWallets(config.networks);
    return config;
  }));

const NAV = [['/discover', 'Discover'], ['/games', 'My Games'], ['/create', 'Create'], ['/forge', 'Forge'], ['/packs', 'Packs'], ['/docs', 'Docs']] as const;

export function App() {
  const path = usePath();
  const { user, session, asking, privyWanted, restoring } = auth.use();
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState('');
  const [palette, setPalette] = useState(false);
  const guide = tour.use();
  const prevPath = useRef(path);
  const links = useRef<HTMLElement>(null);
  // In a narrow one-row header the links may scroll in their own strip: keep the current page's link in view.
  useEffect(() => {
    const strip = links.current!;
    const show = () => {
      const link = strip.querySelector('[aria-current]');
      if (!link) return;
      const s = strip.getBoundingClientRect(), l = link.getBoundingClientRect();
      if (l.left < s.left) strip.scrollLeft += l.left - s.left - 4;
      else if (l.right > s.right) strip.scrollLeft += l.right - s.right + 4;
    };
    const resized = new ResizeObserver(show);
    // the links too: when the site's font arrives they change width, and the strip may not
    for (const el of [strip, ...strip.children]) resized.observe(el);
    show();
    return () => resized.disconnect();
  }, [path]);
  useEffect(() => {
    // Focus only after a deliberate route change, never on first load or on query-only edits.
    const changed = prevPath.current !== path;
    prevPath.current = path;
    let pending = changed;
    const prepare = () => {
      const main = [...document.querySelectorAll<HTMLElement>('#root > main')].find(el => el.style.display !== 'none' && el.dataset.routeLoading !== 'true');
      if (!main || main.dataset.routeLoading === 'true') return;
      main.id = 'main-content';
      main.tabIndex = -1;
      if (pending) { pending = false; main.focus({ preventScroll: true }); }
    };
    prepare();
    const observer = new MutationObserver(prepare);
    const root = document.getElementById('root');
    if (root) observer.observe(root, { childList: true });
    return () => observer.disconnect();
  }, [path]);
  useEffect(() => {
    start().then(setConfig, (e) => {
      boot = null;
      setError(e.message);
    });
  }, []);

  const named = /^\/play\/([a-z0-9-]{3,40})\/?$/.exec(path);
  const join = /^\/join\/([a-z0-9]{10})\/?$/.exec(path);
  const game = /^\/([gp])\/([a-z0-9]{10})\/?$/.exec(path);
  const inStudio = game?.[1] === 'g';
  const inPlayer = !!named || game?.[1] === 'p';
  const community = path==='/community'||COMMUNITY_NAV.some(([to])=>to===path);
  const active = community||path==='/'?'/discover':(path === '/mods'||path === '/mods/') ? '/packs' : inStudio || path === '/games' ? '/games' : named || join || game?.[1] === 'p' ? '/discover' : path;
  return (
    <>
      <a className="creator-skip" href="#main-content">Skip to content</a>
      <header className={`shell creator-shell landing-shell${inStudio ? ' in-studio' : ''}${inStudio || inPlayer ? ' workspace-shell' : ''}`}>
        <Link href="/" className="brand" aria-label="BUIDL home">
          <Cubes size={34} />
          BUIDL
        </Link>
        <nav aria-label="Main" ref={links}>
          {NAV.map(([to, label]) => (
            <Link key={to} href={to} aria-current={active === to ? (path === to ? 'page' : 'location') : undefined} className={to === '/create' ? 'create-nav' : undefined} data-tour={to === '/create' ? 'create' : undefined}>{label}</Link>
          ))}
        </nav>
        <span className="spacer" />
        <button className="finder" aria-label="Find anything" onClick={() => setPalette(true)}>
          <svg className="finder-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></svg>
          <span>Find anything</span>
          <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        {user ? (
          <>
            <Link className="who" href="/me" aria-current={path === '/me' ? 'page' : undefined}>{user.name}</Link>
            <button
              className="quiet"
              onClick={() => confirm('Sign out? Without a wallet, Google or email on your account, a guest cannot get their games back afterwards.') && void signOut()}
            >
              Sign out
            </button>
          </>
        ) : (
          config && (
            <button className="quiet" disabled={restoring} onClick={() => void requireUser().catch(() => {})}>
              {restoring ? 'Signing in…' : 'Sign in'}
            </button>
          )
        )}
      </header>
      {community&&<nav className="community-nav" aria-label="Community"><span className="community-nav__label">Community</span>{COMMUNITY_NAV.map(([to,label])=><Link key={to} href={to} aria-current={path===to||(path==='/community'&&to==='/discover')?'page':undefined}>{label}</Link>)}</nav>}
      <RouteBoundary key={path}><Suspense fallback={<main className="center route-loading sitewide-state" data-route-loading="true" aria-busy="true"><div className="sitewide-state-card"><Cubes size={62} state="planning" /><p className="sitewide-kicker">BUIDL</p><p role="status">Opening page…</p></div></main>}>
      {!config ? (
        <main className="center sitewide-state" data-route-loading={error ? undefined : 'true'} aria-busy={!error}>
          <div className="sitewide-state-card"><Cubes size={62} state={error ? 'sad' : 'planning'} /><p className="sitewide-kicker">BUIDL</p>
          {error ? <><h1>Connection interrupted.</h1><Notice bad>BUIDL is unreachable: {error}. Reload to try again.</Notice><button className="primary" onClick={() => location.reload()}>Reload page</button></> : <p role="status" className="muted">Loading BUIDL…</p>}</div>
        </main>
      ) : path === '/' ? (
        <Home key={session} />
      ) : path==='/discover'||path==='/community' ? (
        <SocialDiscovery key={session}/>
      ) : path==='/parties' ? (
        <SocialParties key={session}/>
      ) : path==='/players' ? (
        <SocialProfiles key={session}/>
      ) : path==='/chat' ? (
        <SocialChat key={session}/>
      ) : path==='/events' ? (
        <SocialEvents key={session}/>
      ) : path === '/create' ? (
        <Create key={session} config={config} />
      ) : path === '/games' ? (
        <Games key={session} />
      ) : path === '/dev' ? (
        <Dev />
      ) : path === '/mods' || path === '/mods/' ? (
        <Mods />
      ) : path === '/packs' ? (
        <Packs key={session} gameOrigin={config.gameOrigin} />
      ) : path === '/forge' ? (
        // not keyed by session: signing in halfway must not throw an unsaved model away
        <Forge config={config} />
      ) : path === '/docs' ? (
        <Docs />
      ) : path === '/tools' ? (
        // Discard the one-time key, including any late response, as soon as its owner leaves.
        <Tools key={session} />
      ) : path === '/me' ? (
        <Profile key={session} emailEnabled={!!config.privyAppId} />
      ) : join ? (
        <Join key={join[1]} id={join[1]!} />
      ) : named ? (
        <PlayNamed key={named[1]} config={config} slug={named[1]!} />
      ) : game?.[1] === 'g' ? (
        <Studio key={`${session}:${game[2]}`} config={config} id={game[2]} />
      ) : game ? (
        <Play key={game[2]} config={config} id={game[2]} />
      ) : (
        <main className="center sitewide-state">
          <div className="sitewide-state-card"><Cubes size={76} state="idle" /><p className="sitewide-kicker">404 / World not found</p><h1>Uncharted territory.</h1>
          <Notice>There is nothing behind this door.</Notice><Link className="button primary large" href="/">Back home</Link></div>
        </main>
      )}
      </Suspense></RouteBoundary>
      {config && <CommandPalette open={palette} onOpen={setPalette} context={inStudio || path === '/games' || path === '/create' ? 'creator' : 'discover'} />}
      {config && !restoring && (guide.status === 'on' || offersTour(guide, path, user?.id)) && <TourBoundary><Suspense fallback={null}><Tour config={config} /></Suspense></TourBoundary>}
      <WalletDesk />
      {asking && <SignInDialog privy={!!config?.privyAppId} />}
      {privyWanted && config?.privyAppId && (
        <PrivyBoundary>
          <Suspense fallback={null}>
            <PrivyBridge appId={config.privyAppId} />
          </Suspense>
        </PrivyBoundary>
      )}
    </>
  );
}
