"""P1-04：给原有连指网格增加双手十根指骨，保留手动姿势控制。"""
import json
import sys
from math import exp, sin, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preview
from build import vertices
from greeting import smooth, envelope
from motion import rotate

# P1-03 静姿截面，单位为 1/1000 身高。右手整体更长，指尖略有非对称。
DIGITS = (
    ("Thumb", (215, -172, 341), (236, -187, 329), .10, -.09),
    ("Index", (239, -169, 348), (266, -171, 349), .17, -.12),
    ("Middle", (240, -156, 340), (271, -156, 338), .21, -.025),
    ("Ring", (239, -145, 334), (264, -145, 332), .26, .064),
    ("Little", (234, -134, 332), (253, -131, 327), .30, .16),
)
SIDES = (("L", 1, 0), ("R", -1, 8.5))
CLIPS = ("V2_Breathe", "V2_Walk", "V2_Observe", "V2_Greet")


def add_bones(rig):
    """在手骨下创建非连接短指骨，不改变原骨架的父子关系。"""
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bones = rig.data.edit_bones
    try:
        for side, sign, offset in SIDES:
            for name, base, tip, _, _ in DIGITS:
                bone = bones.new(f"{side}_{name}")
                bone.parent = bones[f"{side}_Hand"]
                bone.head, bone.tail = [Vector((sign*(x+offset), y, z))/1000
                                        for x, y, z in (base, tip)]
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")


def bind(obj, side, sign, offset):
    """按指尖横截面分摊手部权重，袖边减少随腕扭转的比例。"""
    hand = obj.vertex_groups[side+"_Hand"]
    fore = obj.vertex_groups[side+"_Forearm"]
    groups = [obj.vertex_groups.new(name=side+"_"+d[0]) for d in DIGITS]
    for v in obj.data.vertices:
        x, y, z = v.co * 1000
        x = x*sign-offset
        if x < 175:
            continue
        weights = {g.group: g.weight for g in v.groups}
        h, f = weights.get(hand.index, 0.), weights.get(fore.index, 0.)
        if h+f < .001:
            continue
        # 袖边与手掌共用部分截面，避免按 EDIT_hand 硬切造成接缝。
        cuff = smooth((z-354)/16) * smooth((240-x)/12)
        h *= 1 - .56*cuff
        h += (weights.get(hand.index, 0.)+f-h)*smooth((x-218)/26)*(1-cuff)
        distances = [(y-ty)**2+(z-tz)**2 for _, _, (_, ty, tz), _, _ in DIGITS[1:]]
        nearest = min(distances)
        scores = [exp((nearest-d)/55) for d in distances]
        thumb = smooth((-y-173)/9)*smooth((345-z)/10)*smooth((242-x)/9)
        fingers = smooth((x-231)/21)
        scale = (1-thumb)*fingers/sum(scores)
        ratios = [thumb*smooth((x-213)/18), *(s*scale for s in scores)]
        ratios = [r if r > .00001 else 0. for r in ratios]
        fore.add([v.index], max(0., weights.get(hand.index, 0.)+f-h), "REPLACE")
        hand.add([v.index], max(0., h*(1-sum(ratios))), "REPLACE")
        for group, ratio in zip(groups, ratios):
            if ratio:
                group.add([v.index], h*ratio, "REPLACE")


def animate(rig):
    """待机放松，抬腕后依次舒展，回落时小指先合拢。"""
    for name in CLIPS:
        action = bpy.data.actions[name]
        rig.animation_data.action = action
        end = int(action.frame_range[1])
        cycles = 2 if name == "V2_Observe" else 1
        for frame in range(end+1):
            for side, sign, _ in SIDES:
                for i, (digit, _, _, curl, spread) in enumerate(DIGITS):
                    opened = envelope(frame, 5-i) if side == "L" and name == "V2_Greet" else 0.
                    phase = tau*frame*cycles/end
                    bend = curl*(1-opened)*(.92+.08*sin(phase-i*.29))
                    q = Quaternion((0, 0, 1), sign*spread*opened)
                    q @= Quaternion((0, .86, -.51), sign*bend)
                    rotate(rig.pose.bones[side+"_"+digit], q, frame)


def verify(scene, original):
    """回读后校验骨架、动作、贴图、双臂权重和四段循环。"""
    rig = scene.objects["WhaleRig"]
    arms = [scene.objects["arm_"+s] for s, _, _ in SIDES]
    if (set(bpy.data.actions.keys()) != original or len(rig.data.bones) != 56
            or sum(bool(i.packed_file) for i in bpy.data.images) != 3):
        raise ValueError("动作、骨骼或贴图数量异常")
    report = {}
    for obj in arms:
        for digit, *_ in DIGITS:
            group = obj.vertex_groups[obj.name[-1]+"_"+digit]
            if not any(g.group == group.index and g.weight > .5 for v in obj.data.vertices for g in v.groups):
                raise ValueError(f"指骨缺少主导顶点：{group.name}")
        names = {g.index for g in obj.vertex_groups if g.name in rig.data.bones}
        errors = [abs(sum(g.weight for g in v.groups if g.group in names)-1) for v in obj.data.vertices]
        report[obj.name] = max(errors)
        if max(errors) > .001:
            raise ValueError(report)
    for name in CLIPS:
        action = bpy.data.actions[name]
        rig.animation_data.action = action
        scene.frame_set(0)
        start = np.vstack([vertices(o) for o in arms])
        scene.frame_set(int(action.frame_range[1]))
        delta = np.vstack([vertices(o) for o in arms])-start
        report[name] = float(np.linalg.norm(delta, axis=1).max())
        if not report[name] < .0001:
            raise ValueError(report)
    return report


def build(folder):
    """另存新工程，生成固定帧的腕部跟拍特写。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    if len(rig.data.bones) != 46 or rig.animation_data.action.name != "V2_Greet":
        raise ValueError("请使用 P1-03 招手工程")
    original = set(bpy.data.actions.keys())
    add_bones(rig)
    for side in SIDES:
        bind(scene.objects["arm_"+side[0]], *side)
    animate(rig)
    scene.frame_set(0)
    target = str(folder/"Whale_V2.blend")
    bpy.ops.wm.save_as_mainfile(filepath=target, compress=True)
    bpy.ops.wm.open_mainfile(filepath=target)
    scene = bpy.context.scene
    report = verify(scene, original)
    print("RESULT", report, flush=True)
    (folder/"qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    preview.scene, preview.folder = scene, folder
    preview.studio()
    for f in (36, 45, 0, 78):
        scene.frame_set(f)
        wrist = scene.objects["WhaleRig"].pose.bones["L_Hand"].head
        preview.shot(str(f), wrist, (.35, -3, .1), .186)


if __name__ == "__main__":
    if "--" not in sys.argv or sys.argv.index("--")+1 >= len(sys.argv):
        raise SystemExit("请在 -- 后指定新的输出目录")
    build(Path(sys.argv[sys.argv.index("--")+1]).resolve())
