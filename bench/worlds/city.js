// A town at dusk: twenty buildings one can enter, streets, lamps and parked cars. Bring the parcel to the red door.
import * as THREE from 'three';
const STEP = 26, STYLES = ['office', 'townhouse', 'warehouse', 'townhouse', 'office'];
export default {
  title: 'Night Post',
  setup(w) {
    w.controller.distance = 7; w.controller.speed = 9; w.controller.genie = false;
    w.art.use('neon'); w.graphics.configure({ preserveArt: true }); w.ground(() => 0);
    const flat = (width, depth, x, z, kind, y = 0) => { const m = new THREE.Mesh(w.surfaces.meterUV(new THREE.PlaneGeometry(width, depth)), w.surfaces.material(kind)); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true; w.scene.add(m); };
    flat(240, 240, 0, -40, 'asphalt');
    for (let i = 0; i < 20; i++) {
      const x = ((i % 4) - 1.5) * STEP, z = -Math.floor(i / 4) * STEP + 6; flat(17, 17, x, z, 'cobblestone', 0.02);
      w.building.build({ style: STYLES[(i * 3) % 5], at: [x, z], turn: i % 4, floors: 1 + (i * 7) % 4, seed: i + 1, size: [11, 10] });
    }
    for (let i = 0; i < 24; i++) {
      const x = i % 2 ? 3.6 : -3.6, z = 14 - Math.floor(i / 2) * 11, pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 4.2), w.surfaces.material('paintedSteel')); pole.position.set(x, 2.1, z); pole.castShadow = true; w.scene.add(pole);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), new THREE.MeshStandardMaterial({ color: 0xffe0a0, emissive: 0xffc060, emissiveIntensity: 3 })); bulb.position.set(x, 4.3, z); w.scene.add(bulb);
      w.fx.light({ at: [x, 4.1, z], color: 0xffc070, intensity: 25, range: 13 });
    }
    for (let i = 0; i < 8; i++) w.vehicle('car' + i, { kind: 'car', at: [i % 2 ? 2.4 : -2.4, 8 - i * 13], rot: 0, color: [0xc03030, 0x3060c0, 0xe0c040, 0x40a070][i % 4] });
    w.fx.post({ bloom: 0.5, reflect: 0.5, occlusion: 0.5 });
    this.door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.6, 0.2), w.art.material('goal')); this.door.position.set(0, 1.3, -112); w.add(this.door);
  },
  update(w) { w.hud.text('goal', Math.hypot(w.me.pos.x, w.me.pos.z + 112) < 3 ? 'Delivered!' : 'Bring the parcel to the glowing door at the end of the street', 'top-left'); },
};
