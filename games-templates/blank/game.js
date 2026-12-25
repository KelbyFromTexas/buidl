// @buidl-art {"version":1,"style":"Floating twilight adventure arena, faceted violet stone and luminous collectibles.","palette":{"base":"#6b5b95","secondary":"#3b2f5c","accent":"#80ffdb","goal":"#ffd166","danger":"#e76f51"},"forms":"A radial compass inlaid in amethyst stone, geometric blocks, angular crystals and suspended basalt.","lighting":"Purple-to-peach sunset, soft blue fill, warm directional sunlight and distant fog.","motion":"Hovering and rotating crystals and star; readable platform traversal.","effects":"Gold halo, beam and brief collectible burst; bright cyan decorative crystal lights.","audio":"Distinct coin sound on claim; no repetitive ambient noise.","hud":"Concise top objective and top-left score list; preserve clear camera view."}
import * as THREE from 'three';

const ARENA = 22;
let star, beam, halo;
let grabbed = 0; // number of the last star this player claimed

const mat = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...extra });

function mesh(world, geometry, material, x, y, z) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  world.add(m);
  return m;
}

// The observatory dial is one mesh, not dozens of overlaid decals. Subtle
// facet changes separate the stone courses; the gold star remains the focal point.
function observatory(world) {
  const p = [], c = [], palette = [0x645781, 0x756389, 0x685c83, 0x796990].map(n => new THREE.Color(n));
  const brass = new THREE.Color(0xcaac91);
  const point = (a,r) => [Math.sin(a)*r, 0.012, Math.cos(a)*r];
  function tri(a,b,d,tint) {
    p.push(...a,...b,...d);
    for (let k=0;k<3;k++) c.push(tint.r,tint.g,tint.b);
  }
  const bands = [0,5,11,17,21.8];
  for (let j=0;j<4;j++) for (let i=0;i<48;i++) {
    const a=i*Math.PI/24, b=(i+1)*Math.PI/24, lo=bands[j], hi=bands[j+1];
    const tint=palette[(i*5+Math.floor(i/3)+j*3)%4];
    if (lo) tri(point(a,lo),point(a,hi),point(b,lo),tint);
    tri(point(b,lo),point(a,hi),point(b,hi),tint);
  }
  for (let i=0;i<16;i++) {
    const a=i*Math.PI/8, r=i%4===0 ? 12.8 : 15.6;
    const face=[point(a-0.012,16.94),point(a+0.012,16.94),point(a,r)];
    for (const v of face) v[1]=0.023;
    tri(face[0],face[1],face[2],brass);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(c,3)); g.computeVertexNormals();
  const dial=mesh(world,g,mat(0xffffff,{vertexColors:true}),0,0,0);
  dial.name='Observatory dial'; dial.userData.scenery=true; dial.castShadow=false;
}

// Where stars can appear: [x, height, z]. The high ones need some climbing.
const SPOTS = [[0, 1.2, 0], [-8, 3.2, -6], [9, 4.7, -5], [12, 1.2, 9], [-11, 1.2, 8], [0, 6.2, -13], [-15, 1.2, -2], [6, 1.2, 14]];

// touch screens have little room: shorter names, but full ones where two would read the same
function shortNames(rows) {
  const cut = (s, n) => { const c = Array.from(s); return c.length > n + 1 ? c.slice(0, n).join('') + '…' : s; };
  const short = rows.map(({ name }) => {
    const [, word, num] = name.match(/^(\S+)\s(?:.*\s)?(\d{1,6})$/) ?? [];
    return num ? `${cut(word, 10 - num.length)} ${num}` : cut(name, 9);
  });
  rows.forEach((r, i) => { if (short.indexOf(short[i]) === short.lastIndexOf(short[i])) r.name = short[i]; });
}

