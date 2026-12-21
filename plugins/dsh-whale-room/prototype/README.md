# 鲸屋 3D 原型 · 开放式世界

独立的浏览器原型，验证 3D 架构与「开放式场景 + 生活气息」体验。不是插件代码，不依赖 DSH。

## 运行

```bash
node prototype/serve.mjs                      # http://127.0.0.1:5190/
node prototype/scenes/glass-water/build.mjs   # 重建玻璃海场景页（改过 scenes/glass-water/src/ 之后）
node prototype/test/island.e2e.mjs            # 晴海无人小岛 e2e：Dock / 工位折叠 / 状态道具（自己探活 / 启动服务器）
node prototype/test/glass-water.e2e.mjs       # 玻璃海场景 e2e（自己探活 / 启动服务器）
```

## 能验证什么

| 区域 | 说明 |
|---|---|
| 默认场景 | **晴海无人小岛（B″ 海滩工位 · Blender / ComfyUI 素材升级版）**：机位按「海平线约屏幕 35%」反解（pitch 6.85°）。上半是 ComfyUI 生成的**天空全景**（淡青天空 + 暖色地平线 + 柔和云层，压缩映射到地平线上方可见带）+ 左上太阳光晕；薄荷青→天蓝的**低多边形碎面海**（近景非索引三角面逐面顶点色 + 白浪/亮面/暗面随机 + 光带/碎光/浪花圈）；前景大片奶油沙滩用 ComfyUI 沙面细波纹贴图（顶点色归一化成干湿/泻湖乘数）+ 左侧浅木色工位集群（遮阳伞、书桌 + 笔记本 + 台灯 + 冰饮 + 风扇、矮书架、洞洞板、动态告示牌、沙滩小推车、工具箱），左下 **A 字状态告示牌**；右侧两棵弯干羽叶椰树 + 象牙白吊床 + 绿松石泻湖（4 色小鱼 / 小虾 / 气泡与涟漪）。模型全部来自 `prototype/assets/island/models/`：自建 GLB（椰树、扇贝边遮阳伞、扇贝、海星、沙滩小推车）+ Poly Haven CC0 减面重着色 GLB（海螺、大小礁石、多肉、木箱、花箱、藤篮、木凳）；沙面撒贝壳 / 海星 / 礁石 / 多肉，脚本失败时各 prefab 自动回退旧程序化版本；远处为开阔海平线 + 帆船 + 鲸鱼喷水 + 海鸥群 + 跃鱼（不再有永久远山剪影） |
| 底部 Dock | 图标保持当前排列：12 枚圆角方形渐变「图标砖」（`src/icons.js`）+ 名称 + 徽标；左侧状态胶囊，右侧「收起工位」「展开 ▴」；点「展开 ▴」变成 6 列多排卡片（12 项 = 2 行，显示 `物件 · 功能` 副标题与操作提示），再点「收起 ▾」回到单排；点任一入口**立即打开面板**（不等角色走过去）；壳层为 DSH 原生透明底（`--ui-alpha` 默认 35% + 背景模糊，14px 圆角、8/10px 按钮/卡片、hover 走 DSH hover 色、无位移） |
| 界面透明底 | 顶栏 / Dock / 右上角浮窗 / 3D 名牌 / 居中弹窗的底色统一为 `color-mix(in srgb, var(--dsh-bg-base) calc(var(--ui-alpha) * 100%), transparent)` + 背景模糊；**默认 `--ui-alpha: .35`（35%）**；弹窗头部滑块可调 10%–100%，写 `--ui-alpha` 并持久化 `localStorage['whale.uiAlpha']`（所有壳层一起变） |
| 右上角浮窗（HUD） | 贴在界面右上角的透明浮窗（`src/ui/hud.js`）：**时间卡**（HH:MM + 秒 + 日期星期 + 今日进度条；点时间开时钟弹窗，点「日历」开日历弹窗）+ **今日待办卡**（`state.status.todos` 清单 + `N 进行中 · M 待办 · K 完成`；点击行切换 完成/待办 并联动 Dock 徽标 / 3D 道具；点「管理」开待办弹窗）。3D 场景不再摆时钟 / 日历 / 待办立牌 |
| 居中弹窗 | 点 Dock / 物件 / 名牌打开的菜单、设置、对话、文件预览都是**屏幕居中的模态弹窗**（`src/ui/panel.js`，DSH 弹窗语言：14px 圆角、遮罩 `#panel-mask`，Esc / 点遮罩关闭）；头部带**界面透明度滑块**（默认 35%） |
| DSH 原生视图 | 界面交互统一为 DSH 原生语言（`src/ui/theme.js` 注入 `--dsh-*`，**不再有原生 / 沉浸玻璃切换**；宿主 `postMessage` 实时跟随 DSH 亮/暗/强调色，无宿主回退内置调色板）。对话为 DSH 风大窗（`src/ui/native-views.js`：左侧会话侧栏 + 消息流 + composer + 文件卡片，可发消息 / 切会话）；文件卡片打开 DSH 风文件预览（文件侧栏 + 行号 + 轻量 JS 高亮）。整个 3D 游戏只作背景 |
| 沙滩工位折叠 | Dock 右侧「收起工位 / 展开工位」把 10 个 `group: 'office'` 物件整体收放（缩放回弹 + 淡出，收起后只剩纯海滩背景与吊床 / 传送门）；工位收起时点 Dock 里的办公入口会自动先展开 |
| 状态具现化 | `window.__whale.setStatus({ agents, tasks, busy, todos })` 联动画面：**A 字告示牌**显示 `运行中/空闲`、`Agent N/M`、`任务 N 进行中`、`待办/完成`；运行中的 Agent = 泻湖里上浮巡游的小鱼（4 色，带气泡/涟漪）+「子 Agent」徽标；进行中任务 = 便签板逐张亮起的便签 + 「任务便签」徽标；时间 / 待办改由右上角透明浮窗实时展示（时钟 + 日历 + 待办弹窗可从浮窗打开）；全空闲时台灯调暗并收起光晕 / 笔记本**滚动代码屏幕**静止变暗 / **桌面风扇**停转 / 鲸鱼喷水变慢；Dock 左侧状态胶囊 `运行中 \| 空闲 · Agent N · 任务 M` |
| 第二场景 | **天空之城**：云海、浮空岛+倒锥岩石、瀑布+水雾、彩虹、热气球、风车、浮空灯、飞鸟、飘落花瓣、悬浮小石岛 |
| 第三场景 | **玻璃海 · 胖墩船长**（独立页面场景）：整页 iframe 挂载，全程序化海面/天气/昼夜/飞船/岛屿/海洋生物 + 钓鱼·撒网·登岛·喝茶·烤鱼·鸣笛；岛上的「传送门 · 玻璃海」进入，左下角「← 返回鲸屋」返回（细节见 `scenes/glass-water/README.md`） |
| 相机 | 默认跟随大肥鱼；左键旋转 / 滚轮缩放；按 F 或顶栏切自由模式后可右键平移；target 不出场景 bounds |
| WASD 移动 | 按住 **W / A / S / D** 控制大肥鱼按**相机相对方向**行走（W = 屏幕上方 / 远离相机，D = 屏幕右侧；斜向速度归一化）；行走时 `Chibi_Walk` + 转向，松开回 `Chibi_Idle`；手动移动会抢占点击地面的寻路；在输入框 / 文本域打字、弹窗打开、适配器场景里不触发 |
| 名牌 | 默认关闭（更沉浸）；鼠标悬停 3D 物件自动显示该物件名牌；右上角「名牌：开/关」可全部显示 |
| 画面 | 柔和低多边形 + 真实软阴影 + Bloom 发光 + 暗角/调色；渐变色海面、云、远岛剪影、石径、花草簇、芦苇、礁石；浅色毛玻璃 UI |
| 角色 | **真实 3D 骨骼角色**（大肥鱼 · 鲸鱼女仆 Chibi 版，模型路径统一声明在 `shared/character/manifest.js`，默认 `assets/character/whale_chibi_anim.glb`，10.8MB，23 网格 / 92 骨 / 11 段 Chibi·Video 动作 / 8 个表情形态键目标；换模型只改 manifest 一处，主原型与玻璃海船长同步生效）：`GLTFLoader` + `AnimationMixer` 驱动，`shared/character/` 分层（`chibi-rig.js` 装配驱动 + `spring-bones.js` 弹簧骨物理 43 关节 + `face-expression.js` 动作表情时间轴与自动眨眼 + `toon-materials.js` 5 级卡通渐变材质）——待机 `Chibi_Idle`（隔 10~20s 随机穿插 `Chibi_Shy / Chibi_Clap / Chibi_Happy_Bounce / Chibi_Twirl / Chibi_Bow` 小动作）、行走 `Chibi_Walk`（2.6 倍速小碎步，位移由状态机推进，2.2 单位/秒）、挥手 `Chibi_Wave`；按蒙皮包围盒缩放到身高 2.15 并居中贴地；加载状态写入 `body[data-character=loading\|ready\|error]`；署名与来源见 `assets/character/NOTICE.md` |
| 生活感 | 空闲时自己散步到场景里的生活点（`lifeSpots`）；环境持续动态（海/浪/云/鸟/鱼/火/灯/花/吊床/风车/花瓣…） |
| 交互 | 点物件 / 名牌 / Dock 入口 → **面板立即打开**，角色随后走到工位招手示意（传送门类仍先渐隐再切场景） |
| 传送门 | 岛上的圆环 → 走去 → 渐隐 → 天空之城 / 玻璃海；玻璃海左下角「← 返回鲸屋」回小岛（离开时暂停并静音，状态保留，再进接着玩） |

