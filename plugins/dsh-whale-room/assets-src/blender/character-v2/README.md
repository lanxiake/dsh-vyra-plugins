# 大肥鱼 V2 · 服装与局部精修工程

仅用于离线制作，不替换插件的 `whale_chibi_anim.glb`。模型来源与授权见 [角色声明](../../../prototype/assets/character/NOTICE.md)，沿用 CC BY-NC-SA 4.0，不含商业授权。

从仓库根目录运行（Blender 4.2.9，PowerShell）：

```powershell
$blender = 'E:\my-project\.tools\blender-4.2.9-windows-x64\blender.exe'
$source = "$env:USERPROFILE\Pictures\3D建模\Q版大肥鱼\3D模型\模型素材\04_贴图源模型\大肥鱼_贴图源_绑定_18部件_15.8万面.glb"
$tools = 'plugins/dsh-whale-room/assets-src/blender/character-v2'
$out = "plugins/dsh-whale-room/.anim-build/v2-$(Get-Date -Format yyyyMMdd-HHmmss)"
& $blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P "$tools/build.py" -- $source $out
if ($LASTEXITCODE) { throw '构建或回读检查失败，勿使用该版本' }
& $blender -b --factory-startup --disable-autoexec "$out/Whale_V2.blend" --python-exit-code 1 -P "$tools/preview.py"
if ($LASTEXITCODE) { throw '渲染失败' }
```

- `Whale_V2.blend`：按角色部位分集合，共用原始贴图，独立材质。`EDIT_` 顶点组按最大骨骼影响粗分，供手动选区起步，不代表精确的肤色或服装边界。动作在 Action Editor 中选择，默认无活动动作。
- `qa.json`：按原模单位记录鞠躬、步行和挥手各 13 帧的裙腰点对距离 `[P95, 最大值]`，不是全身碰撞检测。`drift` 只测静止裙子原有顶点的最大位移。
- `front.png`、`angle.png`：中性光静姿。`before.png`、`after.png`：在同一动作帧对比原裙 Hip 刚性跟随和 V2 裙腰蒙皮。前图仅回退裙子，袖子均为 V2；不模拟插件的卡通着色器。

## P0-02 局部精修

接上面的 PowerShell 会话，`$out` 指向未经手动摆姿的 P0-01 目录。第二版使用新的目录，保留原文件。

```powershell
$next = "$out-refined"
& $blender -b --factory-startup --disable-autoexec "$out/Whale_V2.blend" --python-exit-code 1 -P "$tools/refine.py" -- $next
if ($LASTEXITCODE) { throw '局部细化或回读验证失败' }
& $blender -b --factory-startup --disable-autoexec "$next/Whale_V2.blend" --python-exit-code 1 -P "$tools/preview.py" -- $next
if ($LASTEXITCODE) { throw '近景渲染失败' }
```

`hand.png`、`feet.png`、`bow.png` 分别检查手指弧线、鞋袜和鞠躬第 36 帧的发束内侧。用 P0-01 工程和不同输出目录运行同一条预览命令可获取对照。

新增面采用独立纯色材质，没有重绘贴图。只在检查副本上合并 UV 缝，验证新增面的面积和相邻边绕序；不代表全身水密。保留有分叉的袜褶边界。`fixed_drift` 仅指腿部网格中原模高度 ≥0.093 或 ≤0.0029 的顶点，非袖口或全身。材质节点仅在 Blender 验证，未重做脸部、步态及插件适配。不要将 46 骨工程直接覆盖 92 骨运行时模型。

## P0-03 微笑与材质预览

使用上一步生成的静姿工程。`face.py` 依赖 P0-02 的命名、比例、坐标和材质结构，目标目录必须不存在。

```powershell
$face = "${next}-face"
& $blender -b --factory-startup --disable-autoexec "$next/Whale_V2.blend" --python-exit-code 1 -P "$tools/face.py" -- $face
if ($LASTEXITCODE) { throw '表情构建或验证失败' }
& $blender --factory-startup --disable-autoexec "$face/Whale_V2.blend" -P "$tools/open_view.py"
```

选择 `WhaleRig` → 对象属性 → 自定义属性 → `SoftSmile`。0 恢复原始张嘴几何，1 为微笑，半程可看 `half.png`。控制器同时驱动 `head`、`mouth` 的同名形态键和口内颜色。`qa.json` 记录世界坐标与目标位移误差、嘴部包围盒高度，不代表已验证完整闭唇或眨眼。Blender 驱动和材质节点不能直接作为 Three.js 表情控制器。

## P0-04 眼睑与视线

