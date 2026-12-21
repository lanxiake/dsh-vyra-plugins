# dsh-whale-room · 鲸屋 v3（真背景 3D 皮肤）

把 DSH 客户端变成一间「住在海边的办公室」：3D 鲸屋作为**真正的页面背景**跑在 `z-index:-1`，
DSH 原生菜单、历史会话、对话面板、设置弹窗、文件预览**全部保持原样**，只把画布与侧栏做透明化
（默认 35%，与 `dsh-video-skin` 同一套边界：只覆盖 `--dsw-alias-bg-base` / `--dsw-specific-sidebar-fill`，
不碰 `layer-1/2/3`，对话框依旧不透明）。交互始终使用 DSH 原生界面与原生服务。

## 两种模式

| 模式 | 界面 | 保留的东西 |
|---|---|---|
| **背景模式**（`skin`） | 只把 3D 当动态壁纸：DSH 原生 UI 透明化 + 右下角一个小浮钮 | 浮钮（切模式 / 场景 / 不透明度 / 蒙版 / 暂停 / 工位） |
| **沉浸模式**（`immersive`，默认） | 同一背景 + 底部 Dock + 右上角时钟待办 HUD + 右下角浮钮；原生侧栏自动收起 | Dock 原生菜单排在前、鲸屋自有项排在后；鼠标离开底部自动收起，移到底部自动滑出，可展开成多排（6 列）；WASD 散步、点击非菜单区域角色走过去 |

沉浸模式下的底部 Dock（12 项，左 8 个调 **真实 DSH 原生功能**，右 4 个是鲸屋自有场景项）：

| # | 文案 | 调用 |
|---|---|---|
| 1 | 对话 | `layout.selectPanel(null)` + 聚焦原生 composer 输入框 |
| 2 | 新会话 | `uiWorkspace.startSession()`（回退：原生按钮 / `session.new` 快捷键） |
| 3 | 历史会话 | 展开 DSH 原生侧栏 |
| 4 | 任务便签 | `layout.selectPanel('schedules')`（自动化任务面板） |
| 5 | 子 Agent | 切回对话 + 点会话头部的子智能体目录按钮 |
| 6 | 已装插件 | `pluginNavigation.openList()` |
| 7 | 插件市场 | `openList()` 后切到「发现」标签页 |
| 8 | 设置 | `shortcuts.registry.invoke('settings.open', { modal: null })`（回退：原生设置按钮） |
| 9 | 房间设置 | 打开右下角「房间设置」面板（沉浸/背景模式、三场景、界面不透明度、背景蒙版、暂停动画、收起沙滩工位） |
| 10 | 休息角 | 角色走向吊床休息一阵（抑制自动散步） |
| 11 | 天空之城 | 背景切到 `sky` 场景 |
| 12 | 玻璃海 | 背景切到 `glass-water` 场景（嵌入模式自动启航、隐藏标题/HUD、静音） |

右上角 HUD：时钟（HH:MM + 秒 + 日期星期 + 今日进度条）+ 今日待办（点击切换状态，联动 Dock 徽标与背景 3D 道具）。
所有偏好（模式 / 场景 / 不透明度 / 蒙版 / 暂停 / 工位 / Dock 展开 / 待办）双层持久化：
`localStorage['whale.room.prefs.v3']` + Host `$DSH_HOME/dsh-whale-room-prefs.json`（自定义协议下 localStorage 不可靠时仍可恢复）。

三个场景：

| 场景 | 说明 |
|---|---|
| **晴海无人小岛**（island） | 默认。晴海小岛 + 沙滩工位 + 吊床 + 传送门，角色为真实 GLB 模型（11 段动画） |
| **云上书房**（sky） | 云海、浮空岛、飞艇、飞鸟 |
| **玻璃海 · 胖墩船长**（glass-water） | 整页 3D 游戏作为背景：嵌入模式下自动启航并静音 |

## 架构

```
DSH 桌面客户端
 ├─ Host 插件（index.js，Cordis）
 │   ├─ webserver/index-inject → style（runtime/whale-room.css）+ body script（boot.js 引导）
 │   ├─ 静态路由：prefix /plugins/dsh-whale-room/prototype（3D 原型 + GLB，白名单/防穿越/准入闸门）
 │   │            prefix /plugins/dsh-whale-room/runtime  （宿主层 ES Modules）
 │   └─ 精确路由：/config（enabled）、/prefs（GET/POST 合并/DELETE，落盘 $DSH_HOME）
 ├─ Bundle Client（client.js，由 src/client/index.js 生成）
 │   └─ 只做一件事：window.__DSH_WHALE_ROOM_BRIDGE__（v1）— 把 DSH 懒加载服务包成原生动作
 └─ 页面运行时（runtime/，宿主注入）
     ├─ entries/main.js   编排：store → bridge → UI → backdrop → interactions
     ├─ constants.js      模式/场景/Dock 契约/默认待办与偏好
     ├─ state.js          偏好归一化 + store（双层持久化、debounce 写回 Host）
     ├─ bridge.js         等待并调用原生功能桥（事件 + 轮询，8s 超时）
     ├─ backdrop.js       #whale-backdrop 背景层（iframe ?embed=1&mode=&scene=）+ #whale-veil；消息队列与同步
     ├─ dock.js           Apple 风 Dock：底部热区呼出 / 离开收起 / 多排展开 / 徽标
     ├─ hud.js            右上角时钟 + 今日待办
     ├─ knob.js           右下角小浮钮 + 房间设置面板
     ├─ interactions.js   沉浸模式键鼠转发（WASD / 点击；输入框、原生侧栏、浮窗、模态一律不抢）
     └─ ui.js             极简 DOM helper / 图标加载（动态 import 原型 icons.js，单一图标来源）
prototype/               纯浏览器 3D 原型（可独立开发预览；?embed=1 时隐藏自身 UI 并接入 embed.js 消息桥）
```

