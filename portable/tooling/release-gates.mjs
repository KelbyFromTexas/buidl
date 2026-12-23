const UNIVERSAL = Object.freeze(['manifest-integrity', 'portable-script-lint', 'headless-determinism', 'replay-restore', 'reviewed-capabilities']);
const DEVICE = Object.freeze(['build-install', 'input-controls', 'render-audio', 'save-resume', 'performance-budget', 'device-smoke']);
export const TARGETS = Object.freeze(['desktop-web', 'mobile-web', 'desktop-native', 'mobile-native', 'console']);

/** Gate requirements are generated for each explicitly selected target. No target is implicitly marked supported. */
export function releaseRequirements(targets = []) {
  if (!Array.isArray(targets) || targets.some(t => !TARGETS.includes(t)) || new Set(targets).size !== targets.length) throw new TypeError('Invalid release targets');
  return [...UNIVERSAL.map(gate => ({ target: 'all', gate })), ...targets.flatMap(target => DEVICE.map(gate => ({ target, gate })))];
}

/** Reports missing evidence as pending, not passed. This checks completeness, not truth of supplied evidence. */
export function assessRelease({ targets = [], evidence = [] } = {}) {
  const expected = releaseRequirements(targets);
  if (!Array.isArray(evidence)) throw new TypeError('Invalid release evidence');
  const required = new Set(expected.map(x => `${x.target}/${x.gate}`));
  const byKey = new Map();
  for (const e of evidence) {
    const key = `${e?.target}/${e?.gate}`;
    if (!required.has(key) || byKey.has(key) || !['passed', 'failed', 'pending'].includes(e.status) || typeof e.evidence !== 'string' || !e.evidence.trim()) throw new TypeError('Invalid or duplicate release gate evidence');
    byKey.set(key, { status: e.status, evidence: e.evidence });
  }
  const checks = expected.map(({ target, gate }) => ({ target, gate, ...(byKey.get(`${target}/${gate}`) ?? { status: 'pending', evidence: 'Not tested' }) }));
  return { ready: targets.length > 0 && checks.every(x => x.status === 'passed'), checks };
}
