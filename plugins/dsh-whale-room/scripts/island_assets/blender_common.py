"""Blender 4.2 岛屿资产管线公共工具（在 Blender 后台 Python 中运行）。"""
import json
import math
import struct
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(name, color, roughness=0.82, metallic=0.0, vertex_color=False, double_sided=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = not double_sided
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if vertex_color:
        vc = nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Col"
        links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (*color[:3], 1.0)
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def linear_rgb(hex_color):
    """#RRGGBB（sRGB）→ Blender 节点使用的线性 RGB。"""
    value = hex_color.lstrip("#")
    srgb = [int(value[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb)


def new_mesh(name, verts, faces, materials, face_materials=None, uvs=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    mesh.update()
    for mat in materials:
        mesh.materials.append(mat)
    if face_materials is not None:
        for poly, index in zip(mesh.polygons, face_materials):
            poly.material_index = index
    for poly in mesh.polygons:
        poly.use_smooth = False
    if uvs is not None:
        layer = mesh.uv_layers.new(name="UVMap")
        for i, uv in enumerate(uvs):
            layer.data[i].uv = uv
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def prism_between(p0, p1, r0, r1, sides=5):
    """两点之间的低面数棱柱（用于树干/伞骨/伞杆），返回 verts, faces, ring start indices。"""
    p0 = Vector(p0)
    p1 = Vector(p1)
    axis = (p1 - p0)
    if axis.length < 1e-6:
        return [], []
    axis.normalize()
    ref = Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((1, 0, 0))
    side = axis.cross(ref).normalized()
    fwd = axis.cross(side).normalized()
    verts = []
    for center, radius in ((p0, r0), (p1, r1)):
        for k in range(sides):
            a = (k / sides) * math.tau
            verts.append(center + side * (math.cos(a) * radius) + fwd * (math.sin(a) * radius))
    faces = []
    for k in range(sides):
        k2 = (k + 1) % sides
        faces.append((k, k2, sides + k2, sides + k))
    return verts, faces


def append_geometry(target, verts, faces, face_mats, materials, vert_offset=0):
    target["verts"].extend(verts)
    target["faces"].extend([tuple(i + vert_offset for i in face) for face in faces])
    target["face_mats"].extend(face_mats)


def export_glb(path, objects=None):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    if objects is None:
        objects = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_vertex_color="MATERIAL",
        export_all_vertex_colors=False,
        export_materials="EXPORT",
        export_normals=True,
        export_texcoords=True,
    )
    print(f"[glb] {path} ({Path(path).stat().st_size} bytes)")


def glb_has_vertex_colors(path):
    """检查导出的 GLB JSON 块里是否存在 COLOR_0（验证顶点色导出成功）。"""
    data = Path(path).read_bytes()
    magic, version, _length = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF":
        return False
    chunk_len, chunk_type = struct.unpack_from("<I4s", data, 12)
    doc = json.loads(data[20:20 + chunk_len].decode("utf-8"))
    return any("COLOR_0" in prim.get("attributes", {}) for mesh in doc.get("meshes", []) for prim in mesh.get("primitives", []))


def srgb_to_linear_array(rgb):
    rgb = np.clip(rgb, 0.0, 1.0)
    return np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)


def linear_to_srgb_array(rgb):
    rgb = np.clip(rgb, 0.0, 1.0)
    return np.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * np.power(rgb, 1 / 2.4) - 0.055)