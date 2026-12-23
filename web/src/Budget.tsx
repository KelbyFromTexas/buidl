import { useEffect, useRef, useState } from 'react';
import { api, dollars, type Budget as Money } from './api.ts';

const NAMES: Record<string, string> = { model: '3D model', rig: 'Make it walk', voice: 'Voice', music: 'Music', sound: 'Recorded sound' };

/** What this game may spend on its genie, and where it went. */
export function Budget({ gameId, finished }: { gameId: string; finished: number }) {
  const [b, setB] = useState<Money | null>(null);
  const [form, setForm] = useState({ on: false, dayLimit: '', jobLimit: '' });
  const [amount, setAmount] = useState('5');
  const [note, setNote] = useState<{ bad?: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef(crypto.randomUUID()); // kept until it went through, so pressing again after a dropped answer adds nothing twice
  const act = async (what: () => Promise<Money>, done?: string) => {
    setBusy(true);
    setNote(null);
    try {
      const now = await what();
      setB(now);
      setForm({ on: now.on, dayLimit: now.dayLimit, jobLimit: now.jobLimit });
      if (done) setNote({ text: done });
    } catch (e) {
      setNote({ bad: true, text: e instanceof Error ? e.message : String(e) });
    }
    setBusy(false);
  };
  useEffect(() => void act(() => api.budget(gameId)), [gameId, finished]);
  if (!b) return <p className={note ? 'bad' : 'muted'}>{note?.text ?? 'Counting…'}</p>;
  const download = async () => {
    const url = URL.createObjectURL(await api.budgetCsv(gameId));
    Object.assign(document.createElement('a'), { href: url, download: 'budget.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="token">
      {note && <p className={note.bad ? 'bad' : ''} role="status">{note.text}</p>}
      <h3>${b.free} free to spend</h3>
      <p className="muted">Test credits: play money, spent at the real prices. {b.held !== '0' && `$${b.held} is held for work under way. `}{b.on && `Used today: $${b.usedToday} of $${b.dayLimit}.`}</p>
      <form className="token" onSubmit={(e) => { e.preventDefault(); void act(() => api.setBudget(gameId, form), 'Saved.'); }}>
        <label className="check"><input type="checkbox" checked={form.on} onChange={(e) => setForm({ ...form, on: e.target.checked })} /> This game pays for its genie</label>
        <div className="row">
          <label>Most in a day, $<input value={form.dayLimit} inputMode="decimal" onChange={(e) => setForm({ ...form, dayLimit: e.target.value.trim() })} /></label>
          <label>Most for one job, $<input value={form.jobLimit} inputMode="decimal" onChange={(e) => setForm({ ...form, jobLimit: e.target.value.trim() })} /></label>
        </div>
        <button className="primary" disabled={busy}>Save</button>
      </form>
      {b.canAdd && (
        <div className="row">
          <input aria-label="Test credits to add" value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value.trim())} />
          <button type="button" disabled={busy || !amount} onClick={() => void act(async () => { const now = await api.addCredits(gameId, amount, ref.current); ref.current = crypto.randomUUID(); return now; }, 'Added.')}>Add test credits</button>
        </div>
      )}
      <h3>What things cost</h3>
      <p className="muted">{b.markup !== 1 && `Prices are ${b.markup} times what the AI services charge us. `}Wishes, plans, pictures and sound effects depend on how much the model did{b.usualWish ? `, lately about $${b.usualWish} a wish` : ''}. A wish that fails or is stopped still costs the work done until then. {b.offers.length > 0 && 'Other services cost at most:'}</p>
      {b.offers.length > 0 && <ul className="lines">{b.offers.map((o) => <li key={o.kind + o.service}><span>{NAMES[o.kind] ?? o.kind} <small className="muted">{o.name}</small></span><span className="sum">{dollars(Math.max(o.price, o.fromPicture))}</span></li>)}</ul>}
      <h3>History</h3>
      {!b.lines.length && <p className="muted">Nothing yet.</p>}
      <ul className="lines">
        {b.lines.map((l) => (
          <li key={l.n}>
            <span>{l.note}<br /><small className="muted">{new Date(l.at).toLocaleString()}</small></span>
            <span className="sum">{l.amount.startsWith('-') ? `−$${l.amount.slice(1)}` : `+$${l.amount}`}<br /><small className="muted">${l.after}</small></span>
          </li>
        ))}
      </ul>
      {b.lines.length > 0 && <button type="button" onClick={() => void download().catch((e) => setNote({ bad: true, text: String(e.message ?? e) }))}>Download all of it (CSV)</button>}
    </div>
  );
}
