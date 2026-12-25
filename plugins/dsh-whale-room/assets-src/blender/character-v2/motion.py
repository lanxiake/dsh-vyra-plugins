"""P1-01：在 46 骨原架上烘焙等速步态、呼吸待机与延迟跟随。"""
import json
import sys
from math import cos, sin, sqrt, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preview
from build import vertices
from face import ramp

WALK = "V2_Walk"
IDLE = "V2_Breathe"
PERIOD = 24
STANCE = 13
STRIDE = .208


def shoe_masks(points):
    """在静姿记录鞋底点，后续各帧使用同一批顶点。"""
    return {side: (points[:, 0] * sign > 0) & (points[:, 2] < .015)
            for side, sign in (("L", 1), ("R", -1))}


def bind_shoes(legs, points):
    """鞋底刚性跟随脚骨，鞋帮到脚踝平滑衔接原权重。"""
    for v, (x, _, z) in zip(legs.data.vertices, points, strict=True):
        if z >= .096:
            continue
        foot = legs.vertex_groups["L_Foot" if x > 0 else "R_Foot"]
        blend = float(ramp((.096 - z) / .039))
        weights = {g.group: g.weight for g in v.groups
                   if not legs.vertex_groups[g.group].name.startswith("EDIT_")}
        for index, weight in weights.items():
            if index != foot.index:
                legs.vertex_groups[index].add([v.index], weight * (1 - blend), "REPLACE")
        foot.add([v.index], blend + weights.get(foot.index, 0) * (1 - blend), "REPLACE")


def secondary(scene, rig):
    """仅偏移发尾和裙摆；保留额头、腰带及表情已有形态键。"""
    for name, prop in (("hair_main", "HairLag"), ("skirt", "HemLag")):
        obj = scene.objects[name]
        x, _, z = vertices(obj).T
        if prop == "HairLag":
            amount = ramp((.545 - z) / .43)
            delta = np.column_stack((.018 * amount, .01 * amount, x * amount * .023))
        else:
            amount = ramp((.31 - z) / .123)
            delta = np.column_stack((.009 * amount, -.014 * amount * x, -.036 * x * amount))
        if obj.data.shape_keys is None:
            obj.shape_key_add(name="Basis", from_mix=False)
        key = obj.shape_key_add(name=prop, from_mix=False)
        key.slider_min = -1
        local = delta @ np.array(obj.matrix_world.inverted().to_3x3()).T
        for p, d in zip(key.data, local, strict=True):
            p.co += Vector(d)
        rig[prop] = 0.
        rig.id_properties_ui(prop).update(min=-1., max=1.)
        driver = key.driver_add("value").driver
        driver.type = "AVERAGE"
        var = driver.variables.new()
        var.targets[0].id = rig
        var.targets[0].data_path = f'["{prop}"]'


def rotate(bone, change, frame):
    """将沿静姿世界轴的相对旋转变换到骨骼本地坐标并避免四元数跳号。"""
    basis = bone.bone.matrix_local.to_quaternion()
    q = basis.inverted() @ change @ basis
    if q.w < 0:
        q.negate()
    bone.rotation_quaternion = q
    bone.keyframe_insert("rotation_quaternion", frame=frame, group=bone.name)


def step(frame):
    """支撑期匀速后移；摆动期以匹配边界速度的三次曲线回到前方。"""
    f = frame % PERIOD
    t = max(0., (f - STANCE) / (PERIOD - STANCE))
    offset = STRIDE * ((f - STANCE / 2) / PERIOD - t * t * (3 - 2 * t))
    lift = sin(t * tau / 2) ** 2
    return offset, .034 * lift, .22 * sin(t * tau) * lift


