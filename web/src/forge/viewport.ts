// The studio's 3D view. It shows a Doc and reports what the user touches; it never changes the Doc itself.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Clip, Doc, Mat, Pic } from './doc.ts';
import { seen } from './doc.ts';
import { bonesOf, materialOf, textureOf } from './files.ts';
import * as M from './mesh.ts';
import type { Mesh, V3 } from './mesh.ts';
import { placeJoints, poseOf, restLocal, skinned } from './motion.ts';
import type { Pose } from './motion.ts';

export const LOOKS = [['material', 'Material'], ['solid', 'Solid'], ['wire', 'Wireframe'], ['unlit', 'Unlit'], ['normals', 'Normals'], ['uv', 'UV'], ['density', 'Triangle density'], ['weights', 'Weights']] as const;
export type Look = (typeof LOOKS)[number][0];
export type Overlays = { grid: boolean; skeleton: boolean; collision: boolean; bounds: boolean; person: boolean; cube: boolean };
export type Light = { angle: number; height: number; key: number; fill: number; rim: number; sky: number };
export const LIGHT: Light = { angle: 35, height: 45, key: 2.4, fill: 0.5, rim: 1.2, sky: 0.55 };
export type Selection = { node: string | null; faces: Set<number>; places: Set<number> };
export type Hit = { node: string; face: number; place: number; edge: [number, number]; at: V3; shift: boolean };
export type Handlers = {
  pick(hit: Hit | null, e: PointerEvent): void; joint(name: string): void;
  /** A gizmo drag: the change since it began. */
  drag(matrix: THREE.Matrix4, state: 'start' | 'move' | 'end'): void;
  brush(hit: Hit, state: 'start' | 'move' | 'end'): void; frame(info: { fps: number; ms: number; draws: number; triangles: number }): void; time(t: number): void;
};
const HEAT = (v: number) => new THREE.Color().setHSL((1 - Math.min(1, v)) * 0.66, 0.95, 0.5);

export class Viewport {
  scene = new THREE.Scene(); renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera | THREE.OrthographicCamera; orbit: OrbitControls; gizmo: TransformControls;
  look: Look = 'material'; overlays: Overlays = { grid: true, skeleton: false, collision: false, bounds: false, person: false, cube: false }; turntable = false; brush = 0; joint: string | null = null; onion = false;
  playing = false; time = 0; rate = 1; clip: Clip | null = null; pose: Pose | null = null; boxes: number[][] = [];
  private canvas: HTMLCanvasElement; private on: Handlers; private doc: Doc | null = null; private model = new THREE.Group(); private top = new THREE.Group(); private marks = new THREE.Group(); private ghosts = new THREE.Group(); private refs = new THREE.Group();
  private meshes = new Map<string, { mesh: THREE.Mesh; key: unknown[] }>(); private bones: THREE.Bone[] = []; private boneKey: unknown = null; private skeleton: THREE.Skeleton | null = null;
  private geometry = new Map<Mesh, THREE.BufferGeometry>(); private mats = new Map<Mat, THREE.Material>(); private pics = new Map<Pic, THREE.Texture>(); private extra = new Map<string, THREE.Material>(); private looks = new Map<Mesh, THREE.BufferGeometry>();
  private proxy = new THREE.Object3D(); private before = new THREE.Matrix4(); private lights = { key: new THREE.DirectionalLight(), fill: new THREE.DirectionalLight(), rim: new THREE.DirectionalLight() }; private env: THREE.Texture; private watch: ResizeObserver; private raf = 0; private last = 0; private slow = { n: 0, ms: 0, at: 0 }; private fade: { from: Pose; left: number; over: number } | null = null; private dirty = true; private down: { x: number; y: number } | null = null; private dead = false; private grid: THREE.GridHelper;
  /** Frames still to draw. */
  private draw = 3; again = () => { this.draw = 3; };

