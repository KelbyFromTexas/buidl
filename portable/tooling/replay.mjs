import { cloneJson, hashJson } from './canonical.mjs';

const MAX_TICKS = 10_000;
const HASH = /^[a-f0-9]{64}$/;

function digest(value, label) {
  if (typeof value !== 'string' || !HASH.test(value)) throw new TypeError(`${label} must be a SHA-256 digest`);
  return value;
}
function takeSnapshot(world) {
  const s = cloneJson(world.snapshot());
  if (s.version !== 1 || !Number.isSafeInteger(s.tick) || s.tick < 0 || !Number.isInteger(s.tickHz) || s.tickHz < 1 || s.tickHz > 240) throw new TypeError('Expected a version-1 fixed-tick world snapshot');
  return s;
}
function checkInputs(inputs) {
  if (!Array.isArray(inputs) || inputs.length > MAX_TICKS) throw new TypeError('Replay input list exceeds limits');
  return cloneJson(inputs);
}
function checkAdvance(before, after) {
  if (after.tick !== before.tick + 1 || after.tickHz !== before.tickHz) throw new Error('Portable step must advance exactly one fixed tick');
}
const defaultStep = (world, systems, inputs) => world.step(systems, inputs);

/** Record a trusted host-supplied world and systems. Does not load or eval a script from a package. */
export function recordReplay({ packageDigest, worldFactory, systems = [], inputs, initialSnapshot, step = defaultStep }) {
  digest(packageDigest, 'Package digest');
  const commands = checkInputs(inputs);
  const world = worldFactory(initialSnapshot === undefined ? undefined : cloneJson(initialSnapshot));
  const initial = takeSnapshot(world);
  if (initialSnapshot !== undefined && hashJson(initial) !== hashJson(initialSnapshot)) throw new Error('World did not restore the supplied initial snapshot');
  const checkpoints = [];
  let current = initial;
  for (const command of commands) {
    step(world, systems, cloneJson(command));
    const next = takeSnapshot(world);
    checkAdvance(current, next);
    checkpoints.push(hashJson(next));
    current = next;
  }
  return { version: 1, packageDigest, tickHz: initial.tickHz, initial, inputs: commands, checkpoints, finalDigest: hashJson(current) };
}

/** Replays recorded commands from the exact initial world; reports the first divergent tick. */
export function verifyReplay({ replay, packageDigest, worldFactory, systems = [], step = defaultStep }) {
  const r = cloneJson(replay);
  digest(packageDigest, 'Expected package digest');
  if (r.version !== 1 || r.packageDigest !== packageDigest || !Array.isArray(r.inputs) || r.inputs.length > MAX_TICKS || !Array.isArray(r.checkpoints) || r.checkpoints.length !== r.inputs.length || r.checkpoints.some(h => typeof h !== 'string' || !HASH.test(h)) || typeof r.finalDigest !== 'string' || !HASH.test(r.finalDigest) || r.initial?.tickHz !== r.tickHz) throw new TypeError('Invalid replay or wrong package digest');
  const world = worldFactory(cloneJson(r.initial));
  let current = takeSnapshot(world);
  const initialDigest = hashJson(r.initial), observedInitial = hashJson(current);
  if (observedInitial !== initialDigest) return { ok: false, tick: r.initial.tick, expected: initialDigest, actual: observedInitial };
  for (const [i, command] of r.inputs.entries()) {
    step(world, systems, cloneJson(command));
    const next = takeSnapshot(world);
    checkAdvance(current, next);
    const actual = hashJson(next), expected = r.checkpoints[i];
    if (actual !== expected) return { ok: false, tick: next.tick, expected, actual };
    current = next;
  }
  const actual = hashJson(current);
  if (actual !== r.finalDigest) return { ok: false, tick: current.tick, expected: r.finalDigest, actual };
  return { ok: true, ticks: r.inputs.length, finalDigest: actual, snapshot: current };
}

/** Also compare independently initialized worlds, so randomness in setup is detected. */
export function testDeterminism(options) {
  const first = recordReplay(options), second = recordReplay(options);
  const initialA = hashJson(first.initial), initialB = hashJson(second.initial);
  if (initialA !== initialB) return { ok: false, tick: first.initial.tick, expected: initialA, actual: initialB };
  for (let i = 0; i < first.checkpoints.length; ++i) {
    if (first.checkpoints[i] !== second.checkpoints[i]) return { ok: false, tick: first.initial.tick + i + 1, expected: first.checkpoints[i], actual: second.checkpoints[i] };
  }
  const restored = verifyReplay({ ...options, replay: first });
  return restored.ok ? { ...restored, replay: first } : restored;
}
