"""回读 V2 工程，输出中性光全身与原模、V2 同帧腰部对比，不保存场景改动。"""
import sys
from pathlib import Path
import bmesh
import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import seam_pairs, vertices


def shot(name, target, offset, width):
    """正交相机固定取景，避免前后对比中视角变化。"""
    camera = scene.camera
    camera.location = Vector(target) + Vector(offset)
    camera.rotation_euler = (-Vector(offset)).to_track_quat("-Z", "Y").to_euler()
    camera.data.ortho_scale = width
    scene.render.filepath = str(folder / (name + ".png"))
    bpy.ops.render.render(write_still=True)


def studio():
    """保留源贴图，使用柔光和中性环境检查服装与头发。"""
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 6
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 2
    scene.render.resolution_x = scene.render.resolution_y = 520
    scene.render.resolution_percentage = 100
    scene.world = bpy.data.worlds.new("Neutral")
    scene.world.color = (.42, .46, .54)
    scene.view_settings.view_transform = "AgX"
    bpy.ops.object.camera_add()
    scene.camera = bpy.context.object
    scene.camera.data.type = "ORTHO"
    for pos, power in [((-1, -1.4, 1.8), 55), ((1, .7, 1.4), 75)]:
        bpy.ops.object.light_add(type="AREA", location=pos)
        lamp = bpy.context.object
        lamp.data.energy = power
        lamp.data.size = 1.2
        lamp.rotation_euler = (Vector((0, 0, .5)) - lamp.location).to_track_quat("-Z", "Y").to_euler()


def compare():
    """用全 Hip 蒙皮复现原裙刚性运动，取鞠躬分离最大的样本。"""
    rig = scene.objects["WhaleRig"]
    belt, skirt = scene.objects["belt"], scene.objects["skirt"]
    a, b = seam_pairs(skirt, belt)
    original = skirt.copy()
    original.data = skirt.data.copy()
    scene.collection.objects.link(original)
    bm = bmesh.new()
    bm.from_mesh(original.data)
    # 仅从对照副本移除新增布面，V2 本体与保存的工程均不受影响。
    inner = original.data.materials.find("V2_Inner_Navy")
    if inner < 0:
        raise ValueError("未找到 V2 内侧布料，请检查工程版本")
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index == inner], context="FACES_ONLY")
    bm.to_mesh(original.data)
    bm.free()
    original.vertex_groups.clear()
    original.vertex_groups.new(name="Hip").add(list(range(len(original.data.vertices))), 1, "REPLACE")
    action = bpy.data.actions["Bow_WhaleRig"]
    rig.animation_data_create().action = action
    worst = -1
    for f in np.linspace(*action.frame_range, 13):
        scene.frame_set(int(f), subframe=float(f % 1))
        delta = vertices(original)[a] - vertices(belt)[b]
        distance = np.linalg.norm(delta, axis=1).max()
        if distance > worst:
            worst, frame = distance, f
    scene.frame_set(int(frame), subframe=float(frame % 1))
    center = vertices(belt).mean(axis=0)
    print("BOW", frame, worst, flush=True)
    for name in ("before", "after"):
        original.hide_render = name == "after"
        skirt.hide_render = name == "before"
        shot(name, center, (1.6, -1.8, -.65), .48)


def details():
    """固定近景检查手、鞋袜与鞠躬时可见的发束内侧。"""
    shot("hand", (.205, -.14, .36), (.8, -2.8, .7), .218)
    shot("feet", (0, -.13, .1), (.8, -3, .52), .343)
    rig = scene.objects["WhaleRig"]
    rig.animation_data_create().action = bpy.data.actions["Bow_WhaleRig"]
    scene.frame_set(36)
    center = vertices(scene.objects["belt"]).mean(axis=0)
    shot("bow", center, (1.6, -1.8, -.65), .48)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    folder = Path(args[0]).resolve() if args else Path(bpy.data.filepath).parent
    scene = bpy.context.scene
    studio()
    if args:
        details()
    else:
        shot("front", (0, -.1, .5), (0, -3, 0), 1.09)
        shot("angle", (0, -.1, .5), (1.65, -2.5, .1), 1.09)
        compare()
