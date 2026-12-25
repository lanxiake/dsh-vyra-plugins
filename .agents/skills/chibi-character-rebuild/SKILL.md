---
name: chibi-character-rebuild
description: Rebuilds a flawed chibi or anime 3D character from existing source assets instead of patching a broken runtime model. Use when the user reports bad character modeling, mesh splits, color, expression, stiff motion, rigging, or asks to reconstruct a Q-version character, whale maid, 大肥鱼, or dsh-whale-room character.
---

# Q 版角色重构总控

先判断问题来自原始设计，还是后续加工管线。已验证经验是：原始贴图模型往往可复用，插件运行时模型上的补片、覆盖层和透明排序修很多轮也不会过关。

本技能只做总控。具体操作继续读取对应阶段技能，不要在本文件里展开全部参数。

## 何时使用

出现以下任一情况时使用：

- 角色外形、拆分、颜色、表情、动作、绑定存在系统性问题
- 多轮局部修复无效
- 用户要求重构 3D 人物，或要求先确认方案再动手
- 需要把独立 Blender 工程推进到可交接状态

## 必读顺序

1. 本文件：边界、阶段、禁区
2. [chibi-character-audit](../chibi-character-audit/SKILL.md)：先审计，再决定是否复用素材
3. 按当前缺口读取：
   - 网格 / 接缝 / 开口：[chibi-mesh-repair](../chibi-mesh-repair/SKILL.md)
   - 脸 / 眨眼 / 表情：[chibi-face-expression](../chibi-face-expression/SKILL.md)
   - 骨骼 / 步态 / 待机 / 衔接：[chibi-rig-motion](../chibi-rig-motion/SKILL.md)
   - 手部指骨 / 掌心 / 指缝：[chibi-hand-digits](../chibi-hand-digits/SKILL.md)
4. 每轮结束读取 [chibi-blender-qa](../chibi-blender-qa/SKILL.md)
5. 只有用户明确要求接入插件时，才读 [chibi-plugin-handoff](../chibi-plugin-handoff/SKILL.md)

通用 Blender 绑定和动画知识可参考已有 `blender-character-rigging`、`blender-animation`、`blender-asset-qa`。本技能族记录的是这条 Q 版角色管线的已验证做法。

## 开工前必须确认

向用户确认，或从已确认上下文继承：

1. 角色辨识度保留到什么程度
2. 是否允许使用用户已有源模型
3. 授权范围。大肥鱼形象沿用 CC BY-NC-SA 4.0，重做网格不能解除限制
4. 本轮是否只做独立 Blender 工程，不替换运行时 GLB
5. 用户是否要求每轮完成后打开 Blender 预览

未确认前，不要从零重做角色，也不要覆盖插件里的 `whale_chibi_anim.glb`。

## 默认路线

```
审计素材与运行时模型
  -> 选定源模型
  -> 独立 V2 工程
  -> 网格修复
  -> 面部与表情
  -> 骨骼与动作
  -> 回读验收 + Blender 预览
  -> 角色过关后再做电影感场景
  -> 最后才考虑运行时交接
```

角色未过关前，不要先堆电影滤镜、Bloom 或场景特效。场景已有后期时，优先修角色本身。

## 阶段地图

以鲸屋 V2 已验证管线为样板。新项目沿用阶段顺序，不要跳步。

| 阶段 | 输入 | 脚本 | 产出 |
|------|------|------|------|
| 审计 | 素材目录 + 运行时 GLB | 诊断脚本，隔离进程 | 源模型结论 |
| P0-01 | 04 贴图源模型 | `build.py` | 裙腰蒙皮、肘下补洞 |
| P0-02 | P0-01 静姿工程 | `refine.py` | 头发、服装、手脚 |
| P0-03 | P0-02 静姿工程 | `face.py` | 可调 SoftSmile |
| P0-04 | P0-03 工程 | `eyes.py` | 眨眼、视线、眉毛 |
| P0-05 | P0-04 静姿工程 | `emotion.py` | 五情绪、八控制 |
| P1-01 | P0-05 静姿工程 | `motion.py` | 行走、呼吸、跟随 |
| P1-02 | P1-01 工程 | `observe.py` | 观察待机 |
| P1-03 | P1-02 工程 | `greeting.py` | 招手 `V2_Greet` |
| P1-04 | P1-03 工程 | `digits.py` | 双手十指骨与袖口权重 |
| P1-05 | P1-04 工程 | `polish.py` | 肘腕错峰与挥手掌心朝前 |
| P1-06 | P1-05 工程 | `webbing.py` | 双手指缝加深 |
| P1-07 | P1-06 工程 | `transitions.py` | 起收步与动作平滑衔接 |
| P1-08 | P1-07 工程 | `performance.py` | 呼吸/眼神/手指表演分层 |
| P1-09 | P1-08 工程 | `qa_v2.py` | 全量数值回归与多角度验收 |

脚本目录：`plugins/dsh-whale-room/assets-src/blender/character-v2/`  
复现命令见该目录 `README.md`。详细参数见 [reference.md](reference.md)。

## 硬性规则

- 每阶段从上一份已保存 `.blend` 读取，输出到新目录。目标目录已存在则失败。
- 禁止覆盖旧工程，禁止改用户正在查看的 Blender 窗口。
- 验收必须回读保存后的工程，不能只看内存状态。
- 数值过关仍要看同机位渲染图。
- 保留原动作库和 packed 贴图，除非该阶段明确声明会改权重。
- 46 骨（P1-04 起 56 骨）V2 工程不能直接覆盖 92 骨运行时模型。
- 连指网格加单根短指骨后仍不适合大幅握拳，不能宣称已完成精细抓握。
- 不提交 Git，除非用户明确要求。
- 对话使用中文。PowerShell 使用 PowerShell 语法。

## 本轮工作方式

1. 先说明本轮要解决的问题和验收标准。
2. 只推进一个阶段，或一个用户已确认的阶段组。
3. 先在临时目录试跑，再写入正式 `.anim-build/v2-*` 目录。
4. 回读、渲染、看图、再打开独立 Blender 窗口。
5. 向用户报告：做了什么、验证数据、预览位置、限制、下一阶段建议。

## 完成定义

一轮完成必须同时满足：

- 新工程已保存，旧工程仍在
- 回读检查通过
- 有 `qa.json` 和关键渲染图
- 用户能在 Blender 里看到当前阶段结果
- 明确写出尚未接入插件、尚未完成的项

## 参考

- 路径、坐标系、阶段输入输出、已验证结论：[reference.md](reference.md)
