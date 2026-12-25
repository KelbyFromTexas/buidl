// Runs the room: camera, light, the page inside the monitor, and which thing the visitor points to.
import * as THREE from 'three';
import { CSS3DObject, CSS3DRenderer } from 'three/addons/renderers/CSS3DRenderer.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { furnish, PICTURE, SCREEN } from './furniture.ts';
import { DISPLAY } from './paint.ts';
import { makePerson } from './person.ts';

export type RoomEvents = {
  hover(id: string | null): void;
  pick(id: string, e: PointerEvent): void;
  /** Where a thing's name goes, in pixels from the room's top left corner. */
  place(id: string, x: number, y: number): void;
};
export type RoomHandle = {
  point(id: string | null): void;
  /** The camera goes to the thing; into the monitor until the page fills the window. */
  fly(id: string): Promise<void>;
  pictures(covers: (string | null)[]): void;
  lamp(): void;
  dispose(): void;
};

const SEAT = new THREE.Vector3(-.18, 0, 1.13);

/** `host` holds both layers; `page` is the live front page shown on the monitor. Throws when there is no WebGL 2. */
export function createRoom(host: HTMLElement, page: HTMLElement, on: RoomEvents): RoomHandle {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.setClearColor(0x0c131c, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const css = new CSS3DRenderer();
  css.domElement.className = 'desk-layer desk-page-layer'; renderer.domElement.className = 'desk-layer desk-canvas';
  host.prepend(css.domElement, renderer.domElement);

  const scene = new THREE.Scene(), pages = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, .03, 30);
  const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromScene(new RoomEnvironment(), .04);
  scene.environment = env.texture; scene.environmentIntensity = .2; pmrem.dispose();
  const room = furnish(scene), person = makePerson();
  person.group.position.copy(SEAT); room.chair.position.copy(SEAT); scene.add(person.group);

  // ---- light: a warm lamp behind the visitor, the desk lamp, the evening outside, and the screen
  const key = new THREE.SpotLight('#ffd9a8', 60, 9, .74, .8, 1.7); key.position.set(2.5, 3.1, 3.7); key.target.position.set(-.1, .9, .2);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.camera.near = 1; key.shadow.camera.far = 8; key.shadow.bias = -.0004; key.shadow.normalBias = .012; key.shadow.radius = 5;
  const lamp = new THREE.SpotLight('#ffc67a', 3.4, 3, .98, .7, 1.6); lamp.position.set(.655, 1.23, .26); lamp.target.position.set(.52, .74, .56);
  lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.camera.near = .05; lamp.shadow.bias = -.0006; lamp.shadow.normalBias = .008; lamp.shadow.radius = 4;
  const lampGlow = new THREE.PointLight('#ffb765', .5, 2.6, 1.8); lampGlow.position.set(.6, 1.24, .34);
  const evening = new THREE.PointLight('#7fa4ff', 2.6, 4, 1.6); evening.position.set(-1.7, 1.7, .5);
  const glow = new THREE.PointLight('#7ff5e6', .75, 1.9, 1.6); glow.position.set(SCREEN.x, 1.17, .52);
  scene.add(key, key.target, lamp, lamp.target, lampGlow, evening, glow, new THREE.HemisphereLight('#bcd3e6', '#5a3a26', .55));

  // ---- the page on the monitor, as wide as the window so that sitting down changes nothing
  const screen = new CSS3DObject(page); screen.position.set(SCREEN.x, SCREEN.y, SCREEN.z - .002); pages.add(screen);

  // ---- camera
  let W = 1, H = 1;
  const home = { eye: new THREE.Vector3(), at: new THREE.Vector3() }, eye = new THREE.Vector3(), at = new THREE.Vector3();
  const frame = () => {
    const a = W / H, wide = THREE.MathUtils.clamp((a - .55) / 1.1, 0, 1);
    camera.aspect = a;
    // Narrow windows stand further back and look at the maker; dragging shows the rest of the room.
    const need = THREE.MathUtils.lerp(1.95, 4.55, wide), tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const dist = Math.min(Math.max(need / 2 / (tan * a), 3.7), 5.9);
    home.at.set(THREE.MathUtils.lerp(.02, .23, wide), THREE.MathUtils.lerp(1.12, 1.2, wide), .1);
    home.eye.set(.33, .13, .935).normalize().multiplyScalar(dist).add(home.at);
    camera.updateProjectionMatrix();
  };
  const resize = () => {
    W = Math.max(1, host.clientWidth); H = Math.max(1, host.clientHeight);
    renderer.setSize(W, H); css.setSize(W, H);
    page.style.width = `${W}px`; page.style.height = `${W * 9 / 16}px`; screen.scale.setScalar(SCREEN.w / W);
    frame();
  };
  resize();
  eye.copy(home.eye); at.copy(home.at);
  const watch = new ResizeObserver(resize); watch.observe(host);

  // ---- pointing
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), sway = new THREE.Vector2(), swayTo = new THREE.Vector2();
  let hovered: string | null = null, drag: { x: number; y: number; pan: number; moved: boolean } | null = null, pan = 0, panTo = 0, gone = false;
  const under = (e: PointerEvent): string | null => {
    const link = (e.target as Element | null)?.closest?.('[data-spot]'); if (link) return link.getAttribute('data-spot');
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(mouse.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
    // Shadows on the desk are see-through planes: only the first solid thing counts, so nothing is clicked through the maker.
    const hit = ray.intersectObjects(scene.children, true).find((h) => !(h.object instanceof THREE.Mesh && !Array.isArray(h.object.material) && h.object.material.transparent));
    for (let o: THREE.Object3D | null = hit?.object ?? null; o; o = o.parent) if (room.things.has(o.name)) return o.name;
    return null;
  };
  const point = (id: string | null) => { if (id === hovered) return; hovered = id; renderer.domElement.style.cursor = id ? 'pointer' : ''; on.hover(id); };
  const canvas = renderer.domElement;
  const move = (e: PointerEvent) => {
    if (gone || flight) return;
    if (drag) { const dx = e.clientX - drag.x; if (Math.abs(dx) > 7 || Math.abs(e.clientY - drag.y) > 7) drag.moved = true; panTo = THREE.MathUtils.clamp(drag.pan - dx / W * 2.4, -limit(), limit()); if (drag.moved) return; }
    if (e.pointerType === 'mouse') { swayTo.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1); point(under(e)); }
  };
  const limit = () => (W / H < 1.4 ? 1.5 : .35);
  const down = (e: PointerEvent) => { if (e.button === 0) drag = { x: e.clientX, y: e.clientY, pan: panTo, moved: false }; };
  const up = (e: PointerEvent) => { const d = drag; drag = null; if (!d || d.moved || gone || flight || e.target !== canvas) return; const id = under(e); if (id) on.pick(id, e); };
  const leave = () => { drag = null; point(null); swayTo.set(0, 0); };
  // On the host, because the links lie over the picture. A link handles its own click.
  const heard = { pointermove: move, pointerdown: down, pointerup: up, pointerleave: leave, pointercancel: leave } as const;
  for (const [k, f] of Object.entries(heard)) host.addEventListener(k as 'pointermove', f);

  // ---- the case's lights: one flash for each thing this browser fetches from the site
  let traffic = 0;
  let net: PerformanceObserver | null = null;
  try { net = new PerformanceObserver((l) => { traffic = Math.min(12, traffic + l.getEntries().filter((e) => e.name.startsWith(location.origin)).length); }); net.observe({ type: 'resource' }); } catch { /* an old browser: the lights stay calm */ }

  // ---- the film
  let flight: { from: [THREE.Vector3, THREE.Vector3]; to: [THREE.Vector3, THREE.Vector3]; t: number; long: number; done(): void } | null = null;
  const look = new THREE.Vector3(), tip = new THREE.Vector3(), base = new THREE.Vector3(), lift = new Map<string, number>();
  let lampOn = true, last = performance.now(), t = 0;
  const parts = { spin: scene.getObjectByName('spin')!, turn: scene.getObjectByName('turn')!, gantry: scene.getObjectByName('gantry')!, nozzle: scene.getObjectByName('nozzle')! };
  const draw = () => {
    const now = performance.now(), dt = Math.min(.05, (now - last) / 1000); last = now; t += dt;
    const k = 1 - Math.exp(-dt * 4);
    sway.lerp(swayTo, k); pan += (panTo - pan) * (1 - Math.exp(-dt * 9));
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / flight.long);
      const s = flight.t, e = s < .5 ? 4 * s ** 3 : 1 - (2 - 2 * s) ** 3 / 2;
      eye.lerpVectors(flight.from[0], flight.to[0], e); at.lerpVectors(flight.from[1], flight.to[1], e);
      if (s === 1) { const f = flight; gone = true; flight = null; f.done(); }
    } else if (!gone) {
      eye.copy(home.eye); at.copy(home.at); eye.x += sway.x * .22 + pan * 1.15; eye.y -= sway.y * .1; at.x += pan;
    }
    camera.position.copy(eye); camera.lookAt(at); camera.updateMatrixWorld();

    const pointed = hovered && hovered !== 'monitor' ? room.tips.get(hovered) : null;
    person.update(t, dt, pointed ? look.copy(pointed) : null);
    for (const [id, g] of room.things) {
      const v = lift.get(id) ?? 0, to = id === hovered && id !== 'monitor' ? 1 : 0, n = v + (to - v) * (1 - Math.exp(-dt * 12));
      if (Math.abs(n - v) > 1e-5) { lift.set(id, n); g.scale.setScalar(1 + n * .07); }
    }
    parts.spin.rotation.y = .35 + Math.sin(t * 1.1) * .55; parts.turn.rotation.y = t * .16;
    parts.gantry.position.y = .232 + Math.sin(t * .3) * .004; parts.nozzle.position.x = Math.sin(t * 2.1) * .045;
    traffic = Math.max(0, traffic - dt * 5);
    room.lights.forEach((m, i) => { m.emissiveIntensity = i < 2 ? 1.1 + Math.sin(t * 1.6 + i) * .25 : traffic > 0 && Math.sin(now * .03 + i * 1.9) > .1 ? 4 : .12; });
    const l = lampOn ? 1 : 0; lamp.intensity += (3.4 * l - lamp.intensity) * k * 2; lampGlow.intensity += (.5 * l - lampGlow.intensity) * k * 2; room.shadeLight.emissiveIntensity += (5 * l - room.shadeLight.emissiveIntensity) * k * 2;

    renderer.render(scene, camera); css.render(pages, camera);
    if (!flight && !gone) for (const [id, p] of room.tips) { tip.copy(p).project(camera); on.place(id, (tip.x + 1) / 2 * W, (1 - tip.y) / 2 * H); }
  };
  renderer.setAnimationLoop(draw);

  const loader = new THREE.TextureLoader(); let dead = false;
  void document.fonts.load(`700 40px ${DISPLAY}`).catch(() => {});
  return {
    point,
    fly(id) {
      const to: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()], tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      if (id === 'monitor') {
        // The screen's sides meet the window's, and its top meets the room's top: exactly where the page will be.
        const d = SCREEN.w / 2 / (tan * camera.aspect), y = SCREEN.y + SCREEN.h / 2 - d * tan;
        to[0].set(SCREEN.x, y, SCREEN.z + d); to[1].set(SCREEN.x, y, SCREEN.z);
      } else {
        const p = room.things.get(id) ?? scene; p.getWorldPosition(base); const c = new THREE.Box3().setFromObject(p).getCenter(base);
        to[1].copy(c); to[0].copy(eye).sub(c).normalize().multiplyScalar(.95).add(c);
      }
      point(null);
      return new Promise((done) => { flight = { from: [eye.clone(), at.clone()], to, t: 0, long: id === 'monitor' ? 1.25 : .6, done }; });
    },
    pictures(covers) {
      covers.forEach((url, i) => {
        const p = room.pictures[i]; if (!p || !url) return;
        loader.load(url, (map) => {
          if (dead) return map.dispose();
          map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
          const a = (map.image.width / map.image.height) / (PICTURE.w / PICTURE.h); if (a > 1) { map.repeat.x = 1 / a; map.offset.x = (1 - 1 / a) / 2; } else { map.repeat.y = a; map.offset.y = (1 - a) / 2; }
          p.material.map = map; p.material.needsUpdate = true;
        }, undefined, () => { /* the frame keeps its first picture */ });
      });
    },
    lamp() { lampOn = !lampOn; },
    dispose() {
      for (const [k, f] of Object.entries(heard)) host.removeEventListener(k as 'pointermove', f);
      dead = gone = true; renderer.setAnimationLoop(null); watch.disconnect(); net?.disconnect();
      const seen = new Set<{ dispose(): void }>();
      scene.traverse((o) => { if (o instanceof THREE.Mesh) { seen.add(o.geometry); for (const m of [o.material].flat() as THREE.MeshStandardMaterial[]) { seen.add(m); if (m.map) seen.add(m.map); } } if (o instanceof THREE.InstancedMesh || o instanceof THREE.SpotLight) seen.add(o); });
      seen.forEach((o) => o.dispose()); room.empty.dispose(); env.dispose(); renderer.dispose(); renderer.forceContextLoss();
      canvas.remove(); css.domElement.remove();
    },
  };
}
