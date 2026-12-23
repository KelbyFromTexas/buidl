// @buidl-art {"version":1,"style":"Dramatic fantasy arena with a huge faceted rock guardian and glowing chest core.","palette":{"base":"#5a4a6e","secondary":"#140c33","accent":"#80ffdb","goal":"#ff7a45","danger":"#ff3b30"},"forms":"Angular stone guardian, broken cylindrical pillars and faceted mountain silhouette.","lighting":"Twilight purple/pink sky, warm sun, blue rim and fiery core emissive.","motion":"Heavy telegraphed attacks, readable wind-up and openings, grounded impact.","effects":"Red warning rings, fiery meteors, amber expanding shockwave, cyan environmental crystals.","audio":"Hit, coin, jump and boom cues tied to impact or reward; win/lose feedback.","hud":"Top boss HP and tip, bottom player HP, top-left team stats; center only major outcomes."}
import * as THREE from 'three';

// ---------------------------------------------------------------- tuning
const ARENA = 30;
const BOSS_RADIUS = 3.8;                      // players cannot walk closer than this
const HP_BASE = 1800, HP_PER_PLAYER = 1200;
const CORE_DAMAGE = 30, BODY_DAMAGE = 4;
const FIRE_EVERY = 0.28;
const AIM_ASSIST = 0.15;                      // radians
const DUR = { idle: 1.2, slam: 2.4, rain: 2.6, stomp: 2.8, open: 3.8 };
const IMPACT = { slam: 1.6, rain: 1.6, stomp: 1.2 };
const SLAM_RADIUS = 4.5, METEOR_RADIUS = 2.8, WAVE_SPEED = 17;

// ---------------------------------------------------------------- local state (one per player)
let boss, core, plates, head, fists, eyesMat, coreMat, coreLight;
let marks, meteors, wave;
let bolts = [];
let clock = { n: -1, t: 0, hit: false, waveHit: false };
let cooldown = 0, lastPhase = '', downFor = 0, safeFor = 0, seenOpen = 0;

const v = new THREE.Vector3();
const corePos = new THREE.Vector3();

const stone = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, flatShading: true, ...extra });

function part(parent, geometry, material, x, y, z) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}

function rock(parent, material, r, x, y, z, sx = 1, sy = 1, sz = 1) {
  const m = part(parent, new THREE.DodecahedronGeometry(r), material, x, y, z);
  m.scale.set(sx, sy, sz);
  m.rotation.set(x * 0.7, y * 0.3, z);
  return m;
}

function buildScene(world) {
  const { scene, rand } = world;
  world.sky(0x140c33, 0xd96a6a);
  scene.fog = new THREE.Fog(0xa4506a, 50, 150);
  scene.add(new THREE.HemisphereLight(0xaab4ff, 0x4a2a3a, 1.4));
  const sun = new THREE.DirectionalLight(0xffc49a, 2.6);
  sun.position.set(16, 30, 22);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -36, right: 36, top: 36, bottom: -36, far: 100 });
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x8fb4ff, 1.1);
  rim.position.set(-24, 12, 10);
  scene.add(rim);

  const floor = part(scene, new THREE.CylinderGeometry(ARENA + 1, ARENA - 2, 2, 56), stone(0x5a4a6e), 0, -1, 0);
  floor.castShadow = false;
  for (const [r0, r1, color] of [[6, 6.5, 0xff9e6d], [15, 15.3, 0x8d79b8], [24, 24.6, 0x8d79b8]]) {
    const ring = part(scene, new THREE.RingGeometry(r0, r1, 72), stone(color, { side: THREE.DoubleSide }), 0, 0.02, 0);
    ring.rotation.x = -Math.PI / 2;
    ring.castShadow = false;
  }
  // scattered flagstones
  for (let i = 0; i < 70; i++) {
    const a = rand() * Math.PI * 2, d = 5 + rand() * 23;
    const s = part(scene, new THREE.CylinderGeometry(0.5 + rand() * 1.2, 0.6 + rand() * 1.2, 0.06, 6), stone(rand() < 0.5 ? 0x695880 : 0x4d3f62), Math.cos(a) * d, 0.02 + rand() * 0.01, Math.sin(a) * d);
    s.rotation.y = rand() * 3;
    s.castShadow = false;
  }
  // broken pillars with braziers
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + 0.11;
    const h = 3 + rand() * 6;
    const x = Math.cos(a) * (ARENA - 1), z = Math.sin(a) * (ARENA - 1);
    world.addSolid(part(scene, new THREE.CylinderGeometry(0.9, 1.15, h, 7), stone(0x77668f), x, h / 2, z));
    part(scene, new THREE.BoxGeometry(2.3, 0.5, 2.3), stone(0x665679), x, 0.25, z);
    if (i % 2 === 0) part(scene, new THREE.OctahedronGeometry(0.55), stone(0x80ffdb, { emissive: 0x2ec4b6, emissiveIntensity: 1.6 }), x, h + 0.8, z);
  }
  // mountains beyond the arena
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rand() * 0.2, d = 70 + rand() * 30, h = 14 + rand() * 26;
    const m = part(scene, new THREE.ConeGeometry(10 + rand() * 12, h, 5), stone(0x2c1f47), Math.cos(a) * d, h / 2 - 8, Math.sin(a) * d);
    m.castShadow = m.receiveShadow = false;
  }
}

