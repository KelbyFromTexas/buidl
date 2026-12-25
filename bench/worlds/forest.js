// A realistic forest: find the five lanterns among the trees.
import * as THREE from 'three';
const LAMPS = [[8, -14], [-16, -30], [14, -46], [-10, -62], [4, -80]];
export default {
  title: 'Lantern Wood',
  setup(w) {
    w.controller.distance = 6; w.controller.genie = false;
    w.art.use('golden'); w.graphics.configure({ preserveArt: true });
    w.kit.terrain({ size: 260, hills: 1, flat: 8, woods: false, color: 0x5d7040, paths: [[[0, 10], [4, -14], [-4, -34], [3, -56], [0, -90]]] });
    const avoid = LAMPS.map(([x, z]) => ({ x, z, r: 2.5 })), way = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => ({ x: [0, 4, 1, -3, -3, 1, 3, 2, 1, 0][i], z: 5 - i * 10, r: 2.6 }));
    w.nature.scatter({ kinds: ['oak', 'birch', 'pine'], area: { x: 0, z: -40, r: 85 }, count: 420, seed: 5, avoid: [...avoid, ...way] });
    w.nature.scatter({ kinds: ['bush', 'fern', 'rock', 'log', 'stump'], area: { x: 0, z: -40, r: 70 }, count: 500, seed: 9, avoid: [...avoid, ...way] });
    w.kit.meadow({ density: 5, reach: 40, color: 0x66803f });
    w.fx.post({ bloom: 0.35, occlusion: 0.6, haze: 0.04 });
    w.shared.found ??= [];
    this.lamps = LAMPS.map(([x, z], i) => {
      const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.35), new THREE.MeshStandardMaterial({ color: 0xffb040, emissive: 0xff9020, emissiveIntensity: 2 }));
      lamp.position.set(x, w.groundAt(x, z) + 1.3, z); w.add(lamp); w.fx.light({ at: [x, lamp.position.y, z], color: 0xffa040, intensity: 12, range: 9 });
      return lamp;
    });
  },
  update(w, dt) {
    this.lamps.forEach((l, i) => { l.rotation.y += dt; if (w.isHost && !w.shared.found.includes(i) && l.position.distanceTo(w.me.pos) < 2.6) w.shared.found = [...w.shared.found, i]; l.visible = !w.shared.found.includes(i); });
    w.hud.text('goal', w.shared.found.length === 5 ? 'All lanterns found!' : `Lanterns ${w.shared.found.length} / 5`, 'top-left');
  },
};