export default {
  title: 'Empty Arena',

  setup(world) {
    const { scene, me, rand } = world;
    world.sky(0x2a1b5c, 0xff9a76);
    scene.fog = new THREE.Fog(0xff9a76, 45, 130);
    scene.add(new THREE.HemisphereLight(0xc9d6ff, 0x5a3d52, 1.5));
    const sun = new THREE.DirectionalLight(0xffd9a8, 2.4);
    sun.position.set(-18, 24, 12);
    sun.castShadow = true;
    sun.userData.graphicsShadow = true;
    const shadowSize = world.graphics.tier === 'balanced' ? 1024 : 2048;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, far: 90 });
    scene.add(sun);

    // a floating island: walk off the edge and you respawn
    world.ground((x, z) => (Math.hypot(x, z) <= ARENA ? 0 : -Infinity));
    mesh(world, new THREE.CylinderGeometry(ARENA, ARENA - 1.5, 1.6, 48), mat(0x6b5b95), 0, -0.8, 0);
    mesh(world, new THREE.ConeGeometry(ARENA - 1.5, 14, 24), mat(0x3b2f5c), 0, -8.6, 0).rotation.x = Math.PI;
    observatory(world);
    for (let i = 0; i < 3; i++) {
      const ring = mesh(world, new THREE.RingGeometry(5 + i * 6, 5.35 + i * 6, 64), mat(0xffc9a3, { side: THREE.DoubleSide }), 0, 0.02 + i * 0.002, 0);
      ring.rotation.x = -Math.PI / 2;
      ring.castShadow = false;
    }

    // crates to climb
    const crate = (x, y, z, size, color) => world.addSolid(mesh(world, new THREE.BoxGeometry(size, size, size), mat(color), x, y + size / 2, z));
    crate(-5.6, 0, -6, 1.2, 0xf4a259);
    crate(-8, 0, -6, 2.2, 0xe76f51);
    crate(5.5, 0, -5, 1.2, 0x8ecae6);
    crate(7.2, 0, -5, 2.4, 0x219ebc);
    crate(9.4, 1.2, -5, 2.4, 0x8ecae6);
    // steps up to a high ledge
    for (let i = 0; i < 5; i++) {
      world.addSolid(mesh(world, new THREE.BoxGeometry(2.2, 0.8 + i * 0.9, 2.2), mat(i % 2 ? 0xb388ff : 0x9d6bff), -6.6 + i * 2.2, (0.8 + i * 0.9) / 2, -13));
    }

    // standing stones and crystals round the rim
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.2;
      const h = 2 + rand() * 4;
      const x = Math.cos(a) * (ARENA - 1.6), z = Math.sin(a) * (ARENA - 1.6);
      world.addSolid(mesh(world, new THREE.BoxGeometry(1.4, h, 1.4), mat(0x54487f), x, h / 2, z));
      mesh(world, new THREE.OctahedronGeometry(0.55), mat(0x80ffdb, { emissive: 0x2ec4b6, emissiveIntensity: 1.2 }), x, h + 0.8, z);
    }
    // Suspended basalt uses identical seeded transforms to the original rocks,
    // but all 24 share one draw, with mineral bands cut into the same geometry.
    const shardGeo = new THREE.DodecahedronGeometry(1,1);
    const v = shardGeo.attributes.position, colors = [], tint = new THREE.Color();
    for (let i=0;i<v.count;i+=3) {
      const h=(v.getY(i)+v.getY(i+1)+v.getY(i+2))/3;
      tint.setHex(h > 0.58 ? 0x9589aa : h > 0.42 ? 0xbaa2a1 : h > 0.08 ? 0x756289 : 0x4a3b6b);
      for (let k=0;k<3;k++) colors.push(tint.r,tint.g,tint.b);
    }
    shardGeo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    const rocks=new THREE.InstancedMesh(shardGeo,mat(0xffffff,{vertexColors:true}),24), at=new THREE.Object3D();
    for (let i=0;i<rocks.count;i++) {
      const a=rand()*Math.PI*2,d=36+rand()*45,r=1+rand()*3;
      at.position.set(Math.cos(a)*d,rand()*24-10,Math.sin(a)*d);
      at.rotation.set(rand()*3,rand()*3,0); at.scale.setScalar(r); at.updateMatrix();
      rocks.setMatrixAt(i,at.matrix);
    }
    rocks.name='Suspended basalt'; rocks.userData.scenery=true; world.add(rocks);

    star = mesh(world, new THREE.OctahedronGeometry(0.6), mat(0xffd166, { emissive: 0xffa200, emissiveIntensity: 1.4 }), 0, 1.2, 0);
    halo = mesh(world, new THREE.TorusGeometry(0.95, 0.06, 8, 32), mat(0xfff1c1, { emissive: 0xffd166 }), 0, 1.2, 0);
    beam = mesh(world, new THREE.CylinderGeometry(0.25, 0.25, 40, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }), 0, 20, 0);
    beam.castShadow = halo.castShadow = false;

    const a = Math.random() * Math.PI * 2; // not world.rand: players should not spawn inside each other
    me.pos.set(Math.sin(a) * 2, 0, 9 + Math.cos(a) * 2);
    world.controller.mode = 'third';
    world.controller.action = false; // no action button on touch screens

    // only the host changes the score and moves the star
    world.on('grab', (data, from) => {
      const s = world.shared;
      if (!world.isHost || !s.star || data?.n !== s.star.n) return;
      s.scores[from] = (s.scores[from] ?? 0) + 1;
      s.star = { n: s.star.n + 1, spot: (s.star.spot + 1 + Math.floor(Math.random() * (SPOTS.length - 1))) % SPOTS.length };
      world.send('cheer', { id: from });
    });
    world.on('cheer', (data) => {
      const name = data.id === world.me.id ? 'You' : world.players.get(data.id)?.name ?? 'Someone';
      world.hud.toast(`${name} got the star!`);
      world.sound('coin');
      world.burst(star.position, { color: 0xffd166, count: 40 });
    });
  },

  update(world) {
    const { shared, me, time, hud } = world;
    if (world.isHost && !shared.star) {
      shared.star = { n: 1, spot: 0 };
      shared.scores ??= {};
    }
    star.visible = halo.visible = beam.visible = !!shared.star;
    if (!shared.star) return;

    const [x, y, z] = SPOTS[shared.star.spot] ?? SPOTS[0];
    star.position.set(x, y + Math.sin(time * 3) * 0.15, z);
    star.rotation.y = time * 2;
    halo.position.copy(star.position);
    halo.rotation.set(Math.PI / 2 + Math.sin(time) * 0.4, time, 0);
    beam.position.set(x, y + 20, z);

    if (!world.spectating && grabbed !== shared.star.n && Math.hypot(me.pos.x - x, me.pos.y + 1 - y, me.pos.z - z) < 1.5) {
      grabbed = shared.star.n;
      world.send('grab', { n: shared.star.n });
    }

    // someone who only watches is not in the race
    const rows = [...(world.spectating ? [] : [me]), ...world.players.values()]
      .map((p) => ({ name: p === me ? 'You' : p.name, score: shared.scores?.[p.id] ?? 0 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
    if (world.input.touch) shortNames(rows);
    if (rows.length) hud.text('score', rows.map((r) => `★ ${r.score}  ${r.name}`).join('\n'), 'top-left');
    else hud.clear('score');
    // an upright phone keeps the top clear for friends' names
    const low = world.input.touch && world.players.size && world.camera.aspect < 0.7;
    hud.text('goal', 'Race to the star', low ? 'bottom' : 'top');
  },
};
