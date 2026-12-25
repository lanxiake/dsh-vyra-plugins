"""P1-10：插件生活交互动作。新烘焙真正离地的 V2_Jump，并把原库生活动作复制为贴地、表情中性的运行时版本。"""
import json
import sys
from math import pi, sin
from pathlib import Path

import bpy
import numpy as np
from mathutils import Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import motion
import preview
import transitions as tr
from build import vertices
from greeting import smooth
from motion import IDLE, rotate

JUMP = "V2_Jump"
JUMP_LENGTH = 36
TAKEOFF, LANDING = 12, 24
AIR_HEIGHT = .11
# 运行时名 → 原库动作；复制后做贴地修正与表情中性化，原动作保持不变
LEGACY = {
    "Bow": "Bow_WhaleRig",
    "Eat": "Eat_WhaleRig",
    "Type": "Phone_Idle_WhaleRig",
    "Sleep": "Tired_WhaleRig",
    "Talk": "Talking_1_WhaleRig",
    "Nod": "Nod_WhaleRig",
    "Laugh": "Laugh_WhaleRig",
}
NEUTRAL_PROPS = ("AutoBlink", "AutoLookX", "AutoLookY", "HairLag", "HemLag")


def curve(keys, f):
    """在 (帧, 值) 关键点之间做零速平滑插值，首尾外保持常量。"""
    if f <= keys[0][0]:
        return keys[0][1]
    for (f0, v0), (f1, v1) in zip(keys, keys[1:]):
        if f <= f1:
            return v0 + (v1 - v0) * smooth((f - f0) / (f1 - f0))
    return keys[-1][1]


def hip_height(f):
    """骨盆相对待机的竖直偏移：蓄力下蹲 → 蹬伸 → 抛物线腾空 → 落地缓冲 → 回正。"""
    if f < 8:
        return -.034 * smooth(f / 8)
    if f < TAKEOFF:
        return -.034 + .038 * smooth((f - 8) / 4)
    if f < LANDING:
        t = (f - TAKEOFF) / (LANDING - TAKEOFF)
        return .004 + 4 * AIR_HEIGHT * t * (1 - t)
    if f < 28:
        return .004 - .036 * smooth((f - LANDING) / 4)
    return -.032 * (1 - smooth((f - 28) / (JUMP_LENGTH - 28)))


def air_lift(f):
    """双脚离地高度：仅腾空段非零，额外带一点收腿。"""
    if not TAKEOFF < f < LANDING:
        return 0.
    t = (f - TAKEOFF) / (LANDING - TAKEOFF)
    return 4 * AIR_HEIGHT * t * (1 - t) + .03 * sin(pi * t)


