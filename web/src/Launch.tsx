import { useEffect, useState } from 'react';
import { api, type Launched } from './api.ts';
import { requireUser } from './auth.ts';
import { desk, ownTransaction, short } from './wallet.ts';

const usd = (n: number | string) => `$${Number(n).toLocaleString('en', { maximumFractionDigits: Number(n) < 1 ? 8 : 2 })}`;
const coins = (n: string) => `${Number(n).toLocaleString('en', { maximumFractionDigits: 2 })} PUMP`;
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What a link filled in, such as one an agent made. It only fills in: the person still presses the button and signs. */
export function fromLink(): { launch?: { name: string; symbol: string; website: string; x: string }; trade?: { side: 'buy' | 'sell'; amount: string } } {
  const q = new URLSearchParams(location.search), side = q.get('trade'), amount = q.get('amount') ?? '';
  if (q.get('launch') === '1') return { launch: { name: (q.get('name') ?? '').slice(0, 32), symbol: (q.get('symbol') ?? '').slice(0, 10).toUpperCase(), website: (q.get('website') ?? '').slice(0, 200), x: (q.get('x') ?? '').slice(0, 60) } };
  if (side === 'buy' || side === 'sell') return { trade: { side, amount: /^\d{1,12}(\.\d{1,6})?$/.test(amount) ? amount : '' } };
  return {};
}
/** It has done its work: opening the page again should not fill it in once more. */
const usedLink = () => history.replaceState(null, '', location.pathname);
const Filled = () => <p role="note">A link filled this in. Check it before you go on: nothing happens until you sign.</p>;

