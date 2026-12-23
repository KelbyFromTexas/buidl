import { useState, type FormEvent, type ReactNode } from 'react';
import { ProveWallet } from './WalletDesk.tsx';
import { Cubes } from './Cubes.tsx';
import { auth, cancelSignIn, guestSignIn, randomName, startPrivyLogin } from './auth.ts';

export function SignInDialog({ privy }: { privy: boolean }) {
  const { privyError } = auth.use();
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
  return (
    <div className="veil" onKeyDown={(e) => e.key === 'Escape' && cancelSignIn()}>
      <form className="dialog" onSubmit={submit} role="dialog" aria-modal="true" aria-label="Sign in">
        <Cubes size={56} />
        <h2>Who is building?</h2>
        <label>
          Your name
          <input autoFocus value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
        </label>
        <p className="muted">A guest's games are remembered in this browser only.</p>
        {(error || privyError) && <p className="bad">{error || privyError}</p>}
        <button className="primary" disabled={busy || !name.trim()}>
          Play as guest
        </button>
        {privy && (
          <button type="button" onClick={startPrivyLogin}>
            Sign in with email
          </button>
        )}
        <p className="muted">Or sign in with a Solana wallet:</p>
        <ProveWallet />
        <button type="button" className="quiet" onClick={cancelSignIn}>
          Not now
        </button>
      </form>
    </div>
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
