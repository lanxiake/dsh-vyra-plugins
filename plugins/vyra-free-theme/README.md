# dsh-vyra-free-theme — Vyra 主题壁纸商店

[![License](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.1-2563eb)](#安装)
[![Status](https://img.shields.io/badge/status-market%20%C2%B7%20v0.4.12-2ea44f)](#安装)
[![Version](https://img.shields.io/badge/version-0.4.12-informational)](./package.json)

为 DeepSeek Harness 提供 **精选主题 + 壁纸 + 壁纸市场 + 自动换肤 + 情绪关怀**：4 套带专属交互设计的 OKLCH 主题（天青 / 青莲 / 琥珀 / 朱砂），外加「官方原版」一键回到 DSH 原生外观与「跟随壁纸」按当前壁纸实时取色；21 张随包内置壁纸（10 组现代唯美背景静图 + 10 组霓虹点亮终帧 + 默认「雨夜窗台 · 动态」）离线可用，另外 19 段官方动态视频（9 段背景 5.1 秒循环 + 10 段霓虹 6.6 秒动态，约 104 MB）放在壁纸市场里**点击下载**，不随插件包分发（安装包 11.3 MB）；另有旧版壁纸市场（7 图 + 2 段循环视频）与用户上传；可以让规则按 **心情 / 时段 / 季节 / 周期** 自动换，也可以在对话里察觉你的情绪后**自动**换一套主题壁纸并在页面顶部弹出关怀提示，或者让 Agent 用 `vft care <情绪>` 主动换肤并安慰你。

> 0.4.8 为安装包瘦身：随包只保留 20 张背景/霓虹静态图 + 默认动态「雨夜窗台 · 动态」`wp.rain-window-video`（共 21 张）；其余 19 段动态视频以 `market.<key>-video`（`official: true`）发布到 `docs/vyra-theme-market`，在设置 › 主题与壁纸 › 壁纸 ›「官方动态壁纸」区点击「下载并应用」后才保存到本机。0.4.7 引入的 aurora-dream 壁纸库、4 套精选主题配对与情绪关怀映射保持不变（清晨改用随包静态图 `wp.star-whale`）。

## 功能截图

![Vyra 主题壁纸商店功能截图 1](./assets/screenshots/01-switcher-wallpapers.jpg)
![Vyra 主题壁纸商店功能截图 2](./assets/screenshots/02-switcher-wallpapers-preview.jpg)
![Vyra 主题壁纸商店功能截图 3](./assets/screenshots/03-mood-care-toast.jpg)
![Vyra 主题壁纸商店功能截图 4](./assets/screenshots/04-settings-wallpaper.jpg)
![Vyra 主题壁纸商店功能截图 5](./assets/screenshots/05-home-video-wallpaper.jpg)

## 它做什么 / 不做什么

| 做 | 不做 |
|---|---|
| 4 套精选主题（天青 / 青莲 / 琥珀 / 朱砂）+ 官方原版 + 跟随壁纸取色，零运行时依赖 | 不做 `theme.json` / 用户自定义配色编辑器，也不再把主题市场堆进设置页 |
| 壁纸实体三种来源：21 张随包内置（离线，20 张图 + 默认 1 段视频）/ 28 条市场（9 条旧市场 + 19 段官方动态视频按需点击下载）/ 用户上传 JPG·PNG·WebP·MP4·WebM | 不在线生图、不接 ComfyUI |
| 壁纸市场：静态 `index.json`（schemaVersion 2）+ sha256 校验，下载即用、可删；大视频不随包分发 | 不做第三方市场、不做付费 / 账号体系 |
| 自动换肤：心情 / 时段 / 季节 / 周期，含避开最近、手动锁定、历史 | 不打包 Pexels / Unsplash / Pixabay 等受限图库素材 |
| 情绪关怀：宿主对真实用户情绪消息**自动**换肤 + 顶部 toast 提示（30 分钟内同情绪不重复、可关闭、官方原版不打扰），也支持 `vft care <情绪词>` + 内置技能 `dsh-vyra-mood-care`（10 种情绪 → 主题 + 壁纸 + 安慰话） | 不替代专业心理支持；技能里写明边界与危机热线提示 |
| 全中文界面（0.4 起菜单、提示、按钮全部中文，不再切英文） | 不修改 DSH 自身代码，只走官方 `slots` / `theme.overrideTokens` / `webServer` 扩展点 |
| Agent 通过 `vft` CLI + `skill/SKILL.md` + `skill/dsh-vyra-mood-care/SKILL.md` 驱动 | 不要求浏览器开着：CLI 改 `state.json`，界面 2 秒内自动跟上 |

## 安装

当前版本 **v0.4.12**（开机动画最先播放且只接受视频；选中开机视频立刻预览；心情 / 自动换肤会在匹配的壁纸场景间轮换，同场景优先动态视频）已重新收录到 Veyra 插件市场（分类「界面外观」），在 DSH 插件市场里搜索「Vyra 主题壁纸商店」即可一键安装 / 更新；也可以从本仓库源码挂载：

```sh
# 在 dsh-vyra-plugins 仓库根目录执行
dsh plugin --profile web add ./plugins/vyra-free-theme
# DSH Desktop
dsh plugin --profile desktop add ./plugins/vyra-free-theme
```

插件市场清单收录在 `scripts/market-manifest.ts`，生成的索引发布到 `docs/index.json`（国内 GitCode / AtomGit 镜像）与 `docs/index-github.json`（GitHub）；安装源固定到对应版本提交，升级时在市场详情页点更新即可。

仓库随附构建产物 `lib/`（`client.js` / `index.js` / `cli.mjs`）；改过 `src/` 后先执行 `npm install && npm run build`。安装后重启 DSH 并刷新页面。

**要求**：`dsh.engines.dsh >= 0.2.2-rc.1`；peer 依赖 `@deepseek-ai/cordis >= 4.0.2`、`@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-client-ui-conversation`。

首次加载时插件会顺手做三件幂等小事（只读 `DSH_HOME` 时静默跳过）：

- 把 `skill/SKILL.md` 复制到 `<DSH_HOME>/skills/dsh-vyra-free-theme/SKILL.md`，Agent 读它就知道怎么用 `vft`；
- 把 `skill/dsh-vyra-mood-care/SKILL.md` 复制到 `<DSH_HOME>/skills/dsh-vyra-mood-care/SKILL.md`，Agent 在用户倾诉心情时按它走情绪关怀流程；
- 在 `<DSH_HOME>/dsh-vyra-free-theme/bin/` 写入 `vft` / `vft.cmd` 启动垫片。

## 界面入口（全中文）

| 位置 | 能做什么 |
|---|---|
| **设置 › 主题与壁纸**（`settings.section` 槽位），四个标签 | **主题**：当前主题卡（字形 / 诗句 / 心情标签 / 推荐壁纸缩略图）、外观模式（跟随系统 / 浅色 / 深色，经 `ctx.theme.setTheme()` 真正切换 DSH 客户端浅深色）、主题模式 2 张（官方原版 / 跟随壁纸，跟随壁纸会显示当前取色与色相）、4 张带推荐壁纸缩略图的精选主题瓦片（每套有专属按钮 / 菜单 / 标签页 / 弹窗交互设计）；不再展示主题市场。<br>**壁纸**：当前壁纸卡、**壁纸接管开关**（关闭后不建壁纸层、不接管弹窗背景与界面透明底色，把壁纸让给其他插件）、壁纸开关、跟随主题、壁纸透明度滑杆（0–100%，默认 80%）、上传壁纸（选择图片或视频…）、筛选（全部 / 内置壁纸 21 / 动态视频 19 / 我的上传 / 壁纸市场 9）、21 张随包内置壁纸（含默认动态「雨夜窗台 · 动态」）、**官方动态壁纸** 区（19 段大视频，点击「下载并应用」后保存到本机）、我的上传、旧版壁纸市场（下载并应用 / 应用 / 删除）<br>**开机动画**（v0.4.9，0.4.11 起只接受视频）：当前动画卡、「开机动画 已开启/已关闭」「播放次数 1–5 次」「可跳过 可跳过/不可跳过」；「可选动画」网格只列本机视频（默认 `wp.rain-window-video` + 已下载动态 + 上传视频），静图不会出现；「官方动态壁纸 · 点击下载选择」列出未下载的官方动态视频，点选即下载并设为开机动画。插件加载时最先全屏播放（可跳过，`sessionStorage` 防重播）；设置里点选一段视频会马上预览一次。播放中 `#root` 标记 `aria-hidden`。<br>**自动切换**：开关、心情、触发源、周期、避开最近、历史、**情绪关怀开关与说明卡**（`moodCareEnabled`，默认开启）<br>
| **会话页头 · Vyra 切换器**（`conversation.session.header.utilities` 槽位） | 一个带当前壁纸缩略图的胶囊；点开是 4 套精选主题的 4 宫格（每格带壁纸缩略图），一键切换；下方新增**「壁纸」快捷区**（21 张随包内置壁纸缩略图横向滚动、点选即换、面板保持打开可连续点击、当前生效高亮、视频壁纸带 ▶ 徽标，右上角「跟随主题」按钮；19 段需下载的官方动态视频列在设置页壁纸标签里，不塞进快捷条）；再往下依次是「模式」行（官方原版 / 跟随壁纸）、「壁纸透明度」滑杆（0–100%，实时预览、松手写入）与「外观」三段开关（跟随系统 / 浅色 / 深色），不用进设置就能快速换壁纸、改模式、透明度与浅深色 |
| `vft` 命令（Agent / 终端） | 见下表 |

> 以下真机截图记录的是 v0.4.5–v0.4.2 迭代时的旧壁纸库（当时为 15 张），仅作界面与交互参考；当前 0.4.8 壁纸库为 21 张随包内置 + 19 段官方动态视频按需下载。

0.4.5 真机截图：[快捷切换器壁纸缩略图条（15 张内置）](./docs/screenshots/v0.4.5/01-switcher-wallpapers.png) · [点选快速切换「云栖茶山」（面板保持打开）](./docs/screenshots/v0.4.5/02-switcher-wp-tea.png) · [真实发送「今天好累」自动换肤 + 顶部关怀 toast](./docs/screenshots/v0.4.5/03-chat-care-toast.png) · [设置 › 自动切换里的情绪关怀开关](./docs/screenshots/v0.4.5/04-settings-auto-care.png)

0.4.4 真机截图：[少女视频壁纸主界面](./docs/screenshots/v0.4.4/01-home-girl-video.png) · [设置 › 主题（浅色）](./docs/screenshots/v0.4.4/02-settings-theme-light.png) · [壁纸页（15 张内置，默认茶山少女视频）](./docs/screenshots/v0.4.4/03-wallpaper-tab.png) · [跟随壁纸（取色琥珀 H76°）](./docs/screenshots/v0.4.4/04-auto-follow.png) · [设置 › 主题（深色）](./docs/screenshots/v0.4.4/05-settings-dark.png) · [官方原版模式](./docs/screenshots/v0.4.4/06-official-native.png) · [取消勾选视频壁纸](./docs/screenshots/v0.4.4/07-wallpaper-unchecked.png) · [顶部切换器面板（4 主题 + 2 模式 + 透明度 + 外观）](./docs/screenshots/v0.4.4/08-switcher-panel.png)

0.4.3 真机截图：[深色模式下的主题设置](./docs/screenshots/v0.4.3/01-settings-dark.png) · [切到浅色模式](./docs/screenshots/v0.4.3/02-settings-light.png) · [顶部切换器（深色）](./docs/screenshots/v0.4.3/03-switcher-dark.png) · [顶部切换器（浅色）](./docs/screenshots/v0.4.3/04-switcher-light.png) · [壁纸页治愈系](./docs/screenshots/v0.4.3/05-wallpaper-healing.png) · [秋日稻浪弹窗背景](./docs/screenshots/v0.4.3/06-healing-home-light.png)

0.4.2 真机截图：[设置弹窗铺上青莲壁纸](./docs/screenshots/v0.4.2/01-settings-wallpaper-bg.png) · [设置弹窗（天青烟雨）](./docs/screenshots/v0.4.2/02-settings-ripple.png) · [顶部切换器里的壁纸透明度滑杆](./docs/screenshots/v0.4.2/03-switcher-opacity.png) · [透明度 0%](./docs/screenshots/v0.4.2/04-opacity-0.png)

0.4.1 真机截图：[壁纸透出的主界面](./docs/screenshots/v0.4.1/01-home-wallpaper.png) · [壁纸透明度滑杆](./docs/screenshots/v0.4.1/02-wallpaper-opacity.png) · [100% 清晰](./docs/screenshots/v0.4.1/03-opacity-100.png) · [40% 淡入主题色](./docs/screenshots/v0.4.1/04-opacity-40.png)

## 主题（4 套精选 + 2 种模式）

配色迁移自 [dsh-bloom-theme](https://github.com/webkubor/dsh-bloom-theme) 的 OKLCH 色板（MIT）。`accent / bg` 对比度 30 例全部 ≥ 4.5:1，正文 `tx / bg / surface` 全部 ≥ 7:1（`tests/packs.test.mjs` 硬断言）。0.4 起每套包可声明 `defaultWallpaper`，换主题时若壁纸设为「跟随主题」会一并换成推荐壁纸。0.4.4 起**内置主题只保留 4 套**，且每套除了配色还有一整套按钮 / 菜单 / 标签页 / 弹窗交互皮肤（`src/shared/interactions.ts`）：

| 包 id | 名称 | 字形 / 诗句 | 推荐壁纸 | 交互皮肤（按钮圆角 / 弹窗圆角 / 特点） |
|---|---|---|---|---|
| `official.ripple`（默认） | 天青 Ripple | 天 · 雨过天青云破处 | `wp.deepsea-library` 深海书房 | 10px / 20px · 清透流动：轻抬、青色光晕、左缘指示条、2px 标签下划线 |
| `official.lavender` | 青莲 Lavender | 莲 · 清水出芙蓉 | `wp.moonlit-rooftop` 月夜天台 | 14px / 24px · 月雾柔光：大圆角、柔和上浮、无硬边描边、3px 焦点外扩 |
| `official.amber` | 琥珀 Amber | 琥 · 玉碗盛来琥珀光 | `wp.autumn-glasshouse` 秋日暖房 | 8px / 16px · 温润纸感：小圆角、暖色描边、3px 标签条、渐变菜单高亮 |
| `official.cinnabar` | 朱砂 Cinnabar | 朱 · 日出江花红胜火 | `wp.seaside-train` 海边列车 | 6px / 12px · 朱印利落：硬朗小圆角、顶部 3px 强调条、按压回弹、左缘 3px 菜单指示条 |

两种特殊模式：

| 模式 id | 名称 | 行为 |
|---|---|---|
| `official.native` | 官方原版 DSH Native | 释放 `ctx.theme.overrideTokens()` 宿主令牌层、隐藏壁纸层与弹窗壁纸、只保留本地 `--vyra-*` 兜底，不染色也不覆写任何宿主控件样式；一键回到 DSH 最初的样子 |
| `auto.wallpaper` | 跟随壁纸 Wallpaper Synced | 按当前壁纸实时生成主题：先用壁纸 `preview` 双色立即出配色，再用图片像素 / 视频首帧（32×20 采样）细化；浅 / 深强调色对各自底色对比度 ≥ 4.5:1（`src/shared/palette.ts` 全色相自测）；换壁纸后 `--vyra-accent` 等实时变化，交互采用中性圆角（12px / 18px） |

- 心情词表：`calm 宁静`、`focus 专注`、`energetic 活力`、`warm 温暖`、`melancholy 忧郁`、`festive 节庆`；自动选包只在 4 套精选主题里选。
- 旧 15 套官方目录仍保留在 `OFFICIAL_PACKS` 与市场静态产物里做兼容（4 套自带 + 11 套旧目录），但客户端只下发 4 套精选主题，设置页不再出现主题市场；旧状态里的 `official.mist` 等旧内置 id 读时会回落到默认 `official.ripple`。

每套包在页面上等价于：`body[data-vyra-pack="<id>"]`（浅色）与 `body[data-ds-dark-theme][data-vyra-pack="<id>"]`（深色）两块规则，覆盖主色、底色、文字色、两层 surface 与 3 个 motion 色；同时通过 `theme.overrideTokens()` 把 4 个表面变量报给宿主。**壁纸开启时**壳层必须让路，否则 DSH 从 `body` → `frame` → `centerCol` → 对话根节点叠了多层同色底，哪怕每层 64% 不透明叠起来也会把壁纸压到几乎看不见：现在 `--dsw-alias-bg-base` 直接 `transparent`，`--dsw-specific-sidebar-fill`（Windows 标题栏 frame + 侧栏列）保留 20% 薄染做层次，`--dsw-alias-bg-layer-1`（卡片 / 菜单 / 输入区）保留 84% 玻璃感，`--dsw-alias-bg-layer-2` 仍保持不透明主题色（弹出菜单等）。插件主面板 `[data-global-panel]` 和右侧栏面板只铺一层 35% 的主题色薄纱，壁纸图案仍然可见；`[data-shell-overlay]` 浮层、对话框、菜单以及挂到 `body` 的弹层使用当前主题的不透明底色。**对话框窗口**（设置等 `[role="dialog"]`）在壁纸开启且为图片时由 `body.vyra-wp-on [role="dialog"]` 覆写背景：直接铺当前壁纸图片（`--vyra-dialog-image-light/dark`，`background-size:cover; background-position:center; background-attachment:fixed`），上面叠一层与壁纸同色系的玻璃渐变，透明度随 `wallpaperOpacity` 联动（默认 80% 时浅色 73% / 深色 79%），所以弹窗里也能看到壁纸、文字仍可读；调低壁纸透明度时弹窗背景同步变淡。壁纸关闭、视频壁纸或无壁纸时，对话框回到不透明主题色（动态取色仍保留 4 个宿主表面变量走主题色）。

## 壁纸

壁纸是独立实体（`WallpaperMeta`，`src/shared/wallpapers.ts`），三种来源共用一个目录：

| 来源 | id 前缀 | 位置 | 说明 |
|---|---|---|---|
| 内置 | `wp.*` | `assets/wallpapers/<key>.jpg` / 默认 `rain-window-video.mp4` + `thumbs/<key>.jpg`（随插件包） | 21 张 aurora-dream 原创插画：20 张背景/霓虹静态图 + 默认动态「雨夜窗台 · 动态」；4 张精选主题配对，离线可用，CC0-1.0 |
| 市场 | `market.*` | 下载到 `<dataDir>/wallpapers/<id>/wallpaper.<ext>` + `thumb.<ext>` | 9 条旧市场壁纸（7 图 + 2 段 12 s 循环视频）+ 19 段官方动态视频（id `market.<key>-video`，`official: true`，9 段背景 5.1s + 10 段霓虹 6.6s，约 104 MB），点击下载后 sha256 校验落盘 |
| 上传 | `upload.*` | `<dataDir>/uploads/<id>.<ext>` | 用户本地图片或视频，只存本机，可删除 |

- 壁纸层 `#vyra-theme-wallpaper`：双 buffer 交叉淡入；图片用 `background-image`，视频用 `<video autoplay muted loop playsinline>`，在 `prefers-reduced-motion` 或标签页隐藏时暂停。**默认视频壁纸「雨夜窗台 · 动态」**（`wp.rain-window-video`，1280×800 · 24fps · H.264 yuv420p · 5.08s / 122 帧 · 3.27 MB）基于最终选定的 A 版插画（托腮侧脸望向窗外雨夜）：**固定镜头、不推拉不晃动**，只保留雨丝、灯光与发丝的极细微循环动态，首尾无缝循环；配套静态图 `wp.rain-window`。其余 19 段动态在官方动态壁纸区点击下载；霓虹系列 10 段动态（`market.*-video`）为 1280×800 · 24fps · 6.58s / 158 帧，保留原始 AAC 音轨但壁纸播放静音循环。
- 点击壁纸卡片（内置 / 我的上传 / 市场已安装）统一走「勾选」开关：点当前生效的卡片会取消勾选（`wallpaperEnabled=false`，隐藏壁纸层与视频，并提示「已取消勾选壁纸：xxx」），再点一次重新应用；视频壁纸与图片壁纸同样生效。
- 外观模式：`state.themeMode`（`system` | `light` | `dark`）是插件侧偏好，真正的浅深色由 DSH 宿主决定。`applyActive()` / `setHostThemeService()` 里先比对 `ctx.theme.getTheme().preference`，不一致就调用 `ctx.theme.setTheme(mode)`，宿主随之切换 `body[data-ds-dark-theme]`、自身 token 与 `theme/change` 快照；`theme/change` 监听里如果发现用户在 DSH「通用设置 › 外观」改了偏好，会反向同步回 `state.themeMode` 并落盘（带短暂防抖标记，避免 2 秒 polling 旧状态把外观翻回去）。没有宿主（离线预览）时只存偏好、不动 DOM。
- 壁纸透明度：`state.wallpaperOpacity`（0–100，默认 80）驱动 buffer 的 `--vyra-wp-opacity` 与弹窗背景玻璃层的浓淡（浅色 `1 - 0.34k`、深色 `1 - 0.26k`，k = 透明度/100）；壁纸层自带当前主题底色（`--dsw-alias-bg-layer-2`），调低透明度是图片向主题底色渐隐（0% 只剩主题底色），不会露出空白画布。`.vyra-wp-scrim` 只叠一层很轻的底色薄雾（浅色 8% / 深色 45%），保证文字可读。设置页「壁纸」标签与会话页头切换器面板各有一个滑杆，拖动时实时预览（暂时关闭 buffer 过渡），松手后写入 `state.json`。
- 状态 `state.wallpaperId`：**全新安装默认 `wp.rain-window-video`（固定为内置「雨夜窗台 · 动态」视频壁纸）**；`null` = 跟随当前主题推荐壁纸；具体 id = 固定壁纸。v2 → v3 迁移与旧状态升级保持 `wallpaperId` 原值（`null` 仍跟随主题）。`wallpaperEnabled=false` 时整层隐藏，宿主表面变量回到不透明。`state.wallpaperTakeover=false`（设置 › 壁纸 › 壁纸接管 已关闭）时**不接管壁纸**：不建壁纸层、清弹窗背景变量、宿主表面回到不透明主题色，已选壁纸与透明度保留；点壁纸卡片 / 跟随主题 / 上传或下载壁纸会自动重新接管。
- 上传限制：JPG / PNG / WebP ≤ 24 MB，MP4 / WebM ≤ 64 MB；宿主按文件魔数校验，不信任扩展名；`GET /asset` 只服务 `meta.file` / `meta.thumb` 两个文件。

## 情绪关怀（`vft care` + 内置技能）

| 情绪词（中英皆可） | 主题 | 壁纸 |
|---|---|---|
| 难过 / 伤心 / sad | 天青 `official.ripple` | 雨夜窗台 `wp.rain-window`（本机有动态版时用 `wp.rain-window-video`） |
| 焦虑 / 紧张 / anxious | 天青 `official.ripple` | 墨竹云门 `wp.ink-bamboo` |
| 累 / 疲惫 / tired | 琥珀 `official.amber` | 秋日暖房 `wp.autumn-glasshouse` |
| 生气 / 烦躁 / angry | 青莲 `official.lavender` | 月夜天台 `wp.moonlit-rooftop` |
| 开心 / 高兴 / happy | 朱砂 `official.cinnabar` | 海边列车 `wp.seaside-train` |
| 平静 / calm | 青莲 `official.lavender` | 樱溪春晓 `wp.sakura-stream` |
| 孤独 / 想家 / lonely | 琥珀 `official.amber` | 雨夜咖啡屋 `wp.cyber-rain-cafe` |
| 庆祝 / 节庆 / festive | 朱砂 `official.cinnabar` | 东方星门 `wp.starlight-gate` |
| 专注 / focused | 天青 `official.ripple` | 深海书房 `wp.deepsea-library` |
| 清晨 / 早上 / morning | 天青 `official.ripple` | 星河鲸梦 `wp.star-whale`（随包静态图） |

- `vft care <情绪词> [--lock 分钟]`：匹配情绪（中英文关键词最长匹配）→ `applyCare`（先换主题，再按对照场景选壁纸；同场景已下载动态视频时优先视频，否则按心情标签从本机池挑选，含已打标签的上传）→ 返回 `{ emotion, label, message, theme, wallpaper, state }`；默认锁定 90 分钟，历史 `trigger=care:<emotion>`。
- **对话情绪自动关怀（0.4.5 新增，宿主侧）**：插件在 `ctx.on('session/event')` 监听真实用户消息（只认 `user/message` 且 `source.kind === 'user'`、`surfaceOp` 缺省或 `append`，过滤 runtime-context / skill-catalog / time-context 等系统消息）；`detectCareFromMessage()` 先做短句 / 技术消息守卫（2–120 字，含代码块、URL、文件路径、报错日志、API / 函数等关键词一律忽略），再按 `sad → anxious → tired → angry → happy → calm → lonely → festive → focused → morning` 顺序识别，所以「不开心」优先命中难过、「换个阳光一点的」命中开心。命中后调用与 `vft care` 相同的 `applyCare` 切主题 + 壁纸；同一情绪 30 分钟内不重复触发，不同情绪立即触发；`state.moodCareEnabled === false` 或当前处于「官方原版」`official.native` 时不打扰。
- **页面顶部关怀提示（toast）**：客户端在 `applyPayload` 中检测 `state.history` 新增的 `care:<emotion>` 条目（首次拉取只建基线不弹；历史封顶 50 条时靠最后一条 key 变化检测），生成固定浮层 `.vyra-care-toast`（role=status / aria-live，显示情绪图标 + 标签 + 安慰话 +「已自动切换：主题 + 壁纸」+ 关闭按钮，9 秒自动收起），不用刷新、不中断对话。
- **开关**：设置 › 主题与壁纸 › 自动切换 里的「情绪关怀」行（已开启 / 已关闭），写入 `state.moodCareEnabled`；默认开启，老状态缺省也视为开启（不升 schemaVersion）。
- 内置技能 `dsh-vyra-mood-care`（`skill/dsh-vyra-mood-care/SKILL.md`）：告诉 Agent 何时触发、先接住情绪 → 必要时用 `vft care` 换主题壁纸 → 告诉用户换了什么 → 留一句不施压的话、边界（不做诊断、不替代专业帮助、出现危险信号时给出求助建议）。自动关怀生效时 Agent 不必重复换肤，把重点放在共情回复。
- 手动锁定：`care` 默认锁 90 分钟，避免刚安慰完就被自动规则换走。

## 自动切换规则

规则引擎在浏览器半侧每 20 秒对着 `state.json` 评估一次（`src/shared/rules.ts` 的 `decide()`，纯函数、按「槽位」幂等）：

1. **前提**：`auto.enabled` 为真、当前时间不在 `lockUntil` 锁定窗口内。
2. **槽位** `slotKey` 只由已启用的触发源拼成，例如 `mcalm|tmorning|swinter|i28801234`；槽位没变就不再动作。没有启用任何触发源 → `none`，不换。
3. **候选池**：只取心情 ∩ 时段 ∩ 季节全部命中的包；交集为空退回并集；再空就全池。然后剔除「避开最近 N 套」（`avoidRecent`，默认 3，最近历史里出现过的）与当前正在用的那套；剔除后为空则忽略剔除。
4. **选取**：`hashSeed(slotKey + 候选 id) → mulberry32` 做种子随机——同一槽位结果稳定、可复现，跨槽位轮换。
5. **触发源优先级**：`mood > time > season`，只有 `interval` 单独启用时触发标签才是 `interval`；历史里记成 `trigger:reason`，如 `time:time=day`、`mood:mood=festive,time=morning`。
6. **手动 / Agent 切换**（`vft apply`、`vft care` 或点 UI）会写 `lockUntil = now + lockMinutes`（默认 60 / care 90，`--lock 0` 取消锁定），并把 `lastSlotKey` 对齐到当前槽位，所以刚手动换完不会被下一拍自动覆盖。
7. **`mood:<m>`** 除了按心情选一套，还会把 `auto.mood` 持久化为 `m`，并立刻换成心情匹配的壁纸（同场景优先视频）；之后自动换肤都按这个心情走。要忽略心情维度，在设置里选「不限」，或执行 `vft auto mood none`。自动规则按时段 / 季节换主题时，也会按当前主题心情重配壁纸，避免只换配色、画面还停在旧场景。

### 壁纸如何对应心情

- **官方壁纸**：每张必须带 `tags.mood / time / season`。静图 id 为 `wp.<key>` 或 `market.<key>`，动态版为 `wp.<key>-video` / `market.<key>-video`，共用场景键 `<key>`。新增官方壁纸时先写标签，再决定是否做动态版。
- **用户上传**：先按文件名关键词推断（海边 / 雨 / 夜 / 樱 / 秋 …），上传后再用画面主色补心情；设置 › 壁纸 › 我的上传 卡片上可手改心情。缺标签的旧素材会按名称自动补齐。
- **挑选顺序**：情绪关怀先落到对照场景（能升视频就升）→ 否则只在心情命中的本机壁纸里挑，命中后再优先动态视频，并用当前时段 / 季节打破平局。

周期触发只接受 `5 / 15 / 30 / 60 / 120` 分钟（绝对时间槽，`floor(now / interval)`）。历史最多保留 50 条（`state.history`）。

## CLI（`vft`）与 Agent

```text
vft list [--json]                        列出 4 套精选主题 + 2 种模式（官方原版 / 跟随壁纸）
vft current [--json]                     当前主题与自动切换状态
vft apply <id|mood:calm> [--lock 分钟]     切换主题 / 模式（默认锁定 60 分钟）
vft install <id>                         从官方市场安装 / 更新旧目录主题包（兼容）
vft uninstall <id>                       卸载已安装的旧目录主题包（4 套精选内置主题不可卸载）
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
├── index.json                          schemaVersion 2；generatedAt；packs[15]（4 built-in + 11 旧目录兼容）；wallpapers[28]（9 旧市场 + 19 官方动态视频）；可选 revoked
├── packs/
│   └── official.<name>-1.1.0.vyratheme 确定性 zip（固定时间戳）
└── wallpapers/
    ├── <name>.jpg / <name>.mp4 / <name>.webp
    └── thumbs/<name>.jpg               320×200 缩略图（市场列表与角标用）
```

- 索引地址：默认走国内镜像 `https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json`（代理 raw，国内可直连且不缓存旧索引）；失败依次回落 `fastly.jsdelivr.net` → `cdn.jsdelivr.net` → `gcore.jsdelivr.net` → GitHub Pages（`lanxiake.github.io/dsh-vyra-plugins`）→ `raw.githubusercontent.com`（见 `src/shared/market.ts`），再回落本地缓存 `market-cache.json`。`state.marketUrl` 可覆盖默认索引（指向任意静态镜像，真实设备验证时可指向本地 HTTP 服务）。
- entry 的 `url` 是相对路径，相对索引地址解析；`baseUrl` 可覆盖。
- 主题包下载后校验 `sha256` 与 `size`，再走白名单安装器；壁纸同样校验 `sha256`（`index.wallpapers[].sha256`），存 `<dataDir>/wallpapers/<id>/`。19 段官方动态视频标注 `official: true`，不随插件包分发，用户点击下载后才落盘；`vft market` 以 `[官方动态]` 标注并显示 MB 体积。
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
| `defaultWallpaper` | 可选，推荐壁纸 id（须为已知 `WallpaperMeta` id，如 `wp.seaside-train`） |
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
| `state.json`（+ `state.json.bak`） | 唯一真相（schemaVersion 3）：`active`、`themeMode`、`wallpaperEnabled`、`wallpaperTakeover`（默认 `true`，壁纸接管总开关：关闭后不建壁纸层、不接管弹窗背景与界面底色）、`wallpaperId`（`null` 跟随主题）、`wallpaperOpacity`（0–100，默认 80）、`moodCareEnabled`（默认 `true`，情绪自动关怀开关）、`auto{enabled,mood,triggers,intervalMinutes,avoidRecent}`、`lockUntil`、`lastSlotKey`、`history[≤50]`、`installed`、`installedWallpapers`、可选 `marketUrl`。临时文件 + rename 原子写，写前备份上一版；JSON 损坏或 `active` 不可用时自动回退 `.bak` → 默认值；v1 → v2 迁移自动开启壁纸，v2 → v3 丢弃旧 `wallpaperDim` 并设 `wallpaperOpacity=80` |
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
| `POST /api/vyra-theme/state` | 白名单 patch：`themeMode`、`wallpaperEnabled`、`wallpaperTakeover`（`false` = 不接管壁纸）、`wallpaperId`（`null` 跟随主题；未知 id → 400 `not-installed`）、`wallpaperOpacity`、`moodCareEnabled`、`auto.*`、`marketUrl`（`null` 清除）；设置 `wallpaperId` 自动开启壁纸与接管（同一次 patch 显式 `wallpaperTakeover:false` 可覆盖） |
| `POST /api/vyra-theme/apply` | `{ spec: '<id>' \| 'mood:<m>', lockMinutes?, trigger?, seed?, setState? }` |
| `POST /api/vyra-theme/tick` | 提交一次自动切换结果 `{ from, to, slotKey, trigger, reason }`（`to` 必须是已知包） |
| `POST /api/vyra-theme/install` / `uninstall` | 从市场安装 / 卸载主题包 `{ id }` |
| `POST /api/vyra-theme/wp-install` / `wp-remove` | 从市场下载并应用壁纸 / 删除已下载或已上传的壁纸 `{ id }` |
| `POST /api/vyra-theme/wp-tags` | 更新用户上传壁纸的心情 / 时段 / 季节标签 `{ id, tags }` |
| `POST /api/vyra-theme/upload` | 原始二进制 body 上传壁纸（按 `content-type` 与魔数校验，限 24 MB 图 / 64 MB 视频），立即应用 |
| `GET /api/vyra-theme/market[?refresh=1]` | 市场索引（失败回落缓存；再失败 `{ ok:false, error }`） |
| `GET /api/vyra-theme/asset?id=&version=&file=` | 壁纸 / 缩略图资源：内置 `wp.*` 走 `assets/wallpapers/`、已下载 `market.*` 走 `<dataDir>/wallpapers/<id>/`、上传 `upload.*` 走 `<dataDir>/uploads/`；路径净化 + 只允许 `meta.file` / `meta.thumb` + `nosniff` + `private, max-age=300` |

同源守卫：`Host` 为 loopback 时必须来自 loopback 对端（防 DNS rebinding）；非 loopback `Host` 必须在 `webStartup/webRuntime.trustedHosts` 里；`sec-fetch-site: cross-site` 拒绝；带 `Origin` 时必须与 `Host` 一致。宿主若暴露 `connection.requestRejection` 钩子，本插件先服从它（钩子抛错 → fail closed）。

## 开发

```sh
cd plugins/vyra-free-theme
npm run build         # esbuild → lib/client.js (IIFE, ≤128 KB 硬预算) + lib/index.js + lib/cli.mjs
npm run build:market  # 生成 docs/vyra-theme-market/（index.json schemaVersion 2 + 15 个 .vyratheme（4 built-in）+ 28 条壁纸：9 旧市场 + 19 官方动态视频）
npm test              # node --import tsx --test tests/*.test.mjs（123 例）
npm run smoke         # 无头 Chromium 端到端冒烟（真宿主路由 + 真 bundle + 真市场）
npm run check         # build + node --check 三个产物 + npm test
```

| 测试文件 | 覆盖 |
|---|---|
| `tests/packs.test.mjs` | 4 套精选主题 + 21 张随包壁纸完整性（默认 `wp.rain-window-video` 视频 5.1 秒 / 文件尺寸一致）、19 段官方动态视频只在市场目录（`docs/vyra-theme-market`）且不在插件包、官方/旧目录划分、WCAG 对比度、交互 CSS 规则、跟随壁纸全色相（0–345° 步进 15°）对比度 ≥ 4.5、原生模式兜底、标签覆盖、`defaultWallpaper`、宿主 token 覆盖键（壁纸模式 base 透明 / 侧栏 20% / layer-1 84% / layer-2 不透明） |
| `tests/rules.test.mjs` | 时段/季节/周期槽位、`currentSlotKey`、`decide()` 的交集→并集→全池、`avoidRecent`、确定性、`pickByMood` |
| `tests/state.test.mjs` | 默认状态（`official.ripple` + `wp.rain-window-video`）、v0/v1 → v3 迁移（自动开启壁纸、旧版本 `wallpaperId=null`）、v2 → v3 迁移（丢弃 `wallpaperDim`、`wallpaperOpacity=80`）、旧内置 id 回落、`wallpaperId` / `wallpaperOpacity` 边界、历史截断、安装/卸载回落 |
| `tests/zip.test.mjs` | CRC32、确定性 zip、路径/重复/数量/大小上限、篡改检测 |
| `tests/store.test.mjs` | 状态原子写与 .bak 恢复、安装校验各失败分支、版本替换、资源解析（包内 / 市场 / 上传）、上传壁纸、市场壁纸安装与删除、卸载回落、`applyPackById` / `commitAuto` / `patchState` |
| `tests/market.test.mjs` | 索引校验（v2 + wallpapers）、`entryStatus`/`mergeMarket`/`mergeWallpaperMarket`、镜像回落与缓存 TTL、下载 sha256 校验、撤回、内置包拒绝 |
| `tests/market-artifacts.test.mjs` | `docs/vyra-theme-market` 产物逐条校验（15 主题包 + 28 条壁纸 = 9 旧市场 + 19 官方动态视频，哈希/大小/缩略图）并走真实安装器安装 |
| `tests/cli.test.mjs` | `vft` 全部子命令（含 `care` / `wallpaper`）、JSON 输出、错误退出码 |
| `tests/care.test.mjs` | 情绪消息识别（`detectCareFromMessage` 命中 / 忽略技术消息）、`maybeAutoCare` 触发与 30 分钟同情绪冷却、系统消息忽略、`moodCareEnabled=false` 与官方原版 opt-out、`applyCare` 同主题换壁纸仍写 history / 保留壁纸关闭偏好、`apply(ctx)` 注册 `session/event` 并真实触发 |
| `tests/host-routes.test.mjs` | 同源守卫矩阵、11 条路由、官方 rejection 钩子、上传 / 资产 / 删除 / 改标签路由、skill+子技能+shim 安装、`apply()` 接线 |
| `tests/mood-map.test.mjs` | 心情选壁纸（同场景优先视频）、文件名 / 取色推断上传标签、开机动画只接受视频 |

`scripts/smoke-client.mjs` 在一个页面里同时装好三半：`mountRoutes()` 起真宿主路由、`lib/client.js` 走 `__ModuleLoader__.load` 契约加载、`state.marketUrl` 指向本地 `docs/vyra-theme-market`；然后在 Chromium 里真点设置页三标签和切换器，覆盖：全新安装默认主题 `official.ripple` + 默认视频 `wp.rain-window-video`（`<video>` 播放、透明度 0.8）、4 套精选主题 + 2 种模式（无主题市场 UI）、主题 CSS 块全部可解析、4 套主题交互变量（按钮圆角 10/14/8/6px、弹窗圆角 20/24/16/12px）、官方原版释放宿主 token 并隐藏壁纸、跟随壁纸从 `wp.rain-window-video` 切到 `wp.seaside-train` 实时变色、壁纸页 21 张随包内置（默认 1 段视频）+ 19 条官方动态视频（点击下载、校验、落盘、应用、删除）+ 9 条旧市场壁纸、点击视频 / 图片卡片取消勾选并再次勾选、上传图片 / 视频并取消勾选 / 删除、市场壁纸安装与取消勾选、透明度滑杆与实时预览、外观模式（设置页与切换器面板调用宿主 `setTheme` 并同步外部 `theme/change`）、自动规则 UI、情绪关怀说明卡、**快捷切换器壁纸缩略图条（21 张随包内置、视频徽标、当前高亮、点选即换且面板保持打开、切回持久化）**、**设置页情绪关怀开关持久化**、`vft care` → 界面 2 秒内同步并弹 toast、**`maybeAutoCare` 收到「今天好累」自动切主题壁纸（秋日暖房）+ toast 更新 + 同情绪冷却**、零控制台错误、组件卸载。需要本机有 Playwright Chromium（`%LOCALAPPDATA%/ms-playwright` 或 `npx playwright-core install chromium`）。

依赖：运行时 **零依赖**；开发期仅 `esbuild` 与 `playwright-core`。

## 设计边界（为什么是现在这个样子）

- **一个产品定位**：主题 + 壁纸 + 换肤 + 壁纸市场 + 情绪关怀；其它一概砍掉，宁缺毋滥。
- **主题是数据不是代码**：`pack.json` 可校验、可签名（sha256）、可撤回、可静态分发；页面只认 `body[data-vyra-pack]` 一个属性。
- **壁纸是一等公民**：内置（离线）/ 市场（校验）/ 上传（本地）统一 `WallpaperMeta`，主题只是声明「推荐哪张壁纸」。
- **只用官方扩展点**：`slots.register`、`theme.overrideTokens`、`theme/change` 事件、`webServer.register`；不做 DOM 注入式补丁，不在宿主里自绘仿 DSH 界面。
- **官方自托管市场**：只收自有 / AI 生成 / MIT / CC0 素材；不打包 Pexels、Unsplash、Pixabay、Coverr、Mixkit、Wallhaven、Bing 等受限素材（原因见调研稿 §5）。
- **界面全中文**：`src/client/lang.ts` 恒返回中文；需要国际化时再引入语言包，不在 UI 里混英文。
- **离线可用**：拿不到宿主时，客户端退到 `localStorage` + 4 套精选主题 + 2 种模式 + 21 张随包内置壁纸，换肤照常；19 段官方动态视频需联网后点击下载。
- **安装包轻量**：大体积视频走壁纸市场点击下载，插件 npm 包只保留 20 张静图 + 默认 3.27 MB 动态 + 缩略图，实测 tarball 11.32 MB / 解压约 11.79 MB（0.4.7 时约 116 MB）。

## 版本与迁移

- **0.4.12**：修复自动换肤总把壁纸换回同一张（如「鲸尾少女 · 动态」）的问题，改为在匹配场景间轮换；同一自动切换周期只提交一次；壁纸开启时插件面板和右侧栏改为单层半透明玻璃底，浮层和对话框保持不透明。详细变更见 [CHANGELOG.md](./CHANGELOG.md)。
- **0.4.11**：开机动画在插件加载最前面播放，且只接受视频；设置里选中开机视频立刻预览一次；心情 / 自动换肤同步匹配壁纸并优先同场景视频；上传壁纸按文件名、主色和手动标签进入心情映射。测试 123 例 / smoke 94 项。详细变更见 [CHANGELOG.md](./CHANGELOG.md)。
- **0.4.8**：安装包瘦身——`assets/wallpapers/` 只保留 20 张静态图 + 默认视频 `wp.rain-window-video`（共 21 张）；其余 19 段动态视频迁到 `docs/vyra-theme-market/wallpapers/`，索引新增 19 条 `official: true` 的 `market.<key>-video`（共 28 条市场壁纸）；设置页新增「动态视频 19」筛选与「官方动态壁纸」点击下载区；情绪关怀「清晨」改用随包静态 `wp.star-whale`；客户端 bundle 预算 144 → 128 KB（126.6 KB）；测试 106 例 / smoke 87 项。
- **0.4.7**：内置壁纸库整体升级为 40 张 aurora-dream 系列（10 组现代唯美背景图 + 5.1 秒循环动态、10 组霓虹点亮终帧 + 6.6 秒动态，默认 `wp.rain-window-video`「雨夜窗台 · 动态」；精选主题配对 `wp.deepsea-library` / `wp.moonlit-rooftop` / `wp.autumn-glasshouse` / `wp.seaside-train`），移除旧 15 张内置壁纸；情绪关怀映射、设置页说明、语言包与 `dsh-vyra-free-theme` / `dsh-vyra-mood-care` 技能同步；客户端 bundle 预算 128 → 144 KB；测试 104 例。
- **0.4.5**：会话页头快捷切换器新增「壁纸」缩略图条（15 张内置横滑、点选即换且面板保持打开、视频徽标、当前高亮、「跟随主题」按钮）；新增宿主侧对话情绪自动关怀（`session/event` 只认真实用户消息，`detectCareFromMessage` 识别情绪并忽略技术消息，`maybeAutoCare` 自动切主题 + 壁纸，同一情绪 30 分钟冷却、不同情绪立即触发，`moodCareEnabled=false` 或「官方原版」下不触发）；客户端检测新 `care:` 历史条目弹出顶部关怀 toast（9 秒自动收起）；设置 › 自动切换新增情绪关怀开关；`vft care` 与自动关怀共用 `applyCare`；`scripts/build.mjs` 客户端预算 120 → 128 KB；测试 101 例 / smoke 81 项。
- **0.4.4**：新增「官方原版」`official.native`（释放宿主 token、隐藏壁纸，一键回到 DSH 原生外观）与「跟随壁纸」`auto.wallpaper`（OKLCH 实时取色，浅/深对比度 ≥ 4.5:1）；主题精简为 4 套精选主题 + 专属按钮/菜单/标签页/弹窗交互皮肤，移除设置页主题市场 UI；新增内置默认 5 秒固定镜头视频壁纸「茶山少女」`wp.flow`（治愈系少女窗边捧茶插画，24fps，无镜头移动，暖光/微尘/茶烟 5 秒循环）并设为全新安装默认壁纸（内置壁纸 14 → 15）；修复视频壁纸取消勾选不生效、`tokenBody()` 多余 `}` 导致主题配色 CSS 整块失效、插件 UI 重定义 `--vyra-r-*` 覆盖主题交互变量三个问题；`vft care` 改用新映射；测试 91 例 / smoke 71 项。
- **0.4.3**：内置 6 张治愈系画作壁纸（云栖茶山 / 海风灯塔 / 春溪樱雪 / 星野萤火 / 秋日稻浪 / 雪屋暖灯，1600×1000 + 缩略图，不绑定固定主题），`vft care` 中疲惫 → 秋日稻浪、开心 → 海风灯塔、平静 → 星野萤火、孤独 → 雪屋暖灯；修复「外观：跟随系统 / 浅色 / 深色」不生效（接入 `ctx.theme.setTheme()` 并双向同步宿主 `theme/change`）；会话页头 Vyra 切换器面板新增同一组外观三段开关；smoke 56 项。
- **0.4.2**：设置等对话框窗口（`[role="dialog"]`）在壁纸开启时直接以当前壁纸图片为背景（`--vyra-dialog-image-light/dark` + `body.vyra-wp-on [role="dialog"]` CSS 覆写，主题色玻璃渐变随 `wallpaperOpacity` 联动）；会话页头 Vyra 切换器面板新增「壁纸透明度」滑杆（0–100%，实时预览、松手落盘）；smoke 补弹窗壁纸变量/规则与切换器滑杆用例（47 项）。
- **0.4.1**：真机修复壁纸被多层半透明壳层盖住（`--dsw-alias-bg-base` 透明、sidebar 20%、layer-1 84%、layer-2 不透明）；`state.json` v2 → v3 迁移（`wallpaperDim` → `wallpaperOpacity`，默认 80），设置页与 CLI 改为「壁纸透明度」滑杆 / `vft wallpaper opacity <0-100>`；壁纸市场默认候选改为国内镜像优先（ghproxy.net → fastly / cdn / gcore.jsdelivr → Pages → raw.githubusercontent）。详细变更见 [CHANGELOG.md](./CHANGELOG.md)。
- **0.4.0**：`state.json` v1 → v2 读时自动迁移（`wallpaperEnabled` 置为 `true`、`wallpaperId=null`、`wallpaperDim=24`、`installedWallpapers={}`）；15 套主题包 1.1.0；市场 `index.json` 升到 schemaVersion 2（旧版只读 `packs` 仍兼容）。详细变更见 [CHANGELOG.md](./CHANGELOG.md)，第三方归属见 [NOTICE.md](./NOTICE.md)。
- **0.3.0**：相对 0.2.0 是破坏性重写，旧 `theme.json` / `themes/` / 个人图库 / 生图 / 代码壁纸不再读取。

## 许可

[MIT](./LICENSE) © 2026 Vyra。官方主题配色迁移自 dsh-bloom-theme（MIT，Copyright (c) webkubor）；旧版内置壁纸与旧市场壁纸为 Vyra 画室原创绘制 / AI 绘作（CC0-1.0）；0.4.7/0.4.8 的 aurora-dream 系列 40 张壁纸（21 张随包 + 19 段官方动态视频）为原创 AI 绘作（CC0-1.0）；自动换肤的状态机与双图层壁纸做法分别参考了 dsh-skin-rotation 与 dsh-wallpaper-rotation 的思路（详见 NOTICE.md）。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

![QQ 交流群二维码，群号 1121362543](./assets/qq-group.png)
