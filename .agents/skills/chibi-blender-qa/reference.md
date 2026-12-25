# Blender 验收参考

## 目录

- [命令模板](#命令模板)
- [阶段门槛](#阶段门槛)
- [预览图清单](#预览图清单)
- [窗口与进程](#窗口与进程)
- [报告时不要说的话](#报告时不要说的话)

## 命令模板

```powershell
$blender = 'E:\my-project\.tools\blender-4.2.9-windows-x64\blender.exe'
$tools = 'plugins/dsh-whale-room/assets-src/blender/character-v2'
& $blender -b --factory-startup --disable-autoexec "$in/Whale_V2.blend" --python-exit-code 1 -P "$tools/<stage>.py" -- $out
if ($LASTEXITCODE) { throw '构建或回读检查失败，勿使用该版本' }
```

GUI 预览：

```powershell
& $blender --factory-startup --disable-autoexec "$out/Whale_V2.blend" -P "$tools/open_view.py"
```

后台验证菜单：

```powershell
& $blender -b --factory-startup --disable-autoexec "$out/Whale_V2.blend" --python-exit-code 1 -P "$tools/open_view.py" --python-expr "import bpy; ..."
```

`--python-expr` 里如果要用 `PRESETS`，必须先 `from moods import PRESETS`。`open_view.py` 的导入不会自动进入 expr 命名空间。

拼图或 GIF 用 `ffmpeg`。先确认帧文件真的存在。

## 阶段门槛

| 阶段 | 关键门槛 |
|------|----------|
| P0-01 | 46 骨输入；108 动作；3 贴图；裙腰 P95 下降；静姿 drift `<= 1e-5` |
| P0-02 | 新增面数量正确；固定点 drift `<= 1e-6`；裙腰不回归 |
| P0-03 | 微笑位移误差 `< 1e-5`；嘴高递减 |
| P0-04 | 虹膜高度差 `<= .0001`；左右视线方向正确；闭眼无线视残留 |
| P0-05 | 五预设驱动值匹配；动作和贴图不变 |
| P1-01 | 地面、循环、左右支撑误差 `<= .001`；动作数 110 |
| P1-02 | 循环误差 `< .0001`；眨眼帧闭合；动作数 111 |
| P1-03 | 招手起落与待机误差 `< .0001`；腕部高度 `> .49`；动作数 112 |
| P1-04 | 56 骨；双臂权重误差 `<= .001`；每指有主导顶点；4 动作循环误差 `< .0001` |
| P1-05 | 挥手平台段掌心朝前点积 `>= .99`；步态支撑漂移 `<= .001` |
| P1-06 | `calc_loop_triangles()` 后指缝翻面 `0`、最小面积比 `> .2`；双臂循环误差 `0` |
| P1-07 | 动作数 116；28 组切换端点误差 `< .0001`；起收步漂移 `<= .001`；GUI 连点/暂停回归通过 |
| P1-08 | 待机第 56 帧双眼闭合；双周期轨迹一致；`V2_Sequence` 同步误差 `< .0001` |
| P1-09 | 全网格权重误差 `<= .01`；原 108 动作回归无异常且 `Bow` 裙腰 P95 `<= .01`；三视图与近景棚拍无穿帮 |

权重检查一律只统计骨骼同名顶点组，误差阈值 `.01`。

## 预览图清单

- P0-01：`front` `angle` `before` `after`
- P0-02：再加 `hand` `feet` `bow`
- P0-03：`front` `angle` `left` `half` `body`
- P0-04：`open` `early` `half` `late` `closed` `angle` `left` `look` `other` `combined`
- P0-05：五个预设正面，`happy_side` `sad_side`
- P1-01：`walk-00` 到 `walk-23`，可再做 GIF
- P1-02：至少 `0` `25` `42` `128`
- P1-04 ~ P1-06：手腕同机位特写（36、45、0 帧）与前后对照拼图
- P1-07 ~ P1-08：起步/收步 6 帧拼图、表演 4 帧拼图与放松手部近景
- P1-09：全身三视图 + 行走侧面（`qa_body.png`），以及闭眼、视线、招手掌心、鞠躬裙腰近景（`qa_detail.png`）

看图时优先找：黑洞、破洞、反向面、虹膜被挡、嘴部穿帮、鞋底离地或入地、左右脚是否交替。

## 窗口与进程

- 先 `Get-Process blender` 看标题，不要盲关。
- 标题带路径，用路径区分 `v2-p0-*` 和 `v2-p1-*`。
- 新开 GUI 后，`Responding=False` 可能只是还在加载。等窗口标题出现且恢复响应后再下结论。
- `Start-Process` 可用；不要依赖 `WaitForInputIdle`。
- 旧窗口标题带 `*` 表示未保存。用户要求保留最新模型时，先备份磁盘上的最新 `.blend`。
- 预览脚本不保存工程。用户在 GUI 里改了东西，不会自动变成下一阶段输入。

## 报告时不要说的话

- “已经替换插件模型”，除非真的替换并验证了运行时。
- “电影感已经完成”，除非场景阶段做过并看过镜头。
- “物理裙摆 / 真实碰撞”，当前只是预制跟随。
- “精细抓握 / 握拳已完成”，当前每指仅为单根短指骨，适合舒展与放松。
- “漂移为 0”，除非给出测量方法和数量级。