## 物件 ↔ 功能

| 物件 | 能力 id | 面板 |
|---|---|---|
| 工作台（电脑） | `chat` | 对话 |
| 漂流瓶 | `sessions.new` | 新会话 |
| 木书架 | `sessions.list` | 历史会话 |
| 台灯 | `room.settings` | 房间设置 |
| 工具箱 | `settings.open` | DSH 设置 |
| 工具板 | `plugins.list` | 已装插件 |
| 小推车 | `plugins.market` | 插件市场 |
| 告示牌（软木板） | `tasks.list` | 任务便签 |
| 潮池鱼缸 | `agents.list` | 子 Agent |
| 吊床 / 云朵沙发 | `room.rest` | 休息角 |
| 传送门圆环（左） | `switchScene` | 小岛 ↔ 天空之城 |
| 传送门圆环（右） | `switchScene` → 适配器 | 小岛 ↔ 玻璃海 |

## 目录

```
index.html            页面 + CSS（DSH 原生语言 + 统一透明底 --ui-alpha 默认 35% / 顶栏 / 底部 Dock 单排与多排 / 右上角 HUD 透明浮窗 / 居中模态弹窗 + 遮罩 + 透明度滑块 / DSH 原生风组件 / 适配器）+ importmap
serve.mjs             本地静态服务器
shots/                验证截图（island-beach / island-hud / island-dock-expanded / island-office-folded / island-panel / island-panel-alpha / island-file-preview / island-todos-panel / island-idle / sky / glass-water-* / dsh-whale-room-* …）
src/main.js           引擎、OrbitControls 封装、拾取、名牌开关、面板接线（居中弹窗 + DSH 原生视图）、主题桥接、场景切换、空闲生活调度、WASD 输入、底部 Dock / 工位折叠 / 状态联动（点入口即时打开面板）
src/icons.js          Apple 风 Dock 图标：48×48 圆角方形渐变「图标砖」+ 白色线性 glyph（内联 SVG，按 capability / scene key 映射）
src/ui/hud.js         右上角透明浮窗（时间 + 今日待办 + 日历 / 时钟 / 待办弹窗入口；监听 whale:status 刷新待办）
src/ui/panel.js       居中模态弹窗控制器（show / close / setAlpha / isOpen；#panel-mask 遮罩、--ui-alpha 界面透明度默认 0.35 与本地持久化 whale.uiAlpha）
src/ui/panel-content.js 各 capability 的弹窗内容（房间设置 / 会话 / 插件 / 任务 / Agent / 休息角等）+ 时钟 / 日历 / 待办三种弹窗
src/ui/native-views.js DSH 原生风视图：对话大窗（侧栏会话 + 消息流 + composer + 文件卡片）、文件预览（文件侧栏 + 行号 + 轻量高亮）、FILE_SAMPLES
src/ui/theme.js       主题跟随：DSH_TOKEN_VARS 映射 --dsh-*、内置亮/暗回退调色板、宿主 postMessage 监听与 ready 通知（界面统一 DSH 原生，无模式切换）
shared/character/     共享角色套件（单一来源）：manifest.js 声明 modelPath / 动作 / 表情 / 弹簧骨；index.js 导出 createWhaleCharacterKit；主原型与玻璃海共用
shared/island-assets/ 岛屿素材单一来源：manifest.js 声明 GLB / 贴图路径、可平铺贴图与材质贴图绑定（GLB 模型键、贴图键）
src/character.js      大肥鱼角色行为状态机（idle/walk/wave + 待机小动作表 + WASD 手动移动 setMoveInput）：经 shared/character 加载 GLB、不可见胶囊拾取代理；对 main.js 暴露 root/inner/update/walkTo/setMoveInput/wave/stop/reset/setLookPoint/mode/state/ready/animations/stats/rig
src/character/        主原型的角色分层模块（chibi-rig / spring-bones / face-expression / toon-materials；与 shared/character 同源）
src/scenes.js         场景数据（island 晴海无人小岛、sky 天空之城、glass-water 玻璃海）
src/prefabs.js        prefab 注册表 + 场景构建（ctx.status / scale / fold / shadowSpan / dirTarget）
src/prefabs/kit.js    共享材质缓存、part()、rnd()
src/prefabs/room.js   渐变天穹 makeSky、传送门 portal
src/prefabs/island.js 晴海无人小岛外壳（全景天空 / 太阳光晕 / 椰树 / 组装子模块）+ 交互物件 hammock（象牙白吊床）、bottle（漂流瓶）
src/prefabs/island/assets.js      岛屿 GLB / 贴图预加载（并行 fetch、失败 warn 并回退）、instantiateIslandModel(key)、getIslandTexture(key)、材质调校（sRGB / 重复 / 金属度 0）
src/prefabs/island/terrain.js     沙岛地形高度场（大沙滩 + 右侧绿松石泻湖；有沙面贴图时顶点色归一化为干湿/泻湖乘数）
src/prefabs/island/ocean.js       远海平面 + 近景低多边形碎面海（逐面顶点色 / 白浪 / 亮面 / 暗面）+ 碎光 + 光带 + 浪花圈
src/prefabs/island/beach-props.js 贝壳 / 海螺 / 海星 / 鹅卵石 / 礁石 / 多肉 / 沙草 / 小木箱 / 花箱 / 藤篮 / 小木凳（优先实例化 GLB，回退旧程序化几何）
src/prefabs/island/critters.js    泻湖水面 + 4 色小鱼（运行中 Agent：上浮巡游 / 气泡 / 涟漪）+ 小虾
src/prefabs/island/scenery.js     云（仅回退天穹）/ 海鸥群 / 帆船 / 鲸鱼喷水（偶发；运行中更勤快）/ 跃鱼
src/prefabs/island/extras.js      A 字状态告示牌（canvas 动态绘制 DSH 状态）
src/prefabs/island/status-props.js 已废弃占位（原 3 块时钟 / 日历 / 待办立牌已移除，改由 src/ui/hud.js 右上角浮窗承担；文件无引用）
src/prefabs/sky.js    云海/浮岛/瀑布/彩虹/热气球/风车/浮空灯/飞鸟/花瓣
src/prefabs/desk.js   工作台（笔记本滚动代码屏幕 + 桌面小风扇 + 台灯光晕，随运行状态联动）、工具箱（beach 双主题）
src/prefabs/furniture.js  书架、洞洞板、便签板（进行中便签随任务数亮起）、沙滩小推车（GLB 优先 + 旧版回退）、鱼缸、休息角、拱门、羽状椰树（GLB 优先）、遮阳伞（GLB 优先，beach 浅木配色）
src/adapters/index.js 场景适配器注册表（独立页面场景的接入扩展点）
src/adapters/glass-water.js  玻璃海适配器：iframe 生命周期 + postMessage 桥接 + 返回按钮（背景嵌入模式自动启航 / 静音 / 隐藏标题与 HUD）
src/embed.js         嵌入桥：?embed=1 时隐藏原型自身 UI，与宿主 postMessage 双向同步（场景 / 状态 / 暂停 / 点击 / WASD / 道具 / 休息）
scenes/glass-water/   独立页面场景《玻璃海》源码 + build.mjs + README（产物 index.html 被 iframe 加载）
test/island.e2e.mjs   晴海无人小岛 e2e：Dock 单排/多排、真实 GLB 角色就位与点角色挥手、右上角 HUD 浮窗（时间/待办）、工位折叠、居中弹窗与 35% 透明底、DSH 原生视图/主题跟随、WASD 移动、状态道具（58 checks）
test/glass-water.e2e.mjs  玻璃海场景 e2e（Playwright + 本机 Chrome）
vendor/               Three.js r170 + OrbitControls / EffectComposer / GLTFLoader / BufferGeometryUtils（r170 addons）
assets/character/     真实角色模型 whale_chibi_anim.glb（10.8MB）+ NOTICE.md 署名/来源/许可说明 + CC BY-NC-SA 4.0 许可全文
assets/island/        岛屿 GLB 模型（models/ 13 个）、贴图（textures/ 4 张）、NOTICE.md 素材来源与许可
```

