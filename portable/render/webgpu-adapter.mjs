import { createAssetCache } from './cache.mjs';
import { primitiveVertices, modelMatrix, viewProjection, colorFloats } from './geometry.mjs';

const STRIDE = 20; // 4x4 model matrix followed by RGBA, entirely in the instanced vertex stream
export const PRIMITIVE_WGSL = `
struct Uniforms { vp: mat4x4<f32> };
@group(0) @binding(0) var<uniform> camera: Uniforms;
struct Input {
  @location(0) position: vec3<f32>,
  @location(1) m0: vec4<f32>,
  @location(2) m1: vec4<f32>,
  @location(3) m2: vec4<f32>,
  @location(4) m3: vec4<f32>,
  @location(5) color: vec4<f32>,
};
struct Output { @builtin(position) position: vec4<f32>, @location(0) color: vec4<f32> };
@vertex fn vs(v: Input) -> Output {
  var result: Output;
  let model = mat4x4<f32>(v.m0, v.m1, v.m2, v.m3);
  result.position = camera.vp * model * vec4<f32>(v.position, 1.0);
  result.color = v.color;
  return result;
}
@fragment fn fs(v: Output) -> @location(0) vec4<f32> { return v.color; }
`;
export class WebGPUUnavailableError extends Error {
  constructor(message, { contextClaimed = false, cause } = {}) {
    super(message, { cause }); this.name = 'WebGPUUnavailableError'; this.contextClaimed = contextClaimed;
  }
}

/** Real native WebGPU rendering, not an emulation. Returns a precise failure
 * when the browser/device/pipeline are unavailable; callers can select WebGL.
 * Scope: opaque, unlit primitives with depth testing and per-shape instancing.
 */
