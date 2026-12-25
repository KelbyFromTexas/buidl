// A stylized platformer: jump from island to island, take the coins, reach the flag.
import * as THREE from 'three';
export const ISLANDS = Array.from({ length: 26 }, (_, i) => [Math.sin(i * 0.8) * 5, Math.sin(i * 0.5) * 1.2 + i * 0.25, -i * 5.2]);
export default {
  title: 'Cloud Hop',
  setup(w) {
    w.controller.genie = false; w.controller.speed = 8; w.controller.jump = 10; w.art.use('storybook');
    w.ground(() => -Infinity); this.coins = []; this.score = 0; this.safe = 0;
    ISLANDS.forEach(([x, y, z], i) => {
      const top = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.3, 0.6, 20), w.art.material(i % 3 ? 'base' : 'secondary')); top.position.set(x, y - 0.3, z); top.castShadow = top.receiveShadow = true; w.addSolid(top);
      const rock = new THREE.Mesh(new THREE.ConeGeometry(2.2, 3, 9), w.art.material('secondary')); rock.rotation.x = Math.PI; rock.position.set(x, y - 2.1, z); rock.castShadow = true; w.scene.add(rock);
      for (let k = 0; k < 5; k++) { const coin = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.09, 10, 20), w.art.material('accent')); const a = k * 1.257; coin.position.set(x + Math.cos(a) * 1.4, y + 0.8, z + Math.sin(a) * 1.4); coin.castShadow = true; w.add(coin); this.coins.push(coin); }
      if (i % 2) { const tree = w.kit.tree({ kind: ['round', 'pine', 'blossom'][i % 3], add: false }); tree.position.set(x + 1.5, y, z - 1.2); tree.scale.setScalar(0.5); w.scene.add(tree); }
    });
    for (let i = 0; i < 40; i++) { const c = new THREE.Mesh(new THREE.IcosahedronGeometry(2 + (i % 4), 1), w.art.material('base')); c.position.set(Math.sin(i * 2.4) * 40, -8 + (i % 7) * 3, -i * 4 + 10); c.scale.y = 0.5; w.scene.add(c); }
    const [x, y, z] = ISLANDS.at(-1); this.flag = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.9, 0.08), w.art.material('goal')); this.flag.position.set(x, y + 3, z); w.add(this.flag);
    w.me.pos.set(ISLANDS[0][0], ISLANDS[0][1] + 0.1, ISLANDS[0][2]);
  },
  update(w, dt) {
    const p = w.me.pos;
    for (const c of this.coins) { if (!c.visible) continue; c.rotation.y += dt * 3; if (c.position.distanceTo(p) < 1.1) { c.visible = false; this.score++; w.fx.impact({ at: c.position.toArray(), color: 0xffd040 }); } }
    ISLANDS.forEach(([x, y, z], i) => { if (Math.hypot(p.x - x, p.z - z) < 2.4 && p.y > y - 0.3) this.safe = i; });
    if (p.y < ISLANDS[this.safe][1] - 9) { const [x, y, z] = ISLANDS[this.safe]; p.set(x, y + 0.2, z); w.me.vel.set(0, 0, 0); }
    w.hud.text('goal', this.safe === ISLANDS.length - 1 ? 'You made it!' : `Coins ${this.score}. Reach the flag`, 'top-left');
  },
};
