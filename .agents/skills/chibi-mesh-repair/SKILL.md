---
name: chibi-mesh-repair
description: Repairs chibi character meshes on the original topology, including waist seams, elbow holes, hair gaps, clothing openings, hands, and shoes. Use when a Q-version model has split parts, holes, bad silhouettes, or clothing that breaks during bow, walk, or arm raise.
---

# Q 版角色网格修复

在原网格上修接缝、开口和局部轮廓。不要靠新补片、双面渲染或调整绘制顺序遮问题。

## 何时使用

- 鞠躬、抬臂、走路时露黑洞或接缝分离
- 头发、裙子、袖口、袜口有开口
- 手指过直、鞋袜轮廓差、局部法线噪声重
- 当前阶段是 P0-01 或 P0-02

开始前先确认已完成审计，并已选定源模型。验收方法见 [chibi-blender-qa](../chibi-blender-qa/SKILL.md)。

## 输入与输出

P0-01：

- 输入：04 源 GLB
- 脚本：`build.py`
- 输出：新目录中的 `Whale_V2.blend`、`qa.json`、`front.png`、`angle.png`、`before.png`、`after.png`

P0-02：

- 输入：未经手动摆姿的 P0-01 工程
- 脚本：`refine.py`
- 输出：新目录，外加 `hand.png`、`feet.png`、`bow.png`

目标目录必须不存在。详细命令见脚本目录 `README.md`。

## P0-01 做法

1. 导入源模型，确认 46 骨、108 动作。
2. 清掉活动动作，回到静姿。
3. 记录静止时裙口与腰带的对应点。鲸屋阈值：裙顶点 `z >= .37`，与腰带距离 `< .005`，对应点至少 10 个。
4. 先测量原裙在 Bow / walk / Wave 上的接缝距离。
5. 把裙子从 Hip 刚性挂接改为对象父级 + Armature。裙腰跟随邻近腰带的 `Spine01/Spine02` 权重，向下平滑回到 Hip。
6. 按部位分集合，复制独立材质。手臂和腿只增加 `EDIT_` 选择组，不切断手腕和双腿连续拓扑。
7. 只封已知开口。鲸屋 P0-01 封左右肘接触裙身的 4 个开口：`skirt` 2 个，左右臂各 1 个。
8. 打包贴图，保存，回读。
9. 再测同一批裙腰点对。P95 必须下降。静姿裙子最大漂移应接近 0。

补洞规则：

- 在临时 bmesh 副本上跨 UV 缝识别简单边环
- 只接受空间范围匹配的开口
- 新面使用独立内侧材质
- 预期开口数量不符就失败
- 不要为了“水密”去封所有 boundary

## P0-02 做法

1. 确认输入没有活动动作，袖口和鞋袜已是独立材质。
2. 继续封指定开口：发后与裙背相接处、袜口。鲸屋保留有分叉的袜褶边界，不强制跨接。
3. 局部平滑手脚起伏。位置重合的 UV 缝顶点共享位移，但不焊接，不改蒙皮索引。
4. 手腕固定，把原先水平伸直的指尖收回一点。
5. 固定袜口和鞋底附近顶点，避免轮廓修正带动接地点。
6. 降低袖口和鞋袜法线强度，只柔化白色饰边，不把手、金边、深蓝袖子刷白。
7. 回读后检查新增面数量、面积、绕序，以及裙腰测量是否回归。

## 验收

P0-01 至少检查：

- 回读后仍是 108 动作、3 张 packed 贴图
- 蒙皮权重和约为 1
- 裙腰 P95 改善
- `before.png` / `after.png` 同帧对照
- 近景是否还看得到黑洞

P0-02 至少检查：

- 新增面无退化、无反向、无残留开边
- 袜口和鞋底固定点漂移为 0
- 裙腰测量不回归
- 手、脚、鞠躬发束内侧近景

数值通过但近景仍有洞，这一轮不算完成。

## 禁区

- 不要在运行时 92 骨模型上继续加补片
- 不要焊接会破坏 UV 的缝
- 不要把 `EDIT_` 组算进蒙皮权重
- 不要重绘整套贴图来掩盖开口
- 不要在本阶段重做脸、步态或插件适配

参数、阈值和鲸屋实测见 [reference.md](reference.md)。