```powershell
$eyes = "${face}-eyes"
& $blender -b --factory-startup --disable-autoexec "$face/Whale_V2.blend" --python-exit-code 1 -P "$tools/eyes.py" -- $eyes
if ($LASTEXITCODE) { throw '眼部验证失败' }
& $blender --factory-startup --disable-autoexec "$eyes/Whale_V2.blend" -P "$tools/open_view.py"
```

通过上述命令启动时，3D 视口标题栏有「表情」按钮。单独打开工程可通过 `WhaleRig` 的对象自定义属性调整。`Blink` 从 0 到 1，`LookX`、`LookY` 与 `BrowLift` 从 -1 到 1。闭眼时视线偏移衰减到零。没有写入自动眨眼关键帧。

眼窝深度、眉毛和视线由形态键控制，眼皮遮挡与睫线由原有表面材质计算。需用材质预览或渲染模式查看，实体模式或直接导出 GLB 不会保留着色器效果。`qa.json` 中 L/R 各记录 `[虹膜网格高度, 横向均值]`，从睁眼到闭眼高度应保持不变。验收需同时看 `early/half/late/closed`、`angle/left` 和 `combined` 渲染，不能只看数值。

## P0-05 日常与四种情绪

```powershell
$mood = "${eyes}-mood"
& $blender -b --factory-startup --disable-autoexec "$eyes/Whale_V2.blend" --python-exit-code 1 -P "$tools/emotion.py" -- $mood
if ($LASTEXITCODE) { throw '情绪工程或预设验收失败' }
& $blender --factory-startup --disable-autoexec "$mood/Whale_V2.blend" -P "$tools/open_view.py"
```

视口「表情」菜单可选择日常、开心、委屈、害羞、困倦。切换会重设全部八个控制值，可撤销，不写关键帧。`SoftSmile` 主要控制收口，`LipCurve` 控制嘴角弧度，`BrowTilt` 控制眉头与眉尾高差，`Blush` 控制腮红。预设定义在 `moods.py`；直接双击工程时只保留对象自定义属性，不自动加载菜单。

`FaceCenter` 和 `FaceNormalSpace` 是眼睑、唇周柔光的坐标参考，不是渲染网格。不要单独删除。`qa.json` 记录每个预设下嘴和两侧眉毛的驱动值，验证范围是 Blender 静态表情，不包含插件运行时。

## P1-01 行走与呼吸

```powershell
$motion = "${mood}-motion"
& $blender -b --factory-startup --disable-autoexec "$mood/Whale_V2.blend" --python-exit-code 1 -P "$tools/motion.py" -- $motion
if ($LASTEXITCODE) { throw '动作构建或验收失败，请检查输出目录' }
& $blender --factory-startup --disable-autoexec "$motion/Whale_V2.blend" -P "$tools/open_view.py"
```

使用新输出目录。窗口自动循环，左上角「行走」「待机」切换；空格暂停。24 fps 下行走播放 0–23 帧，待机 0–95 帧，各自保留一个重复末帧供插值。新工程重分配了鞋底权重，旧动作数据保留，但鞋部形变可能改变。发尾和裙摆是预制跟随，不是碰撞模拟。

`qa.json` 的 L/R 是支撑期同一批鞋底点的最大位移，行走时按每秒沿 -Y 前进 0.208 个模型单位补偿。行走每 1/4 帧、待机每 1/2 帧检查双腿网格最低点；循环比较头、主发、裙、尾、双臂与腿的首尾顶点。阈值 0.001。另输出 24 张 `walk-XX.png`。此验证不覆盖插件播放速度或衣物穿插。

## P1-02 观察待机

```powershell
$observe = "${motion}-observe"
& $blender -b --factory-startup --disable-autoexec "$motion/Whale_V2.blend" --python-exit-code 1 -P "$tools/observe.py" -- $observe
if ($LASTEXITCODE) { throw '观察动作或回读验收失败' }
& $blender --factory-startup --disable-autoexec "$observe/Whale_V2.blend" -P "$tools/open_view.py"
```

输入为 P1-01 未重采样的工程。`V2_Observe` 叠加两轮呼吸、三次眨眼和两次视线转移。手动表情仍然可调。使用视口按钮切换动作会清零自动视线和自动眨眼；在动作编辑器手动换片前请先回到第 0 帧。按钮直接切换，不做跨动作混合。

## P1-03 招手

```powershell
$greet = "${observe}-greet"
& $blender -b --factory-startup --disable-autoexec "$observe/Whale_V2.blend" --python-exit-code 1 -P "$tools/greeting.py" -- $greet
if ($LASTEXITCODE) { throw '招手构建或回读失败' }
& $blender --factory-startup --disable-autoexec "$greet/Whale_V2.blend" -P "$tools/open_view.py"
```

