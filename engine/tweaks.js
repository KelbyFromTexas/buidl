// Live settings the genie can change without writing code. Shared by the server (to validate) and the game
// frame (to apply). They travel with the game as one line: `export const tweaks = {...};`

export const SKIES = {
  day: {},
  sunset: { top: 0x5b4b9e, bottom: 0xffa26b, light: 0.8, sun: 0xffb066 },
  dawn: { top: 0x7a86c8, bottom: 0xffd9c2, light: 0.85, sun: 0xffe0b0 },
  night: { top: 0x060a1f, bottom: 0x27365f, light: 0.35, sun: 0x9fb4ff, clouds: 6 },
  space: { top: 0x000005, bottom: 0x120a2a, light: 0.55, sun: 0xffffff, clouds: false },
};
export const SCHEMA = {
  speed: { min: 1, max: 30, base: 7 },
  jump: { min: 0, max: 40, base: 8.5 },
  gravity: { min: 2, max: 80, base: 22 },
  distance: { min: 2, max: 30, base: 7 }, // camera
  view: { values: ['third', 'first'] },
  sky: { values: Object.keys(SKIES) },
  weather: { values: ['clear', 'rain', 'snow', 'fog', 'storm'] },
};

/** Only known settings with sane values get through, whoever wrote them. */
export function cleanTweaks(raw) {
  const out = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const [key, rule] of Object.entries(SCHEMA)) {
    const v = Object.hasOwn(raw, key) ? raw[key] : undefined;
    if (rule.values) {
      if (rule.values.includes(v)) out[key] = v;
    } else if (Number.isFinite(v)) out[key] = Math.round(Math.min(rule.max, Math.max(rule.min, v)) * 100) / 100;
  }
  return out;
}

/** Applies settings to a running world. `before` is what was applied last, so nothing is rebuilt twice. */
export function applyTweaks(world, raw, before = {}) {
  const t = cleanTweaks(raw);
  const c = world.controller;
  for (const key of ['speed', 'jump', 'gravity', 'distance']) if (key in t) c[key] = t[key];
  if (t.view) c.mode = t.view;
  if (t.sky && t.sky !== before.sky) world.kit.sky(SKIES[t.sky]);
  if (t.weather && (t.weather !== before.weather || t.sky !== before.sky)) world.gen.weather(t.weather);
  return t;
}

const LINE = /^export const tweaks = (\{.*\});[ \t]*\r?$/m;

export function readTweaks(code) {
  try {
    return cleanTweaks(JSON.parse(LINE.exec(code)?.[1] ?? '{}'));
  } catch {
    return {};
  }
}
export function writeTweaks(code, tweaks) {
  const line = `export const tweaks = ${JSON.stringify(cleanTweaks(tweaks))};`;
  return LINE.test(code) ? code.replace(LINE, () => line) : `${code.replace(/\s*$/, '')}\n\n${line}\n`;
}
