// What a playtest wants to know about the picture and cannot see in it: how much of the player is hidden, what is right
// before the camera, whether the body moves its limbs, and which texts cover each other. Test pages only.
const SIDE = [240, 135], NEAR = 0.6, WALKS = ['first', 'third', 'top', 'side', 'iso', 'swim', 'climb', 'fly', 'fighting'];

export function witness({ THREE, renderer, world, webgl }) {
  let target, spare;
  const plain = new THREE.MeshBasicMaterial();

  function pixels(scene, camera) {
    const data = new Uint8Array(SIDE[0] * SIDE[1] * 4);
    renderer.setRenderTarget(target); renderer.clear(); renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, SIDE[0], SIDE[1], data);
    return data;
  }
  /** Pixels of the player when nothing is in the way, and how many of those are really seen. */
  function player(scene, camera, body) {
    if (!webgl || !body || !body.visible) return null;
    target ??= new THREE.WebGLRenderTarget(...SIDE); spare ??= new THREE.Scene();
    const was = [renderer.getRenderTarget(), renderer.shadowMap.autoUpdate, renderer.autoClear, renderer.getClearAlpha()];
    const label = body.userData.label, shown = label?.visible;
    try {
      renderer.shadowMap.autoUpdate = false; renderer.autoClear = true; if (label) label.visible = false;
      const seen = pixels(scene, camera); body.visible = false; const without = pixels(scene, camera); body.visible = true;
      // alone: the same place, nothing else. Not through add(), which would tell the game's listeners.
      const at = scene.children, material = scene.overrideMaterial, back = scene.background, fog = scene.fog, around = scene.environment;
      let alone;
      try { scene.children = [body]; scene.overrideMaterial = plain; scene.background = scene.fog = scene.environment = null; renderer.setClearAlpha(0); alone = pixels(scene, camera); }
      finally { scene.children = at; scene.overrideMaterial = material; scene.background = back; scene.fog = fog; scene.environment = around; }
      let whole = 0, visible = 0;
      for (let i = 0; i < seen.length; i += 4) {
        if (!alone[i + 3]) continue;
        whole++;
        if (Math.abs(seen[i] - without[i]) + Math.abs(seen[i + 1] - without[i + 1]) + Math.abs(seen[i + 2] - without[i + 2]) > 6) visible++;
      }
      return [whole, visible];
    } catch { return null; } finally {
      body.visible = true; if (label) label.visible = shown;
      renderer.setRenderTarget(was[0]); renderer.shadowMap.autoUpdate = was[1]; renderer.autoClear = was[2]; renderer.setClearAlpha(was[3]);
    }
  }

  const ray = new THREE.Raycaster(), spot = new THREE.Vector2(), ball = new THREE.Sphere();
  /** Of 15 places across the screen, how many show something closer than an arm's length. */
  function close(scene, camera, body) {
    const near = [];
    (function walk(o) {
      if (!o.visible || o === body) return;
      if (o.isMesh && o.geometry?.attributes.position && o.material?.opacity !== 0) {
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        ball.copy(o.boundingSphere ?? o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
        if (o.isInstancedMesh || ball.distanceToPoint(camera.position) < NEAR) near.push(o);
      }
      for (const c of o.children) walk(c);
    })(scene);
    let hits = 0;
    if (near.length && near.length < 60) for (const y of [-0.6, 0, 0.6]) for (const x of [-0.8, -0.4, 0, 0.4, 0.8]) {
      ray.setFromCamera(spot.set(x, y), camera); ray.near = camera.near; ray.far = NEAR;
      try { if (ray.intersectObjects(near, false).length) hits++; } catch { /* a shape of the game's own making */ }
    }
    return hits / 15;
  }

  /** One number for how the parts of a body stand to each other. Where the body itself is does not count. */
  function pose(body) {
    let sum = 0, n = 0, k = 1;
    body?.traverse((o) => { if (o === body || o === body.userData.label || n++ > 400) return; const q = o.quaternion, p = o.position; k = (k * 31) % 997; sum += k * (q.x + q.y * 2 + q.z * 3 + p.x + p.y * 2 + p.z * 3); });
    return [n, sum];
  }

  /** Texts on the screen, as their place, letter size and first words. */
  function texts() {
    const found = [];
    for (const root of document.querySelectorAll('#hud, #prompt, #toasts')) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node; found.length < 40 && (node = walk.nextNode());) {
        const words = node.data.trim(), of = node.parentElement; if (!words || !of) continue;
        const range = document.createRange(); range.selectNodeContents(node);
        const r = range.getBoundingClientRect(), style = getComputedStyle(of);
        if (r.width < 2 || r.height < 2 || style.visibility === 'hidden' || !of.checkVisibility?.({ checkOpacity: true })) continue;
        found.push([Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), Math.round(parseFloat(style.fontSize)), words.slice(0, 40)]);
      }
    }
    return found;
  }

  return () => {
    const w = world(), { scene, camera, me } = w, c = w.controller, body = w.avatar?.();
    const n = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0);
    const own = scene.children.includes(body) ? body : null;
    return JSON.stringify({
      mode: String(c.mode).slice(0, 20), walks: WALKS.includes(c.mode) && !w.riding, riding: !!w.riding, frame: +w.frame || 0, time: n(w.time),
      at: [n(me.pos.x), n(me.pos.y), n(me.pos.z)], eye: [n(camera.position.x), n(camera.position.y), n(camera.position.z)],
      ground: n(w.groundAt(me.pos.x, me.pos.z)), player: player(scene, camera, own), close: n(close(scene, camera, own)), pose: pose(own).map(n), texts: texts(),
    });
  };
}
