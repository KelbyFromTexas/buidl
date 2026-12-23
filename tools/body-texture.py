"""Textures for tools/bake-body.mjs.
  fill in.glb picture.png out.webp size   colours the unused gaps of a texture, which showed as white seams
  grid out.png columns a.png b.png ...    packs small pictures into one"""
import json, struct, sys
import numpy as np
from PIL import Image, ImageDraw

def fill(glb, picture, out, size):
    b = open(glb, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); data = b[28 + n:]
    def read(i, kinds={5126: 'f4', 5123: 'u2', 5125: 'u4'}, wide={'SCALAR': 1, 'VEC2': 2}):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; t = np.dtype(kinds[a['componentType']]); k = wide[a['type']]
        step = v.get('byteStride', t.itemsize * k); at = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.array([np.frombuffer(data, t, k, at + e * step) for e in range(a['count'])])
    img = Image.open(picture).convert('RGB'); w, h = img.size
    used = Image.new('1', (w, h)); draw = ImageDraw.Draw(used)
    for p in j['meshes'][0]['primitives']:
        uv = read(p['attributes']['TEXCOORD_0']) * [w, h]; idx = read(p['indices']).reshape(-1, 3)
        for t in idx: draw.polygon([tuple(uv[i]) for i in t], fill=1)
    px = np.array(img).astype('f4'); keep = np.array(used)
    around = [(0, 1), (0, -1), (1, 0), (-1, 0)]
    for _ in range(3): keep = np.logical_and.reduce([keep] + [np.roll(keep, d, (0, 1)) for d in around])
    px[~keep] = px[keep].mean(0)
    for _ in range(40):  # the edge colours grow outward
        n = sum(np.roll(keep, d, (0, 1)).astype('f4') for d in around); new = ~keep & (n > 0)
        total = sum(np.roll(px * keep[..., None], d, (0, 1)) for d in around); px[new] = total[new] / n[new][:, None]; keep |= new
    Image.fromarray(px.clip(0, 255).astype('u1')).resize((size, size), Image.LANCZOS).save(out, quality=86)

def grid(out, columns, files):
    tiles = [Image.open(f).convert('RGB') for f in files]; w, h = tiles[0].size
    sheet = Image.new('RGB', (w * columns, h * -(-len(tiles) // columns)))
    for i, t in enumerate(tiles): sheet.paste(t, (i % columns * w, i // columns * h))
    sheet.save(out, optimize=True); print(sheet.size)

if sys.argv[1] == 'fill': fill(sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5]))
else: grid(sys.argv[2], int(sys.argv[3]), sys.argv[4:])
