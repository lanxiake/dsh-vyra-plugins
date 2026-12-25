"""P1-05：在 P1-04 副本上调整步态和招手，保留指骨及其余动作。"""
import json
import sys
from math import cos, sin, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import digits
import greeting
import motion
import preview
from build import vertices
from motion import PERIOD, STANCE, WALK, rotate


def walk(scene, rig, floor):
    """支撑脚保持原速，摆动脚先屈膝后伸展，肘腕延迟跟随肩部。"""
    rig.animation_data.action = bpy.data.actions[WALK]
    bones = rig.pose.bones
    for tick in range(2 * PERIOD + 1):
        f = tick / 2
        phase = tau * f / PERIOD
        sway = sin(phase - .13)
        shift = Vector((.012 * sway, 0, -.0145 - .0045 * cos(2 * phase - .85)))
        hip = bones["Hip"]
        hip.location = hip.bone.matrix_local.to_quaternion().inverted() @ shift
        hip.keyframe_insert("location", frame=f, group="Hip")
        for side, sign, offset in (("L", 1, 0), ("R", -1, PERIOD // 2)):
            local = (f + offset) % PERIOD
            t = max(0., (local - STANCE) / (PERIOD - STANCE))
            along = motion.step(local)[0]
            lift = sin(t * tau / 2) ** 2
            height = .03 * lift * (1 + .22 * sin(tau * t))
            pitch = .24 * sin(tau * t) * lift
            # 正俯仰使鞋尖下压，绕踝旋转同时带动鞋底前后移动。
            ankle = bones[side + "_Foot"].bone.head_local
            target = ankle + Vector((sign * .003 * lift, along - .010, height - floor[side]))
            motion.solve_leg(bones, side, shift, target, pitch, f)
            p = tau * local / PERIOD
            swing = .28 * cos(p - .10)
            bend = -.128 + .105 * cos(p - .68) - .034 * sin(2 * p - .45)
            rotate(bones[side + "_Upperarm"], Quaternion((1, 0, 0), .18 + swing)
                   @ Quaternion((0, 1, 0), -sign * (.04 + .035 * cos(2*p))), f)
            rotate(bones[side + "_Forearm"], Quaternion((1, 0, 0), bend), f)
            rotate(bones[side + "_Hand"], Quaternion((1, 0, 0), .069 * cos(p - 1.05))
                   @ Quaternion((0, 1, 0), sign * (.78 + .045 * sin(p - .75))), f)


def palm_normal(bones):
    """由食指至小指的横轴与中指方向求左手掌面法线。"""
    across = bones["L_Little"].head - bones["L_Index"].head
    forward = bones["L_Middle"].tail - bones["L_Middle"].head
    return across.cross(forward).normalized()


def greet(scene, rig):
    """抵消旧的手部纵轴扭转，按原抬腕包络翻掌，不改变挥动轨迹。"""
    action = bpy.data.actions["V2_Greet"]
    rig.animation_data.action = action
    hand = rig.pose.bones["L_Hand"]
    basis = hand.bone.matrix_local.to_quaternion()
    path = hand.path_from_id("rotation_quaternion")
    curves = [action.fcurves.find(path, index=i) for i in range(4)]
    samples = [(k / 2, Quaternion([c.evaluate(k / 2) for c in curves])) for k in range(193)]
    for f, q in samples:
        turn = Quaternion((1, 0, 0), -2.65 * greeting.envelope(f, 6))
        rotate(hand, basis @ q @ basis.inverted() @ turn, f)
    # 在角色坐标系校准掌面，再把修正转回父骨空间，保留少量自然侧倾。
    corrected = []
    for f, _ in samples:
        scene.frame_set(int(f), subframe=f % 1)
        parent = hand.parent
        orient = parent.matrix.to_quaternion() @ parent.bone.matrix_local.to_quaternion().inverted()
        delta = palm_normal(rig.pose.bones).rotation_difference(Vector((0, -1, 0)))
        weight = .84 * greeting.smooth((f-26)/10) * greeting.smooth((81-f)/10)
        local = orient.inverted() @ Quaternion().slerp(delta, weight) @ orient
        corrected.append((f, local @ basis @ hand.rotation_quaternion @ basis.inverted()))
    for f, change in corrected:
        rotate(hand, change, f)


def palm(scene, rig):
    """检查整个挥动段的掌面与角色正面负 Y 轴的点积。"""
    rig.animation_data.action = bpy.data.actions["V2_Greet"]
    bones = rig.pose.bones
    scores = []
    for f in range(36, 72):
        scene.frame_set(f)
        scores.append(-palm_normal(bones).y)
    return [min(scores), max(scores)]


def build(folder):
    """另存并回读，核对原动作、贴图、鞋底、掌心和循环接缝。"""
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    original = set(bpy.data.actions.keys())
    if len(rig.data.bones) != 56 or scene.render.fps / scene.render.fps_base != 24:
        raise ValueError("需要 24 fps 的 P1-04 工程")
    folder.mkdir(parents=True, exist_ok=False)
    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    points = vertices(scene.objects["legs"])
    masks = motion.shoe_masks(points)
    floor = {side: float(points[m, 2].min()) for side, m in masks.items()}
    rig.data.pose_position = "POSE"
    before = palm(scene, rig)
    print("BASELINE", before, motion.check(scene, masks, WALK), flush=True)
    greet(scene, rig)
    walk(scene, rig, floor)
    scene.frame_start, scene.frame_end = 0, PERIOD - 1
    scene.frame_set(0)
    path = str(folder / "Whale_V2.blend")
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
    bpy.ops.wm.open_mainfile(filepath=path)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    report = {"arms": digits.verify(scene, original), "walk": motion.check(scene, masks, WALK),
              "before": before, "palm": palm(scene, rig), "greet": greeting.verify(scene)}
    print("RESULT", report, flush=True)
    (folder / "qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    if report["palm"][0] < .85 or not all(np.isfinite(n) and abs(n) <= .001
                                          for n in report["walk"].values()):
        raise ValueError("掌心朝向或步态超限")
    preview.scene, preview.folder = scene, folder
    preview.studio()
    for f in (36, 45):
        scene.frame_set(f)
        preview.shot(str(f), rig.pose.bones["L_Hand"].head, (.35, -3, .1), .186)
    rig.animation_data.action = bpy.data.actions[WALK]
    scene.render.resolution_x = scene.render.resolution_y = 360
    scene.cycles.samples = 3
    for f in (0, 6, 12, 18):
        scene.frame_set(f)
        preview.shot(f"walk-{f:02}", (0, -.1, .49), (2.3, -2, .1), 1.1)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
