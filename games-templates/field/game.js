// @buidl-art {"version":1,"style":"Sunny storybook pasture with rounded cel-shaded kit scenery.","palette":{"base":"#7fce45","secondary":"#3f9dff","accent":"#ff6fae","goal":"#ffd93d","danger":"#f0792f"},"forms":"Rounded trees, toy-scale characters and soft organic landscape; match kit toon materials.","lighting":"Bright blue gradient sky with white clouds and warm kit sun.","motion":"Gentle grass and flower sway; bouncy toy movement.","effects":"Small readable playful effects; amber or orange for new interactive or caution cues.","audio":"Light jump and pickup sounds; leave the pasture calm outside interactions.","hud":"Short friendly top or bottom instructions adapted to keyboard and touch."}
// A big open field. Everything else is yours to wish for.
const EDGE = 74; // players and the ball stay this close to the middle
let told;

export default {
  title: 'Open field',
  setup(world) {
    const { kit } = world;
    told = -Infinity;
    world.controller.action = false; // nothing to swing or shoot; touch players get a button when one is needed
    kit.sky();
    kit.terrain({ size: 160, woods: false });
    kit.grass({ count: 3800, area: 80 });
    kit.flowers({ count: 280, area: 45 });
    // little clumps further out, so the far field has places in it too
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + world.rand() * 0.2, d = 46 + world.rand() * 28;
      kit.flowers({ count: 9, area: { at: [Math.cos(a) * d, Math.sin(a) * d], radius: 2.5 } });
    }
    world.thing('ball', {
      make: () => kit.ball({ radius: 0.65, add: false }),
      state: { x: 0, z: -4 },
      carry: { label: 'Pick up ball' },
      update(ball) {
        const s = ball.state, far = Math.hypot(s.x, s.z);
        if (far > EDGE && !s.by) Object.assign(s, { x: 0, y: 6, z: -4, vx: 0, vy: 0, vz: 0 });
      },
    });
  },
  update(world) {
    const { pos, vel } = world.me;
    const far = Math.hypot(pos.x, pos.z);
    if (far > EDGE) { // a soft, springy edge that says what it is
      const x = pos.x / far, z = pos.z / far;
      pos.x = x * EDGE;
      pos.z = z * EDGE;
      Object.assign(vel, { x: -x * 9, y: 4, z: -z * 9 });
      if (world.time - told > 5) { told = world.time; world.sound('jump'); world.hud.toast('Boing! That is the end of the field.'); }
    }
    if (world.time > 12) world.hud.clear('hello');
    else if (world.input.touch) world.hud.text('hello', 'Walk into the ball to kick it. Tap EMOTE to say hello', 'top');
    else world.hud.text('hello', 'Kick the ball around!  Say hello with 1-4', 'bottom');
  },
};
