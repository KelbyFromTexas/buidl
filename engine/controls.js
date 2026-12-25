// The extra movement and camera modes of world.controller. Walking modes reuse the runtime's
// movement and only change the direction; the others move world.me or the camera themselves.

export const LOOKING = new Set(['first', 'third', 'fly', 'swim', 'climb', 'orbit', 'spectator']);
const STEP_TIME = 0.16; // one grid step

export function installControls(world, { walk, pushOut, clamp, handling = () => null }) {
  const { THREE, me, input } = world;
  const at = new THREE.Vector3();
  const want = new THREE.Vector3();
  const pan = new THREE.Vector3();
  let mode = '';
  let step = null; // grid: { from, to, t }
  let film = null; // cinematic: { shots, i, t, done, from }

  const down = (...codes) => codes.some((k) => input.down(k));
  const face = (x, z) => { if (x || z) me.yaw = Math.atan2(-x, -z); };

  function nearestPlayer() {
    let best = null, d = Infinity;
    for (const p of world.players.values()) {
      const n = p.seen === false ? Infinity : p.pos.distanceToSquared(me.pos);
      if (n < d) { d = n; best = p; }
    }
    return best;
  }

  /** The ground point under the mouse (or the last click), or null. */
  world.cursor = () => {
    const camera = world.camera;
    camera.updateMatrixWorld();
    const dir = new THREE.Vector3(input.mouse.x, input.mouse.y, 0.5).unproject(camera).sub(camera.position).normalize();
    const p = camera.position.clone();
    for (let d = 0; d < 300; d += 0.5) {
      p.copy(camera.position).addScaledVector(dir, d);
      const g = world.groundAt(p.x, p.z);
      if (p.y <= g) return p.setY(g);
    }
    return null;
  };

  /** shots: [{ at, look, seconds }]. The camera glides through them, then returns to normal. */
  world.cinematic = (shots, done) => {
    if (!Array.isArray(shots) || !shots.length) return;
    film = { shots, i: 0, t: 0, done, from: world.camera.position.clone() };
  };

  function slide(dx, dz, dt) {
    const c = world.controller;
    const blend = Math.min(1, dt * 8);
    me.vel.x += (dx * c.speed - me.vel.x) * blend;
    me.vel.z += (dz * c.speed - me.vel.z) * blend;
    walk('x', dt); pushOut('x');
    walk('z', dt); pushOut('z');
  }

  // forward, right and up/down relative to where you look
  function free(dt, climbWithLook) {
    const { x, z } = input.move;
    const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
    const lift = (down('Space') ? 1 : 0) - (down('ShiftLeft', 'ShiftRight') ? 1 : 0) + (climbWithLook ? -z * Math.sin(me.pitch) : 0);
    me.vel.y += (clamp(lift, -1, 1) * world.controller.speed - me.vel.y) * Math.min(1, dt * 8);
    slide(x * cos + z * sin, -x * sin + z * cos, dt);
    me.pos.y += me.vel.y * dt;
    const floor = world.groundAt(me.pos.x, me.pos.z);
    if (me.pos.y <= floor) { me.pos.y = floor; me.vel.y = Math.max(0, me.vel.y); }
    me.onGround = me.pos.y <= floor + 0.01;
  }

  function climbing() {
    for (const [mesh, box] of world.solids) {
      if (!mesh.userData.climbable) continue;
      at.set(me.pos.x, clamp(me.pos.y + 0.9, box.min.y, box.max.y), me.pos.z);
      if (me.pos.y < box.max.y + 0.1 && me.pos.y + 1.8 > box.min.y && box.distanceToPoint(at) < 0.75) return true;
    }
    return false;
  }

  function grid(dt) {
    const size = world.controller.cell ?? 2;
    if (!step) {
      const { x, z } = input.move;
      if (Math.abs(x) < 0.5 && Math.abs(z) < 0.5) { me.vel.set(0, 0, 0); return; }
      const [dx, dz] = Math.abs(x) >= Math.abs(z) ? [Math.sign(x), 0] : [0, Math.sign(z)];
      face(dx, dz);
      const from = me.pos.clone();
      const to = new THREE.Vector3((Math.round(from.x / size) + dx) * size, 0, (Math.round(from.z / size) + dz) * size);
      to.y = world.groundAt(to.x, to.z);
      for (const box of world.solids.values()) {
        if (to.x > box.min.x - 0.35 && to.x < box.max.x + 0.35 && to.z > box.min.z - 0.35 && to.z < box.max.z + 0.35 && box.max.y > to.y + 0.5) return;
      }
      step = { from, to, t: 0 };
    }
    step.t = Math.min(1, step.t + dt / STEP_TIME);
    me.pos.lerpVectors(step.from, step.to, step.t);
    me.vel.set((step.to.x - step.from.x) / STEP_TIME, 0, (step.to.z - step.from.z) / STEP_TIME);
    me.onGround = true;
    if (step.t === 1) step = null;
  }

  // arcade driving: forward/back is the throttle, left/right steers. Works for every player.
  function drive(dt) {
    const c = world.controller;
    const h = handling();
    const top = c.speed * (h?.speed ?? 2.2);
    const throttle = -input.move.z, turn = input.move.x;
    let v = me.data.drive ?? 0;
    v += (throttle * top - v) * Math.min(1, dt * (throttle ? 1.6 : 0.9));
    if (down('Space') && !h?.hop) v *= Math.max(0, 1 - dt * 4);
    me.yaw -= turn * dt * (h?.turn ?? 2.2) * clamp(v / 6, -1, 1);
    me.vel.x = -Math.sin(me.yaw) * v;
    me.vel.z = -Math.cos(me.yaw) * v;
    const before = Math.hypot(me.vel.x, me.vel.z);
    walk('x', dt); pushOut('x');
    walk('z', dt); pushOut('z');
    if (before > 1 && Math.hypot(me.vel.x, me.vel.z) < before * 0.5) v *= 0.3; // hit a wall
    me.data.drive = Math.round(v * 10) / 10;
    let floor = world.groundAt(me.pos.x, me.pos.z);
    for (const box of world.solids.values()) {
      if (me.pos.x > box.min.x && me.pos.x < box.max.x && me.pos.z > box.min.z && me.pos.z < box.max.z && box.max.y > floor && box.max.y <= me.pos.y + 0.45) floor = box.max.y;
    }
    if (h?.water && Number.isFinite(c.waterLevel)) floor = Math.max(floor, c.waterLevel);
    if (me.onGround && h?.hop && down('Space')) { me.vel.y = h.hop; me.onGround = false; world.sound('jump'); }
    // over a crest it leaves the ground, and small bumps are followed
    if (me.onGround && me.pos.y - floor < 0.35) { me.pos.y = floor; me.vel.y = 0; return; }
    me.vel.y = Math.max(-60, me.vel.y - c.gravity * dt);
    me.pos.y += me.vel.y * dt;
    me.onGround = me.pos.y <= floor;
    if (me.onGround) { me.pos.y = floor; me.vel.y = 0; }
  }

  // is a hill or something solid between the camera and what it should see?
  const sight = new THREE.Ray();
  const struck = new THREE.Vector3();
  function hidden(from, to) {
    const length = from.distanceTo(to);
    sight.origin.copy(from);
    sight.direction.copy(to).sub(from).normalize();
    for (const [mesh, box] of world.solids) {
      if (mesh.userData.camera === false) continue; // small props
      if (sight.intersectBox(box, struck) && struck.distanceTo(from) < length - 0.5) return true;
    }
    for (let i = 1; i < 8; i++) {
      struck.lerpVectors(from, to, i / 8);
      if (world.groundAt(struck.x, struck.z) > struck.y) return true;
    }
    return false;
  }

  return {
    /**
     * Places the watcher's camera once, about 9 away from `pos` and looking slightly down at it, from the
     * side nearest `yaw` that nothing blocks. False while a cinematic has the camera.
     */
    frameUp(pos, yaw) {
      if (film) return false;
      const AWAY = 9;
      const aim = new THREE.Vector3(pos.x, pos.y + 1, pos.z);
      let pick = null;
      // first at the usual height, then higher up; with every view blocked, the highest one is used
      search: for (const lift of [-1, 4]) {
        for (const turn of [0, 0.8, -0.8, 1.6, -1.6, 2.4, -2.4, Math.PI]) {
          const x = pos.x + Math.sin(yaw + turn) * AWAY, z = pos.z + Math.cos(yaw + turn) * AWAY;
          // the same height camera() gives it
          const from = new THREE.Vector3(x, Math.max(pos.y + lift + 4, world.groundAt(x, z) + 1), z);
          const view = { from, lift, yaw: yaw + turn };
          if (!hidden(from, aim)) { pick = view; break search; }
          if (!pick || from.y > pick.from.y) pick = view;
        }
      }
      pan.set(pick.from.x, pos.y + pick.lift, pick.from.z);
      me.yaw = pick.yaw;
      me.pitch = clamp(Math.atan2(aim.y - pick.from.y, AWAY), -1.35, 1.2);
      return true;
    },

    /** How the body is held, when it is not walking: 'swim' | 'climb' | 'fly' | null. */
    posture() {
      const c = world.controller;
      if (me.onGround || me.ride) return null;
      if (c.mode === 'fly') return 'fly';
      if (c.mode === 'swim') return me.pos.y < (c.waterLevel ?? 0) + 0.05 ? 'swim' : null;
      return c.mode === 'climb' && climbing() ? 'climb' : null;
    },
    /** Replaces the normal movement; false means walk as usual. */
    move(dt) {
      const c = world.controller;
      if (mode !== c.mode) { step = null; pan.copy(me.pos); mode = c.mode; }
      if (film) { me.vel.set(0, 0, 0); return true; }
      if (c.mode === 'fly') free(dt, true);
      else if (c.mode === 'swim') {
        if (me.pos.y > (c.waterLevel ?? 0) - 0.6 && !down('ShiftLeft', 'ShiftRight') && me.pitch > -0.3) {
          if (me.pos.y > (c.waterLevel ?? 0)) return false; // out of the water
          me.pos.y = Math.min(me.pos.y, c.waterLevel ?? 0);
        }
        free(dt, true);
        me.pos.y = Math.min(me.pos.y, Math.max(c.waterLevel ?? 0, world.groundAt(me.pos.x, me.pos.z)));
      } else if (c.mode === 'climb') {
        if (!climbing() || (input.move.z >= 0 && me.onGround)) return false;
        me.vel.set(0, -input.move.z * (c.climbSpeed ?? 3.5), 0);
        me.pos.y = Math.max(world.groundAt(me.pos.x, me.pos.z), me.pos.y + me.vel.y * dt);
        // over the top: step forward onto it
        if (!climbing() && input.move.z < 0) { me.pos.x -= Math.sin(me.yaw) * 0.9; me.pos.z -= Math.cos(me.yaw) * 0.9; }
        me.onGround = false;
      } else if (c.mode === 'grid') grid(dt);
      else if (c.mode === 'vehicle') drive(dt);
      else if (c.mode === 'rts' || c.mode === 'spectator') {
        me.vel.set(0, 0, 0);
        const { x, z } = input.move;
        const sin = c.mode === 'rts' ? 0 : Math.sin(me.yaw), cos = c.mode === 'rts' ? 1 : Math.cos(me.yaw);
        const rate = c.speed * 3 * dt;
        pan.x += (x * cos + z * sin) * rate;
        pan.z += (-x * sin + z * cos) * rate;
        if (c.mode === 'spectator') pan.y += ((down('Space') ? 1 : 0) - (down('ShiftLeft') ? 1 : 0) - z * Math.sin(me.pitch)) * rate;
      } else return false;
      return true;
    },

    /** World direction for the movement keys, or null to steer the normal way. */
    steer(x, z) {
      const c = world.controller;
      if (c.mode === 'side' || c.mode === 'fighting') {
        const other = c.mode === 'fighting' ? nearestPlayer() : null;
        if (other) me.yaw = Math.atan2(me.pos.x - other.pos.x, me.pos.z - other.pos.z);
        else face(x, 0);
        return [x, -me.pos.z]; // stay on the z = 0 lane
      }
      if (c.mode === 'iso') {
        const dx = (x + z) * Math.SQRT1_2, dz = (z - x) * Math.SQRT1_2;
        face(dx, dz);
        return [dx, dz];
      }
      return null;
    },

    /** Places the camera for the extra modes; false means the runtime does it. */
    camera(dt) {
      const c = world.controller;
      const camera = world.camera;
      const ease = Math.min(1, dt * 8);
      if (film) {
        const shot = film.shots[film.i];
        film.t += dt;
        const k = Math.min(1, film.t / Math.max(0.1, shot.seconds ?? 2));
        camera.position.lerpVectors(film.from, at.fromArray(shot.at), k * k * (3 - 2 * k));
        camera.lookAt(want.fromArray(shot.look ?? [me.pos.x, me.pos.y + 1, me.pos.z]));
        if (k === 1) {
          film.from.copy(camera.position);
          film.t = 0;
          if (++film.i >= film.shots.length) {
            const { done } = film;
            film = null;
            done?.();
          }
        }
        return true;
      }
      const d = c.distance;
      if (c.mode === 'side') {
        camera.position.set(me.pos.x, me.pos.y + 3, me.pos.z + d * 1.8);
        camera.lookAt(me.pos.x, me.pos.y + 1.4, me.pos.z);
      } else if (c.mode === 'fighting') {
        const other = nearestPlayer();
        const mid = other ? (me.pos.x + other.pos.x) / 2 : me.pos.x;
        const gap = other ? Math.abs(me.pos.x - other.pos.x) : 0;
        camera.position.set(mid, 2.6, clamp(gap * 0.8 + 6, 8, 22));
        camera.lookAt(mid, 1.3, 0);
      } else if (c.mode === 'iso') {
        const r = c.height * 0.7;
        camera.position.set(me.pos.x + r, me.pos.y + r * 1.2, me.pos.z + r);
        camera.lookAt(me.pos);
      } else if (c.mode === 'rts') {
        camera.position.set(pan.x, pan.y + c.height, pan.z + c.height * 0.7);
        camera.lookAt(pan.x, pan.y, pan.z);
      } else if (c.mode === 'spectator') {
        camera.position.set(pan.x, Math.max(pan.y + 4, world.groundAt(pan.x, pan.z) + 1), pan.z);
        camera.rotation.set(me.pitch, me.yaw, 0, 'YXZ');
      } else if (c.mode === 'grid') {
        want.set(me.pos.x, me.pos.y + c.height, me.pos.z + c.height * 0.55);
        camera.position.lerp(want, ease);
        camera.lookAt(camera.position.x, camera.position.y - c.height, camera.position.z - c.height * 0.55);
      } else if (c.mode === 'vehicle' || c.mode === 'follow') {
        const target = c.mode === 'follow' && c.target ? c.target : null;
        const p = target ? target.position : me.pos;
        const yaw = target ? target.rotation.y : me.yaw;
        want.set(p.x + Math.sin(yaw) * d * 1.3, p.y + 3.5, p.z + Math.cos(yaw) * d * 1.3);
        want.y = Math.max(want.y, world.groundAt(want.x, want.z) + 0.5);
        camera.position.lerp(want, Math.min(1, dt * 5));
        camera.lookAt(p.x, p.y + 1.2, p.z);
      } else if (c.mode === 'orbit') {
        const p = c.target ? c.target.position : me.pos;
        const up = clamp(-me.pitch, -0.1, 1.3);
        camera.position.set(p.x + Math.sin(me.yaw) * Math.cos(up) * d, p.y + 1.2 + Math.sin(up) * d, p.z + Math.cos(me.yaw) * Math.cos(up) * d);
        camera.position.y = Math.max(camera.position.y, world.groundAt(camera.position.x, camera.position.z) + 0.35);
        camera.lookAt(p.x, p.y + 1.2, p.z);
      } else return false;
      return true;
    },
  };
}