def solve_leg(bones, side, shift, target, pitch, frame):
    """解析两段腿长，用朝前极向量选择膝盖解，脚掌独立控制俯仰。"""
    thigh, calf, foot = (bones[f"{side}_{part}"] for part in ("Thigh", "Calf", "Foot"))
    start = thigh.bone.head_local + shift
    axis = target - start
    distance = axis.length
    a, b = thigh.bone.length, calf.bone.length
    if not abs(a - b) < distance < a + b:
        raise ValueError(f"{side} 第 {frame} 帧目标超过腿长: {distance}")
    axis.normalize()
    pole = Vector((0, -1, 0))
    knee_dir = (pole - axis * pole.dot(axis)).normalized()
    along = (a*a - b*b + distance*distance) / (2 * distance)
    knee = start + axis * along + knee_dir * sqrt(a*a - along*along)
    upper = (thigh.bone.tail_local - thigh.bone.head_local).rotation_difference(knee - start)
    lower = (calf.bone.tail_local - calf.bone.head_local).rotation_difference(target - knee)
    rotate(thigh, upper, frame)
    rotate(calf, upper.inverted() @ lower, frame)
    rotate(foot, lower.inverted() @ Quaternion((1, 0, 0), pitch), frame)


def bake(rig, name, floor):
    """对称步相搭配错峰的手腕、头部、裙摆和五段尾骨，待机保持双脚落地。"""
    walk = name == WALK
    length = PERIOD if walk else 96
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    rig.animation_data_create().action = action
    bones = rig.pose.bones
    for tick in range(length * 2 + 1):
        f = tick / 2
        phase = tau * f / length
        sway = sin(phase - .12)
        bounce = -cos(phase * 2 - .5) if walk else sin(phase)
        shift = Vector(((.016 if walk else .003) * sway, 0, (-.016 if walk else -.005) + (.005 if walk else .0015) * bounce))
        hip = bones["Hip"]
        hip.location = hip.bone.matrix_local.to_quaternion().inverted() @ shift
        hip.keyframe_insert("location", frame=f, group="Hip")
        for side, sign in (("L", 1), ("R", -1)):
            along, height, pitch = step(f + (0 if side == "L" else PERIOD // 2)) if walk else (0, 0, 0)
            ankle = bones[side + "_Foot"].bone.head_local
            solve_leg(bones, side, shift, ankle + Vector((0, along - (.010 if walk else 0), height - floor[side])), pitch, f)
            swing = sign * cos(phase - .24) * (.32 if walk else .035)
            rotate(bones[side + "_Upperarm"], Quaternion((1, 0, 0), .14 + swing), f)
            rotate(bones[side + "_Forearm"], Quaternion((1, 0, 0), -.095 + swing * .25), f)
            flex = .79 + (.085 if walk else .024) * sign * sin(phase - .73)
            rotate(bones[side + "_Hand"], Quaternion((0, 1, 0), sign * flex), f)
        twist = (.063 if walk else .017) * cos(phase - .25)
        rotate(bones["Spine01"], Quaternion((0, 0, 1), twist) @ Quaternion((0, 1, 0), -.026 * sway), f)
        rotate(bones["Spine02"], Quaternion((1, 0, 0), .016 * bounce), f)
        rotate(bones["Head"], Quaternion((0, 0, 1), -.63 * twist) @ Quaternion((1, 0, 0), -.011 * bounce), f)
        for j in range(1, 6):
            angle = phase - j * .47
            rotate(bones[f"Tail{j:02}"], Quaternion((0, 0, 1), .039 * sin(angle)) @
                   Quaternion((0, 1, 0), .028 * cos(angle)), f)
        for prop, lag in (("HairLag", .94), ("HemLag", .52)):
            rig[prop] = -(1 if walk else .28) * sin(phase - lag)
            rig.keyframe_insert(data_path=f'["{prop}"]', frame=f, group="Follow")
    for curve in action.fcurves:
        for point in curve.keyframe_points:
            point.interpolation = "LINEAR"
    return action


def check(scene, masks, name):
    """模拟等速位移，测同一鞋底点集在每段支撑期的漂移及整周期首尾误差。"""
    rig = scene.objects["WhaleRig"]
    action = bpy.data.actions[name]
    rig.animation_data_create().action = action
    end = int(action.frame_range[1])
    poses, ground, ends = [], [], []
    rate = 4 if name == WALK else 2
    tracks = ("head", "hair_main", "skirt", "tail", "arm_L", "arm_R", "legs")
    for tick in range(end * rate + 1):
        scene.frame_set(tick // rate, subframe=(tick % rate) / rate)
        legs = vertices(scene.objects["legs"])
        poses.append({side: legs[m] for side, m in masks.items()})
        ground.append(float(legs[:, 2].min()))
        if tick in (0, end * rate):
            ends.append(np.vstack([vertices(scene.objects[part]) for part in tracks]))
    result = {"floor_min": min(ground), "floor_max": max(ground),
              "loop_error": float(np.linalg.norm(ends[0] - ends[1], axis=1).max())}
    for side, offset in (("L", 0), ("R", PERIOD // 2)):
        times = range(STANCE * rate + 1) if name == WALK else range(end * rate + 1)
        feet = np.array([poses[(f + offset * rate) % (end * rate) if name == WALK else f][side] for f in times])
        if name == WALK:
            feet[:, :, 1] -= np.arange(len(times))[:, None] * STRIDE / (PERIOD * rate)
            if max(p[side][:, 2].min() for p in poses) < .025:
                raise ValueError(f"{side} 摆动期抬脚不足")
        result[side] = float(np.linalg.norm(feet - feet[0], axis=2).max())
    return result


def build(folder):
    """从磁盘静姿生成新动作并在重新打开后验证。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    rig, legs = scene.objects["WhaleRig"], scene.objects["legs"]
    if (rig.animation_data and rig.animation_data.action) or any(k in bpy.data.actions for k in (WALK, IDLE)):
        raise ValueError("需要 P0-05 静姿工程")
    if scene.render.fps / scene.render.fps_base != 24 or rig.scale.to_tuple() != (1., 1., 1.):
        raise ValueError("需要 24 fps、原始比例的 P0-05")
    original = set(bpy.data.actions.keys())
    points = vertices(legs)
    masks = shoe_masks(points)
    floor = {k: float(points[v, 2].min()) for k, v in masks.items()}
    bind_shoes(legs, points)
    for v in legs.data.vertices:
        total = sum(g.weight for g in v.groups if legs.vertex_groups[g.group].name in rig.data.bones)
        if not abs(total - 1) < .01:
            raise ValueError(f"鞋袜蒙皮权重异常：{v.index}")
    secondary(scene, rig)
    bake(rig, IDLE, floor)
    bake(rig, WALK, floor)
    scene.frame_start, scene.frame_end = 0, PERIOD - 1
    scene.frame_set(0)
    target = folder / "Whale_V2.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True)
    bpy.ops.wm.open_mainfile(filepath=str(target))
    scene = bpy.context.scene
    if set(bpy.data.actions.keys()) != original | {IDLE, WALK} or sum(bool(i.packed_file) for i in bpy.data.images) != 3:
        raise ValueError("动作库发生意外变化")
    report = {name: check(scene, masks, name) for name in (IDLE, WALK)}
    print("RESULT", report, flush=True)
    (folder / "qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    for result in report.values():
        if not all(np.isfinite(n) and abs(n) <= .001 for n in result.values()):
            raise ValueError("鞋底或循环误差超限，请核对 qa.json")
    preview.scene, preview.folder = scene, folder
    preview.studio()
    bpy.ops.mesh.primitive_plane_add(size=8)
    scene.render.resolution_x = scene.render.resolution_y = 400
    scene.cycles.samples = 4
    for frame in range(PERIOD):
        scene.frame_set(frame)
        preview.shot(f"walk-{frame:02}", (0, -.1, .49), (1.6, -2.6, .1), 1.1)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
