# 鲸屋 3D 原型 · 晴海小岛（v0.16 绘本风月亮 + 插画式银河 + 沙丘观星木阁）

独立的浏览器原型，也是 `dsh-whale-room` 插件背景 iframe 的 3D 本体。不依赖 DSH 即可独立预览；`?embed=1` 时隐藏自身 UI，只留场景与 `embed.js` 消息桥。

## 运行

```bash
node prototype/serve.mjs                      # http://127.0.0.1:5190/
node prototype/scenes/glass-water/build.mjs   # 重建玻璃海场景页（改过 scenes/glass-water/src/ 之后）
node prototype/test/island.e2e.mjs            # 晴海小岛 e2e（95 项；自己探活 / 启动服务器）
node prototype/test/glass-water.e2e.mjs       # 玻璃海场景 e2e（18 项）
```

## v0.8 晴海小岛能验证什么

| 区域 | 说明 |
|---|---|
| 默认场景 | **晴海小岛（island）**：最终视觉基准 `docs/island-redesign/prototype-island-life-v6.webp`，v0.8 按该图逐项对齐（差异清单 `docs/island-redesign/v8-alignment-checklist.md`）。木栈道串起镂空花架工位（书桌 + 椅子 + 台灯 + 笔记本 + 冰饮）、鱼缸柜、桌上便签本、小推车、**全息投影屏**、**潮汐风车信息塔**、**海边厨房**、**钓鱼栈桥**、**躺椅/吊床/篝火区**、冲浪板与救生圈木架。晴海只有这一个小岛场景（天空之城已移除，只剩 island / glass-water 两个场景；玻璃海入口在宿主 Dock「更多」里，场景内不再有 3D 传送门）。 |
| 画面素材 | v0.6 的 13 个 GLB（椰树 / 遮阳伞 / 贝壳 / 海星 / 礁石 / 多肉 / 木箱 / 筐 / 凳 / 推车等，Blender 4.2 + ComfyUI + Poly Haven CC0）+ **v0.10 的 13 个主角物件 GLB**（花架 / 台灯 / 漂流瓶 / 便签本 / 鱼缸 / 工具箱 / 全息底座 / 潮汐站 / 厨房 / 栈桥 / 休闲角 / 篝火 / 吊床，Blender 5.2 重制，见 `docs/island-redesign/v10-blender-assets.md`）+ **v0.15 新建筑 B 案 `stargazer.glb`**（沙丘观星木阁，28,738 tris / 8 可动节点，见 `docs/island-redesign/v15-stargazer-pavilion.md`）+ 10 张贴图（v0.6 4 张 + v0.11 6 张细节贴图：木纹 / 藤编 / 条纹布 / 热带印花 / 花砖 / 水磨石，盒投影 UV 挂进 GLB 材质）；木栈道、银河 / 星座 / 月亮 / 萤火仍为程序化；新 GLB 预加载失败时逐件回退旧程序化几何。 |
| 时段与主题 | `src/time-of-day.js` 提供 `dawn / day / golden / night` 四时段（按本地时间自动切换，`__whale.setTimeOfDay()` 可覆盖）。白天暖阳全景；黄昏暖色 skyTint / 雾色 / 灯光；夜晚银河 + 闪烁星 + 月亮与海面月光 + 灯串/萤火/篝火。DSH 深色主题通过 `postMessage({type:'theme', dark:true})` 强制进入夜晚；切回浅色恢复本地时段。**v0.12 起** `atmosphere.js` 在等距虚拟画布上重画银河/星云/星座（避免横向拉伸）、680 颗 Shader 闪烁星、512² 月面 + 月晕、7 片近地平线流云、2 条周期流星；`ocean.js` 涌浪带强弱包络，夜间水痕压暗；`scenery.js` 重做鼓风弧线帆船 + 夜间暖色船灯 + 尾迹、盘旋风掠翼海鸥与 9 片远海碎浪；`furniture.js` 椰叶绕树冠 pivot 随风摆动；`main.js` 叠加日光方位漂移与云影光强呼吸。详见 `docs/island-redesign/v12-night-nature-motion.md`。**v0.13 起** 暂停动画只冻结时间/动画而相机仍可旋转缩放；夜空改为主画布全分辨率圆星点 + 柔和银河 + 星座，新增偶发流星与流星雨、行星；`wind.js` 共享风场驱动海浪 / 椰叶 / 风铃 / 船；`weather.js` + `weather-fx.js` 迁入玻璃海完整天气模型（8 预设 + 自动渐变 + 斜雨幕 / 涟漪 / 闪电 / 彩虹 / 雾团 / 龙卷 / 落花瓣），并接入背景、雾、曝光与灯光；`scenery.js` 新增海豚 / 鱼群 / 钓舟 / 彩鸟 / 蝴蝶 / 停栖鸥。详见 `docs/island-redesign/v13-weather-stars-visitors.md`。**v0.14 起** 夜景改为 1024×512 球体月亮 Mesh（onBeforeCompile 球面边缘压暗）+ 分形噪声银河云带贴图（细碎星尘 / 暖核 / 暗尘）+ 920 颗 3D 闪星，删除被球面压成横向短划的主画布星点；窄屏（<16:9）FOV 自适应（上限 72°）；夜间自动天气偏晴；跟随人物可拖动旋转 / 滚轮缩放且最近 1m；可行走范围扩至全岛沙滩与环岛浅水（islandDist ≤ 1.062）。详见 `docs/island-redesign/v14-stars-follow-camera-walk-range.md`；新建筑概念见 `v14-buildings-proposal.md`。**v0.15 起** 新建筑 B 案「沙丘观星木阁」落地：圆形架高木平台 + 两级短台阶 + 贝壳状镂空木格穹顶（含交错斜编织条）+ 黄铜天窗环 + 可转动黄铜望远镜 + 星图桌罗盘 + 坐垫 + 暖灯串 + 月牙 + 壳片风铃；圆形甲板 / 台阶可真实行走，16 个碰撞体，观星活动锚点（golden / night），512² Canvas 星图缓慢旋转、望远镜扫掠、风铃随风、夜间发光联动，专属面板可触发流星雨。详见 `docs/island-redesign/v15-stargazer-pavilion.md`。**v0.16 起** 夜景改走绘本风：月亮缩到 3.4（约 0.59 倍）+ 暖奶油月面贴图 + 暖色月晕 + 暖珍珠月光倒影；银河弃用 fBm 噪声贴图，改为三层柔和笔触铺出的插画式星带（蓝紫雾 / 薰衣草 / 冰蓝 / 暖杏丝带 + 断续暗尘 + 细碎星尘 + 手绘四角小星）；3D 闪星大星 / 中星占比与光晕收敛。详见 `docs/island-redesign/v16-moon-milkyway-style.md`。 |
| 全息投影屏 | 悬浮在花架工作台旁面向工位，`1.7 × 1.37` 半透明浅青白 CanvasTexture（496×400）。实时绘制 Agent 运行状态、任务/待办计数与活动卡片；`setStatus()` 变化时重绘（`island.e2e` 校验画布 hash 变化）。 |
| 交互与活动 | `world.objects` 15 个物件，全部带活动锚点（`kind: work / watch / cook / fishing / rest / fire / read / browse / touch / stargaze`，含朝向、时段、容量与可达边界）。点物件/名牌会立即打开面板并让大肥鱼随后走去；空闲时会通过 `tryIdleLife()` 优先选当前时段可达的活动锚点（55% 概率）或随机生活点。`bounds.route` 提供绕泻湖寻路：直线被水拦住时沿水线外侧 / 桥头绕行，走不到就不动。**v0.11 起** `src/collision.js` 给 13 件物件加圆形 / 旋转盒碰撞体：`world.collision` 提供 `blockedAt / nearestFree / overlapsAt / route`（网格 A* + 视线拉直），人物移动用 `slideMove` 贴边滑行，点寻路与点击落点自动避障；工位折叠时碰撞体同步失效。 |
| 独立预览 UI | 居中模态弹窗（DSH 原生风、默认 35% 透明底、头部透明度滑块）、右上角透明浮窗（时钟/日历/待办）、DSH 原生风对话与文件预览、底部 Dock 单排 +「更多」向上浮层（8 个原生项 + 4 个自有项）、WASD 移动。嵌入模式下这些 UI 全部隐藏，由宿主运行时接管。 |
| 摆放编辑 | 顶栏「摆放编辑」/ `G` 进入（仅独立原型）：点选物件出现蓝色选框 → 按住拖动摆放（`Alt` 吸附 0.1）；`Q/E` 旋转 5°、`[ ]` 缩放 4%、方向键微调 0.05（`Shift` 0.25）；工具条 ⟲/⟳ 15°、±5% 缩放、复位此物件 / 全部复位、导出改动过的物件 JSON（可贴回 `src/scenes.js` 固化默认布局），Esc 取消选中 / 退出。调整写入 `localStorage['whale.room.layout.v1']`（`{ [sceneId]: { [objId]: {x,z,r,s} } }`），嵌入 DSH 背景的 iframe 同样套用；`stand / activity` 随物件平移。v0.11 起拖到与其他物件碰撞体重叠的位置会被拒绝（选框变红 + 提示冲突物件名）。详见 `docs/island-redesign/v9-alignment-checklist.md` 与 `v11-collision-textures.md`。 |
| 角色 | 真实 3D 骨骼角色（大肥鱼 · 鲸鱼女仆 Chibi 版）。模型路径单一来源 `shared/character/manifest.js`；`GLTFLoader` + `AnimationMixer` + 弹簧骨 + 表情时间轴 + 卡通渐变材质；待机/行走/挥手 11 段动作；`body[data-character=loading\|ready\|error]`。玻璃海船长共用同一套角色套件。 |
| 相机 | 嵌入模式默认**固定机位**（不跟随人物）；隐去工作界面后固定机位可按住拖动旋转、滚轮缩放、双击复位，自定义视角由宿主按场景持久化。用户操作人物（WASD / 点击 / 道具）后自动切为跟随并持续到手动切回。独立预览保留左键旋转/滚轮缩放/右键平移（按 F 切自由模式）。 |
| 嵌入桥 | `index.html?embed=1&mode=immersive\|skin&scene=island\|glass-water`；`src/embed.js` 收 `mode / scene / status / pause / office / click / key / keys-clear / prop / rest / camera* / theme`，回报 `ready / scene / camera / camera-view / activity`。原型永不直接接收指针；只有宿主隐去界面后才转发键鼠。 |