function buildBoss(world) {
  boss = new THREE.Group();
  world.add(boss);
  const rockMat = stone(0xb6aac2), darkMat = stone(0x7b6e8e), mossMat = stone(0x7fb56f);
  eyesMat = new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0xffb000, emissiveIntensity: 2.5 });
  coreMat = new THREE.MeshStandardMaterial({ color: 0xff7a45, emissive: 0xff4d1c, emissiveIntensity: 1, roughness: 0.3 });

  for (const s of [-1, 1]) {
    rock(boss, darkMat, 1.3, s * 1.6, 0.8, 0, 1.2, 0.9, 1.4);   // foot
    rock(boss, rockMat, 1.0, s * 1.5, 2.4, 0, 1, 1.5, 1);       // shin
    rock(boss, darkMat, 0.8, s * 1.3, 3.8, 0);                  // knee
    rock(boss, rockMat, 1.6, s * 3.1, 8.2, 0, 1.2, 1, 1.1);     // shoulder
    rock(boss, mossMat, 1.0, s * 3.2, 9.4, 0.1, 1.3, 0.45, 1.2);
  }
  rock(boss, rockMat, 1.8, 0, 4.5, 0, 1.2, 0.9, 1);             // hips
  rock(boss, rockMat, 2.7, 0, 6.8, 0.2, 1.15, 1.05, 0.9);       // chest
  rock(boss, mossMat, 1.6, 0, 8.6, 0.8, 1.6, 0.5, 1);

  head = new THREE.Group();
  head.position.set(0, 9.8, -0.6);
  boss.add(head);
  rock(head, rockMat, 1.25, 0, 0, 0, 1.1, 0.95, 1);
  part(head, new THREE.BoxGeometry(2.1, 0.35, 0.5), darkMat, 0, 0.45, -1.0);
  for (const s of [-1, 1]) {
    part(head, new THREE.SphereGeometry(0.24, 12, 8), eyesMat, s * 0.45, 0.05, -1.12);
    const horn = part(head, new THREE.ConeGeometry(0.35, 1.6, 6), darkMat, s * 1.15, 0.8, 0);
    horn.rotation.z = -s * 0.7;
  }

  core = part(boss, new THREE.IcosahedronGeometry(1.0, 1), coreMat, 0, 6.7, -2.45);
  coreLight = new THREE.PointLight(0xff5a20, 8, 22, 1.6);
  coreLight.position.set(0, 6.7, -4);
  boss.add(coreLight);
  plates = [-1, 1].map((s) => {
    const p = part(boss, new THREE.CylinderGeometry(1.25, 1.25, 0.5, 6, 1, false, s > 0 ? 0 : Math.PI, Math.PI), darkMat, s * 0.08, 6.7, -3.35);
    p.rotation.x = Math.PI / 2;
    p.userData.side = s;
    return p;
  });

  // fists float free of the body, so they can strike anywhere
  fists = [-1, 1].map((s) => {
    const g = new THREE.Group();
    rock(g, rockMat, 1.5, 0, 0, 0, 1, 0.9, 1.1);
    rock(g, darkMat, 0.6, s * 0.3, 0.2, -1.4);
    rock(g, darkMat, 0.6, -s * 0.5, -0.1, -1.4);
    g.userData.side = s;
    g.position.set(s * 4.8, 4.5, 0);
    world.add(g);
    return g;
  });
}