def bake_jump(rig, floor):
    """腿部解析 IK 锁地/腾空，上身与手臂按蓄力-腾空-缓冲节奏摆动，尾巴和发裙按骨盆速度滞后跟随。"""
    scene = bpy.context.scene
    bones = rig.pose.bones
    hip = bones["Hip"]
    basis = hip.bone.matrix_local.to_quaternion()
    rig.animation_data.action = bpy.data.actions[IDLE]
    scene.frame_set(0)
    base = basis @ Vector(hip.location)
    action = bpy.data.actions.new(JUMP)
    action.use_fake_user = True
    rig.animation_data.action = action
    arm = ((0, .14), (8, .62), (13, -1.0), (19, -1.15), (25, -.2), (29, .3), (36, .14))
    elbow = ((0, -.095), (8, -.22), (14, -.38), (24, -.16), (36, -.095))
    lean = ((0, 0.), (8, .18), (12, -.05), (18, -.08), (24, .05), (28, .15), (36, 0.))
    for tick in range(JUMP_LENGTH * 2 + 1):
        f = tick / 2
        shift = base + Vector((0, 0, hip_height(f)))
        hip.location = basis.inverted() @ shift
        hip.keyframe_insert("location", frame=f, group="Hip")
        lift = air_lift(f)
        t = (f - TAKEOFF) / (LANDING - TAKEOFF)
        pitch = .18 * sin(pi * t) if lift else 0.
        for side, sign in (("L", 1), ("R", -1)):
            ankle = bones[side + "_Foot"].bone.head_local
            motion.solve_leg(bones, side, shift, ankle + Vector((0, 0, lift - floor[side])), pitch, f)
            rotate(bones[side + "_Upperarm"], Quaternion((1, 0, 0), curve(arm, f)), f)
            rotate(bones[side + "_Forearm"], Quaternion((1, 0, 0), curve(elbow, f)), f)
            rotate(bones[side + "_Hand"], Quaternion((0, 1, 0), sign * .79), f)
        bend = curve(lean, f)
        rotate(bones["Spine01"], Quaternion((1, 0, 0), .35 * bend), f)
        rotate(bones["Spine02"], Quaternion((1, 0, 0), bend), f)
        rotate(bones["Head"], Quaternion((1, 0, 0), -.55 * bend), f)
        for j in range(1, 6):
            whip = float(np.clip((hip_height(f - 1.5 * j) - hip_height(f)) * 3.2, -.4, .4))
            rotate(bones[f"Tail{j:02}"], Quaternion((1, 0, 0), whip), f)
        for prop, lag, gain in (("HairLag", 2., 9.), ("HemLag", 1., 7.)):
            rig[prop] = float(np.clip((hip_height(f - lag) - hip_height(f)) * gain, -1, 1))
            rig.keyframe_insert(data_path=f'["{prop}"]', frame=f, group="Follow")
    for prop in ("AutoBlink", "AutoLookX", "AutoLookY"):
        rig[prop] = 0.
        rig.keyframe_insert(data_path=f'["{prop}"]', frame=0, group="Face")
    settle_to_idle(action, 28)
    return action


def settle_to_idle(action, first):
    """从 first 帧起把上身/尾巴/跟随通道平滑并到待机第 0 帧；腿和骨盆由 IK 自行收敛，混合会让鞋底滑动。"""
    idle = tr.channels(IDLE)
    for key, fc in tr.channels(action.name).items():
        if key not in idle or any(part in key[0] for part in ("_Thigh", "_Calf", "_Foot", '"Hip"')):
            continue
        target = idle[key].evaluate(0)
        frames = np.array([p.co[0] for p in fc.keyframe_points])
        values = np.array([p.co[1] for p in fc.keyframe_points])
        weights = np.array([smooth((f - first) / (JUMP_LENGTH - first)) for f in frames])
        tr.write(action, key, frames, values * (1 - weights) + target * weights, existing=fc)


def grounded_copy(scene, rig, masks, name, source):
    """复制原动作，逐帧把最低鞋底点对齐到静姿地面，并写入中性表情/跟随通道。"""
    action = bpy.data.actions[source].copy()
    action.name = name
    action.use_fake_user = True
    rig.animation_data.action = action
    legs = scene.objects["legs"]
    hip = rig.pose.bones["Hip"]
    basis = hip.bone.matrix_local.to_quaternion()
    path = hip.path_from_id("location")
    start, end = action.frame_range
    frames = np.arange(int(start), int(np.ceil(end)) + 1, dtype=float)
    locations = []
    for f in frames:
        scene.frame_set(int(f))
        sole = min(vertices(legs)[masks[s]][:, 2].min() for s in ("L", "R"))
        shift = basis @ Vector(hip.location) + Vector((0, 0, masks["rest"] - sole))
        locations.append(tuple(basis.inverted() @ shift))
    channels = tr.channels(name)
    for i in range(3):
        tr.write(action, (path, i), frames, [loc[i] for loc in locations], existing=channels.get((path, i)))
    for prop in NEUTRAL_PROPS:
        key = (f'["{prop}"]', 0)
        tr.write(action, key, frames[[0, -1]], [0., 0.], existing=channels.get(key))
    return action


