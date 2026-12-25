"""P1-02：叠加视线、眨眼和延迟转头，并保留手动表情。"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Quaternion

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preview
from build import vertices
from moods import apply_mood

LENGTH = 192
GAZE = ((0, 0, 0), (24, 0, 0), (28, .62, .21), (51, .56, .17),
        (55, .37, .14), (70, .37, .14), (74, 0, 0), (108, 0, 0),
        (112, -.55, -.27), (139, -.47, -.21), (145, -.13, -.08),
        (162, -.13, -.08), (166, 0, 0), (192, 0, 0))


def overlay(rig):
    """把自动控制叠加到手动值，同步眼皮材质和眼部网格。"""
    for prop in ("Blink", "LookX", "LookY"):
        rig["Auto" + prop] = 0.
    trees = [m.node_tree for m in bpy.data.materials if m.use_nodes]
    for owner in [*bpy.data.shape_keys, *trees]:
        if not owner.animation_data:
            continue
        for curve in owner.animation_data.drivers:
            driver = curve.driver
            expression = driver.expression if driver.type == "SCRIPTED" else driver.variables[0].name
            changed = False
            for var in list(driver.variables):
                target = var.targets[0]
                prop = target.data_path[2:-2]
                if target.id != rig or prop not in ("Blink", "LookX", "LookY"):
                    continue
                auto = driver.variables.new()
                auto.name = "Auto" + prop
                auto.targets[0].id = rig
                auto.targets[0].data_path = f'["{auto.name}"]'
                base = var.name
                # 手动闭眼时不再追加，视线限制在原形态键范围内。
                value = (f"(1-(1-{base})*(1-{auto.name}))" if prop == "Blink"
                         else f"max(-1,min(1,{base}+{auto.name}))")
                expression = expression.replace(base, value)
                changed = True
            if changed:
                driver.type = "SCRIPTED"
                driver.expression = expression


def animate(scene, rig):
    """重复两次呼吸，眼球先到目标，头部滞后并缓慢回正。"""
    source = bpy.data.actions["V2_Breathe"]
    assert tuple(source.frame_range) == (0., 96.) and not rig.animation_data.nla_tracks
    action = source.copy()
    action.name = "V2_Observe"
    action.use_fake_user = True
    rig.animation_data.action = action
    for curve in action.fcurves:
        keys = curve.keyframe_points
        samples = [(k.co.x + 96, k.co.y) for k in keys if k.co.x > 0]
        for frame, value in samples:
            keys.insert(frame, value, options={"FAST"}).interpolation = "LINEAR"
        curve.update()
    head = rig.pose.bones["Head"]
    basis = head.bone.matrix_local.to_quaternion()
    turns = ((0, 0, 0), (27, 0, 0), (42, .115, -.038), (70, .09, -.03),
             (91, 0, 0), (111, 0, 0), (128, -.105, .055), (141, -.09, .045),
             (165, 0, 0), (192, 0, 0))
    channels = [action.fcurves.find(head.path_from_id("rotation_quaternion"), index=i) for i in range(4)]
    for a, b in zip(turns, turns[1:]):
        for tick in range(a[0]*2, b[0]*2):
            t = (tick/2-a[0]) / (b[0]-a[0])
            _, yaw, pitch = np.array(a) + (np.array(b)-a)*t*t*(3-2*t)
            rotation = Quaternion((0, 0, 1), yaw) @ Quaternion((1, 0, 0), pitch)
            q = Quaternion([c.keyframe_points[tick].co.y for c in channels])
            for c, value in zip(channels, basis.inverted() @ rotation @ basis @ q):
                c.keyframe_points[tick].co.y = value
    for c in channels:
        c.update()
    for f, x, y in GAZE:
        for prop, value in (("AutoLookX", x), ("AutoLookY", y)):
            rig[prop] = float(value)
            rig.keyframe_insert(data_path=f'["{prop}"]', frame=f)
    for f, value in [(0, 0.), (23, 0.), (25, 1.), (26, 1.), (30, 0.),
                     (97, 0.), (99, 1.), (103, 0.), (153, 0.), (155, 1.), (160, 0.), (192, 0.)]:
        rig["AutoBlink"] = value
        rig.keyframe_insert(data_path='["AutoBlink"]', frame=f)
    scene.frame_start, scene.frame_end = 0, LENGTH - 1
    scene.frame_set(0)


def verify(scene):
    """回读检查闭眼、左右视线、首尾几何及表情兼容性。"""
    rig = scene.objects["WhaleRig"]
    eye = scene.objects["eye_L"].data.shape_keys.key_blocks
    meshes = [o for o in scene.objects if o.type == "MESH"]
    scene.frame_set(0)
    start = [vertices(o) for o in meshes]
    samples = {}
    for f in (25, 42, 99, 128, 155, LENGTH):
        scene.frame_set(f)
        blink, x = eye["Blink"].value, eye["LookX"].value
        samples[f] = [blink, x]
        if f in (25, 99, 155):
            assert blink > .99 and abs(x) < .001
        elif f == 42:
            assert x > .4
        elif f == 128:
            assert x < -.4
    error = max(float(np.linalg.norm(vertices(o)-p, axis=1).max()) for o, p in zip(meshes, start))
    assert error < .0001
    scene.frame_set(42)
    apply_mood(rig, "happy")
    bpy.context.view_layer.update()
    assert eye["Blink"].value > .99
    apply_mood(rig, "neutral")
    return {"samples": samples, "loop_error": error}


def build(folder):
    """另存工程，回读验证后只在内存里搭建预览灯光。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    assert "V2_Observe" not in bpy.data.actions
    overlay(rig)
    animate(scene, rig)
    path = folder / "Whale_V2.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
    bpy.ops.wm.open_mainfile(filepath=str(path))
    scene = bpy.context.scene
    report = verify(scene)
    print("RESULT", report, flush=True)
    (folder / "qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    preview.scene, preview.folder = scene, folder
    preview.studio()
    scene.render.resolution_x = scene.render.resolution_y = 360
    scene.cycles.samples = 5
    for f in (0, 25, 42, 128):
        scene.frame_set(f)
        preview.shot(str(f), (0, -.15, .66), (0, -3, 0), .74)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--")+1]).resolve())
