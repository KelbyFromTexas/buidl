import * as THREE from 'three';
import { createAssetCache } from './cache.mjs';

const geometryFor = (shape, segments) => {
  if (shape === 'sphere') return new THREE.SphereGeometry(0.5, segments, Math.max(4, Math.floor(segments / 2)));
  if (shape === 'plane') return new THREE.PlaneGeometry(1, 1);
  return new THREE.BoxGeometry(1, 1, 1);
};

/** Actual Three.js WebGL adapter. An existing renderer can be supplied by a host
 * which owns its lifecycle; otherwise this adapter owns one for the given canvas.
 */
export function createThreeAdapter({ canvas, renderer = null, clearColor = '#172032' } = {}) {
  const owned = !renderer;
  renderer ??= new THREE.WebGLRenderer({ canvas, antialias: true });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(clearColor);
  const camera = new THREE.PerspectiveCamera();
  const geometries = createAssetCache(), materials = createAssetCache();
  const meshes = new Map();
  let closed = false;
  const drop = (entry) => {
    scene.remove(entry.mesh);
    entry.geometry.release();
    entry.material.release();
  };
  return {
    kind: 'three-webgl', canvas: renderer.domElement ?? canvas,
    scene, camera, // optional backend inspection; never exposed to world/game logic
    resize({ width, height, pixelRatio }) {
      if (closed) throw new Error('Three adapter is disposed');
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
    },
    render(frame) {
      if (closed) throw new Error('Three adapter is disposed');
      const { camera: c, viewport, quality, items, liveIds } = frame;
      camera.position.fromArray(c.position);
      camera.up.fromArray(c.up);
      camera.lookAt(...c.target);
      if (camera.fov !== c.fov || camera.near !== c.near || camera.far !== c.far || camera.aspect !== viewport.width / viewport.height) {
        camera.fov = c.fov; camera.near = c.near; camera.far = c.far; camera.aspect = viewport.width / viewport.height;
        camera.updateProjectionMatrix();
      }
      const drawn = new Set();
      for (const item of items) {
        drawn.add(item.id);
        const key = item.shape === 'sphere' ? `sphere/${quality.sphereSegments}` : item.shape, color = item.material.color;
        let entry = meshes.get(item.id);
        if (!entry) {
          const geometry = geometries.acquire(key, () => geometryFor(item.shape, quality.sphereSegments));
          const material = materials.acquire(color, () => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
          const mesh = new THREE.Mesh(geometry.value, material.value);
          mesh.name = item.id;
          // Culling already happened in portable core; neither backend gets to decide which
          // primitives are included or excluded a second time.
          mesh.frustumCulled = false;
          entry = { mesh, geometry, material };
          meshes.set(item.id, entry);
          scene.add(mesh);
        } else {
          if (entry.geometry.key !== key) {
            const next = geometries.acquire(key, () => geometryFor(item.shape, quality.sphereSegments));
            entry.geometry.release(); entry.geometry = next; entry.mesh.geometry = next.value;
          }
          if (entry.material.key !== color) {
            const next = materials.acquire(color, () => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
            entry.material.release(); entry.material = next; entry.mesh.material = next.value;
          }
        }
        entry.mesh.visible = true;
        entry.mesh.position.fromArray(item.transform.position);
        entry.mesh.rotation.set(...item.transform.rotation, 'XYZ');
        const [x, y, z] = item.transform.scale;
        const [sx, sy, sz] = item.size;
        entry.mesh.scale.set(x * sx, y * sy, z * sz);
      }
      for (const [id, entry] of meshes) {
        if (!liveIds.has(id)) { drop(entry); meshes.delete(id); }
        else if (!drawn.has(id)) entry.mesh.visible = false;
      }
      renderer.render(scene, camera);
      return { drawCalls: renderer.info?.render?.calls ?? items.length, triangles: renderer.info?.render?.triangles ?? null,
        geometries: geometries.stats().entries, materials: materials.stats().entries, retainedMeshes: meshes.size };
    },
    dispose() {
      if (closed) return;
      closed = true;
      for (const entry of meshes.values()) drop(entry);
      meshes.clear();
      geometries.dispose();
      materials.dispose();
      if (owned) renderer.dispose();
    },
  };
}
