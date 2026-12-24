import { useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { ProveWallet } from './WalletDesk.tsx';
import { Cubes } from './Cubes.tsx';
import { auth, cancelSignIn, guestSignIn, randomName, startPrivyLogin } from './auth.ts';
import { Modal } from './modal.tsx';
import { copyHelp } from './release-words.ts';
import './sitewide-account.css';

export function SignInDialog({ privy }: { privy: boolean }) {
  const { privyError, privyOpen } = auth.use();
  const [name, setName] = useState(randomName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await guestSignIn(name.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  // The sign-in provider mounts its own portal under document.body. Release our
  // native top-layer dialog during that handoff; otherwise the provider's
  // controls would be behind an inert background. Closing it brings
  // this dialog back; the return action is for when it never appears.
  if (privyOpen && !privyError) return <div className="provider-handoff account-provider-handoff" role="status">
    <p>Continue in the sign-in window.</p>
    <button onClick={() => auth.set({ privyOpen: false })}>Return to guest sign-in</button>
    <button className="quiet" onClick={cancelSignIn}>Cancel sign-in</button>
  </div>;
  return (
    <Modal label="Sign in" onDismiss={cancelSignIn}>
      <form className="dialog account-dialog account-sign-in" onSubmit={submit}>
        <header className="account-dialog-header">
          <div className="account-dialog-mark"><Cubes size={56} /></div>
          <p className="account-kicker">Your BUIDL account</p>
          <h2>Who is building?</h2>
        </header>
        <label>
          Your name
          <input data-initial-focus value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
        </label>
        <p className="muted">A guest's games are remembered in this browser only.</p>
        {(error || privyError) && <p className="bad" role="alert">{error || privyError}</p>}
        <button className="primary" data-tour="guest" disabled={busy || !name.trim()}>
          Play as guest
        </button>
        {privy && (
          <button type="button" onClick={startPrivyLogin}>
            Sign in with Google or email
          </button>
        )}
        <p className="muted account-dialog-divider">Or sign in with a Solana wallet:</p>
        <ProveWallet />
        <button type="button" className="quiet" onClick={cancelSignIn}>
          Not now
        </button>
      </form>
    </Modal>
  );
}

// Said to screen readers only. Kept in the page while empty, or the first words are not announced.
const unseen: CSSProperties = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' };

export function ShareLink({ path }: { path: string }) {
  const url = location.origin + path;
  const field = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState<'' | 'copied' | 'blocked'>('');
  const share = async () => {
    const touch = matchMedia('(pointer: coarse)').matches;
    setSaid('');
    try {
      if (navigator.share && touch) await navigator.share({ url });
      else {
        await navigator.clipboard.writeText(url);
        setSaid('copied');
        setTimeout(() => setSaid((s) => s === 'copied' ? '' : s), 1500);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return; // the share window was closed
      field.current?.focus();
      field.current?.select();
      setSaid('blocked');
    }
  };
  // The field gives way first; where even that is not enough, the button takes its own row.
  return (
    <div className="share" style={{ flexWrap: 'wrap', position: 'relative' }}>
      <input ref={field} readOnly value={url} aria-label="Link for friends" style={{ flex: '1 1 160px', minWidth: 0 }} onFocus={(e) => e.target.select()} />
      <button onClick={share} style={{ flex: 'none', whiteSpace: 'nowrap', minWidth: '6em' }}>{said === 'copied' ? 'Copied' : 'Share'}</button>
      <small aria-live="polite" style={said === 'blocked' ? { flexBasis: '100%' } : unseen}>{said === 'copied' ? 'Copied' : said === 'blocked' ? copyHelp(matchMedia('(pointer: coarse)').matches) : ''}</small>
    </div>
  );
}

export function Notice({ children, bad }: { children: ReactNode; bad?: boolean }) {
  return (
    <div className={bad ? 'notice bad' : 'notice'} role={bad ? 'alert' : 'status'}>
      {children}
    </div>
  );
}
