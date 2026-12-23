import { useEffect, useState } from 'react';
import { api, type Gate, type Item, type Reward, type TokenDesk, type TokenSettings } from './api.ts';
import { LaunchPanel } from './Launch.tsx';
import { ProveWallet } from './WalletDesk.tsx';
import { desk, ownTransaction, short } from './wallet.ts';

type Form = Pick<TokenSettings, 'network' | 'mint' | 'door' | 'items' | 'gates' | 'rewards' | 'rewardsPerDay'> & { treasury: string };
const slug = (title: string, taken: string[]) => {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 26) || 'thing';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
};
const formOf = (s: TokenSettings | null, network: string): Form => (s ? { ...s, treasury: s.treasury ?? '' } : { network, mint: '', treasury: '', door: null, items: [], gates: [], rewards: [], rewardsPerDay: 100 });

/** The owner's side of a game's token: which one, who is paid, what it buys, what it opens and what it rewards. */
export function Token({ gameId, published }: { gameId: string; published: boolean }) {
  const { networks } = desk.use();
  const [saved, setSaved] = useState<TokenDesk | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [mine, setMine] = useState<{ address: string }[]>([]);
  const [held, setHeld] = useState('');
  const [note, setNote] = useState<{ bad?: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ name: string; symbol: string; supply: string; decimals: number } | null>(null);
  const [pot, setPot] = useState('');
  const wallets = () => api.wallets().then(setMine);
  const act = async (what: () => Promise<string | void>) => {
    setBusy(true);
    setNote(null);
    try {
      const text = await what();
      if (text) setNote({ text });
    } catch (e) {
      setNote({ bad: true, text: e instanceof Error ? e.message : String(e) });
    }
    setBusy(false);
  };
  const show = (d: TokenDesk) => { setSaved(d); setF(formOf(d.settings, networks[0]?.id ?? '')); };
  useEffect(() => { void act(async () => { const [d] = await Promise.all([api.tokenDesk(gameId), wallets()]); show(d); }); }, [gameId]);
  const s = saved?.settings;
  useEffect(() => {
    setHeld('');
    if (s?.treasury) api.holdings(s.network, s.treasury).then((h) => setHeld(`${h.tokens.find((t) => t.mint === s.mint)?.amount ?? 0} ${s.symbol || 'tokens'}`), () => {});
  }, [s]);
  if (!f) return note ? <p className="bad">{note.text}</p> : <p className="muted">Looking…</p>;

  const net = networks.find((n) => n.id === f.network);
  const set = (o: Partial<Form>) => setF({ ...f, ...o });
  const unit = s?.symbol || 'tokens';
  function list<T extends { id: string; title: string }>(key: 'items' | 'gates' | 'rewards', rows: T[]) {
    const put = (next: T[]) => set({ [key]: next } as unknown as Partial<Form>);
    return {
      add: (title: string, rest: Omit<T, 'id' | 'title'>) => put([...rows, { id: slug(title, rows.map((r) => r.id)), title, ...rest } as T]),
      change: (id: string, o: Partial<T>) => put(rows.map((r) => (r.id === id ? { ...r, ...o } : r))),
      remove: (id: string) => put(rows.filter((r) => r.id !== id)),
    };
  }
  const items = list<Item>('items', f.items), gates = list<Gate>('gates', f.gates), rewards = list<Reward>('rewards', f.rewards);
  const save = (next = f) => act(async () => { show(await api.saveToken(gameId, next)); return 'Saved. The genie knows these too: ask for a shop, a locked room or a prize.'; });

  return (
    <div className="token">
      {note && <p className={note.bad ? 'bad' : ''} role="status">{note.text}</p>}
      <h3>Token</h3>
      <LaunchPanel gameId={gameId} wallets={mine} hasToken={!!s} onLaunched={() => void api.tokenDesk(gameId).then(show)} />
      {!s && <p className="muted">Or use a token that exists already:</p>}
      <label>Network
        <select value={f.network} onChange={(e) => set({ network: e.target.value })}>
          {networks.map((n) => <option key={n.id} value={n.id}>{n.name}{n.test ? ' (play money)' : n.sends ? '' : ' (doors only, no payments)'}</option>)}
        </select>
      </label>
      <label>Token address<input value={f.mint} placeholder="A token that exists" onChange={(e) => set({ mint: e.target.value.trim() })} /></label>
      {s && s.mint === f.mint && <p className="muted">{s.name || 'No name'} {s.symbol && `(${s.symbol})`}</p>}
      {!fresh ? net?.sends && <button type="button" onClick={() => setFresh({ name: '', symbol: '', supply: '1000000', decimals: 6 })}>Make a new token</button> : (
        <fieldset>
          <legend>New token</legend>
          <label>Name<input value={fresh.name} maxLength={32} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} /></label>
          <label>Symbol<input value={fresh.symbol} maxLength={10} onChange={(e) => setFresh({ ...fresh, symbol: e.target.value.toUpperCase() })} /></label>
          <label>How many, for ever<input value={fresh.supply} inputMode="decimal" onChange={(e) => setFresh({ ...fresh, supply: e.target.value })} /></label>
          <div className="row">
            <button type="button" className="primary" disabled={busy || !fresh.name || !fresh.symbol} onClick={() => act(async () => {
              const made = await ownTransaction(gameId, { do: 'create', ...fresh }, net!);
              if (!made) return;
              set({ mint: made.mint });
              setFresh(null);
              return `${made.symbol} is made. Press Save to use it here.`;
            })}>Make it</button>
            <button type="button" className="quiet" onClick={() => setFresh(null)}>Cancel</button>
          </div>
        </fieldset>
      )}
      <label>Treasury, where payments go
        <select value={f.treasury} onChange={(e) => set({ treasury: e.target.value })}>
          <option value="">None</option>
          {mine.map((w) => <option key={w.address} value={w.address}>{short(w.address)}</option>)}
        </select>
      </label>
      {held && <p className="muted">It holds {held}.</p>}
      {!mine.length && <><p className="muted">Add your wallet first, to show it is yours.</p><ProveWallet onDone={() => void wallets()} /></>}

      <h3>Things to buy or make</h3>
      <p className="muted">Prices are in {unit}. A price of 0 means it is only made from other things.</p>
      {f.items.map((i) => (
        <fieldset key={i.id}>
          <legend>{i.id}</legend>
          <div className="row">
            <input aria-label="Name" value={i.title} maxLength={60} onChange={(e) => items.change(i.id, { title: e.target.value })} />
            <span className="muted">for</span>
            <input aria-label={`Price of ${i.title}`} title={`Price in ${unit}`} className="small" value={i.price} inputMode="decimal" onChange={(e) => items.change(i.id, { price: e.target.value.trim() })} />
          </div>
          <label className="check"><input type="checkbox" checked={i.burn} onChange={(e) => items.change(i.id, { burn: e.target.checked })} /> Burn the price instead of keeping it</label>
          <label className="check"><input type="checkbox" checked={i.once} onChange={(e) => items.change(i.id, { once: e.target.checked })} /> One per player</label>
          {f.items.length > 1 && (
            <label>Made from
              <select value="" onChange={(e) => items.change(i.id, { needs: [...i.needs, e.target.value] })}>
                <option value="">{i.needs.length ? 'Add another' : 'Nothing else'}</option>
                {f.items.filter((o) => o.id !== i.id).map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
              </select>
            </label>
          )}
          <div className="row">
            {i.needs.map((n, at) => <button type="button" key={at} title="Take it out" onClick={() => items.change(i.id, { needs: i.needs.filter((_, x) => x !== at) })}>{f.items.find((o) => o.id === n)?.title ?? n} ×</button>)}
            <span className="spacer" />
            <button type="button" className="quiet" onClick={() => items.remove(i.id)}>Remove</button>
          </div>
        </fieldset>
      ))}
      <Add what="Add a thing" onAdd={(t) => items.add(t, { price: '1', burn: false, once: false, needs: [] })} />

      <h3>Doors</h3>
      <p className="muted">Open for wallets that hold enough. Use them for rooms, powers, characters or maps.</p>
      {f.gates.map((d) => (
        <fieldset key={d.id}>
          <legend>{d.id}</legend>
          <div className="row">
            <input aria-label="Name" value={d.title} maxLength={60} onChange={(e) => gates.change(d.id, { title: e.target.value })} />
            <span className="muted">at least</span>
            <input aria-label={`Least amount for ${d.title}`} className="small" value={d.min} inputMode="decimal" onChange={(e) => gates.change(d.id, { min: e.target.value.trim() })} />
          </div>
          <label className="check"><input type="checkbox" checked={f.door === d.id} onChange={(e) => set({ door: e.target.checked ? d.id : null })} /> The whole game is behind it</label>
          <button type="button" className="quiet" onClick={() => setF({ ...f, gates: f.gates.filter((x) => x.id !== d.id), door: f.door === d.id ? null : f.door })}>Remove</button>
        </fieldset>
      ))}
      <Add what="Add a door" onAdd={(t) => gates.add(t, { mint: '', min: '1' })} />

      {net?.test && (
        <>
          <h3>Rewards</h3>
          <p className="muted">Paid out of the treasury. A clever player can fool a game into a reward, so keep them small: the daily limits are what protects you.</p>
          {f.rewards.map((r) => (
            <fieldset key={r.id}>
              <legend>{r.id}</legend>
              <div className="row">
                <input aria-label="Name" value={r.title} maxLength={60} onChange={(e) => rewards.change(r.id, { title: e.target.value })} />
                <span className="muted">pays</span>
                <input aria-label={`Amount of ${r.title}`} title={`Amount in ${unit}`} className="small" value={r.amount} inputMode="decimal" onChange={(e) => rewards.change(r.id, { amount: e.target.value.trim() })} />
              </div>
              <label>Times a day for each player<input type="number" min={1} max={100} value={r.perDay} onChange={(e) => rewards.change(r.id, { perDay: Number(e.target.value) })} /></label>
              <button type="button" className="quiet" onClick={() => rewards.remove(r.id)}>Remove</button>
            </fieldset>
          ))}
          <Add what="Add a reward" onAdd={(t) => rewards.add(t, { amount: '1', perDay: 1 })} />
          {f.rewards.length > 0 && <label>Rewards a day, everybody together<input type="number" min={1} value={f.rewardsPerDay} onChange={(e) => set({ rewardsPerDay: Number(e.target.value) })} /></label>}
          {!!s?.rewards.length && s.treasury && (
            <fieldset>
              <legend>Reward pot</legend>
              <label>The most this game may give away, in {unit}<input value={pot} inputMode="decimal" onChange={(e) => setPot(e.target.value.trim())} /></label>
              <button type="button" disabled={busy || !pot} onClick={() => act(async () => ((await ownTransaction(gameId, { do: 'allow', to: saved!.rewardKey, amount: pot, mint: s.mint }, net, s.treasury!)) ? `The pot is set to ${pot} ${unit}.` : undefined))}>Set the pot</button>
              {!published && <p className="muted">Rewards start when the game is published.</p>}
            </fieldset>
          )}
        </>
      )}

      <button type="button" className="primary" disabled={busy || !f.mint} onClick={() => save()}>Save</button>
      {s && <p className="muted">Sold {saved!.totals.sold}, burned for {saved!.totals.burned}, rewards given {saved!.totals.rewards}.</p>}
      {s && <button type="button" className="quiet bad" disabled={busy} onClick={() => act(async () => { await api.removeToken(gameId); show(await api.tokenDesk(gameId)); return 'This game has no token now. What players own is kept.'; })}>Stop using a token here</button>}
    </div>
  );
}

function Add({ what, onAdd }: { what: string; onAdd(title: string): void }) {
  const [text, setText] = useState('');
  const go = () => { if (text.trim()) { onAdd(text.trim()); setText(''); } };
  return (
    <div className="row">
      <input aria-label={what} placeholder="Its name" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
      <button type="button" disabled={!text.trim()} onClick={go}>{what}</button>
    </div>
  );
}
