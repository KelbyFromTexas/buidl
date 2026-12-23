// No Three.js dependency. Positions-only, triangles in a unit primitive centered
// at the origin. Scene descriptors supply dimensions, colors, and transforms.
function triangle(out, a, b, c) { out.push(...a, ...b, ...c); }
function quad(out, a, b, c, d) { triangle(out, a, b, c); triangle(out, a, c, d); }
export function primitiveVertices(shape, segments = 24) {
  const a = 0.5, out = [];
  if (shape === 'plane') quad(out, [-a,-a,0], [a,-a,0], [a,a,0], [-a,a,0]);
  else if (shape === 'box') {
    quad(out, [-a,-a,a], [a,-a,a], [a,a,a], [-a,a,a]);
    quad(out, [a,-a,-a], [-a,-a,-a], [-a,a,-a], [a,a,-a]);
    quad(out, [-a,-a,-a], [-a,-a,a], [-a,a,a], [-a,a,-a]);
    quad(out, [a,-a,a], [a,-a,-a], [a,a,-a], [a,a,a]);
    quad(out, [-a,a,a], [a,a,a], [a,a,-a], [-a,a,-a]);
    quad(out, [-a,-a,-a], [a,-a,-a], [a,-a,a], [-a,-a,a]);
  } else if (shape === 'sphere' && Number.isInteger(segments) && segments >= 8 && segments <= 64) {
    const rows = Math.max(4, Math.floor(segments / 2));
    const point = (x, y) => {
      const phi = x / segments * Math.PI * 2, theta = y / rows * Math.PI;
      return [-a * Math.cos(phi) * Math.sin(theta), a * Math.cos(theta), a * Math.sin(phi) * Math.sin(theta)];
    };
    for (let y = 0; y < rows; y++) for (let x = 0; x < segments; x++) {
      const a = point(x,y), b = point(x,y+1), c = point(x+1,y+1), d = point(x+1,y);
      if (y !== 0) triangle(out, a, b, d);
      if (y !== rows - 1) triangle(out, b, c, d);
    }
  } else throw new TypeError('Unknown primitive shape or tessellation');
  return new Float32Array(out);
}

/** Column-major model matrix, XYZ Euler, dimensions applied on the local axes. */
export function modelMatrix(item, out = new Float32Array(16), offset = 0) {
  const { position, rotation, scale } = item.transform;
  const [rx, ry, rz] = rotation;
  const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz);
  const [sx, sy, sz] = scale.map((n, i) => n * item.size[i]);
  const n = offset;
  out[n] = c * e * sx; out[n+1] = (a*f + b*e*d) * sx; out[n+2] = (b*f - a*e*d) * sx; out[n+3] = 0;
  out[n+4] = -c * f * sy; out[n+5] = (a*e - b*f*d) * sy; out[n+6] = (b*e + a*f*d) * sy; out[n+7] = 0;
  out[n+8] = d * sz; out[n+9] = -b * c * sz; out[n+10] = a*c*sz; out[n+11] = 0;
  out[n+12] = position[0]; out[n+13] = position[1]; out[n+14] = position[2]; out[n+15] = 1;
  return out;
}

function multiply(a, b) {
  const result = new Float32Array(16);
  for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) {
    let v = 0; for (let k = 0; k < 4; k++) v += a[k*4+row] * b[col*4+k];
    result[col*4+row] = v;
  }
  return result;
}
const dot = (a,b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

/** Right-handed perspective with native WebGPU 0..1 clip depth. */
export function viewProjection(camera, aspect) {
  const { right: r, vertical: u, forward: f, position: p, near: n, far: z, fov } = camera;
  const view = [
    r[0],u[0],-f[0],0,
    r[1],u[1],-f[1],0,
    r[2],u[2],-f[2],0,
    -dot(r,p),-dot(u,p),dot(f,p),1,
  ];
  const k = 1 / Math.tan(fov * Math.PI / 360);
  return multiply([k/aspect,0,0,0, 0,k,0,0, 0,0,z/(n-z),-1, 0,0,z*n/(n-z),0], view);
}

export function colorFloats(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, 1];
}
