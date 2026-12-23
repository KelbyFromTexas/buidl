# Run by the server inside Blender: makes a model light and well placed for a game.
# blender -b --factory-startup --python-exit-code 1 -P tidy.py -- in.glb out.glb triangles texture_size
import sys
import bpy

source, target, budget, side = sys.argv[sys.argv.index("--") + 1:]
budget, side = int(budget), int(side)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source)

meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
if not meshes:
    raise SystemExit("no mesh")
for o in meshes:
    if o.data.shape_keys:
        continue  # merging points would break face shapes
    bpy.context.view_layer.objects.active = o
    weld = o.modifiers.new("weld", "WELD")
    weld.merge_threshold = max(o.dimensions) * 1e-5 or 1e-6
    bpy.ops.object.modifier_move_to_index(modifier=weld.name, index=0)
    bpy.ops.object.modifier_apply(modifier=weld.name)

def triangles(o):
    o.data.calc_loop_triangles()
    return len(o.data.loop_triangles)

total = sum(triangles(o) for o in meshes)
if total > budget:
    for o in meshes:
        if o.data.shape_keys:
            continue
        bpy.context.view_layer.objects.active = o
        cut = o.modifiers.new("cut", "DECIMATE")
        cut.ratio = budget / total
        cut.use_collapse_triangulate = True
        bpy.ops.object.modifier_move_to_index(modifier=cut.name, index=0)
        bpy.ops.object.modifier_apply(modifier=cut.name)

for image in bpy.data.images:
    w, h = image.size
    if max(w, h) > side:
        image.scale(max(1, w * side // max(w, h)), max(1, h * side // max(w, h)))

bpy.ops.export_scene.gltf(filepath=target, export_format="GLB", export_animations=True, export_apply=False)
