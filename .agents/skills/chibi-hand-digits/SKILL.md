---
name: chibi-hand-digits
description: Adds single-bone digits to webbed chibi hands without retopology, fixes wrist cuff twist, verifies palm orientation during wave/greet, and deepens finger webbing on the original topology. Use when chibi hands look like mittens, fingers stick together, cuffs twist on wrist rotation, or a waving palm faces the wrong way.
---

# Q 版角色手部指骨与指缝精修

在原始连指网格上增加十根短指骨并加深指缝，不重拓扑、不破坏 UV。适合小幅舒展、挥手和放松姿态，不适合大幅握拳或精细抓握。

## 何时使用

- 原模型只有 `L_Hand` / `R_Hand`，缺少指骨导致手部僵硬
- 挥手或抬手时袖口随手腕过度扭曲
- 挥手时掌心与手背朝向搞反
- 手指之间粘连明显、指缝过浅
- 当前阶段是 P1-03 至 P1-06

开始前需完成 P1-02 观察待机。验收方法见 [chibi-blender-qa](../chibi-blender-qa/SKILL.md)。

## 输入与输出

- **P1-03 招手（`greeting.py`）**：输入 P1-02 工程 → 新增 `V2_Greet`（0–95 帧，从呼吸第 0 帧起落）
- **P1-04 十指绑定（`digits.py`）**：输入 P1-03 工程 → 46 骨升至 56 骨（`L/R_Thumb..Little`），重算手部与袖口权重
- **P1-05 掌心修正（`polish.py`）**：输入 P1-04 工程 → 修正挥手掌心朝前（`-Y`），同步优化步态肘腕错峰
- **P1-06 指缝加深（`webbing.py`）**：输入 P1-05 工程 → 沿原拓扑收短双手指蹼，保留指尖、腕部与权重

每阶段必须输出到新目录，不覆盖上一阶段工程。

## 核心做法

1. **非连接短指骨**：在 `L_Hand` / `R_Hand` 下新建 5 根非连接短指骨，不改动原骨架其余父子关系。
2. **袖口抗扭转**：手腕与袖口共用截面时，不要按 `EDIT_hand` 硬切；用平滑过渡降低袖口随 `Hand` 扭转的比例，把权重平缓交回 `Forearm`。
3. **横截面分摊指骨权重**：按各指尖在手掌横截面的距离分布做平滑权重分配，确保每根指骨都有主导顶点（权重 > 0.5），且所有变形骨权重和严格归一化为 1。
4. **掌心法线数学校验**：用 `(Little.head - Index.head) × (Middle.tail - Middle.head)` 计算左手掌面法线，在挥手平台段（36–71 帧）校验其与正面 `-Y` 的点积 `>= 0.99`，避免目测误判手心手背。
5. **原拓扑指缝加深**：先对静姿手掌做等间距横切定位指蹼深度，再沿手掌长度方向做高斯平滑回缩；不增删点、不焊接 UV 缝，回读后检查三角面面积比和翻面数。

## 验收

- **P1-04**：回读后 56 骨、动作数与 3 张 packed 贴图不变；双臂权重归一化误差 `<= .001`；每根指骨存在权重 `> .5` 的主导顶点；4 个预览动作双臂首尾循环误差 `< .0001`。
- **P1-05**：挥手平台段掌心朝前点积 `>= .99`；抬手/放手过渡半帧最大转角平滑无突变；看同帧特写确认拇指在内侧、掌心朝前。
- **P1-06**：回读后调用 `calc_loop_triangles()`，改动区域三角面翻面数为 `0`、最小面积比 `> .2`、腕部无漂移；看挥手与放松近景确认指缝清晰、无褶皱撕裂。

## 禁区

- 不要在连指单节指骨网格上声称“已完成精细抓握或握拳”
- 不要用硬切顶点组的方式分离袖口和手掌（会产生接缝撕裂）
- 不要在未用掌心法线和同帧近景双校验前宣称挥手朝向正确
- 不要焊接或重拓扑手部网格而破坏原始贴图 UV
- 不要把 56 骨工程直接覆盖 92 骨运行时模型

参数、横截面标定与鲸屋实测见 [reference.md](reference.md)。
