// Textures that take a quarter of the memory (WebGPU, desktop cards). A picture arrives as WebP or JPEG, which a card cannot
// draw from; unpacked it takes 4 bytes a pixel. Here the card itself turns it into BC7, one byte a pixel, while it loads.
// Every block of 4 by 4 gets two colours and 16 steps between them (BC7 mode 6).
const SMALLEST = 256;
const WGSL = /* wgsl */`
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> blocks: array<vec4u>;
@group(0) @binding(2) var<uniform> info: vec4u; // width in blocks, first block, sRGB
var<private> word: array<u32, 4>;
var<private> at: u32 = 0u;
fn put(value: u32, bits: u32) {
  let w = at / 32u; let s = at % 32u;
  word[w] |= value << s;
  if (s + bits > 32u) { word[w + 1u] |= value >> (32u - s); }
  at += bits;
}
struct End { seven: vec4u, p: u32, whole: vec4f }
fn end(c: vec4f, solid: bool) -> End {
  var best: End; var low = 1e9;
  for (var p = select(0u, 1u, solid); p < 2u; p++) {
    let seven = vec4u(clamp(round((c - f32(p)) / 2.0), vec4f(0), vec4f(127))); let whole = vec4f(seven * 2u + p); let d = whole - c; let e = dot(d, d);
    if (e < low) { low = e; best = End(seven, p, whole); }
  }
  return best;
}
@compute @workgroup_size(8, 8) fn encode(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(image); let wide = info.x;
  if (id.x >= wide || id.y >= (size.y + 3u) / 4u) { return; }
  var c: array<vec4f, 16>; var mean = vec4f(0); var solid = true;
  for (var i = 0u; i < 16u; i++) {
    c[i] = round(textureLoad(image, min(id.xy * 4u + vec2u(i % 4u, i / 4u), size - 1u), 0) * 255.0);
    mean += c[i] / 16.0; if (c[i].a < 255.0) { solid = false; }
  }
  // the line through the colours that fits best
  var m: mat4x4f; var axis = vec4f(0);
  for (var i = 0u; i < 16u; i++) { let d = c[i] - mean; m += mat4x4f(d * d.x, d * d.y, d * d.z, d * d.w); if (dot(d, d) > dot(axis, axis)) { axis = d; } }
  for (var i = 0u; i < 6u; i++) { let v = m * axis; let l = length(v); if (l < 1e-4) { break; } axis = v / l; }
  let long = length(axis); if (long > 0.0) { axis /= long; }
  var low = 0.0; var high = 0.0;
  for (var i = 0u; i < 16u; i++) { let t = dot(c[i] - mean, axis); low = min(low, t); high = max(high, t); }
  var a = mean + axis * low; var b = mean + axis * high;
  var A = end(a, solid); var B = end(b, solid); var step: array<u32, 16>;
  for (var turn = 0u; ; turn++) {
    let way = B.whole - A.whole; let far = dot(way, way);
    for (var i = 0u; i < 16u; i++) { step[i] = select(0u, u32(clamp(round(dot(c[i] - A.whole, way) / max(far, 1e-4) * 15.0), 0.0, 15.0)), far > 0.0); }
    if (turn == 1u) { break; }
    // once more, now that it is known which colour lies where
    var aa = 0.0; var ab = 0.0; var bb = 0.0; var ax = vec4f(0); var bx = vec4f(0);
    for (var i = 0u; i < 16u; i++) { let t = f32(step[i]) / 15.0; let s = 1.0 - t; aa += s * s; ab += s * t; bb += t * t; ax += s * c[i]; bx += t * c[i]; }
    let det = aa * bb - ab * ab; if (abs(det) < 1e-4) { break; }
    A = end(clamp((bb * ax - ab * bx) / det, vec4f(0), vec4f(255)), solid); B = end(clamp((aa * bx - ab * ax) / det, vec4f(0), vec4f(255)), solid);
  }
  if (step[0] > 7u) { let t = A; A = B; B = t; for (var i = 0u; i < 16u; i++) { step[i] = 15u - step[i]; } }
  put(64u, 7u);
  for (var k = 0u; k < 4u; k++) { put(A.seven[k], 7u); put(B.seven[k], 7u); }
  put(A.p, 1u); put(B.p, 1u); put(step[0], 3u);
  for (var i = 1u; i < 16u; i++) { put(step[i], 4u); }
  blocks[info.y + id.y * wide + id.x] = vec4u(word[0], word[1], word[2], word[3]);
}
`;
const HALF = /* wgsl */`
@group(0) @binding(0) var above: texture_2d<f32>;
@group(0) @binding(1) var to: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> info: vec4u;
fn light(c: vec4f) -> vec4f { return select(c, vec4f(select(pow((c.rgb + 0.055) / 1.055, vec3f(2.4)), c.rgb / 12.92, c.rgb <= vec3f(0.04045)), c.a), info.z == 1u); }
fn dark(c: vec4f) -> vec4f { return select(c, vec4f(select(1.055 * pow(c.rgb, vec3f(1.0 / 2.4)) - 0.055, c.rgb * 12.92, c.rgb <= vec3f(0.0031308)), c.a), info.z == 1u); }
@compute @workgroup_size(8, 8) fn half(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(to); if (any(id.xy >= size)) { return; }
  let last = textureDimensions(above) - 1u; var sum = vec4f(0);
  for (var i = 0u; i < 4u; i++) { sum += light(textureLoad(above, min(id.xy * 2u + vec2u(i % 2u, i / 2u), last), 0)); }
  textureStore(to, id.xy, dark(sum / 4.0));
}
`;
const made = new WeakMap(); // device -> pipelines

