// What kind of device it is, told from the names browsers give, and what follows from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardKind, createGraphics, deviceProfile, graphicsDriver, rendererProfile } from '../engine/graphics.js';

const NAMES: Record<string, string[]> = {
  discrete: ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'NVIDIA GeForce GTX 980, or similar', 'nvidia lovelace', 'NVIDIA GeForce GTX 1650/PCIe/SSE2', 'ANGLE (AMD, AMD Radeon RX 7600 (0x00007480) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'AMD Radeon RX 6600M', 'AMD Radeon RX Vega 56', 'Radeon R9 200 Series, or similar', 'AMD Radeon Pro 5500M', 'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics (0x000056A0) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Intel(R) Arc(TM) B580 Graphics', 'intel xe-hpg'],
  integrated: ['ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Intel(R) Iris(R) Xe Graphics', 'Intel(R) HD Graphics, or similar', 'Mesa Intel(R) UHD Graphics 770 (ADL-S GT1)', 'intel gen-12lp', 'intel xe-lpg', 'intel xe-2lpg', 'Intel(R) Arc(TM) Graphics', 'Intel(R) Arc(TM) 140V GPU (16GB)',
    'ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'AMD Radeon 780M Graphics', 'AMD Radeon(TM) Vega 8 Graphics', 'AMD Radeon(TM) RX Vega 11 Graphics', 'AMD Radeon Graphics (radeonsi, renoir, LLVM 15.0.7)', 'NVIDIA GeForce MX150', 'NVIDIA GeForce GT 730', 'NVIDIA GeForce 940M', 'apple common-3', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)', 'Apple GPU'],
  phone: ['Adreno (TM) 740', 'qualcomm adreno-7xx', 'Mali-G78', 'arm valhall', 'ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179', 'PowerVR Rogue GE8320', 'Immortalis-G715', 'Apple A15 GPU'],
  software: ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'Microsoft Basic Render Driver'],
  '': ['', 'WebKit WebGL', 'amd rdna-3', 'constructor'],
};

test('the kind of card is told from the names of browsers and drivers', () => {
  for (const [kind, names] of Object.entries(NAMES)) for (const n of names) assert.equal(cardKind(n), kind, n);
  assert.equal(cardKind(undefined), '');
});

test('a profile has a first quality and a highest one', () => {
  const p = (f: any) => { const { name, start, most } = deviceProfile(f); return [name, start, most].join(); };
  assert.equal(p({}), 'desktop,high,high'); assert.equal(p({ card: 'Intel(R) UHD Graphics 620' }), 'integrated,balanced,high');
  assert.equal(p({ card: 'Adreno (TM) 740', coarse: true }), 'mobile,balanced,balanced'); assert.equal(p({ card: 'Apple GPU', coarse: true }), 'mobile,balanced,balanced');
  assert.equal(p({ card: 'qualcomm adreno-7xx' }), 'integrated,balanced,high'); // a laptop with a phone's processor
  assert.equal(p({ card: 'NVIDIA GeForce RTX 3060', cores: 4 }), 'desktop,balanced,balanced'); assert.equal(p({ card: 'Intel', memory: 2 }), 'integrated,low,low'); assert.equal(p({ software: true }), 'software,low,low');
  const gl = (name: string | null) => ({ capabilities: { maxTextureSize: 16384 }, getContext: () => ({ RENDERER: 1, getExtension: () => (name === null ? null : { UNMASKED_RENDERER_WEBGL: 2 }), getParameter: (k: number) => (k === 2 ? name : 'Intel(R) HD Graphics, or similar') }) });
  assert.equal(rendererProfile(gl('AMD Radeon RX 7600'), {}, false).name, 'desktop'); assert.equal(rendererProfile(gl(null), {}, false).name, 'integrated', 'Firefox');
});

const made = (facts: any, w = 1920, h = 1080, dpr = 1, upscale = false) => { const g = createGraphics() as any, d = graphicsDriver(g) as any; let shadow = 0; d.bind(deviceProfile(facts), (_: any, s: number) => { shadow = s; }, true, upscale); d.viewport(w, h, dpr, false); return { g, d, pixels: () => Math.round(w * h * g.get().pixelRatio ** 2), shadow: () => shadow, frames: (n: number, ms: number) => { while (n-- > 0) d.sample(ms); } }; };

test('graphics built into a processor draw fewer pixels, unless the player asks for all', () => {
  const pc = made({}, 2560, 1600, 2), laptop = made({ card: 'Intel(R) Iris(R) Xe Graphics' }, 2560, 1600, 2);
  assert.ok(pc.pixels() > 5_200_000); assert.equal(pc.shadow(), 2048);
  assert.ok(laptop.pixels() <= 1_600_100); assert.equal(laptop.g.tier, 'balanced'); assert.equal(laptop.g.profile, 'integrated'); assert.equal(laptop.g.get().diagnostics.limits.bufferPixels, 1_600_000);
  laptop.g.configure({ quality: 'high' }); assert.ok(laptop.pixels() <= 3_110_500); assert.equal(laptop.shadow(), 1024, 'an author does not know the device');
  laptop.d.setPlayer('high'); assert.ok(laptop.pixels() > 5_200_000, 'the player does'); assert.equal(laptop.shadow(), 2048);
  laptop.d.setPlayer('auto'); assert.ok(laptop.pixels() <= 3_110_500);
});

test('a strong one rises to high; one that cannot hold it waits longer before each new try', () => {
  const m = made({ card: 'Apple M2' }); m.frames(480, 16); assert.equal(m.g.tier, 'high'); m.frames(3000, 16); assert.equal(m.g.tier, 'high');
  const weak = made({ card: 'Intel(R) UHD Graphics 620' }), tries: number[] = []; let n = 0;
  for (let was = 'balanced'; n < 40_000; n++) { weak.d.sample(weak.g.tier === 'high' ? 34 : 16); if (weak.g.tier === 'high' && was !== 'high') tries.push(n); was = weak.g.tier; }
  const gaps = tries.slice(1).map((t, i) => t - tries[i]!); // the first gap also holds the 240 frames in which smaller sizes were tried, once
  assert.ok(gaps[0]! > 900 && gaps[1]! > (gaps[0]! - 240) * 1.8 && gaps[2]! > gaps[1]! * 1.8, gaps.join());
  // the same where resolution goes before quality
  const sharp = made({}, 2560, 1440, 1, true); let turns = 0, last = ''; for (let i = 0; i < 12_000; i++) { sharp.d.sample(sharp.g.get().resolutionScale > 0.85 ? 34 : 16); const q = sharp.g.tier + sharp.g.get().resolutionScale; if (q !== last) { turns++; last = q; } }
  assert.ok(turns <= 12, `${turns} changes in more than three minutes`); // five tries, each after twice the time; about 48 without the waiting
  const phone = made({ coarse: true, card: 'Adreno (TM) 740' }, 390, 844, 3); phone.frames(5000, 16); assert.equal(phone.g.tier, 'balanced', 'a phone stays cool');
});
