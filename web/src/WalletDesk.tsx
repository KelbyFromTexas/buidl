import { useEffect, useState } from 'react';
import type { Network } from './api.ts';
import { answerDesk, desk, pick, proveWallet, short, type Signer } from './wallet.ts';
import { Modal } from './modal.tsx';
import './sitewide-account.css';

/** 37638468.7331 as 37,638,468.7331: every digit stays. */
const spaced = (n = '') => n.replace(/^\d+/, (w) => w.replace(/\B(?=(\d{3})+$)/g, ','));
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
  return <>{error && <p className="bad" role="alert">{error}</p>}<WalletButtons onPick={go} busy={busy} /></>;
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
  const { item, only } = open;
  const chosen: Network | undefined = only ?? networks.find((n) => n.id === network) ?? networks[0];
  const unit = p?.token ? p.token.symbol || 'tokens' : 'SOL';
  const choose = (id: string) => { setNetwork(id); try { localStorage.setItem(REMEMBER, id); } catch { /* this tab only */ } };
  const own = ask.do === 'create' || ask.do === 'allow' || ask.do === 'launch' || ask.do === 'trade' || ask.do === 'fund';
  const title = { send: 'Send this?', session: 'Allow small payments?', end: 'End the play session?', burn: 'Burn this for good?', buy: item?.burn ? `Burn for ${item.title}?` : `Buy ${item?.title}?`,
    prove: 'Show that this wallet is yours?', claim: 'Show that this wallet is yours?', create: 'Make this token?', allow: 'Fill the reward pot?', launch: 'Launch this token?', fund: 'Pay for this game’s genie?', trade: ask.do === 'trade' && ask.side === 'sell' ? 'Sell these?' : 'Buy these?' }[ask.do as string];
  const busy = step === 'signing' || step === 'waiting';
  return (
    <Modal label="Wallet" onDismiss={busy ? undefined : () => answerDesk(false)}>
      <div className="dialog desk account-dialog account-wallet-review">
        <p className="account-kicker">Wallet review</p>
        {step === 'choose' ? (
          <>
            <h2>{own ? 'Which wallet?' : 'Connect a wallet?'}</h2>
            <p className="muted">{own ? 'You will see everything before anything is signed.' : 'This game will see your address and what it holds. It cannot move anything without asking you again.'}</p>
            <label>
              Network
              <select value={chosen?.id} onChange={(e) => choose(e.target.value)}>
                {(only ? [only] : networks).map((n) => <option key={n.id} value={n.id}>{n.name}{n.test ? ' (play money)' : n.sends ? '' : ' (look only)'}</option>)}
              </select>
            </label>
            {open.error && <p className="bad" role="alert">{open.error}</p>}
            {chosen && <WalletButtons busy={!ready} onPick={(s) => void pick(s, chosen)} />}
            <button className="quiet" data-initial-focus onClick={() => answerDesk(false)}>Not now</button>
          </>
        ) : (
          <>
            <h2>{title}</h2>
            {(ask.do === 'send' || ask.do === 'burn') && <p className="sum">{ask.amount} {unit}</p>}
            {item && <p className="sum">{item.price} {unit}</p>}
            {ask.do === 'create' && <p className="sum">{ask.supply} {ask.symbol}</p>}
            {ask.do === 'launch' && <><p className="sum">{ask.symbol}</p><p>“{ask.name}”, a billion of them, all on the market. You get none unless you buy. Nobody can make more, freeze it or rename it, you included.</p></>}
            {ask.do === 'fund' && <><p className="sum">{ask.amount} USDC</p><p>It becomes ${ask.amount} in this game’s budget. The genie spends it; it cannot be taken out again.</p></>}
            {ask.do === 'trade' && <><p className="sum">{ask.side === 'buy' ? `${ask.amount} ${ask.coin}` : `${ask.amount} ${ask.symbol}`}</p><p>You get about {spaced(ask.out)} {ask.side === 'buy' ? ask.symbol : ask.coin}, and never less than {spaced(ask.atLeast)}. That is after a fee of {ask.fee} {ask.coin}.</p></>}
            {ask.do === 'allow' && <p className="sum">up to {ask.amount} {unit}</p>}
            {(ask.do === 'burn' || item?.burn) && <p>Burned tokens are gone. Nobody receives them and nobody can bring them back.</p>}
            {item && !item.burn && <p>It goes to the owner of this game.</p>}
            {(ask.do === 'prove' || ask.do === 'claim') && <p>Your wallet signs a sentence that names this site. It costs nothing and moves nothing, and adds the wallet to your account.</p>}
            {ask.do === 'create' && <p>“{ask.name}”, all of it in your wallet. Nobody can ever make more, freeze it or rename it, you included.</p>}
            {ask.do === 'allow' && <p>This game can give players rewards out of the treasury, never more than this in total. It replaces the amount set before.</p>}
            {ask.do === 'session' && <p className="sum">up to {ask.amount} {unit}</p>}
            {ask.do === 'session' && <p>For the next {ask.minutes} minutes this game can pay from your wallet without asking, never more than this in total. It replaces any earlier allowance for this token.</p>}
            {ask.do === 'end' && <p>The game can then no longer pay from your wallet.</p>}
            <dl>
              {(ask.do === 'send' || ask.do === 'session') && <><dt>To</dt><dd title={ask.to}><code>{ask.to}</code></dd></>}
              {p?.token && ask.do !== 'create' && ask.do !== 'launch' && <><dt>Token</dt><dd title={p.token.mint}><code>{short(p.token.mint)}</code></dd></>}
              <dt>From</dt><dd title={link?.address}><code>{short(link?.address ?? '')}</code></dd>
              <dt>Network</dt><dd>{link?.network.name}{link?.network.test ? ' (play money)' : <strong> (real money)</strong>}</dd>
              {p && <><dt>Fee</dt><dd>{p?.sponsored ? 'paid by BUIDL' : `about ${p?.fee} SOL${ask.do === 'trade' ? ', plus about 0.002 SOL the first time you hold it' : p?.opensAccount ? ', plus about 0.002 SOL to open the receiver’s token account' : ''}${ask.do === 'create' || ask.do === 'launch' ? ', plus about 0.02 SOL the network keeps for a new token' : ''}`}</dd></>}
            </dl>
            {(ask.do === 'send' || ask.do === 'session' || ask.do === 'burn') && ask.note && <p className="muted">The game says: “{ask.note}”</p>}
            {step === 'waiting' && <p role="status">Sent. Waiting for the network…</p>}
            {step === 'signing' && <p role="status">Approve it in your wallet…</p>}
            {!busy && <button className="primary" disabled={!ready} onClick={() => answerDesk(true)}>Approve</button>}
            {!busy && <button className="quiet" data-initial-focus onClick={() => answerDesk(false)}>No</button>}
          </>
        )}
      </div>
    </Modal>
  );
}
