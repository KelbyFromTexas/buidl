// world.physics: rigid bodies on Rapier, for games that export `physics: true`.
// The host simulates. A body given an id is a shared thing, so everyone sees it move.

const MAX_BODIES = 300;
const STEP = 1 / 60;
const GROUND_HALF = 80;
const GROUND_CELL = 2;

export function createPhysics(world, RAPIER, report = () => {}) {
  const { THREE } = world;
  const sim = new RAPIER.World({ x: 0, y: -(world.controller.gravity ?? 22), z: 0 });
  sim.timestep = STEP;

  const bodies = new Set(); // handles
  const byCollider = new Map(); // collider handle -> handle
  const solids = new Map(); // mesh -> fixed collider and its last bounds
  const players = new Map(); // id -> { body, collider }
  const triggers = new Set();
  const waters = new Set();
  const vehicles = new Set();
  const shots = new Set();
  let ground = null;
  let owed = 0;
  let serial = 0;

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
   *         mass, bounce, friction, gravity (scale), damping, layer, collides, ccd }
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

    const handle = {
      id: opts.id ?? `b${++serial}`, rigid, collider, object, data: {}, thing: null, dead: false,
      get position() { return object.position; },
      get velocity() { return rigid.linvel(); },
      setVelocity(v) { rigid.setLinvel(xyz(v), true); },
      push(v) { rigid.applyImpulse(xyz(v), true); },
      spin(v) { rigid.applyTorqueImpulse(xyz(v), true); },
      moveTo(v) {
        if (type === 'kinematic') rigid.setNextKinematicTranslation(xyz(v));
        else rigid.setTranslation(xyz(v), true);
      },
      remove() {
        if (handle.dead) return;
        handle.dead = true;
        bodies.delete(handle);
        shots.delete(handle);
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
    return { remove: () => { if (!a.dead && !b.dead) sim.removeImpulseJoint(made, true); } };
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
  function vehicle({ at = [0, 2, 0], size = [1.6, 0.6, 3], color = 0xe4463c, id, power = 18, maxSteer = 0.5 } = {}) {
    const chassis = body({ at, size, color, id, mass: 6, damping: 0.1 });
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
      drive(input) { Object.assign(car.control, input); },
      get speed() { return control.currentVehicleSpeed(); },
      remove() {
        vehicles.delete(car);
        sim.removeVehicleController(control);
        chassis.remove();
      },
      step() {
        const clamp = (v) => Math.max(-1, Math.min(1, Number(v) || 0));
        const { throttle, steer, brake } = car.control;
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

  return {
    body, joint, ragdoll, vehicle, shoot, trigger, water, raycast,
    refreshGround: buildGround,
    get bodies() { return [...bodies]; },
    step(dt) {
      if (!ground) buildGround();
      mirrorSolids();
      owed = Math.min(owed + dt, STEP * 6); // a slow frame does not spiral
      while (owed >= STEP) {
        owed -= STEP;
        mirrorPlayers();
        for (const car of vehicles) car.step();
        float();
        sim.step();
        sense();
      }
      sync();
    },
  };
}