## 3D 素材管线（Blender 4.2 + ComfyUI）

岛屿模型与贴图全部可通过仓库脚本复现，清单集中在 `shared/island-assets/manifest.js`（路径单一来源），
素材生成位于 `scripts/island_assets/`，运行时预加载 / 实例化 / 材质调校位于 `src/prefabs/island/assets.js`：

| 步骤 | 脚本 | 产物 |
|---|---|---|
| 自建低模建模 | `scripts/island_assets/custom_models.py`（由 `build_island_assets.py -- custom` 调用） | `palm_tree.glb`（弯干分节 + 15 片羽状叶 + 椰子）、`beach_umbrella.glb`（12 瓣扇贝边 + 伞骨）、`shell_scallop.glb`、`starfish.glb`、`beach_cart.glb`（木板车斗 + 辐条轮 + 罐子/毛巾/点心盒/盆栽） |
| Poly Haven CC0 重着色 | `scripts/island_assets/restyle_polyhaven.py`（由 `build_island_assets.py -- polyhaven` 调用；原件缓存 `E:\my-project\.tools\polyhaven-cache`） | `shell_conch.glb`、`rock_beach_large.glb`、`rock_beach_small.glb`、`beach_succulent.glb`、`planter_box.glb`、`beach_crate.glb`、`beach_basket.glb`、`beach_stool.glb`（减面 600–1200 + 平面着色 + 顶点色粉彩化） |
| ComfyUI 贴图 / 天空 | `scripts/island_assets/generate_comfy_textures.mjs`（Qwen-Image 2.1 Turbo，任务表 `comfy_jobs.json`，复用 `vyra-free-theme` 的 `createComfyClient` / `buildQwenImageWorkflow`） | `textures/raw/*.png`（中间产物，不提交）→ 经 `postprocess_textures.py` 无缝化 / 调色 → `sand_albedo.png`、`wood_light.png`、`fabric_cream.png`、`sky_panorama.png` |
| 运行时接入 | `src/prefabs/island/assets.js` + `main.js` 的 `await preloadIslandAssets()` | GLB 克隆实例化，GLB 材质统一 metalness 0 / roughness ≥0.55 / 投射与接收阴影；伞面材质绑定帆布贴图；沙面绑定沙贴图；天空用全景球（`makeSkyPanorama` 把全景压缩到地平线上方约 30° 天空带，`band=0.17`） |