## 物件 ↔ 功能

| 物件 | 能力 id / 活动 | 面板或行为 |
|---|---|---|
| 花架工位（书桌 + 椅子） | `chat` / `work` | 对话 |
| 漂流瓶 | `sessions.new` | 新会话 |
| 潮汐风车信息塔 | `sessions.list` / `watch` | 历史会话 · 潮汐风车运行信息 |
| 桌上便签本（`memo-pad`） | `tasks.list` / `read` | 任务便签 |
| 全息投影屏 | `agents.list` / `work` | 子 Agent · 实时 Agent 状态投影 |
| 工具箱 | `settings.open` | DSH 设置 |
| 小推车 | `plugins.market` / `touch` | 插件市场 |
| 台灯 | `room.settings` / `touch` | 房间设置 |
| 潮池鱼缸 | `agents.list` / `browse` | 子 Agent（小鱼巡游） |
| 海边厨房 | `island.kitchen` / `cook` | 海边厨房（做饭） |
| 钓鱼栈桥 | `island.fishing` / `fishing` | 钓鱼码头（垂钓） |
| 躺椅 / 吊床 | `room.rest` / `rest` | 躺椅休闲角 / 休息角 |
| 篝火角 | `island.campfire` / `fire` | 围炉夜话 |
| 玻璃海 | 入口在宿主 Dock「更多」→「玻璃海」（场景内无 3D 传送门） | 晴海小岛 ↔ 玻璃海（左下角返回） |