function buildEffects(world) {
  const disc = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
  marks = Array.from({ length: 12 }, () => {
    const g = new THREE.Group();
    const edge = part(g, new THREE.RingGeometry(0.9, 1, 40), disc(0xff3b30, 0.95), 0, 0, 0);
    const fill = part(g, new THREE.CircleGeometry(1, 40), disc(0xff3b30, 0.3), 0, 0.01, 0);
    edge.rotation.x = fill.rotation.x = -Math.PI / 2;
    edge.castShadow = fill.castShadow = false;
    edge.receiveShadow = fill.receiveShadow = false;
    g.userData.fill = fill;
    g.position.y = 0.08;
    g.visible = false;
    world.add(g);
    return g;
  });
  meteors = marks.map(() => {
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.9), stone(0xffa264, { emissive: 0xff4d00, emissiveIntensity: 1.3 }));
    m.visible = false;
    world.add(m);
    return m;
  });
  wave = new THREE.Mesh(new THREE.TorusGeometry(1, 0.22, 8, 96), new THREE.MeshBasicMaterial({ color: 0xffb347, toneMapped: false }));
  wave.rotation.x = Math.PI / 2;
  wave.visible = false;
  world.add(wave);
}

// ---------------------------------------------------------------- host: runs the fight
function everyone(world) {
  return [world.me, ...world.players.values()];
}

function startFight(world) {
  const s = world.shared;
  const count = everyone(world).length;
  Object.assign(s, { phase: 'fight', count, max: HP_BASE + HP_PER_PLAYER * (count - 1), score: {}, yaw: s.yaw ?? Math.PI, turn: 0 });
  s.hp = s.max;
  s.atk = { n: (s.atk?.n ?? 0) + 1, type: 'idle', t: -2, spots: [] };
}

function nextAttack(world) {
  const s = world.shared;
  const alive = everyone(world).filter((p) => !p.data.down);
  const target = alive[Math.floor(Math.random() * alive.length)] ?? world.me;
  const angry = s.hp < s.max * 0.4;
  let type = 'idle';
  if (s.atk.type === 'slam' || s.atk.type === 'stomp') type = 'open';
  else if (s.atk.type === 'idle') type = ['slam', 'rain', 'stomp'][s.turn++ % 3];
  const atk = { n: s.atk.n + 1, type, t: 0, target: target.id, spots: [] };
  const clampRing = (x, z, lo, hi) => {
    const d = Math.hypot(x, z) || 1, k = Math.max(lo, Math.min(hi, d)) / d;
    return [Math.round(x * k * 10) / 10, Math.round(z * k * 10) / 10];
  };
  if (type === 'slam') atk.spots = [clampRing(target.pos.x, target.pos.z, 5, 14)];
  if (type === 'rain') {
    for (const p of alive.slice(0, 6)) atk.spots.push(clampRing(p.pos.x, p.pos.z, 4, ARENA - 2));
    while (atk.spots.length < (angry ? 10 : 6)) {
      const a = Math.random() * Math.PI * 2, d = 6 + Math.random() * 18;
      atk.spots.push(clampRing(Math.cos(a) * d, Math.sin(a) * d, 4, ARENA - 2));
    }
  }
  s.atk = atk;
}

