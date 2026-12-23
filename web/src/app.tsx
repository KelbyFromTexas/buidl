import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { api } from './api.ts';
import { auth, become, initAuth, privyFailed, requireUser, signOut, type Config } from './auth.ts';
import { CommandPalette } from './CommandPalette.tsx';
import { Cubes } from './Cubes.tsx';
import { Create } from './pages/Create.tsx';
import { Games } from './pages/Games.tsx';
import { Dev } from './pages/Dev.tsx';
import { Home } from './pages/Home.tsx';
import { Join } from './pages/Join.tsx';
import { Packs } from './pages/Packs.tsx';
import { Play, PlayNamed } from './pages/Play.tsx';
import { Profile } from './pages/Profile.tsx';
import { Studio } from './pages/Studio.tsx';
import { Tools } from './pages/Tools.tsx';
import { Docs } from './pages/Docs.tsx';
import { Link, usePath } from './router.tsx';
import { Notice, SignInDialog } from './ui.tsx';
import { startWallets } from './wallet.ts';
import { WalletDesk } from './WalletDesk.tsx';

const PrivyBridge = lazy(() => import('./PrivyBridge.tsx'));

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

let boot: Promise<Config> | null = null;
const start = () =>
  (boot ??= move().then(api.config).then((config) => {
    restrictFrames(config);
    initAuth(config);
    startWallets(config.networks);
    return config;
  }));

const NAV = [['/', 'Discover'], ['/create', 'Create'], ['/games', 'My Games'], ['/packs', 'Marketplace'], ['/docs', 'Docs']] as const;

export function App() {
  const path = usePath();
  const { user, session, asking, privyWanted, restoring } = auth.use();
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState('');
  const [palette, setPalette] = useState(false);
  useEffect(() => {
    start().then(setConfig, (e) => {
      boot = null;
      setError(e.message);
    });
  }, []);

  const named = /^\/play\/([a-z0-9-]{3,40})\/?$/.exec(path);
  const join = /^\/join\/([a-z0-9]{10})\/?$/.exec(path);
  const game = /^\/([gp])\/([a-z0-9]{10})\/?$/.exec(path);
  return (
    <>
      <header className="shell">
        <Link href="/" className="brand" aria-label="BUIDL home">
          <Cubes size={34} />
          BUIDL
        </Link>
        <nav aria-label="Main">
          {NAV.map(([to, label]) => (
            <Link key={to} href={to} aria-current={path === to ? 'page' : undefined}>{label}</Link>
          ))}
        </nav>
        <span className="spacer" />
        <button className="finder" aria-label="Open command palette" onClick={() => setPalette(true)}>
          <span>Find anything</span>
          <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        {user ? (
          <>
            <Link className="who" href="/me">{user.name}</Link>
            <button
              className="quiet"
              onClick={() => confirm('Sign out? Without a wallet or email on your account, a guest cannot get their games back afterwards.') && void signOut()}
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
      {!config ? (
        <main className="center">
          {error ? <Notice bad>BUIDL is unreachable: {error}. Reload to try again.</Notice> : <p className="muted">Loading BUIDL…</p>}
        </main>
      ) : path === '/' ? (
        <Home key={session} />
      ) : path === '/create' ? (
        <Create key={session} config={config} />
      ) : path === '/games' ? (
        <Games key={session} />
      ) : path === '/dev' ? (
        <Dev />
      ) : path === '/packs' ? (
        <Packs key={session} gameOrigin={config.gameOrigin} />
      ) : path === '/docs' ? (
        <Docs />
      ) : path === '/tools' ? (
        // Discard the one-time key, including any late response, as soon as its owner leaves.
        <Tools key={session} />
      ) : path === '/me' ? (
        <Profile key={session} />
      ) : join ? (
        <Join key={join[1]} id={join[1]!} />
      ) : named ? (
        <PlayNamed key={named[1]} config={config} slug={named[1]!} />
      ) : game?.[1] === 'g' ? (
        <Studio key={`${session}:${game[2]}`} config={config} id={game[2]} />
      ) : game ? (
        <Play key={game[2]} config={config} id={game[2]} />
      ) : (
        <main className="center">
          <Notice>There is nothing behind this door.</Notice>
          <Link className="button" href="/">
            Back home
          </Link>
        </main>
      )}
      {config && <CommandPalette open={palette} onOpen={setPalette} />}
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
