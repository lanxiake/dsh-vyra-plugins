# 角色重构参考

## 目录

- [已验证环境](#已验证环境)
- [关键路径](#关键路径)
- [坐标系与源模型事实](#坐标系与源模型事实)
- [阶段输入输出](#阶段输入输出)
- [已验证结论](#已验证结论)
- [明确未完成](#明确未完成)
- [沟通经验](#沟通经验)

## 已验证环境

- OS：Windows，Shell：PowerShell
- Blender：`E:\my-project\.tools\blender-4.2.9-windows-x64\blender.exe`
- 后台调用模板：

```powershell
& $blender -b --factory-startup --disable-autoexec $input --python-exit-code 1 -P $script -- $out
```

- Blender Python 可用 `bpy`、`bmesh`、`numpy`、`mathutils`
- 系统 Python 可用于 PIL / 拼图；`ffmpeg` 可用于 GIF / MP4
- `.anim-build`、`.tmp-v2`、`.superpowers` 是本地生成物，通常不入库

## 关键路径

仓库根目录：`E:\my-project\dsh-vyra-plugins`

| 用途 | 路径 |
|------|------|
| 插件 | `plugins/dsh-whale-room` |
| V2 脚本 | `plugins/dsh-whale-room/assets-src/blender/character-v2/` |
| 阶段工程 | `plugins/dsh-whale-room/.anim-build/v2-p0-01` 至 `v2-p1-02` |
| 运行时旧模型 | `plugins/dsh-whale-room/prototype/assets/character/whale_chibi_anim.glb` |
| 授权说明 | `plugins/dsh-whale-room/prototype/assets/character/NOTICE.md` |
| 用户源素材 | `C:\Users\Administrator\Pictures\3D建模\Q版大肥鱼\3D模型\模型素材` |
| 选定源模型 | `...\04_贴图源模型\大肥鱼_贴图源_绑定_18部件_15.8万面.glb` |
| 审计产物 | `.superpowers/whale-qa/` |

其他机器上先解析实际路径，不要假设上述绝对路径永远存在。

## 坐标系与源模型事实

04 原模实测：

- 角色高度约 `1`
- 正面朝 `-Y`，`+Z` 向上
- 骨架名 `WhaleRig`，46 骨，导入后 matrix 预期为 identity
- 108 个动作，默认构建后不激活 action
- 3 张 packed 4K 贴图
- 主要网格：`head`、`eye_L/R`、`brow_L/R`、`mouth`、`hair_main`、`ahoge`、`ear_L/R`、`tail`、`chest`、`belt`、`skirt`、`arm_L/R`、`legs`
- 腿链：`Root -> Hip -> Pelvis -> L/R_Thigh -> Calf -> Foot`
- 臂链：`L/R_Upperarm -> Forearm -> Hand`，无指骨
- 尾链：`Tail01..05` 挂在 `Hip`
- 旋转模式为 quaternion，腿骨未 connect
- 静姿参考：thigh 长约 `.098`，calf 长约 `.047`，hip z 约 `.2454`

运行时旧模型是另一套管线：92 骨、覆盖层、卡通材质、正面朝 `+Z`。两套工程不能直接互换。

## 阶段输入输出

每个正式阶段都要求：

1. 输入工程存在且处于该阶段预期状态
2. 输出目录 `mkdir(exist_ok=False)`
3. 保存 `Whale_V2.blend`
4. `open_mainfile` 回读
5. 写 `qa.json`
6. 失败则非零退出，不要把失败目录当下一阶段输入

P0-01 起默认无活动动作。P1-01 起工程带 `V2_Walk` / `V2_Breathe`。P1-02 再增加 `V2_Observe`。

最新已保存工程：

- 当前预览：`.anim-build/v2-p1-02/Whale_V2.blend`
- 上一版备份：`.anim-build/v2-p1-01/Whale_P1_01_backup.blend`

## 已验证结论

- 检查了 76 个素材 GLB 和当前插件模型，10 个代表版本做了网格检查和多角度渲染。
- 04 原始贴图模型造型完整、颜色干净，适合作为重构基础。
- 05 低模还原度尚可，但头发边缘和服装细节有损失。
- 07 白模投影贴图颜色杂乱，不建议使用。
- 插件 live 模型静态外形接近 04，但叠加了大量修补结构。
- 旧插件把头部闭眼形态键固定为 0，靠眼皮覆盖层、透明度、着色器和眼球显隐模拟闭眼。这种方案对角度、深度排序和光照敏感。
- 原 `walk` 鞋底最低会穿入地面约身高 2.7%。`walk_2` / `walk_3` 在抽样帧里脚位几乎相同。
- P0-01 鞠躬时裙腰点对距离 P95 从约 `0.0370` 降到约 `0.0043`。
- P1-01 行走支撑脚最大漂移约 `6.4e-5`，循环误差 `0`。
- P1-02 观察动作循环误差 `0`，眨眼帧 `Blink=1` 且视线归零。

## 明确未完成

- 独立指骨与手指表演
- 跨动作平滑混合
- 电影感场景、镜头和布光
- 将 V2 导出并替换运行时 GLB
- Three.js 表情、眨眼、步态接入
- 商业授权

这些项只能写成后续计划，不能写成已经完成。

## 沟通经验

- 用户要求先确认问题和方案时，先给方案，等确认再改模型。
- 用户说“继续”时，按上一轮约定的下一阶段推进，不要重开需求讨论。
- 用户要求预览时，打开独立 Blender 窗口，不关闭、不改其他未保存工程。
- 用户要求关闭其他窗口时，先保存最新模型，再处理带 `*` 的旧窗口。
- 报告里只写实际验证过的数据。模拟位移不是插件真机结果。