/** A game's own token, for its owner: launch it, see how it does, collect what it earned. */
export function LaunchPanel({ gameId, wallets, hasToken, onLaunched }: { gameId: string; wallets: { address: string }[]; hasToken: boolean; onLaunched: () => void }) {
  const { networks } = desk.use();
  const [v, setV] = useState<Launched | null>(null);
  const [given] = useState(() => fromLink().launch);
  const [f, setF] = useState({ name: given?.name ?? '', symbol: given?.symbol ?? '', website: given?.website ?? '', x: given?.x ?? '', from: '' });
  const [note, setNote] = useState<{ bad?: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const look = () => api.launched(gameId).then(setV);
  useEffect(() => { look().catch(() => {}); }, [gameId]);
  const act = async (what: () => Promise<string | void>) => {
    setBusy(true);
    setNote(null);
    try { const text = await what(); if (text) setNote({ text }); } catch (e) { setNote({ bad: true, text: words(e) }); }
    await look().catch(() => {});
    setBusy(false);
  };
  if (!v || (!v.launch && !v.networks.length)) return null;
  const said = note && <p className={note.bad ? 'bad' : ''} role="status">{note.text}</p>;
  if (!v.launch) {
    if (hasToken) return null;
    const net = networks.find((n) => n.id === v.networks[0]!.id);
    const from = f.from || wallets[0]?.address || '';
    return (
      <fieldset>
        <legend>Launch a token for this game</legend>
        {given && <Filled />}
        {v.main && net && !net.test
          ? <p className="muted">This is BUIDL’s main token, a pump.fun coin that people buy and sell for $PUMP. Each trade pays 1%, and all of it pays for free wishes on BUIDL. Nothing goes to you, to BUIDL or to a reward pot. pump.fun takes a fee of its own on top.</p>
          : v.networks[0]!.coin === 'PUMP'
          ? <p className="muted">It becomes a pump.fun coin that people buy and sell for $PUMP. Each trade pays 1%: 0.25% pays for this game’s genie, 0.25% goes to its reward pot, 0.3% to you and 0.2% to BUIDL. pump.fun takes a fee of its own on top. You are paid in $PUMP.</p>
          : <p className="muted">People buy and sell it for USDC. Each trade pays 2.5%: 1% pays for this game’s genie, 0.5% goes to its reward pot, 0.25% to you, 0.25% to BUIDL and 0.5% to Meteora, which runs the market.</p>}
        <label>Name<input value={f.name} maxLength={32} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Symbol<input value={f.symbol} maxLength={10} onChange={(e) => setF({ ...f, symbol: e.target.value.toUpperCase() })} /></label>
        <label>Website (if any)<input value={f.website} maxLength={200} placeholder="https://" onChange={(e) => setF({ ...f, website: e.target.value })} /></label>
        <label>X account (if any)<input value={f.x} maxLength={60} placeholder="x.com/name" onChange={(e) => setF({ ...f, x: e.target.value })} /></label>
        <p className="row muted"><img src={`/api/games/${gameId}/coin.png`} alt="The token’s picture" width={48} height={48} style={{ borderRadius: 8, objectFit: 'cover' }} onError={(e) => { e.currentTarget.hidden = true; }} /> Wallets show this picture and these links. They cannot be changed after the launch.</p>
        {wallets.length > 1 && (
          <label>Your share goes to
            <select value={from} onChange={(e) => setF({ ...f, from: e.target.value })}>{wallets.map((w) => <option key={w.address} value={w.address}>{short(w.address)}</option>)}</select>
          </label>
        )}
        {net && !net.test && <p className="bad"><strong>This is real money.</strong> The token is real, on {net.name}, and people pay real {v.networks[0]!.coin === 'PUMP' ? '$PUMP' : 'USDC'} for it. A launch cannot be undone. {!v.main && 'The reward pot fills, but it cannot pay players on this network yet.'}</p>}
        {said}
        {!wallets.length && <p className="muted">Add your wallet first, further down.</p>}
        <button type="button" className="primary" disabled={busy || !net || !from || !f.name.trim() || !f.symbol.trim()} onClick={() => act(async () => {
          if (!(await ownTransaction(gameId, { do: 'launch', name: f.name.trim(), symbol: f.symbol.trim(), website: f.website.trim(), x: f.x.trim() }, net!, from))) return;
          if (given) usedLink();
          onLaunched();
          return `${f.symbol} is launched, and this game uses it now.`;
        })}>Launch it{net ? (net.test ? ' with play money' : ' with real money') : ''}</button>
      </fieldset>
    );
  }
  const { launch: l, market: m, fees } = v;
  return (
    <fieldset>
      <legend>{l.symbol}, launched by this game</legend>
      {!m ? <p role="status">On its way to the network…</p> : (
        <>
          <Market v={v} />
          {fees && (
            <dl className="sums">
              <dt>Fees waiting</dt><dd>{l.coin === 'PUMP' ? `${coins(fees.waiting)} (${usd(fees.waitingDollars ?? 0)})` : usd(fees.waiting)}</dd>
              <dt>{l.main ? 'Paid into free wishes' : 'Paid to the genie'}</dt><dd>{usd(fees.inference)}</dd>
              {!l.main && <><dt>Paid to the reward pot</dt><dd>{usd(fees.rewards)}</dd>
              <dt>Paid to you</dt><dd>{l.coin === 'PUMP' ? coins(fees.creatorCoins) : usd(fees.creator)}</dd></>}
            </dl>
          )}
          {said}
          <button type="button" disabled={busy || !fees || Number(fees.waitingDollars ?? fees.waiting) < 1} onClick={() => act(async () => {
            const { collected, coin } = await api.collectFees(gameId);
            return collected ? `${coin === 'PUMP' ? coins(collected) : usd(collected)} collected and ${l.main ? 'paid into free wishes' : 'shared out'}.` : 'Nothing was collected. Look again in a minute.';
          })}>Collect now</button>
          <p className="muted">Fees are collected by themselves every few minutes, once there is a dollar.</p>
        </>
      )}
    </fieldset>
  );
}

function Market({ v: { market: m } }: { v: Launched }) {
  if (!m) return null;
  return (
    <>
      <p>{usd(m.price)} each, {usd(m.value)} for all of them.</p>
      {m.stage === 'open' ? <p className="muted">It trades on the open market.</p> : (
        <label className="muted">{m.stage === 'moving' ? 'It is moving to the open market. Trading goes on in a few minutes.' : `${usd(m.raised)} of the ${usd(m.goal)} it needs to move to the open market`}
          <progress value={Math.min(m.raised, m.goal)} max={m.goal} />
        </label>
      )}
    </>
  );
}

/** Buy or sell the token this game launched. Shows nothing when there is none. */
export function Trade({ gameId, onDone }: { gameId: string; onDone?: () => void }) {
  const { networks } = desk.use();
  const [v, setV] = useState<Launched | null>(null);
  const [given, setGiven] = useState(() => fromLink().trade);
  const [side, setSide] = useState<'buy' | 'sell'>(given?.side ?? 'buy');
  const [amount, setAmount] = useState(given?.amount ?? '');
  const [note, setNote] = useState<{ bad?: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const look = () => api.launched(gameId).then(setV, () => {});
  useEffect(() => { void look(); }, [gameId]);
  const l = v?.launch, net = networks.find((n) => n.id === l?.network);
  if (!v?.market || !l || !net) return null;
  const go = async () => {
    setBusy(true);
    setNote(null);
    try {
      await requireUser();
      if (await ownTransaction(gameId, { do: 'trade', side, amount, symbol: l.symbol, coin: l.coin }, net)) {
        setNote({ text: side === 'buy' ? `You bought ${l.symbol}.` : `You sold ${l.symbol}.` });
        setAmount('');
        if (given) usedLink();
        setGiven(undefined);
        onDone?.();
      }
    } catch (e) { setNote({ bad: true, text: words(e) }); }
    await look();
    setBusy(false);
  };
  return (
    <section className="token trade" aria-label={`Trade ${l.symbol}`}>
      <h3>{l.name} ({l.symbol})</h3>
      <Market v={v} />
      {v.market.stage !== 'moving' && (
        <>
          {given && <Filled />}
          <div className="row">
            {(['buy', 'sell'] as const).map((s) => <button type="button" key={s} aria-pressed={side === s} onClick={() => { setSide(s); setAmount(''); }}>{s === 'buy' ? 'Buy' : 'Sell'}</button>)}
          </div>
          <label>{side === 'buy' ? `Pay, in ${l.coin}` : `Sell, in ${l.symbol}`}<input value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value.trim())} /></label>
          <button type="button" className="primary" disabled={busy || !(Number(amount) > 0)} onClick={() => void go()}>See the price</button>
        </>
      )}
      {note && <p className={note.bad ? 'bad' : ''} role="status">{note.text}</p>}
      {!net.test && <p className="bad"><strong>This is real money.</strong> You pay with real {l.coin === 'PUMP' ? '$PUMP' : 'USDC'}, and a trade cannot be undone.</p>}
      <p className="muted"><small>{net.test ? 'Play money, on a test network. ' : ''}A token can lose all its value. {l.coin === 'PUMP' ? 'Each trade pays 1% to this game and its site, and a fee to pump.fun.' : 'Each trade pays a 2.5% fee.'}</small></p>
    </section>
  );
}