/** One picture with all its smaller sizes, as BC7 blocks. */
export async function blocksOf(device, image, srgb) {
  if (!made.has(device)) {
    const pipe = (code, entryPoint) => device.createComputePipelineAsync({ label: `Textures: ${entryPoint}`, layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint } });
    made.set(device, Promise.all([pipe(WGSL, 'encode'), pipe(HALF, 'half')]));
  }
  const [encode, half] = await made.get(device), { width, height } = image, levels = 1 + Math.floor(Math.log2(Math.max(width, height)));
  const sizes = Array.from({ length: levels }, (_, k) => { const w = Math.max(1, width >> k), h = Math.max(1, height >> k); return { w, h, across: Math.ceil(w / 4), down: Math.ceil(h / 4) }; });
  let total = 0; for (const s of sizes) { s.first = total; total += s.across * s.down; }
  const U = globalThis.GPUTextureUsage, B = globalThis.GPUBufferUsage;
  const texture = device.createTexture({ size: [width, height], format: 'rgba8unorm', mipLevelCount: levels, usage: U.TEXTURE_BINDING | U.STORAGE_BINDING | U.COPY_DST | U.RENDER_ATTACHMENT });
  const blocks = device.createBuffer({ size: total * 16, usage: B.STORAGE | B.COPY_SRC }), back = device.createBuffer({ size: total * 16, usage: B.MAP_READ | B.COPY_DST }), infos = [];
  try {
    device.queue.copyExternalImageToTexture({ source: image }, { texture, premultipliedAlpha: false }, [width, height]);
    const commands = device.createCommandEncoder(), view = (k) => texture.createView({ baseMipLevel: k, mipLevelCount: 1 });
    sizes.forEach((s, k) => {
      const info = device.createBuffer({ size: 16, usage: B.UNIFORM | B.COPY_DST }); infos.push(info);
      device.queue.writeBuffer(info, 0, new Uint32Array([s.across, s.first, srgb ? 1 : 0, 0]));
      const run = (pipe, target, x, y) => {
        const pass = commands.beginComputePass(); pass.setPipeline(pipe);
        pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: target.map((resource, binding) => ({ binding, resource })) }));
        pass.dispatchWorkgroups(Math.ceil(x / 8), Math.ceil(y / 8)); pass.end();
      };
      if (k) run(half, [view(k - 1), view(k), { buffer: info }], s.w, s.h);
      run(encode, [view(k), { buffer: blocks }, { buffer: info }], s.across, s.down);
    });
    commands.copyBufferToBuffer(blocks, 0, back, 0, total * 16);
    device.queue.submit([commands.finish()]);
    await back.mapAsync(globalThis.GPUMapMode.READ);
    const all = new Uint8Array(back.getMappedRange().slice(0));
    return sizes.map((s) => ({ width: s.w, height: s.h, data: all.subarray(s.first * 16, (s.first + s.across * s.down) * 16) }));
  } finally { for (const o of [texture, blocks, back, ...infos]) o.destroy(); }
}

/** Swaps the textures of a loaded model for smaller ones. What cannot be swapped stays. */
export async function squeezeTextures(THREE, renderer, scene, stats = {}) {
  const device = renderer?.backend?.isWebGPUBackend === true && renderer.initialized !== false ? renderer.backend.device : null;
  if (!device?.features.has('texture-compression-bc')) return stats;
  const uses = new Map(); // texture -> [material, slot]
  scene.traverse((o) => { for (const m of o.material ? [o.material].flat() : []) for (const [slot, t] of Object.entries(m)) if (t?.isTexture && !t.isCompressedTexture) { if (!uses.has(t)) uses.set(t, []); uses.get(t).push([m, slot]); } });
  const done = new Map();
  await Promise.all([...uses].map(async ([t, places]) => {
    const image = t.image, w = image?.width, h = image?.height;
    if (!(w >= SMALLEST && h >= SMALLEST) || w % 4 || h % 4 || t.flipY || t.premultiplyAlpha || !t.generateMipmaps || t.magFilter !== THREE.LinearFilter || !(image instanceof globalThis.ImageBitmap)) return;
    const srgb = t.colorSpace === THREE.SRGBColorSpace, key = `${t.source.uuid}|${srgb}`;
    if (!done.has(key)) done.set(key, blocksOf(device, image, srgb));
    const mipmaps = await done.get(key).catch(() => null);
    if (!mipmaps) return;
    const s = new THREE.CompressedTexture(mipmaps, w, h, THREE.RGBA_BPTC_Format, THREE.UnsignedByteType, t.mapping, t.wrapS, t.wrapT, t.magFilter, t.minFilter, t.anisotropy, t.colorSpace);
    s.name = t.name; s.channel = t.channel; s.offset.copy(t.offset); s.repeat.copy(t.repeat); s.center.copy(t.center); s.rotation = t.rotation; s.matrixAutoUpdate = t.matrixAutoUpdate; s.matrix.copy(t.matrix); s.userData = t.userData;
    s.needsUpdate = true;
    for (const [m, slot] of places) m[slot] = s;
    t.dispose(); (stats.closed ??= new Set()).add(image);
    stats.textures = (stats.textures ?? 0) + 1; stats.bytes = (stats.bytes ?? 0) + mipmaps.reduce((n, l) => n + l.data.length, 0); stats.before = (stats.before ?? 0) + Math.round(w * h * 16 / 3);
  }));
  // a picture may still serve a texture that was not swapped
  const kept = new Set([...uses.keys()].filter((t) => uses.get(t).some(([m, slot]) => m[slot] === t)).map((t) => t.image));
  for (const image of stats.closed ?? []) if (!kept.has(image)) image.close();
  delete stats.closed;
  return stats;
}
