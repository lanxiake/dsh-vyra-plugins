"""P1-06：沿原拓扑收短双手指蹼，保留指尖、腕部、UV 和权重。"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import digits
import preview
from polish import palm


def coords(mesh):
    """读取静姿顶点，使用千分之一身高作单位。"""
    return np.array([v.co[:] for v in mesh.vertices]) * 1000


def reshape(mesh, sign, offset):
    """按 P1-05 双臂局部坐标横截面标定三处指缝，单位为千分之一身高。"""
    points = coords(mesh)
    x, y, z = points.T
    length = sign * x - offset
    across = .9 * y - .436 * z + 289
    pull = np.zeros_like(x)
    for center, end, depth in ((-8.6, 250, 6), (8.8, 255, 8), (22, 247, 4.5)):
        distance = across - center - (.45 if offset else 0)
        span = np.where(length < end, 23., 10.)
        t = np.clip(1 - abs(length - end) / span, 0, 1)
        pull += depth * t*t*(3-2*t) * np.exp(-.5*(distance/3.65)**2)
    for i in np.flatnonzero(pull > .001):
        mesh.vertices[int(i)].co.x -= sign * pull[i] / 1000
    mesh.update()
    return points


def check_mesh(mesh, before):
    """回读后检测局部三角面翻折、压扁以及改动范围。"""
    after = coords(mesh)
    mesh.calc_loop_triangles()
    indices = np.array([t.vertices[:] for t in mesh.loop_triangles])
    changed = np.linalg.norm(after-before, axis=1) > .0001
    indices = indices[changed[indices].any(axis=1)]
    normals = []
    for points in (before, after):
        a, b, c = points[indices.T]
        normals.append(np.cross(b-a, c-a))
    old, new = normals
    area = np.linalg.norm(old, axis=1)
    if np.any(area < 1e-9):
        raise ValueError("输入指缝包含退化面，请检查原始网格")
    ratio = np.linalg.norm(new, axis=1) / area
    dot = np.sum(old*new, axis=1)
    result = dict(vertices=int(changed.sum()), min_area_ratio=float(ratio.min()),
                  reversed=int((dot <= 0).sum()))
    if not ratio.min() > .2 or result["reversed"] or np.any(abs(before[changed, 0]) < 220):
        raise ValueError(result)
    return result


def build(folder):
    """独立保存并验证双手和动作，渲染挥手及放松姿态。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    original = set(bpy.data.actions.keys())
    baseline = {}
    for side, sign, offset in digits.SIDES:
        mesh = scene.objects["arm_" + side].data
        baseline[side] = reshape(mesh, sign, offset)
    rig = scene.objects["WhaleRig"]
    rig.animation_data.action = bpy.data.actions["V2_Greet"]
    scene.frame_start, scene.frame_end = 0, 95
    scene.frame_set(0)
    path = str(folder / "Whale_V2.blend")
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
    bpy.ops.wm.open_mainfile(filepath=path)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    report = {s: check_mesh(scene.objects["arm_"+s].data, points)
              for s, points in baseline.items()}
    report["arms"] = digits.verify(scene, original)
    report["palm"] = palm(scene, rig)
    if report["palm"][0] < .99:
        raise ValueError(report)
    print("RESULT", report, flush=True)
    (folder / "qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    preview.scene, preview.folder = scene, folder
    preview.studio()
    for f, side in ((36, "L"), (45, "L"), (0, "R"), (0, "L")):
        scene.frame_set(f)
        wrist = rig.pose.bones[side + "_Hand"].head
        preview.shot(f"{side}-{f}", wrist, (.35, -3, .1), .186)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--")+1]).resolve())
