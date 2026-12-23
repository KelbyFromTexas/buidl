import { useCallback, useEffect, useState } from 'react';
import { api, type Key } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { Notice } from '../ui.tsx';
import '../sitewide-docs-tools.css';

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
    <main className="profile sitewide-tools">
      <header className="sitewide-guide-hero sitewide-tools-hero">
        <p className="sitewide-guide-kicker"><span aria-hidden="true" /> BUIDL / Developer access</p>
        <h1>Outside tools</h1>
        <p className="sitewide-guide-lead">Let Claude, another agent or your own program work on your games. Each one gets a key that can do only what you tick.</p>
        <div className="sitewide-guide-index" aria-hidden="true"><span>01 / Choose access</span><span>02 / Connect</span><span>03 / Build</span></div>
      </header>
      {error && <Notice bad>{error}</Notice>}

      <div className="sitewide-tools-layout">
        <div className="sitewide-tools-access">
          <section className="sitewide-tools-panel" aria-labelledby="tools-key-title">
            <div className="sitewide-tools-panel-heading"><span aria-hidden="true">01</span><h2 id="tools-key-title">Make a key</h2></div>
            <form className="sitewide-tools-key-form" onSubmit={(e) => { e.preventDefault(); void make(); }}>
              <label className="sitewide-tools-field">Key name<input value={name} maxLength={40} placeholder="What is it for?" aria-label="What the key is for" onChange={(e) => setName(e.target.value)} /></label>
              <fieldset className="sitewide-tools-scopes">
                <legend>Permissions</legend>
                <label className="sitewide-tools-scope-row"><input type="checkbox" checked disabled /><span>Look at your games and library</span></label>
                {SCOPES.map(([id, says]) => (
                  <label className="sitewide-tools-scope-row" key={id}><input type="checkbox" checked={scopes.includes(id)} onChange={() => setScopes((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))} /><span>{says}</span></label>
                ))}
              </fieldset>
              {scopes.includes('wish') && (
                <p className="sitewide-tools-limit"><label>At most $ <input value={limit} inputMode="decimal" size={6} required onChange={(e) => setLimit(e.target.value)} /> a day from the budgets of all your games together</label></p>
              )}
              <button className="primary">Make a key</button>
            </form>
            <aside className="sitewide-tools-boundary"><strong>Access boundary</strong><p className="muted">No key can delete a game, touch a wallet, change a budget, or see your friends, saves or other keys. Keys stop working after a year.</p></aside>
            {fresh && (
              <div className="sitewide-tools-credential"><Notice>
                Copy it now. It is not shown again, and whoever has it can use it.<br />
                <div className="sitewide-tools-credential-row"><code>{fresh}</code> <button onClick={() => void navigator.clipboard?.writeText(fresh)}>Copy</button></div>
              </Notice></div>
            )}
          </section>
          {keys.length > 0 && <section className="sitewide-tools-panel sitewide-tools-keys" aria-labelledby="tools-keys-title">
            <div className="sitewide-tools-panel-heading"><span aria-hidden="true">■</span><h2 id="tools-keys-title">Your keys</h2></div>
            <ul>
              {keys.map((k) => (
                <li key={k.id}>
                  <div><strong>{k.name}</strong> <small>{k.scopes.join(', ')}{k.scopes.includes('wish') && ` · $${k.usedToday} of $${k.dayLimit} used today`} · {k.used ? `last used ${new Date(k.used).toLocaleDateString()}` : 'not used yet'}</small></div>{' '}
                  <button className="quiet" onClick={() => api.removeKey(k.id).then(load, fail)}>Remove</button>
                </li>
              ))}
            </ul>
          </section>}
        </div>

        <section className="sitewide-tools-panel sitewide-tools-guide" aria-labelledby="tools-use-title">
          <div className="sitewide-tools-panel-heading"><span aria-hidden="true">02</span><h2 id="tools-use-title">Use it</h2></div>
          <p>Everything is in one file. It needs Node 20 or newer.</p>
          <div className="sitewide-tools-code"><p className="sitewide-tools-code-label">Download / Terminal</p><pre>{`curl -o genie.mjs ${site}/api/sdk`}</pre></div>
          <div className="sitewide-tools-step">
            <h3>With Claude Code</h3>
            <div className="sitewide-tools-code"><p className="sitewide-tools-code-label">MCP configuration</p><pre>{`claude mcp add genie -e GENIE_KEY=${key} -e GENIE_URL=${site} -- node genie.mjs mcp`}</pre></div>
            <p>Other agents that speak MCP run the same command: <code>node genie.mjs mcp</code>.</p>
          </div>
          <div className="sitewide-tools-step">
            <h3>On the command line</h3>
            <p>Set <code>GENIE_KEY</code> and <code>GENIE_URL</code>, then:</p>
            <div className="sitewide-tools-code"><p className="sitewide-tools-code-label">Terminal</p><pre>{'node genie.mjs games\nnode genie.mjs pull <game> work\nnode genie.mjs push work\nnode genie.mjs help'}</pre></div>
          </div>
          <div className="sitewide-tools-step">
            <h3>In your own program</h3>
            <div className="sitewide-tools-code"><p className="sitewide-tools-code-label">JavaScript / ES module</p><pre>{`import { Genie } from './genie.mjs';\nconst genie = new Genie({ url: '${site}' });\nconst { version, code } = await genie.code(id);\nawait genie.save(id, code.replace('red', 'blue'), version);\nconsole.log(await genie.test(id));`}</pre></div>
          </div>
          <p className="sitewide-tools-doc-link"><a href="/api/docs" target="_blank" rel="noreferrer">How to write game code</a><span aria-hidden="true">↗</span></p>
        </section>
      </div>
    </main>
  );
}
