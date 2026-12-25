"""P1-03：从呼吸姿势起落的招手动作，保留原动作及手动表情。"""
import json
import sys
from math import sin, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Quaternion

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preview
from build import vertices
from motion import rotate


def smooth(t):
    """在起止点保持零速度。"""
    t = min(1., max(0., t))
    return t * t * (3 - 2 * t)


def envelope(f, delay):
    """错开上臂、前臂和手腕的发力、回落时间。"""
    return smooth((f - 9 - delay) / 21) * smooth((85 + delay - f) / 20)


def animate(scene):
    """保留呼吸下半身曲线，用局部旋转替换左臂并加入点头。"""
    rig = scene.objects["WhaleRig"]
    src = bpy.data.actions["V2_Breathe"]
    if "V2_Greet" in bpy.data.actions or tuple(src.frame_range) != (0., 96.):
        raise ValueError("请使用未修改的 P1-02 工程")
    clip = src.copy()
    clip.name = "V2_Greet"
    clip.use_fake_user = True
    rig.animation_data.action = clip
    bones = rig.pose.bones
    for tick in range(193):
        f = tick / 2
        a, b, c = (envelope(f, delay) for delay in (0, 3, 6))
        wave = smooth((f-29)/9) * smooth((70-f)/10) * sin(tau*(f-32)/17)
        for part, angle, turn in (
            ("L_Upperarm", -.96*a, 0.),
            ("L_Forearm", -.78*b + .086*wave, -.13*b),
            ("L_Hand", .38*c + .29*wave, 1.59*c),
            ("Head", .071*a, 0.),
        ):
            bone = bones[part]
            basis = bone.bone.matrix_local.to_quaternion()
            path = bone.path_from_id("rotation_quaternion")
            q = Quaternion([src.fcurves.find(path, index=i).evaluate(f) for i in range(4)])
            rest = basis @ q @ basis.inverted()
            if part == "L_Hand":
                rest = rest.slerp(Quaternion(), c)
            change = Quaternion((0, 1, 0), angle) @ Quaternion((1, 0, 0), turn)
            if part == "L_Upperarm":
                change = Quaternion((1, 0, 0), .41*a) @ change
            rotate(bone, change @ rest, f)
    for f, value in ((0, 0.), (9, 0.), (11, 1.), (15, 0.), (72, 0.), (74, 1.), (79, 0.), (96, 0.)):
        rig["AutoBlink"] = value
        rig.keyframe_insert(data_path='["AutoBlink"]', frame=f)
    for prop in ("AutoLookX", "AutoLookY"):
        rig[prop] = 0.
    scene.frame_start, scene.frame_end = 0, 95
    scene.frame_set(0)


def verify(scene):
    """逐帧检查腕部位移与抬手高度，比较动作两端与待机的网格。"""
    rig = scene.objects["WhaleRig"]
    meshes = [o for o in scene.objects if o.type == "MESH"]
    wrists = []
    ends = []
    for f in range(97):
        scene.frame_set(f)
        wrists.append(tuple(rig.pose.bones["L_Hand"].head))
        if f in (0, 96):
            ends.append(np.vstack([vertices(o) for o in meshes]))
    rig.animation_data.action = bpy.data.actions["V2_Breathe"]
    scene.frame_set(0)
    idle = np.vstack([vertices(o) for o in meshes])
    error = float(np.linalg.norm(np.array(ends)-idle, axis=2).max())
    speed = float(np.linalg.norm(np.diff(wrists, axis=0), axis=1).max())
    height = max(w[2] for w in wrists)
    if not (error < .0001 and speed < .035 and height > .49):
        raise ValueError((error, speed, height))
    rig.animation_data.action = bpy.data.actions["V2_Greet"]
    return dict(idle_error=error, max_step=speed, wrist_height=height)


def build(folder):
    """另存并回读工程，验收后再搭建临时渲染场景。"""
    folder.mkdir(parents=True, exist_ok=False)
    animate(bpy.context.scene)
    path = str(folder / "Whale_V2.blend")
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
    bpy.ops.wm.open_mainfile(filepath=path)
    scene = bpy.context.scene
    report = verify(scene)
    print("RESULT", report, flush=True)
    (folder / "qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    preview.scene, preview.folder = scene, folder
    preview.studio()
    for f in (36, 45, 24, 78):
        scene.frame_set(f)
        preview.shot(str(f), (.04, -.15, .575), (.18, -3, .05), .94)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--")+1]).resolve())
