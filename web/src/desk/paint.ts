// Pictures for the things in the room, drawn on canvases so nothing has to be downloaded.
import * as THREE from 'three';

export type Pen = CanvasRenderingContext2D;
export const DISPLAY = "'Space Grotesk', system-ui, sans-serif";

export function paint(w: number, h: number, draw: (c: Pen, w: number, h: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The same picture every visit. */
export function seeded(seed: number) {
  return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
}

const text = (c: Pen, s: string, x: number, y: number, size: number, color: string, weight = 700, align: CanvasTextAlign = 'left') => {
  c.font = `${weight} ${size}px ${DISPLAY}`; c.fillStyle = color; c.textAlign = align; c.textBaseline = 'alphabetic'; c.fillText(s, x, y);
};

/** The maker's cube, as on the site's logo. */
export function cube(c: Pen, x: number, y: number, r: number, top: string, left: string, right: string) {
  const a = r * .866, b = r / 2;
  for (const [color, pts] of [[top, [[0, -r], [a, -b], [0, 0], [-a, -b]]], [left, [[-a, -b], [0, 0], [0, r], [-a, b]]], [right, [[a, -b], [0, 0], [0, r], [a, b]]]] as const) {
    c.beginPath(); pts.forEach(([px, py], i) => (i ? c.lineTo(x + px, y + py) : c.moveTo(x + px, y + py))); c.closePath(); c.fillStyle = color; c.fill();
  }
}

export const wood = (base: string, dark: string, planks = 0, seed = 7) => paint(1024, 1024, (c, w, h) => {
  const r = seeded(seed);
  c.fillStyle = base; c.fillRect(0, 0, w, h);
  const rows = planks || 1, ph = h / rows;
  for (let i = 0; i < rows; i++) {
    c.save(); c.beginPath(); c.rect(0, i * ph, w, ph); c.clip();
    c.globalAlpha = r() * .22; c.fillStyle = dark; c.fillRect(0, i * ph, w, ph);
    c.strokeStyle = dark;
    for (let k = 0; k < (planks ? 14 : 90); k++) {
      const y = i * ph + r() * ph, bend = (r() - .5) * 26;
      c.globalAlpha = .05 + r() * .16; c.lineWidth = .6 + r() * 2;
      c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * .3, y + bend, w * .7, y - bend, w, y); c.stroke();
    }
    c.restore();
    if (planks) {
      c.globalAlpha = .55; c.fillStyle = '#1d110b'; c.fillRect(0, i * ph, w, 3); c.fillRect(r() * w, i * ph, 3, ph);
    }
  }
});

export const dusk = () => paint(1024, 1024, (c, w, h) => {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0d1c3f'); g.addColorStop(.45, '#2f4a80'); g.addColorStop(.7, '#9a6f93'); g.addColorStop(.82, '#f0a27c');
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  const r = seeded(31);
  c.fillStyle = '#fff';
  for (let i = 0; i < 70; i++) { c.globalAlpha = .2 + r() * .7; const s = 1 + r() * 2.4; c.fillRect(r() * w, r() * h * .45, s, s); }
  c.globalAlpha = 1; c.fillStyle = '#fbf0d2'; c.beginPath(); c.arc(w * .7, h * .22, 46, 0, 7); c.fill();
  c.fillStyle = '#26406f'; c.beginPath(); c.arc(w * .675, h * .205, 41, 0, 7); c.fill();
  // the houses over the road
  let x = -30;
  while (x < w) {
    const bw = 130 + r() * 120, top = h * (.66 + r() * .1);
    c.fillStyle = '#141d38'; c.fillRect(x, top, bw, h);
    c.beginPath(); c.moveTo(x - 14, top); c.lineTo(x + bw / 2, top - 70 - r() * 40); c.lineTo(x + bw + 14, top); c.fill();
    for (let i = 0; i < 6; i++) if (r() > .45) { c.fillStyle = r() > .3 ? '#ffce7a' : '#7fd8d0'; c.fillRect(x + 22 + (i % 2) * (bw - 78), top + 26 + Math.floor(i / 2) * 74, 32, 40); }
    x += bw + 14;
  }
});

export const calendar = (now = new Date()) => paint(512, 640, (c, w) => {
  c.fillStyle = '#f6f8f7'; c.fillRect(0, 0, w, 640);
  c.fillStyle = '#e0503f'; c.fillRect(0, 0, w, 150);
  text(c, 'Events', 36, 100, 76, '#fff');
  text(c, now.toLocaleDateString('en', { month: 'long' }), 36, 206, 40, '#22303a');
  const first = new Date(now.getFullYear(), now.getMonth(), 1).getDay(), days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  for (let d = 1; d <= days; d++) {
    const i = d - 1 + first, x = 62 + (i % 7) * 65, y = 268 + Math.floor(i / 7) * 62;
    if (d === now.getDate()) { c.fillStyle = '#ffc857'; c.beginPath(); c.arc(x, y - 11, 27, 0, 7); c.fill(); }
    text(c, String(d), x, y, 30, d === now.getDate() ? '#22303a' : '#5d6d78', 500, 'center');
  }
});

export const page = () => paint(1024, 720, (c, w, h) => {
  c.fillStyle = '#e6e2d0'; c.fillRect(0, 0, w, h);
  c.fillStyle = '#a9c6d6'; for (let y = 60; y < h; y += 34) for (let x = 30; x < w; x += 34) c.fillRect(x, y, 3, 3);
  c.fillStyle = 'rgba(0,0,0,.13)'; c.fillRect(w / 2 - 7, 0, 14, h);
  text(c, 'Create', 64, 170, 118, '#17324a');
  text(c, 'a game', 66, 262, 74, '#17324a', 500);
  c.strokeStyle = '#e0503f'; c.lineWidth = 9; c.lineCap = 'round'; c.beginPath(); c.moveTo(66, 296); c.quadraticCurveTo(220, 278, 400, 300); c.stroke();
  c.strokeStyle = '#17324a'; c.lineWidth = 7;
  for (const [x, y, s] of [[180, 560, 70], [310, 580, 48]] as const) c.strokeRect(x - s, y - s, s * 1.6, s * 1.6);
  cube(c, 770, 300, 165, '#8cfff1', '#12bfaf', '#0c7f78');
  c.beginPath(); c.moveTo(560, 600); c.bezierCurveTo(660, 500, 760, 680, 960, 540); c.stroke();
});

export const note = (lines: string[], color: string, ink = '#2b2a17') => paint(256, 256, (c, w, h) => {
  const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, color); g.addColorStop(1, '#fff');
  c.fillStyle = color; c.fillRect(0, 0, w, h); c.globalAlpha = .18; c.fillStyle = g; c.fillRect(0, 0, w, h); c.globalAlpha = 1;
  lines.forEach((l, i) => text(c, l, w / 2, 112 + i * 66 - (lines.length - 2) * 20, 66, ink, 700, 'center'));
});

