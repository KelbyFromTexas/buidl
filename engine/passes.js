// The full-screen passes of the WebGPU renderer, for render-graph.js. Loaded only when a game asks for an effect.
import * as TSL from 'three/tsl';
import { createAmbient } from './ambient.js';
import { createTime } from './time.js';

const { Fn, Loop, uniform, texture, uv, vec4, mix, smoothstep, luminance, float, int, array } = TSL;
const BLUR = [6, 10, 14, 18, 22]; // the kernel widths and weights of UnrealBloomPass, so glow matches WebGL
const WEIGHT = [1, 0.8, 0.6, 0.4, 0.2];

export function createPasses({ THREE, renderer, scene, camera, smooth, compile, finish, shadows, samples = 4 }) {
  const quads = new Map();
  /**
   * A pass that computes one picture from others. `shade` gets a texture node for each of `from` and is built once;
   * the textures behind the nodes are set again before each drawing, since the plan may move them.
   */
  const screen = (name, from, writes, shade, before) => {
    if (!quads.has(name)) {
      const nodes = from.map(() => texture(null)), material = new THREE.NodeMaterial();
      // QuadMesh.render sets this only while it draws, so a shader prepared ahead would never be the one that is used
      material.vertexNode = vec4(TSL.positionGeometry.xy, 0, 1);
      material.name = name; material.depthTest = material.depthWrite = false;
      const quad = new THREE.QuadMesh(material); let root = quad;
      // Three draws a quad past the canvas's samples. What comes after it, like the genie, starts from those and would
      // bring back an old or empty picture, so the last pass is drawn like any other scene.
      if ('screen' in writes) { quad.frustumCulled = false; root = new THREE.Scene(); root.add(quad); }
      quads.set(name, { nodes, material, shade, quad, root });
    }
    const q = quads.get(name);
    const ready = (frame) => {
      from.forEach((f, i) => { q.nodes[i].value = frame.read(...[f].flat()); });
      before?.(frame);
      if (!q.built) { q.material.fragmentNode = q.shade(...q.nodes); q.built = true; }
      q.quad.name = name; return q;
    };
    return { name, reads: from.map((f) => [f].flat()[0]), writes, run: (frame) => { const { root, quad } = ready(frame); renderer.render(root, quad.camera); },
      prepare: (frame) => { const { root, quad } = ready(frame); return compile(root, quad.camera); } };
  };

  const strength = uniform(0), threshold = uniform(1), spread = uniform(0.4);
  const picture = (samples, finished, scale) => ({ name: 'scene', reads: [], writes: { scene: { samples, depth: true } },
    run: (frame) => { finish(finished); try { if (scale) time.nudged(...frame.size('scene'), scale, () => renderer.render(scene, camera)); else renderer.render(scene, camera); } finally { finish(false); } },
    prepare: () => compile(scene, camera) });

  function blur(name, from, to, scale, radius, across) {
    const sigma = radius / 3, weight = (i) => (i < radius ? 0.39894 * Math.exp(-0.5 * i * i / (sigma * sigma)) / sigma : 0);
    const offsets = [], weights = [];
    for (let i = 1; i < radius; i += 2) { // two neighbours in one filtered look-up
      const a = weight(i), b = weight(i + 1);
      offsets.push((i * a + (i + 1) * b) / (a + b)); weights.push(a + b);
    }
    const step = uniform(new THREE.Vector2());
    return screen(name, [from], { [to]: { scale } }, (seen) => Fn(() => {
      const at = uv(), far = array(offsets), much = array(weights), sum = seen.sample(at).rgb.mul(weight(0)).toVar();
      Loop({ start: int(0), end: int(offsets.length), type: 'int', condition: '<' }, ({ i }) => {
        const off = step.mul(far.element(i));
        sum.addAssign(seen.sample(at.add(off)).rgb.add(seen.sample(at.sub(off)).rgb).mul(much.element(i)));
      });
      return vec4(sum, 1);
    })(), (frame) => { const [w, h] = frame.size(to); step.value.set(across ? 1 / w : 0, across ? 0 : 1 / h); });
  }

  function glow() {
    const out = [screen('glow: bright', ['scene'], { bright: { scale: 0.5 } }, (seen) => {
      const safe = seen.clamp(0, 65504); // one infinite or broken pixel would spread over the screen
      return mix(vec4(0), safe, smoothstep(threshold, threshold.add(0.01), luminance(safe.rgb)));
    })];
    let from = 'bright';
    BLUR.forEach((radius, i) => {
      const scale = 0.5 ** (i + 1);
      out.push(blur(`glow: across ${i}`, from, `across${i}`, scale, radius, true), blur(`glow: down ${i}`, `across${i}`, `glow${i}`, scale, radius, false));
      from = `glow${i}`;
    });
    return out;
  }

  const ambient = createAmbient({ THREE, screen, camera, scene, shadows });
  const time = createTime({ THREE, renderer, screen, camera, scene });
  let fxaa = null;
  return {
    strength, threshold, ambient, time,
    async load() { ({ fxaa } = await import('three/addons/tsl/display/FXAANode.js')); return this; },
    /** The passes for the settings that hold now. `scale`: draw at this part of the size and add frames up; 0 for neither. */
    list({ glow: glowing = true, on = {}, smooth: soft = smooth, scale = 0 } = {}) {
      const last = soft || scale ? 'finished' : 'screen';
      // Without glow every material finishes its own colour, as it does without effects, so the picture keeps its look.
      const finished = ambient.finished = !glowing;
      const around = on.ambient || on.mirror || on.air, extra = around ? ambient.reads(on) : [];
      const name = ['ambient', 'mirror', 'air'].filter((k) => on[k]).map((k) => ` and ${k}`).join('');
      const layers = glowing ? BLUR.map((_, i) => `glow${i}`) : [];
      ambient.moving = scale > 0; time.crisp.value = scale < 0.95 ? 0.6 : 0.35;
      const all = [
        picture(scale ? 0 : samples, finished, scale), ...(around ? ambient.passes(on) : []), ...(glowing ? glow() : []),
        screen(`finish${glowing ? ' with glow' : ''}${name}`, ['scene', ...extra, ...layers], { [last]: { type: 'byte' } }, (seen, ...more) => Fn(() => {
          const lights = more.slice(extra.length);
          const light = lights.reduce((sum, l, i) => sum.add(l.rgb.mul(mix(float(WEIGHT[i]), float(1.2 - WEIGHT[i]), spread))), TSL.vec3(0));
          const base = around ? ambient.apply(on, seen, ...more.slice(0, extra.length)) : ambient.plain(seen.rgb);
          if (finished) return vec4(TSL.sRGBTransferOETF(base), 1);
          // three times: UnrealBloomPass does so, and games were tuned with it
          return TSL.renderOutput(vec4(base.add(light.mul(strength).mul(3)), 1), THREE.ACESFilmicToneMapping, THREE.SRGBColorSpace);
        })(), () => { if (around) ambient.fog(scene.fog); }),
        ...(scale ? time.passes : soft ? [screen('smooth edges', ['finished'], { screen: {} }, (seen) => fxaa(seen))] : []),
      ];
      if (!scale || scale === 1) return all;
      return all.map((pass) => ({ ...pass, writes: Object.fromEntries(Object.entries(pass.writes).map(([k, d]) => [k, d.full || k === 'screen' ? d : { ...d, scale: (d.scale ?? 1) * scale }])) }));
    },
    dispose() { for (const { material } of quads.values()) material.dispose(); quads.clear(); ambient.dispose(); time.dispose(); },
  };
}
