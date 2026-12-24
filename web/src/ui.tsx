import { useState, type FormEvent, type ReactNode } from 'react';
import { ProveWallet } from './WalletDesk.tsx';
import { Cubes } from './Cubes.tsx';
import { auth, cancelSignIn, guestSignIn, randomName, startPrivyLogin } from './auth.ts';
import { Modal } from './modal.tsx';
import './sitewide-account.css';

export function SignInDialog({ privy }: { privy: boolean }) {
  const { privyError } = auth.use();
  const [name, setName] = useState(randomName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [providerHandoff, setProviderHandoff] = useState(false);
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
  // An email provider mounts its own portal under document.body. Release our
  // native top-layer dialog during that handoff; otherwise the provider's
  // controls would be behind an inert background. If it is dismissed, a
  // visible return action preserves the original waiter's sign-in flow.
  if (providerHandoff && !privyError) return <div className="provider-handoff account-provider-handoff" role="status">
    <p>Continue in the email sign-in window.</p>
    <button onClick={() => setProviderHandoff(false)}>Return to guest sign-in</button>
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
          <button type="button" onClick={() => { setProviderHandoff(true); startPrivyLogin(); }}>
            Sign in with email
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

export function ShareLink({ path }: { path: string }) {
  const url = location.origin + path;
  const [copied, setCopied] = useState(false);
  const share = async () => {
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    } catch {
      // Dismissed or blocked: the link stays selectable in the field.
    }
  };
  return (
    <div className="share">
      <input readOnly value={url} aria-label="Link for friends" onFocus={(e) => e.target.select()} />
      <button onClick={share}>{copied ? 'Copied' : 'Share'}</button>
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
