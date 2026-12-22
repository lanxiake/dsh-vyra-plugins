"""晴海小岛 v0.10 · 批量生成 Blender 5.2 GLB 资产。

用法（仓库根）：
  & "E:\\my-project\\.tools\\blender-5.2.2-windows-x64\\blender.exe" --background --factory-startup ^
      --python-exit-code 1 -P plugins/dsh-whale-room/scripts/island_assets/blender52/build_v10_props.py ^
      -- [--only pergola,lamp] [--out-dir <models>]

每个物件：独立 .blend 源文件 → assets-src/blender/<name>.blend；GLB → prototype/assets/island/models/<name>.glb
+ 写一份 prototype/assets/island/v10-manifest.json（面数/节点/材质，供 QA 与文档引用）。
"""
import argparse
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bpy  # noqa: E402

import propkit  # noqa: E402
import props_workstation  # noqa: E402
import props_leisure  # noqa: E402
import props_stargazer  # noqa: E402

PLUGIN_ROOT = HERE.parents[2]
MODELS_DIR = PLUGIN_ROOT / "prototype" / "assets" / "island" / "models"
BLEND_DIR = PLUGIN_ROOT / "assets-src" / "blender"
MANIFEST_OUT = PLUGIN_ROOT / "prototype" / "assets" / "island" / "v10-manifest.json"

BUILDERS = {}
BUILDERS.update(props_workstation.BUILDERS)
BUILDERS.update(props_leisure.BUILDERS)
BUILDERS["stargazer"] = props_stargazer.build_stargazer


def mesh_stats():
    tris = 0
    verts = 0
    mats = set()
    objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for o in objs:
        me = o.data
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        verts += len(me.vertices)
        for m in me.materials:
            if m:
                mats.add(m.name)
    return {"objects": len(objs), "verts": verts, "tris": tris, "materials": sorted(mats)}


def build_one(name, out_dir, blend_dir):
    t0 = time.time()
    propkit.reset_scene()
    builder = BUILDERS[name]()
    glb = builder.export_glb(out_dir / f"{name}.glb")
    blend = builder.save_blend(blend_dir / f"{name}.blend")
    stats = mesh_stats()
    stats.update({"name": name, "nodes": sorted(builder.nodes.keys()),
                  "glb_kb": round(glb.stat().st_size / 1024, 1), "seconds": round(time.time() - t0, 1)})
    print(f"[v10] {name}: nodes={stats['nodes']} tris={stats['tris']} verts={stats['verts']} mats={len(stats['materials'])} glb={stats['glb_kb']}KB ({stats['seconds']}s)")
    return stats


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--out-dir", default=str(MODELS_DIR))
    ap.add_argument("--blend-dir", default=str(BLEND_DIR))
    args = ap.parse_args(argv)

    out_dir = Path(args.out_dir)
    blend_dir = Path(args.blend_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    blend_dir.mkdir(parents=True, exist_ok=True)

    names = [n.strip() for n in args.only.split(",") if n.strip()] if args.only else list(BUILDERS.keys())
    manifest_path = out_dir.parent / "v10-manifest.json"
    manifest = {}
    if manifest_path.exists():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}

    for n in names:
        if n not in BUILDERS:
            raise SystemExit(f"unknown prop: {n}; available: {', '.join(BUILDERS)}")
        manifest[n] = build_one(n, out_dir, blend_dir)

    if out_dir == MODELS_DIR:
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    total_tris = sum(v["tris"] for v in manifest.values())
    print(f"[v10] built {len(names)} props; manifest total tris={total_tris}")


if __name__ == "__main__":
    main()