function runHost(world, dt) {
  const s = world.shared;
  if (!s.phase) startFight(world);
  if (s.phase !== 'fight') {
    s.wait -= dt;
    if (s.wait <= 0) startFight(world);
    return;
  }
  // more friends joined: make the giant tougher
  const count = everyone(world).length;
  if (count > s.count) {
    const extra = (count - s.count) * HP_PER_PLAYER;
    s.count = count;
    s.max += extra;
    s.hp += extra;
  }
  const speed = s.hp < s.max * 0.4 ? 1.25 : 1;
  s.atk.t += dt * speed;
  const target = everyone(world).find((p) => p.id === s.atk.target) ?? world.me;
  if (s.atk.type === 'idle' || (s.atk.type === 'slam' && s.atk.t < 1)) {
    const want = Math.atan2(-target.pos.x, -target.pos.z);
    const diff = Math.atan2(Math.sin(want - s.yaw), Math.cos(want - s.yaw));
    s.yaw += diff * Math.min(1, dt * 4);
  }
  if (s.atk.t >= DUR[s.atk.type]) nextAttack(world);
  if (s.hp <= 0) {
    s.hp = 0;
    s.phase = 'win';
    s.wait = 10;
    s.atk = { n: s.atk.n + 1, type: 'idle', t: 0, spots: [] };
  } else if (everyone(world).every((p) => p.data.down)) {
    s.phase = 'lose';
    s.wait = 6;
    s.atk = { n: s.atk.n + 1, type: 'idle', t: 0, spots: [] };
  }
}

// ---------------------------------------------------------------- every player
function hurt(world, damage, fromX, fromZ) {
  const { me } = world;
  if (me.data.down || safeFor > 0) return;
  me.data.hp = Math.max(0, me.data.hp - damage);
  const dx = me.pos.x - fromX, dz = me.pos.z - fromZ, d = Math.hypot(dx, dz) || 1;
  me.vel.x += (dx / d) * 16;
  me.vel.z += (dz / d) * 16;
  me.vel.y = 7;
  me.onGround = false;
  safeFor = 0.8;
  world.sound('hit');
  world.shake(0.6);
  world.burst(v.copy(me.pos).setY(me.pos.y + 1), { color: 0xff4d6d, count: 18 });
  if (me.data.hp === 0) {
    me.data.down = true;
    downFor = 7;
  }
}

function heal(world, hp = 100) {
  world.me.data.hp = hp;
  world.me.data.down = false;
  safeFor = 2;
}

function fire(world) {
  const { me, camera } = world;
  const dir = world.aimDir();
  const from = new THREE.Vector3(me.pos.x, me.pos.y + 1.4, me.pos.z);
  // where the crosshair points, with a little help when it is near the core
  const toCore = v.copy(corePos).sub(camera.position);
  const target = toCore.angleTo(dir) < AIM_ASSIST
    ? corePos.clone()
    : camera.position.clone().addScaledVector(dir, Math.max(8, toCore.dot(dir)));
  const vel = target.sub(from).normalize().multiplyScalar(60);
  addBolt(world, from, vel, true);
  world.sound('jump');
  const r = (n) => Math.round(n * 10) / 10;
  if (world.players.size) world.send('shot', { p: from.toArray().map(r), v: vel.toArray().map(r) });
}

function addBolt(world, from, vel, mine) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: mine ? 0x9ff6ff : 0xffe08a, toneMapped: false }));
  mesh.position.copy(from);
  mesh.scale.z = 4;
  mesh.lookAt(v.copy(from).add(vel));
  world.add(mesh);
  bolts.push({ mesh, vel: vel.clone(), life: 1.4, mine });
}

const BODY = [[0, 6.8, 0, 2.9], [0, 9.8, -0.6, 1.3], [0, 4.4, 0, 2], [3.1, 8.2, 0, 1.7], [-3.1, 8.2, 0, 1.7], [1.5, 2.2, 0, 1.3], [-1.5, 2.2, 0, 1.3]];

