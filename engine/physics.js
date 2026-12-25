import { spatialRef } from './spatial-evidence.js';
// world.physics: rigid bodies on Rapier, for games that export `physics: true`.
// The host simulates. A body given an id is a shared thing, so everyone sees it move.

const MAX_BODIES = 300;
const STEP = 1 / 60;
const GROUND_HALF = 80;
const GROUND_CELL = 2;
// `guests: true`: what a guest may ask of the host (see "what guests ask for" below)
const ASK = 'physics:guest';
const SEND_EVERY = 0.15; // at most 7 messages a second, leaving room for the game's own events
const REPEAT = 0.2; // a driver's unchanged input is sent again this often
const SILENT = 0.6; // a driver not heard from for this long has let go
const REACH = 12;
const MAX_SPEED = 30; // m/s one request may give a body
const MAX_SPIN = 10; // torque impulse per unit of mass
const ASK_RATE = 10; // messages a second used from each player
const ASK_BURST = 15;
const MAX_ASKED = 16; // bodies in one message
const MAX_DRIVEN = 4; // cars in one message

export function createPhysics(world, RAPIER, report = () => {}) {
  const { THREE } = world;
  const sim = new RAPIER.World({ x: 0, y: -(world.controller.gravity ?? 22), z: 0 });
  sim.timestep = STEP;

  const bodies = new Set(); // handles
  const constraints = new Set(); // bounded actual live authored impulse joints, no player-body records
  let constraintsOverflow=false;
  const byCollider = new Map(); // collider handle -> handle
  const solids = new Map(); // mesh -> fixed collider and its last bounds
  const players = new Map(); // id -> { body, collider }
  const triggers = new Set();
  const waters = new Set();
  const vehicles = new Set();
  const shots = new Set();
  const open = new Map(); // thing id -> handle of a `guests: true` body
  const asks = new Map(); // on a guest: handle -> { v, p, s } not yet sent
  const budgets = new Map(); // on the host: player id -> { tokens, at }
  let listening = false;
  let lastHost = null;
  let sentAt = -Infinity;
  let ground = null;
  let owed = 0;
  let serial = 0;
  let fractureContacts = new Set();

  const xyz = (v) => (Array.isArray(v) ? { x: v[0], y: v[1], z: v[2] } : { x: v.x, y: v.y, z: v.z });
  const num = Number.isFinite;

  // layer 0-15; `collides` lists the layers this one touches (default: all)
  const groups = (layer = 0, collides) => {
    const mask = collides ? collides.reduce((m, l) => m | (1 << (l & 15)), 0) : 0xffff;
    return (((1 << (layer & 15)) << 16) | mask) >>> 0;
  };

  function shape({ shape = 'box', size = [1, 1, 1], radius = 0.5, height = 1 }) {
    if (shape === 'ball') return RAPIER.ColliderDesc.ball(radius);
    if (shape === 'capsule') return RAPIER.ColliderDesc.capsule(height / 2, radius);
    return RAPIER.ColliderDesc.cuboid(size[0] / 2, size[1] / 2, size[2] / 2);
  }

  function mesh({ shape: kind = 'box', size = [1, 1, 1], radius = 0.5, height = 1, color = 0xd98c4a }) {
    const geometry = kind === 'ball' ? new THREE.SphereGeometry(radius, 20, 14)
      : kind === 'capsule' ? new THREE.CapsuleGeometry(radius, height, 6, 14)
      : new THREE.BoxGeometry(...size);
    const m = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color }));
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  /**
   * opts: { shape, size, radius, height, at, type: 'dynamic'|'fixed'|'kinematic', id, object, color,
   *         mass, bounce, friction, gravity (scale), damping, layer, collides, ccd, guests }
   */
  function body(opts = {}) {
    if (bodies.size >= MAX_BODIES) throw new Error(`physics: more than ${MAX_BODIES} bodies`);
    const at = xyz(opts.at ?? [0, 3, 0]);
    const type = opts.type ?? 'dynamic';
    const desc = type === 'fixed' ? RAPIER.RigidBodyDesc.fixed()
      : type === 'kinematic' ? RAPIER.RigidBodyDesc.kinematicPositionBased()
      : RAPIER.RigidBodyDesc.dynamic();
    desc.setTranslation(at.x, at.y, at.z).setCcdEnabled(Boolean(opts.ccd))
      .setGravityScale(opts.gravity ?? 1).setLinearDamping(opts.damping ?? 0).setAngularDamping(opts.damping ?? 0.05);
    const rigid = sim.createRigidBody(desc);
    const cd = shape(opts)
      .setRestitution(opts.bounce ?? 0.2)
      .setFriction(opts.friction ?? 0.7)
      .setCollisionGroups(groups(opts.layer, opts.collides))
      .setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL);
    if (opts.mass) cd.setMass(opts.mass);
    const collider = sim.createCollider(cd, rigid);
    const id = opts.id != null ? `physics:${opts.id}` : null;
    const object = opts.object ?? mesh(opts);
    object.position.set(at.x, at.y, at.z);
    if (!id) world.add(object);

    const key = opts.guests === true && id ? id : null; // guests may push it
    // before the room has named a host (as in setup) a call acts here, as it does without the option
    const forwards = () => key !== null && !world.isHost && world.hostId !== null;
    const handle = {
      id: opts.id ?? `b${++serial}`, rigid, collider, object, data: {}, thing: null, dead: false,
      get position() { return object.position; },
      get velocity() { return rigid.linvel(); },
      setVelocity(v) { if (forwards()) ask(handle, 'v', v); else rigid.setLinvel(xyz(v), true); },
      push(v) { if (forwards()) ask(handle, 'p', v); else rigid.applyImpulse(xyz(v), true); },
      spin(v) { if (forwards()) ask(handle, 's', v); else rigid.applyTorqueImpulse(xyz(v), true); },
      moveTo(v) {
        if (type === 'kinematic') rigid.setNextKinematicTranslation(xyz(v));
        else rigid.setTranslation(xyz(v), true);
      },
      remove() {
        if (handle.dead) return;
        handle.dead = true;
        bodies.delete(handle);
        for(const entry of constraints)if(entry.a===handle||entry.b===handle)constraints.delete(entry);
        shots.delete(handle);
        asks.delete(handle);
        if (open.get(key) === handle) open.delete(key);
        byCollider.delete(collider.handle);
        sim.removeRigidBody(rigid);
        if (id) world.removeThing(id);
        else world.remove(object);
      },
    };
    if (id) {
      handle.thing = world.thing(id, {
        make: () => object,
        state: { x: at.x, y: at.y, z: at.z, qx: 0, qy: 0, qz: 0, qw: 1 },
        draw: (thing) => {
          const s = thing.state;
          if ([s.qx, s.qy, s.qz, s.qw].every(num)) object.quaternion.set(s.qx, s.qy, s.qz, s.qw);
        },
      });
    }
    bodies.add(handle);
    byCollider.set(collider.handle, handle);
    if (key) {
      open.set(key, handle);
      listen();
    }
    return handle;
  }

  /** a, b: handles. type: 'ball' | 'hinge' | 'fixed' | 'rope'. anchors are local to each body. */
  function joint(a, b, { type = 'ball', anchorA = [0, 0, 0], anchorB = [0, 0, 0], axis = [0, 1, 0], length = 2 } = {}) {
    const p = xyz(anchorA), q = xyz(anchorB), none = { x: 0, y: 0, z: 0, w: 1 };
    const data = type === 'hinge' ? RAPIER.JointData.revolute(p, q, xyz(axis))
      : type === 'fixed' ? RAPIER.JointData.fixed(p, none, q, none)
      : type === 'rope' ? RAPIER.JointData.rope(length, p, q)
      : RAPIER.JointData.spherical(p, q);
    const made = sim.createImpulseJoint(data, a.rigid, b.rigid, true);
    const entry={made,a,b,type:['ball','hinge','fixed','rope'].includes(type)?type:'other'};
    if(constraints.size<512)constraints.add(entry);else constraintsOverflow=true;
    return { remove: () => { constraints.delete(entry);if (!a.dead && !b.dead && made.isValid()) sim.removeImpulseJoint(made, true); } };
  }

  /** A floppy figure. Returns { parts: { torso, head, armL, armR, legL, legR }, push(v), remove() }. */
  function ragdoll({ at = [0, 3, 0], color = 0xf2b48c, id, layer = 2 } = {}) {
    const o = xyz(at);
    const part = (name, size, dx, dy) => body({
      id: id != null ? `${id}:${name}` : undefined, size, color, at: [o.x + dx, o.y + dy, o.z], damping: 0.3,
      layer, collides: [0, 1],
    });
    const torso = part('torso', [0.6, 0.8, 0.35], 0, 0);
    const parts = {
      torso,
      head: part('head', [0.45, 0.45, 0.45], 0, 0.68),
      armL: part('armL', [0.2, 0.7, 0.2], -0.45, 0),
      armR: part('armR', [0.2, 0.7, 0.2], 0.45, 0),
      legL: part('legL', [0.24, 0.8, 0.24], -0.18, -0.85),
      legR: part('legR', [0.24, 0.8, 0.24], 0.18, -0.85),
    };
    const hang = (child, a, b) => joint(torso, child, { anchorA: a, anchorB: b });
    hang(parts.head, [0, 0.42, 0], [0, -0.26, 0]);
    hang(parts.armL, [-0.34, 0.32, 0], [0.11, 0.32, 0]);
    hang(parts.armR, [0.34, 0.32, 0], [-0.11, 0.32, 0]);
    hang(parts.legL, [-0.18, -0.42, 0], [0, 0.43, 0]);
    hang(parts.legR, [0.18, -0.42, 0], [0, 0.43, 0]);
    return { parts, push: (v) => torso.push(v), remove: () => Object.values(parts).forEach((p) => p.remove()) };
  }

  /** A four wheeled car. Call drive({ throttle: -1..1, steer: -1..1, brake: 0..1 }) from update. */
  function vehicle({ at = [0, 2, 0], size = [1.6, 0.6, 3], color = 0xe4463c, id, power = 18, maxSteer = 0.5, guests } = {}) {
    const chassis = body({ at, size, color, id, guests, mass: 6, damping: 0.1 });
    chassis.object.userData.ride = { pose: 'drive', seat: [0, size[1] / 2 - 0.12, 0.2] }; // whoever follows it sits in it
    const control = sim.createVehicleController(chassis.rigid);
    const radius = 0.38;
    const wheels = [];
    const tyre = new THREE.CylinderGeometry(radius, radius, 0.28, 16).rotateZ(Math.PI / 2);
    const rubber = new THREE.MeshLambertMaterial({ color: 0x2b2b33 });
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz], i) => {
      const point = { x: (sx * size[0]) / 2, y: -size[1] / 4, z: (sz * size[2]) / 2 - sz * 0.3 };
      control.addWheel(point, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, 0.3, radius);
      control.setWheelSuspensionStiffness(i, 30);
      control.setWheelFrictionSlip(i, 2.5);
      const wheel = new THREE.Mesh(tyre, rubber);
      wheel.position.set(point.x, point.y - 0.3, point.z);
      chassis.object.add(wheel);
      wheels.push(wheel);
    });
    const car = {
      chassis,
      control: { throttle: 0, steer: 0, brake: 0 },
      // `guests: true` only. drivers: what guests sent; holder: who has the wheel; wants: drive() was called in the seat
      key: guests === true && id != null ? `physics:${id}` : null,
      drivers: new Map(), holder: null, wants: false, sent: null, sentAt: 0, trail: [], guestSpeed: 0,
      drive(input) {
        Object.assign(car.control, input);
        if (car.key && !world.isHost && sits(car)) car.wants = true;
      },
      get speed() { return car.key && !world.isHost ? car.guestSpeed : control.currentVehicleSpeed(); },
      remove() {
        vehicles.delete(car);
        sim.removeVehicleController(control);
        chassis.remove();
      },
      step() {
        const clamp = (v) => Math.max(-1, Math.min(1, Number(v) || 0));
        const { throttle, steer, brake } = car.key && world.isHost ? wheel(car) : car.control;
        // the front of the car is -z, like the players
        for (let i = 0; i < 4; i++) {
          control.setWheelEngineForce(i, -clamp(throttle) * power);
          control.setWheelSteering(i, i < 2 ? clamp(steer) * maxSteer : 0);
          control.setWheelBrake(i, Math.max(0, clamp(brake)) * 0.6);
        }
        chassis.rigid.wakeUp();
        control.updateVehicle(STEP);
      },
    };
    vehicles.add(car);
    return car;
  }

  // ---- what guests ask for, with `guests: true` ----
  // A guest sends one small message to the host; the host does the pushing and driving. All of it is untrusted.
  const round = (v) => Math.round(v * 100) / 100;
  const clamp1 = (v, lo = -1) => Math.max(lo, Math.min(1, v));
  const sits = (car) => world.controller.mode === 'follow' && world.controller.target === car.chassis.object;
  const rest = (car) => Object.assign(car.control, { throttle: 0, steer: 0, brake: 0 });
  /** A guest may send only to a host who is really there. */
  const canAsk = () => !world.isHost && !world.spectating && world.players.has(world.hostId);

  function listen() {
    if (listening) return;
    listening = true;
    world.on(ASK, hear);
  }

  /** Guest: pushes and spins add up until they are sent; the last setVelocity wins. */
  function ask(handle, kind, v) {
    const { x, y, z } = xyz(v);
    if (handle.dead || ![x, y, z].every(num)) return;
    let a = asks.get(handle);
    if (!a) asks.set(handle, (a = { v: null, p: null, s: null }));
    if (kind === 'v') {
      a.v = [x, y, z];
      a.p = null; // a push before it would have been overwritten
    } else {
      const sum = (a[kind] ??= [0, 0, 0]);
      sum[0] += x; sum[1] += y; sum[2] += z;
    }
  }

  function flush() {
    if (!canAsk()) asks.clear();
    const b = [], c = [];
    const due = world.time - sentAt >= SEND_EVERY;
    for (const car of vehicles) {
      if (!car.key || world.isHost) continue;
      if (!sits(car)) {
        if (car.wants) rest(car);
        car.wants = false;
        car.sent = null;
        continue;
      }
      if (!due || !car.wants || !canAsk()) continue;
      const { throttle, steer, brake } = car.control;
      const line = [car.key.slice('physics:'.length), ...[throttle, steer, brake].map((v) => round(clamp1(Number(v) || 0)))];
      const text = line.join();
      if (text === car.sent && world.time - car.sentAt < REPEAT) continue;
      car.sent = text;
      car.sentAt = world.time;
      if (c.length < MAX_DRIVEN) c.push(line);
    }
    if (!due) return;
    for (const [handle, a] of asks) {
      if (b.length >= MAX_ASKED) break; // the rest go next time
      b.push([String(handle.id), ...[a.v, a.p, a.s].map((v) => v && v.map(round))]);
      asks.delete(handle);
    }
    if (!b.length && !c.length) return;
    sentAt = world.time;
    world.send(ASK, { b, c }, world.hostId);
  }

  function allowed(from) {
    let t = budgets.get(from);
    if (!t) budgets.set(from, (t = { tokens: ASK_BURST, at: world.time }));
    t.tokens = Math.min(ASK_BURST, t.tokens + Math.max(0, world.time - t.at) * ASK_RATE);
    t.at = world.time;
    if (t.tokens < 1) return false;
    t.tokens--;
    return true;
  }

  /** A vector from a message, shortened to `max`, or null if it is not three finite numbers. */
  function vector(v, max) {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(num)) return null;
    const length = Math.hypot(...v);
    if (!num(length)) return null;
    const k = length > max ? max / length : 1;
    return { x: v[0] * k, y: v[1] * k, z: v[2] * k };
  }

  const speedOf = (h) => { const l = h.rigid.linvel(); return Math.hypot(l.x, l.y, l.z); };

  /** Host: a guest asks. Bad data is dropped without a word. */
  function hear(data, from) {
    const player = world.players.get(from);
    if (!world.isHost || !player || player.seen === false || !allowed(from)) return;
    const done = new Set(); // each body once a message, so repeating one cannot multiply the limits
    for (const item of Array.isArray(data?.b) ? data.b.slice(0, MAX_ASKED) : []) {
      if (!Array.isArray(item) || typeof item[0] !== 'string') continue;
      const h = open.get(`physics:${item[0]}`);
      if (!h || h.dead || done.has(h) || !h.rigid.isDynamic()) continue;
      done.add(h);
      const at = h.rigid.translation();
      if (!(Math.hypot(player.pos.x - at.x, player.pos.y - at.y, player.pos.z - at.z) <= REACH)) continue;
      const mass = h.rigid.mass();
      const v = vector(item[1], MAX_SPEED), p = vector(item[2], MAX_SPEED * mass), s = vector(item[3], MAX_SPIN * mass);
      const was = speedOf(h);
      if (v) h.rigid.setLinvel(v, true);
      if (p) h.rigid.applyImpulse(p, true);
      if (s) h.rigid.applyTorqueImpulse(s, true);
      // message after message of pushes must not build up without end
      const now = speedOf(h), top = Math.max(MAX_SPEED, was);
      if (now > top) {
        const l = h.rigid.linvel(), k = top / now;
        h.rigid.setLinvel({ x: l.x * k, y: l.y * k, z: l.z * k }, true);
      }
    }
    for (const item of Array.isArray(data?.c) ? data.c.slice(0, MAX_DRIVEN) : []) {
      if (!Array.isArray(item) || typeof item[0] !== 'string' || !item.slice(1, 4).every(num) || item.length !== 4) continue;
      const key = `physics:${item[0]}`;
      for (const car of vehicles) {
        if (car.key !== key || car.chassis.dead) continue;
        car.drivers.set(from, { throttle: clamp1(item[1]), steer: clamp1(item[2]), brake: clamp1(item[3], 0), at: world.time });
      }
    }
  }

  /** Host: whose input moves this car. Whoever took the wheel first keeps it while in the seat and heard from. */
  function wheel(car) {
    for (const [id, d] of car.drivers) if (world.time - d.at > SILENT || !world.players.has(id)) car.drivers.delete(id);
    // `inside` is how the engine marks who sits in a car
    const holds = (id) => (id === world.me.id ? world.me.inside === car.key
      : car.drivers.has(id) && world.players.get(id)?.inside === car.key);
    if (car.holder !== null && !holds(car.holder)) {
      car.holder = null;
      rest(car);
    }
    car.holder ??= holds(world.me.id) ? world.me.id : [...car.drivers.keys()].find(holds) ?? null;
    return car.drivers.get(car.holder) ?? car.control; // the host's own drive() otherwise
  }

  function newHost() {
    if (world.hostId === lastHost) return;
    // taking over from someone else: keep only the input for the car we sit in
    const tookOver = world.isHost && lastHost !== null;
    lastHost = world.hostId;
    budgets.clear();
    asks.clear();
    for (const car of vehicles) {
      if (!car.key) continue;
      if (tookOver && !sits(car)) rest(car);
      car.drivers.clear();
      car.holder = null;
      car.sent = null;
    }
  }

  /** Guest: a car's speed, from how the shared position moves (the local body is only copied into place). */
  function watchSpeed(car) {
    const s = car.chassis.thing.state;
    if (![s.x, s.y, s.z].every(num)) return;
    const trail = car.trail, last = trail.at(-1);
    if (last && world.time - last.t > 0.35) { // it stood still
      car.guestSpeed = 0;
      last.t = world.time - 0.125;
    }
    if (last && last.x === s.x && last.y === s.y && last.z === s.z) return;
    trail.push({ t: world.time, x: s.x, y: s.y, z: s.z });
    while (trail.length > 2 && world.time - trail[0].t > 0.4) trail.shift();
    const first = trail[0], span = world.time - first.t;
    if (!(span > 0)) return;
    car.guestSpeed = Math.hypot(s.x - first.x, s.y - first.y, s.z - first.z) / span;
  }

  /** A fast ball that reports what it hits, then vanishes. onHit({ body, player, point }) */
  function shoot({ from, dir, speed = 30, radius = 0.15, color = 0xffd23f, life = 3, gravity = 0.2, onHit, ignore = world.me.id } = {}) {
    const d = new THREE.Vector3().copy(xyz(dir)).normalize();
    const start = new THREE.Vector3().copy(xyz(from)).addScaledVector(d, 0.8);
    const shot = body({ shape: 'ball', radius, color, at: start, ccd: true, gravity, mass: 0.3, layer: 3, collides: [0, 1, 2] });
    shot.setVelocity(d.multiplyScalar(speed));
    shot.shot = { dies: world.time + life, onHit, ignore };
    shots.add(shot);
    return shot;
  }

  function trigger({ at = [0, 1, 0], size = [2, 2, 2], radius, onEnter, onExit } = {}) {
    const p = xyz(at);
    const desc = radius ? RAPIER.ColliderDesc.ball(radius) : RAPIER.ColliderDesc.cuboid(size[0] / 2, size[1] / 2, size[2] / 2);
    desc.setTranslation(p.x, p.y, p.z).setSensor(true).setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL);
    const collider = sim.createCollider(desc);
    const t = { collider, onEnter, onExit, inside: new Map(), remove: () => { triggers.delete(t); sim.removeCollider(collider, false); } };
    triggers.add(t);
    return t;
  }

  /** Dynamic bodies inside this area float. level is the water surface height. */
  function water({ at = [0, 0, 0], size = 20, level = at[1] ?? 0, strength = 2.2 } = {}) {
    const area = { at: xyz(at), half: size / 2, level, strength };
    waters.add(area);
    return { remove: () => waters.delete(area) };
  }

  function raycast(from, dir, max = 100) {
    const d = new THREE.Vector3().copy(xyz(dir)).normalize();
    const ray = new RAPIER.Ray(xyz(from), xyz(d));
    const mine = players.get(world.me.id);
    const hit = sim.castRayAndGetNormal(ray, max, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, mine?.collider);
    if (!hit) return null;
    const point = ray.pointAt(hit.timeOfImpact);
    return { distance: hit.timeOfImpact, point, normal: hit.normal, ...who(hit.collider) };
  }

  function who(collider) {
    for (const [id, p] of players) if (p.collider.handle === collider.handle) return { player: id, body: null };
    return { player: null, body: byCollider.get(collider.handle) ?? null };
  }

  // ---- keeping the simulation in step with the game world ----
  function buildGround() {
    const n = (GROUND_HALF * 2) / GROUND_CELL;
    const vertices = new Float32Array((n + 1) * (n + 1) * 3);
    const indices = new Uint32Array(n * n * 6);
    for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) {
      const px = -GROUND_HALF + x * GROUND_CELL, pz = -GROUND_HALF + z * GROUND_CELL;
      const y = world.groundAt(px, pz);
      vertices.set([px, num(y) ? y : -50, pz], (z * (n + 1) + x) * 3);
    }
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
      const a = z * (n + 1) + x, b = a + 1, c = a + n + 1, d = c + 1;
      indices.set([a, c, b, b, c, d], (z * n + x) * 6);
    }
    if (ground) sim.removeCollider(ground, false);
    ground = sim.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(0.9));
  }

  function mirrorSolids() {
    for (const [m, box] of world.solids) {
      const hx = (box.max.x - box.min.x) / 2, hy = (box.max.y - box.min.y) / 2, hz = (box.max.z - box.min.z) / 2;
      const x = box.min.x + hx, y = box.min.y + hy, z = box.min.z + hz;
      let entry = solids.get(m);
      if (!(hx > 0 && hy > 0 && hz > 0 && [hx, hy, hz, x, y, z].every(num))) {
        if (entry) { sim.removeCollider(entry.collider, false); solids.delete(m); }
        continue;
      }
      if (!entry) {
        const collider = sim.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z));
        solids.set(m, { collider, hx, hy, hz, x, y, z });
        continue;
      }
      // A moved, rotated or resized editor object has changed bounds. Only
      // touch Rapier's broadphase when a property actually changes.
      if (entry.hx !== hx || entry.hy !== hy || entry.hz !== hz) {
        entry.collider.setHalfExtents({ x: hx, y: hy, z: hz });
        Object.assign(entry, { hx, hy, hz });
      }
      if (entry.x !== x || entry.y !== y || entry.z !== z) {
        entry.collider.setTranslation({ x, y, z });
        Object.assign(entry, { x, y, z });
      }
    }
    for (const [m, entry] of solids) if (!world.solids.has(m)) { sim.removeCollider(entry.collider, false); solids.delete(m); }
  }

  // Only the host's solved rigid-body contacts affect brittle gameplay objects.
  // A resting body is not a stream of damage: a pair must first separate.
  function fractureImpacts() {
    if (!world.isHost || world.spectating || !world.destruction?.hasColliders) { fractureContacts.clear(); return; }
    const next = new Set(), hits = new Map();
    let inspected = 0;
    for (const [mesh, { collider }] of solids) {
      if (!world.destruction.hasCollider(mesh)) continue;
      sim.contactPairsWith(collider, other => {
        const h = byCollider.get(other.handle);
        if (!h || h.dead || !h.rigid.isDynamic() || other.isSensor()) return;
        const key = `${collider.handle}/${other.handle}`;
        let impulse = 0;
        // Track every live pair, but limit new impact manifold work per tick.
        if (next.size >= 8192 && !next.has(key)) return;
        next.add(key);
        if (fractureContacts.has(key) || inspected++ >= 256) return;
        sim.contactPair(collider, other, manifold => {
          for (let i = 0; i < Math.min(16, manifold.numContacts()); i++) impulse += Math.max(0, manifold.contactImpulse(i));
        });
        if (Number.isFinite(impulse) && impulse > 0) hits.set(mesh, Math.max(impulse, hits.get(mesh) ?? 0));
      });
    }
    fractureContacts = next;
    let changed = false;
    // No collider or rigid body removal while Rapier's contact visitor runs.
    for (const [mesh, impulse] of hits) if (world.destruction.physicsImpact(mesh, impulse)) changed = true;
    if (changed) mirrorSolids();
  }

  function mirrorPlayers() {
    const here = [world.me, ...[...world.players.values()].filter((p) => p.seen !== false)].filter((p) => !p.inside); // in a car they are part of it
    for (const p of here) {
      let entry = players.get(p.id);
      if (!entry) {
        const rigid = sim.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.pos.x, p.pos.y + 0.8, p.pos.z));
        const desc = RAPIER.ColliderDesc.capsule(0.4, 0.4).setCollisionGroups(groups(1))
          .setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL);
        players.set(p.id, (entry = { rigid, collider: sim.createCollider(desc, rigid) }));
      }
      entry.rigid.setNextKinematicTranslation({ x: p.pos.x, y: p.pos.y + 0.8, z: p.pos.z });
    }
    const ids = new Set(here.map((p) => p.id));
    for (const [id, entry] of players) if (!ids.has(id)) { sim.removeRigidBody(entry.rigid); players.delete(id); }
  }

  function float() {
    for (const area of waters) for (const h of bodies) {
      if (!h.rigid.isDynamic()) continue;
      const p = h.rigid.translation();
      if (Math.abs(p.x - area.at.x) > area.half || Math.abs(p.z - area.at.z) > area.half) continue;
      const depth = area.level - p.y;
      if (depth <= -0.3) continue;
      const under = Math.min(1, (depth + 0.3) / 0.6);
      const mass = h.rigid.mass(), v = h.rigid.linvel();
      // lift against gravity, and drag so it settles instead of bouncing for ever
      h.rigid.applyImpulse({
        x: -v.x * mass * 1.5 * STEP,
        y: (-sim.gravity.y * area.strength * under - v.y * 4 * under) * mass * STEP,
        z: -v.z * mass * 1.5 * STEP,
      }, true);
    }
  }

  function sense() {
    for (const t of triggers) {
      const now = new Map();
      sim.intersectionPairsWith(t.collider, (other) => {
        const found = who(other);
        const key = found.player ?? found.body;
        if (key) now.set(key, found);
      });
      for (const [key, found] of now) if (!t.inside.has(key)) call(t.onEnter, found);
      for (const [key, found] of t.inside) if (!now.has(key)) call(t.onExit, found);
      t.inside = now;
    }
    for (const shot of shots) {
      let hit = null;
      const test = (other) => {
        if (other.isSensor() || hit) return;
        const found = who(other);
        if (found.player && found.player === shot.shot.ignore) return;
        hit = found;
      };
      sim.contactPairsWith(shot.collider, (other) => { if (other) test(other); });
      sim.intersectionPairsWith(shot.collider, test);
      if (hit || world.time >= shot.shot.dies) {
        if (hit) call(shot.shot.onHit, { ...hit, point: shot.object.position.clone() });
        shot.remove();
      }
    }
  }
  function call(fn, arg) {
    try { fn?.(arg, world); } catch (e) { report(e); }
  }

  /** Copies each body to its mesh and shared state, or for guests the other way round. */
  function sync() {
    for (const h of bodies) {
      const s = h.thing?.state;
      if (s && !world.isHost) {
        // follow the host, so a new host carries on from here
        if ([s.x, s.y, s.z, s.qx, s.qy, s.qz, s.qw].every(num)) {
          h.rigid.setTranslation({ x: s.x, y: s.y, z: s.z }, false);
          h.rigid.setRotation({ x: s.qx, y: s.qy, z: s.qz, w: s.qw }, false);
          h.rigid.setLinvel({ x: 0, y: 0, z: 0 }, false);
        }
        continue;
      }
      const p = h.rigid.translation(), q = h.rigid.rotation();
      if (p.y < -60) { h.rigid.setTranslation({ x: 0, y: 6, z: 0 }, true); h.rigid.setLinvel({ x: 0, y: 0, z: 0 }, true); }
      h.object.position.set(p.x, p.y, p.z);
      h.object.quaternion.set(q.x, q.y, q.z, q.w);
      if (s) {
        const r = (v) => Math.round(v * 100) / 100;
        Object.assign(s, { x: r(p.x), y: r(p.y), z: r(p.z), qx: r(q.x), qy: r(q.y), qz: r(q.z), qw: r(q.w) });
      }
    }
  }

  // Read the active Rapier shapes, rather than inferring colliders from their render meshes.
  // Player colliders and generated terrain are deliberately excluded from authored-object evidence.
  function spatialColliders(limit = 512) {
    const records = [];
    let count = 0, truncated = false;
    const round = v => Math.round(v * 1000) / 1000;
    function add(collider, kind, object, id) {
      if (++count > limit) { truncated = true; return false; }
      const t = collider.translation(), q = collider.rotation(), type = collider.shapeType();
      const center = new THREE.Vector3(t.x,t.y,t.z);
      const rotation = new THREE.Quaternion(q.x,q.y,q.z,q.w);
      let extent;
      if (type === RAPIER.ShapeType.Ball) extent = new THREE.Vector3().setScalar(collider.radius());
      else if (type === RAPIER.ShapeType.Capsule) {
        const v = new THREE.Vector3(0,collider.halfHeight(),0).applyQuaternion(rotation);
        const radius = collider.radius();
        extent = new THREE.Vector3(Math.abs(v.x)+radius,Math.abs(v.y)+radius,Math.abs(v.z)+radius);
      } else if (type === RAPIER.ShapeType.Cuboid) {
        const h = collider.halfExtents();
        const box = new THREE.Box3(new THREE.Vector3(-h.x,-h.y,-h.z),new THREE.Vector3(h.x,h.y,h.z));
        extent = box.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(rotation)).getSize(new THREE.Vector3()).multiplyScalar(.5);
      } else { truncated = true; return true; }
      const min = center.clone().sub(extent).toArray().map(round);
      const max = center.clone().add(extent).toArray().map(round);
      if ([...min,...max].every(Number.isFinite)) records.push({kind,object,id,min,max,measured:'rapier-shape'});
      else truncated = true;
      return true;
    }
    for (const h of bodies) if (!add(h.collider,'rigid',h.object,h.id)) break;
    for (const trigger of triggers) if (!add(trigger.collider,'sensor')) break;
    return {objects:records,truncated};
  }

  function spatialConstraints(){
    const items=[];let scanned=0,partial=constraintsOverflow;
    for(const {a,b,made,type} of constraints){
      if(++scanned>64||items.length>=8){partial=true;break;}
      if(a.dead||b.dead||!made.isValid())continue;
      const point=v=>[v.x,v.y,v.z].map(n=>Math.round(n*1000)/1000);
      items.push({a:spatialRef(a.id,'body-a'),b:spatialRef(b.id,'body-b'),type,anchorA:point(made.anchor1()),anchorB:point(made.anchor2())});
    }
    return {items,partial};
  }

  return {
    body, joint, ragdoll, vehicle, shoot, trigger, water, raycast, spatialColliders, spatialConstraints,
    refreshGround: buildGround,
    get bodies() { return [...bodies]; },
    step(dt) {
      if (!ground) buildGround();
      newHost();
      for (const id of budgets.keys()) if (!world.players.has(id)) budgets.delete(id);
      mirrorSolids();
      owed = Math.min(owed + dt, STEP * 6); // a slow frame does not spiral
      while (owed >= STEP) {
        owed -= STEP;
        mirrorPlayers();
        for (const car of vehicles) car.step();
        float();
        sim.step();
        fractureImpacts();
        sense();
      }
      sync();
      if (listening) {
        for (const car of vehicles) if (car.key && !world.isHost) watchSpeed(car);
        flush();
      }
    },
  };
}
