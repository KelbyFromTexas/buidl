// world.art: one look for a whole game. Sky, sun, fill, mist, exposure, colours and a finishing grade belong together,
// and none of them depends on the device: a weak one draws fewer pixels, not another picture.

import { describe } from './materials.js';

export const ROLES = Object.freeze(['base', 'secondary', 'accent', 'goal', 'danger']); // as in the style note of a game
const look = (style, family, palette, light, grade, more = {}) => Object.freeze({ style, family, palette: Object.freeze(Object.fromEntries(ROLES.map((r, i) => [r, palette[i]]))), light: Object.freeze(light), grade: Object.freeze({ contrast: 1, saturation: 1, brightness: 1, warmth: 0, vignette: 0, ...grade }), exposure: 1, bloom: 0, roughness: 0.8, environment: 'daylight', chroma: 0.2, ...more });

// light: top and bottom of the sky; sun colour, strength and where it stands [x, height, z]; fill from above and from the ground; mist from .. to
export const LOOKS = Object.freeze({
  storybook: look('Bright picture-book day, soft and friendly', 'toon', [0x6fae4f, 0xe8c27a, 0xef6f53, 0xffd447, 0xd1345b],
    { top: 0x3f9dff, bottom: 0xd4f1ff, sun: 0xfff0d2, power: 2.15, from: [22, 34, 18], sky: 0xdcefff, ground: 0x8fae5a, fill: 1.25, mist: [80, 290], clouds: 22 }, { saturation: 1.08 }),
  golden: look('Golden hour: long shadows, warm light, blue shade', 'real', [0x7d7a4b, 0xb98a5a, 0xe2733b, 0xffd27a, 0xb3323a],
    { top: 0x4a6fa8, bottom: 0xffc48a, sun: 0xffa95c, power: 3.6, from: [34, 12, 16], sky: 0x9db4e0, ground: 0x7a5a3c, fill: 0.7, mist: [60, 260], clouds: 12, cloud: 0xffd9b8 }, { contrast: 1.06, saturation: 1.08, warmth: 0.08, vignette: 0.18 }, { bloom: 0.2, environment: 'dusk' }),
  overcast: look('Grey northern day, soft light, quiet colours', 'real', [0x6b7060, 0x8a857a, 0xb0653f, 0xd9c46a, 0x9c2f2f],
    { top: 0x8d9aa5, bottom: 0xc9d0d3, sun: 0xe8eef2, power: 1.1, from: [14, 40, 10], sky: 0xd5dde2, ground: 0x6f6c62, fill: 1.7, mist: [35, 190], clouds: 0, disk: false }, { contrast: 1.04, saturation: 0.8, vignette: 0.15 }, { chroma: 0.1 }),
  alpine: look('Thin cold air, hard sun, snow and dark pines', 'real', [0xdfe8ee, 0x46584f, 0x2f6fb0, 0xffb52e, 0xc83232],
    { top: 0x1f5fb5, bottom: 0xcfe6f7, sun: 0xfffaf0, power: 3.6, from: [20, 26, 26], sky: 0xb4d2f5, ground: 0xaebac4, fill: 0.95, mist: [110, 420], clouds: 8 }, { contrast: 1.08, saturation: 0.96, warmth: -0.03 }, { exposure: 0.9, chroma: 0.13 }),
  desert: look('White noon over red sand, short shadows', 'real', [0xc98f5a, 0x9c5a3c, 0x2d8f8a, 0xffe08a, 0xa82a1c],
    { top: 0x5f9fcf, bottom: 0xf6dcb0, sun: 0xfff0cf, power: 4, from: [10, 42, 12], sky: 0xe8d9bd, ground: 0xc08a58, fill: 0.9, mist: [70, 320], clouds: 0 }, { contrast: 1.05, saturation: 0.98, warmth: 0.05 }, { exposure: 0.88, roughness: 0.92, chroma: 0.15 }),
  noir: look('Black and white night with one red thing', 'real', [0x3a3d42, 0x85888c, 0xb3202a, 0xe8e4d8, 0xd01f2b],
    { top: 0x05070b, bottom: 0x2a2f38, sun: 0xdfe8f5, power: 2.6, from: [-30, 20, 14], sky: 0x59616e, ground: 0x14151a, fill: 0.7, mist: [25, 130], clouds: 0, disk: false }, { contrast: 1.22, saturation: 0.35, vignette: 0.42 }, { bloom: 0.2, roughness: 0.5, environment: 'studio', chroma: 0.05 }),
  neon: look('Wet city night, magenta against cyan', 'real', [0x1d1b3a, 0x3f3a78, 0xff3fa4, 0x3df5e6, 0xff4b3a],
    { top: 0x0a0720, bottom: 0x4a1f6e, sun: 0x8f9dff, power: 1.5, from: [-24, 30, 12], sky: 0x7a4fd6, ground: 0x2a1246, fill: 1.2, mist: [30, 170], clouds: 0, disk: false }, { contrast: 1.1, saturation: 1.25, vignette: 0.3 }, { bloom: 0.5, roughness: 0.32, environment: 'studio', chroma: 0.26 }),
  bunker: look('Underground works: concrete, lamps, thick air', 'real', [0x5d6263, 0x3f4a48, 0xd38a2c, 0xe9d36b, 0xb5301f],
    { top: 0x10161a, bottom: 0x232c30, sun: 0xcfe0dc, power: 0.6, from: [8, 40, 6], sky: 0x8fa5a6, ground: 0x2c2a26, fill: 0.75, mist: [14, 80], clouds: 0, disk: false }, { contrast: 1.1, saturation: 0.82, warmth: 0.03, vignette: 0.34 }, { exposure: 1.1, environment: 'studio', bloom: 0.15, chroma: 0.09 }),
  dream: look('Pastel dawn, low contrast, things float', 'toon', [0xc9b6e4, 0xf5c6d6, 0x8fd3d1, 0xfff0a8, 0xe0608a],
    { top: 0xb9a7ea, bottom: 0xffdbe6, sun: 0xffe6d8, power: 1.6, from: [26, 22, 20], sky: 0xf3e6ff, ground: 0xd9b8d4, fill: 1.6, mist: [45, 210], clouds: 26, cloud: 0xfff0f6 }, { contrast: 0.94, saturation: 0.92, brightness: 1.03 }, { bloom: 0.25, chroma: 0.12 }),
});