`V2_Greet` 从呼吸待机第 0 帧起落，24 fps 播放 0–95 帧。手指随手骨整体运动。`qa.json` 记录首末帧相对待机的最大顶点误差、腕部最大单帧位移和最高点。检查 24、36、45、78 帧的袖口与耳鳍遮挡；数值检查不检测穿插。

## P1-04 双手独立指骨

```powershell
$digits = "${greet}-digits"
& $blender -b --factory-startup --disable-autoexec "$greet/Whale_V2.blend" --python-exit-code 1 -P "$tools/digits.py" -- $digits
if ($LASTEXITCODE) { throw '手指绑定或回读失败' }
& $blender --factory-startup --disable-autoexec "$digits/Whale_V2.blend" -P "$tools/open_view.py"
```

输入仅适用于 P1-03 的静姿坐标与比例。新增 `L_`、`R_` 两组 Thumb、Index、Middle、Ring、Little，均以同侧 Hand 为父骨。连指网格仅适合小幅舒展与弯曲，不适合握拳。四个预览动作写入指骨旋转，原动作未烘焙指骨。`qa.json` 中 arm_L/R 是归一化权重最大偏差，动作名对应双臂首尾最大顶点距离。旧版与新版的网格蒙皮不同，导出前须重新验证骨骼与权重限制。

## P1-07 起收步与交互预览

从插件目录运行，使用 P1-06 已加深指缝的工程，输出路径必须不存在：

```powershell
$tools = "assets-src/blender/character-v2"
$source = ".anim-build/v2-p1-06/Whale_V2.blend"
$out = ".anim-build/v2-p1-07-test"
& $blender -b --factory-startup --disable-autoexec $source --python-exit-code 1 -P "$tools/transitions.py" -- $out
if ($LASTEXITCODE) { throw '动作衔接或回读失败' }
& $blender --factory-startup --disable-autoexec "$out/Whale_V2.blend" -P "$tools/open_view.py"
```

`V2_Sequence` 是独立的 469 帧演示（播放 0–468），包含起步、行走、右脚支撑收步、观察、招手、呼吸。`V2_Start`、`V2_StopL`、`V2_StopR` 各 12 帧加末端采样。支撑脚漂移按模拟前移补偿计算，未写入插件根运动。

使用 `open_view.py` 才有交互按钮。播放中从行走切出最多等待 11 帧再收步，过渡中连续点击保留最后一个请求；暂停时直接切换。临时过渡由会话定时器交回目标动作，请在交接完成后再手动保存。

## P1-08 待机与观察表演

从插件目录运行，沿用上述 `$blender` 与 `$tools`：

```powershell
$source = ".anim-build/v2-p1-07/Whale_V2.blend"
$out = ".anim-build/v2-p1-08-test"
& $blender -b --factory-startup --disable-autoexec $source --python-exit-code 1 -P "$tools/performance.py" -- $out
if ($LASTEXITCODE) { throw '表演回读或动作衔接回归失败' }
& $blender --factory-startup --disable-autoexec "$out/Whale_V2.blend" -P "$tools/open_view.py"
```

默认观察 0–191 帧，检查 25、99、155 帧闭眼和 48、134 帧注视。待机 0–95 帧，56 帧检查双眼闭合。呼吸、十指舒展和头部错峰，发尾与裙边采用预制跟随。原来的连贯演示会从新曲线重新生成，仍通过「连贯演示」按钮播放。

## P1-09 手臂避让与角色验收

使用磁盘上的 P1-08，默认动作须为 `V2_Observe`。在插件目录运行：

```powershell
$source = ".anim-build/v2-p1-08/Whale_V2.blend"
$out = ".anim-build/v2-p1-09-test"
& $blender -b --factory-startup --disable-autoexec $source --python-exit-code 1 -P "$tools/acceptance.py" -- $out
if ($LASTEXITCODE) { throw '角色回归未通过，检查日志及 qa.json' }
& $blender --factory-startup --disable-autoexec "$out/Whale_V2.blend" -P "$tools/open_view.py"
```

在新目录试跑时可在 `$out` 后追加 `--trial`，仅抽帧测接触并跳过旧动作检查。正式版 `contacts` 按七个源片段的整数帧记录与裙面相交的帧号，包含重复末帧；`before` 只抽查修复前的行走和招手。腿部与裙内接合面的相交需结合 `hem.png` 和侧视图判断。检测不覆盖子帧、完全包裹或任意物件组合。

