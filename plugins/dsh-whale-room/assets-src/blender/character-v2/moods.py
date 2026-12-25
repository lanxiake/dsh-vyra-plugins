"""P0-05 表情数据，构建、渲染和 Blender 菜单共用。"""

CONTROLS = (
    ("Blink", "眨眼"), ("LookX", "水平视线"), ("LookY", "垂直视线"),
    ("BrowLift", "眉毛升降"), ("SoftSmile", "收口"), ("BrowTilt", "眉尾倾斜"),
    ("LipCurve", "嘴角弧度"), ("Blush", "脸红"),
)

PRESETS = {
    "neutral": ("日常", (0., 0., 0., 0., 1., 0., 0., 0.)),
    "happy": ("开心", (1., 0., 0., .4, .28, -.15, .31, .54)),
    "sad": ("委屈", (0., 0., .84, -.4, .98, 1., -.91, .24)),
    "shy": ("害羞", (.38, -1., -.95, .08, .97, .43, .06, 1.)),
    "sleepy": ("困倦", (.81, .12, -.77, -.62, .34, .18, -.2, .03)),
}


def apply_mood(rig, name):
    """一次写入全套值，不保留上一个预设的残余表情。"""
    for (prop, _), value in zip(CONTROLS, PRESETS[name][1], strict=True):
        rig[prop] = value
    rig.update_tag()
