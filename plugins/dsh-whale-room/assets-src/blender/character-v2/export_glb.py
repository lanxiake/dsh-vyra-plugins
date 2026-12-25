"""第三阶段导出：从 P1-10 工程导出插件运行时 V2 GLB 并重新导入验证。"""
import json
import sys
from pathlib import Path

import bpy

# glTF 动画名 → 工程内动作名；运行时 manifest 只认左侧名字
EXPORT_ACTIONS = {
    "V2_Breathe": "V2_Breathe",
    "V2_Walk": "V2_Walk",
    "V2_Observe": "V2_Observe",
    "V2_Greet": "V2_Greet",
    "V2_Start": "V2_Start",
    "V2_StopL": "V2_StopL",
    "V2_StopR": "V2_StopR",
    "V2_Jump": "V2_Jump",
    "Bow": "Bow",
    "Eat": "Eat",
    "Type": "Type",
    "Sleep": "Sleep",
    "Talk": "Talk",
    "Nod": "Nod",
    "Laugh": "Laugh",
    # 思考：身体沿用呼吸待机，独立动作名供运行时挂思考表情（抬眼、侧看、皱眉）
    "Think": "V2_Breathe",
}
LID_FIELDS = ("LidZ", "LidTop", "LidBottom", "LidMask", "Lash")
# 骨架上的表情/跟随属性在导出采样时会作为未打关键帧通道的取值，统一复位到中性
NEUTRAL_RIG_PROPS = {
    "SoftSmile": 1., "Blink": 0., "LookX": 0., "LookY": 0., "BrowLift": 0., "BrowTilt": 0.,
    "LipCurve": 0., "Blush": 0., "HairLag": 0., "HemLag": 0., "AutoBlink": 0., "AutoLookX": 0., "AutoLookY": 0.,
}


def character_meshes(scene, rig):
    """只取挂在 WhaleRig 下的角色网格（蒙皮或骨骼父级），排除 Icosphere 等工程辅助物体。"""
    return [o for o in scene.objects if o.type == "MESH" and o.parent == rig]


def expose_lid_fields(obj):
    """P0-04 眼睑场（LidZ/LidTop/LidBottom/LidMask/Lash）复制为下划线前缀属性，glTF 才会导出；
    运行时卡通材质用它复现 Blender 眼睑混合着色器，否则闭眼只剩几何形变、眼睛仍画在脸上。"""
    for name in LID_FIELDS:
        src = obj.data.attributes.get(name)
        if src is None:
            continue
        if src.domain != "POINT" or src.data_type != "FLOAT":
            raise ValueError(f"{obj.name}.{name} 需要 POINT/FLOAT 属性")
        values = [0.] * len(src.data)
        src.data.foreach_get("value", values)
        dst = obj.data.attributes.get("_" + name) or obj.data.attributes.new("_" + name, "FLOAT", "POINT")
        dst.data.foreach_set("value", values)


def prepare_for_export(scene):
    """清理 EDIT_ 选择组与多余动作，网格数据改用对象名，并把精选动作按运行时名挂到 NLA。"""
    rig = scene.objects["WhaleRig"]
    if len(rig.data.bones) != 56:
        raise ValueError(f"期望 56 根骨骼，实际 {len(rig.data.bones)}")
    meshes = character_meshes(scene, rig)

    for obj in meshes:
        for vg in list(obj.vertex_groups):
            if vg.name.startswith("EDIT_"):
                obj.vertex_groups.remove(vg)
        # glTF 多材质网格会以网格数据名命名子图元；运行时按 skirt/eye_L 等名字做材质特判
        obj.data.name = obj.name
        expose_lid_fields(obj)

    for prop, value in NEUTRAL_RIG_PROPS.items():
        if prop in rig.keys():
            rig[prop] = value

    keep = set(EXPORT_ACTIONS.values())
    missing = keep - set(bpy.data.actions.keys())
    if missing:
        raise ValueError(f"缺少必选导出动作: {sorted(missing)}")
    for act in list(bpy.data.actions):
        if act.name not in keep:
            bpy.data.actions.remove(act, do_unlink=True)

    rig.animation_data_create()
    rig.animation_data.action = None
    for track in list(rig.animation_data.nla_tracks):
        rig.animation_data.nla_tracks.remove(track)
    for export_name, action_name in EXPORT_ACTIONS.items():
        act = bpy.data.actions[action_name]
        track = rig.animation_data.nla_tracks.new()
        track.name = export_name
        strip = track.strips.new(export_name, int(act.frame_range[0]), act)
        strip.name = export_name

    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    for obj in meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = rig
    return [o.name for o in meshes]


def export_and_verify(folder):
    """导出 GLB 到独立目录，清空场景后重新导入验证骨骼、网格名、动作与形态键。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    mesh_names = prepare_for_export(scene)

    glb_path = folder / "whale_v2.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_skins=True,
        export_all_influences=False,
        export_morph=True,
        export_morph_normal=True,
        export_attributes=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips=True,
        export_force_sampling=True,
        export_optimize_animation_size=True,
    )
    if not glb_path.exists():
        raise RuntimeError("GLB 导出失败，文件未生成")
    size_mb = round(glb_path.stat().st_size / (1024 * 1024), 2)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    # 导入器会为骨骼显示形状生成 Icosphere，不属于角色资产
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and o.data.name != "Icosphere"]
    actions = sorted(a.name for a in bpy.data.actions)
    morphs = sorted({kb.name for o in meshes if o.data.shape_keys
                     for kb in o.data.shape_keys.key_blocks if kb.name != "Basis"})
    report = {
        "glb_path": str(glb_path),
        "size_mb": size_mb,
        "bones": len(armatures[0].data.bones) if armatures else 0,
        "meshes": sorted(o.name for o in meshes),
        "mesh_data": sorted({o.data.name for o in meshes}),
        "images": len(bpy.data.images),
        "actions": actions,
        "morph_targets": morphs,
        "lid_meshes": sorted(o.data.name for o in meshes
                             if any(a.name.lower() == "_lidz" for a in o.data.attributes)),
    }
    if not {"head", "eye_L", "eye_R"} <= set(report["lid_meshes"]):
        raise ValueError(f"眼睑场未导出: {report['lid_meshes']}")
    missing_clips = [n for n in EXPORT_ACTIONS if not any(a.startswith(n + "_") or a == n for a in actions)]
    if report["bones"] != 56 or missing_clips or not set(mesh_names) <= set(report["mesh_data"]):
        raise ValueError(f"回读验收未通过: missing={missing_clips} {report}")

    (folder / "export_qa.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf8")
    print("EXPORT PASS", json.dumps({k: report[k] for k in ("size_mb", "bones", "mesh_data")}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    export_and_verify(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