`legacy` 逐动作重置姿势后检查所有曲线路径，并采样首尾及中间三点（单帧动作除外）。`min_z` 是腿部最低点，不是所有动作都要求贴地。`raw_legacy_switch` 记录直接从观察切换到旧行走时的残留值。旧库没有十指、发裙和自动眼神曲线；直接在动作编辑器切换前应先解除当前动作并清空姿态和自动控制。预览按钮仅用于 V2，旧库未重定向。

## P1-10 插件交互动作与运行时导出

`review_clips.py` 先在 V2 上审查原库候选生活动作（穿地、Hip 漂移、四帧缩略图）。结论：原库动作 Hip 不动、鞋底基本贴地，但 `Jump_In_Place` 只是四肢比划且下沉 3.7 cm，`Tired` 悬空 1.4 cm。`interactions.py` 因此：

- 新烘焙 `V2_Jump`（36 帧）：下蹲蓄力 → 蹬伸 → 抛物线腾空（鞋底峰值约 12.7 cm）→ 落地缓冲，腿部解析 IK，地面段鞋底漂移 < 1 mm，最后 8 帧上身/尾巴/跟随通道并回 `V2_Breathe` 首帧，腿与骨盆不参与混合（否则鞋底会滑 2 mm）。
- 复制 `Bow / Eat / Type(Phone_Idle) / Sleep(Tired) / Talk(Talking_1) / Nod / Laugh`：逐帧把最低鞋底对齐静姿地面，`AutoBlink/AutoLook/HairLag/HemLag` 写成 0，避免导出时烘焙进上一个动作的残留值。原动作不改。

```powershell
& $blender -b --factory-startup --disable-autoexec ".anim-build/v2-p1-08/Whale_V2.blend" --python-exit-code 1 -P "$tools/interactions.py" -- ".anim-build/v2-p1-10-test"
& $blender -b --factory-startup --disable-autoexec ".anim-build/v2-p1-10d/Whale_V2.blend" --python-exit-code 1 -P "$tools/export_glb.py" -- ".anim-build/v2-export-test"
```

`export_glb.py` 导出 `whale_v2.glb`（16 个动作，`Think` 复用呼吸动作体，只为挂思考表情）。三个导出要点：

- 网格数据名改成对象名（否则 three 里裙子叫 `Mesh_20`，按名字的材质特判失效）；只导出父级为 WhaleRig 的网格（面部部件是骨骼父级，不能按骨架修改器过滤）。
- 导出前骨架表情属性复位到中性（`SoftSmile=1`，其余 0）。
- P0-04 眼睑场 `LidZ/LidTop/LidBottom/LidMask/Lash` 复制为下划线属性并开启 `export_attributes`；运行时 `toon-materials.installV2Eyelid` 用它复现眼睑混合着色器。缺了这一步，Blink=1 时眼睛仍画在脸上。

运行时接入见 `prototype/shared/character/manifest.js` 的 `CHARACTER_MANIFEST_V2` 与 `face-v2.js`；预览页 `prototype/viewer/v2-preview.html` 使用与游戏完全相同的角色套件与海岛白天光照。

## P1-11 嘴角折面修复

从 P1-10d 静姿工程接续，输出到新目录（必须不存在）：

```powershell
$blender = 'E:\my-project\.tools\blender-4.2.9-windows-x64\blender.exe'
$tools = "assets-src/blender/character-v2"
& $blender -b --factory-startup --disable-autoexec ".anim-build/v2-p1-10d/Whale_V2.blend" --python-exit-code 1 -P "$tools/mouth_corner.py" -- ".anim-build/v2-p1-11"
if ($LASTEXITCODE) { throw '嘴角修复或回读验收失败' }
& $blender -b --factory-startup --disable-autoexec ".anim-build/v2-p1-11/Whale_V2.blend" --python-exit-code 1 -P "$tools/export_glb.py" -- ".anim-build/v2-export-07"
Copy-Item ".anim-build/v2-export-07/whale_v2.glb" "prototype/assets/character/whale_v2.glb" -Force
```

只重写 `head` 的 `SoftSmile` 形态键：嘴缘（rim）与 `mouth` 网格保持原闭唇目标，唇带（环距 < 3）保持旧压缩，仅对嘴角外侧旧位移翻面的外皮做局部 screened-Poisson 平滑（β=.02 / 外扩 4 环）。`qa.json` 记录外皮折面 12 → 1、rim 目标偏差 1.5e-8、嘴高 .03305 → .01936 → .00823、56 骨 / 124 动作 / 3 张贴图不变。`mouth_before.png` 为修复前对照，`mouth_after*.png`、`mouth_half.png`、`face_after.png` 为修复后近景。该阶段不改动作、贴图或其它形态键。