重建命令（插件根目录）：

```bash
# 全部模型（自建 + Poly Haven；需 Blender 4.2 与 polyhaven-cache 或联网下载）
blender --background --factory-startup --python scripts/island_assets/build_island_assets.py
# 只建自建 / 只重着色 Poly Haven
blender --background --factory-startup --python scripts/island_assets/build_island_assets.py -- custom
blender --background --factory-startup --python scripts/island_assets/build_island_assets.py -- polyhaven
# ComfyUI 贴图（本地 http://127.0.0.1:8188，认证只读环境变量 COMFYUI_AUTH）
node scripts/island_assets/generate_comfy_textures.mjs
E:/ComfyUI_windows_portable/python_embeded/python.exe scripts/island_assets/postprocess_textures.py
```

素材来源、作者与许可详见 `assets/island/NOTICE.md`（Poly Haven 模型为 CC0，自建模型与 ComfyUI 贴图为仓库原创 MIT）。
预加载失败（缺文件 / 离线）时只会 `console.warn`，各 prefab 自动回退原有程序化几何与渐变天穹，场景仍可运行。

## 嵌入模式（作为 DSH 背景 iframe，`?embed=1`）

v0.3 起原型被插件运行时作为真背景加载：`index.html?embed=1&mode=immersive|skin&scene=island|sky|glass-water`。