const SKIN = ['#8d5a3b', '#f0c39d', '#c98a5f', '#5b3826'], HAIR = ['#1f1a1d', '#c8672f', '#3b2a22', '#e6c66b'], SHIRT = ['#35c9b8', '#ffc857', '#e0503f', '#72aeff'];
export const polaroid = (i: number) => paint(256, 300, (c, w, h) => {
  c.fillStyle = '#fbfaf5'; c.fillRect(0, 0, w, h);
  c.fillStyle = ['#29506b', '#6a4b7a', '#2f6a5b', '#8a5a3a'][i % 4]!; c.fillRect(18, 18, 220, 210);
  c.save(); c.beginPath(); c.rect(18, 18, 220, 210); c.clip();
  c.fillStyle = SHIRT[i % 4]!; c.beginPath(); c.ellipse(128, 246, 84, 70, 0, 0, 7); c.fill();
  c.fillStyle = SKIN[i % 4]!; c.fillRect(110, 150, 36, 40); c.beginPath(); c.arc(128, 122, 48, 0, 7); c.fill();
  c.fillStyle = HAIR[i % 4]!; c.beginPath(); c.arc(128, 108, 53, Math.PI * .98, Math.PI * 2.02); c.fill();
  c.fillStyle = '#1b1a1d'; c.beginPath(); c.arc(111, 126, 5, 0, 7); c.arc(145, 126, 5, 0, 7); c.fill();
  c.strokeStyle = '#1b1a1d'; c.lineWidth = 4; c.beginPath(); c.arc(128, 136, 15, .3, 2.8); c.stroke();
  c.restore();
  if (!i) text(c, 'Players', 128, 276, 42, '#22303a', 700, 'center');
});

export const invite = () => paint(420, 300, (c, w, h) => {
  c.fillStyle = '#12bfaf'; c.fillRect(0, 0, w, h);
  const r = seeded(5); for (let i = 0; i < 60; i++) { c.fillStyle = ['#ffc857', '#f4f7fa', '#03443d'][i % 3]!; c.save(); c.translate(r() * w, r() * h); c.rotate(r() * 6); c.fillRect(-6, -3, 14, 6); c.restore(); }
  c.fillStyle = '#f4f7fa'; c.fillRect(36, 84, w - 72, 132);
  text(c, 'Parties', w / 2, 176, 78, '#03443d', 700, 'center');
});

export const badge = () => paint(256, 340, (c, w, h) => {
  c.fillStyle = '#f4f7fa'; c.fillRect(0, 0, w, h); c.fillStyle = '#17324a'; c.fillRect(0, 0, w, 74);
  text(c, 'Maker', w / 2, 52, 44, '#fff', 700, 'center');
  c.fillStyle = '#b9c8d2'; c.beginPath(); c.arc(128, 158, 42, 0, 7); c.fill(); c.beginPath(); c.ellipse(128, 254, 70, 46, 0, Math.PI, 0); c.fill();
  text(c, 'You', w / 2, 312, 46, '#17324a', 700, 'center');
});