def verify_jump(scene, masks):
    """地面段鞋底漂移 < 1 mm、全程不穿地、腾空峰值鞋底离地 > 8 cm、首尾回到待机姿势。"""
    rig = scene.objects["WhaleRig"]
    legs = scene.objects["legs"]
    rig.animation_data.action = bpy.data.actions[JUMP]
    anchor, drift, lowest, peak = None, 0., 1., 0.
    for k in range(JUMP_LENGTH * 4 + 1):
        f = k / 4
        scene.frame_set(int(f), subframe=f % 1)
        pts = vertices(legs)
        soles = np.vstack([pts[masks[s]] for s in ("L", "R")])
        lowest = min(lowest, float(soles[:, 2].min()))
        peak = max(peak, float(soles[:, 2].min()))
        if not TAKEOFF < f < LANDING:
            if anchor is None:
                anchor = soles.copy()
            drift = max(drift, float(np.linalg.norm(soles - anchor, axis=1).max()))
    meshes = [o for o in scene.objects if o.type == "MESH" and o.name != "Icosphere"]
    ends = []
    for clip, f in ((JUMP, JUMP_LENGTH), (IDLE, 0)):
        rig.animation_data.action = bpy.data.actions[clip]
        scene.frame_set(f)
        ends.append(np.vstack([vertices(o) for o in meshes]))
    report = dict(ground_drift=drift, lowest=lowest, peak=peak,
                  end_to_idle=float(np.linalg.norm(ends[0] - ends[1], axis=1).max()))
    if not (drift < .001 and lowest > -.001 and peak > .08 and report["end_to_idle"] < .03):
        raise ValueError(f"V2_Jump 验收失败: {report}")
    return report


def verify_grounded(scene, masks):
    """逐帧检查复制动作的最低鞋底与静姿地面误差 < 1 mm。"""
    rig = scene.objects["WhaleRig"]
    legs = scene.objects["legs"]
    report = {}
    for name in LEGACY:
        action = bpy.data.actions[name]
        rig.animation_data.action = action
        start, end = action.frame_range
        errors = []
        for f in np.linspace(start, end, 40):
            scene.frame_set(int(f), subframe=float(f % 1))
            sole = min(vertices(legs)[masks[s]][:, 2].min() for s in ("L", "R"))
            errors.append(abs(sole - masks["rest"]))
        report[name] = float(max(errors))
        if report[name] > .002:
            raise ValueError(f"{name} 贴地误差超限: {report[name]}")
    return report


def build(folder):
    """从 P1-08 工程生成交互动作，另存独立工程、回读验收并渲染跳跃关键帧。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    original = set(bpy.data.actions.keys())
    if JUMP in original or len(rig.data.bones) != 56:
        raise ValueError("需要 P1-08 工程")
    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    points = vertices(scene.objects["legs"])
    masks = motion.shoe_masks(points)
    floor = {k: float(points[m, 2].min()) for k, m in masks.items()}
    masks["rest"] = min(floor.values())
    rig.data.pose_position = "POSE"
    bake_jump(rig, floor)
    for name, source in LEGACY.items():
        grounded_copy(scene, rig, masks, name, source)
    rig.animation_data.action = bpy.data.actions[IDLE]
    scene.frame_set(0)
    path = str(folder / "Whale_V2.blend")
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
    bpy.ops.wm.open_mainfile(filepath=path)
    scene = bpy.context.scene
    if set(bpy.data.actions.keys()) != original | {JUMP, *LEGACY}:
        raise ValueError("动作库变化异常")
    report = {"jump": verify_jump(scene, masks), "grounded": verify_grounded(scene, masks)}
    print("RESULT", json.dumps(report), flush=True)
    (folder / "qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    rig = scene.objects["WhaleRig"]
    preview.scene, preview.folder = scene, folder
    preview.studio()
    scene.render.resolution_x = scene.render.resolution_y = 320
    scene.cycles.samples = 3
    rig.animation_data.action = bpy.data.actions[JUMP]
    for f in (0, 8, 12, 18, 24, 28):
        scene.frame_set(f)
        preview.shot(f"jump_{f:02}", (0, -.1, .56), (2.3, -2, .1), 1.3)
    for name in ("Sleep", "Type", "Eat"):
        action = bpy.data.actions[name]
        rig.animation_data.action = action
        scene.frame_set(int(sum(action.frame_range) / 2))
        preview.shot(name.lower(), (0, -.1, .49), (1.6, -2.6, .1), 1.1)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
