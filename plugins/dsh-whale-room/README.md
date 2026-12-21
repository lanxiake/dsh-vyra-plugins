# dsh-whale-room · 鲸屋 v2

把 DSH 主界面变成一层可以走进去的 3D 空间。插件在主界面上方挂一个满屏浮层，
用 iframe 加载 `prototype/` 里的鲸屋 3D 原型，原型里有三个场景：

| 场景 | 说明 | 怎么进 |
|---|---|---|
| **午后工坊**（island） | 晴海无人小岛：动态海面、小木船、篝火、海鸥、大肥鱼 | 默认场景 |
| **云上书房**（sky） | 云海、浮空岛、瀑布、彩虹、热气球、风车 | 岛上的传送门圆环 |
| **玻璃海 · 胖墩船长**（glass-water） | 独立的整页 3D 游戏：驾驶、飞行、换船、天气、钓鱼、撒网、登岛、喝茶、烤鱼、鸣笛 | 岛右侧的「传送门 · 玻璃海」 |

点浮层顶部中间的「✕ 退出鲸屋」回到 DSH 原生界面；退出后右下角会出现「进入鲸屋」浮标，
点一下重新进入。配置 `enabled: false` 时完全不渲染。

界面要点（v0.2 原型）：

- **界面统一 DSH 原生 + 透明底 35%**：交互与配色统一走 DSH 原生语言（按钮 8px 圆角、10px 卡片、无位移/无弹跳、hover 走 DSH hover 色），不再有「沉浸玻璃」切换；菜单与功能图标仍按底部 Dock 排列（单排 / Launchpad 式多排展开）。顶栏、Dock、右上角浮窗、3D 名牌、弹窗的底色共用同一个透明度变量 `--ui-alpha`，**默认 35% 透明底 + 背景模糊**；弹窗头部滑块可调 10%–100%，记在 `localStorage['whale.uiAlpha']`。主题颜色由宿主 `client.js` 通过 `postMessage` 下发 DSH 主题 token 实时跟随（亮/暗/强调色）。
- **右上角透明浮窗（HUD）**：时间显示在界面右上角（HH:MM + 秒 + 日期星期 + 今日进度条），今日待办也显示在右上角（`state.status.todos`，点击行切换完成/待办，与 Dock 徽标、3D 道具联动）；浮窗提供「日历 / 管理」入口分别打开日历弹窗、待办弹窗，点时间打开时钟弹窗（大时钟 + 世界时钟）。不再在 3D 沙滩上摆时钟 / 日历 / 待办立牌。
- **DSH 原生风视图**：对话是 DSH 风大窗（左侧会话栏 + 消息流 + composer + 文件卡片）；点文件卡片打开带文件侧栏、行号与轻量高亮的文档预览。3D 游戏退为整页背景。
- **WASD 移动人物**：按住 W/A/S/D 控制大肥鱼按相机相对方向行走（W 远离相机、D 向屏幕右侧；斜向速度归一化），行走时切 `Chibi_Walk` 并转向；松开回 `Chibi_Idle`；手动移动会抢占点击地面的寻路；在输入框打字 / 打开弹窗 / 适配器场景里不触发。
- **角色模型单一来源**：`prototype/shared/character/manifest.js` 统一声明 `modelPath` / 动作 / 表情 / 弹簧骨配置；主原型角色与玻璃海船长都从这里取模型与资源，换模型只需改 manifest 一处。

## 安装（本地 link）

插件以 `link:` 方式装进 DSH profile（例如 `~/.dsh/profiles/desktop`）：

1. `package.json` 的 `dependencies` 加一条：

   ```json
   "dsh-whale-room": "link:E:/my-project/dsh-vyra-plugins/plugins/dsh-whale-room"
   ```

2. `package.json` 的 `dsh.profile.bundles` 加上 `"dsh-whale-room"`（= 启用）
3. 在 profile 目录执行 `pnpm install`
4. 重启 DSH 客户端

## 工作方式

```
DSH Web 界面
 └─ shell.overlay 插槽（client.js）
     ├─ 满屏 iframe → /plugins/dsh-whale-room/prototype/index.html   ← 鲸屋 3D 原型
     │                 └─ 原型内部：island / sky / glass-water（玻璃海再套一层 iframe）
     └─ 「✕ 退出鲸屋」/「进入鲸屋」浮标
```

