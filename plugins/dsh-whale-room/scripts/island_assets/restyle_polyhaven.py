"""把 Poly Haven CC0 免费模型低模化并重着色为与晴海小岛一致的柔和低多边形风格。"""
from pathlib import Path

import bpy
import numpy as np

from blender_common import (
    export_glb,
    glb_has_vertex_colors,
    linear_to_srgb_array,
    make_material,
    reset_scene,
    srgb_to_linear_array,
)

CACHE_ROOT = Path(r"E:\my-project\.tools\polyhaven-cache")


def _find_image(material):
    if not material or not material.use_nodes or not material.node_tree:
        return None
    for node in material.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image is not None:
            return node.image
    return None


def _load_image_pixels(image):
    width, height = image.size
    if width <= 0 or height <= 0:
        return None
    try:
        raw = np.array(image.pixels[:], dtype=np.float32)
    except Exception:
        return None
    if raw.size < width * height * 3:
        return None
    pixels = raw.reshape(height, width, 4) if raw.size >= width * height * 4 else raw.reshape(height, width, 3)
    # Blender 的 Image.pixels 对 sRGB 贴图返回线性值；统一转换到 sRGB 做调色，再转回线性写入顶点色。
    if image.colorspace_settings.name == "sRGB":
        rgb = linear_to_srgb_array(pixels[..., :3])
    else:
        rgb = pixels[..., :3].copy()
    return rgb


def _sample(pixels, u, v):
    h, w, _ = pixels.shape
    # Blender 图像行从底部开始，UV 的 v 同样从底部开始。
    x = int((u % 1.0) * w) % w
    y = int((v % 1.0) * h) % h
    x0, x1 = (x - 1) % w, (x + 1) % w
    y0, y1 = (y - 1) % h, (y + 1) % h
    return (
        pixels[y, x] * 0.4
        + pixels[y, x0] * 0.15
        + pixels[y, x1] * 0.15
        + pixels[y0, x] * 0.15
        + pixels[y1, x] * 0.15
    )


def _stylize(rgb, params):
    rgb = np.clip(np.array(rgb, dtype=np.float32), 0.0, 1.0)
    contrast = params.get("contrast", 0.82)
    saturation = params.get("saturation", 0.7)
    lift = params.get("lift", 0.12)
    tint = np.array(params.get("tint", (1.0, 1.0, 1.0)), dtype=np.float32)
    tint_mix = params.get("tint_mix", 0.0)
    rgb = np.clip((rgb - 0.5) * contrast + 0.5, 0.0, 1.0)
    lum = float(0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2])
    rgb = np.clip(lum + (rgb - lum) * saturation, 0.0, 1.0)
    rgb = np.clip(rgb * (1.0 - lift) + lift, 0.0, 1.0)
    rgb = np.clip(rgb * (1.0 - tint_mix) + tint * tint_mix, 0.0, 1.0)
    return rgb


def _base_color(material):
    if material and material.use_nodes and material.node_tree:
        for node in material.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                return tuple(node.inputs["Base Color"].default_value[:3])
    return (0.8, 0.8, 0.8)


def restyle_asset(
    asset_id,
    out_path,
    material_name,
    params,
    target_size,
    size_mode="max",
    target_tris=900,
    roughness=0.82,
):
    src = CACHE_ROOT / asset_id / f"{asset_id}.gltf"
    if not src.exists():
        raise FileNotFoundError(f"缺少 Poly Haven 源文件：{src}")

    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(src))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"{asset_id}: glTF 中没有网格")

    bpy.ops.object.select_all(action="DESELECT")
    for obj in meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    mesh = obj.data
    uv_layer = mesh.uv_layers.active
    if uv_layer is None:
        mesh.uv_layers.new(name="UVMap")
        uv_layer = mesh.uv_layers.active

    # 导入后立即缓存每种材质的贴图像素；后续会删掉旧材质。
    mat_pixels = {}
    mat_fallback = {}
    for idx, mat in enumerate(mesh.materials):
        image = _find_image(mat)
        pixels = _load_image_pixels(image) if image else None
        mat_pixels[idx] = pixels
        mat_fallback[idx] = _base_color(mat)

    # 低模化：先 Decimate 再三角化，保留 UV 与材质槽。
    mesh.calc_loop_triangles()
    source_tris = max(1, len(mesh.loop_triangles))
    if source_tris > target_tris:
        modifier = obj.modifiers.new("Decimate", "DECIMATE")
        modifier.decimate_type = "COLLAPSE"
        modifier.ratio = max(0.01, target_tris / source_tris)
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    tri_modifier = obj.modifiers.new("Triangulate", "TRIANGULATE")
    bpy.ops.object.modifier_apply(modifier=tri_modifier.name)

    mesh = obj.data
    uv_layer = mesh.uv_layers.active
    for poly in mesh.polygons:
        poly.use_smooth = False

    # 归一化尺寸与落地点：居中 XY，最低点贴地（Z=0）。
    coords = np.array([v.co[:] for v in mesh.vertices], dtype=np.float64)
    mins, maxs = coords.min(axis=0), coords.max(axis=0)
    dims = maxs - mins
    if size_mode == "height":
        scale = target_size / max(dims[2], 1e-6)
    else:
        scale = target_size / max(dims.max(), 1e-6)
    center = (mins + maxs) * 0.5
    for vert in mesh.vertices:
        x, y, z = vert.co
        vert.co = ((x - center[0]) * scale, (y - center[1]) * scale, (z - mins[2]) * scale)

    # 逐面采样原贴图（面中心 UV 的平均色），把纹理压成低多边形色块。
    color_attr = mesh.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
    old_materials = list(mesh.materials)
    for poly in mesh.polygons:
        mat_idx = poly.material_index
        pixels = mat_pixels.get(mat_idx)
        if pixels is not None:
            u_sum = v_sum = 0.0
            for loop_index in poly.loop_indices:
                uv = uv_layer.data[loop_index].uv
                u_sum += uv[0]
                v_sum += uv[1]
            n = len(poly.loop_indices)
            rgb = _sample(pixels, u_sum / n, v_sum / n)
        else:
            rgb = np.array(mat_fallback.get(mat_idx, (0.8, 0.8, 0.8)), dtype=np.float32)
            # 兜底颜色通常是线性值，转到 sRGB 再做同样的调色。
            rgb = linear_to_srgb_array(rgb)
        out_srgb = _stylize(rgb, params)
        out_linear = srgb_to_linear_array(out_srgb)
        rgba = (float(out_linear[0]), float(out_linear[1]), float(out_linear[2]), 1.0)
        for loop_index in poly.loop_indices:
            color_attr.data[loop_index].color = rgba

    stylized_mat = make_material(material_name, (1.0, 1.0, 1.0), roughness=roughness, vertex_color=True)
    mesh.materials.clear()
    mesh.materials.append(stylized_mat)
    for poly in mesh.polygons:
        poly.material_index = 0

    export_glb(out_path, [obj])
    if not glb_has_vertex_colors(out_path):
        raise RuntimeError(f"{asset_id}: 导出 GLB 缺少 COLOR_0 顶点色")
    print(f"[restyle] {asset_id} tris {source_tris} -> {len(mesh.loop_triangles)} ({len(mesh.polygons)} faces)")
    return obj


