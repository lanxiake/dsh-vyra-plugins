# v0.15 新建筑 B 案「沙丘观星木阁」落地（Stargazer Pavilion）

> 状态：**已落地**。用户在 v0.14 四座新建筑概念中批准先做 **B 沙丘观星木阁**（概念图 `v14-concept-stargazer.webp`）。A 海风玻璃花房 / C 海岸船坞工坊 / D 海风茶书亭 仍待审批。

## 1. 造型与模型

- 建模脚本：`scripts/island_assets/blender52/props_stargazer.py`（Blender 5.2 程序化，经 `build_v10_props.py --only stargazer` 生成）
- 模型输出：`prototype/assets/island/models/stargazer.glb`（28,738 tris / 15,107 verts / 25 材质 / 1,237.8 KB）+ 源文件 `assets-src/blender/stargazer.blend`；manifest 同步 `v10-manifest.json` 与 `prototype/shared/island-assets/manifest.js`
- 结构（对应概念图）：
  - 架高圆形木平台：15 排拼板 + 边梁 + 支脚，甲板面高 0.36 m，半径 2.5 m；正面两级短台阶（0.12 / 0.24 m，宽 1.6 m）
  - 8 根细木柱（正前方留 45° 入口），柱顶接贝壳状弧棚
  - 镂空穹顶：8 主肋 + 8 次肋 + 3 道环形檩条，中上两圈交错斜编织细木条，四面通透、顶部留黄铜天窗环（r 0.62 m）
  - 黄铜三脚架望远镜（镜筒独立节点可转动）、圆形星图桌（深蓝底盘 + 罗盘）、条纹 / 热带印花 / 奶白三款坐垫、藤编坐墩 + 毛毯篮、落地灯球、盆栽、贝壳
  - 8 段垂弧暖灯串（24 枚灯泡）、月牙吊饰、4 串壳片风铃
- 可动节点（8 个）：`Star_Body`、`Star_Telescope`、`Star_Moon`、`Star_CompassNeedle`、`Star_Chime0..3`
- 材质贴图映射（`manifest.js`）：木纹 ×4 色调、条纹布、热带印花布、纯色布、藤编；黄铜金属度调至 0.45 提亮，灯泡半径 0.050 / 灯球 0.128，避免夜景过曝

## 2. 场景接入（`prototype/src/scenes.js`）

- 位置：北岸后景沙丘 `STARGAZER = { x: 10.2, z: 10.8, rot: -0.08, radius: 2.5 }`（默认机位远处地平线可见，不遮挡主视线）
- 高程：`STARGAZER_Y = heightAt(x,z) + 0.02`，甲板面 `STARGAZER_Y + 0.36`（约 0.40 m）
- 可行走甲板（`DECKS`）：圆形甲板（r 2.44 m）+ 正面两级台阶；`inDeck()` 支持圆形判定（`Math.hypot(dx,dz) <= d.r`），角色可沿台阶真实走上甲板
- 碰撞体 16 个：8 根立柱（r 0.13）+ 望远镜（r 0.46）+ 木凳（r 0.24）+ 星图桌（r 0.54）+ 左右坐垫（r 0.50 / 0.47）+ 坐墩（r 0.34）+ 落地灯（r 0.22）+ 毛毯篮（r 0.24）
- 活动锚点：`kind: 'stargaze'`，位于望远镜旁 `starActivity`，朝向望远镜，时段 `golden / night`，容量 1；对象总数 15、生活道具 7
- 对象 def：`label: '沙丘观星木阁 · 望远镜观星'`，`cap: 'island.stargazer'`，`labelOffset: [0, 4.35, 0]`

## 3. 动效与交互（`prototype/src/prefabs/island/stargazer.js`）

- GLB 叠加层：512² Canvas 星图圆盘（北斗 / 仙后 / 猎户 / 天鹅 + 银河 + 刻度）缓慢旋转；`time(state)` 记录夜晚权重驱动星图亮度与灯具自发光；`animate()` 驱动望远镜北天扫掠（`rotation.order = 'YXZ'`）、月牙轻摆、罗盘指针、4 串风铃（读取共享风场 `islandWind.sample`）、星图旋转与灯光呼吸
- 夜间点光源强度 `night * 4.3`，自发光增强随夜晚权重渐变
- 交互面板 `'island.stargazer'`（`panel-content.js`）：3 个统计 tile + 3 个可点行动；夜晚「一起等一场流星雨」调用 `globalThis.__whale?.triggerMeteorShower?.(12, 18)`
- 保留最小 fallback：GLB 加载失败时仍以程序化圆台占位

## 4. 验证

| 验证项 | 结果 |
| --- | --- |
| 模型体检（Blender 导出后：tris / 材质 / 节点 / 包围盒） | 通过（28,738 tris、8 个可动节点） |
| `prototype/test/island.e2e.mjs` | **93/93**（新增 4 项 v0.15 断言：GLB 节点/碰撞/时段；昼夜发光增强 + 全部动画在动；甲板/台阶高度与碰撞/寻路；从台阶下点木阁真实走上甲板并停在望远镜旁；另加固了两处偶发计时抖动断言） |
| `test/mock-dsh.e2e.mjs` | 99/99 |
| `test/plugin.test.mjs` | 15/15 |
| `prototype/test/glass-water.e2e.mjs` | 18/18 |
| 真实 DSH 客户端 `test/dsh-desktop.e2e.mjs`（隔离实例 + 临时 user-data-dir + 偏好重置后还原） | 72/72 |
| `build-client.mjs --check` | 同步 |

截图（`prototype/shots/`）：

- `island-stargazer-day.png` / `island-stargazer-golden.png` / `island-stargazer-night.png`：正面近景（默认机位方向）
- `island-stargazer-inside.png`：平台内夜景（星图圆盘 / 望远镜 / 月牙 / 灯串）
- `island-stargazer-wide.png` / `island-stargazer-wide-night.png`：无 UI 全景（白天 / 夜晚）

## 5. 重建方式

```powershell
& 'E:\my-project\.tools\blender-5.2.2-windows-x64\blender.exe' --background --factory-startup --python-exit-code 1 -P plugins/dsh-whale-room/scripts/island_assets/blender52/build_v10_props.py -- --only stargazer
```

## 6. 后续

- A / C / D 三座仍待审批（见 `v14-buildings-proposal.md`），批准后可复用本建筑的接入模式：Blender 建模 → manifest → prefab 叠加层 → `scenes.js` 甲板/碰撞/活动锚点 → 面板。
- 后续可让观星活动与天气/流星雨系统更深度联动（例如阴雨天自动收起望远镜活动、流星雨期间观星人物概率提高）。