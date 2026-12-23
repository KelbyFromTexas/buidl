import { useState } from 'react';
import { api } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { navigate } from '../router.tsx';
import { Cubes } from '../Cubes.tsx';
import { Notice } from '../ui.tsx';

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
    <main className="center">
      <Cubes size={64} />
      <h1>Build this game together</h1>
      <p>You are invited to edit its world and code. The other builders will see your name.</p>
      {error && <Notice bad>{error}</Notice>}
      <button className="primary" disabled={busy || restoring} onClick={join}>{user ? `Join as ${user.name}` : 'Sign in and join'}</button>
    </main>
  );
}
