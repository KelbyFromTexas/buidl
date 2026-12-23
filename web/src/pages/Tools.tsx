import { useCallback, useEffect, useState } from 'react';
import { api, type Key } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { Notice } from '../ui.tsx';

const SCOPES = [
  ['edit', 'Make games and change drafts'],
  ['wish', 'Ask the genie, using your daily wishes or a game\'s budget'],
  ['publish', 'Publish games and share packs'],
] as const;

/** Keys that let other programs and agents work on your games. */
export function Tools() {
  const { user, restoring } = auth.use();
  const [keys, setKeys] = useState<Key[]>([]);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['edit']);
  const [limit, setLimit] = useState('2');
  const [fresh, setFresh] = useState('');
  const [error, setError] = useState('');
  const fail = (e: unknown) => { if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e)); };
  const load = useCallback(() => api.keys().then(setKeys, fail), []);
  useEffect(() => { document.title = 'Outside tools · BUIDL'; }, []);
  useEffect(() => { if (user && !restoring) void load(); else setKeys([]); }, [user?.id, restoring, load]);

  const make = async () => {
    setError('');
    try {
      await requireUser();
      setFresh((await api.makeKey(name, scopes, scopes.includes('wish') ? limit : undefined)).key);
      setName('');
      await load();
    } catch (e) { fail(e); }
  };
  const site = location.origin;
  const key = fresh || 'your key';
  return (
    <main className="profile">
      <h1>Outside tools</h1>
      <p className="muted">Let Claude, another agent or your own program work on your games. Each one gets a key that can do only what you tick.</p>
      {error && <Notice bad>{error}</Notice>}

      <h2>Make a key</h2>
      <form onSubmit={(e) => { e.preventDefault(); void make(); }}>
        <p><input value={name} maxLength={40} placeholder="What is it for?" aria-label="What the key is for" onChange={(e) => setName(e.target.value)} /></p>
        <p><label><input type="checkbox" checked disabled /> Look at your games and library</label></p>
        {SCOPES.map(([id, says]) => (
          <p key={id}><label><input type="checkbox" checked={scopes.includes(id)} onChange={() => setScopes((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))} /> {says}</label></p>
        ))}
        {scopes.includes('wish') && (
          <p><label>At most $ <input value={limit} inputMode="decimal" size={6} required onChange={(e) => setLimit(e.target.value)} /> a day from the budgets of all your games together</label></p>
        )}
        <button className="primary">Make a key</button>
      </form>
      <p className="muted">No key can delete a game, touch a wallet, change a budget, or see your friends, saves or other keys. Keys stop working after a year.</p>
      {fresh && (
        <Notice>
          Copy it now. It is not shown again, and whoever has it can use it.<br />
          <code>{fresh}</code> <button onClick={() => void navigator.clipboard?.writeText(fresh)}>Copy</button>
        </Notice>
      )}
      {keys.length > 0 && <h2>Your keys</h2>}
      <ul>
        {keys.map((k) => (
          <li key={k.id}>
            {k.name} <small>{k.scopes.join(', ')}{k.scopes.includes('wish') && ` · $${k.usedToday} of $${k.dayLimit} used today`} · {k.used ? `last used ${new Date(k.used).toLocaleDateString()}` : 'not used yet'}</small>{' '}
            <button className="quiet" onClick={() => api.removeKey(k.id).then(load, fail)}>Remove</button>
          </li>
        ))}
      </ul>

      <h2>Use it</h2>
      <p>Everything is in one file. It needs Node 20 or newer.</p>
      <pre>{`curl -o genie.mjs ${site}/api/sdk`}</pre>
      <h3>With Claude Code</h3>
      <pre>{`claude mcp add genie -e GENIE_KEY=${key} -e GENIE_URL=${site} -- node genie.mjs mcp`}</pre>
      <p>Other agents that speak MCP run the same command: <code>node genie.mjs mcp</code>.</p>
      <h3>On the command line</h3>
      <p>Set <code>GENIE_KEY</code> and <code>GENIE_URL</code>, then:</p>
      <pre>{'node genie.mjs games\nnode genie.mjs pull <game> work\nnode genie.mjs push work\nnode genie.mjs help'}</pre>
      <h3>In your own program</h3>
      <pre>{`import { Genie } from './genie.mjs';\nconst genie = new Genie({ url: '${site}' });\nconst { version, code } = await genie.code(id);\nawait genie.save(id, code.replace('red', 'blue'), version);\nconsole.log(await genie.test(id));`}</pre>
      <p><a href="/api/docs" target="_blank" rel="noreferrer">How to write game code</a></p>
    </main>
  );
}
