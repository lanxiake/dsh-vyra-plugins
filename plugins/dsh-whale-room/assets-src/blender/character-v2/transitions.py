"""P1-07：半帧烘焙起收步，按请求步相拼接预览动作。"""
import json
import sys
from math import pi, sin
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import motion
import preview
from build import vertices
from greeting import smooth
from motion import IDLE, WALK, PERIOD, STRIDE

START, LEFT, RIGHT = "V2_Start", "V2_StopL", "V2_StopR"
DEMO = "V2_Sequence"
AUTO = ('["AutoBlink"]', '["AutoLookX"]', '["AutoLookY"]')
LENGTH = PERIOD // 2
SPEED = STRIDE / PERIOD
SEQUENCE = ((START, 0, LENGTH), (WALK, 0, 61), (RIGHT, 0, LENGTH),
            ("V2_Observe", 0, 192), ("V2_Greet", 0, 96), (IDLE, 0, 96))


def travel(start, t):
    """三次位移曲线匹配待机零速与行走匀速，返回累计前进距离。"""
    if start:
        return (motion.step(LENGTH)[0] - .010) * smooth(t) + SPEED*LENGTH * t*t*(t-1)
    return (.010 - motion.step(1)[0]) * smooth(t) + SPEED*LENGTH * t*(1-t)**2


def channels(name):
    """以路径和分量索引对齐不同动作的通道。"""
    return {(c.data_path, c.array_index): c for c in bpy.data.actions[name].fcurves}


def write(action, key, frames, values, *, existing=None):
    """批量写入等间隔采样，重采样已有曲线时保留其骨骼分组。"""
    curve = existing if existing is not None else action.fcurves.new(key[0], index=key[1])
    points = curve.keyframe_points
    if existing is not None:
        points.clear()
    points.add(len(frames))
    points.foreach_set("co", np.column_stack((frames, values)).astype("f").ravel())
    for point in points:
        point.interpolation = "LINEAR"
    curve.update()


def bridge(rig, floor, name):
    """上身渐变到接触姿态，支撑脚锁地，摆动腿按实际骨长求解。"""
    start = name == START
    contact = {START: 0, LEFT: 1, RIGHT: 13}[name]
    support = "L" if name == LEFT else "R"
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    rig.animation_data.action = action
    bones = rig.pose.bones
    hip = bones["Hip"]
    idle, walk = channels(IDLE), channels(WALK)
    frames = np.arange(2*LENGTH+1) / 2
    weights = np.array([smooth(f/LENGTH) for f in frames])
    if not start:
        weights = 1 - weights
    for key, curve in idle.items():
        if any(part in key[0] for part in ("_Thigh", "_Calf", "_Foot", '"Hip"')):
            continue
        write(action, key, frames, curve.evaluate(0)*(1-weights) + walk[key].evaluate(contact)*weights)
    path = hip.path_from_id("location")
    for f, w in zip(frames, weights):
        t = f / LENGTH
        lift = sin(pi*t)**2
        hip.location = [idle[path,i].evaluate(0)*(1-w) + walk[path,i].evaluate(contact)*w
                        for i in range(3)]
        basis = hip.bone.matrix_local.to_quaternion()
        shift = basis @ hip.location
        shift.x += (.012 if support == "L" else -.012) * lift
        hip.location = basis.inverted() @ shift
        hip.keyframe_insert("location", frame=f, group="Hip")
        for side in ("L", "R"):
            swing = side != support
            y = travel(start, t) - (0 if start else travel(False, 1))
            if swing:
                y += STRIDE/2 * ((0 if start else 1) - smooth(t))
            height = .026 * lift if swing else 0
            target = bones[side+"_Foot"].bone.head_local + Vector((0, y, height-floor[side]))
            pitch = .13 * sin(2*pi*t) * lift if swing else 0
            motion.solve_leg(bones, side, shift, target, pitch, f)
    for curve in action.fcurves:
        for point in curve.keyframe_points:
            point.interpolation = "LINEAR"


def route(source, frame, target):
    """等待下一次双支撑；非行走动作从当前姿势缓回中立。"""
    segments = []
    if source == DEMO:
        for clip, _, length in SEQUENCE:
            if frame < length:
                source = clip
                frame %= int(bpy.data.actions[clip].frame_range[1])
                break
            frame -= length
        else:
            source, frame = IDLE, 0
    if source in (START, LEFT, RIGHT):
        segments.append((source, frame, LENGTH-frame))
        source, frame = (WALK if source == START else IDLE), 0
    if source == WALK and target == WALK:
        if frame:
            segments.append((WALK, frame, PERIOD-frame))
        return segments
    if source == WALK:
        wait = (1-frame) % LENGTH
        if wait:
            segments.append((WALK, frame, wait))
        stop = LEFT if (frame+wait) % PERIOD == 1 else RIGHT
        segments.append((stop, 0, LENGTH))
    elif frame:
        segments.append((source, frame, -20 if source == "V2_Greet" else -10))
    if target == WALK:
        segments.append((START, 0, LENGTH))
    return segments