function updateBolts(world, dt, open) {
  const cos = Math.cos(boss.rotation.y), sin = Math.sin(boss.rotation.y);
  bolts = bolts.filter((b) => {
    b.life -= dt;
    // small sub-steps so a fast bolt cannot skip over the core
    for (let i = 0; i < 4; i++) {
      b.mesh.position.addScaledVector(b.vel, dt / 4);
      const p = b.mesh.position;
      let hit = null;
      if (open && p.distanceTo(corePos) < 1.35) hit = 'core';
      else {
        for (const [x, y, z, r] of BODY) {
          const wx = x * cos + z * sin, wz = -x * sin + z * cos;
          if (Math.hypot(p.x - wx, p.y - y - boss.position.y, p.z - wz) < r) { hit = 'body'; break; }
        }
      }
      if (hit || p.y < 0) {
        const isCore = hit === 'core';
        world.burst(p, { color: isCore ? 0xffd166 : 0xbdb3cc, count: isCore ? 22 : 6, speed: isCore ? 11 : 5 });
        if (b.mine && hit) {
          world.send('hit', { core: isCore }, world.hostId ?? undefined);
          if (isCore) world.sound('coin');
        }
        world.remove(b.mesh);
        return false;
      }
    }
    if (b.life > 0) return true;
    world.remove(b.mesh);
    return false;
  });
}

function animateBoss(world, dt, open) {
  const s = world.shared, t = clock.t, type = s.atk?.type ?? 'idle';
  const k = 1 - Math.exp(-dt * 8);
  const fallen = s.phase === 'win';
  boss.rotation.y += Math.atan2(Math.sin((s.yaw ?? Math.PI) - boss.rotation.y), Math.cos((s.yaw ?? Math.PI) - boss.rotation.y)) * k;
  boss.position.y += ((fallen ? -9 : Math.sin(world.time * 1.4) * 0.15) - boss.position.y) * (fallen ? dt * 0.4 : k);
  boss.rotation.x += ((fallen ? 0.5 : type === 'open' ? -0.12 : 0) - boss.rotation.x) * k * 0.5;
  head.rotation.x = type === 'open' ? -0.35 : Math.sin(world.time * 0.9) * 0.05;

  const gap = open ? 1.55 : 0;
  for (const p of plates) p.position.x += (p.userData.side * (0.08 + gap) - p.position.x) * k;
  const angry = s.hp < s.max * 0.4;
  eyesMat.color.set(angry ? 0xff3b30 : 0xffd166);
  eyesMat.emissive.set(angry ? 0xff1a00 : 0xffb000);
  coreMat.emissiveIntensity = open ? 2.2 + Math.sin(world.time * 14) * 0.8 : 0.5;
  core.scale.setScalar(open ? 1.1 + Math.sin(world.time * 14) * 0.08 : 0.95);
  coreLight.intensity = open ? 60 : 8;
  boss.updateMatrixWorld(true);
  core.getWorldPosition(corePos);

  const cos = Math.cos(boss.rotation.y), sin = Math.sin(boss.rotation.y);
  for (const fist of fists) {
    const side = fist.userData.side;
    let x = side * 4.8, y = 4.6 + Math.sin(world.time * 1.8 + side) * 0.3, z = -0.8;
    let rate = 6;
    const wx = () => x * cos + z * sin, wz = () => -x * sin + z * cos;
    let tx = wx(), ty = y + boss.position.y, tz = wz();
    if (type === 'slam' && side === 1 && s.atk.spots[0]) {
      const [sx, sz] = s.atk.spots[0];
      if (t < IMPACT.slam - 0.18) { tx = sx; ty = 10; tz = sz; rate = 5; }
      else { tx = sx; ty = 1.2; tz = sz; rate = 28; }
    } else if (type === 'stomp') {
      y = t < IMPACT.stomp ? 10 : 1.2;
      ty = y;
      rate = t < IMPACT.stomp ? 5 : 26;
    } else if (type === 'rain') ty = 11;
    else if (type === 'open') ty = 1.6;
    if (fallen) ty = 0.8;
    fist.position.lerp(v.set(tx, ty, tz), 1 - Math.exp(-dt * rate));
    fist.rotation.y = boss.rotation.y;
  }
}