export async function createWebGPUAdapter({ canvas, gpu = globalThis.navigator?.gpu, clearColor = '#172032' } = {}) {
  if (!gpu?.requestAdapter || !globalThis.GPUBufferUsage || !globalThis.GPUTextureUsage) throw new WebGPUUnavailableError('Browser WebGPU is unavailable');
  if (!canvas?.getContext) throw new TypeError('WebGPU adapter requires a canvas');
  if (typeof clearColor !== 'string' || !/^#[\da-f]{6}$/i.test(clearColor)) throw new TypeError('Invalid clearColor');
  let device, context, cameraBuffer, depth, claimed = false;
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) throw new WebGPUUnavailableError('No compatible WebGPU adapter');
    device = await adapter.requestDevice();
    if (!device) throw new WebGPUUnavailableError('Could not acquire a WebGPU device');
    const format = gpu.getPreferredCanvasFormat();
    const shader = device.createShaderModule({ code: PRIMITIVE_WGSL });
    const diagnostics = await shader.getCompilationInfo?.();
    const errors = diagnostics?.messages?.filter((m) => m.type === 'error');
    if (errors?.length) throw new Error(errors.map((e) => e.message).join('; '));
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module: shader, entryPoint: 'vs',
        buffers: [
          { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
          { arrayStride: STRIDE * 4, stepMode: 'instance', attributes: [0,1,2,3,4].map((n) => ({ shaderLocation: n+1, offset: n*16, format: 'float32x4' })) },
        ],
      },
      fragment: { module: shader, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });
    // Do expensive checks before claiming canvas context mode. A failed context
    // configuration might require a fresh canvas before selecting WebGL.
    context = canvas.getContext('webgpu');
    if (!context) throw new WebGPUUnavailableError('Canvas WebGPU context is unavailable');
    claimed = true;
    context.configure({ device, format, alphaMode: 'opaque' });
    cameraBuffer = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: cameraBuffer } }] });
    const cache = createAssetCache({ dispose: ({ buffer }) => buffer.destroy() });
    const geometry = new Map(), instances = new Map();
    const clear = colorFloats(clearColor);
    let closed = false, lost = null, lastWidth = 0, lastHeight = 0;
    void device.lost.then((info) => { if (!closed) lost = info?.message || info?.reason || 'WebGPU device lost'; });
    const active = () => { if (closed) throw new Error('WebGPU adapter is disposed'); if (lost) throw new Error(`WebGPU device lost: ${lost}`); };
    const remove = (key) => {
      geometry.get(key)?.release();
      geometry.delete(key);
      instances.get(key)?.buffer.destroy();
      instances.delete(key);
    };
    function meshFor(key, shape, segs) {
      let handle = geometry.get(key);
      if (!handle) {
        handle = cache.acquire(key, () => {
          const data = primitiveVertices(shape, segs);
          const buffer = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
          device.queue.writeBuffer(buffer, 0, data);
          return { buffer, count: data.length / 3 };
        });
        geometry.set(key, handle);
      }
      return handle.value;
    }
    function instanceStream(key, count) {
      let stream = instances.get(key);
      if (!stream || stream.capacity < count) {
        const capacity = 2 ** Math.ceil(Math.log2(Math.max(1, count)));
        const data = new Float32Array(capacity * STRIDE);
        const buffer = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        stream?.buffer.destroy();
        stream = { capacity, data, buffer };
        instances.set(key, stream);
      }
      return stream;
    }
    return {
      kind: 'webgpu-wgsl', canvas,
      resize({ width, height, pixelRatio }) {
        active();
        const limit = device.limits.maxTextureDimension2D;
        const ratio = Math.min(pixelRatio, limit / width, limit / height);
        const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
        if (w === lastWidth && h === lastHeight) return;
        canvas.width = lastWidth = w;
        canvas.height = lastHeight = h;
        depth?.destroy();
        depth = device.createTexture({ size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
      },
      render(frame) {
        active();
        if (!depth) throw new Error('Resize the WebGPU adapter before rendering');
        const { items, viewport, camera, quality } = frame;
        const groups = new Map(), sphereKey = `sphere/${quality.sphereSegments}`;
        // A quality change releases the old sphere buffers, not the entire cache.
        for (const key of geometry.keys()) if (key.startsWith('sphere/') && key !== sphereKey) remove(key);
        for (const item of items) {
          const key = item.shape === 'sphere' ? sphereKey : item.shape;
          let group = groups.get(key);
          if (!group) groups.set(key, (group = []));
          group.push(item);
        }
        device.queue.writeBuffer(cameraBuffer, 0, viewProjection(camera, viewport.width / viewport.height));
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: context.getCurrentTexture().createView(), clearValue: { r: clear[0], g: clear[1], b: clear[2], a: clear[3] }, loadOp: 'clear', storeOp: 'store' }],
          depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bind);
        let triangles = 0;
        for (const [key, group] of groups) {
          const primitive = meshFor(key, group[0].shape, quality.sphereSegments);
          const stream = instanceStream(key, group.length);
          for (let i = 0; i < group.length; i++) {
            modelMatrix(group[i], stream.data, i * STRIDE);
            stream.data.set(colorFloats(group[i].material.color), i * STRIDE + 16);
          }
          device.queue.writeBuffer(stream.buffer, 0, stream.data.subarray(0, group.length * STRIDE));
          pass.setVertexBuffer(0, primitive.buffer);
          pass.setVertexBuffer(1, stream.buffer);
          pass.draw(primitive.count, group.length, 0, 0);
          triangles += primitive.count / 3 * group.length;
        }
        pass.end();
        device.queue.submit([encoder.finish()]);
        return { drawCalls: groups.size, triangles, geometries: cache.stats().entries, instanceBuffers: instances.size };
      },
      dispose() {
        if (closed) return;
        closed = true;
        for (const key of [...geometry.keys()]) remove(key);
        cache.dispose();
        cameraBuffer.destroy();
        depth?.destroy();
        context.unconfigure();
        device.destroy();
      },
    };
  } catch (error) {
    depth?.destroy();
    cameraBuffer?.destroy();
    if (claimed) context?.unconfigure();
    device?.destroy();
    if (error instanceof WebGPUUnavailableError && !claimed) throw error;
    throw new WebGPUUnavailableError(error?.message ?? String(error), { contextClaimed: claimed, cause: error });
  }
}
