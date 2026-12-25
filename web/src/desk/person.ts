// The maker at the desk: built from simple shapes, breathing, typing, and looking at whatever the visitor points to.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3();
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export function makePerson() {
  const group = new THREE.Group();
  const mat = (color: string, roughness = .85) => new THREE.MeshStandardMaterial({ color, roughness });
  const hoodie = mat('#d9a02f', .95), hoodieDark = mat('#b98222', .95), skin = mat('#b87850', .6), hair = mat('#231a1c', .7), jeans = mat('#2c4468', .95), sock = mat('#e9e4d6'), phones = mat('#e8edf0', .35), dark = mat('#1b2026', .5);
  const glow = new THREE.MeshStandardMaterial({ color: '#35f3da', emissive: '#35f3da', emissiveIntensity: 1.6 });
  const add = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = group) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; parent.add(o); return o; };
  const ball = (r: number, m: THREE.Material, p: THREE.Vector3, s: [number, number, number] = [1, 1, 1], parent: THREE.Object3D = group) => { const o = add(new THREE.SphereGeometry(r, 28, 20), m, parent); o.position.copy(p); o.scale.set(...s); return o; };
  /** A tapered tube between two points; it can be laid again every frame. */
  const limb = (r0: number, r1: number, m: THREE.Material) => {
    const o = add(new THREE.CylinderGeometry(r1, r0, 1, 20), m);
    return (a: THREE.Vector3, b: THREE.Vector3) => { dir.subVectors(b, a); o.scale.y = dir.length(); o.position.addVectors(a, b).multiplyScalar(.5); o.quaternion.setFromUnitVectors(UP, dir.normalize()); };
  };

  // legs
  for (const s of [-1, 1]) {
    const hip = v(s * .095, .535, .06), knee = v(s * .13, .53, -.36), ankle = v(s * .13, .12, -.3 - (s > 0 ? .1 : 0));
    limb(.095, .068, jeans)(hip, knee); limb(.068, .05, jeans)(knee, ankle);
    ball(.069, jeans, knee); ball(.043, sock, ankle);
    ball(.05, dark, ankle.clone().add(v(0, -.075, -.06)), [.95, .7, 2]);
  }
  ball(.17, jeans, v(0, .555, .05), [1.12, .62, .95]);

  // body
  const body = new THREE.Group(); body.position.set(0, .56, .05); body.rotation.x = -.11; group.add(body);
  const profile = [[.001, 0], [.155, .0], [.168, .05], [.158, .16], [.166, .28], [.178, .38], [.165, .45], [.11, .505], [.055, .53], [.001, .535]].map(([x, y]) => new THREE.Vector2(x, y));
  const torso = add(new THREE.LatheGeometry(new THREE.SplineCurve(profile).getPoints(48), 40), hoodie, body); torso.scale.set(1.12, 1, .78);
  const hem = add(new THREE.TorusGeometry(.158, .017, 10, 40), hoodieDark, body); hem.rotation.x = Math.PI / 2; hem.scale.set(1.12, .8, 1); hem.position.y = .02;
  const hood = add(new THREE.TorusGeometry(.086, .042, 14, 32), hoodieDark, body); hood.rotation.x = Math.PI / 2 - .5; hood.scale.set(1.1, 1.12, 1); hood.position.set(0, .5, .035);
  ball(.082, hoodieDark, v(0, .45, .115), [1.1, 1.15, .55], body);
  const neck = add(new THREE.CylinderGeometry(.045, .052, .12, 20), skin, body); neck.position.set(0, .56, 0);

  // head
  const head = new THREE.Group(); head.position.set(0, 1.18, -.035); head.rotation.order = 'YXZ'; group.add(head);
  ball(.112, skin, v(0, .075, 0), [.9, 1.08, 1], head);
  ball(.075, skin, v(0, .02, -.035), [.9, .8, .9], head);
  const nose = add(new THREE.ConeGeometry(.016, .04, 12), skin, head); nose.position.set(0, .06, -.118); nose.rotation.x = -.35;
  const eyes: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    ball(.02, skin, v(s * .102, .065, .005), [.55, 1.25, 1], head);
    eyes.push(ball(.0115, dark, v(s * .038, .083, -.1), [1, 1.25, .6], head));
    const brow = add(new THREE.CapsuleGeometry(.0042, .026, 4, 8), hair, head); brow.rotation.z = Math.PI / 2 + s * .12; brow.position.set(s * .039, .113, -.105);
  }
  const smile = add(new THREE.TorusGeometry(.022, .0035, 8, 16, 2), dark, head); smile.position.set(0, .032, -.1); smile.rotation.z = Math.PI + .57;
  const cap = add(new THREE.SphereGeometry(.122, 32, 22, 0, Math.PI * 2, 0, Math.PI * .56), hair, head); cap.position.set(0, .083, .012); cap.rotation.x = .42; cap.scale.set(.94, 1.06, 1.04);
  // loose locks, so the outline is not a helmet
  for (let i = 0; i < 34; i++) {
    const a = i * 2.399, t = Math.sqrt((i + .5) / 34) * 1.45, y = Math.cos(t), s = Math.sin(t);
    const p = v(Math.cos(a) * s * .108, .083 + y * .122, Math.sin(a) * s * .114 + .02);
    if (p.z < -.062 && p.y < .15) continue;
    const lock = ball(.033, hair, p, [1, .62, 1.35], head); lock.rotation.set(a, a * 1.7, t);
  }
  const band = add(new THREE.TorusGeometry(.128, .0095, 10, 40, Math.PI), phones, head); band.position.set(0, .075, .008); band.scale.y = 1.13;
  for (const s of [-1, 1]) {
    const cup = add(new THREE.CylinderGeometry(.045, .045, .034, 28), phones, head); cup.rotation.z = Math.PI / 2; cup.position.set(s * .121, .066, .008);
    const pad = add(new THREE.TorusGeometry(.036, .012, 10, 28), dark, head); pad.rotation.y = Math.PI / 2; pad.position.set(s * .104, .066, .008);
    const ring = add(new THREE.TorusGeometry(.027, .003, 8, 28), glow, head); ring.rotation.y = Math.PI / 2; ring.position.set(s * .139, .066, .008); ring.castShadow = false;
  }

  // arms
  const arms = [-1, 1].map((s) => {
    const shoulder = ball(.066, hoodie, v(0, 0, 0)), elbow = ball(.051, hoodie, v(0, 0, 0)), upper = limb(.064, .051, hoodie), fore = limb(.051, .037, hoodie), cuff = ball(.038, hoodieDark, v(0, 0, 0)), palm = ball(.036, skin, v(0, 0, 0), [1, .5, 1.2]);
    const fingers = [0, 1, 2, 3].map(() => add(new THREE.CapsuleGeometry(.0082, .036, 4, 8), skin));
    const thumb = add(new THREE.CapsuleGeometry(.009, .026, 4, 8), skin);
    const S = v(0, 0, 0), E = v(0, 0, 0), H = v(0, 0, 0);
    return (t: number, breath: number) => {
      const busy = Math.sin(t * .37 + s) > -.55 ? 1 : .08;                     // types in bursts, then thinks
      S.set(s * .182, 1.0 + breath, -.005); H.set(s * .1 + Math.sin(t * .9 + s) * .018 * busy, .782, -.415); E.set(s * .262, .79 + breath * .5, -.13);
      shoulder.position.copy(S); elbow.position.copy(E); upper(S, E); fore(E, H); cuff.position.copy(H);
      palm.position.set(H.x, H.y, H.z - .042);
      fingers.forEach((f, i) => { const tap = Math.max(0, Math.sin(t * 17 + i * 2.1 + s * 1.3)) * busy; f.position.set(H.x + (i - 1.5) * .017, H.y + .001 + tap * .011, H.z - .092); f.rotation.x = -Math.PI / 2 - .25 + tap * .3; });
      thumb.position.set(H.x - s * .035, H.y - .004, H.z - .055); thumb.rotation.set(-Math.PI / 2, 0, s * .6);
    };
  });

  const aim = new THREE.Vector3(), rest = v(0, 1.1, -1); let yaw = 0, pitch = -.05;
  return {
    group,
    /** look: where to look, in the room; null for the screen. */
    update(t: number, dt: number, look: THREE.Vector3 | null) {
      const breath = Math.sin(t * 1.5) * .0035;
      torso.scale.set(1.12 + breath * 2, 1, .78 + breath * 2);
      if (look) group.worldToLocal(aim.copy(look)); else aim.copy(rest).setX(Math.sin(t * .4) * .12);
      aim.sub(head.position);
      const k = 1 - Math.exp(-dt * 5);
      yaw += (THREE.MathUtils.clamp(Math.atan2(-aim.x, -aim.z), -1.25, 1.25) - yaw) * k;
      pitch += (THREE.MathUtils.clamp(Math.atan2(aim.y, Math.hypot(aim.x, aim.z)), -.5, .55) - pitch) * k;
      head.rotation.set(pitch, yaw, Math.sin(t * .7) * .02); head.position.y = 1.18 + breath;
      const blink = t % 4.3 < .12 ? .1 : 1.25; for (const e of eyes) e.scale.y = blink;
      for (const arm of arms) arm(t, breath);
    },
  };
}