def build_polyhaven_models(out_dir):
    out_dir = Path(out_dir)
    configs = [
        dict(
            asset_id="lambis_shell", out_name="shell_conch.glb", material_name="IslandShellConch",
            target_size=0.5, size_mode="max", target_tris=1200, roughness=0.55,
            params=dict(contrast=0.78, saturation=0.55, lift=0.16, tint=(1.0, 0.86, 0.74), tint_mix=0.35),
        ),
        dict(
            asset_id="rock_09", out_name="rock_beach_large.glb", material_name="IslandRock",
            target_size=1.15, size_mode="max", target_tris=650, roughness=0.9,
            params=dict(contrast=0.7, saturation=0.32, lift=0.23, tint=(0.82, 0.79, 0.71), tint_mix=0.45),
        ),
        dict(
            asset_id="moon_rock_03", out_name="rock_beach_small.glb", material_name="IslandRock",
            target_size=0.72, size_mode="max", target_tris=600, roughness=0.9,
            params=dict(contrast=0.7, saturation=0.32, lift=0.23, tint=(0.82, 0.79, 0.71), tint_mix=0.45),
        ),
        dict(
            asset_id="potted_plant_04", out_name="beach_succulent.glb", material_name="IslandSucculent",
            target_size=0.55, size_mode="height", target_tris=1100, roughness=0.8,
            params=dict(contrast=0.78, saturation=0.88, lift=0.12, tint=(0.99, 0.89, 0.75), tint_mix=0.18),
        ),
        dict(
            asset_id="planter_box_01", out_name="planter_box.glb", material_name="IslandPlanterBox",
            target_size=0.86, size_mode="max", target_tris=700, roughness=0.86,
            params=dict(contrast=0.72, saturation=0.55, lift=0.25, tint=(0.96, 0.84, 0.66), tint_mix=0.45),
        ),
        dict(
            asset_id="wooden_crate_01", out_name="beach_crate.glb", material_name="IslandCrate",
            target_size=0.62, size_mode="max", target_tris=700, roughness=0.86,
            params=dict(contrast=0.72, saturation=0.5, lift=0.24, tint=(0.95, 0.82, 0.64), tint_mix=0.48),
        ),
        dict(
            asset_id="wicker_basket_01", out_name="beach_basket.glb", material_name="IslandBasket",
            target_size=0.55, size_mode="max", target_tris=800, roughness=0.88,
            params=dict(contrast=0.78, saturation=0.45, lift=0.26, tint=(0.94, 0.84, 0.66), tint_mix=0.5),
        ),
        dict(
            asset_id="wooden_stool_01", out_name="beach_stool.glb", material_name="IslandStool",
            target_size=0.48, size_mode="height", target_tris=650, roughness=0.86,
            params=dict(contrast=0.72, saturation=0.5, lift=0.24, tint=(0.95, 0.83, 0.65), tint_mix=0.48),
        ),
    ]
    for cfg in configs:
        restyle_asset(
            cfg["asset_id"],
            out_dir / cfg["out_name"],
            cfg["material_name"],
            cfg["params"],
            cfg["target_size"],
            cfg["size_mode"],
            cfg["target_tris"],
            cfg["roughness"],
        )