/** Telegraphs, meteors and the shockwave, plus the damage they do to this player. */
function runAttack(world, dt) {
  const s = world.shared, { me } = world;
  const atk = s.atk;
  if (clock.n !== atk.n) {
    // arriving mid-attack: do not apply hits that already landed
    clock = { n: atk.n, t: atk.t, hit: atk.t > (IMPACT[atk.type] ?? 99) + 0.2 };
  } else {
    clock.t += dt * (s.hp < s.max * 0.4 ? 1.25 : 1);
    if (Math.abs(clock.t - atk.t) > 0.35) clock.t = atk.t;
  }
  const t = clock.t, impact = IMPACT[atk.type];
  const radius = atk.type === 'slam' ? SLAM_RADIUS : METEOR_RADIUS;

  marks.forEach((mark, i) => {
    const spot = (atk.type === 'slam' || atk.type === 'rain') && t < impact ? atk.spots[i] : null;
    mark.visible = !!spot;
    const meteor = meteors[i];
    meteor.visible = !!spot && atk.type === 'rain' && t > impact - 0.7;
    if (!spot) return;
    mark.position.set(spot[0], 0.08 + i * 0.003, spot[1]);
    mark.scale.set(radius, 1, radius);
    mark.userData.fill.scale.setScalar(Math.max(0.05, t / impact));
    if (meteor.visible) {
      meteor.position.set(spot[0], (impact - t) * 40 + 0.5, spot[1]);
      meteor.rotation.set(t * 9, t * 7, 0);
    }
  });

  if (impact && !clock.hit && t >= impact) {
    clock.hit = true;
    world.sound('boom');
    world.shake(atk.type === 'rain' ? 0.45 : 0.8);
    if (atk.type === 'stomp') world.burst(v.set(0, 0.3, 0), { color: 0xffb347, count: 60, speed: 14 });
    for (const [x, z] of atk.spots) {
      world.burst(v.set(x, 0.4, z), { color: atk.type === 'rain' ? 0xff7b39 : 0xcbbfdc, count: 26, speed: 10, size: 0.3 });
      if (Math.hypot(me.pos.x - x, me.pos.z - z) < radius && me.pos.y < 3) hurt(world, atk.type === 'slam' ? 34 : 24, x, z);
    }
  }

  const reach = atk.type === 'stomp' && t >= impact ? BOSS_RADIUS + (t - impact) * WAVE_SPEED : 0;
  wave.visible = reach > 0 && reach < ARENA;
  if (wave.visible) {
    wave.position.set(0, 0.25, 0);
    wave.scale.set(reach, reach, 1.6);
    const d = Math.hypot(me.pos.x, me.pos.z);
    if (Math.abs(d - reach) < 0.8 && me.pos.y < 0.7) hurt(world, 22, 0, 0);
  }
}

