import { useEffect, useState } from 'react';
import { api, type Holdings } from './api.ts';
import { auth, startPrivyLogin } from './auth.ts';
import { ProveWallet } from './WalletDesk.tsx';
import { desk, short } from './wallet.ts';

/** The Google or email login that opens this account, or a button to add one. Shows nothing on a site without them. */
export function Email() {
  const { mode, privyError } = auth.use();
  const [linked, setLinked] = useState<boolean | null>(null);
  useEffect(() => { api.email().then((e) => setLinked(e.linked), () => setLinked(null)); }, [mode]);
  if (linked === null) return null;
  return (
    <>
      <h2>Google or email</h2>
      {privyError && <p className="bad" role="alert">{privyError}</p>}
      {linked ? <p className="muted">Your login opens this account, from any browser.</p> : (
        <>
          <p className="muted">Add Google or your email to get back to this account and its games from any browser. It also gives you a Solana wallet.</p>
          <button onClick={startPrivyLogin}>Add Google or email</button>
        </>
      )}
    </>
  );
}

/** The wallets of the account and what they hold. */
export function Wallets() {
  const { networks } = desk.use();
  const [mine, setMine] = useState<{ address: string }[]>([]);
  const [error, setError] = useState('');
  const [net, setNet] = useState('');
  const [held, setHeld] = useState<Record<string, Holdings>>({});
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const load = () => void api.wallets().then(setMine, fail);
  useEffect(load, []);
  const network = net || networks[0]?.id;
  useEffect(() => {
    let gone = false;
    setHeld({});
    setError('');
    if (network) for (const { address } of mine) api.holdings(network, address).then((h) => { if (!gone) setHeld((x) => ({ ...x, [address]: h })); }, (e) => { if (!gone) fail(e); });
    return () => { gone = true; };
  }, [network, mine]);
  return (
    <>
      <h2>Wallets</h2>
      <p className="muted">A wallet added here can sign you in, from any browser. Adding one costs nothing and moves nothing.</p>
      {error && <p className="bad">{error}</p>}
      {mine.length > 0 && networks.length > 1 && (
        <label>Network <select value={network} onChange={(e) => setNet(e.target.value)}>{networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
      )}
      <ul>
        {mine.map(({ address }) => {
          const h = held[address];
          const coins = h?.tokens.filter((t) => !t.nft) ?? [], nfts = h?.tokens.filter((t) => t.nft) ?? [];
          return (
            <li key={address}>
              <code title={address}>{short(address)}</code>{' '}
              <button className="quiet" onClick={() => void navigator.clipboard?.writeText(address)}>Copy address</button>
              <button className="quiet" onClick={() => void api.unlinkWallet(address).then(load, fail)}>Remove</button>
              <div className="muted">
                {h ? <>{h.sol} SOL{coins.slice(0, 12).map((t) => <span key={t.mint}> · {t.amount} {t.symbol || short(t.mint)}</span>)}{nfts.length > 0 && <> · {nfts.length} NFTs: {nfts.slice(0, 12).map((t) => t.name || short(t.mint)).join(', ')}</>}</> : 'Looking…'}
              </div>
            </li>
          );
        })}
      </ul>
      <ProveWallet onDone={load} />
    </>
  );
}
