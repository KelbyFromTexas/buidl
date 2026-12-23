// The visual editor inside the game frame: a free camera, picking, gizmos, a land brush and markers for zones
// and the start point. Loaded only when the studio opens it. The studio's panel talks to it by messages.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';

const TOOLS = { move: 'translate', turn: 'rotate', size: 'scale' };
const BRUSH = { raise: 0.5, lower: -0.5, flatten: 0 };

export function createEditor({ world, stage, post }) {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1500);
  const surface = document.createElement('div');
  surface.id = 'editor';
  surface.style.cssText = 'position:fixed;inset:0;touch-action:none;z-index:5';
  const overlay = new THREE.Scene(); // drawn after the game, so the game's own scene is never touched
  let on = false, tool = 'move', snap = true, selected = null, pressed = null, stroke = null, orbit, gizmo, radius = 4;
  let waiting = null; // a layout from the studio that came while something was being dragged
  let base = 1; // the size of the selected thing at 1x
  const marks = new Map(); // key -> mesh for zones and the start point
  const frame = new THREE.Box3Helper(new THREE.Box3(), 0xffd166);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false }));
  overlay.add(frame, ring);
  const ray = new THREE.Raycaster();
  const ground = (x, z) => { const y = world.groundAt(x, z); return Number.isFinite(y) ? y : 0; };
  const round = (v) => Math.round(v * 100) / 100;

  function aim(e) {
    ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2), camera);
  }
  /** Where the ray meets the land. */
  function onGround() {
    const p = new THREE.Vector3();
    let before = 0;
    for (let t = 0; t < 400; t += 0.5 + t * 0.01) {
      ray.ray.at(t, p);
      if (p.y <= ground(p.x, p.z)) {
        let a = before, b = t;
        for (let i = 0; i < 12; i++) {
          const m = (a + b) / 2;
          ray.ray.at(m, p);
          if (p.y <= ground(p.x, p.z)) b = m; else a = m;
        }
        return ray.ray.at(b, p);
      }
      before = t;
    }
    return null;
  }
  const target = (key) => marks.get(key) ?? stage.object(key);

  function pick() {
    const candidates = [];
    for (const { key, object } of stage.items()) if (object.visible && !(size(object) > 60)) candidates.push([key, object]);
    for (const [key, mark] of marks) candidates.push([key, mark]);
    let best = null, near = Infinity;
    for (const [key, object] of candidates) {
      const hit = ray.intersectObject(object, true)[0];
      if (hit && hit.distance < near) [best, near] = [key, hit.distance];
    }
    const land = onGround();
    // things behind a hill are out of reach
    return best && land && ray.ray.origin.distanceTo(land) < near - 3 ? null : best;
  }
  const size = (object) => new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3()).length();

  function markers() {
    for (const m of marks.values()) { overlay.remove(m); m.geometry.dispose(); m.material.dispose(); }
    marks.clear();
    const add = (key, geometry, color, at, r = 0) => {
      const m = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
      m.position.set(at.x, ground(at.x, at.z), at.z);
      m.rotation.y = r;
      overlay.add(m);
      marks.set(key, m);
    };
    for (const z of stage.layout.zones ?? []) add(`z:${z.id}`, new THREE.CylinderGeometry(z.radius, z.radius, 3, 32).translate(0, 1.5, 0), 0x7fe3d4, z);
    const s = stage.layout.spawn;
    if (s) add('spawn', new THREE.ConeGeometry(0.6, 2, 12).rotateX(-Math.PI / 2).translate(0, 1, 0), 0xffd166, s, s.r);
  }

  function select(key) {
    selected = key && target(key) ? key : null;
    gizmo.detach();
    if (selected && !(tool in BRUSH)) {
      const object = target(selected);
      base = object.scale.x / (stage.read(selected)?.s ?? 1) || 1;
      const mark = marks.has(selected);
      const mode = mark && tool === 'size' && selected === 'spawn' ? 'translate' : TOOLS[tool];
      gizmo.setMode(mode);
      gizmo.showX = gizmo.showZ = mode !== 'rotate';
      gizmo.showY = !(mark && mode === 'translate');
      gizmo.attach(object);
    }
    tell();
  }
  function tell() {
    const s = selected && stage.read(selected);
    post('scene', {
      items: [
        ...stage.items().slice(0, 400).map(({ key, label, group }) => ({ key, label, group })),
        ...(stage.layout.zones ?? []).map((z) => ({ key: `z:${z.id}`, label: z.name, group: 'Zones' })),
        ...(stage.layout.spawn ? [{ key: 'spawn', label: 'Start point', group: 'Players' }] : []),
      ],
      selected: s ? { ...s, key: selected } : null, tool, snap, lost: stage.lost,
      land: !!world.kit.saveLand(), prefabs: world.prefabs().slice(0, 40),
    });
  }
  /** Every edit goes through here: rebuild from the data, so the screen always shows what will be saved. */
  function commit(layout, key = selected) {
    waiting = null; // the studio merges this edit into it and sends the result
    stage.load(layout);
    markers();
    post('layout', { layout: stage.layout });
    select(key);
  }

  function dragged() {
    const o = gizmo.object;
    if (!o || !selected) return;
    // only the up arrow changes height; every other handle slides along the land
    if (gizmo.mode === 'translate' && gizmo.axis !== 'Y') o.position.y = ground(o.position.x, o.position.z) + (stage.read(selected).h ?? 0);
    if (gizmo.mode === 'scale') {
      const was = o.userData.wasScale ?? o.scale.x;
      const now = [o.scale.x, o.scale.y, o.scale.z].sort((a, b) => Math.abs(b - was) - Math.abs(a - was))[0];
      o.scale.setScalar(Math.max(0.05, Math.abs(now)));
    }
  }
  function dropped() {
    const o = gizmo.object;
    if (!o || !selected) return;
    const e = stage.read(selected);
    if (gizmo.mode === 'translate') {
      const patch = { x: o.position.x, z: o.position.z };
      if (!marks.has(selected)) patch.h = o.position.y - ground(o.position.x, o.position.z);
      commit(stage.changed(selected, patch));
    } else if (gizmo.mode === 'rotate') {
      // the gizmo turns by quaternion, which can come back as a half turn about x and z
      const f = new THREE.Vector3(0, 0, 1).applyQuaternion(o.quaternion);
      commit(stage.changed(selected, { r: Math.atan2(f.x, f.z) }));
    } else if (selected.startsWith('z:')) commit(stage.changed(selected, { radius: e.radius * o.scale.x }));
    else commit(stage.changed(selected, { s: o.scale.x / base }));
  }

  function brush(e) {
    aim(e);
    const p = onGround();
    if (!p) return;
    ring.position.copy(p).setY(p.y + 0.1);
    const now = performance.now();
    if (!stroke || now - stroke.at < 90) return;
    stroke.at = now;
    const s = [round(p.x), round(p.z), radius, BRUSH[tool]];
    if ((stage.layout.land?.length ?? 0) + stroke.list.length >= 400) return void (stroke.full = true);
    stroke.list.push(s);
    world.kit.sculpt([s]); // a preview; commit() makes it exact
  }
  const down = (e) => {
    window.focus();
    pressed = { x: e.clientX, y: e.clientY };
    if (tool in BRUSH && e.button === 0) {
      stroke = { at: 0, list: [] };
      brush(e);
    }
  };
  const move = (e) => { if (tool in BRUSH) brush(e); };
  const up = (e) => {
    if (stroke) {
      const { list, full } = stroke;
      stroke = null;
      if (list.length) commit({ ...stage.layout, land: [...(stage.layout.land ?? []), ...list] });
      if (waiting) { const m = waiting; waiting = null; run(m); }
      if (full) world.hud.toast('That is all the shaping one game can hold');
      return;
    }
    const click = pressed && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 5 && e.button === 0;
    pressed = null;
    if (!click || gizmo.dragging || gizmo.axis) return;
    aim(e);
    select(pick());
  };
  const keys = (e) => {
    if (!on || e.ctrlKey || e.metaKey) {
      if (on && (e.key === 'z' || e.key === 'y')) { e.preventDefault(); post('undo', { redo: e.key === 'y' || e.shiftKey }); }
      if (on && e.key === 'd') { e.preventDefault(); run({ do: 'copy' }); }
      return;
    }
    const act = { KeyW: ['tool', 'move'], KeyE: ['tool', 'turn'], KeyR: ['tool', 'size'], Delete: ['remove'], Backspace: ['remove'], Escape: ['select'], KeyF: ['focus'] }[e.code];
    if (act) run({ do: act[0], tool: act[1] });
  };
  const id = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('');

  function applySnap() {
    gizmo.setTranslationSnap(snap ? 0.5 : null);
    gizmo.setRotationSnap(snap ? Math.PI / 12 : null);
    gizmo.setScaleSnap(snap ? 0.1 : null);
  }
  /** Commands from the studio's panel. */
  function run(m) {
    if (!on) return;
    const at = orbit.target;
    const spot = { x: snap ? Math.round(at.x * 2) / 2 : round(at.x), z: snap ? Math.round(at.z * 2) / 2 : round(at.z) };
    if (m.do === 'tool' && (m.tool in TOOLS || m.tool in BRUSH)) {
      tool = m.tool;
      orbit.mouseButtons.LEFT = tool in BRUSH ? null : THREE.MOUSE.ROTATE;
      orbit.touches.ONE = tool in BRUSH ? null : THREE.TOUCH.ROTATE;
      ring.visible = tool in BRUSH;
      select(selected);
    } else if (m.do === 'snap') {
      snap = m.snap === true;
      applySnap();
      tell();
    } else if (m.do === 'radius') {
      radius = Math.min(30, Math.max(1, Number(m.radius) || 4));
      ring.scale.setScalar(radius);
    } else if (m.do === 'select') select(typeof m.key === 'string' ? m.key : null);
    else if (m.do === 'focus' && selected) {
      const p = target(selected).position;
      camera.position.add(p.clone().sub(orbit.target));
      orbit.target.copy(p);
    } else if (m.do === 'add') {
      const l = stage.layout;
      if (tool in BRUSH) run({ do: 'tool', tool: 'move' });
      if (m.what === 'zone') {
        const n = id();
        commit({ ...l, zones: [...(l.zones ?? []), { id: n, name: `zone ${(l.zones?.length ?? 0) + 1}`, ...spot, radius: 3, does: 'message', text: 'You found it!' }] }, `z:${n}`);
      } else if (m.what === 'spawn') commit({ ...l, spawn: { ...spot, r: l.spawn?.r ?? 0 } }, 'spawn');
      else {
        const n = id();
        commit({ ...l, added: [...(l.added ?? []), { id: n, what: String(m.what), ...spot, r: 0, s: 1, ...(m.text ? { text: String(m.text) } : {}) }] }, `a:${n}`);
      }
    } else if (m.do === 'remove' && selected) commit(stage.changed(selected, null), null);
    else if (m.do === 'copy' && selected?.startsWith('a:')) {
      const { h, ...e } = stage.read(selected), n = id();
      commit({ ...stage.layout, added: [...stage.layout.added, { ...stage.layout.added.find((a) => a.id === e.id), id: n, x: e.x + 2, z: e.z + 2 }] }, `a:${n}`);
    } else if (m.do === 'set' && selected && m.patch && typeof m.patch === 'object') commit(stage.changed(selected, m.patch));
    else if (m.do === 'load') {
      if (gizmo.dragging || stroke) return void (waiting = m);
      stage.load(m.layout);
      markers();
      select(selected);
      post('layout', { layout: stage.layout }); // so the studio knows which one is on screen
    }
  }

  return {
    camera, overlay, run,
    get on() { return on; },
    open() {
      if (on) return;
      on = true;
      document.exitPointerLock?.();
      document.body.append(surface);
      document.body.classList.add('editing');
      const { pos } = world.me;
      camera.position.set(pos.x + 9, pos.y + 10, pos.z + 13);
      orbit = new OrbitControls(camera, surface);
      orbit.target.copy(pos);
      orbit.maxPolarAngle = Math.PI / 2 - 0.03;
      orbit.minDistance = 2;
      orbit.maxDistance = 200;
      gizmo = new TransformControls(camera, surface);
      gizmo.addEventListener('dragging-changed', (e) => {
        orbit.enabled = !e.value;
        if (e.value && gizmo.object) gizmo.object.userData.wasScale = gizmo.object.scale.x;
        if (!e.value) dropped();
        if (!e.value && waiting) { const m = waiting; waiting = null; run(m); }
      });
      gizmo.addEventListener('objectChange', dragged);
      overlay.add(gizmo.getHelper());
      surface.addEventListener('pointerdown', down);
      surface.addEventListener('pointermove', move);
      surface.addEventListener('pointerup', up);
      window.addEventListener('keydown', keys);
      applySnap();
      ring.scale.setScalar(radius);
      stage.load(stage.layout); // back to the starting picture: play may have moved things
      markers();
      run({ do: 'tool', tool });
    },
    close() {
      if (!on) return;
      on = false;
      gizmo.detach();
      overlay.remove(gizmo.getHelper());
      gizmo.dispose();
      orbit.dispose();
      surface.remove();
      window.removeEventListener('keydown', keys);
      document.body.classList.remove('editing');
      stage.finish();
      const { pos } = world.me;
      pos.y = Math.max(pos.y, ground(pos.x, pos.z));
      world.input.releaseAll();
    },
    render(renderer) {
      camera.aspect = innerWidth / Math.max(1, innerHeight);
      camera.updateProjectionMatrix();
      orbit.update();
      const object = selected && target(selected);
      frame.visible = !!object;
      if (object) frame.box.setFromObject(object);
      renderer.render(world.scene, camera);
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(overlay, camera);
      renderer.autoClear = true;
    },
  };
}
