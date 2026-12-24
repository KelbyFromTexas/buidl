// Two recipes the Forge tests share: a skinned animal and a thin, hard-edged thing.
export const WOLF = { name: 'Wolf', rig: 'canine', triangles: 5000, materials: { fur: { color: '#6b6f78', rough: 0.9, surface: 'fur' }, eye: { color: '#ffb000', glow: '#ff8800' } }, parts: [
  { name: 'body', mat: 'fur', shapes: [
    { type: 'tube', blend: 0.08, points: [[0, 0.68, -0.42, 0.15], [0, 0.7, -0.1, 0.14], [0, 0.7, 0.28, 0.19], [0, 0.86, 0.5, 0.12], [0, 0.99, 0.64, 0.11]] },
    { type: 'limb', blend: 0.05, a: [0, 0.98, 0.66], b: [0, 0.92, 0.9], r: 0.1, r2: 0.045 },
    { type: 'limb', mirror: true, blend: 0.02, a: [0.06, 1.04, 0.62], b: [0.08, 1.18, 0.58], r: 0.035, r2: 0.008 },
    { type: 'tube', mirror: true, blend: 0.05, points: [[0.13, 0.6, 0.32, 0.075], [0.13, 0.32, 0.3, 0.045], [0.13, 0.06, 0.32, 0.04], [0.13, 0.03, 0.38, 0.04]] },
    { type: 'tube', mirror: true, blend: 0.05, points: [[0.13, 0.6, -0.42, 0.095], [0.13, 0.34, -0.36, 0.05], [0.13, 0.08, -0.46, 0.036], [0.13, 0.03, -0.4, 0.04]] },
    { type: 'tube', blend: 0.05, points: [[0, 0.7, -0.55, 0.05], [0, 0.62, -0.85, 0.07], [0, 0.56, -1.1, 0.015]] }] },
  { name: 'eyeL', mat: 'eye', bone: 'head', mirror: true, shapes: [{ type: 'ball', at: [0.05, 1.02, 0.74], size: 0.035 }] }] };
export const SWORD = { name: 'Sword', triangles: 3000, materials: { steel: { color: '#c8d0da', metal: 1, rough: 0.25 }, leather: { color: '#5a3520' } }, parts: [
  { name: 'blade', mat: 'steel', shapes: [{ type: 'extrude', points: [[-0.04, 0.2], [0.04, 0.2], [0.03, 0.95], [0, 1.08], [-0.03, 0.95]], depth: 0.014 }, { type: 'box', cut: true, at: [0, 0.5, 0.012], size: [0.012, 0.5, 0.012], round: 0.002, blend: 0.004 }] },
  { name: 'guard', mat: 'steel', shapes: [{ type: 'box', at: [0, 0.18, 0], size: [0.24, 0.035, 0.05], round: 0.012 }] },
  { name: 'grip', mat: 'leather', shapes: [{ type: 'cylinder', at: [0, 0.08, 0], r: 0.018, h: 0.18 }, { type: 'torus', at: [0, 0.05, 0], r: 0.018, r2: 0.004 }] }] };
