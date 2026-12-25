# Q 版角色手部指骨与指缝精修 · 参考

## 脚本与命令

脚本目录：`$tools = "plugins/dsh-whale-room/assets-src/blender/character-v2"`

```powershell
# P1-04 十指绑定
& $blender -b --factory-startup --disable-autoexec "$p103/Whale_V2.blend" --python-exit-code 1 -P "$tools/digits.py" -- $p104

# P1-05 掌心修正与步态肘腕错峰
& $blender -b --factory-startup --disable-autoexec "$p104/Whale_V2.blend" --python-exit-code 1 -P "$tools/polish.py" -- $p105

# P1-06 双手指缝加深
& $blender -b --factory-startup --disable-autoexec "$p105/Whale_V2.blend" --python-exit-code 1 -P "$tools/webbing.py" -- $p106
```

## 鲸屋静姿标定（单位：1/1000 身高）

- 左右手存在轻微非对称：右手沿 X 偏移 `8.5`（千分之一身高）。
- 五指骨名称：`Thumb`、`Index`、`Middle`、`Ring`、`Little`（前缀 `L_` / `R_`）。
- 指蹼横截面：原网格中指与无名指在 `x = 257` 附近才开始分开；`webbing.py` 对三处指缝分别做 `6` / `8` / `4.5`（千分之一身高）的高斯平滑回缩。
- 坐标前提：双臂与 `WhaleRig` 在静姿下均为单位变换（`matrix_world.is_identity`）。

## 鲸屋实测结果

- **P1-04**：56 骨、112 动作、3 张 packed 贴图；`arm_L` 权重最大误差 `1.27e-7`，`arm_R` `1.15e-7`；四个预览动作首尾双臂误差均为 `0.0`。
- **P1-05**：修复前挥手掌心法线 `-n.y` 为 `[-0.891, -0.722]`（手背朝前）；修复后平台段（36–71 帧）提升至 `[0.995, 0.997]`，半帧峰值转角 `5.40°`，过渡平滑无翻转。
- **P1-06**：左手改动 561 顶点（最小三角面面积比 `0.397`，翻面 `0`），右手改动 567 顶点（最小面积比 `0.427`，翻面 `0`）；四段预览动作双臂循环误差仍为 `0.0`。

## 常见坑与排查

- **回读后 `loop_triangles` 为空**：Blender 后台打开文件后三角面缓存可能未初始化，校验前务必先调用 `mesh.calc_loop_triangles()`，并检查原面积是否接近 `0`。
- **挥手翻掌只靠固定角度**：上臂和前臂的复合旋转会带偏掌面，最好在粗翻后再按角色世界坐标系的掌心法线做 `slerp` 校准（权重约 `0.84` 保留自然侧倾），并变换回父骨空间。
- **待机与挥手手指节奏**：挥手抬腕时五指依次舒展、回落时小指先合拢；待机时保持轻微自然弯曲。
