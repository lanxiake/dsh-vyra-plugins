---
name: chibi-blender-qa
description: Validates rebuilt chibi character Blender files by reopening saved scenes, writing qa.json, rendering neutral-light comparisons, and opening an isolated preview window. Use when checking 回读, 验收, 预览, qa.json, or before showing the user a new Whale_V2.blend.
---

# Q 版角色 Blender 验收与预览

任何阶段都要在保存并重新打开后验收。内存里看起来正确，不等于工程可交付。

## 何时使用

- 任一 P0 / P1 阶段刚构建完成
- 需要给用户看图或打开 Blender
- 需要判断这一轮能不能进入下一阶段
- 需要关闭旧窗口并保留最新模型

## 验收顺序

1. 确认输出目录是新建的，旧工程还在。
2. 用后台 Blender 打开刚保存的 `.blend`，不要打开源 GLB 冒充回读。
3. 检查动作数、packed 贴图数、关键自定义属性、形态键和当前 action。
4. 读取该阶段 `qa.json`，确认阈值。
5. 用中性光、正交、同机位渲染关键帧。
6. 实际打开图片检查。数值通过但画面失败，判定本轮失败。
7. 需要给用户看时，再开独立 GUI 窗口。
8. 报告限制：哪些只在 Blender 成立，哪些还没进插件。

## 渲染约定

使用 `preview.py` 的中性棚拍，不要用电影光掩盖模型问题。

- Cycles
- 正交相机
- 固定 target / offset / ortho width
- 前后对比必须同一动作帧、同一机位
- 表情看正面，必要时加侧面
- 动作至少看接触、过渡、对侧接触

`preview.py` 默认不保存场景改动。对比用的临时副本不能写回工程。

## 预览窗口

用 `open_view.py` 启动新窗口：

- 材质预览
- 关闭 overlay
- 表情阶段看半身
- 动作阶段看全身并自动播放
- 左上角提供表情和动作切换

规则：

- 使用 `--factory-startup --disable-autoexec`
- 新窗口只打开本轮工程
- 不要操作用户已打开的旧窗口
- 不要用会误伤其他进程的粗暴结束方式，除非用户明确要求关闭且已确认保存
- GUI 日志出现 playback 记录，只能说明脚本发出了播放，不能代替窗口已响应的确认

关闭其他窗口时：

1. 先把最新工程另存备份
2. 列出全部 Blender 窗口标题
3. 无 `*` 的旧窗口可直接关
4. 带 `*` 的窗口先确认有没有用户要保留的修改
5. 最后只留最新工程

## 失败处理

出现以下任一情况，不要进入下一阶段：

- 回读失败或脚本非零退出
- 动作、贴图、骨骼数意外变化
- `qa.json` 超阈值
- 关键渲染缺失
- 画面仍有黑洞、破眼、穿地、滑步
- 新工程覆盖了旧目录

先在临时目录复现和修复，再写正式目录。

## 报告格式

向用户报告时写清：

- 本轮阶段名
- 新工程路径
- 看了哪些图
- 实际验证数据
- Blender 是否已打开
- 未验证项

不要把“脚本跑完”写成“效果已通过”。

阶段阈值和命令见 [reference.md](reference.md)。
