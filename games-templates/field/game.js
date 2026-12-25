// @buidl-art {"version":1,"style":"Sunny storybook pasture with rounded cel-shaded kit scenery.","palette":{"base":"#79bd50","secondary":"#509bce","accent":"#ff6fae","goal":"#ffd93d","danger":"#f0792f"},"forms":"Layered sage foothills, sweeping single-color flower drifts and a clean, open central lawn.","lighting":"Bright blue gradient sky with white clouds and warm kit sun.","motion":"Gentle grass and flower sway; bouncy toy movement.","effects":"Small readable playful effects; amber or orange for new interactive or caution cues.","audio":"Light jump and pickup sounds; leave the pasture calm outside interactions.","hud":"Short friendly top or bottom instructions adapted to keyboard and touch."}
// A big open field. Everything else is yours to wish for.
const EDGE = 74; // players and the ball stay this close to the middle
let told;

// Two overlapping hill profiles form one background draw. They never enter the
// playable ground grid; the silhouette looks the same for every room and wish.
function horizon(world) {
  const T = world.THREE, pos = [], rgb = [], idx = [];
  const n = 96;
  for (const [layer, radius, top, base] of [[0, 145, 0xa9c8c3, 0xb0d0ac], [1, 117, 0x83aa97, 0xa6c985]]) {
    const high = new T.Color(top), low = new T.Color(base);
    for (let i = 0; i <= n; i++) {
      const a = i % n * 2 * Math.PI / n, p = a + layer * 1.7;
      const h = 17 + 9 * (1 - layer) + Math.sin(3*p)*6 + Math.cos(5*p)*3 + Math.cos(8*p)*2;
      for (const [y, c] of [[-9, low], [h, high]]) {
        pos.push(Math.cos(a)*radius, y, Math.sin(a)*radius); rgb.push(c.r,c.g,c.b);
      }
      if (i < n) {
        const k = layer * (n + 1) * 2 + i * 2;
        idx.push(k,k+2,k+1,k+1,k+2,k+3);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
  geo.setIndex(idx);
  const hills = new T.Mesh(geo, new T.MeshBasicMaterial({vertexColors:true}));
  hills.name = 'Pasture horizon';
  hills.userData.scenery = true;
  world.add(hills);
}

export default {
  title: 'Open field',
  setup(world) {
    const { kit } = world;
    told = -Infinity;
    world.controller.action = false; // nothing to swing or shoot; touch players get a button when one is needed
    kit.sky({ top: 0x509bce, bottom: 0xe5edcc, sun: 0xffe0af });
    kit.terrain({ size: 160, woods: false, color: 0x79bd50 });
    horizon(world);
    kit.grass({ count: 3800, area: 80 });
    kit.flowers({ count: 180, area: 45, colors: [0xffe6ce, 0xffd25b, 0xc7a2ed] });
    // Color drifts instead of confetti: frame the initial ball and leave the
    // central lane open. A single petal colour per patch means one instanced draw.
    const petals = [0xffdc75, 0xf6efdb, 0xc5a3ef, 0xf69e9f];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.5;
      const d = i % 3 === 0 ? 10 : i % 3 === 1 ? 25 : 49;
      kit.flowers({ count: 27, color: petals[i % 4], scale: 1.15,
        area: { at: [Math.cos(a) * d, Math.sin(a) * d], radius: d < 20 ? 3.1 : 4.5 } });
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
    if (far > EDGE && !world.spectating) { // a soft, springy edge that says what it is
      const x = pos.x / far, z = pos.z / far;
      pos.x = x * EDGE;
      pos.z = z * EDGE;
      Object.assign(vel, { x: -x * 9, y: 4, z: -z * 9 });
      if (world.time - told > 5) { told = world.time; world.sound('jump'); world.hud.toast('Boing! That is the end of the field.'); }
    }
    if (world.spectating || world.time > 12) world.hud.clear('hello');
    else if (world.input.touch) world.hud.text('hello', 'Walk into the ball to kick it. Tap EMOTE to say hello', 'top');
    else world.hud.text('hello', 'Kick the ball around!  Say hello with 1-4', 'bottom');
  },
};
