// The finishing of a look, done on the graphics card once a picture is complete. The same sums as the browser's own
// filters, which Firefox and Safari can take 10 ms and more for on every frame.
const mix = (a, m) => [1 - a + a * m[0], a * m[1], a * m[2], a * m[3], 1 - a + a * m[4], a * m[5], a * m[6], a * m[7], 1 - a + a * m[8]];
const SEPIA = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];
/** Row by row, as in the Filter Effects specification: `sepia` above 0, `hue-rotate` toward blue below. */
export function warmthMatrix(warmth) {
  if (warmth >= 0) return mix(warmth, SEPIA);
  const c = Math.cos(-warmth * 40 * Math.PI / 180), s = Math.sin(-warmth * 40 * Math.PI / 180);
  return [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928, 0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283, 0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072];
}

function onWebgpu(THREE) {
  const { viewportTexture, screenUV, uniform, vec3, vec4, dot, mix: blend, clamp } = THREE.TSL, warm = uniform(new THREE.Matrix3()), rest = uniform(new THREE.Vector3(1, 1, 1)), fit = (n) => clamp(n, 0, 1);
  const material = new THREE.NodeMaterial(); material.depthTest = material.depthWrite = material.toneMapped = false;
  const c = fit(fit(fit(warm.mul(viewportTexture(screenUV).rgb)).mul(rest.x)).sub(0.5).mul(rest.y).add(0.5)).toVar();
  material.fragmentNode = vec4(fit(blend(vec3(dot(c, vec3(0.213, 0.715, 0.072))), c, rest.z)), 1);
  return { material, warm, rest };
}

function onWebgl(THREE) {
  const material = new THREE.ShaderMaterial({
    uniforms: { picture: { value: null }, warm: { value: new THREE.Matrix3() }, rest: { value: new THREE.Vector3(1, 1, 1) } }, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D picture; uniform mat3 warm; uniform vec3 rest; varying vec2 at;
      void main() { vec3 c = clamp(warm * texture2D(picture, at).rgb, 0.0, 1.0); c = clamp(c * rest.x, 0.0, 1.0); c = clamp((c - 0.5) * rest.y + 0.5, 0.0, 1.0);
        gl_FragColor = vec4(clamp(mix(vec3(dot(c, vec3(0.213, 0.715, 0.072))), c, rest.z), 0.0, 1.0), 1.0); }`,
  });
  return { material, warm: material.uniforms.warm, rest: material.uniforms.rest, picture: material.uniforms.picture };
}

export function createGrade({ THREE, renderer }) {
  const { material, warm, rest, picture: shown } = renderer.isWebGPURenderer ? onWebgpu(THREE) : onWebgl(THREE);
  const shape = new THREE.BufferGeometry(); // one triangle over everything
  shape.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); shape.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  // on WebGPU only a quad goes straight to the canvas; anything else first loads the samples, which the passes of glow leave empty
  const mesh = shown ? new THREE.Mesh(shape, material) : new THREE.QuadMesh(material), scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(), size = new THREE.Vector2(); mesh.frustumCulled = false; if (shown) scene.add(mesh);
  let picture = null, drawn = false;
  mesh.onAfterRender = () => { drawn = true; };
  if (renderer.awaited) { mesh.onAfterRender = () => {}; renderer.awaited.set(mesh, () => { drawn = true; }); } // its shaders may take a moment
  return {
    get drawn() { return drawn; },
    /** Colours what is on the canvas now. */
    draw(g) {
      warm.value.set(...warmthMatrix(g.warmth)); rest.value.set(g.brightness, g.contrast, g.saturation);
      if (shown) renderer.getDrawingBufferSize(size); // the WebGPU material takes its copy itself
      if (shown && (!picture || picture.image.width !== size.x || picture.image.height !== size.y)) { picture?.dispose(); picture = new THREE.FramebufferTexture(size.x, size.y); shown.value = picture; }
      if (shown) renderer.copyFramebufferToTexture(picture);
      const { autoClear } = renderer; renderer.autoClear = false;
      try { if (shown) renderer.render(scene, camera); else mesh.render(renderer); } finally { renderer.autoClear = autoClear; }
    },
    dispose() { picture?.dispose(); material.dispose(); shape.dispose(); },
  };
}