| 半片 | 文件 | 职责 |
|---|---|---|
| Host | `index.js` | 用 webServer 挂两条路由：prefix `/plugins/dsh-whale-room/prototype`（**不带尾斜杠**，DSH 的 prefix 匹配是 `pathname === prefix \|\| pathname.startsWith(prefix + '/')`；静态服务 `prototype/`，含扩展名白名单、目录穿越防护、准入闸门）和 exact `/plugins/dsh-whale-room/config`（只读配置） |
| Client | `client.js`（由 `src/client/index.js` 生成） | 注册 `shell.overlay` 条目：加载配置 → 渲染满屏 iframe + 退出按钮 / 重新进入浮标；读取宿主 DSH 主题 token（`THEME_TOKEN_MAP` + `body[data-ds-dark-theme]`）并在 iframe ready / 主题变化时经 `postMessage({source:'whale-host',type:'theme'})` 下发；卸载时移除注入的样式与监听 |
| 场景本体 | `prototype/` | 不依赖 DSH 的纯浏览器 3D 原型，可单独用 `node prototype/serve.mjs` 跑 |

## 目录

```
package.json          DSH 插件清单（dsh.bundle / dsh.client / files 白名单）
cordis.patch.yml      插件行：id whale-room, name dsh-whale-room, config.enabled
index.js              Host half：prototype 静态路由 + /config
client.js             Bundle Client（生成物，勿手改）
src/client/index.js   Client 源码：shell.overlay 浮层
scripts/build-client.mjs  生成 / 校验 client.js
prototype/            鲸屋 3D 原型（island / sky / glass-water 三场景，详见 prototype/README.md）
docs/                 需求与设计记录
glass-water/          12-19 的旧版模块化玻璃海源码，保留不动（不参与运行）
```

## 开发

```bash
node scripts/build-client.mjs                  # 改过 src/client/index.js 后重新生成 client.js
node scripts/build-client.mjs --check          # 校验 client.js 与源码同步
node --test test/plugin.test.mjs               # 纯逻辑自检（Host 路由 / Client 浮层状态机）
node prototype/serve.mjs                       # 独立预览原型 http://127.0.0.1:5190/
node prototype/scenes/glass-water/build.mjs    # 改过玻璃海源码后重建场景页
node prototype/test/glass-water.e2e.mjs        # 玻璃海场景 e2e（Playwright + 本机 Chrome）
```

真机 e2e（在已安装并启用的 DSH 桌面客户端里跑，覆盖启动→island→玻璃海→启航→退出→重进）：

```bash
# 让 DSH 带远程调试端口启动（平时不要带）
"E:\mysoft\dsh\DeepSeek Harness.exe" --remote-debugging-port=9222
# 另开终端：PLAYWRIGHT_CORE 指向任意可用的 playwright-core 入口
PLAYWRIGHT_CORE=E:/my-project/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs \
  node test/dsh-desktop.e2e.mjs
```

截图输出到 `prototype/shots/dsh-whale-room-*.png`。

## 已知简化

- **角色模型署名与许可**：`prototype/assets/character/whale_chibi_anim.glb`（10.8MB，Chibi 骨骼角色，由本仓库自有 Blender 管线从 Q 版大肥鱼建模工程导出）沿用 **CC BY-NC-SA 4.0** 约定（署名 上善无形 / ZipZipPipe / merzlin，**仅限非商业用途**），详见 `prototype/assets/character/NOTICE.md`；HOST 静态白名单已允许 `.glb`。
- 退出鲸屋会卸载 iframe，再进入时原型从头开始（场景内切换传送门时状态仍然保留）。
- 原型的面板仍是演示数据；尚未接 companion（情绪 / 记忆 / 调度）。
- 玻璃海是独立场景适配器：不接 DSH 能力入口，也不和鲸屋引擎共享渲染器、相机与输入。
- Esc：焦点在 DSH 父文档上时退出鲸屋；焦点在 iframe 里时 Esc 归原型自己（切跟随 / 自由视角、关面板）。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>