"""P1-09：袖口避让、V2 动作验收与旧动作库兼容性采样。"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
import greeting
import motion
import performance
import preview
import transitions as tr
from build import vertices
from open_view import play
from polish import palm

CLIPS = (motion.WALK, motion.IDLE, "V2_Observe", "V2_Greet", tr.START, tr.LEFT, tr.RIGHT)


def clearance(rig):
    """统一修正七段动作的上臂，左手抬起后取消避让，重建演示。"""
    for name in CLIPS:
        action = bpy.data.actions[name]
        curves = tr.channels(name)
        if action.frame_range[0] != 0 or action.frame_range[1] % 1:
            raise ValueError(f"非预期帧范围：{name}")
        frames = np.arange(int(action.frame_range[1])*2+1)/2
        for side, sign in (("L", 1), ("R", -1)):
            bone = rig.pose.bones[side+"_Upperarm"]
            path = bone.path_from_id("rotation_quaternion")
            samples = {key: np.array([curve.evaluate(float(f)) for f in frames])
                       for key, curve in curves.items() if key[0] == path}
            if len(samples) != 4:
                raise ValueError(f"上臂通道不完整：{name} {side}")
            strength = np.ones_like(frames)
            if name == "V2_Greet" and side == "L":
                strength -= np.array([greeting.envelope(f, 0) for f in frames])
            performance.layer_rotation(samples, bone, (0, 1, 0), -sign*.13*strength)
            for key, values in samples.items():
                tr.write(action, key, frames, values, existing=curves[key])
    bpy.data.actions.remove(bpy.data.actions[tr.DEMO])
    tr.compose(tr.DEMO, tr.SEQUENCE).use_fake_user = True


def contacts(scene, clips, full):
    """用变形后世界坐标构建 BVH；裙内大腿接合只记录，不等同于可见破面。"""
    objects = scene.objects
    skirt = objects["skirt"]
    faces = [p.vertices[:] for p in skirt.data.polygons]
    parts = ("arm_L", "arm_R", "legs")
    if any(not objects[key].matrix_world.is_identity for key in parts):
        raise ValueError("手脚坐标变换与标定不一致")
    report = {}
    for name in clips:
        action = bpy.data.actions[name]
        play(scene, action)
        end = int(action.frame_range[1])
        frames = range(end+1) if full else sorted(set(range(0, end+1, 4)) | {end, end//2})
        hits = {key: [] for key in parts}
        for f in frames:
            scene.frame_set(f)
            depsgraph = bpy.context.evaluated_depsgraph_get()
            tree = BVHTree.FromPolygons(vertices(skirt), faces)
            for key in parts:
                pairs = tree.overlap(BVHTree.FromObject(objects[key], depsgraph))
                if pairs:
                    hits[key].append(f)
        report[name] = dict(samples=len(frames), **hits)
        print("CONTACT", name, len(frames), {k: len(v) for k, v in hits.items()}, flush=True)
    return report


def legacy(scene):
    """核对每条旧曲线的绑定，在清空 V2 专用通道后分五点检查姿态和足底。"""
    rig = scene.objects["WhaleRig"]
    results = {}
    for action in bpy.data.actions:
        if action.name.startswith("V2_"):
            continue
        rig.animation_data.action = None
        for bone in rig.pose.bones:
            bone.matrix_basis.identity()
        for key in ("HairLag", "HemLag", "AutoLookX", "AutoLookY", "AutoBlink"):
            rig[key] = 0.
        for c in action.fcurves:
            value = rig.path_resolve(c.data_path)
            if c.array_index >= (len(value) if hasattr(value, "__len__") else 1):
                raise ValueError((action.name, c.data_path, c.array_index))
        rig.animation_data.action = action
        floors = []
        times = np.unique(np.linspace(*action.frame_range, 5))
        for f in times:
            scene.frame_set(int(f), subframe=float(f % 1))
            matrices = np.array([b.matrix[:] for b in rig.pose.bones])
            points = vertices(scene.objects["legs"])
            if not np.isfinite(matrices).all() or not np.isfinite(points).all():
                raise ValueError((action.name, f))
            floors.append(float(points[:, 2].min()))
        results[action.name] = dict(samples=len(times), min_z=min(floors), max_z=max(floors))
    if len(results) != 108:
        raise ValueError("原动作缺失")
    return results


def render(scene, folder):
    """使用统一棚拍，检查观察、行走、招手及手指袖口特写。"""
    preview.scene, preview.folder = scene, folder
    preview.studio()
    scene.render.resolution_x = scene.render.resolution_y = 360
    scene.cycles.samples = 4
    for name, f, label, direction in (
        ("V2_Observe", 48, "front", (0,-3,0)), ("V2_Observe", 25, "blink", (0,-3,0)),
        ("V2_Observe", 134, "back", (0,3,0)), ("V2_Greet", 36, "wave", (0,-3,0)),
        (motion.WALK, 0, "contact", (3,0,0)), (motion.WALK, 6, "pass", (3,0,0)),
        (motion.WALK, 12, "opposite", (3,0,0)), (tr.START, 8, "hem", (2,-2,-.5)),
    ):
        play(scene, bpy.data.actions[name], f)
        if label == "hem":
            preview.shot(label, (0,-.1,.20), direction, .56)
        else:
            preview.shot(label, (0,-.1,.49), direction, 1.1)
    play(scene, bpy.data.actions["V2_Greet"], 36)
    for side, offset in (("L", (.35,-3,.1)), ("R", (-2,-2,.2))):
        wrist = scene.objects["WhaleRig"].pose.bones[side+"_Hand"].head
        preview.shot("hand-"+side, wrist, offset, .216)


def build(folder, trial):
    """保留原动作，独立存盘后对新版逐帧测避让，并记录旧库风险。"""
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    original = set(bpy.data.actions.keys())
    if (len(original) != 116 or len(rig.data.bones) != 56 or rig.get("P1_09")
            or not rig.matrix_world.is_identity or rig.animation_data.action.name != "V2_Observe"):
        raise ValueError("请使用 P1-08 工程")
    folder.mkdir(parents=True, exist_ok=False)
    before = contacts(scene, (motion.WALK, "V2_Greet"), False)
    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    masks = motion.shoe_masks(vertices(scene.objects["legs"]))
    rig.data.pose_position = "POSE"
    clearance(rig)
    rig["P1_09"] = True
    play(scene, bpy.data.actions[tr.DEMO])
    path = str(folder/"Whale_V2.blend")
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
    bpy.ops.wm.open_mainfile(filepath=path)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    report = performance.verify(scene, masks, original)
    report["walk"] = motion.check(scene, masks, motion.WALK)
    report["palm"] = palm(scene, rig)
    report["wave"] = greeting.verify(scene)
    report["before"] = before
    report["contacts"] = contacts(scene, CLIPS, not trial)
    if not trial:
        play(scene, bpy.data.actions["V2_Observe"], 42)
        rig.animation_data.action = bpy.data.actions["walk_WhaleRig"]
        scene.frame_set(0)
        report["raw_legacy_switch"] = dict(look_x=rig["AutoLookX"],
                                           index_angle=rig.pose.bones["L_Index"].rotation_quaternion.angle)
        report["legacy"] = legacy(scene)
    (folder/"qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    if any(v["arm_L"] or v["arm_R"] for v in report["contacts"].values()):
        raise ValueError("手臂与裙摆仍相交")
    if report["palm"][0] < .99 or not all(abs(x) < .001 for x in report["walk"].values()):
        raise ValueError("掌心或步态回归失败")
    # 旧库的位移与缩放不能带入 V2 棚拍。
    bpy.ops.wm.open_mainfile(filepath=path)
    render(bpy.context.scene, folder)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--")+1:]
    build(Path(args[0]).resolve(), "--trial" in args)
