// A full room: everybody on one market square. The others come from the benchmark, through the same messages as real players.
import * as THREE from 'three';
export default {
  title: 'Full House',
  setup(w) {
    w.controller.genie = false; w.kit.sky(); w.kit.terrain({ size: 120, hills: 0.6, flat: 30 }); w.kit.grass({ count: 700 }); w.kit.flowers({ count: 120 });
    for (let i = 0; i < 6; i++) { const h = w.kit.house({ color: [0xe07050, 0x70a0d0, 0xf0c060][i % 3] }); h.position.x = Math.cos(i * 1.047) * 24; h.position.z = Math.sin(i * 1.047) * 24; }
    w.kit.scatter('tree', { count: 24, area: { at: [0, 0], radius: 45 }, avoid: [[0, 0, 20]] });
    const fountain = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.8, 0.9, 24), w.kit.toon(0x9aa4b0)); fountain.position.y = 0.45; fountain.castShadow = true; w.addSolid(fountain);
  },
  update(w) { w.hud.text('goal', `${w.players.size + 1} players on the square`, 'top-left'); },
};
