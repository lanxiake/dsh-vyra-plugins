"""在新的 Blender 图形窗口中安排角色预览，不保存任何改动。"""
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from moods import CONTROLS, PRESETS, apply_mood
from transitions import DEMO, START, compose, route

MOTIONS = (("V2_Walk", "行走", ""), ("V2_Breathe", "待机", ""),
           ("V2_Observe", "观察", ""), ("V2_Greet", "招手", ""), (DEMO, "连贯演示", ""))


def play(scene, action, frame=0):
    """切换预览片段，清掉上一动作未被新曲线接管的自动表情。"""
    rig = scene.objects["WhaleRig"]
    rig.animation_data.action = action
    for prop in ("AutoBlink", "AutoLookX", "AutoLookY"):
        if prop in rig:
            rig[prop] = 0.
    rig.update_tag()
    scene.frame_start, scene.frame_end = 0, int(action.frame_range[1])-1
    scene.frame_set(frame)


def transition(scene, target):
    """拼接短过渡并预留目标动作前半秒，定时器按实际播放进度无缝交接。"""
    source = scene.objects["WhaleRig"].animation_data.action
    if source.get("whale_bridge"):
        source["next_clip"] = target.name
        return
    frame = max(0, min(scene.frame_current, int(source.frame_range[1])-1))
    segments = route(source.name, frame, target.name)
    if not segments:
        play(scene, target)
        return
    boundary = sum(abs(n) for _, _, n in segments)
    temp = compose("Whale_Preview_Bridge", segments + [(target.name, 0, 12)])
    temp["whale_bridge"] = True
    play(scene, temp)

    def finish():
        """只接管本次临时动作；文件切换、撤销或手动改变动作后停止。"""
        try:
            rig = scene.objects.get("WhaleRig")
            if rig and rig.animation_data and rig.animation_data.action == temp:
                playing = any(w.scene == scene and w.screen.is_animation_playing
                              for w in bpy.context.window_manager.windows)
                if playing and scene.frame_current < boundary:
                    return .02
                queued = bpy.data.actions.get(temp.get("next_clip", ""))
                play(scene, target, max(0, scene.frame_current-boundary))
                if queued and queued != target:
                    if playing:
                        transition(scene, queued)
                    else:
                        play(scene, queued)
            if not temp.users:
                bpy.data.actions.remove(temp)
        except ReferenceError:
            return None
        return None

    bpy.app.timers.register(finish, first_interval=.02)


class WHALE_OT_motion(bpy.types.Operator):
    """仅在预览动作之间切换，避免替换用户编辑中的其他动作。"""

    bl_idname = "whale.motion"
    bl_label = "切换动作"
    bl_options = {"UNDO"}
    clip: bpy.props.EnumProperty(items=MOTIONS)

    @classmethod
    def poll(cls, context):
        """兼容尚未添加观察动作的旧工程。"""
        rig = context.scene.objects.get("WhaleRig")
        anim = rig and rig.animation_data
        names = {item[0] for item in MOTIONS}
        return bool(anim and anim.action and (anim.action.name in names or anim.action.get("whale_bridge")))

    def execute(self, context):
        """播放时平滑衔接；暂停、后台或旧工程仍可直接定位。"""
        scene = context.scene
        action = bpy.data.actions.get(self.clip)
        if action is None:
            return {"CANCELLED"}
        if context.screen and context.screen.is_animation_playing and START in bpy.data.actions:
            if scene.objects["WhaleRig"].animation_data.action == action:
                return {"FINISHED"}
            transition(scene, action)
        else:
            play(scene, action)
        return {"FINISHED"}


class WHALE_OT_mood(bpy.types.Operator):
    """设置当前角色的表情，可撤销。"""

    bl_idname = "whale.mood"
    bl_label = "应用表情"
    bl_options = {"UNDO"}
    preset: bpy.props.EnumProperty(items=[(k, v[0], "") for k, v in PRESETS.items()])

    @classmethod
    def poll(cls, context):
        """仅在具有完整控制器的工程启用。"""
        rig = context.scene.objects.get("WhaleRig")
        return rig is not None and all(prop in rig for prop, _ in CONTROLS)

    def execute(self, context):
        """刷新属性与关联形态键，不写入时间线。"""
        apply_mood(context.scene.objects["WhaleRig"], self.preset)
        context.view_layer.update()
        return {"FINISHED"}


class WHALE_PT_expression(bpy.types.Panel):
    """为当前会话提供眼神和表情快捷控制，不向工程写入脚本。"""

    bl_label = "Whale · 表情"
    bl_space_type = "VIEW_3D"
    bl_region_type = "HEADER"
    bl_ui_units_x = 15

    def draw(self, context):
        """仅展示当前工程中已有的属性。"""
        rig = context.scene.objects.get("WhaleRig")
        if rig is None:
            return
        if WHALE_OT_mood.poll(context):
            grid = self.layout.grid_flow(columns=2, even_columns=True)
            for name, (label, _) in PRESETS.items():
                grid.operator("whale.mood", text=label).preset = name
            self.layout.separator()
        for prop, label in CONTROLS:
            if prop in rig:
                self.layout.prop(rig, f'["{prop}"]', text=label, slider=True)


def expression_header(self, context):
    """将入口放在视口左上角，避免小屏幕上被挤出。"""
    if context.scene.objects.get("WhaleRig"):
        self.layout.popover(panel="WHALE_PT_expression", text="表情", icon="VIEW_CAMERA")
        if WHALE_OT_motion.poll(context):
            row = self.layout.row(align=True)
            for clip, label, _ in MOTIONS:
                if clip in bpy.data.actions:
                    row.operator("whale.motion", text=label).clip = clip


def focus_character():
    """选择表情控制骨架，展示半身和对象自定义属性。"""
    rig = bpy.context.scene.objects["WhaleRig"]
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    window = bpy.context.window_manager.windows[0]
    animate = WHALE_OT_motion.poll(bpy.context)
    for area in window.screen.areas:
        space = area.spaces.active
        if area.type == "PROPERTIES":
            space.context = "OBJECT"
        if area.type == "VIEW_3D":
            space.overlay.show_overlays = False
            space.shading.type = "MATERIAL"
            space.shading.studiolight_background_alpha = 0
            view = space.region_3d
            view.view_perspective = "ORTHO"
            view.view_location = (0, -.16, .635)
            view.view_rotation = Vector((-.22, 1, -.025)).to_track_quat("-Z", "Y")
            view.view_distance = 1.02
            if animate:
                view.view_location = (0, -.1, .49)
                view.view_rotation = Vector((-.55, 1, -.04)).to_track_quat("-Z", "Y")
                view.view_distance = 1.65
                region = next(r for r in area.regions if r.type == "WINDOW")
                with bpy.context.temp_override(window=window, area=area, region=region):
                    bpy.context.scene.sync_mode = "FRAME_DROP"
                    if not window.screen.is_animation_playing:
                        bpy.ops.screen.animation_play()
                    print("Whale playback:", window.screen.is_animation_playing, flush=True)
    return None


if __name__ == "__main__":
    bpy.utils.register_class(WHALE_OT_motion)
    bpy.utils.register_class(WHALE_OT_mood)
    bpy.utils.register_class(WHALE_PT_expression)
    bpy.types.VIEW3D_HT_header.prepend(expression_header)
    if not bpy.app.background:
        bpy.app.timers.register(focus_character, first_interval=.5)
