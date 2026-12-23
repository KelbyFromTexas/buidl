// A small textured, animated box as a .glb, and a PNG, made from scratch.
import { crc32, deflateSync } from 'node:zlib';

export function png(width = 8, height = 8, claim = width): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(claim, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height, 200);
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

export function glb(edit: (json: any) => void = () => {}, grid = 1): Buffer {
  const position: number[] = [], uv: number[] = [], index: number[] = [];
  // two crossed sheets, `grid` squares a side, 2 m tall
  for (const flip of [0, 1]) {
    const base = position.length / 3;
    for (let y = 0; y <= grid; y++) for (let x = 0; x <= grid; x++) {
      const a = x / grid - 0.5;
      position.push(flip ? 0 : a, (2 * y) / grid, flip ? a : 0);
      uv.push(x / grid, y / grid);
    }
    for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) {
      const i = base + y * (grid + 1) + x;
      index.push(i, i + 1, i + grid + 2, i, i + grid + 2, i + grid + 1);
    }
  }
  const parts = [Buffer.from(new Float32Array(position).buffer), Buffer.from(new Float32Array(uv).buffer), Buffer.from(new Uint32Array(index).buffer),
    Buffer.from(new Float32Array([0, 1]).buffer), Buffer.from(new Float32Array([0, 0, 0, 0, 1, 0]).buffer), png()];
  let at = 0;
  const bufferViews = parts.map((p) => { const v = { buffer: 0, byteOffset: at, byteLength: p.length }; at += p.length + ((4 - (p.length % 4)) % 4); return v; });
  const bin = Buffer.alloc(at);
  parts.forEach((p, i) => p.copy(bin, bufferViews[i]!.byteOffset));
  const n = position.length / 3;
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'box', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }],
    textures: [{ source: 0 }], images: [{ bufferView: 5, mimeType: 'image/png' }],
    animations: [{ name: 'Hop', samplers: [{ input: 3, output: 4 }], channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 2, 0.5] },
      { bufferView: 1, componentType: 5126, count: n, type: 'VEC2' }, { bufferView: 2, componentType: 5125, count: index.length, type: 'SCALAR' },
      { bufferView: 3, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] }, { bufferView: 4, componentType: 5126, count: 2, type: 'VEC3' }],
    bufferViews, buffers: [{ byteLength: bin.length }],
  };
  edit(json);
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + bin.length, 8); head.writeUInt32LE(text.length, 12); head.write('JSON', 16);
  mid.writeUInt32LE(bin.length, 0); mid.write('BIN\0', 4, 'latin1');
  return Buffer.concat([head, text, mid, bin]);
}
