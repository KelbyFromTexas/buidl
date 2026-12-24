// Smooth motion for what another computer moves. Positions arrive a few times a second, unevenly, so
// the track is drawn a little in the past, between the positions it already has. No THREE, no DOM.
// Times are seconds on the receiver's clock.

const KEEP = 8;
const FAR2 = 64; // further than 8 metres in one message is a jump, not a walk
const LATE = 0.25; // how far the schedule may run behind arrival
const PACE = 0.92; // bunched messages are spread out at almost the sending interval, so the schedule catches up
const HOLD = 0.1; // seconds to stand still after the guess ends, before settling on the last known place
const SETTLE = 0.1;
const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createTrack({ interval, maxExtrapolate = 0.1 }) {
  const delay = interval * 1.5;
  const T = new Float64Array(KEEP), X = new Float64Array(KEEP), Y = new Float64Array(KEEP);
  const Z = new Float64Array(KEEP), W = new Float64Array(KEEP);
  const arrays = [T, X, Y, Z, W];
  let count = 0;
  // what was drawn last, and the difference left over when new data changed the path under it
  const last = { x: 0, y: 0, z: 0, yaw: 0 };
  const old = { x: 0, y: 0, z: 0, yaw: 0 };
  const off = { x: 0, y: 0, z: 0, yaw: 0 };
  let lastAt = null, changed = false, blending = false, from = 0, length = 0.1;

  function add(t, x, y, z, yaw) {
    if (count === KEEP) {
      for (const a of arrays) a.copyWithin(0, 1);
      count--;
    }
    T[count] = t; X[count] = x; Y[count] = y; Z[count] = z; W[count] = yaw;
    count++;
  }

  function reset(x, y, z, yaw, t) {
    count = 0;
    add(t, x, y, z, yaw);
    lastAt = null;
    changed = blending = false;
  }

  function push(t, x, y, z, yaw) {
    if (!count) return reset(x, y, z, yaw, t);
    const n = count - 1, at = T[n];
    // a jump, or a clock that was set back
    if ((x - X[n]) ** 2 + (y - Y[n]) ** 2 + (z - Z[n]) ** 2 > FAR2 || t < at - 1) return reset(x, y, z, yaw, t);
    let when = t;
    if (t - at > interval * 2.5 && (x !== X[n] || y !== Y[n] || z !== Z[n] || yaw !== W[n])) {
      // nothing was sent while nothing changed: it stood there until just now
      add(t - interval, X[n], Y[n], Z[n], W[n]);
    } else {
      when = Math.max(t, at + interval * PACE);
      if (when - t > LATE) {
        for (let i = 0; i < count; i++) T[i] -= when - t;
        when = t;
      }
    }
    add(when, x, y, z, yaw);
    changed = true;
  }

  /** The path itself at time t, with no blending. */
  function path(t, out) {
    const at = t - delay, n = count - 1;
    let a = n, b = n, f = 0;
    if (at < T[n]) {
      while (a > 0 && T[a] > at) a--;
      b = T[a] > at ? a : a + 1;
      if (b > a) f = (at - T[a]) / (T[b] - T[a]);
    } else if (n > 0) {
      // out of data: carry on at the last speed for a moment, stand, then settle on the last known place
      const over = at - T[n];
      const ahead = over <= maxExtrapolate + HOLD ? Math.min(over, maxExtrapolate)
        : maxExtrapolate * Math.max(0, 1 - (over - maxExtrapolate - HOLD) / SETTLE);
      a = n - 1;
      f = 1 + ahead / (T[n] - T[a]);
    }
    out.x = X[a] + (X[b] - X[a]) * f;
    // never guess downwards: a landing would sink into the ground
    out.y = f > 1 ? Y[n] + Math.max(0, Y[b] - Y[a]) * (f - 1) : Y[a] + (Y[b] - Y[a]) * f;
    out.z = Z[a] + (Z[b] - Z[a]) * f;
    out.yaw = W[a] + turn(W[b] - W[a]) * f;
  }

  /** Writes x, y, z and yaw into out. False while there is nothing to draw. */
  function sample(t, out) {
    if (!count) return false;
    path(t, out);
    const n = count - 1;
    if (changed && lastAt !== null) {
      // where the new path says we were last time, against where we drew
      path(lastAt, old);
      off.x = last.x - old.x; off.y = last.y - old.y; off.z = last.z - old.z;
      off.yaw = turn(last.yaw - old.yaw);
      const gap = Math.hypot(off.x, off.y, off.z);
      blending = gap > 1e-4 || Math.abs(off.yaw) > 1e-4;
      if (blending) {
        // long enough that catching up or waiting never changes the speed by much
        const speed = n ? Math.hypot(X[n] - X[n - 1], Y[n] - Y[n - 1], Z[n] - Z[n - 1]) / (T[n] - T[n - 1]) : 0;
        from = lastAt;
        length = speed > 0 ? Math.min(0.4, Math.max(0.1, gap / (speed * 0.4))) : 0.1;
      }
    }
    changed = false;
    if (blending) {
      const k = Math.max(0, 1 - (t - from) / length);
      out.x += off.x * k; out.y += off.y * k; out.z += off.z * k;
      out.yaw += off.yaw * k;
      // never step away from the newest known place: wait for the path to catch up instead
      const back = (X[n] - last.x) * (out.x - last.x) + (Y[n] - last.y) * (out.y - last.y) + (Z[n] - last.z) * (out.z - last.z) < -1e-9;
      if (back && t - from < 0.6) {
        out.x = last.x; out.y = last.y; out.z = last.z;
      } else if (!k) blending = false;
    }
    last.x = out.x; last.y = out.y; last.z = out.z; last.yaw = out.yaw;
    lastAt = t;
    return true;
  }

  return {
    delay, push, sample, reset,
    /** True if the last two positions differ. */
    get moving() {
      const n = count - 1;
      return n > 0 && (X[n] !== X[n - 1] || Y[n] !== Y[n - 1] || Z[n] !== Z[n - 1] || W[n] !== W[n - 1]);
    },
  };
}