const LIMITS = { contrast: [0.7, 1.5], saturation: [0, 1.6], brightness: [0.8, 1.2], warmth: [-0.3, 0.3], vignette: [0, 0.6] };
const plain = Object.freeze({ contrast: 1, saturation: 1, brightness: 1, warmth: 0, vignette: 0 });
const within = (v, [lo, hi], other) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : other);

/** The grade in words the browser's own compositor knows, so it is the same after every renderer and quality. */
export function gradeFilter(g) {
  const out = []; const say = (name, v) => { if (Math.abs(v - 1) > 1e-3) out.push(`${name}(${+v.toFixed(3)})`); };
  if (g.warmth > 1e-3) out.push(`sepia(${+g.warmth.toFixed(3)})`); // before the rest, so that saturation still counts
  if (g.warmth < -1e-3) out.push(`hue-rotate(${+(-g.warmth * 40).toFixed(1)}deg)`); // toward blue
  say('brightness', g.brightness); say('contrast', g.contrast); say('saturate', g.saturation);
  return out.join(' ') || 'none';
}

const cube = (x) => Math.cbrt(x);
/** Linear red, green, blue to OKLab, where equal steps look equal. */
export function lab({ r, g, b }) {
  const l = cube(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = cube(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = cube(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function rgb([L, a, b], out) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3, one = (v) => Math.min(1, Math.max(0, v));
  return out.setRGB(one(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), one(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), one(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s));
}

export function createArt(world) {
  const { THREE } = world, given = new WeakMap(); // mesh -> the materials it had before it was fitted
  let current = null, grade = plain;
  const known = (name) => { if (!Object.hasOwn(LOOKS, name)) throw new Error(`Unknown look "${name}". There are: ${Object.keys(LOOKS).join(', ')}`); return LOOKS[name]; };
  const labs = (roles) => roles.map((r) => lab(new THREE.Color(current.palette[r])));
  const need = () => { if (!current) throw new Error('Choose a look first: world.art.use(...)'); };
  const colourful = (m) => m?.color?.isColor && !m.gpu?.forming && !m.userData.art && !m.isMeshBasicMaterial && !m.isShaderMaterial;
  const own = (m) => { m.userData.art = true; return m; }; // already in the colours of the look
  const again = (m) => { const copy = m.clone(); for (const e of m.gpu?.effects ?? []) describe(copy, e.name, e.values); return copy; }; // a copy forgets its effects
  const art = {
    looks: Object.freeze(Object.keys(LOOKS)),
    get current() { return current; },
    /** What the browser half shows. */
    get grade() { return grade; },
    /** use('golden', { palette: { accent: 0x33aaff }, light: { fill: 1 }, grade: { vignette: 0 } }) */
    use(name, change = {}) {
      if (name === null) { current = null; grade = plain; world.graphics?.configure?.({ exposure: 1 }); return null; }
      const base = known(name), palette = { ...base.palette };
      for (const r of ROLES) if (change.palette?.[r] !== undefined) palette[r] = new THREE.Color(change.palette[r]).getHex();
      const g = {}; for (const k of Object.keys(LIMITS)) g[k] = within(change.grade?.[k], LIMITS[k], base.grade[k]);
      const next = Object.freeze({ ...base, name, palette: Object.freeze(palette), light: Object.freeze({ ...base.light, ...change.light }), grade: Object.freeze(g), exposure: within(change.exposure, [0.25, 4], base.exposure), bloom: within(change.bloom, [0, 2], base.bloom) });
      const l = next.light;
      if (change.sky !== false) world.kit.sky({ top: l.top, bottom: l.bottom, sun: l.sun, sunLight: l.power, sunFrom: l.from, fill: l.sky, ground: l.ground, fillLight: l.fill, fog: l.mist, clouds: l.clouds || false, cloud: l.cloud, disk: l.disk });
      current = next; grade = next.grade;
      // fewer pixels on a weak device, but still shadows and glow
      world.graphics?.configure?.({ exposure: next.exposure, preserveArt: change.preserveArt !== false });
      if (next.family === 'real') world.surfaces?.environment?.(next.environment);
      if (next.bloom || world.postEffects) world.fx.post({ ...world.postEffects, bloom: next.bloom });
      return next;
    },
    color(role) { need(); if (!Object.hasOwn(current.palette, role)) throw new Error(`Unknown role "${role}". There are: ${ROLES.join(', ')}`); return current.palette[role]; },
    /** A material in the manner of the look: material('base'), material('accent', { roughness: 0.3 }). */
    material(role, options = {}) {
      const color = art.color(role);
      if (current.family === 'toon') return own(world.kit.toon(color, options));
      return own(new THREE.MeshStandardMaterial({ color, roughness: current.roughness, metalness: 0, ...options }));
    },
    /** Brings something made elsewhere nearer to the look. Its own materials are kept, so it can be fitted again. */
    fit(object, { strength = 0.5 } = {}) {
      need(); const k = within(strength, [0, 1], 0.5), hues = labs(['base', 'secondary', 'accent']), ground = new THREE.Color(current.palette.base), tint = new THREE.Color(0xffffff).lerp(ground.multiplyScalar(1 / Math.max(ground.r, ground.g, ground.b, 1e-3)), 0.5 * k), made = new Map(); let count = 0;
      object.traverse((o) => {
        if (!o.isMesh) return;
        if (!given.has(o)) given.set(o, o.material);
        const fitted = [given.get(o)].flat().map((m) => {
          if (!colourful(m)) return m;
          if (made.has(m)) return made.get(m);
          const copy = again(m); made.set(m, copy); count++;
          if (m.map || m.vertexColors) copy.color.multiply(tint);
          else {
            // lightness is what makes it readable and stays; the hue goes toward the nearest one of the look
            const c = lab(m.color), near = hues.reduce((a, b) => (Math.hypot(a[1] - c[1], a[2] - c[2]) <= Math.hypot(b[1] - c[1], b[2] - c[2]) ? a : b));
            let a = c[1] + (near[1] - c[1]) * k, b = c[2] + (near[2] - c[2]) * k; const strong = Math.hypot(a, b), most = Math.max(current.chroma, strong * (1 - k));
            if (strong > most) { a *= most / strong; b *= most / strong; }
            rgb([c[0], a, b], copy.color);
          }
          if (Number.isFinite(copy.roughness) && copy.metalness < 0.5) copy.roughness += (current.roughness - copy.roughness) * k * 0.6;
          return copy;
        });
        o.material = Array.isArray(given.get(o)) ? fitted : fitted[0];
      });
      return count;
    },
    /** Which plain colours are far from every colour of the look: [{ where, color, away }], the farthest first. */
    check(object = world.scene, { limit = 0.12 } = {}) {
      need(); const hues = labs(ROLES), out = new Map();
      object.traverse((o) => { if (o.isMesh && o.visible) for (const m of [o.material].flat()) {
        if (!colourful(m) || m.map || m.vertexColors || out.has(m)) continue;
        const c = lab(m.color); if (Math.hypot(c[1], c[2]) < 0.04) continue; // greys go with everything
        const away = Math.min(...hues.map((h) => Math.hypot(h[1] - c[1], h[2] - c[2]))); if (away > limit) out.set(m, { where: o.name || o.type, color: `#${m.color.getHexString()}`, away: +away.toFixed(3) });
      } });
      return [...out.values()].sort((a, b) => b.away - a.away);
    },
  };
  return Object.freeze(art);
}
