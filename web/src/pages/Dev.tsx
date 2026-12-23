import { useEffect, useState } from 'react';
import { api, type Metrics } from '../api.ts';
import { Notice } from '../ui.tsx';
import '../sitewide-market-dev.css';

const STAGES = ['classify', 'context', 'model', 'test', 'total'] as const;
const secs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** The developer's view of where wishes spend their time. */
export function Dev() {
  const [data, setData] = useState<Metrics | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    document.title = 'Genie numbers';
    setError('');
    let gone = false;
    api.metrics().then(value => { if (!gone) setData(value); }, e => { if (!gone) setError(e.message); });
    return () => {gone = true;};
  }, [retry]);
  const stats = data ? [
    { label: 'Wishes', value: String(data.wishes), note: 'Recorded requests' },
    { label: 'Failed', value: `${data.errorRate}%`, note: 'Error rate' },
    { label: 'Undone', value: `${data.rollbackRate}%`, note: 'Rollback rate' },
    { label: 'Reused', value: `${data.reused}%`, note: 'Reused results' },
    { label: 'Total API cost', value: `$${data.cost.toFixed(2)}`, note: 'At API list price' },
    { label: 'Today’s API cost', value: `$${data.spentToday.toFixed(2)}`, note: 'At API list price' },
  ] : [];
  return (
    <main className="profile dev-page">
      <header className="dev-heading">
        <p className="market-kicker"><span /> Developer observatory</p>
        <h1>Genie numbers</h1>
        <p className="market-lead">Recorded wish outcomes, estimated API cost and timing measurements across processing routes.</p>
      </header>
      {!data ? (error ? <section className="dev-state"><Notice bad>{error}</Notice><button onClick={()=>setRetry(n=>n+1)}>Retry</button></section> : <section className="dev-state" aria-busy="true"><p className="muted" role="status">Counting…</p></section>) : <>
      <dl className="dev-metrics" aria-label="Wish metrics">
        {stats.map(s => <div key={s.label} className="dev-stat"><dt>{s.label}</dt><dd>{s.value}</dd><small>{s.note}</small></div>)}
      </dl>
      <div className="dev-routes-heading"><h2>Route performance</h2><p className="muted">Latency percentiles by processing stage. P50 is the median; P95 and P99 describe the slower end of the observed requests.</p></div>
      {data.routes.length === 0 && <section className="dev-state"><h3>No measured routes yet</h3><p className="muted">Timing distributions appear when wishes have been recorded.</p></section>}
      <div className="dev-route-grid">
      {data.routes.map((r) => (
        <section key={r.route} className="dev-route-card">
          <div className="dev-route-heading"><h3>{r.route}</h3><span className="dev-route-count">{r.count} {r.count===1?'wish':'wishes'}</span></div>
          <dl className="dev-route-stats"><div><dt>Failed</dt><dd>{r.failed}</dd></div><div><dt>Output tokens</dt><dd>{r.outputTokens}</dd></div><div><dt>Input cached</dt><dd>{r.promptCache}%</dd></div></dl>
          <table aria-label={`${r.route} timing percentiles`}>
            <thead>
              <tr><th scope="col">Stage</th><th scope="col">P50</th><th scope="col">P95</th><th scope="col">P99</th></tr>
            </thead>
            <tbody>
              {STAGES.map((stage) => (
                <tr key={stage}>
                  <th scope="row">{stage}</th>
                  {[0,1,2].map((i) => <td key={i}>{typeof r.ms[stage]?.[i] === 'number' && Number.isFinite(r.ms[stage]![i]) ? secs(r.ms[stage]![i]!) : '—'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      </div>
      </>}
    </main>
  );
}
