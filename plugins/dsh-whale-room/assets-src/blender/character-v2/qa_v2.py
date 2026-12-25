"""P1-09：对 P1-08 角色工程做全量数值回归与多角度/近景中性棚拍验收。"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import digits
import greeting
import motion
import observe
import polish
import preview
import transitions as tr
from build import seam_pairs, vertices


def check_weights(scene, rig):
    """检查所有带骨架修改器的网格权重归一化（排除 EDIT_ 选择组）。"""
    bone_names = set(rig.data.bones.keys())
    report = {}
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        if not any(m.type == "ARMATURE" for m in obj.modifiers):
            continue
        valid_groups = {g.index for g in obj.vertex_groups if g.name in bone_names}
        if not valid_groups:
            continue
        errors = [abs(sum(g.weight for g in v.groups if g.group in valid_groups) - 1.0)
                  for v in obj.data.vertices]
        max_err = float(max(errors)) if errors else 0.0
        report[obj.name] = max_err
        if max_err > 0.01:
            raise ValueError(f"{obj.name} 蒙皮权重归一化误差超限: {max_err}")
    return report


def check_legacy_actions(scene, rig):
    """回归抽查原 108 个动作中的代表动作，验证裙腰接缝与网格稳定性。"""
    v2_names = {
        motion.IDLE, motion.WALK, "V2_Observe", "V2_Greet",
        tr.START, tr.LEFT, tr.RIGHT, tr.DEMO,
    }
    legacy = [name for name in bpy.data.actions.keys() if name not in v2_names]
    if len(legacy) != 108:
        raise ValueError(f"原动作数量异常: {len(legacy)} (期望 108)")

    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    skirt, belt = scene.objects["skirt"], scene.objects["belt"]
    a, b = seam_pairs(skirt, belt)
    rig.data.pose_position = "POSE"

    meshes = [o for o in scene.objects if o.type == "MESH"]
    targets = [n for n in legacy if any(k in n.lower() for k in ("bow", "wave", "walk", "idle", "dance"))]
    sample_names = targets[:12] if targets else legacy[:12]

    bow_p95 = None
    checked = {}
    for name in sample_names:
        action = bpy.data.actions[name]
        rig.animation_data.action = action
        start, end = action.frame_range
        frames = np.linspace(start, end, 5)
        seam_dists = []
        for f in frames:
            scene.frame_set(int(f), subframe=float(f % 1))
            for o in meshes:
                pts = vertices(o)
                if not np.all(np.isfinite(pts)):
                    raise ValueError(f"动作 {name} 帧 {f} 出现非有限顶点坐标")
            delta = vertices(skirt)[a] - vertices(belt)[b]
            seam_dists.extend(np.linalg.norm(delta, axis=1).tolist())
        p95 = float(np.percentile(seam_dists, 95))
        checked[name] = {"frames": [float(start), float(end)], "seam_p95": p95}
        if name == "Bow_WhaleRig":
            bow_p95 = p95

    if bow_p95 is not None and bow_p95 > 0.01:
        raise ValueError(f"Bow_WhaleRig 裙腰 P95 回归超限: {bow_p95}")
    return {"legacy_count": len(legacy), "sampled": checked, "bow_p95": bow_p95}


def render_qa_views(scene, rig, folder):
    """在中性棚拍下渲染全身三视图、面部表情、手部指缝、鞠躬裙腰与行走侧面。"""
    preview.scene, preview.folder = scene, folder
    preview.studio()
    scene.render.resolution_x = scene.render.resolution_y = 400
    scene.cycles.samples = 6

    # 1. 待机第 0 帧：正面、侧面、背面全身
    rig.animation_data.action = bpy.data.actions[motion.IDLE]
    scene.frame_set(0)
    preview.shot("full_front", (0, -.10, .50), (0, -3.0, .05), 1.15)
    preview.shot("full_side", (0, -.10, .50), (3.0, 0, .05), 1.15)
    preview.shot("full_back", (0, -.10, .50), (0, 3.0, .05), 1.15)

    # 2. 观察动作：闭眼眨眼(25)、右看(48)、左看(134) 面部近景
    rig.animation_data.action = bpy.data.actions["V2_Observe"]
    for tag, f in (("face_blink", 25), ("face_right", 48), ("face_left", 134)):
        scene.frame_set(f)
        preview.shot(tag, (0, -.15, .64), (0, -3.0, 0), .76)

    # 3. 招手动作：掌心与指缝近景(45)、待机放松手部(0)
    rig.animation_data.action = bpy.data.actions["V2_Greet"]
    scene.frame_set(45)
    preview.shot("hand_greet", rig.pose.bones["L_Hand"].head, (.35, -3.0, .1), .186)
    rig.animation_data.action = bpy.data.actions[motion.IDLE]
    scene.frame_set(0)
    preview.shot("hand_idle", rig.pose.bones["R_Hand"].head, (-.35, -3.0, .1), .186)

    # 4. 行走侧面(6) 与 原动作鞠躬裙腰近景
    rig.animation_data.action = bpy.data.actions[motion.WALK]
    scene.frame_set(6)
    preview.shot("walk_side", (0, -.10, .49), (2.5, -1.8, .1), 1.10)

    if "Bow_WhaleRig" in bpy.data.actions:
        rig.animation_data.action = bpy.data.actions["Bow_WhaleRig"]
        start, end = rig.animation_data.action.frame_range
        scene.frame_set(int((start + end) / 2))
        belt_center = vertices(scene.objects["belt"]).mean(axis=0)
        preview.shot("bow_waist", belt_center, (1.6, -1.8, -.65), .48)


def run_qa(folder):
    """执行 P1-09 全量验收并输出 qa.json 与验收渲染图，不修改原工程。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]

    original = set(bpy.data.actions.keys())
    packed_images = sum(bool(i.packed_file) for i in bpy.data.images)
    if len(rig.data.bones) != 56 or len(original) != 116 or packed_images != 3:
        raise ValueError(f"基础资产异常: bones={len(rig.data.bones)}, actions={len(original)}, images={packed_images}")

    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    masks = motion.shoe_masks(vertices(scene.objects["legs"]))
    rig.data.pose_position = "POSE"

    report = {
        "assets": {
            "bones": len(rig.data.bones),
            "actions": len(original),
            "packed_images": packed_images,
            "fps": scene.render.fps / scene.render.fps_base,
        },
        "weights": check_weights(scene, rig),
        "legacy": check_legacy_actions(scene, rig),
        "arms": digits.verify(scene, original),
        "walk": motion.check(scene, masks, motion.WALK),
        "breathe": motion.check(scene, masks, motion.IDLE),
    }
    rig.animation_data.action = bpy.data.actions["V2_Observe"]
    report["observe"] = observe.verify(scene)
    rig.animation_data.action = bpy.data.actions["V2_Greet"]
    report["greet"] = greeting.verify(scene)
    report["palm"] = polish.palm(scene, rig)
    report["transitions"] = tr.verify(scene, masks)

    if report["palm"][0] < 0.99:
        raise ValueError(f"招手掌心朝向异常: {report['palm']}")

    (folder / "qa.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf8")
    print("RESULT PASS", json.dumps(report["assets"]), "bow_p95=", report["legacy"]["bow_p95"], flush=True)

    render_qa_views(scene, rig, folder)


if __name__ == "__main__":
    run_qa(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