## 目录

```
index.html                 页面 + DSH 原生风 CSS（--ui-alpha 默认 35% / Dock 单排+「更多」浮层 / 右上角 HUD / 居中弹窗 / 适配器）
serve.mjs                  本地静态服务器
shots/                     e2e 自动更新的验证截图（island-* / mock-dsh-* / glass-water-* / dsh-whale-room-*；本地生成，不入库）
src/main.js                引擎、OrbitControls、拾取、弹窗接线、Dock、工位折叠、WASD、空闲活动调度、时间与主题
src/time-of-day.js         四时段定义 / 本地时间解析 / 主题覆盖 / 插值
src/scenes.js              场景数据：island 晴海小岛（office 8 + life 6 物件、14 活动锚点、bounds + 绕泻湖寻路、spawn、固定机位）
src/prefabs.js             prefab 注册表 + 场景构建
src/prefabs/island.js      小岛装配 + 动画调度 + 时间回调
src/prefabs/island/terrain.js      沙岛地形高度场
src/prefabs/island/ocean.js        远海 + 近景低多边形碎面海
src/prefabs/island/atmosphere.js   白昼天空全景/太阳光晕 + 夜晚银河星座/月亮/萤火 + 行星/流星雨/阴云
src/prefabs/island/weather.js     天气模型（8 预设、自动轮换、平滑渐变、闪电/彩虹/龙卷计时）
src/prefabs/island/weather-fx.js  世界坐标雨幕/落地涟漪/彩虹拱/海雾/落花瓣/龙卷漏斗 + 闪电提亮
src/prefabs/island/wind.js        共享风场（基础风 + 阵风包络 + 天气风速/风向）
src/prefabs/island/boardwalk.js    木栈道
src/prefabs/island/workstation.js  花架工位 / 全息投影屏 / 潮汐风车信息塔
src/prefabs/island/leisure.js      海边厨房 / 钓鱼栈桥 / 躺椅 / 篝火 / 吊床
src/prefabs/island/beach-props.js  贝壳 / 海星 / 礁石 / 多肉 / 木箱 / 花箱 / 藤篮 / 木凳（GLB 优先）
src/prefabs/island/critters.js     泻湖小鱼（Agent 状态）/ 小虾 / 浮游生物
src/prefabs/island/scenery.js      海鸥 / 帆船 / 鲸鱼喷水 / 跃鱼 / 海豚群 / 鱼群 / 钓鱼小木船 / 彩鸟 / 蝴蝶 / 停栖鸥
src/prefabs/island/assets.js       岛屿 GLB / 贴图预加载与回退、材质调校
src/prefabs/island/status-props.js 已废弃占位（无引用）
src/prefabs/sky.js                 已移除场景的遗留文件（无引用）
src/prefabs/island/extras.js       已移除告示牌/推车的遗留文件（无引用）
src/prefabs/desk.js        工作台（笔记本 / 小风扇 / 台灯光晕随状态联动）、工具箱
src/prefabs/furniture.js   书架、洞洞板、便签板、小推车、鱼缸、休息角、椰树、遮阳伞等旧程序化件
src/shared/character/      共享角色套件（manifest.js 单一来源 + chibi-rig / spring-bones / face-expression / toon-materials）
src/shared/island-assets/  岛屿素材清单 manifest.js
src/ui/                    独立预览 UI（hud / panel / panel-content / native-views / theme）
src/embed.js               嵌入桥
src/icons.js               Dock 图标（宿主运行时也动态 import 这一份，单一图源）
src/adapters/glass-water.js 玻璃海适配器（iframe 生命周期 + postMessage）
scenes/glass-water/        独立页面场景《玻璃海》源码 + build.mjs + 产物 index.html
test/                      island.e2e.mjs（95 项）/ glass-water.e2e.mjs（18 项）
vendor/                    Three.js r170 + addons
assets/character/          whale_chibi_anim.glb（16.2MB）+ NOTICE.md（CC BY-NC-SA 4.0，仅限非商业用途）
assets/island/             27 个 GLB（v0.6 13 件 + v0.10 13 件 + v0.15 观星木阁）+ 10 张贴图 + v10-manifest.json + NOTICE.md
```

