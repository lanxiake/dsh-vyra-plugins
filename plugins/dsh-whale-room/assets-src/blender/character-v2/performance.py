"""P1-08：在 P1-07 的呼吸、观察动作上分层调整表演节奏。"""
import json
import sys
from math import tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Quaternion

sys.path.insert(0, str(Path(__file__).resolve().parent))
import digits
import motion
import observe
import preview
import transitions as tr
from build import vertices

OBSERVE = "V2_Observe"


def pulse(frames, a, b, c, d):
    """平滑进入、停留、释放，时间单位为帧。"""
    up = np.clip((frames-a)/(b-a), 0, 1)
    down = np.clip((d-frames)/(d-c), 0, 1)
    return up**2*(3-2*up) * down**2*(3-2*down)


def layer_rotation(samples, bone, axis, angles):
    """将静姿轴的附加角度变换到局部空间，保持原四元数符号连续。"""
    basis = bone.bone.matrix_local.to_quaternion()
    path = bone.path_from_id("rotation_quaternion")
    channels = [samples[path, i] for i in range(4)]
    for k, angle in enumerate(angles):
        delta = basis.inverted() @ Quaternion(axis, float(angle)) @ basis
        q = delta @ Quaternion([c[k] for c in channels])
        for i, channel in enumerate(channels):
            channel[k] = q[i]


def refine(rig, name):
    """保留原接触姿态，呼吸变速、眼神与颈部独立计时，手指依次放松。"""
    action = bpy.data.actions[name]
    looking = name == OBSERVE
    end = int(action.frame_range[1])
    f = np.arange(2*end+1)/2
    phase = tau*f/96
    # 两次吸气的峰值略错开。髋与双腿使用同一时钟，防止脚底漂移。
    clock = f + 3.8*(1-np.cos(phase)) - 1.2*np.sin(2*phase)
    if looking:
        clock -= 6*np.sin(phase/2)**2
    clock[[0, -1]] = [0, end]
    if not np.all(np.diff(clock) > 0):
        raise ValueError("呼吸时钟倒退")
    samples = {}
    curves = tr.channels(name)
    for key, curve in curves.items():
        time = f if key[0] in tr.AUTO or '"Head"' in key[0] else clock
        samples[key] = np.array([curve.evaluate(float(t)) for t in time])
    breath = np.sin(tau*clock/96)
    attention = np.zeros_like(f)
    if looking:
        # 保持原来的眨眼窗和大幅扫视，注视后再小幅校正焦点。
        focus = pulse(f, 44, 47, 54, 60) - pulse(f, 128, 131, 137, 144)
        samples[tr.AUTO[1], 0] -= .085*focus
        samples[tr.AUTO[2], 0] += .072*focus
        attention = pulse(f, 32, 48, 56, 82) - pulse(f, 116, 134, 141, 168)
    else:
        samples[tr.AUTO[0], 0] = pulse(f, 54, 56, 57, 61)
    bones = rig.pose.bones
    layer_rotation(samples, bones["Spine02"], (1, 0, 0), -.032*breath)
    layer_rotation(samples, bones["Head"], (1, 0, 0), .014*breath - .022*attention)
    layer_rotation(samples, bones["Head"], (0, 1, 0), -.036*attention)
    for side, sign, _ in digits.SIDES:
        delay = 0 if side == "L" else 13
        for i, (digit, _, _, curl, _) in enumerate(digits.DIGITS):
            t = f-delay-i*1.6
            relax = pulse(t, 8, 26, 32, 53)
            if looking:
                relax += .72*pulse(t, 98, 118, 133, 156)
            layer_rotation(samples, bones[f"{side}_{digit}"], (0, .86, -.51), -sign*curl*.38*relax)
    # 发尾随头部转动延迟，裙边只响应较弱的身体位移；不使用实时物理。
    for prop, lag, gain in (("HairLag", 5, .32), ("HemLag", 3, .08)):
        delayed = np.roll(attention, lag*2)
        samples[f'["{prop}"]', 0] += gain*(delayed-attention) - .15*gain*delayed
    for key, values in samples.items():
        tr.write(action, key, f, values, existing=curves.get(key))


def verify(scene, masks, original):
    """回读后检查眨眼、手部循环、足底接触、动作切换和演示同步。"""
    rig = scene.objects["WhaleRig"]
    report = {"arms": digits.verify(scene, original)}
    rig.animation_data.action = bpy.data.actions[OBSERVE]
    report["gaze"] = observe.verify(scene)
    for name in (OBSERVE, motion.IDLE):
        result = motion.check(scene, masks, name)
        if not all(abs(value) < .001 for value in result.values()):
            raise ValueError(result)
        report[name] = result
    rig.animation_data.action = bpy.data.actions[motion.IDLE]
    scene.frame_set(56)
    report["idle_blink"] = [scene.objects["eye_"+side].data.shape_keys.key_blocks["Blink"].value
                            for side in ("L", "R")]
    if min(report["idle_blink"]) < .99:
        raise ValueError("待机眨眼失败")
    scene.frame_set(0)
    report["transitions"] = tr.verify(scene, masks)
    demo = tr.channels(tr.DEMO)
    offset = 0
    worst = 0.
    for name, first, length in tr.SEQUENCE:
        if name in (OBSERVE, motion.IDLE):
            for key, curve in tr.channels(name).items():
                for f in range(length+1):
                    worst = max(worst, abs(demo[key].evaluate(offset+f)-curve.evaluate(first+f)))
        offset += length
    if worst > .0001:
        raise ValueError(f"连贯演示不同步：{worst}")
    report["demo_error"] = worst
    return report


def build(folder):
    """生成独立工程并在回读后渲染眼神与手部关键帧。"""
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    original = set(bpy.data.actions.keys())
    if tr.DEMO not in original or (tr.AUTO[0], 0) in tr.channels(motion.IDLE):
        raise ValueError("需要未细化的 P1-07 工程")
    folder.mkdir(parents=True, exist_ok=False)
    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    masks = motion.shoe_masks(vertices(scene.objects["legs"]))
    rig.data.pose_position = "POSE"
    rig.animation_data.action = bpy.data.actions[OBSERVE]
    for name in (motion.IDLE, OBSERVE):
        refine(rig, name)
    bpy.data.actions.remove(bpy.data.actions[tr.DEMO])
    tr.compose(tr.DEMO, tr.SEQUENCE).use_fake_user = True
    scene.frame_start, scene.frame_end = 0, observe.LENGTH-1
    scene.frame_set(0)
    path = str(folder/"Whale_V2.blend")
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
    bpy.ops.wm.open_mainfile(filepath=path)
    scene = bpy.context.scene
    report = verify(scene, masks, original)
    (folder/"qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print("RESULT", report, flush=True)
    preview.scene, preview.folder = scene, folder
    preview.studio()
    scene.render.resolution_x = scene.render.resolution_y = 384
    scene.cycles.samples = 4
    rig = scene.objects["WhaleRig"]
    rig.animation_data.action = bpy.data.actions[OBSERVE]
    for f in (0, 25, 48, 134):
        scene.frame_set(f)
        preview.shot(str(f), (0, -.15, .62), (0, -3, 0), .84)
    for f in (0, 34):
        scene.frame_set(f)
        preview.shot(f"hand-{f}", rig.pose.bones["L_Hand"].head, (1, -3, .1), .18)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--")+1]).resolve())
