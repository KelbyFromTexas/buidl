import { useState } from 'react';
import { api } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { navigate } from '../router.tsx';
import { Cubes } from '../Cubes.tsx';
import { Notice } from '../ui.tsx';
import '../sitewide-account.css';

/** The invite sits behind the #, so it is never sent to a server or another site by the browser itself. */
export function Join({ id }: { id: string }) {
  const { user, restoring } = auth.use();
  const [invite] = useState(() => location.hash.slice(1));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    setError('');
    try {
      await requireUser();
      await api.joinBuilders(id, invite);
      navigate(`/g/${id}`, true);
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <main className="center account-entry account-join">
      <section className="account-entry-card">
        <div className="account-entry-mark"><Cubes size={64} /></div>
        <p className="account-kicker">Builder invitation</p>
        <h1>Build this game together</h1>
        <p className="account-entry-lead">You are invited to edit its world and code. The other builders will see your name.</p>
        <div className="account-invite-detail">
          <strong>Collaborate in the same project</strong>
          <p>Join with your BUIDL account to request access to the builder workspace. Your invitation is checked when you continue.</p>
        </div>
        {error && <Notice bad>{error}</Notice>}
        <button className="primary" disabled={busy || restoring} onClick={join}>{user ? `Join as ${user.name}` : 'Sign in and join'}</button>
        {busy && <p className="muted" role="status">{user ? 'Checking invitation…' : 'Continue in the sign-in window.'}</p>}
      </section>
    </main>
  );
}
