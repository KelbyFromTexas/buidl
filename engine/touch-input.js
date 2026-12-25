// What a finger on the game means: the move stick, looking around, or a tap that counts as a click.
// No DOM in here; client.js feeds it pointer events and draws the stick.
export const TAP_DISTANCE = 12; // a tap travels less than this, px
export const TAP_TIME = 300; // and lifts sooner than this, ms
export const CLICK_TIME = 60; // how long the click it makes stays down
export const STICK_START = 6; // the stick acts once the finger is this far from its start, px
export const STICK_DELAY = 150; // or has been down this long
export const STICK_RADIUS = 50; // finger travel for full speed, px

export function createTouchInput({
  press, release, stick, stickEnd, look, point,
  now = () => performance.now(),
  later = (fn, ms) => setTimeout(fn, ms),
  cancel = (timer) => clearTimeout(timer),
}) {
  const fingers = new Map(); // pointerId -> {kind, x, y, sx, sy, moved, at, active, timer}
  const clicks = new Map(); // source of a tap's click -> the timer that lets go of it
  const holdsStick = () => [...fingers.values()].some((f) => f.kind === 'stick');

  const steer = (f) => {
    let x = (f.x - f.sx) / STICK_RADIUS, z = (f.y - f.sy) / STICK_RADIUS;
    const len = Math.hypot(x, z);
    if (len > 1) { x /= len; z /= len; }
    stick(x, z);
  };
  const start = (f) => {
    f.active = true;
    cancel(f.timer);
  };
  const drop = (id) => {
    const f = fingers.get(id);
    if (!f) return null;
    fingers.delete(id);
    if (f.kind === 'stick') {
      cancel(f.timer);
      stickEnd();
    }
    return f;
  };

  return {
    /** A finger lands. Only one finger holds the stick; any other one looks around. Returns which it is. */
    down(id, x, y, inStickArea) {
      drop(id);
      const kind = inStickArea && !holdsStick() ? 'stick' : 'look';
      const f = { kind, x, y, sx: x, sy: y, moved: 0, at: now(), active: false, timer: null };
      fingers.set(id, f);
      if (kind === 'stick') f.timer = later(() => { f.active = true; steer(f); }, STICK_DELAY);
      return kind;
    },
    move(id, x, y) {
      const f = fingers.get(id);
      if (!f) return;
      const dx = x - f.x, dy = y - f.y;
      f.x = x;
      f.y = y;
      f.moved += Math.abs(dx) + Math.abs(dy);
      if (f.kind === 'look') return look(x, y, dx, dy);
      if (!f.active && (Math.hypot(x - f.sx, y - f.sy) > STICK_START || now() - f.at >= STICK_DELAY)) start(f);
      if (f.active) steer(f);
    },
    /** A finger leaves. `cancelled` (the browser took it, or input is off) is never a tap. */
    lift(id, x, y, cancelled = false) {
      const f = drop(id); // the stick is let go first
      if (!f || cancelled) return;
      if (f.moved + Math.abs(x - f.x) + Math.abs(y - f.y) >= TAP_DISTANCE || now() - f.at >= TAP_TIME) return;
      // a tap is a click (boards, menus, top-down games)
      point(x, y);
      const source = Symbol('tap');
      press(source);
      clicks.set(source, later(() => { clicks.delete(source); release(source); }, CLICK_TIME));
    },
    /** Lost focus, hidden tab, hand-over: nothing stays down and nothing fires later. */
    releaseAll() {
      for (const id of [...fingers.keys()]) drop(id);
      for (const [source, timer] of clicks) {
        cancel(timer);
        release(source);
      }
      clicks.clear();
    },
  };
}
