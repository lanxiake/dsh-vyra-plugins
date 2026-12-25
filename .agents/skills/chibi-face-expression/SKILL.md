---
name: chibi-face-expression
description: Builds reversible chibi facial controls for smile, blink, gaze, brows, blush, and mood presets using shape keys plus materials. Use when expressions look broken, eyelids are overlays, eyes collapse, or the user asks to fix 表情, 眨眼, 视线, or 情绪.
---

# Q 版角色面部与表情

表情必须在同一套头部拓扑上可逆驱动。不要把闭眼形态键固定为 0，再靠覆盖层、透明度和眼球显隐假装眨眼。

## 何时使用

- 眨眼破洞、半闭眼形奇怪、视线把虹膜拉扁
- 微笑只能靠贴图或额外嘴部补片
- 需要日常 / 开心 / 委屈 / 害羞 / 困倦等可切换表情
- 当前阶段是 P0-03、P0-04 或 P0-05

网格未修好前不要做表情。验收见 [chibi-blender-qa](../chibi-blender-qa/SKILL.md)。

## 阶段顺序

1. P0-03 `face.py`：可调 `SoftSmile`，同时处理唇色、肤色、眼睛和头发材质
2. P0-04 `eyes.py`：`Blink`、`LookX`、`LookY`、`BrowLift`
3. P0-05 `emotion.py`：`BrowTilt`、`LipCurve`、`Blush` 和五个预设

每阶段都从上一份静姿工程读取，输出到新目录，保存后回读。

## P0-03 微笑

- 输入工程不能已有形态键，也不能处于摆姿状态。
- `head` 和 `mouth` 共用 `SoftSmile`。
- `0` 保持原始张嘴，`1` 为微笑，中间值必须可过渡。
- 世界位移转到对象空间后再写入形态键。
- 原始法线贴图如果烘进了张嘴凹槽，收口时要降低法线强度。
- 不新增覆盖网格。

验收：

- `0 / 0.5 / 1` 的实际位移与目标函数误差 `< 1e-5`
- 嘴部包围盒高度逐步下降
- 看 `front`、`angle`、`left`、`half`、`body`

`SoftSmile` 主要负责收口，不等于完整情绪。

## P0-04 眼睛

先分清网格职责。鲸屋模型里独立的 `eye_L/R` 主要是虹膜，眼白和上眼睑在 `head` 上。只缩放眼睛会把瞳孔压扁。

正确做法：

- 用形态键处理眼窝、眉毛和视线
- 用原表面材质计算眼皮遮挡和睫线
- 闭眼时把视线偏移衰减到 0
- 虹膜网格高度从睁眼到闭眼保持不变
- 双眼共用材质

不要：

- 新增透明眼皮平面
- 靠渲染顺序遮虹膜
- 在实体模式或直接导出 GLB 后宣称眨眼已完成

验收必须同时看：

- `early / half / late / closed`
- `angle / left`
- `look / other`
- `combined`

`qa.json` 里 L/R 记录 `[虹膜网格高度, 横向均值]`。高度差应 `<= .0001`，左右看时横向均值方向正确。

## P0-05 情绪

八个控制：

- `Blink` `LookX` `LookY` `BrowLift`
- `SoftSmile` `BrowTilt` `LipCurve` `Blush`

五个预设：日常、开心、委屈、害羞、困倦。切换时重设全部八个值，可撤销，不写关键帧。

`FaceCenter` 和 `FaceNormalSpace` 是眼睑、唇周柔光的坐标参考，不是渲染网格，不要删。

验收：

- 每个预设都真正驱动嘴和两侧眉毛
- 看正面样片，开心和委屈加侧面
- 动作和贴图数量不变

## 预览注意

眼皮和唇周效果依赖材质节点。必须用材质预览或渲染模式查看。`open_view.py` 只在用 `-P` 启动时提供临时菜单，不会写进工程。

Blender 驱动和材质节点不能直接当作 Three.js 表情控制器。运行时交接见 [chibi-plugin-handoff](../chibi-plugin-handoff/SKILL.md)。

参数、预设值和失败案例见 [reference.md](reference.md)。