关键约定：

- **背景 iframe 永不接收指针事件**（`pointer-events:none`）；沉浸模式的键盘 / 点击由宿主层 `interactions.js`
  监听后 `postMessage` 转发给原型（`click / key / keys-clear / prop / rest / office / status / pause / scene / mode / reset-camera`），
  原型回报 `ready / scene`。这样 DSH 原生交互永远不会被背景抢走。
- 原型独立打开（不带 `?embed=1`）时保留旧的开发用 UI，既有 `island.e2e` / `glass-water.e2e` 不受影响。
- z-index 规划：背景 `-1`；宿主浮窗 870–901；DSH 原生弹窗（100 / 1000 / 1100）始终在最上层，
  原生模态打开时 `interactions.js` 和 Dock 都不会抢焦点。
- 注入方式与 `dsh-video-skin` 一致（`webserver/index-inject`），桌面壳只在启动时收集一次注入表：
  **改完插件后必须完全重启 DSH 客户端**才会生效。

## 安装（本地 link）

1. profile（例如 `~/.dsh/profiles/desktop`）的 `package.json` `dependencies` 加：
   `"dsh-whale-room": "link:E:/my-project/dsh-vyra-plugins/plugins/dsh-whale-room"`
2. `dsh.profile.bundles` 加上 `"dsh-whale-room"`（= 启用）
3. 在 profile 目录执行 `pnpm install`
4. 完全重启 DSH 客户端

## 目录

```
index.js                 Host half：注入行 / 静态路由（prototype + runtime）/ config + prefs
client.js                Bundle Client（生成物，勿手改）
src/client/index.js      Client 源码：window.__DSH_WHALE_ROOM_BRIDGE__ 原生功能桥
scripts/build-client.mjs 生成 / 校验 client.js
runtime/                 宿主层运行时（CSS + boot + 模块化 ES Modules，见上）
prototype/               鲸屋 3D 原型（island / sky / glass-water，详见 prototype/README.md）
docs/                    需求与设计记录
test/
  plugin.test.mjs        Host 路由 / 注入行 / prefs 校验 + Client 桥（假 DOM 单元测试）
  mock-dsh.e2e.mjs       模拟 DSH 页面集成 e2e（0~12 节：真背景、双模式、Dock 原生动作、HUD、浮钮、转发、持久化、玻璃海嵌入）
  dsh-desktop.e2e.mjs    真实 DSH 桌面客户端真机 e2e（经 CDP 9222）
glass-water/             12-19 的旧版模块化玻璃海源码，保留不动（不参与运行）
```

## 开发与测试

```bash
node scripts/build-client.mjs                  # 改过 src/client/index.js 后重新生成 client.js
node scripts/build-client.mjs --check          # 校验 client.js 与源码同步
node --test test/plugin.test.mjs               # 纯逻辑自检（12 项）
node test/mock-dsh.e2e.mjs                     # 模拟 DSH 集成 e2e（55 项；无 GPU 环境加 --swiftshader）
node test/mock-dsh.e2e.mjs --swiftshader
node prototype/serve.mjs                       # 独立预览原型 http://127.0.0.1:5190/
node prototype/scenes/glass-water/build.mjs    # 改过玻璃海源码后重建场景页
node prototype/test/island.e2e.mjs             # 原型（独立模式）晴海小岛 e2e（58 项）
node prototype/test/glass-water.e2e.mjs        # 原型（独立模式）玻璃海 e2e（18 项）
```

真机 e2e（在已安装并启用的 DSH 桌面客户端里跑，覆盖背景层 / 原生桥 / 双模式 / Dock / HUD / 浮钮）：

```bash
# 让 DSH 带远程调试端口启动（平时不要带）
"E:\mysoft\dsh\DeepSeek Harness.exe" --remote-debugging-port=9222
# 另开终端：PLAYWRIGHT_CORE 指向任意可用的 playwright-core 入口
PLAYWRIGHT_CORE=E:/my-project/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs \
  node test/dsh-desktop.e2e.mjs
```

截图输出到 `prototype/shots/`：`mock-dsh-immersive-dock.png`、`mock-dsh-knob-panel.png`、`mock-dsh-skin.png`、
`mock-dsh-immersive.png`（模拟 DSH）；`dsh-whale-room-immersive.png`、`dsh-whale-room-skin.png`（真机）。

## 已知简化

- **角色模型署名与许可**：`prototype/assets/character/whale_chibi_anim.glb`（10.8MB，Chibi 骨骼角色，由本仓库自有 Blender 管线从 Q 版大肥鱼建模工程导出）沿用 **CC BY-NC-SA 4.0** 约定（署名 上善无形 / ZipZipPipe / merzlin，**仅限非商业用途**），详见 `prototype/assets/character/NOTICE.md`；Host 静态白名单已允许 `.glb`。
- 右上角 HUD 的「今日待办」是本插件自己的清单，暂不联动 DSH 的会话 / 自动化任务数据；点 Dock「任务便签」打开的才是 DSH 原生自动化任务面板。
- Dock 的「子 Agent」依靠会话头部的子智能体目录按钮（`aria-haspopup="dialog"` 的计数按钮）；如果某版本 DSH 改了这个 DOM，会回退提示 toast，不影响其余功能。
- 玻璃海在嵌入模式下自动启航并静音：只作动态壁纸，不接受前景交互。
- 宿主层运行时依赖 DSH 客户端懒加载服务名（`layout / uiWorkspace / pluginNavigation / shortcuts`）；服务缺失时桥接动作返回 `{ ok:false, reason }`，浮窗只 toast 提示不崩。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>