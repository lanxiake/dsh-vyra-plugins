---
name: chibi-plugin-handoff
description: Defines the handoff boundary between an offline chibi Blender character and a DSH or Three.js runtime. Use when asked to replace whale_chibi_anim.glb, export V2, wire expressions into the plugin, or start cinematic scene work after character repair.
---

# Q 版角色插件交接

独立 Blender 工程通过验收，不等于可以替换运行时模型。交接前先核对骨架、朝向、表情实现和授权。

## 何时使用

- 用户要求把新模型接入插件
- 用户要求导出 GLB / 替换 `whale_chibi_anim.glb`
- 用户要求开始做电影感场景
- 需要说明当前 V2 做到了哪一步

角色网格、表情、动作仍明显不合格时，回到对应阶段技能，不要开始交接。

## 当前已验证状态

鲸屋 V2 目前是离线工程：

- 最新工程：`plugins/dsh-whale-room/.anim-build/v2-p1-02/Whale_V2.blend`
- 46 骨，原 108 动作保留，新增行走、呼吸、观察
- 表情依赖 Blender 形态键、驱动和材质节点
- 运行时仍使用旧的 92 骨 `whale_chibi_anim.glb`
- Three.js 仍走旧的卡通材质、覆盖层眨眼和旧动作名

在用户明确要求接入之前，保持这个边界。

## 交接前检查

全部满足后才能替换运行时：

1. 用户确认可以进入插件接入
2. 最新 Blender 工程已回读通过，并有预览
3. 明确目标运行时骨架：继续 46 骨，还是重定向到 92 骨
4. 明确朝向转换。V2 正面 `-Y`，旧运行时记录为正面 `+Z`
5. 列出运行时需要的动作名，并完成映射或重做
6. 决定眨眼和表情在 Three.js 里怎么实现。Blender 眼皮着色器不能直接当运行时方案
7. 决定头发、裙摆、尾巴是继续用骨骼 / 形态键，还是恢复弹簧骨
8. 保留旧 GLB 和 NOTICE，不覆盖授权说明
9. 在插件里实际加载、播放、切换表情后再宣布完成

缺任何一项，就只更新离线工程。

## 电影感场景

用户对场景不满意时，按这个顺序：

1. 角色轮廓、表情、动作先过关
2. 再做镜头、主光、轮廓光、地面和背景层次
3. 最后才加克制的后期

不要在角色仍破面、眨眼失败或走路穿地时，先靠 Bloom、调色或景深制造“电影感”。

## 导出注意

- 先复制工程再导出，不在唯一最新工程上直接试验
- 导出前确认要带哪些动作、形态键和贴图
- 材质节点、驱动、自定义属性不一定能完整进入 GLB
- 导出后必须重新导入检查，不能只看导出成功
- 46 骨文件不能直接改名覆盖 92 骨文件

## 授权

大肥鱼形象与穿搭沿用 CC BY-NC-SA 4.0。必须保留署名，仅限非商业用途。重做网格、重绑或重做动作，都不能把该形象变成可商业分发资产。

## 交接报告

如果本轮没有真正接入，就明确写：

- 离线工程已更新到哪一阶段
- 运行时仍是哪一个文件
- 还缺哪些映射和验证

详细差异见 [reference.md](reference.md)。