export const chat = () => paint(300, 600, (c, w, h) => {
  c.fillStyle = '#0c131c'; c.fillRect(0, 0, w, h);
  text(c, 'Chat', 26, 76, 54, '#f4f7fa');
  [[24, 120, 190, 60, '#1f3344'], [84, 200, 192, 60, '#35f3da'], [24, 280, 150, 60, '#1f3344'], [24, 354, 214, 86, '#1f3344'], [120, 462, 156, 60, '#35f3da']].forEach(([x, y, bw, bh, col]) => { c.fillStyle = col as string; c.beginPath(); c.roundRect(x as number, y as number, bw as number, bh as number, 24); c.fill(); });
});

export const label = (s: string, bg: string, ink: string, w = 512, h = 128, size = 74) => paint(w, h, (c) => { c.fillStyle = bg; c.fillRect(0, 0, w, h); text(c, s, w / 2, h / 2 + size * .35, size, ink, 700, 'center'); });

/** A book's or a game's spine: the word runs up it. */
export const spine = (s: string, bg: string, ink: string) => paint(96, 512, (c, w, h) => {
  c.fillStyle = bg; c.fillRect(0, 0, w, h); c.fillStyle = ink; c.globalAlpha = .8; c.fillRect(0, 26, w, 6); c.fillRect(0, h - 32, w, 6); c.globalAlpha = 1;
  c.translate(w / 2, h / 2); c.rotate(-Math.PI / 2); text(c, s, 0, 21, 62, ink, 700, 'center');
});

export const coin = () => paint(256, 256, (c) => {
  c.fillStyle = '#ffc857'; c.fillRect(0, 0, 256, 256); c.strokeStyle = '#a8691c'; c.lineWidth = 10; c.beginPath(); c.arc(128, 128, 104, 0, 7); c.stroke();
  cube(c, 128, 128, 66, '#fff0c2', '#c98b32', '#8f5a17');
});

export const globe = () => paint(1024, 512, (c, w, h) => {
  c.fillStyle = '#1c7f9b'; c.fillRect(0, 0, w, h);
  const r = seeded(18);
  for (let k = 0; k < 9; k++) {
    const x = r() * w, y = h * (.2 + r() * .6), n = 12;
    c.fillStyle = ['#7ccf7a', '#e8c86a', '#5fb98b'][k % 3]!;
    for (const dx of [-w, 0, w]) { c.beginPath(); for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2, d = 42 + ((k * 37 + (i % n) * 53) % 60); c.lineTo(x + dx + Math.cos(a) * d * 1.5, y + Math.sin(a) * d); } c.fill(); }
  }
  c.fillStyle = '#eef6f7'; c.fillRect(0, 0, w, 26); c.fillRect(0, h - 26, w, 26);
});

export const shade = () => paint(128, 128, (c) => {
  const g = c.createRadialGradient(64, 64, 6, 64, 64, 64); g.addColorStop(0, 'rgba(0,0,0,.62)'); g.addColorStop(.55, 'rgba(0,0,0,.3)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
});

export const rug = () => paint(1024, 640, (c, w, h) => {
  c.fillStyle = '#7d2f33'; c.fillRect(0, 0, w, h);
  c.strokeStyle = '#e9b45c'; c.lineWidth = 16; c.strokeRect(40, 40, w - 80, h - 80); c.lineWidth = 5; c.strokeRect(70, 70, w - 140, h - 140);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 7; x++) cube(c, 160 + x * 118, 150 + y * 114, 46, (x + y) % 2 ? '#e9b45c' : '#d9d2bd', '#4e1d25', '#2b6a6c');
  const r = seeded(3); c.globalAlpha = .09; for (let i = 0; i < 9000; i++) { c.fillStyle = r() > .5 ? '#000' : '#fff'; c.fillRect(r() * w, r() * h, 2, 5); }
});

export const cork = () => paint(512, 384, (c, w, h) => {
  c.fillStyle = '#b98352'; c.fillRect(0, 0, w, h);
  const r = seeded(9); for (let i = 0; i < 5200; i++) { c.globalAlpha = .28; c.fillStyle = ['#7c4e2a', '#dba873', '#94603a'][i % 3]!; c.fillRect(r() * w, r() * h, 2 + r() * 4, 2 + r() * 3); }
});

export const emptyFrame = () => paint(640, 360, (c, w, h) => {
  c.fillStyle = '#12303a'; c.fillRect(0, 0, w, h); cube(c, w / 2, 140, 66, '#8cfff1', '#12bfaf', '#0c7f78');
  text(c, 'Your game here', w / 2, 286, 54, '#f4f7fa', 700, 'center');
});
