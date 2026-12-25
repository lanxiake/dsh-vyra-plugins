"""插件交互候选动作审查：在 V2 角色上测穿地、漂移，并输出逐动作四帧缩略图。"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import motion
import preview
from build import vertices

CANDIDATES = (
    "Jump_In_Place_WhaleRig", "Eat_WhaleRig", "Drink_WhaleRig", "Phone_Idle_WhaleRig",
    "Press_Button_WhaleRig", "Tired_WhaleRig", "Talking_1_WhaleRig", "Talking_2_WhaleRig",
    "Look_Around_WhaleRig", "Nod_WhaleRig", "Clap_WhaleRig", "Laugh_WhaleRig",
    "Celebrate_WhaleRig", "Wave_WhaleRig", "Hands_On_Hips_WhaleRig", "Shrug_WhaleRig",
)
SAMPLES = (.15, .4, .65, .9)


def measure(scene, rig, legs, masks, name):
    """逐帧统计鞋底最低点与 Hip 水平漂移，判断原动作搬到 V2 后是否穿地或滑走。"""
    action = bpy.data.actions[name]
    rig.animation_data.action = action
    start, end = action.frame_range
    soles, hips = [], []
    for f in np.linspace(start, end, 24):
        scene.frame_set(int(f), subframe=float(f % 1))
        pts = vertices(legs)
        soles.append(float(min(pts[masks[s]][:, 2].min() for s in ("L", "R"))))
        hips.append(np.array(rig.matrix_world @ rig.pose.bones["Hip"].head)[:2])
    drift = float(max(np.linalg.norm(h - hips[0]) for h in hips))
    return {"frames": [float(start), float(end)], "sole_min": min(soles), "sole_max": max(soles), "hip_drift": drift}


def render_sheet(scene, rig, folder, names):
    """每个动作取四个时间点三分之四视角渲染，再用 numpy 拼成一张总览图。"""
    preview.scene, preview.folder = scene, folder
    preview.studio()
    scene.render.resolution_x = scene.render.resolution_y = 220
    scene.cycles.samples = 4
    rows = []
    for name in names:
        action = bpy.data.actions[name]
        rig.animation_data.action = action
        start, end = action.frame_range
        tiles = []
        for i, t in enumerate(SAMPLES):
            f = start + (end - start) * t
            scene.frame_set(int(f), subframe=float(f % 1))
            tag = f"tile_{name}_{i}"
            preview.shot(tag, (0, -.05, .5), (1.6, -2.6, .25), 1.35)
            img = bpy.data.images.load(str(folder / f"{tag}.png"))
            px = np.array(img.pixels[:], dtype=np.float32).reshape(img.size[1], img.size[0], 4)
            tiles.append(px)
            bpy.data.images.remove(img)
            (folder / f"{tag}.png").unlink()
        rows.append(np.concatenate(tiles, axis=1))
    sheet = np.concatenate(rows[::-1], axis=0)
    out = bpy.data.images.new("sheet", sheet.shape[1], sheet.shape[0], alpha=True)
    out.pixels = sheet.ravel()
    out.filepath_raw = str(folder / "sheet.png")
    out.file_format = "PNG"
    out.save()


def run(folder):
    """输出 review.json（数值）与 sheet.png（每行一个动作，顺序同 CANDIDATES）。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    rig, legs = scene.objects["WhaleRig"], scene.objects["legs"]
    names = [n for n in CANDIDATES if n in bpy.data.actions]
    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    masks = motion.shoe_masks(vertices(legs))
    rig.data.pose_position = "POSE"
    report = {n: measure(scene, rig, legs, masks, n) for n in names}
    (folder / "review.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf8")
    print("REVIEW", json.dumps(report, ensure_ascii=False), flush=True)
    render_sheet(scene, rig, folder, names)


if __name__ == "__main__":
    run(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
