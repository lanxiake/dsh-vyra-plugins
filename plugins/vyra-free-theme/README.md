# dsh-vyra-free-theme — Vyra 主题壁纸商店

[![License](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.1-2563eb)](#安装)
[![Status](https://img.shields.io/badge/status-private%20%C2%B7%20source--only-lightgrey)](#安装)
[![Version](https://img.shields.io/badge/version-0.4.3-informational)](./package.json)

为 DeepSeek Harness 提供 **主题包 + 壁纸 + 壁纸市场 + 自动换肤 + 情绪关怀**：15 套 OKLCH 双轨配色，8 套内置开箱即用、7 套一键安装；14 张原创中式写意壁纸（8 张主题配对 + 6 张治愈系画作）随插件离线可用，另有壁纸市场（7 图 + 2 段循环视频）与用户上传；可以让规则按 **心情 / 时段 / 季节 / 周期** 自动换，也可以让 Agent 用 `vft care <情绪>` 按你的心情换一套主题壁纸并安慰你。

> 0.4.3 新增 6 张治愈系画作内置壁纸（云栖茶山、海风灯塔、春溪樱雪、星野萤火、秋日稻浪、雪屋暖灯），并接入 `vft care`；修复设置页「外观」跟随系统 / 浅色 / 深色只存本地不生效的问题——现在通过 DSH `theme.setTheme()` 真正切换宿主浅深色并双向同步，同时在会话页头 Vyra 快捷切换器面板里加入同一组外观开关。0.4.2 让设置弹窗等对话框窗口本身也铺上当前壁纸图片（`body.vyra-wp-on [role="dialog"]` 的背景图 + 跟 `wallpaperOpacity` 联动的主题色玻璃层），并在会话页头切换器里加了「壁纸透明度」滑杆。界面截图见 [docs/screenshots/v0.4.3](./docs/screenshots/v0.4.3)。设计取舍见 [重设计调研稿](../../docs/research/2026-12-24-free-theme-redesign-and-wallpaper-market-research.md)。

## 它做什么 / 不做什么

| 做 | 不做 |
|---|---|
| 15 套官方主题包（纯数据 `pack.json`），零运行时依赖 | 不做 `theme.json` / 用户自定义配色编辑器 |
| 壁纸实体三种来源：14 张内置（离线）/ 9 条市场（图 + 视频）/ 用户上传 JPG·PNG·WebP·MP4·WebM | 不在线生图、不接 ComfyUI |
| 壁纸市场：静态 `index.json`（schemaVersion 2）+ sha256 校验，下载即用、可删 | 不做第三方市场、不做付费 / 账号体系 |
| 自动换肤：心情 / 时段 / 季节 / 周期，含避开最近、手动锁定、历史 | 不打包 Pexels / Unsplash / Pixabay 等受限图库素材 |
| 情绪关怀：`vft care <情绪词>` + 内置技能 `dsh-vyra-mood-care`（10 种情绪 → 主题 + 壁纸 + 安慰话） | 不替代专业心理支持；技能里写明边界与危机热线提示 |
| 全中文界面（0.4 起菜单、提示、按钮全部中文，不再切英文） | 不修改 DSH 自身代码，只走官方 `slots` / `theme.overrideTokens` / `webServer` 扩展点 |
| Agent 通过 `vft` CLI + `skill/SKILL.md` + `skill/dsh-vyra-mood-care/SKILL.md` 驱动 | 不要求浏览器开着：CLI 改 `state.json`，界面 2 秒内自动跟上 |

## 安装

当前版本 **v0.4.3** 为源码维护状态（`package.json` 标记 `private: true`），不通过 npm 分发，请从本仓库挂载：

```sh
# 在 dsh-vyra-plugins 仓库根目录执行
dsh plugin --profile web add ./plugins/vyra-free-theme
# DSH Desktop
dsh plugin --profile desktop add ./plugins/vyra-free-theme
```

仓库随附构建产物 `lib/`（`client.js` / `index.js` / `cli.mjs`）；改过 `src/` 后先执行 `npm install && npm run build`。安装后重启 DSH 并刷新页面。

**要求**：`dsh.engines.dsh >= 0.2.2-rc.1`；peer 依赖 `@deepseek-ai/cordis >= 4.0.2`、`@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-client-ui-conversation`。

首次加载时插件会顺手做三件幂等小事（只读 `DSH_HOME` 时静默跳过）：

- 把 `skill/SKILL.md` 复制到 `<DSH_HOME>/skills/dsh-vyra-free-theme/SKILL.md`，Agent 读它就知道怎么用 `vft`；
- 把 `skill/dsh-vyra-mood-care/SKILL.md` 复制到 `<DSH_HOME>/skills/dsh-vyra-mood-care/SKILL.md`，Agent 在用户倾诉心情时按它走情绪关怀流程；
- 在 `<DSH_HOME>/dsh-vyra-free-theme/bin/` 写入 `vft` / `vft.cmd` 启动垫片。

## 界面入口（全中文）

| 位置 | 能做什么 |
|---|---|
| **设置 › 主题与壁纸**（`settings.section` 槽位），三个标签 | **主题**：当前主题卡（字形 / 诗句 / 心情标签 / 推荐壁纸缩略图）、外观模式（跟随系统 / 浅色 / 深色，经 `ctx.theme.setTheme()` 真正切换 DSH 客户端浅深色）、8 张带推荐壁纸缩略图的主题瓦片、官方主题市场（安装 / 卸载 / 更新 / 刷新）<br>**壁纸**：当前壁纸卡、壁纸开关、跟随主题、壁纸透明度滑杆（0–100%，默认 80%）、上传壁纸（选择图片或视频…）、筛选（全部 / 内置壁纸 / 我的上传 / 壁纸市场）、14 张内置壁纸（8 张主题配对 + 6 张治愈系）、我的上传、壁纸市场（下载并应用 / 应用 / 删除）<br>**自动切换**：开关、心情、触发源、周期、避开最近、历史、情绪关怀说明卡 |
| **会话页头 · Vyra 切换器**（`conversation.session.header.utilities` 槽位） | 一个带当前壁纸缩略图的胶囊；点开是全部已安装主题的网格（每格带壁纸缩略图），一键切换；网格下方带「壁纸透明度」滑杆（0–100%，拖动实时预览，松手写入）与「外观」三段开关（跟随系统 / 浅色 / 深色），不用进设置就能改透明度与浅深色 |
| `vft` 命令（Agent / 终端） | 见下表 |

截图：[主题标签](./docs/screenshots/v0.4/01-theme-tab.png) · [内置壁纸](./docs/screenshots/v0.4/02-wallpaper-builtin.png) · [壁纸市场](./docs/screenshots/v0.4/03-wallpaper-market.png) · [上传视频](./docs/screenshots/v0.4/04-upload-video.png) · [自动切换](./docs/screenshots/v0.4/05-auto-tab.png) · [情绪关怀后的桌面](./docs/screenshots/v0.4/06-mood-care-home.png)

0.4.1 真机截图：[壁纸透出的主界面](./docs/screenshots/v0.4.1/01-home-wallpaper.png) · [壁纸透明度滑杆](./docs/screenshots/v0.4.1/02-wallpaper-opacity.png) · [100% 清晰](./docs/screenshots/v0.4.1/03-opacity-100.png) · [40% 淡入主题色](./docs/screenshots/v0.4.1/04-opacity-40.png)

0.4.2 真机截图：[设置弹窗铺上青莲壁纸](./docs/screenshots/v0.4.2/01-settings-wallpaper-bg.png) · [设置弹窗（天青烟雨）](./docs/screenshots/v0.4.2/02-settings-ripple.png) · [顶部切换器里的壁纸透明度滑杆](./docs/screenshots/v0.4.2/03-switcher-opacity.png) · [透明度 0%](./docs/screenshots/v0.4.2/04-opacity-0.png)

0.4.3 真机截图：[深色模式下的主题设置（外观=深色）](./docs/screenshots/v0.4.3/01-settings-dark.png) · [切到浅色模式](./docs/screenshots/v0.4.3/02-settings-light.png) · [顶部切换器里的外观三段开关（深色）](./docs/screenshots/v0.4.3/03-switcher-dark.png) · [顶部切换器里的外观开关（浅色）](./docs/screenshots/v0.4.3/04-switcher-light.png) · [壁纸页 14 张内置（含 6 张治愈系）](./docs/screenshots/v0.4.3/05-wallpaper-healing.png) · [秋日稻浪治愈系壁纸 + 壁纸作弹窗背景](./docs/screenshots/v0.4.3/06-healing-home-light.png)

## 主题包目录（15 套）

配色迁移自 [dsh-bloom-theme](https://github.com/webkubor/dsh-bloom-theme) 的 OKLCH 色板（MIT）。`accent / bg` 对比度 30 例全部 ≥ 4.5:1，正文 `tx / bg / surface` 全部 ≥ 7:1（`tests/packs.test.mjs` 硬断言）。0.4 起每套包可声明 `defaultWallpaper`，换主题时若壁纸设为「跟随主题」会一并换成推荐壁纸。

| 包 id | 名称 | 字形 | 诗句 | 来源 | 推荐壁纸 | 心情 mood | 时段 time | 季节 season |
|---|---|---|---|---|---|---|---|---|
| `official.mist` | 黛蓝 Mist | 黛 | 山色有无中 | 内置（默认） | `wp.mist` 远山黛 | calm / focus | morning / night | winter |
| `official.ripple` | 天青 Ripple | 天 | 雨过天青云破处 | 内置 | `wp.ripple` 天青烟雨 | calm / focus | morning / day | summer |
| `official.sage` | 竹青 Sage | 竹 | 绿竹猗猗 | 内置 | `wp.sage` 竹影清风 | focus / calm | day | spring / summer |
| `official.amber` | 琥珀 Amber | 琥 | 玉碗盛来琥珀光 | 内置 | `wp.amber` 琥珀光阴 | warm | dusk / night | autumn |
| `official.aurora` | 落霞 Afterglow | 霞 | 落霞与孤鹜齐飞 | 内置 | `wp.afterglow` 落霞孤鹜 | warm / energetic | dusk | summer / autumn |
| `official.lavender` | 青莲 Lavender | 莲 | 清水出芙蓉 | 内置 | `wp.lavender` 青莲月雾 | calm / melancholy | night | summer |
| `official.mint` | 草色 Mint | 草 | 草色遥看近却无 | 内置 | `wp.mint` 草色烟光 | focus / energetic | morning | spring / summer |
| `official.cinnabar` | 朱砂 Cinnabar | 朱 | 日出江花红胜火 | 内置 | `wp.cinnabar` 江花日出 | energetic / festive | morning / dusk | winter |
| `official.petal` | 桃夭 Petal | 桃 | 灼灼其华 | 市场 | `market.petal` 桃夭春色 | warm / energetic | morning | spring |
| `official.stone` | 赭石 Stone | 赭 | 秋山敛余照 | 市场 | `market.stone` 赭石秋山 | melancholy / warm | dusk / day | autumn |
| `official.lapis` | 青金 Lapis | 金 | 碧海青天夜夜心 | 市场 | `market.lapis` 碧海星夜 / `market.lapis-loop`（视频） | calm / melancholy | night | winter |
| `official.tangerine` | 橙黄 Tangerine | 橙 | 最是橙黄橘绿时 | 市场 | `market.tangerine` 橙黄橘绿 | energetic / warm | day | autumn |
| `official.silverrose` | 银红 Silver Rose | 银 | 银烛秋光冷画屏 | 市场 | `market.silverrose` 银红画屏 | melancholy / festive | night | winter |
| `official.dawn` | 粉霞 Dawn | 晓 | 晓看红湿处 | 市场 | `market.dawn` 粉霞晓色 | warm / energetic | morning | spring |
| `official.osmanthus` | 轻黄 Osmanthus | 桂 | 暗淡轻黄体性柔 | 市场 | `market.osmanthus` 轻黄桂影 | warm / calm | day / dusk | autumn |

- 每个 `mood` / `time` / `season` 取值至少被 2 套包覆盖，自动选包不会选空。
- 8 套内置随插件走，**不可卸载、不可被市场覆盖**；7 套市场包在「官方主题市场」点「安装」后可用。
- 心情词表：`calm 宁静`、`focus 专注`、`energetic 活力`、`warm 温暖`、`melancholy 忧郁`、`festive 节庆`。

每套包在页面上等价于：`body[data-vyra-pack="<id>"]`（浅色）与 `body[data-ds-dark-theme][data-vyra-pack="<id>"]`（深色）两块规则，覆盖主色、底色、文字色、两层 surface 与 3 个 motion 色；同时通过 `theme.overrideTokens()` 把 4 个表面变量报给宿主。**壁纸开启时**壳层必须让路，否则 DSH 从 `body` → `frame` → `centerCol` → `tabHost` → `vms-root` 叠了 4–5 层同色底，哪怕每层 64% 不透明叠起来也会把壁纸压到几乎看不见：现在 `--dsw-alias-bg-base` 直接 `transparent`，`--dsw-specific-sidebar-fill`（Windows 标题栏 frame + 侧栏列）保留 20% 薄染做层次，`--dsw-alias-bg-layer-1`（卡片 / 菜单 / 输入区）保留 84% 玻璃感，`--dsw-alias-bg-layer-2` 仍保持不透明主题色（弹出菜单等）。**对话框窗口**（设置等 `[role="dialog"]`）在壁纸开启时由 `body.vyra-wp-on [role="dialog"]` 覆写背景：直接铺当前壁纸图片（`--vyra-dialog-image-light/dark`，`background-size:cover; background-position:center; background-attachment:fixed`），上面叠一层与壁纸同色系的玻璃渐变，透明度随 `wallpaperOpacity` 联动（默认 80% 时浅色 73% / 深色 79%），所以弹窗里也能看到壁纸、文字仍可读；调低壁纸透明度时弹窗背景同步变淡。壁纸关闭、视频壁纸或无壁纸时，对话框回到不透明主题色，4 个宿主变量也全部回到不透明主题色。

## 壁纸

壁纸是独立实体（`WallpaperMeta`，`src/shared/wallpapers.ts`），三种来源共用一个目录：

| 来源 | id 前缀 | 位置 | 说明 |
|---|---|---|---|
| 内置 | `wp.*` | `assets/wallpapers/<name>.jpg` + `thumbs/<name>.jpg`（随插件包） | 14 张原创中式写意（8 张主题配对 + 6 张治愈系独立壁纸），离线可用，CC0-1.0 |
| 市场 | `market.*` | 下载到 `<dataDir>/wallpapers/<id>/wallpaper.<ext>` + `thumb.<ext>` | 7 图 + 2 段 12 s 循环视频（`market.afterglow-loop`、`market.lapis-loop`），sha256 校验 |
| 上传 | `upload.*` | `<dataDir>/uploads/<id>.<ext>` | 用户本地图片或视频，只存本机，可删除 |

- 壁纸层 `#vyra-theme-wallpaper`：双 buffer 交叉淡入；图片用 `background-image`，视频用 `<video autoplay muted loop playsinline>`，在 `prefers-reduced-motion` 或标签页隐藏时暂停。
- 外观模式：`state.themeMode`（`system` | `light` | `dark`）是插件侧偏好，真正的浅深色由 DSH 宿主决定。`applyActive()` / `setHostThemeService()` 里先比对 `ctx.theme.getTheme().preference`，不一致就调用 `ctx.theme.setTheme(mode)`，宿主随之切换 `body[data-ds-dark-theme]`、自身 token 与 `theme/change` 快照；`theme/change` 监听里如果发现用户在 DSH「通用设置 › 外观」改了偏好，会反向同步回 `state.themeMode` 并落盘（带短暂防抖标记，避免 2 秒 polling 旧状态把外观翻回去）。没有宿主（离线预览）时只存偏好、不动 DOM。
- 壁纸透明度：`state.wallpaperOpacity`（0–100，默认 80）驱动 buffer 的 `--vyra-wp-opacity` 与弹窗背景玻璃层的浓淡（浅色 `1 - 0.34k`、深色 `1 - 0.26k`，k = 透明度/100）；壁纸层自带当前主题底色（`--dsw-alias-bg-layer-2`），调低透明度是图片向主题底色渐隐（0% 只剩主题底色），不会露出空白画布。`.vyra-wp-scrim` 只叠一层很轻的底色薄雾（浅色 8% / 深色 45%），保证文字可读。设置页「壁纸」标签与会话页头切换器面板各有一个滑杆，拖动时实时预览（暂时关闭 buffer 过渡），松手后写入 `state.json`。
- 状态 `state.wallpaperId`：`null` = 跟随当前主题推荐壁纸；具体 id = 固定壁纸。`wallpaperEnabled=false` 时整层隐藏，宿主表面变量回到不透明。
- 上传限制：JPG / PNG / WebP ≤ 24 MB，MP4 / WebM ≤ 64 MB；宿主按文件魔数校验，不信任扩展名；`GET /asset` 只服务 `meta.file` / `meta.thumb` 两个文件。

## 情绪关怀（`vft care` + 内置技能）

| 情绪词（中英皆可） | 主题 | 壁纸 |
|---|---|---|
| 难过 / 伤心 / sad | 竹青 `official.sage` | 竹影清风 `wp.sage` |
| 焦虑 / 紧张 / anxious | 天青 `official.ripple` | 天青烟雨 `wp.ripple` |
| 累 / 疲惫 / 孤独 / tired / lonely | 琥珀 `official.amber` | 琥珀光阴 `wp.amber` |
| 生气 / 专注 / angry / focused | 黛蓝 `official.mist` | 远山黛 `wp.mist` |
| 开心 / 高兴 / happy | 落霞 `official.aurora` | 落霞孤鹜 `wp.afterglow` |
| 平静 / calm | 青莲 `official.lavender` | 青莲月雾 `wp.lavender` |
| 庆祝 / 节庆 / festive | 朱砂 `official.cinnabar` | 江花日出 `wp.cinnabar` |
| 清晨 / 早上 / morning | 草色 `official.mint` | 草色烟光 `wp.mint` |

- `vft care <情绪词> [--lock 分钟]`：匹配情绪（中英文关键词最长匹配）→ `applyPackById` + `patchState({ wallpaperId })` → 返回 `{ emotion, label, message, theme, wallpaper, state }`；默认锁定 90 分钟，历史 `trigger=care:<emotion>`。`vft care --list` 列出对照表。
- 内置技能 `dsh-vyra-mood-care`（`skill/dsh-vyra-mood-care/SKILL.md`）：告诉 Agent 何时触发、四步流程（先接住情绪 → 用 `vft care` 换主题壁纸 → 复述换了什么 → 留一句不施压的话）、边界（不做诊断、不替代专业帮助、出现危险信号时给出求助建议）。
- 手动锁定：`care` 默认锁 90 分钟，避免刚安慰完就被自动规则换走。

## 自动切换规则

规则引擎在浏览器半侧每 20 秒对着 `state.json` 评估一次（`src/shared/rules.ts` 的 `decide()`，纯函数、按「槽位」幂等）：

1. **前提**：`auto.enabled` 为真、当前时间不在 `lockUntil` 锁定窗口内。
2. **槽位** `slotKey` 只由已启用的触发源拼成，例如 `mcalm|tmorning|swinter|i28801234`；槽位没变就不再动作。没有启用任何触发源 → `none`，不换。
3. **候选池**：只取心情 ∩ 时段 ∩ 季节全部命中的包；交集为空退回并集；再空就全池。然后剔除「避开最近 N 套」（`avoidRecent`，默认 3，最近历史里出现过的）与当前正在用的那套；剔除后为空则忽略剔除。
4. **选取**：`hashSeed(slotKey + 候选 id) → mulberry32` 做种子随机——同一槽位结果稳定、可复现，跨槽位轮换。
5. **触发源优先级**：`mood > time > season`，只有 `interval` 单独启用时触发标签才是 `interval`；历史里记成 `trigger:reason`，如 `time:time=day`、`mood:mood=festive,time=morning`。
6. **手动 / Agent 切换**（`vft apply`、`vft care` 或点 UI）会写 `lockUntil = now + lockMinutes`（默认 60 / care 90，`--lock 0` 取消锁定），并把 `lastSlotKey` 对齐到当前槽位，所以刚手动换完不会被下一拍自动覆盖。
7. **`mood:<m>`** 除了按心情选一套，还会把 `auto.mood` 持久化为 `m`，之后自动换肤都按这个心情走；要忽略心情维度，在设置里选「不限」，或执行 `vft auto mood none`。

周期触发只接受 `5 / 15 / 30 / 60 / 120` 分钟（绝对时间槽，`floor(now / interval)`）。历史最多保留 50 条（`state.history`）。

## CLI（`vft`）与 Agent

```text
vft list [--json]                        列出可用与已安装的主题
vft current [--json]                     当前主题与自动切换状态
vft apply <id|mood:calm> [--lock 分钟]     切换主题（默认锁定 60 分钟）
vft install <id>                         从官方市场安装 / 更新主题包
vft uninstall <id>                       卸载已安装的主题包（内置包不可卸载）
vft wallpaper list                       列出壁纸（内置 / 市场已下载 / 我的上传）
vft wallpaper apply <id|auto|off>        切换壁纸；auto=跟随当前主题推荐，off=关闭壁纸
vft wallpaper install <market-id>        从壁纸市场下载并应用一张壁纸
vft wallpaper upload <文件路径>           上传本地图片或视频作为壁纸并应用
vft wallpaper remove <id>                删除已上传/已下载的壁纸（内置壁纸不可删）
vft wallpaper opacity <0-100>            设置壁纸透明度（数值越大壁纸越清晰，0 只剩当前主题底色）
vft care <情绪词> [--lock 分钟]           情绪关怀：按情绪自动换一套主题 + 壁纸，并给出一句安慰（默认锁定 90 分钟）
vft care --list                          查看支持的情绪与对应的主题壁纸
vft auto [status|on|off|mood <m>|interval <min>|triggers a,b]
vft market [--refresh]                   查看官方市场索引（主题 + 壁纸）
vft --json                               以上命令均可加，输出机器可读 JSON
```

- CLI 与宿主读写同一份 `state.json` / 壁纸资产目录：不需要发现 HTTP 端口、不需要 token；界面每 2 秒轮询一次，CLI 改完通常 0.5–2 秒内生效。
- 退出码：成功 0，参数 / 状态错误 1（`stderr` 带错误码与原因）。
- 数据目录：`<DSH_HOME>/dsh-vyra-free-theme/`（Web profile）；`$DSH_HOME/profiles/desktop` 下运行时用 `<DSH_HOME>/vyra-free-theme-desktop/`（Desktop profile）。`DSH_HOME` 默认 `~/.dsh`。
- Agent 侧说明见 [skill/SKILL.md](./skill/SKILL.md) 与 [skill/dsh-vyra-mood-care/SKILL.md](./skill/dsh-vyra-mood-care/SKILL.md)。

## 官方主题壁纸市场

市场是**纯静态、官方自托管**的：

```text
docs/vyra-theme-market/                 ← GitHub Pages 根（docs/）下的子目录
├── index.json                          schemaVersion 2；generatedAt；packs[15]；wallpapers[9]；可选 revoked
├── packs/
│   └── official.<name>-1.1.0.vyratheme 确定性 zip（固定时间戳）
└── wallpapers/
    ├── <name>.jpg / <name>.mp4 / <name>.webp
    └── thumbs/<name>.jpg               320×200 缩略图（市场列表与角标用）
```

- 索引地址：默认走国内镜像 `https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json`（代理 raw，国内可直连且不缓存旧索引）；失败依次回落 `fastly.jsdelivr.net` → `cdn.jsdelivr.net` → `gcore.jsdelivr.net` → GitHub Pages（`lanxiake.github.io/dsh-vyra-plugins`）→ `raw.githubusercontent.com`（见 `src/shared/market.ts`），再回落本地缓存 `market-cache.json`。`state.marketUrl` 可覆盖默认索引（指向任意静态镜像，真实设备验证时可指向本地 HTTP 服务）。
- entry 的 `url` 是相对路径，相对索引地址解析；`baseUrl` 可覆盖。
- 主题包下载后校验 `sha256` 与 `size`，再走白名单安装器；壁纸同样校验 `sha256`（`index.wallpapers[].sha256`），存 `<dataDir>/wallpapers/<id>/`。
- 设置页市场失败时只显示一句中文提示（网络受限，或索引还没发布），不暴露候选 URL 与 `fetch` 原始错误；有缓存时提示「刷新失败，正在使用上次获取的市场索引」。
- 重新生成：`npm run build:market`（= `node scripts/build-market.mjs`，可加 `--out <dir>`）。产物无变化时 `generatedAt` 保持不变，重跑是 no-op。

### 主题包格式（`.vyratheme`）

zip 内只允许这些条目（其余一律拒绝）：`pack.json`（必填，≤64 KB）、`LICENSE`、`CREDITS.md`、`thumb.webp|png|jpg`、`wallpapers/<name>.webp|png|jpg|mp4|webm`（≤20 MB/条，整包 ≤40 MB，最多 64 条）。

`pack.json` 关键字段（完整定义见 `src/shared/types.ts` 与 `src/shared/schema.ts`）：

| 字段 | 说明 |
|---|---|
| `schemaVersion` | 必须为 `1` |
| `id` | `namespace.name`，小写；官方包统一 `official.*` |
| `name` / `nameEn` / `glyph` / `poem` / `description` | 中文名、英文名、单字字形、一句诗、一句描述 |
| `version` | 语义化版本；同一 `id` 只保留一个版本目录 `packs/<id>@<version>/` |
| `kind` | 固定 `theme` |
| `defaultWallpaper` | 可选，推荐壁纸 id（须为已知 `WallpaperMeta` id，如 `wp.cinnabar`） |
| `license` / `author{name,url}` / `minApp` | 元信息 |
| `tags{mood[],time[],season[]}` | 自动切换依据，取值见词表 |
| `tokens{accentL,accentD,morandi,bgL,bgD,txL,txD,sfL,sfD,sf2L,sf2D,motionL[3],motionD[3]}` | `oklch(...)` / RGB 三元组等纯数据；禁止 `; { } < >`，注入 CSS 时整体转义 |
| `wallpaper{light?,dark?}` | 旧式包内壁纸声明，保留兼容：`{ type: 'gradient', value }` 或 `{ type: 'image'\|'video', file, credit?, license? }`（0.4 起官方包不再携带壁纸文件，改用 `defaultWallpaper` + 壁纸库） |
| `changelog` | 可选，≤400 字 |

安装校验（`src/host/store.ts` `installPackBuffer`，失败不影响已装内容）：

1. 整包 ≤16 MB；如 index 提供 `sha256` 则必须一致；
2. zip 解析在硬上限内（拒绝 ZIP64、重复条目、`..` / 绝对路径 / 反斜杠 / 非法字符、解压后超限）；
3. 条目白名单 + `pack.json` schema 校验 + 壁纸引用文件存在性 / 扩展名校验；
4. 内置包 id 拒绝重新安装（`builtin`）；
5. 写入 `packs/.staging-*` 后原子换入 `packs/<id>@<version>/`，旧的其它版本目录随后清理，`state.installed[id]=version`。

## 数据、HTTP 面与安全

数据目录里的文件：

| 文件 | 说明 |
|---|---|
| `state.json`（+ `state.json.bak`） | 唯一真相（schemaVersion 3）：`active`、`themeMode`、`wallpaperEnabled`、`wallpaperId`（`null` 跟随主题）、`wallpaperOpacity`（0–100，默认 80）、`auto{enabled,mood,triggers,intervalMinutes,avoidRecent}`、`lockUntil`、`lastSlotKey`、`history[≤50]`、`installed`、`installedWallpapers`、可选 `marketUrl`。临时文件 + rename 原子写，写前备份上一版；JSON 损坏或 `active` 不可用时自动回退 `.bak` → 默认值；v1 → v2 迁移自动开启壁纸，v2 → v3 丢弃旧 `wallpaperDim` 并设 `wallpaperOpacity=80` |
| `packs/<id>@<version>/` | 已安装的非内置主题包 |
| `wallpapers/<id>/wallpaper.<ext>` + `thumb.<ext>` | 已下载的市场壁纸 |
| `uploads/<id>.<ext>` | 用户上传的壁纸 / 视频 |
| `wallpapers.json` | 壁纸库索引（市场下载与用户上传的 `WallpaperMeta`） |
| `market-cache.json` | 最近一次成功拉取的市场索引（schemaVersion 2） |
| `bin/vft`、`bin/vft.cmd` | 由插件生成的 CLI 启动垫片 |

宿主端点（`ctx.webServer.register({ kind: 'exact' })`，全部同源守卫，非可信请求一律 403）：

| 方法与路径 | 作用 |
|---|---|
| `GET /api/vyra-theme/state` | `{ ok, state, packs, official, defaultPack, wallpapers, marketWallpapers, marketUrl, appVersion }` |
| `POST /api/vyra-theme/state` | 白名单 patch：`themeMode`、`wallpaperEnabled`、`wallpaperId`（`null` 跟随主题；未知 id → 400 `not-installed`）、`wallpaperOpacity`、`auto.*`、`marketUrl`（`null` 清除）；设置 `wallpaperId` 自动开启壁纸 |
| `POST /api/vyra-theme/apply` | `{ spec: '<id>' \| 'mood:<m>', lockMinutes?, trigger?, seed?, setState? }` |
| `POST /api/vyra-theme/tick` | 提交一次自动切换结果 `{ from, to, slotKey, trigger, reason }`（`to` 必须是已知包） |
| `POST /api/vyra-theme/install` / `uninstall` | 从市场安装 / 卸载主题包 `{ id }` |
| `POST /api/vyra-theme/wp-install` / `wp-remove` | 从市场下载并应用壁纸 / 删除已下载或已上传的壁纸 `{ id }` |
| `POST /api/vyra-theme/upload` | 原始二进制 body 上传壁纸（按 `content-type` 与魔数校验，限 24 MB 图 / 64 MB 视频），立即应用 |
| `GET /api/vyra-theme/market[?refresh=1]` | 市场索引（失败回落缓存；再失败 `{ ok:false, error }`） |
| `GET /api/vyra-theme/asset?id=&version=&file=` | 壁纸 / 缩略图资源：内置 `wp.*` 走 `assets/wallpapers/`、已下载 `market.*` 走 `<dataDir>/wallpapers/<id>/`、上传 `upload.*` 走 `<dataDir>/uploads/`；路径净化 + 只允许 `meta.file` / `meta.thumb` + `nosniff` + `private, max-age=300` |

同源守卫：`Host` 为 loopback 时必须来自 loopback 对端（防 DNS rebinding）；非 loopback `Host` 必须在 `webStartup/webRuntime.trustedHosts` 里；`sec-fetch-site: cross-site` 拒绝；带 `Origin` 时必须与 `Host` 一致。宿主若暴露 `connection.requestRejection` 钩子，本插件先服从它（钩子抛错 → fail closed）。

## 开发

```sh
cd plugins/vyra-free-theme
npm run build         # esbuild → lib/client.js (IIFE, ≤120 KB 硬预算) + lib/index.js + lib/cli.mjs
npm run build:market  # 生成 docs/vyra-theme-market/（index.json schemaVersion 2 + 15 个 .vyratheme + 9 条壁纸）
npm test              # node --import tsx --test tests/*.test.mjs（89 例）
npm run smoke         # 无头 Chromium 端到端冒烟（真宿主路由 + 真 bundle + 真市场，56 项检查）
npm run check         # build + node --check 三个产物 + npm test
```

| 测试文件 | 覆盖 |
|---|---|
| `tests/packs.test.mjs` | 15 套包完整性、内置/市场划分、对比度、标签覆盖、`defaultWallpaper`、宿主 token 覆盖键（壁纸模式 base 透明 / 侧栏 20% / layer-1 84% / layer-2 不透明） |
| `tests/rules.test.mjs` | 时段/季节/周期槽位、`currentSlotKey`、`decide()` 的交集→并集→全池、`avoidRecent`、确定性、`pickByMood` |
| `tests/state.test.mjs` | 默认状态、v0/v1 → v3 迁移（自动开启壁纸）、v2 → v3 迁移（丢弃 `wallpaperDim`、`wallpaperOpacity=80`）、`wallpaperId` / `wallpaperOpacity` 边界、历史截断、安装/卸载回落 |
| `tests/zip.test.mjs` | CRC32、确定性 zip、路径/重复/数量/大小上限、篡改检测 |
| `tests/store.test.mjs` | 状态原子写与 .bak 恢复、安装校验各失败分支、版本替换、资源解析（包内 / 市场 / 上传）、上传壁纸、市场壁纸安装与删除、卸载回落、`applyPackById` / `commitAuto` / `patchState` |
| `tests/market.test.mjs` | 索引校验（v2 + wallpapers）、`entryStatus`/`mergeMarket`/`mergeWallpaperMarket`、镜像回落与缓存 TTL、下载 sha256 校验、撤回、内置包拒绝 |
| `tests/market-artifacts.test.mjs` | `docs/vyra-theme-market` 产物逐条校验（15 主题包 + 9 条壁纸与其缩略图）并走真实安装器安装 |
| `tests/cli.test.mjs` | `vft` 全部子命令（含 `care` / `wallpaper`）、JSON 输出、错误退出码 |
| `tests/host-routes.test.mjs` | 同源守卫矩阵、10 条路由、官方 rejection 钩子、上传 / 资产 / 删除路由、skill+子技能+shim 安装、`apply()` 接线 |

`scripts/smoke-client.mjs` 在一个页面里同时装好三半：`mountRoutes()` 起真宿主路由、`lib/client.js` 走 `__ModuleLoader__.load` 契约加载、`state.marketUrl` 指向本地 `docs/vyra-theme-market`；然后在 Chromium 里真点设置页三标签和切换器，覆盖加载、CSS 注块、内置壁纸、宿主 token（透明 base / 20% 侧栏 / 84% layer-1 / 不透明 layer-2）、点击换肤与壁纸联动、透明度滑杆与实时预览、外观模式（设置页与切换器面板调用宿主 `setTheme` 并同步外部 `theme/change`）、开关、上传 JPG / 删除、市场主题与壁纸安装 / 应用 / 卸载、自动规则 UI、情绪关怀说明卡、`vft care` → 界面 2 秒内同步、零控制台错误、组件卸载。需要本机有 Playwright Chromium（`%LOCALAPPDATA%/ms-playwright` 或 `npx playwright-core install chromium`）。

依赖：运行时 **零依赖**；开发期仅 `esbuild` 与 `playwright-core`。

## 设计边界（为什么是现在这个样子）

- **一个产品定位**：主题 + 壁纸 + 换肤 + 壁纸市场 + 情绪关怀；其它一概砍掉，宁缺毋滥。
- **主题是数据不是代码**：`pack.json` 可校验、可签名（sha256）、可撤回、可静态分发；页面只认 `body[data-vyra-pack]` 一个属性。
- **壁纸是一等公民**：内置（离线）/ 市场（校验）/ 上传（本地）统一 `WallpaperMeta`，主题只是声明「推荐哪张壁纸」。
- **只用官方扩展点**：`slots.register`、`theme.overrideTokens`、`theme/change` 事件、`webServer.register`；不做 DOM 注入式补丁，不在宿主里自绘仿 DSH 界面。
- **官方自托管市场**：只收自有 / AI 生成 / MIT / CC0 素材；不打包 Pexels、Unsplash、Pixabay、Coverr、Mixkit、Wallhaven、Bing 等受限素材（原因见调研稿 §5）。
- **界面全中文**：`src/client/lang.ts` 恒返回中文；需要国际化时再引入语言包，不在 UI 里混英文。
- **离线可用**：拿不到宿主时，客户端退到 `localStorage` + 8 套内置包 + 14 张内置壁纸，换肤照常。

## 版本与迁移

- **0.4.3**：内置 6 张治愈系画作壁纸（云栖茶山 / 海风灯塔 / 春溪樱雪 / 星野萤火 / 秋日稻浪 / 雪屋暖灯，1600×1000 + 缩略图，不绑定固定主题），`vft care` 中疲惫 → 秋日稻浪、开心 → 海风灯塔、平静 → 星野萤火、孤独 → 雪屋暖灯；修复「外观：跟随系统 / 浅色 / 深色」不生效（接入 `ctx.theme.setTheme()` 并双向同步宿主 `theme/change`）；会话页头 Vyra 切换器面板新增同一组外观三段开关；smoke 56 项。
- **0.4.2**：设置等对话框窗口（`[role="dialog"]`）在壁纸开启时直接以当前壁纸图片为背景（`--vyra-dialog-image-light/dark` + `body.vyra-wp-on [role="dialog"]` CSS 覆写，主题色玻璃渐变随 `wallpaperOpacity` 联动）；会话页头 Vyra 切换器面板新增「壁纸透明度」滑杆（0–100%，实时预览、松手落盘）；smoke 补弹窗壁纸变量/规则与切换器滑杆用例（47 项）。
- **0.4.1**：真机修复壁纸被多层半透明壳层盖住（`--dsw-alias-bg-base` 透明、sidebar 20%、layer-1 84%、layer-2 不透明）；`state.json` v2 → v3 迁移（`wallpaperDim` → `wallpaperOpacity`，默认 80），设置页与 CLI 改为「壁纸透明度」滑杆 / `vft wallpaper opacity <0-100>`；壁纸市场默认候选改为国内镜像优先（ghproxy.net → fastly / cdn / gcore.jsdelivr → Pages → raw.githubusercontent）。详细变更见 [CHANGELOG.md](./CHANGELOG.md)。
- **0.4.0**：`state.json` v1 → v2 读时自动迁移（`wallpaperEnabled` 置为 `true`、`wallpaperId=null`、`wallpaperDim=24`、`installedWallpapers={}`）；15 套主题包 1.1.0；市场 `index.json` 升到 schemaVersion 2（旧版只读 `packs` 仍兼容）。详细变更见 [CHANGELOG.md](./CHANGELOG.md)，第三方归属见 [NOTICE.md](./NOTICE.md)。
- **0.3.0**：相对 0.2.0 是破坏性重写，旧 `theme.json` / `themes/` / 个人图库 / 生图 / 代码壁纸不再读取。

## 许可

[MIT](./LICENSE) © 2026 Vyra。官方 15 套配色迁移自 dsh-bloom-theme（MIT，Copyright (c) webkubor）；14 张内置壁纸与市场壁纸为 Vyra 画室原创 AI 绘作（CC0-1.0）；自动换肤的状态机与双图层壁纸做法分别参考了 dsh-skin-rotation 与 dsh-wallpaper-rotation 的思路（详见 NOTICE.md）。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>