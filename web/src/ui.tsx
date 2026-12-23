import { useState, type FormEvent, type ReactNode } from 'react';
import { ProveWallet } from './WalletDesk.tsx';
import { auth, cancelSignIn, guestSignIn, randomName, startPrivyLogin } from './auth.ts';

export function Lamp({ size = 28 }: { size?: number }) {
  return (
    <svg className="lamp" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path d="M6 27h22c4 0 7-3 13-7 0 6-5 13-13 15l1 5H15l1-5c-6-1-10-4-10-8z" fill="var(--brass)" />
      <path d="M17 26c0-3 3-5 6-5s6 2 6 5z" fill="var(--brass)" />
      <path className="wisp" d="M39 17c-5-3 3-6-1-11 7 3 7 9 1 11z" fill="var(--smoke)" />
    </svg>
  );
}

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
        <Lamp size={44} />
        <h2>Who is wishing?</h2>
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
