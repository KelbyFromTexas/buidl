import { useEffect, useState } from 'react';
import type { Network } from './api.ts';
import { answerDesk, desk, pick, proveWallet, short, type Signer } from './wallet.ts';

const HOLD_MS = 800; // a click meant for the game must not land on "Approve"

/** Buttons for every wallet this browser has. */
export function WalletButtons({ onPick, busy }: { onPick: (s: Signer) => void; busy?: boolean }) {
  const { signers } = desk.use();
  if (!signers.length)
    return <p className="muted">No Solana wallet found in this browser. <a href="https://solana.com/solana-wallets" target="_blank" rel="noreferrer">Get one</a>, then reload.</p>;
  return (
    <div className="wallets">
      {signers.map((s) => (
        <button type="button" key={s.name} disabled={busy} onClick={() => onPick(s)}>
          {s.icon && <img src={s.icon} alt="" width={20} height={20} />}{s.name}
        </button>
      ))}
    </div>
  );
}

/** Adds a wallet to the account, or signs in with it. */
export function ProveWallet({ onDone }: { onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = (s: Signer) => {
    setBusy(true);
    setError('');
    proveWallet(s).then(onDone, (e) => setError(e instanceof Error ? e.message : 'The wallet said no')).finally(() => setBusy(false));
  };
  return <>{error && <p className="bad">{error}</p>}<WalletButtons onPick={go} busy={busy} /></>;
}

const REMEMBER = 'genie.network';
export function WalletDesk() {
  const { open, networks } = desk.use();
  const [ready, setReady] = useState(false);
  const [network, setNetwork] = useState<string>(() => { try { return localStorage.getItem(REMEMBER) ?? ''; } catch { return ''; } });
  useEffect(() => {
    setReady(false);
    const t = setTimeout(() => setReady(true), HOLD_MS);
    return () => clearTimeout(t);
  }, [open?.since]);
  if (!open) return null;
  const { ask, step, prepared: p, link } = open;
  const chosen: Network | undefined = networks.find((n) => n.id === network) ?? networks[0];
  const unit = p?.token ? p.token.symbol || 'tokens' : 'SOL';
  const choose = (id: string) => { setNetwork(id); try { localStorage.setItem(REMEMBER, id); } catch { /* this tab only */ } };
  const busy = step === 'signing' || step === 'waiting';
  return (
    <div className="veil" onKeyDown={(e) => e.key === 'Escape' && !busy && answerDesk(false)}>
      <div className="dialog desk" role="dialog" aria-modal="true" aria-label="Wallet">
        {step === 'choose' ? (
          <>
            <h2>Connect a wallet?</h2>
            <p className="muted">This game will see your address and what it holds. It cannot move anything without asking you again.</p>
            <label>
              Network
              <select value={chosen?.id} onChange={(e) => choose(e.target.value)}>
                {networks.map((n) => <option key={n.id} value={n.id}>{n.name}{n.test ? ' (play money)' : n.sends ? '' : ' (look only)'}</option>)}
              </select>
            </label>
            {open.error && <p className="bad" role="alert">{open.error}</p>}
            {chosen && <WalletButtons busy={!ready} onPick={(s) => void pick(s, chosen)} />}
            <button className="quiet" autoFocus onClick={() => answerDesk(false)}>Not now</button>
          </>
        ) : (
          <>
            <h2>{ask.do === 'send' ? 'Send this?' : ask.do === 'session' ? 'Allow small payments?' : 'End the play session?'}</h2>
            {ask.do === 'send' && <p className="sum">{ask.amount} {unit}</p>}
            {ask.do === 'session' && <p className="sum">up to {ask.amount} {unit}</p>}
            {ask.do === 'session' && <p>For the next {ask.minutes} minutes this game can pay from your wallet without asking, never more than this in total. It replaces any earlier allowance for this token.</p>}
            {ask.do === 'end' && <p>The game can then no longer pay from your wallet.</p>}
            <dl>
              {(ask.do === 'send' || ask.do === 'session') && <><dt>To</dt><dd title={ask.to}><code>{ask.to}</code></dd></>}
              {p?.token && <><dt>Token</dt><dd title={p.token.mint}><code>{short(p.token.mint)}</code></dd></>}
              <dt>From</dt><dd title={link?.address}><code>{short(link?.address ?? '')}</code></dd>
              <dt>Network</dt><dd>{link?.network.name}{link?.network.test ? ' (play money)' : <strong> (real money)</strong>}</dd>
              <dt>Fee</dt><dd>{p?.sponsored ? 'paid by Genie' : `about ${p?.fee} SOL${p?.opensAccount ? ', plus about 0.002 SOL to open the receiver’s token account' : ''}`}</dd>
            </dl>
            {(ask.do === 'send' || ask.do === 'session') && ask.note && <p className="muted">The game says: “{ask.note}”</p>}
            {step === 'waiting' && <p role="status">Sent. Waiting for the network…</p>}
            {step === 'signing' && <p role="status">Approve it in your wallet…</p>}
            {!busy && <button className="primary" disabled={!ready} onClick={() => answerDesk(true)}>Approve</button>}
            {!busy && <button className="quiet" autoFocus onClick={() => answerDesk(false)}>No</button>}
          </>
        )}
      </div>
    </div>
  );
}