function drawHud(world, open) {
  const s = world.shared, { me, hud } = world;
  const percent = Math.ceil((s.hp / s.max) * 100);
  hud.bar('boss', s.hp / s.max, `THE COLOSSUS  ${percent}%`, 'top');
  hud.bar('hp', me.data.hp / 100, `HP ${me.data.hp}`, 'bottom');
  if (s.phase === 'fight') {
    hud.text('tip', open ? 'CORE EXPOSED! SHOOT THE CHEST' : s.atk.type === 'stomp' ? 'Jump the shockwave!' : 'Stay out of the red circles', 'top');
  } else hud.clear('tip');

  const board = everyone(world)
    .map((p) => ({ name: p === me ? 'You' : p.name, hp: p.data.down ? 'DOWN' : p.data.hp ?? 100, score: s.score?.[p.id] ?? 0 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
  if (world.players.size) hud.text('board', board.map((r) => `${r.name}  ${r.score}  (${r.hp})`).join('\n'), 'top-left');
  else hud.clear('board');

  if (s.phase === 'win') hud.text('big', `THE COLOSSUS FALLS\nNext one rises in ${Math.ceil(s.wait)}`, 'center');
  else if (s.phase === 'lose') hud.text('big', `WIPED OUT\nTry again in ${Math.ceil(s.wait)}`, 'center');
  else if (me.data.down) hud.text('big', `You are down (${Math.ceil(downFor)})\nA friend can touch you to help`, 'center');
  else hud.clear('big');
}

export default {
  title: 'Colossus',

  setup(world) {
    bolts = [];
    clock = { n: -1, t: 0, hit: false };
    lastPhase = '';
    seenOpen = 0;
    buildScene(world);
    buildBoss(world);
    buildEffects(world);

    const { me, controller } = world;
    const side = Math.random() * 10 - 5;
    me.pos.set(side, 0, 18);
    me.yaw = Math.atan2(side, 18);
    me.pitch = 0.17;
    heal(world);
    Object.assign(controller, { mode: 'third', speed: 9, jump: 9.5, gravity: 24, distance: 8, shoulder: 1.1, crosshair: true, actionLabel: 'FIRE' });
    world.hud.toast('Shoot its core. Jump the shockwave.');

    world.on('hit', (data, from) => {
      const s = world.shared;
      if (!world.isHost || s.phase !== 'fight') return;
      const damage = data?.core && s.atk.type === 'open' ? CORE_DAMAGE : BODY_DAMAGE;
      s.hp -= damage;
      s.score[from] = (s.score[from] ?? 0) + damage;
    });
    world.on('shot', (data, from) => {
      if (from === world.me.id) return; // already drawn when it was fired
      const ok = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
      if (ok(data?.p) && ok(data?.v) && bolts.length < 80) addBolt(world, new THREE.Vector3().fromArray(data.p), new THREE.Vector3().fromArray(data.v), false);
    });
    world.on('revive', () => {
      if (!world.me.data.down) return;
      heal(world, 60);
      world.hud.toast('A friend got you back up!');
      world.sound('coin');
    });
  },

  update(world, dt) {
    const { me, shared: s, input, controller } = world;
    if (world.isHost) runHost(world, dt);
    if (!s.atk) {
      world.hud.text('tip', 'Waking the giant...', 'top');
      return;
    }

    if (s.phase !== lastPhase) {
      if (s.phase === 'fight' && lastPhase) heal(world);
      if (s.phase === 'win') {
        world.sound('win');
        world.burst(v.set(0, 8, 0), { color: 0xffd166, count: 200, speed: 18, life: 2.4, size: 0.4 });
        heal(world);
      }
      if (s.phase === 'lose') world.sound('lose');
      lastPhase = s.phase;
    }

    const open = s.phase === 'fight' && s.atk.type === 'open';
    if (open && seenOpen !== s.atk.n) {
      seenOpen = s.atk.n;
      world.sound('coin');
    }
    safeFor -= dt;
    if (me.data.down) {
      downFor -= dt;
      if (downFor <= 0) heal(world);
    } else {
      // touch a fallen friend to revive them
      for (const p of world.players.values()) {
        if (p.data.down && cooldown <= 0 && p.pos.distanceTo(me.pos) < 2) {
          world.send('revive', {}, p.id);
          cooldown = 1;
        }
      }
    }
    controller.speed = me.data.down ? 0 : 9;
    controller.jump = me.data.down ? 0 : 9.5;
    for (const p of everyone(world)) {
      const body = world.avatar(p.id);
      if (body) body.rotation.z = p.data.down ? Math.PI / 2.2 : 0;
    }

    // stay on the arena floor and out of the giant's legs
    const d = Math.hypot(me.pos.x, me.pos.z) || 1;
    const keep = Math.max(s.phase === 'win' ? 0 : BOSS_RADIUS, Math.min(ARENA - 0.5, d));
    me.pos.x *= keep / d;
    me.pos.z *= keep / d;

    runAttack(world, dt);
    animateBoss(world, dt, open);

    cooldown -= dt;
    if (!me.data.down && s.phase === 'fight' && cooldown <= 0 && (input.mouse.down || input.mouse.clicked || input.down('KeyF'))) {
      cooldown = FIRE_EVERY;
      fire(world);
    }
    updateBolts(world, dt, open);
    drawHud(world, open);
  },
};
