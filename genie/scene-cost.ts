// What the scene of a tested game costs (engine/cost.js works it out in the page), as advice for the genie.
export type CostReport = { draws: number; triangles: number; pictures: number; shapes: number; bodies: number; lamps: number; advice: string[] };
const NUMBERS = ['draws', 'triangles', 'pictures', 'shapes', 'bodies', 'lamps'] as const;

/** The page may say anything, so only plain numbers and short plain text get through. */
export function parseCost(raw: unknown): CostReport | undefined {
  if (typeof raw !== 'string' || !raw || raw.length > 6000) return undefined;
  try {
    const o = JSON.parse(raw), n = Object.fromEntries(NUMBERS.map((k) => [k, Number.isFinite(o[k]) && o[k] >= 0 ? Math.round(o[k]) : 0]));
    const advice = (Array.isArray(o.advice) ? o.advice : []).slice(0, 6).map((a: unknown) => String(a).replace(/[^\w ,.:;"#%()-]/g, '').slice(0, 260));
    return { ...n, advice } as CostReport;
  } catch { return undefined; }
}
export function describeCost(c?: CostReport): string {
  if (!c?.advice.length) return '';
  return ['Scene cost, too much for a phone (advice, not a fault; the names are from the game). Change it if the look allows:', ...c.advice.map((a) => `- ${a}`)].join('\n');
}
