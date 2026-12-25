// The room and everything in it. Each thing a visitor can open is a group named after its spot, standing on its own origin.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as art from './paint.ts';

export const SCREEN = { w: .94, h: .94 * 9 / 16, x: .06, y: 1.17, z: .305 };
export const DESK = { y: .74, front: .84 };
export const FRAMES = 3;
export const PICTURE = { w: .464, h: .28 };

export function furnish(scene: THREE.Scene) {
  const things = new Map<string, THREE.Object3D>();   // spot id -> what lights up and is clicked
  const tips = new Map<string, THREE.Vector3>();      // spot id -> where its name hangs
  const std = (color: string, roughness = .7, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const pic = (map: THREE.Texture, roughness = .8, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ map, roughness, ...extra });
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], p: THREE.Object3D, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; p.add(o); return o; };
  const box = (w: number, h: number, d: number, m: THREE.Material, p: THREE.Object3D, x = 0, y = 0, z = 0, r = .008) => mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), m, p, x, y, z);
  const rod = (r: number, h: number, m: THREE.Material, p: THREE.Object3D, x = 0, y = 0, z = 0, top = r) => mesh(new THREE.CylinderGeometry(top, r, h, 32), m, p, x, y, z);
  const between = (r: number, a: [number, number, number], b: [number, number, number], m: THREE.Material, p: THREE.Object3D) => { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), o = rod(r, A.distanceTo(B), m, p); o.position.copy(A).add(B).multiplyScalar(.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.sub(A).normalize()); return o; };
  const flat = (w: number, h: number, m: THREE.Material, p: THREE.Object3D, x = 0, y = 0, z = 0) => mesh(new THREE.PlaneGeometry(w, h), m, p, x, y, z);
  const spot = (id: string, x: number, y: number, z: number, tip: [number, number, number]) => { const g = new THREE.Group(); g.name = id; g.position.set(x, y, z); scene.add(g); things.set(id, g); tips.set(id, new THREE.Vector3(...tip)); return g; };
  const shadeTex = art.shade();
  /** Soft darkness where a thing meets what it stands on. */
  const rests = (w: number, d: number, x: number, y: number, z: number, strength = 1) => { const o = flat(w, d, new THREE.MeshBasicMaterial({ map: shadeTex, transparent: true, depthWrite: false, opacity: strength }), scene, x, y + .0015, z); o.rotation.x = -Math.PI / 2; o.castShadow = o.receiveShadow = false; };

  const steel = std('#c5cdd2', .3, .9), black = std('#1a1f25', .5), white = std('#eef0ec', .5), brass = std('#d6a24a', .3, .85), teal = std('#35f3da', .4, 0, { emissive: '#35f3da', emissiveIntensity: 1.8 });

  // ---- the shell
  const wall = std('#3d6a6c', .95), trim = std('#e6dcc6', .7);
  const W = 7.4, D = 7;
  flat(W, 3.6, wall, scene, 0, 1.8, 0);
  const left = flat(D, 3.6, wall, scene, -2.75, 1.8, D / 2); left.rotation.y = Math.PI / 2;
  const right = flat(D, 3.6, wall, scene, 3.3, 1.8, D / 2); right.rotation.y = -Math.PI / 2;
  const boards = art.wood('#a8703f', '#4c2a14', 9, 21); boards.wrapS = boards.wrapT = THREE.RepeatWrapping; boards.repeat.set(2.2, 3.2);
  const floor = flat(W, D, pic(boards, .55), scene, 0, 0, D / 2); floor.rotation.x = -Math.PI / 2;
  const ceiling = flat(W, D, std('#cfd2c4', 1), scene, 0, 3.6, D / 2); ceiling.rotation.x = Math.PI / 2;
  box(W, .13, .025, trim, scene, 0, .065, .012); const side = box(.025, .13, D, trim, scene, -2.738, .065, D / 2); side.castShadow = false;
  const rug = flat(2.7, 1.7, pic(art.rug(), 1), scene, .05, .006, 1.75); rug.rotation.x = -Math.PI / 2; rug.castShadow = false;

  // ---- window
  {
    const g = new THREE.Group(); g.position.set(-1.72, 1.62, 0); scene.add(g);
    const sky = flat(.96, 1.16, new THREE.MeshBasicMaterial({ map: art.dusk() }), g, 0, 0, .004); sky.castShadow = sky.receiveShadow = false;
    for (const [w, h, x, y] of [[1.1, .07, 0, .6], [1.1, .07, 0, -.6], [.07, 1.27, -.515, 0], [.07, 1.27, .515, 0], [.03, 1.16, 0, 0], [.96, .03, 0, .08]] as const) box(w, h, .05, trim, g, x, y, .025);
    box(1.24, .035, .16, trim, g, 0, -.645, .07);
    const rail = rod(.012, 1.6, brass, g, 0, .74, .1); rail.rotation.z = Math.PI / 2;
    for (const s of [-1, 1]) {
      const geo = new THREE.PlaneGeometry(.36, 1.52, 60, 1), pos = geo.getAttribute('position');
      for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin(pos.getX(i) * 88) * .021);
      geo.computeVertexNormals();
      mesh(geo, std('#c9563f', 1, 0, { side: THREE.DoubleSide }), g, s * .63, -.03, .1);
    }
    // a plant on the sill
    const pot = rod(.05, .09, std('#d98a5a', .9), g, .3, -.58, .08, .062); pot.castShadow = true;
    const leaf = std('#5c9d57', .7, 0, { side: THREE.DoubleSide });
    for (let i = 0; i < 15; i++) { const a = i * 2.4, t = .35 + (i % 4) * .2, l = mesh(new THREE.SphereGeometry(.052, 10, 8), leaf, g, .3 + Math.cos(a) * t * .08, -.5 + (i % 5) * .028, .085 + Math.sin(a) * t * .06); l.scale.set(.42, 1.2, .14); l.rotation.set(t, -a, t * .8); }
  }

  // ---- desk
  const birch = art.wood('#d8b07a', '#8a5a2c', 0, 4);
  const top = pic(birch, .5);
  box(2.5, .04, .78, top, scene, 0, DESK.y - .02, .45, .012);
  box(.42, .56, .6, std('#e9e2d0', .7), scene, 1.0, .42, .44); // drawers
  for (let i = 0; i < 3; i++) { box(.38, .165, .02, std('#f3eddf', .7), scene, 1.0, .23 + i * .182, .745); const k = mesh(new THREE.SphereGeometry(.013, 16, 12), brass, scene, 1.0, .23 + i * .182, .765); k.castShadow = false; }
  for (const x of [.84, 1.16]) box(.035, .14, .5, std('#8a5a2c'), scene, x, .07, .44);
  for (const z of [.12, .76]) box(.045, .7, .045, std('#b98a52', .6), scene, -1.19, .35, z);
  rests(3, 1.2, 0, 0, .5, .8);

  // ---- the computer
  {
    const g = spot('monitor', SCREEN.x, 0, SCREEN.z, [SCREEN.x, SCREEN.y, SCREEN.z + .02]);
    const { w, h, y } = SCREEN;
    const bezel = std('#20262d', .45), b = .016, chin = .03;
    for (const [bw, bh, x, by] of [[w + b * 2, b, 0, h / 2 + b / 2], [w + b * 2, chin, 0, -h / 2 - chin / 2], [b, h, -w / 2 - b / 2, 0], [b, h, w / 2 + b / 2, 0]] as const) box(bw, bh, .026, bezel, g, x, y + by, 0, .004);
    box(w + .02, h + .03, .02, bezel, g, 0, y - .004, -.022);
    // The glass: a hole in the picture, and the page is right behind it.
    const glass = flat(w, h, new THREE.MeshBasicMaterial({ color: 0, opacity: 0, blending: THREE.NoBlending }), g, 0, y, .001); glass.castShadow = glass.receiveShadow = false;
    box(.06, .3, .03, steel, g, 0, DESK.y + .16, -.05); const foot = rod(.13, .012, steel, g, 0, DESK.y + .006, -.03); foot.scale.z = .75;
    const led = mesh(new THREE.SphereGeometry(.004, 10, 8), teal, g, w / 2 - .02, y - h / 2 - chin / 2, .015); led.castShadow = false;
    rests(.42, .32, SCREEN.x, DESK.y, SCREEN.z - .03, .7);
  }
  {
    const g = new THREE.Group(); g.name = 'monitor'; g.position.set(-.18, DESK.y, .62); scene.add(g);
    box(.44, .018, .15, std('#dfe5e4', .6), g, 0, .013, 0, .008);
    const keys = new THREE.InstancedMesh(new RoundedBoxGeometry(.024, .01, .024, 2, .003), std('#ffffff', .6), 64), m = new THREE.Matrix4(), color = new THREE.Color(); let n = 0;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 15; c++) { keys.setMatrixAt(n, m.makeTranslation(-.196 + c * .028, .026, -.045 + r * .03)); keys.setColorAt(n++, color.set(c === 0 && r === 0 ? '#e0503f' : c === 14 ? '#35c9b8' : '#f7f8f5')); }
    keys.count = n; keys.castShadow = true; g.add(keys);
    rests(.56, .26, -.18, DESK.y, .62, .6);
    const mouse = mesh(new THREE.SphereGeometry(.033, 24, 16), white, scene, .13, DESK.y + .004, .66); mouse.scale.set(.85, .75, 1.35); rests(.12, .15, .13, DESK.y, .66, .7);
  }
  // The case on the desk: its lights follow what the browser really fetches from the site.
  const lights: THREE.MeshStandardMaterial[] = [];
  {
    const g = new THREE.Group(); g.name = 'monitor'; g.position.set(1.05, DESK.y, .32); g.rotation.y = -.1; scene.add(g);
    box(.22, .46, .42, std('#2a323b', .45, .2), g, 0, .235, 0, .014);
    box(.19, .43, .006, std('#151a20', .4), g, 0, .235, .212);
    for (const y of [.33, .175]) {
      const ring = mesh(new THREE.TorusGeometry(.062, .0055, 10, 44), std('#35f3da', .4, 0, { emissive: '#35f3da', emissiveIntensity: 1.2 }), g, 0, y, .217); ring.castShadow = false; lights.push(ring.material as THREE.MeshStandardMaterial);
      for (let i = 0; i < 7; i++) { const f = flat(.017, .05, std('#3a444e', .5), g, 0, y, .2165); f.castShadow = false; f.rotation.z = i / 7 * Math.PI * 2; f.translateY(.03); f.rotateY(.3); }
    }
    for (let i = 0; i < 5; i++) { const l = std('#06231f', .4, 0, { emissive: '#8cfff1', emissiveIntensity: 0 }); const o = box(.012, .006, .004, l, g, -.05 + i * .025, .432, .216, .001); o.castShadow = false; lights.push(l); }
    rests(.4, .6, 1.05, DESK.y, .32, .9);
  }

  // ---- on the desk
  {
    const g = spot('notebook', .5, DESK.y, .63, [.5, DESK.y + .1, .6]); g.rotation.y = -.2;
    box(.32, .012, .225, std('#c9563f', .8), g, 0, .006, 0, .004);
    const p = flat(.305, .213, pic(art.page(), 1, { envMapIntensity: .5 }), g, 0, .0135, 0); p.rotation.x = -Math.PI / 2; p.castShadow = false;
    const pencil = between(.0042, [.03, .019, .085], [.17, .019, .0], std('#ffc857', .5), g); pencil.castShadow = true;
    rests(.42, .32, .5, DESK.y, .63, .6);
  }
  {
    const g = spot('coin', .83, DESK.y, .73, [.83, DESK.y + .13, .73]);
    const face = art.coin(), gold = std('#ffc857', .3, .7), faced = new THREE.MeshStandardMaterial({ map: face, roughness: .32, metalness: .55 });
    for (let i = 0; i < 4; i++) mesh(new THREE.CylinderGeometry(.031, .031, .007, 40), [gold, gold, gold], g, (i % 2) * .004, .004 + i * .0075, 0);
    const up = mesh(new THREE.CylinderGeometry(.036, .036, .008, 48), [gold, faced, faced], g, 0, .068, 0); up.rotation.set(Math.PI / 2 - .12, Math.PI / 2, 0, 'YXZ'); up.rotation.y = .35; up.name = 'spin';
    rests(.13, .11, .83, DESK.y, .73, .7);
  }
  {
    const g = spot('phone', .81, DESK.y, .44, [.81, DESK.y + .22, .44]); g.rotation.y = .2;
    const body = new THREE.Group(); body.position.set(0, .09, 0); body.rotation.x = -.24; g.add(body);
    box(.088, .176, .01, black, body, 0, 0, 0, .009);
    const face = flat(.08, .166, new THREE.MeshBasicMaterial({ map: art.chat() }), body, 0, 0, .0056); face.castShadow = false;
    box(.07, .014, .075, brass, g, 0, .007, .0, .005); between(.006, [0, .01, -.03], [0, .1, -.024], brass, g);
    rests(.16, .16, .81, DESK.y, .44, .7);
  }
  {
    const g = spot('globe', -1.03, DESK.y, .34, [-1.03, DESK.y + .37, .34]);
    rod(.075, .016, brass, g, 0, .008, 0, .06); rod(.008, .06, brass, g, 0, .045, 0);
    const arc = mesh(new THREE.TorusGeometry(.142, .006, 10, 48, Math.PI * 1.08), brass, g, 0, .2, 0); arc.rotation.z = -Math.PI / 2 - .5;
    const ball = mesh(new THREE.SphereGeometry(.13, 48, 32), pic(art.globe(), .45), g, 0, .2, 0); ball.rotation.z = -.4; ball.name = 'turn';
    rests(.26, .26, -1.03, DESK.y, .34, .8);
  }
  let shadeLight: THREE.MeshStandardMaterial;
  {
    const g = spot('lamp', .74, DESK.y, .17, [.66, 1.42, .26]), m = std('#e0503f', .4);
    rod(.075, .02, m, g, 0, .01, 0, .07); between(.008, [0, .02, 0], [.07, .33, -.02], brass, g); between(.008, [.07, .33, -.02], [-.07, .55, .06], brass, g);
    for (const p of [[.07, .33, -.02], [-.07, .55, .06]] as const) mesh(new THREE.SphereGeometry(.016, 16, 12), m, g, ...p);
    const head = new THREE.Group(); head.position.set(-.07, .55, .06); head.rotation.set(-.5, 0, -.28); g.add(head);
    const cone = mesh(new THREE.CylinderGeometry(.028, .09, .12, 36, 1, true), std('#e0503f', .4, 0, { side: THREE.DoubleSide }), head, 0, -.05, 0); cone.castShadow = false;
    shadeLight = std('#fff3d6', .5, 0, { emissive: '#ffdf9e', emissiveIntensity: 5 }); const bulb = mesh(new THREE.SphereGeometry(.034, 20, 16), shadeLight, head, 0, -.075, 0); bulb.castShadow = false;
    rests(.24, .24, .74, DESK.y, .17, .8);
  }
  {
    const g = new THREE.Group(); g.position.set(-.56, DESK.y, .62); scene.add(g); // a mug
    const m = std('#f4f7fa', .35); mesh(new THREE.LatheGeometry([[.001, .004], [.034, .004], [.037, .012], [.037, .09], [.034, .09], [.033, .014], [.001, .012]].map(([x, y]) => new THREE.Vector2(x, y)), 40), m, g);
    const h = mesh(new THREE.TorusGeometry(.024, .0058, 10, 28), m, g, -.043, .05, 0); h.scale.y = 1.15; const tea = rod(.033, .002, std('#5a2f17', .2), g, 0, .078, 0); tea.castShadow = false;
    rests(.13, .13, -.56, DESK.y, .62, .7);
  }

  // ---- on the wall
  const wallThing = (id: string, x: number, y: number, tip: number) => spot(id, x, y, .012, [x, y + tip, .06]);
  const pictures: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>[] = [], empty = art.emptyFrame();
  for (let i = 0; i < FRAMES; i++) {
    const y = 1.85, g = wallThing(`frame${i}`, (i - 1) * .56 - .07, y, -.16), m = std(['#c98b32', '#e6dcc6', '#c98b32'][i]!, .5);
    for (const [w, h, x, fy] of [[.506, .024, 0, .15], [.506, .024, 0, -.15], [.024, .324, -.241, 0], [.024, .324, .241, 0]] as const) box(w, h, .026, m, g, x, fy, .012, .005);
    pictures.push(flat(PICTURE.w, PICTURE.h, pic(empty, .5), g, 0, 0, .006) as never);
  }
  {
    const g = wallThing('sticky', .72, 1.53, .09); g.rotation.z = -.07;
    const s = flat(.13, .13, pic(art.note(['New', 'here?'], '#ffd95e'), .95), g, 0, 0, .006); s.rotation.x = -.09;
  }
  {
    const g = wallThing('calendar', 1.03, 1.6, .22);
    flat(.3, .375, pic(art.calendar(), .9), g, 0, 0, .006); box(.31, .02, .014, black, g, 0, .187, .007, .003);
  }
  {
    const g = new THREE.Group(); g.position.set(1.72, 1.52, .012); scene.add(g);
    flat(.86, .62, pic(art.cork(), 1), g, 0, 0, .008);
    for (const [w, h, x, y] of [[.9, .03, 0, .31], [.9, .03, 0, -.31], [.03, .65, -.435, 0], [.03, .65, .435, 0]] as const) box(w, h, .024, std('#8a5a2c', .6), g, x, y, .012, .005);
    const pin = (p: THREE.Object3D, x: number, y: number, color = '#e0503f') => mesh(new THREE.SphereGeometry(.009, 14, 10), std(color, .3), p, x, y, .02);
    const p = wallThing('polaroids', 1.52, 1.56, .19);
    [[.0, -.06, .08], [-.13, .07, .06], [.13, .1, -.09], [.17, -.1, .05]].forEach(([x, y, r], i) => { const c = new THREE.Group(); c.position.set(x!, y!, .014 + (4 - i) * .0025); c.rotation.z = r!; p.add(c); flat(i ? .125 : .165, i ? .147 : .194, pic(art.polaroid(i), .6), c); pin(c, 0, i ? .062 : .085, ['#ffc857', '#35c9b8', '#e0503f', '#72aeff'][i]); });
    const n = wallThing('invite', 1.95, 1.63, .13); n.rotation.z = -.06; flat(.27, .193, pic(art.invite(), .8), n, 0, 0, .012); pin(n, 0, .083, '#ffc857');
    const b = wallThing('badge', 1.95, 1.38, .1); pin(b, 0, .1); for (const s of [-1, 1]) between(.003, [0, .1, .014], [s * .03, .01, .014], std('#35c9b8', .8), b); flat(.1, .133, pic(art.badge(), .5), b, 0, -.055, .014);
  }
  {
    // the shelf: manuals on the left, games on the right
    box(1.3, .028, .2, top, scene, 1.55, 1.97, .1); for (const x of [1.05, 2.05]) box(.02, .1, .14, brass, scene, x, 1.91, .08);
    const books = spot('books', 1.19, 1.984, .1, [1.19, 2.27, .16]), games = spot('games', 1.72, 1.984, .1, [1.72, 2.18, .16]);
    let x = -.23;
    ([['Docs', '#e0503f', '#fff', .062, .25], ['How to', '#17324a', '#ffe4a3', .05, .23], ['Rules', '#e9b45c', '#22303a', .055, .26], ['Physics', '#2f7d6b', '#fff', .045, .22], ['Light', '#e6dcc6', '#22303a', .05, .24], ['Sound', '#7a4b7a', '#fff', .046, .21]] as const).forEach(([s, bg, ink, w, h], i) => {
      const paper = std(bg, .75), b = mesh(new THREE.BoxGeometry(w, h, .155), [paper, paper, std('#f0ead9'), paper, pic(art.spine(s, bg, ink), .75), paper], books, x + w / 2, h / 2, 0); if (i === 5) { b.rotation.z = .16; b.position.x += .022; b.position.y += .002; } x += w + .003;
    });
    box(.34, .055, .15, std('#22303a', .5), games, 0, .028, 0, .012); // a small console, its games on top
    const face = flat(.2, .036, pic(art.label('My games', '#22303a', '#8cfff1', 512, 96, 66), .6), games, -.04, .028, .0758); face.castShadow = false;
    const dot = mesh(new THREE.SphereGeometry(.005, 10, 8), teal, games, .13, .028, .076); dot.castShadow = false;
    (['#e0503f', '#ffc857', '#35c9b8', '#72aeff', '#7a4b7a'] as const).forEach((c, i) => { const k = box(.04, .11, .09, std(c, .5), games, -.12 + i * .058, .111, 0, .006); flatOn(k, .026, .05); });
    function flatOn(k: THREE.Object3D, w: number, h: number) { const o = flat(w, h, std('#f4f7fa', .7), k, 0, .012, .0455); o.castShadow = false; }
  }

  // ---- beside the desk
  {
    box(.62, .66, .5, std('#b98a52', .6), scene, 1.78, .33, .36, .012); box(.27, .54, .015, std('#cfa066', .6), scene, 1.635, .33, .613); box(.27, .54, .015, std('#cfa066', .6), scene, 1.925, .33, .613);
    for (const x of [1.745, 1.815]) mesh(new THREE.SphereGeometry(.013, 16, 12), brass, scene, x, .36, .63);
    rests(1, .8, 1.78, 0, .4, .9); rests(.6, .5, 1.78, .66, .36, .7);
    const g = spot('printer', 1.78, .66, .36, [1.78, 1.2, .5]), f = std('#eef0ec', .4);
    box(.42, .07, .36, f, g, 0, .035, 0, .012); const l = flat(.2, .045, pic(art.label('Forge', '#eef0ec', '#c2402f', 512, 116, 92), .6), g, -.06, .036, .182); l.castShadow = false;
    const knob = rod(.016, .012, std('#e0503f', .4), g, .13, .036, .186); knob.rotation.x = Math.PI / 2;
    for (const s of [-1, 1]) box(.026, .42, .03, f, g, s * .195, .27, -.09, .006);
    box(.42, .03, .035, f, g, 0, .47, -.09, .008);
    const bar = new THREE.Group(); bar.name = 'gantry'; bar.position.set(0, .29, -.06); g.add(bar);
    const r = rod(.007, .37, steel, bar); r.rotation.z = Math.PI / 2; const nozzle = new THREE.Group(); nozzle.name = 'nozzle'; bar.add(nozzle); box(.05, .06, .05, black, nozzle, 0, 0, .012); rod(.003, .025, brass, nozzle, 0, -.04, .012, .008);
    box(.27, .01, .24, black, g, 0, .078, .02, .003);
    const t = std('#35c9b8', .45); // it is printing the logo's cube
    const c = mesh(new THREE.BoxGeometry(.09, .09, .09), [t, t, std('#8cfff1', .45), t, std('#20a294', .5), t], g, 0, .128, .0); c.rotation.y = Math.PI / 4;
    const reel = mesh(new THREE.TorusGeometry(.052, .02, 12, 36), t, g, .08, .505, -.09); reel.rotation.x = Math.PI / 2;
  }
  {
    const g = spot('parcels', -1.76, 0, .5, [-1.76, .92, .55]), card = std('#c79a66', .95), tape = std('#e8d8b0', .6);
    const parcel = (w: number, h: number, d: number, x: number, y: number, z: number, r: number) => { const p = new THREE.Group(); p.position.set(x, y, z); p.rotation.y = r; g.add(p); box(w, h, d, card, p, 0, h / 2, 0, .006); box(.055, h + .002, d + .003, tape, p, 0, h / 2, 0, .002); return p; };
    parcel(.62, .38, .5, 0, 0, 0, .08); const b = parcel(.46, .3, .4, -.04, .38, 0, -.14); parcel(.26, .16, .22, .02, .68, .02, .3);
    const l = flat(.25, .1, pic(art.label('Packs', '#f7f5ea', '#22303a', 512, 204, 130), .8), b, .0, .15, .203); l.castShadow = false;
    rests(1, .85, -1.76, 0, .5, .95);
  }

  // ---- chair
  const chair = new THREE.Group(); scene.add(chair);
  {
    const cloth = std('#2f3a46', .95), leg = std('#20262d', .4, .3);
    box(.5, .075, .48, cloth, chair, 0, .455, .03, .035);
    box(.44, .3, .06, cloth, chair, 0, .76, .305, .03).rotation.x = .1; box(.05, .26, .025, leg, chair, 0, .58, .32).rotation.x = .1;
    for (const s of [-1, 1]) { box(.035, .2, .04, leg, chair, s * .285, .56, .07); box(.055, .025, .26, leg, chair, s * .285, .665, .04, .012); box(.2, .02, .04, leg, chair, s * .19, .42, .07); }
    rod(.028, .32, steel, chair, 0, .26, .03);
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + .3, x = Math.sin(a) * .27, z = Math.cos(a) * .27 + .03; between(.017, [0, .11, .03], [x, .075, z], leg, chair); const c = rod(.03, .035, leg, chair, x, .032, z); c.rotation.set(0, a, Math.PI / 2); }
  }

  return { things, tips, pictures, empty, lights, shadeLight: shadeLight!, chair };
}
