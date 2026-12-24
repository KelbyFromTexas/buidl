// Painting takes seconds for large pictures, so it happens here and the page stays quick.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { Mesh } from './mesh.ts';
import { bake } from './paint.ts';
import type { BakeInput } from './paint.ts';

/** How much of the sky each vertex sees past the rest of the model. */
export function occlusion(m: Mesh, all: Mesh[], rays: number): Float32Array {
  let n = 0, t = 0; for (const x of all) { n += x.position.length; t += x.index.length; }
  const position = new Float32Array(n), index = new Uint32Array(t); let p = 0, i = 0;
  for (const x of all) { position.set(x.position, p); for (let q = 0; q < x.index.length; q++) index[i + q] = x.index[q]! + p / 3; p += x.position.length; i += x.index.length; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(position, 3)); g.setIndex(new THREE.BufferAttribute(index, 1)); g.computeBoundingSphere();
  const bvh = new MeshBVH(g), far = g.boundingSphere!.radius * 0.5, near = g.boundingSphere!.radius * 0.002, out = new Float32Array(m.position.length / 3), ray = new THREE.Ray(), at = new THREE.Vector3(), up = new THREE.Vector3(), side = new THREE.Vector3(), other = new THREE.Vector3();
  for (let v = 0; v < out.length; v++) {
    at.fromArray(m.position, v * 3); up.fromArray(m.normal!, v * 3); side.set(Math.abs(up.y) < 0.9 ? 0 : 1, Math.abs(up.y) < 0.9 ? 1 : 0, 0).cross(up).normalize(); other.crossVectors(up, side); let open = 0;
    for (let k = 0; k < rays; k++) { const r = Math.sqrt((k + 0.5) / rays), a = k * 2.39996; ray.direction.copy(up).multiplyScalar(Math.sqrt(1 - r * r)).addScaledVector(side, r * Math.cos(a)).addScaledVector(other, r * Math.sin(a)); ray.origin.copy(at).addScaledVector(up, near); const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, far); open += hit ? Math.sqrt(hit.distance / far) : 1; }
    out[v] = open / rays;
  }
  return out;
}
if (typeof self !== 'undefined' && typeof (self as any).importScripts !== 'undefined' || typeof (globalThis as any).WorkerGlobalScope !== 'undefined') {
  self.onmessage = (e: MessageEvent<{ id: number; input: BakeInput; all: Mesh[] }>) => {
    const { id, input, all } = e.data, post = self.postMessage.bind(self) as (m: unknown, t?: Transferable[]) => void;
    try {
      post({ id, share: 0 }); const shade = occlusion(input.mesh, all, input.mesh.position.length > 120_000 ? 10 : 24);
      const b = bake({ ...input, shade }, (share) => post({ id, share })); post({ id, baked: b }, [b.base.buffer, b.normal.buffer, b.orm.buffer, b.height.buffer]);
    } catch (err) { post({ id, error: (err as Error).message }); }
  };
}
