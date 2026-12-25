# 晴海小岛 v0.10 · Blender 重制主角物件（GLB 管线）

基准：`docs/island-redesign/prototype-island-life-v6.webp`（2047×1152，最终确认稿）。
目标：把仍是程序化拼装的 13 件主角物件用 **Blender 5.2 + blender-skills 契约（headless Python）** 重做成独立 GLB，经现有 `manifest.js → assets.js → prefabs` 管线接入，保留旧程序化分支做兜底；视觉延续 v6 的「卡通圆润粉彩」风格；动效不烘焙，仍由 JS 运行时叠加层驱动。

## 一、建模范围（13 件）

| 分组 | 物件（GLB） | 面数 | 节点（JS 叠加按名查找） | JS 动态叠加层 |
|---|---|---|---|---|
| P0 工位 | `pergola.glb` | 6 894 | `Pergola_Body` | 藤蔓/花 InstancedMesh、暖色灯串、笔记本屏 canvas、两盏暖光点光（夜） |
| P0 工位 | `lamp.glb` | 632 | `Lamp_Body` | 光晕 Sprite + 点光、`Lamp_Bulb` 发光随 busy 明暗、`lampBoost` |
| P0 工位 | `bottle.glb` | 620 | `Bottle_Body` | 仅旋转 0.3（保持原 prefab 行为） |
| P0 工位 | `memo-pad.glb` | 768 | `MemoPad_Body` | 「进行中」4 张亮色便签显隐（`status.tasks.doing`，`userData.activeNotes`） |
| P0 工位 | `fish-tank.glb` | 1 422 | `FishTank_Body` | 3 条游鱼 + 4 个气泡 |
| P0 工位 | `toolbox.glb` | 436 | `Toolbox_Body` | 无 |
| P1 工位 | `hologram.glb` | 1 368 | `Hologram_Base` | 全息屏 canvas（1.7×1.37 / 496×400）、外发光、扫描线、线框、光锥、点光、`userData.hologram` |
| P1 工位 | `tide-station.glb` | 6 978 | `Tide_Body` + `Tide_WheelMount`→`Tide_Wheel` / `Tide_CupHead` / `Tide_Vane`→`Tide_Fish` / `Tide_Needle` / `Tide_Chime0..3` | 风车 / 风速杯 / 鱼风向标 / 指针 / 风铃摆动、信息屏 canvas、浮球灯芯夜亮 + 点光 |
| P1 工位 | `beach-kitchen.glb` | 7 114 | `Kitchen_Body` | 汤锅蒸汽、炉口火光面片 + 炉内点光、暖灯点光、方凳（既有 `stool` GLB） |
| P1 生活 | `fishing-pier.glb` | 5 220 | `Pier_Body` / `Pier_Rod` / `Pier_Lantern`（-0.2 倾斜已烘焙进模型） | 浮漂、涟漪、鱼竿与灯笼轻摆、灯笼夜间发光 + 点光 |
| P1 生活 | `lounge-set.glb` | 5 580 | `Lounge_Body` | 夜间暖灯点光 + `Lounge_LampCore` 发光 |
| P1 生活 | `campfire.glb` | 1 768 | `Campfire_Body` | 火床、4 层半透明火焰锥、6 颗火星、火光点光 |
| P1 生活 | `hammock.glb` | 1 552 | `Hammock_Body` / `Hammock_Cloth`（整组绕原点轻摆） | 布面 `rotation.z` / `position.y` 轻摆 |

合计 40 352 三角面（`prototype/assets/island/v10-manifest.json` 记录每件面数 / 节点 / 材质 / 体积）。

## 二、管线与文件

- 建模脚本：`scripts/island_assets/blender52/`
  - `propkit.py`：轻量 headless 建模工具（Node 树 → 组 → `finalize` 合并单 mesh 并写 pivot / `attach` 父子挂载 / `mat()` 同时写视口色），内置 smooth + Bevel(angle, harden_normals) + WeightedNormal 的中模修改器栈。
  - `props_workstation.py`：P0 六件 `BUILDERS`。
  - `props_leisure.py`：P1 七件 `BUILDERS`。
  - `build_v10_props.py`：批量入口，逐件 reset → build → 导出 GLB → 存 `.blend` → 写 `v10-manifest.json`。
- 产物：`prototype/assets/island/models/*.glb`（13 件）＋ `assets-src/blender/*.blend`（13 个源文件，不忽略）。
- 重建命令（插件根目录，Blender 5.2.2）：

```bash
blender.exe --background --factory-startup --python-exit-code 1 \
  -P scripts/island_assets/blender52/build_v10_props.py -- [--only a,b] [--out-dir ...] [--blend-dir ...]
```

## 三、运行时接入

| 文件 | 改动 |
|---|---|
| `shared/island-assets/manifest.js` | `ISLAND_MODELS` 增 13 个 key（与 GLB 同名：`pergola / lamp / bottle / memo-pad / fish-tank / toolbox / hologram / tide-station / beach-kitchen / fishing-pier / lounge-set / campfire / hammock`）；新增 `ISLAND_PBR_MODELS` 集合 |
| `src/prefabs/island/assets.js` | `tuneModel(root, key)`：`ISLAND_PBR_MODELS` 内的 GLB **保留自身 PBR / 透明 / 自发光**，只设投影（透明件不投影不接收）；旧的 13 件仍走原 `tuneMaterial`（metalness 0 / roughness ≥0.55 / 贴图） |
| `workstation.js` / `leisure.js` / `desk.js` / `furniture.js` / `island.js` | 13 个 prefab 入口先 `instantiateIslandModel(key)`，命中则挂 GLB + 叠加动态层；未命中走原程序化分支（完全回退） |

- 动效不烘焙：所有旋转/摆动/发光/点光/canvas 屏都在 JS 叠加层，节点 pivot 在 Blender 中设好，three.js 直接改 `rotation.x/y/z` 即可。
- 工位折叠、摆放编辑、点击拾取、活动锚点、e2e 所依赖的 `userData.animate / time / hologram / activeNotes` 接口全部保留。
- 木栈道 `boardwalk.js` 保持程序化，不转 GLB。

## 四、验证

| # | 项 | 结果 |
|---|---|---|
| D1 | Blender 逐件导出 | 13/13 成功；Eevee 预览逐件目视核对造型（花架 / 课桌台灯 / 鱼缸 / 潮汐站 / 厨房 / 栈桥 / 休闲角 / 篝火 / 吊床 / 全息底座） |
| D2 | 构建校验 / 插件单测 | `build-client.mjs --check` 同步；`plugin.test.mjs` 15/15 |
| D3 | 原型 e2e | `island.e2e` 75/75、`glass-water.e2e` 18/18 |
| D4 | 模拟 DSH e2e | `mock-dsh.e2e` 90/90 |
| D5 | 接入核对 | 浏览器实测 14 个物件全部挂上 `island-instance:*`（13 新 GLB + 既有 `stool`/`cart`），控制台无告警无错误 |
| D6 | 截图核对 | 1440×810 白天 / 夜晚全景 + 花架课桌 / 潮汐站 / 厨房 / 休闲角 / 鱼缸近景：物件落位、材质、夜间灯光（灯串 / 炉火 / 浮球灯 / 灯笼 / 篝火 / 台灯）与状态叠加层正常 |

## 五、已知边界

- 透明材质（玻璃、水体、全息屏）不投影；玻璃缸内部的鱼仍按透明队列渲染。
- 近景细看仍是低面圆润风：叶片是实例化低面球，不是高模叶片。
- 布置若有偏差可用顶栏「摆放编辑」（v0.9）拖动微调并导出 JSON。