  constructor(canvas: HTMLCanvasElement, on: Handlers) {
    this.canvas = canvas; this.on = on;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.shadowMap.enabled = true; this.renderer.setPixelRatio(Math.min(2, devicePixelRatio)); this.renderer.info.autoReset = false;
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.01, 400); this.camera.position.set(2.2, 1.7, 3.6);
    this.orbit = new OrbitControls(this.camera, canvas); this.orbit.target.set(0, 0.8, 0); this.orbit.enableDamping = true; this.orbit.dampingFactor = 0.12; this.orbit.autoRotateSpeed = 2.4; this.orbit.addEventListener('change', this.again);
    this.gizmo = new TransformControls(this.camera, canvas); this.gizmo.attach(this.proxy); this.gizmo.enabled = false; this.gizmo.getHelper().visible = false; this.gizmo.setSize(0.8); (this.gizmo as unknown as THREE.EventDispatcher<{ change: object }>).addEventListener('change', this.again);
    this.gizmo.addEventListener('dragging-changed', (e) => { const now = !!(e as unknown as { value: boolean }).value; this.orbit.enabled = !now; this.proxy.updateMatrix(); if (now) this.before.copy(this.proxy.matrix); this.on.drag(this.delta(), now ? 'start' : 'end'); });
    this.gizmo.addEventListener('objectChange', () => { if (this.gizmo.dragging) this.on.drag(this.delta(), 'move'); });
    const pm = new THREE.PMREMGenerator(this.renderer), room = new RoomEnvironment(); this.env = pm.fromScene(room, 0.04).texture; pm.dispose(); room.dispose(); this.scene.environment = this.env;
    const { key, fill, rim } = this.lights; key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; fill.color.set('#bcd4ff'); rim.color.set('#ffe2b8'); this.scene.add(key, key.target, fill, rim);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.32 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; this.grid = new THREE.GridHelper(20, 20, 0x5f8f8a, 0x33454a); (this.grid.material as THREE.Material).transparent = true; (this.grid.material as THREE.Material).opacity = 0.55;
    this.scene.add(floor, this.grid, this.model, this.ghosts, this.marks, this.top, this.refs, this.proxy, this.gizmo.getHelper()); this.light(LIGHT);
    this.watch = new ResizeObserver(() => this.size()); this.watch.observe(canvas.parentElement!); this.size();
    canvas.addEventListener('pointerdown', this.press); canvas.addEventListener('pointermove', this.move); canvas.addEventListener('pointerup', this.release); canvas.addEventListener('pointercancel', this.release);
    this.raf = requestAnimationFrame(this.tick);
  }
  dispose() {
    this.dead = true; cancelAnimationFrame(this.raf); this.watch.disconnect(); this.orbit.dispose(); this.gizmo.dispose();
    for (const [n, f] of [['pointerdown', this.press], ['pointermove', this.move], ['pointerup', this.release], ['pointercancel', this.release]] as const) this.canvas.removeEventListener(n, f as EventListener);
    for (const g of [...this.geometry.values(), ...this.looks.values()]) g.dispose(); for (const m of [...this.mats.values(), ...this.extra.values()]) m.dispose(); for (const t of this.pics.values()) t.dispose(); this.env.dispose(); this.renderer.dispose();
  }
  private delta() { this.proxy.updateMatrix(); return this.proxy.matrix.clone().multiply(this.before.clone().invert()); }
  private size() { const p = this.canvas.parentElement!, w = Math.max(1, p.clientWidth), h = Math.max(1, p.clientHeight); this.renderer.setSize(w, h, false); if (this.camera instanceof THREE.PerspectiveCamera) this.camera.aspect = w / h; else { const k = (this.camera.top - this.camera.bottom) / 2 * w / h; this.camera.left = -k; this.camera.right = k; } this.camera.updateProjectionMatrix(); this.dirty = true; }

  // ---------------------------------------------------------------- camera and light
  flat(on: boolean) {
    if (on === this.camera instanceof THREE.OrthographicCamera) return; const old = this.camera, t = this.orbit.target, d = old.position.distanceTo(t), p = this.canvas.parentElement!, a = p.clientWidth / Math.max(1, p.clientHeight), k = d * Math.tan(19 * Math.PI / 180);
    this.camera = on ? new THREE.OrthographicCamera(-k * a, k * a, k, -k, -200, 400) : new THREE.PerspectiveCamera(38, a, 0.01, 400); this.camera.position.copy(old.position); this.orbit.object = this.camera; this.gizmo.camera = this.camera; this.camera.lookAt(t); this.orbit.update();
  }
  frame(ids?: string[]) {
    if (!this.doc?.nodes.length) return; const b = M.bounds(this.doc.nodes.filter((n) => (ids?.length ? ids.includes(n.id) : !n.hidden)).map(seen)), c = b.min.map((v, i) => (v + b.max[i]!) / 2) as V3, r = Math.max(0.05, Math.hypot(...b.max.map((v, i) => v - b.min[i]!)) / 2), d = r / Math.sin(19 * Math.PI / 180) * 1.12, dir = this.camera.position.clone().sub(this.orbit.target).normalize();
    this.orbit.target.set(...c); this.camera.position.copy(this.orbit.target).addScaledVector(dir, d); if (this.camera instanceof THREE.OrthographicCamera) { this.camera.top = r * 1.15; this.camera.bottom = -r * 1.15; this.size(); } else { this.camera.near = d / 200; this.camera.far = d * 60; this.camera.updateProjectionMatrix(); } const cam = this.lights.key.shadow.camera; cam.left = cam.bottom = -r * 1.6; cam.right = cam.top = r * 1.6; cam.far = r * 12; cam.updateProjectionMatrix(); this.lights.key.target.position.set(...c); this.spread = r; this.light(this.lit); this.orbit.update();
  }
  private spread = 2; private lit = LIGHT;
  from(side: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'three-quarter') { const d = this.camera.position.distanceTo(this.orbit.target), v = { front: [0, 0, 1], back: [0, 0, -1], left: [1, 0, 0], right: [-1, 0, 0], top: [0, 1, 0.001], bottom: [0, -1, 0.001], 'three-quarter': [0.55, 0.35, 0.9] }[side] as V3; this.camera.position.copy(this.orbit.target).addScaledVector(new THREE.Vector3(...v).normalize(), d); this.orbit.update(); }
  light(l: Light) { this.lit = l; const a = l.angle * Math.PI / 180, h = l.height * Math.PI / 180, r = this.spread * 4, t = this.lights.key.target.position, { key, fill, rim } = this.lights; key.position.set(Math.sin(a) * Math.cos(h), Math.sin(h), Math.cos(a) * Math.cos(h)).multiplyScalar(r).add(t); fill.position.set(-Math.cos(a), 0.4, Math.sin(a)).multiplyScalar(r); rim.position.set(-Math.sin(a), 0.7, -Math.cos(a)).multiplyScalar(r); key.intensity = l.key; fill.intensity = l.fill; rim.intensity = l.rim; this.scene.environmentIntensity = l.sky; this.again(); }
  async shot(side = 512): Promise<Blob> { const old = this.renderer.getSize(new THREE.Vector2()), r = this.renderer.getPixelRatio(); const hide = [this.marks, this.top, this.grid, this.gizmo.getHelper()].map((o) => [o, o.visible] as const); for (const [o] of hide) o.visible = false; this.renderer.setPixelRatio(1); this.renderer.setSize(side, side, false); if (this.camera instanceof THREE.PerspectiveCamera) { this.camera.aspect = 1; this.camera.updateProjectionMatrix(); } this.renderer.render(this.scene, this.camera); const b = await new Promise<Blob | null>((ok) => this.canvas.toBlob(ok, 'image/png')); for (const [o, v] of hide) o.visible = v; this.renderer.setPixelRatio(r); this.renderer.setSize(old.x, old.y, false); this.size(); return b!; }

  // ---------------------------------------------------------------- the model
  show(doc: Doc) {
    this.doc = doc; const rig = doc.rig;
    if (rig !== this.boneKey) { this.boneKey = rig; for (const b of this.bones) if (!b.parent || !(b.parent as THREE.Bone).isBone) this.model.remove(b); this.bones = rig ? bonesOf(rig) : []; for (const b of this.bones) if (!b.parent) this.model.add(b); this.model.updateMatrixWorld(true); this.skeleton = rig ? new THREE.Skeleton(this.bones) : null; for (const { mesh } of this.meshes.values()) this.model.remove(mesh); this.meshes.clear(); }
    const live = new Set(doc.nodes.map((n) => n.id)); for (const [id, e] of this.meshes) if (!live.has(id)) { this.model.remove(e.mesh); this.meshes.delete(id); }
    for (const n of doc.nodes) {
      const m = seen(n), mat = doc.mats.find((x) => x.id === n.mat)!, key = [m, this.look, mat, this.look === 'weights' ? this.joint : 0], old = this.meshes.get(n.id);
      if (old && old.key.every((k, i) => k === key[i])) { old.mesh.visible = !n.hidden; continue; }
      if (old) this.model.remove(old.mesh);
      const skin = !!(this.skeleton && m.skinIndex), g = this.geometryOf(m), x = this.materialFor(mat, m), mesh = skin ? new THREE.SkinnedMesh(g, x) : new THREE.Mesh(g, x); mesh.name = n.id; mesh.castShadow = mesh.receiveShadow = this.look === 'material' || this.look === 'solid'; mesh.visible = !n.hidden; mesh.frustumCulled = false;
      this.model.add(mesh); if (mesh instanceof THREE.SkinnedMesh) mesh.bind(this.skeleton!, new THREE.Matrix4()); this.meshes.set(n.id, { mesh, key });
    }
    this.sweep(doc); this.overlay(); this.dirty = true;
  }
  /** Frees what the model no longer uses, except what undo is likely to bring back. */
  private sweep(doc: Doc) {
    const meshes = new Set(doc.nodes.map(seen)), mats = new Set(doc.mats), pics = new Set(doc.mats.flatMap((m) => Object.values(m.maps)));
    const drop = <K, V extends { dispose(): void }>(map: Map<K, V>, live: { has(k: K): boolean }, spare: number) => { for (const [k, v] of map) { if (map.size <= spare) break; if (!live.has(k)) { v.dispose(); map.delete(k); } } };
    drop(this.geometry, meshes, meshes.size + 12); drop(this.looks, meshes, meshes.size); drop(this.mats, mats, mats.size + 6); drop(this.pics, pics as Set<Pic>, pics.size + 4);
  }
  private geometryOf(m: Mesh): THREE.BufferGeometry {
    if (this.look === 'density' || this.look === 'weights') return this.painted(m);
    let g = this.geometry.get(m); if (!g) this.geometry.set(m, g = M.toGeometry(m)); return g;
  }
  private painted(m: Mesh): THREE.BufferGeometry {
    this.looks.get(m)?.dispose(); const n = M.pointCount(m), color = new Float32Array(n * 3), g = M.toGeometry({ ...m, color });
    if (this.look === 'weights') { const j = this.doc!.rig?.joints.findIndex((x) => x.name === this.joint) ?? -1; for (let i = 0; i < n; i++) { let w = 0; for (let q = 0; q < 4; q++) if (m.skinIndex?.[i * 4 + q] === j) w += m.skinWeight![i * 4 + q]!; HEAT(w).toArray(color, i * 3); } }
    else { const f = M.faceCount(m), area = new Float32Array(n), used = new Uint16Array(n), all: number[] = []; for (let q = 0; q < f; q++) { const a = Math.sqrt(Math.hypot(...M.faceNormal(m, q)) / 2); all.push(a); for (let c = 0; c < 3; c++) { area[m.index[q * 3 + c]!]! += a; used[m.index[q * 3 + c]!]!++; } } all.sort((a, b) => a - b); const mid = all[all.length >> 1] || 1; for (let i = 0; i < n; i++) HEAT(0.5 - Math.log2(area[i]! / (used[i] || 1) / mid) * 0.22).toArray(color, i * 3); }
    this.looks.set(m, g); return g;
  }
  private materialFor(mat: Mat, m: Mesh): THREE.Material {
    const make = (k: string, f: () => THREE.Material) => { let x = this.extra.get(k); if (!x) this.extra.set(k, x = f()); return x; };
    if (this.look === 'solid') return make('solid', () => new THREE.MeshStandardMaterial({ color: '#b9b6ae', roughness: 0.65 }));
    if (this.look === 'wire') return make('wire', () => new THREE.MeshBasicMaterial({ color: '#7de0d2', wireframe: true }));
    if (this.look === 'normals') return make('normals', () => new THREE.MeshNormalMaterial());
    if (this.look === 'uv') return m.uv ? make('uv', () => { const s = 512, d = new Uint8ClampedArray(s * s * 4); for (let i = 0; i < s * s; i++) { const x = (i % s) >> 4, y = (i / s) >> 4, on = (x + y) & 1; for (let q = 0; q < 3; q++) d[i * 4 + q] = Math.round(Math.min(1, (on ? 0.75 : 0.45) * (0.6 + 0.4 * Math.sin(q * 2 + (x >> 2) * 1.3 + (y >> 2) * 2.1))) * 255); d[i * 4 + 3] = 255; } return new THREE.MeshBasicMaterial({ map: textureOf({ id: 'uv', width: s, height: s, data: d }, true) }); }) : make('nouv', () => new THREE.MeshBasicMaterial({ color: '#5b3f46' }));
    if (this.look === 'density' || this.look === 'weights') return make('heat', () => new THREE.MeshLambertMaterial({ vertexColors: true }));
    let x = this.mats.get(mat); if (!x) this.mats.set(mat, x = materialOf(mat, (p, color) => { let t = this.pics.get(p); if (!t) this.pics.set(p, t = textureOf(p, color)); return t; }));
    if (this.look === 'unlit') { const s = x as THREE.MeshStandardMaterial; return make(`unlit${mat.id}${mat.color}${mat.maps.base?.id}`, () => new THREE.MeshBasicMaterial({ color: s.color, map: s.map, vertexColors: s.vertexColors, transparent: s.transparent, opacity: s.opacity })); }
    return x;
  }
  setLook(l: Look, joint = this.joint) { this.look = l; this.joint = joint; if (this.doc) this.show(this.doc); }

  // ---------------------------------------------------------------- what lies over it
  overlay() {
    const o = this.overlays, d = this.doc; this.grid.visible = o.grid; clear(this.top); clear(this.refs);
    if (d && o.bounds) { const b = M.bounds(d.nodes.filter((n) => !n.hidden).map(seen)); this.top.add(new THREE.Box3Helper(new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)), 0xf0c35a)); }
    if (o.collision) for (const [x, y, z, w, h, l] of this.boxes as [number, number, number, number, number, number][]) { const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, l)), new THREE.LineBasicMaterial({ color: 0x66ff99 })); e.position.set(x, y, z); this.top.add(e); }
    const b = d ? M.bounds(d.nodes.map(seen)) : null, side = b ? Math.max(b.max[0], 0) : 0, grey = new THREE.MeshStandardMaterial({ color: '#6d7a80', roughness: 0.9, transparent: true, opacity: 0.55 });
    if (o.person) { const g = new THREE.Group(), body = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 1.02, 6, 16), grey), head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), grey); body.position.y = 0.72; head.position.y = 1.67; g.add(body, head); g.position.x = side + 0.6; this.refs.add(g); }
    if (o.cube) { const c = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), grey); c.position.set(side + (o.person ? 1.7 : 1), 0.5, 0); this.refs.add(c); }
    this.dirty = true;
  }
  /** Shows chosen faces or points. */
  mark(s: Selection, mode: string) {
    this.again(); clear(this.marks); const n = this.doc?.nodes.find((x) => x.id === s.node); if (!n) return; const m = seen(n), p = M.placesOf(m);
    if (mode === 'object') { const e = new THREE.Box3Helper(new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(m.position, 3)), 0x3fd6c4); this.marks.add(e); return; }
    if (mode === 'face' && s.faces.size) { const at = new Float32Array(s.faces.size * 9); let i = 0; for (const f of s.faces) for (let q = 0; q < 3; q++) { const v = m.index[f * 3 + q]!; at.set(m.position.subarray(v * 3, v * 3 + 3), i); i += 3; } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(at, 3)); this.marks.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.5, depthTest: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }))); }
    if (mode !== 'face' && s.places.size) { const at = new Float32Array(s.places.size * 3); let i = 0; for (const g of s.places) { at.set(p.at.subarray(g * 3, g * 3 + 3), i); i += 3; } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(at, 3)); this.marks.add(new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffb347', size: 7, sizeAttenuation: false, depthTest: false }))); if (mode === 'edge') this.marks.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#ffb347', depthTest: false }))); }
    this.marks.children.forEach((c) => { c.renderOrder = 8; });
  }
  /** Puts the handles at a place, or away. */
  handles(at: V3 | null, mode: 'translate' | 'rotate' | 'scale' = 'translate', turn?: THREE.Quaternion) { const on = !!at; this.again(); this.gizmo.enabled = on; this.gizmo.getHelper().visible = on; if (!at || this.gizmo.dragging) return; this.gizmo.setMode(mode); this.gizmo.setSpace(turn ? 'local' : 'world'); this.proxy.position.set(...at); this.proxy.quaternion.copy(turn ?? new THREE.Quaternion()); this.proxy.scale.set(1, 1, 1); this.proxy.updateMatrix(); this.again(); }

  // ---------------------------------------------------------------- movement
  play(c: Clip | null, over = 0) { if (over && this.clip && c !== this.clip) this.fade = { from: this.current(), left: over, over }; if (c?.id !== this.clip?.id) this.time = 0; this.clip = c; this.dirty = true; }
  private current(): Pose { return this.pose ?? (this.clip ? poseOf(this.clip, this.time) : new Map()); }
  seek(t: number) { this.time = t; this.dirty = true; }
  jointAt(name: string): { at: V3; turn: THREE.Quaternion } | null { const i = this.doc?.rig?.joints.findIndex((j) => j.name === name) ?? -1; if (i < 0) return null; const p = placeJoints(this.doc!.rig!, this.current())[i]!; return { at: p.at.toArray() as V3, turn: p.turn }; }
  private animate(dt: number) {
    const rig = this.doc?.rig, c = this.clip; if (!rig || !this.bones.length) { if (this.dirty) { this.dirty = false; this.again(); this.bonesOver(); } return; }
    if (this.playing && c) { this.time += dt * this.rate; if (c.loop) this.time %= c.seconds; else if (this.time > c.seconds) { this.time = c.seconds; } this.on.time(this.time); this.dirty = true; }
    if (!this.dirty) return; this.again(); const pose = this.current(); if (this.fade) { this.fade.left -= dt; if (this.fade.left <= 0) this.fade = null; }
    rig.joints.forEach((j, i) => { const b = this.bones[i]!, p = pose.get(j.name), r = restLocal(rig, j); b.quaternion.copy(p?.turn ?? r.turn); b.position.copy(p?.move ?? r.move); if (this.fade) { const f = this.fade.from.get(j.name), k = 1 - this.fade.left / this.fade.over; b.quaternion.copy((f?.turn ?? r.turn).clone().slerp(b.quaternion, k)); b.position.copy((f?.move ?? r.move).clone().lerp(b.position, k)); } });
    this.bonesOver(); this.haunt(); this.dirty = !!this.fade;
  }
  private boneLines: THREE.LineSegments | null = null; private boneDots: THREE.InstancedMesh | null = null;
  private bonesOver() {
    if (this.boneLines) { this.scene.remove(this.boneLines, this.boneDots!); this.boneLines.geometry.dispose(); this.boneDots!.geometry.dispose(); this.boneLines = this.boneDots = null; }
    const rig = this.doc?.rig; if (!rig || !this.overlays.skeleton) return; const p = placeJoints(rig, this.current()), at: number[] = []; rig.joints.forEach((j, i) => { const q = rig.joints.findIndex((k) => k.name === j.parent); if (q >= 0) at.push(...p[q]!.at.toArray(), ...p[i]!.at.toArray()); });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); this.boneLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#ffe08a', depthTest: false, transparent: true })); this.boneDots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true }), rig.joints.length);
    const x = new THREE.Matrix4(), r = this.spread * 0.013; rig.joints.forEach((j, i) => { const k = j.name === this.joint ? 1.7 : 1; this.boneDots!.setMatrixAt(i, x.makeScale(r * k, r * k, r * k).setPosition(p[i]!.at)); this.boneDots!.setColorAt(i, new THREE.Color(j.name === this.joint ? '#ff7a45' : /L$/.test(j.name) ? '#66c7ff' : /R$/.test(j.name) ? '#8be28b' : '#ffe08a')); }); this.boneLines.renderOrder = 9; this.boneDots.renderOrder = 10; this.scene.add(this.boneLines, this.boneDots);
  }
  /** Faint copies of the poses a little before and after. */
  private haunt() {
    clear(this.ghosts); const rig = this.doc?.rig, c = this.clip; if (!this.onion || !rig || !c || this.playing) return;
    for (const [k, color] of [[-1, '#ff6b6b'], [1, '#5aa9ff']] as const) for (const s of [1, 2]) { let t = this.time + k * s * c.seconds / 12; if (c.loop) t = (t + c.seconds) % c.seconds; else if (t < 0 || t > c.seconds) continue; const placed = placeJoints(rig, poseOf(c, t)); for (const n of this.doc!.nodes) { const m = seen(n); if (n.hidden || !m.skinIndex || M.faceCount(m) > 60_000) continue; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(skinned(m, rig, placed), 3)); g.setIndex(new THREE.BufferAttribute(m.index, 1)); this.ghosts.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.17 / s, depthWrite: false }))); } }
  }

  // ---------------------------------------------------------------- the pointer
  private ray(e: PointerEvent) { const r = this.canvas.getBoundingClientRect(), c = new THREE.Raycaster(); c.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera); return c; }
  private hit(e: PointerEvent): Hit | null {
    const h = this.ray(e).intersectObjects([...this.meshes.values()].map((x) => x.mesh).filter((m) => m.visible), false)[0]; if (!h || h.faceIndex == null) return null; const node = this.doc!.nodes.find((n) => n.id === h.object.name)!, m = seen(node), of = M.placesOf(m).of, c = [0, 1, 2].map((q) => m.index[h.faceIndex! * 3 + q]!), at = h.point, rig = this.doc!.rig, pos = rig && m.skinIndex && this.clip ? skinned(m, rig, placeJoints(rig, this.current())) : m.position, d = c.map((v) => at.distanceTo(new THREE.Vector3().fromArray(pos, v * 3))), near = d.indexOf(Math.min(...d)), line = (a: number, b: number) => { const p = new THREE.Vector3().fromArray(pos, c[a]! * 3), q = new THREE.Vector3().fromArray(pos, c[b]! * 3); return new THREE.Line3(p, q).closestPointToPoint(at, true, new THREE.Vector3()).distanceTo(at); }, e3 = [line(0, 1), line(1, 2), line(2, 0)], k = e3.indexOf(Math.min(...e3));
    // the place on the resting shape, where edits happen
    const bary = new THREE.Vector3(); THREE.Triangle.getBarycoord(at, ...c.map((v) => new THREE.Vector3().fromArray(pos, v * 3)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3], bary); const rest = [0, 1, 2].map((q) => m.position[c[0]! * 3 + q]! * bary.x + m.position[c[1]! * 3 + q]! * bary.y + m.position[c[2]! * 3 + q]! * bary.z) as V3;
    return { node: node.id, face: h.faceIndex, place: of[c[near]!]!, edge: [of[c[k]!]!, of[c[(k + 1) % 3]!]!], at: rest, shift: e.shiftKey };
  }
  private painting = false;
  private press = (e: PointerEvent) => { if (this.gizmo.dragging || this.gizmo.axis) return; this.down = { x: e.clientX, y: e.clientY }; if (this.brush && e.button === 0) { const h = this.hit(e); if (h) { this.painting = true; this.orbit.enabled = false; this.canvas.setPointerCapture(e.pointerId); this.on.brush(h, 'start'); } } };
  private move = (e: PointerEvent) => { if (!this.painting) return; const h = this.hit(e); if (h) this.on.brush(h, 'move'); };
  private release = (e: PointerEvent) => {
    if (this.painting) { this.painting = false; this.orbit.enabled = true; this.down = null; const h = this.hit(e); if (h) this.on.brush(h, 'end'); return; }
    const d = this.down; this.down = null; if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || e.type === 'pointercancel') return;
    if (this.boneDots && this.doc?.rig) { const r = this.canvas.getBoundingClientRect(); let best = '', gap = 13; placeJoints(this.doc.rig, this.current()).forEach((p, i) => { const s = p.at.clone().project(this.camera), g = Math.hypot((s.x + 1) / 2 * r.width + r.left - e.clientX, (1 - s.y) / 2 * r.height + r.top - e.clientY); if (g < gap) { gap = g; best = this.doc!.rig!.joints[i]!.name; } }); if (best) { this.on.joint(best); return; } }
    this.on.pick(this.hit(e), e);
  };
  private tick = (now: number) => {
    if (this.dead) return; this.raf = requestAnimationFrame(this.tick); const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now; this.orbit.autoRotate = this.turntable; this.orbit.update(dt); this.animate(dt);
    if (!this.draw && !this.fade) { this.slow = { n: 0, ms: 0, at: now }; return; } // nothing moved: leave the computer alone
    this.draw = Math.max(0, this.draw - 1);
    const t = performance.now(); this.renderer.info.reset(); this.renderer.render(this.scene, this.camera); this.slow.ms += performance.now() - t; this.slow.n++;
    if (this.slow.n === 1 || now - this.slow.at > 600) { const i = this.renderer.info.render; this.on.frame({ fps: this.slow.n < 10 ? 0 : Math.round(this.slow.n * 1000 / (now - this.slow.at)), ms: this.slow.ms / this.slow.n, draws: i.calls, triangles: i.triangles }); if (now - this.slow.at > 600) this.slow = { n: 0, ms: 0, at: now }; }
  };
}
function clear(g: THREE.Group) { for (const c of [...g.children]) { g.remove(c); const x = c as THREE.Mesh; x.geometry?.dispose(); (Array.isArray(x.material) ? x.material : [x.material]).forEach((m) => m?.dispose()); } }