## 3D 素材管线（Blender 4.2 / 5.2 + ComfyUI）

岛屿模型与贴图全部可通过仓库脚本复现，清单集中在 `shared/island-assets/manifest.js`，素材生成位于 `scripts/island_assets/`：

| 步骤 | 脚本 | 产物 |
|---|---|---|
| 自建低模建模 | `scripts/island_assets/custom_models.py` | `palm_tree.glb`、`beach_umbrella.glb`、`shell_scallop.glb`、`starfish.glb`、`beach_cart.glb` |
| Poly Haven CC0 重着色 | `scripts/island_assets/restyle_polyhaven.py` | `shell_conch.glb`、`rock_beach_large.glb`、`rock_beach_small.glb`、`beach_succulent.glb`、`planter_box.glb`、`beach_crate.glb`、`beach_basket.glb`、`beach_stool.glb`（减面 + 平面着色 + 顶点色粉彩化） |
| **v0.10 主角物件（Blender 5.2）** | `scripts/island_assets/blender52/build_v10_props.py`（`propkit.py` + `props_workstation.py` + `props_leisure.py`） | `pergola / lamp / bottle / memo-pad / fish-tank / toolbox / hologram / tide-station / beach-kitchen / fishing-pier / lounge-set / campfire / hammock` 共 13 个 GLB（40 352 面，`.blend` 存 `assets-src/blender/`，清单 `assets/island/v10-manifest.json`） |
| **v0.15 新建筑 B 案（Blender 5.2）** | `scripts/island_assets/blender52/build_v10_props.py -- --only stargazer`（`props_stargazer.py`） | `stargazer.glb`（28,738 tris / 8 可动节点，`.blend` 存 `assets-src/blender/stargazer.blend`） |
| ComfyUI 贴图 / 天空 | `scripts/island_assets/generate_comfy_textures.mjs`（Qwen-Image 2.1 Turbo，复用 `vyra-free-theme` 的 `createComfyClient` / `buildQwenImageWorkflow`；只连 `http://127.0.0.1:8188`，认证只读环境变量 `COMFYUI_AUTH`） | `textures/raw/*.png`（不提交）→ `sand_albedo.png`、`wood_light.png`、`fabric_cream.png`、`sky_panorama.png` + v0.11 `wood_honey.png`、`wicker_weave.png`、`fabric_tropical.png`、`tile_mediterranean.png`、`terrazzo.png`、`fabric_stripe.png`（由 `fabric_cream` 程序合成） |
| 运行时接入 | `src/prefabs/island/assets.js` + `main.js` 的 `await preloadIslandAssets()` | 旧 GLB 实例化并 metalness 0 / roughness ≥0.55 / 投影 + 贴图；v0.10 GLB（`ISLAND_PBR_MODELS`）保留自身 PBR / 透明 / 自发光，只设投影，v0.11 起按材质名挂盒投影细节贴图（`ISLAND_PBR_MATERIAL_TEXTURES`，`glbTexture` 克隆 repeat 变体）；各 prefab 命中则挂 GLB + JS 动态叠加层，未命中回退程序化 |