- `src/embed.js` 管理嵌入桥：给 `<html>`/`<body>` 打 `data-embed="<mode>"`，隐藏原型自己的顶栏 / 名牌 / HUD / Dock / 弹窗 / toast / 适配器返回按钮（`index.html` 里的 `html[data-embed]` 规则），不渲染名牌与原型 Dock；
- 宿主 → 原型 `postMessage({ source: 'whale-host', type, ... })`：`mode` / `scene` / `status` / `pause` / `office` / `click{x,y}` / `key{code,down}` / `keys-clear` / `prop{id}` / `rest` / `camera{mode:'fixed'|'follow'}` / `reset-camera` / `camera-view{scene,view,animate}` / `camera-orbit{dx,dy}` / `camera-zoom{deltaY}`；
- 原型 → 宿主 `{ source: 'whale-frame', type: 'ready' | 'scene' | 'camera' | 'camera-view', scene?, mode?, auto?, view? }`；`camera-view.view = { yaw, pitch, zoom }` 是相对默认构图的偏移（`zoom` 为距离倍率：`<1` 拉近、`>1` 拉远，范围 0.55–1.55），拖动/滚轮后 140ms 节流回报给宿主按场景保存；
- 嵌入模式镜头状态机（`main.js`）：默认 `fixed` 固定机位（相机钉在场景默认构图，不随人物晃动）；固定机位下收到 `camera-orbit` 旋转、`camera-zoom` 缩放（`deltaY<0` 拉近）、`camera-view{animate:true}` 平滑过渡、`camera-view{view:null}` 恢复默认构图；用户操作人物（WASD / 点击场景 / 点角色或道具 / 休息角）时自动切 `follow` 并回报 `camera{mode:'follow', auto:true}`，之后一直跟随直到宿主下发 `camera{mode:'fixed'}` 手动切回（切换时 0.85s 平滑回位）；`window.__whale.embedState()` 可读当前镜头与 `view`；
- 嵌入模式下画面不直接接收指针事件：点击/拖动/滚轮由宿主（仅隐去工作界面时）转发；宿主负责区分单击走路与双击重置固定视角。
- 玻璃海适配器收到 `background: true` 时隐藏标题 / HUD、调用 `__gw.start()` 自动启航并静音；`window.__whale.embedState()` / `embedActive` 供测试读取。
- 独立打开（不带 `?embed=1`）行为完全不变，既有的 `island.e2e` / `glass-water.e2e` 测的就是独立模式。