def compose(name, segments):
    """正时长复制原动作，负时长按平滑权重回待机；缺失自动表情归零。"""
    action = bpy.data.actions.new(name)
    sources = {s: channels(s) for s in {IDLE, *(s for s, _, _ in segments)}}
    keys = set(sources[IDLE]) | {(p, 0) for p in AUTO}
    frames = np.arange(sum(abs(n) for _, _, n in segments)*2+1)/2
    for key in sorted(keys):
        values = []
        for source, first, duration in segments:
            curve = sources[source].get(key)
            ticks = range(2*abs(duration))
            if duration < 0:
                a = curve.evaluate(first) if curve else 0.
                b = sources[IDLE][key].evaluate(0) if key in sources[IDLE] else 0.
                values.extend(a+(b-a)*smooth(k/(-2*duration)) for k in ticks)
                last = b
            else:
                end = int(bpy.data.actions[source].frame_range[1])
                values.extend(curve.evaluate((first+k/2) % end) if curve else 0. for k in ticks)
                last = curve.evaluate((first+duration-1) % end + 1) if curve else 0.
        write(action, key, frames, [*values, last])
    return action


def verify_routes():
    """枚举行走全部步相，另测斜视、眨眼和举手中断时的首尾姿势。"""
    cases = [(WALK, f, IDLE) for f in range(PERIOD)]
    cases.extend([("V2_Observe", 42, WALK), ("V2_Observe", 99, "V2_Greet"),
                  ("V2_Greet", 45, "V2_Observe"), (DEMO, 79, IDLE)])
    worst = 0.
    for source, frame, target in cases:
        segments = route(source, frame, target)
        end = sum(abs(n) for _, _, n in segments)
        clip = compose("TestBridge", segments + [(target, 0, 12)])
        try:
            for name, at, tick in ((source, frame, 0), (target, 0, end), (target, 12, end+12)):
                reference = channels(name)
                for key, curve in channels(clip.name).items():
                    expected = reference[key].evaluate(at) if key in reference else 0.
                    error = abs(curve.evaluate(tick)-expected)
                    if not error < .0001:
                        raise ValueError((source, frame, target, key, tick, error))
                    worst = max(worst, error)
        finally:
            bpy.data.actions.remove(clip)
    return dict(cases=len(cases), max_channel_error=worst)


def verify(scene, masks):
    """四分之一帧测鞋底漂移、地面误差与接缝两侧网格距离。"""
    rig = scene.objects["WhaleRig"]
    legs = scene.objects["legs"]
    meshes = [o for o in scene.objects if o.type == "MESH"]
    report = {"routes": verify_routes()}
    for name, side, contact in ((START, "R", 0), (LEFT, "L", 1), (RIGHT, "R", 13)):
        rig.animation_data.action = bpy.data.actions[name]
        ground, drift, ends = [], [], []
        for k in range(4*LENGTH+1):
            scene.frame_set(k//4, subframe=k%4/4)
            points = vertices(legs)
            ground.append(abs(points[:, 2].min()))
            sole = points[masks[side]]
            sole[:, 1] -= travel(name == START, k/(4*LENGTH))
            if k == 0:
                anchor = sole.copy()
            drift.append(np.linalg.norm(sole-anchor, axis=1).max())
            if k in (0, 4*LENGTH):
                ends.append(np.vstack([vertices(o) for o in meshes]))
        errors = []
        for clip, f in ((IDLE, 0), (WALK, contact)):
            rig.animation_data.action = bpy.data.actions[clip]
            scene.frame_set(f)
            ref = np.vstack([vertices(o) for o in meshes])
            errors.append(np.linalg.norm(ref-ends[int((clip == WALK) == (name == START))], axis=1).max())
        report[name] = dict(drift=float(max(drift)), floor=float(max(ground)), seam=float(max(errors)))
        if not (max(drift) < .001 and max(ground) < .001 and max(errors) < .0001):
            raise ValueError(report)
    return report


def build(folder):
    """另存独立工程、回读验收，在临时棚拍中展示起步和收步。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    original = set(bpy.data.actions.keys())
    if START in original or len(rig.data.bones) != 56 or scene.render.fps != 24:
        raise ValueError("需要 P1-06 原工程")
    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    points = vertices(scene.objects["legs"])
    masks = motion.shoe_masks(points)
    floor = {k: float(points[m, 2].min()) for k, m in masks.items()}
    rig.data.pose_position = "POSE"
    for name in (START, LEFT, RIGHT):
        bridge(rig, floor, name)
    demo = compose(DEMO, SEQUENCE)
    demo.use_fake_user = True
    rig.animation_data.action = demo
    scene.frame_start, scene.frame_end = 0, int(demo.frame_range[1])-1
    scene.frame_set(0)
    path = str(folder/"Whale_V2.blend")
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
    bpy.ops.wm.open_mainfile(filepath=path)
    scene = bpy.context.scene
    if set(bpy.data.actions.keys()) != original | {START, LEFT, RIGHT, DEMO}:
        raise ValueError("动作库变化异常")
    report = verify(scene, masks)
    print("RESULT", report, flush=True)
    (folder/"qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    scene.objects["WhaleRig"].animation_data.action = bpy.data.actions[DEMO]
    preview.scene, preview.folder = scene, folder
    preview.studio()
    scene.render.resolution_x = scene.render.resolution_y = 320
    scene.cycles.samples = 3
    for f in (0, 6, 12, 73, 79, 85):
        scene.frame_set(f)
        preview.shot(str(f), (0, -.1, .49), (2.3, -2, .1), 1.1)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--")+1]).resolve())
