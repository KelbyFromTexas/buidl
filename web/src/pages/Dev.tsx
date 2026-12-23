import { useEffect, useState } from 'react';
import { api, type Metrics } from '../api.ts';
import { Notice } from '../ui.tsx';

const STAGES = ['classify', 'context', 'model', 'test', 'total'] as const;
const secs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** The developer's view of where wishes spend their time. */
export function Dev() {
  const [data, setData] = useState<Metrics | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    document.title = 'Genie numbers';
    api.metrics().then(setData, (e) => setError(e.message));
  }, []);
  if (!data) return <main className="center">{error ? <Notice bad>{error}</Notice> : <p className="muted">Counting…</p>}</main>;
  return (
    <main className="profile">
      <h1>Genie numbers</h1>
      <p>
        {data.wishes} wishes · {data.errorRate}% failed · {data.rollbackRate}% undone · {data.reused}% reused · ${data.cost.toFixed(2)} in all, ${data.spentToday.toFixed(2)} today (at API list price)
      </p>
      {data.routes.map((r) => (
        <section key={r.route}>
          <h2>{r.route}</h2>
          <p className="muted">
            {r.count} wishes, {r.failed} failed, {r.outputTokens} output tokens, {r.promptCache}% of input cached
          </p>
          <table>
            <thead>
              <tr><th>Stage</th><th>P50</th><th>P95</th><th>P99</th></tr>
            </thead>
            <tbody>
              {STAGES.map((stage) => (
                <tr key={stage}>
                  <td>{stage}</td>
                  {r.ms[stage]!.map((ms, i) => <td key={i}>{secs(ms)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </main>
  );
}