## 场景分两层

| 层 | 是什么 | 怎么加 |
|---|---|---|
| 程序化 3D 场景 | `SceneDef` 数据 → `prefabs` 建 Three.js 世界（island / sky） | `src/scenes.js` 加 SceneDef；prefab 在 `src/prefabs.js` 注册；入口用 `action: { type: 'switchScene', scene }` 的物件（通常 `prefab: 'portal'`） |
| 独立页面场景 | 现成的整页应用 / 独立引擎（glass-water），由**适配器**用 iframe 挂进同一套 `switchScene` 流程 | `src/adapters/<id>.js` 写 `createXxxAdapter({ exit })`（`enter` / `leave` / `dispose`）→ `src/adapters/index.js` 登记 → `src/scenes.js` 加一条 `{ adapter: '<key>', theme: { accent } }` |

## 已知简化

- 不是插件代码，没接 DSH 宿主（host.js / overlay 复用留到正式实现）。
- 面板是演示数据。
- DSH 运行状态（Agent 列表 / 任务数 / busy）目前是演示数据，宿主真实接入时调 `window.__whale.setStatus({ agents, tasks, busy })` 推送即可（`agents[i]` 为 `{ name, task, state: 'running' | 'idle' }`，`tasks` 为 `{ doing, todo, done }`）。
- companion（情绪/记忆/调度）尚未接入，原型只有空闲小动作与散步。
- 阴影 + Bloom + 调色已开启；实测每帧渲染（主通道 + 阴影 pass + 后处理合成）island 无角色 1945 calls / 7.6 万三角形，接入真实角色后 1990 calls / 39.5 万三角形（角色 +45 calls、约 +16 万×2 三角形）；本机 GPU 帧率约 53fps（无角色 57.5fps）。
- 角色模型：外形沿用 CC BY-NC-SA 4.0 约定（**仅限非商业用途**），模型由本仓库自有 Blender 管线导出，署名、来源与许可见 `assets/character/NOTICE.md`。
- 声音（海浪/风/鸟）未做，预留。
- 玻璃海是「独立场景适配器」接入：不接 DSH 能力入口 / companion / 面板，和鲸屋引擎也不共享渲染器、相机与输入（跟随游戏自己的那套）；离开场景时 iframe 只是隐藏 + 暂停 + 静音，状态保留到本次会话结束。