重建命令（插件根目录）：

```bash
blender --background --factory-startup --python scripts/island_assets/build_island_assets.py
blender --background --factory-startup --python scripts/island_assets/build_island_assets.py -- custom
blender --background --factory-startup --python scripts/island_assets/build_island_assets.py -- polyhaven
# v0.10 主角物件（Blender 5.2）
blender.exe --background --factory-startup --python-exit-code 1 -P scripts/island_assets/blender52/build_v10_props.py
node scripts/island_assets/generate_comfy_textures.mjs
E:/ComfyUI_windows_portable/python_embeded/python.exe scripts/island_assets/postprocess_textures.py
```

素材来源、作者与许可详见 `assets/island/NOTICE.md`（Poly Haven 模型 CC0；自建模型与 ComfyUI 贴图为仓库原创 MIT）。

## 嵌入模式（作为 DSH 背景 iframe）

- 宿主地址：`index.html?embed=1&mode=immersive|skin&scene=island|glass-water`；合法场景只有 `island` 与 `glass-water`（`src/embed.js` 的 `VALID_SCENES`），传入 `sky` 会回退到 island。
- 宿主 → 原型：`mode / scene / status / pause / office / click{x,y} / key{code,down} / keys-clear / prop{id} / rest / camera{mode} / reset-camera / camera-view{scene,view,animate} / camera-orbit{dx,dy} / camera-zoom{deltaY} / theme{dark,tokens}`。
- 原型 → 宿主：`ready / scene / camera{camera,mode,auto} / camera-view{scene,view} / activity{kind,...}`。
- 固定机位视角范围：`yaw ±π`、`pitch ±π/2`、`zoom 0.5–1.7`（相对默认构图）。
- `window.__whale` 调试接口：`setTimeOfDay / getTimeState / TIME_PHASE_LABELS / setWeather / getWeatherState / setWeatherAuto / nextWeather / weatherPresets / triggerRainbow / triggerLightning / triggerMeteor / triggerMeteorShower / getMeteorState / setStatus / tryIdleLife / embedState / embedOrbitCamera / embedZoom / setEmbedFixedView / setNativeTheme / character / state.activity / world.objects / world.weather / world.sky / world.byId / world.bounds / world.collision / navWalk / placeConflict`。
- 独立打开（不带 `?embed=1`）时保留原型自身 UI；嵌入模式隐藏自身 UI，只作背景与 3D 反馈。

## 已知简化

- 面板内容里的潮汐/厨房/钓鱼/躺椅/篝火数据为演示数据；DSH 运行状态（Agent 列表 / 任务数 / busy）由宿主通过 `setStatus` 推送，目前宿主使用默认演示 Agent 数据。
- 全息投影屏与潮汐信息塔的文字由 canvas 绘制，随状态 / 时段重绘；不做真实潮汐计算。
- 独立预览的居中弹窗 / 对话 / 文件预览是原型内置 DSH 原生风视图；真实 DSH 中对话、文件、设置等全部走原生客户端功能。
- 角色模型沿用 CC BY-NC-SA 4.0 约定（**仅限非商业用途**），署名与许可详见 `assets/character/NOTICE.md`。
- 声音（海浪/风/鸟）未做，预留。
- 玻璃海作为独立页面场景由适配器 iframe 接入，不共享主原型的渲染器、相机与输入；嵌入模式下自动启航并静音。