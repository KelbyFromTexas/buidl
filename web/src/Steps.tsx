import { useEffect, useState } from 'react';

export type Plan = { goal: string; steps: string[]; next: number; sent: boolean };
const key = (gameId: string) => `genie-plan:${gameId}`;

/** The plan outlives a reload of the page. */
export function usePlan(gameId: string) {
  const [plan, setPlan] = useState<Plan | null>(() => {
    try { return JSON.parse(localStorage.getItem(key(gameId)) ?? 'null'); } catch { return null; }
  });
  useEffect(() => {
    if (plan) localStorage.setItem(key(gameId), JSON.stringify(plan));
    else localStorage.removeItem(key(gameId));
  }, [gameId, plan]);
  return [plan, setPlan] as const;
}

/** Nothing is built until the owner says so, step by step. */
export function Steps({ plan, running, failed, onBuild, onChange }: {
  plan: Plan; running: boolean; failed: boolean; onBuild(step: string): void; onChange(plan: Plan | null): void;
}) {
  // a sent step counts as done once its run has ended without an error
  const done = plan.sent && !running && !failed ? plan.next + 1 : plan.next;
  const over = done >= plan.steps.length;
  return (
    <div className="steps">
      <ol>
        {plan.steps.map((step, i) => (
          <li key={i} className={i < done ? 'done' : i === done ? 'now' : ''}>{step}</li>
        ))}
      </ol>
      {!over && (
        <>
          <button type="button" className="primary" disabled={running}
            onClick={() => { onChange({ ...plan, next: done, sent: true }); onBuild(plan.steps[done]!); }}>
            {running ? 'Building…' : plan.sent && failed && done === plan.next ? 'Try again' : `Build step ${done + 1}`}
          </button>
          <button type="button" disabled={running} onClick={() => onChange({ ...plan, next: done + 1, sent: false })}>Skip</button>
        </>
      )}
      <button type="button" className="quiet" disabled={running} onClick={() => onChange(null)}>{over ? 'Finished' : 'Drop plan'}</button>
    </div>
  );
}
