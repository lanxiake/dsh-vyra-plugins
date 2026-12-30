# Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## 0.4.12 — 2026-12-29 · 修复壁纸总换回同一张，插件面板改为单层玻璃底

**反馈「电脑锁屏一段时间后，壁纸总会被切成鲸尾少女 · 动态」「SSH 终端和其他插件面板背景透明，能看到壁纸」。**

### 修复

- **插件面板改为单层玻璃底**：壁纸开启时，插件主面板（`[data-global-panel]`）和右侧栏面板只铺一层 35% 的主题色薄纱，壁纸图案仍然可见；面板内部的底色保持透明，避免多层叠加把壁纸盖住。浮层、对话框、菜单和挂到 `body` 的弹层使用当前主题的不透明底色。

- **壁纸在匹配场景间轮换**：原先自动换肤总取评分最高的一张，已下载的动态视频叠加季节标签后会固定胜出。现在按场景去重，在心情、时段、季节匹配的场景中轮换，并避开当前场景；选中的场景若有动态版仍优先用视频。`apply mood:<m>` 也同样轮换，情绪关怀保持原来的对照场景。
- **同一周期只切换一次**：宿主忽略已处理过的自动切换周期，避免历史重复记录和壁纸连跳；锁屏恢复时先同步宿主状态再判断是否换肤。

## 0.4.11 — 2026-12-28 · 开机动画提前、只选视频、心情与壁纸对齐

**反馈「开机动画要最先出现」「选了开机视频要马上播一次」「图片不要进开机选项」「主题跟心情换了但壁纸/视频对不上」。**

### 修复 / 变更

- **开机动画最先挂载**：`apply()` 先读本地快照、注入开机样式并挂全屏层，再处理壁纸和主题。默认素材改为随包视频 `wp.rain-window-video`；旧状态里的静图开机 id 会迁到本机同场景或默认视频。
- **开机选项只保留视频**：设置页开机网格只列本机视频和未下载的官方动态视频；静图不能再设为开机动画。选中一段视频会立刻写入状态并全屏预览播放一次（不占用本次启动的防重播标记）。
- **心情 / 自动换肤同时换壁纸**：`apply mood:<m>`、设置里选心情、自动规则（心情 / 时段 / 季节）都会按标签重配壁纸；同一场景若已下载动态版，优先用视频。情绪关怀仍先落到对照场景，能升视频就升。
- **新壁纸对应方式**：官方壁纸必须带 mood/time/season 标签，动态版用 `-video` 后缀与静图共用 `sceneKey`。用户上传先按文件名推断，再按画面主色补心情，卡片上可手改心情标签。缺标签的旧上传 / 市场素材会按名称自动补齐。
- **测试 / 路由**：新增 `tests/mood-map.test.mjs`；`POST /api/vyra-theme/wp-tags` 更新上传壁纸标签（路由 11 条）。

## 0.4.10 — 2026-12-28 · 修复锁屏恢复后壁纸盖住整个窗口

**反馈「锁屏以后再打开 DSH，桌面壁纸挡住对话和菜单，无法操作」。**

### 修复

- **壁纸层挂载点**：DSH 的 `[data-shell-overlay]` 是铺满窗口、`z-index: 20` 的覆盖层。旧实现把 `.vyra-wallpaper` 插进 overlay 内部且 `z-index: 0`，锁屏或渲染进程恢复后一旦 overlay 已存在，壁纸就会盖住会话、侧栏和菜单。现改为挂到 overlay 的父节点（应用 frame）首位，`z-index: -1`，并加上 `pointer-events: none !important`，避免 overlay 的 `> * { pointer-events: auto }` 抢走点击。
- **恢复路径**：`visibilitychange` 回到前台、以及壳层 DOM 重挂时，若壁纸层掉线或误入 overlay，立即按上次渲染参数重新挂回 frame 后面，不再依赖下一次 2 秒轮询。
- **测试**：新增 `tests/wallpaper-stack.test.mjs`，用真实 AppFrame 层叠（overlay `z-index: 20`）断言会话标签保持可见，并覆盖 overlay 节点被替换后的恢复。

## 0.4.9 — 2026-12-28 · 开机动画：设置页新增「开机动画」标签，首次启动播一次

**反馈「设置菜单里没有开机动画设置」且需要本插件支持开机动画后的新增功能。**

### 新增

- **状态 `bootAnimation`**（`src/shared/types.ts` / `src/shared/state.ts` / `src/host/store.ts` / `src/index.ts`）：`{ enabled: true, id: 'wp.whale-girl', plays: 1, skippable: true }`，默认开启、使用随包的霓虹开机系列「鲸尾少女」静态图（离线可用），每次启动播放 1 次、可跳过；`normalizeState` 对旧 state.json 缺省补默认值，`plays` 限制 1–5，`id` 必须是合法壁纸 id。`POST /api/vyra-theme/state` 白名单支持 `bootAnimation` 部分更新，若 `id` 指向本机不存在的壁纸返回 400 `not-installed`。
- **全屏开机动画层**（新 `src/client/boot-animation.ts`，由 `src/client/index.ts` 挂载）：`apply()` 时按本地状态立即挂载，宿主真值到达后再决定是否播放；覆盖整个窗口、视频静音自动播放（`plays` 次，播完淡出移除），图片展示约 1.8 秒；会跳过打开时已被别的元素覆盖的场景（同一页面加载内只播一次，`sessionStorage` 标记；`prefers-reduced-motion` 时只显示首帧片刻）。播放中 `#root` 标记 `aria-hidden`，结束后恢复；支持点击画面或「跳过开机动画」按钮提前结束；有超时保护（`时长 × 次数 + 2 秒`），素材加载失败/自动播放被拒都不会卡住主界面。
- **设置 › 主题与壁纸 › 开机动画**（`src/client/ui-settings.ts` 新增第 3 个标签页，位于 壁纸 与 自动切换 之间）：当前动画预览 + 「开机动画 已开启/已关闭」「播放次数 1–5 次」「可跳过 可跳过/不可跳过」；「可选动画」网格列出全部本地可用壁纸（21 张内置 + 已下载动态 + 上传）可一键选择；下方「官方动态壁纸 · 点击下载选择」列出未下载的官方动态视频，点选即下载并设为开机动画；若已选中的是市场视频但未下载，显示「下载并应用」按钮。
- **测试**：`tests/state.test.mjs` 新增 `bootAnimation` 默认值/校验/钳制用例；`tests/host-routes.test.mjs` 新增白名单 patch 与不存在 id 拒绝用例；`scripts/smoke-client.mjs` 新增开机动画标签页交互（切换素材/播放次数/可跳过/开关并落盘）与独立页面首次启动播放（覆盖层出现、标记可跳过、播完移除并恢复可交互、同一页面加载不重播）用例。
- 客户端体积预算由 128 KB 调整为 144 KB（`lib/client.js` 136.4 KB）；版本号 0.4.8 → 0.4.9。

## 0.4.8 — 2026-12-27 · 安装包瘦身：21 张随包内置 + 19 段官方动态视频点击下载

**反馈「部分资源需要点击下载，不能直接全部给用户，不然太大了」后的分发优化。**

### 变更

- **插件包体从约 116 MB 降到约 11 MB**（实测 tarball 11.32 MB / 解压约 11.79 MB）：`assets/wallpapers/` 只保留 20 张背景/霓虹静态图（1600×1000 JPEG）、默认动态「雨夜窗台 · 动态」（`wp.rain-window-video`，5.1 秒 3.27 MB）及 21 张缩略图；其余 19 段大视频（9 段背景循环 + 10 段霓虹开机动态，约 104 MB）迁到 `docs/vyra-theme-market/wallpapers/`，由壁纸市场静态索引分发。
- **旧缓存与自定义市场地址兼容**：宿主端把 19 条官方动态元数据叠加到任何缓存/远端市场索引上，升级后旧 `market-cache.json` 也能立刻看到「官方动态壁纸 · 19 段」；切换 `state.marketUrl`（镜像或本地测试服务）时缓存按 URL 失效并自动重拉。
- 市场索引 `index.json` 新增 19 条 `official: true` 的官方动态壁纸（id `market.<key>-video`，全部是视频、不绑定主题），原有 9 条市场壁纸保留，共 28 条（21 视频 + 7 图）。
- 设置 › 主题与壁纸 › 壁纸：新增「动态视频 19」筛选；「内置壁纸 21」只列随包离线可用的 20 张静态图 + 默认动态；「官方动态壁纸」区列出 19 段视频，点击 **下载并应用** 后保存到本机，可随时删除。下载沿用现有壁纸市场的 sha256 / size 校验、国内镜像优先与多级回落。
- 情绪关怀表中的「清晨 → 星河鲸梦」改用随包静态图 `wp.star-whale`，确保所有自动情绪切换离线可用；`vft market` 对官方动态显示 `[官方动态]` 和 MB 体积。
- 客户端 bundle 预算调回 128 KB（`lib/client.js` 126.6 KB）；版本号 0.4.7 → 0.4.8。

## 0.4.7 — 2026-12-27 · aurora-dream 壁纸库：40 张现代唯美背景与霓虹系列接入

### 新增

- **内置壁纸库升级为 40 张**（`assets/wallpapers/`，每张配 320×200 缩略图）：
  - **背景系列 10 组**（静态图 1600×1000 JPEG + 5.1 秒 1280×800 H.264 无缝循环动态）：雨夜窗台（最终 A 版：托腮侧脸望向雨夜窗外）、星河鲸梦、极光木屋、海边列车、樱溪春晓、月夜天台、墨竹云门、深海书房、秋日暖房、雨夜咖啡屋；
  - **霓虹开机系列 10 组**（终帧 1600×1000 JPEG + 6.6 秒 1280×800 动态，保留原音轨、壁纸播放静音循环）：鲸尾少女、星河巨鲸、机械锦鲤、赛博剑客、星火凤凰、宇航猫、星际列车、机械武士、水母少女、东方星门。
- 全新安装默认壁纸改为 `wp.rain-window-video`「雨夜窗台 · 动态」；4 套精选主题配对壁纸改为：天青 `wp.deepsea-library`、青莲 `wp.moonlit-rooftop`、琥珀 `wp.autumn-glasshouse`、朱砂 `wp.seaside-train`。
- 情绪关怀 10 组映射与设置页说明、`dsh-vyra-free-theme` / `dsh-vyra-mood-care` 技能文案同步更新为新的壁纸库（如难过低落 → 天青 · 雨夜窗台，疲惫 → 琥珀 · 秋日暖房）。
- 客户端 bundle 预算从 128 KB 调整为 144 KB（内置壁纸元数据随 40 张壁纸增加）。

### 移除

- 旧 15 张内置壁纸及其缩略图（含旧默认视频「茶山少女」）从 `assets/wallpapers/` 移除，由新壁纸库替换。
- 本插件仍只负责壁纸：霓虹开机系列以静态/动态壁纸形式提供，开机动画本身由支持开机动画的插件管控。

## 0.4.6 — 2026-12-27 · 壁纸接管总开关（可关闭接管，避免与其他壁纸插件冲突）

**「设置里加选项，关闭壁纸/开机动画的接管，避免和其他插件冲突」反馈后的迭代**（本插件只负责壁纸，不含开机动画；开机动画由其他插件自行管控）。

### 新增

- **壁纸接管总开关**：`state.wallpaperTakeover`（默认 `true`，`normalizeState` 对旧状态缺省视为开启，不升 schemaVersion）。关闭后本插件**完全不接管壁纸**：不建 `.vyra-wallpaper` 壁纸层（连节点一起移除，不留 `<video>`）、清掉 `body.vyra-wp-on` 与 `--vyra-dialog-image-*` 弹窗背景变量、宿主表面 token 回到不透明主题色（不再透明化底色）；已选壁纸、透明度与「壁纸开关」状态原样保留，重新开启接管立即恢复。
- **设置 › 主题与壁纸 › 壁纸** 顶部新增「壁纸接管」行（`data-action="wallpaper-takeover"`，已开启 / 已关闭）与说明；关闭时当前壁纸卡显示「壁纸接管已关闭」。顶部快捷切换器页脚同步提示「壁纸接管已关闭 · 设置 › 主题与壁纸」。
- 关闭接管时点任意壁纸卡片 / 「跟随主题」/ `vft wallpaper apply` / 上传或下载壁纸 = 明确要显示它，会自动重新开启接管；宿主 `POST /state` 白名单新增 `wallpaperTakeover`，设置 `wallpaperId` 自动开启接管（同一次 patch 显式 `wallpaperTakeover:false` 可覆盖）；`applyCare` 情绪关怀始终保留用户的接管关闭偏好。

## 0.4.5 — 2026-12-25 · 快捷壁纸切换、对话情绪自动关怀与顶部提示

**「主题快捷键支持快速更换壁纸；对话里发出情绪变化没有提示、也没有自动切换主题壁纸」反馈后的迭代**。

### 新增

- **快捷切换器壁纸缩略图条**（`src/client/ui-switcher.ts` + `src/client/style.ts`）：会话页头 Vyra 切换器面板新增「壁纸」快捷区——标题「壁纸 / N 张 · 点选即换」+ 右侧「跟随主题」按钮（`data-vyra-action="follow"`）；横向可滚 `.vyra-switcher-wps-strip` 渲染全部壁纸缩略图按钮（含 15 张内置、已下载市场壁纸、用户上传），视频壁纸带 ▶ 徽标 `.vyra-switcher-wp-play`，当前生效高亮 `.is-active`；点击缩略图即换壁纸，**面板保持打开**可连续快速点选；面板宽 300px、最大高 `min(82vh,580px)` 可滚动。
- **对话情绪自动关怀（宿主侧）**（新 `src/host/care.ts`）：`apply(ctx)` 注册 `ctx.on('session/event')`，从真实 DSH 会话事件里只认真实用户发出的消息（`type === 'user/message'`、`surfaceOp` 缺省或 `append`、`data.source.kind === 'user'`，过滤 runtime-context / skill-catalog / time-context 等系统注入）。`maybeAutoCare` 命中后调用 `applyCare`（与 `vft care` 共用：`applyPackById(..., { trigger: 'care:<emotion>', lockMinutes: 90 })` + `patchState({ wallpaperId, wallpaperEnabled: true })`；壁纸层原本关闭时保留关闭偏好；主题未变导致没写 history 时补写一条 `care:<emotion>`），自动切换对应主题 + 壁纸。同一情绪 30 分钟内不重复触发，不同情绪立即触发；`state.moodCareEnabled === false` 或处于官方原版 `official.native` 时不打扰。
- **情绪识别增强**（`src/shared/care.ts`）：`CARE_MAP` 补充口语关键词（「心情不好 / 难受 / emo」「好累 / 不想动」「好烦 / 受够」「阳光一点 / 阳关一点 / 明媚 / 明朗 / 好消息」等）；新增 `AUTO_PATTERNS`、`looksLikeEmotionalMessage()`（2–120 字，忽略代码块 / URL / HTML / 命令行 / 文件路径与扩展名 / 报错日志 / API / 函数等技术消息）、`detectCareFromMessage()`（按 `sad → anxious → tired → angry → happy → calm → lonely → festive → focused → morning` 顺序匹配，使「不开心」先命中难过、「换个阳光一点的」命中开心）与 `careMappingFor()`。
- **页面顶部关怀 toast**（新 `src/client/ui-care.ts` + `src/client/store.ts`）：客户端在 `applyPayload` 检测 `state.history` 新出现的 `care:<emotion>` 条目（首次拉取只建基线不弹；历史封顶 50 条时靠最后一条 key 变化检测；10 分钟内有效），生成固定浮层 `.vyra-care-toast`（role=status / aria-live，显示情绪图标 + 标签 + 安慰话 +「已自动切换：主题 + 壁纸」+ 关闭按钮，9 秒自动收起，按 id 去重）。
- **情绪关怀开关**：`state.moodCareEnabled`（默认 `true`，`normalizeState` 对旧状态缺省视为开启，不升 schemaVersion）；设置 › 主题与壁纸 › 自动切换新增「情绪关怀」行（已开启 / 已关闭，`data-action="care-toggle"`），宿主 `/state` 白名单 patch、客户端 bridge / store / 离线模式同步支持。

### 变更

- `vft care` 改调 `applyCare`，命令参数、输出字段与退出码保持兼容。
- `scripts/build.mjs` 客户端体积硬预算由 120 KB 调整为 128 KB（v0.4.5 `lib/client.js` 122.7 KB）。
- 内置技能 `dsh-vyra-free-theme` / `dsh-vyra-mood-care` 说明自动关怀机制：宿主已自动换肤时 Agent 不必重复调用 `vft care`，把重点放在共情回复；自动关怀被关闭或未命中时仍可手动 `vft care`。

### 测试

- `npm test`：101 例全绿（新增 `tests/care.test.mjs` 10 例：情绪消息识别 / 忽略技术消息、`pickCare`、`moodCareEnabled` 默认与持久化、用户消息过滤、`applyCare` 切主题壁纸与同主题换壁纸仍写 history、壁纸关闭偏好保留、`maybeAutoCare` 触发 / 冷却 / 系统消息忽略 / 「换个阳关一点的」happy、禁用与官方原版 opt-out、`apply(ctx)` 注册 `session/event` 并真实触发）。
- `npm run smoke`：81 项全绿（新增 10 项：快捷壁纸区 15 张 + 视频徽标、当前高亮、点选即换且面板保持打开、切回持久化、情绪关怀开关状态持久化、CLI `care` toast、`maybeAutoCare`「今天好累」state / toast / UI、同情绪冷却）。
- 桌面客户端真机验证（2026-12-25）：重启 DSH 并以 CDP 9223 打开真实会话，顶部 `.vyra-switcher-btn` 面板显示 15 张内置壁纸缩略图（`wp.flow` 带视频徽标）、当前 `wp.lighthouse` 高亮，点击 `wp.tea` 立即换为云栖茶山且面板保持打开；新建会话发送「今天好累」后，`state.json` 自动变为 `official.amber` + `wp.harvest`（history 新增 `care:tired`），界面同步切到琥珀 · 秋日稻浪并在页面顶部弹出「情绪关怀 · 疲惫劳累」toast；设置 › 自动切换显示「情绪关怀 已开启」及说明。截图见 `docs/screenshots/v0.4.5/`。

## 0.4.4 — 2026-12-24 · 4 套精选交互主题、官方原版、跟随壁纸取色、默认 5 秒视频壁纸

**「主题只换颜色没变化、不需要那么多主题、加官方原版、主题跟随壁纸、视频壁纸取消勾选无效、内置默认 5 秒视频壁纸」反馈后的迭代**。

### 新增

- **官方原版模式（`official.native`）**：设置页「主题模式」与顶部切换器「模式」行一键回到 DSH 原样——释放 `ctx.theme.overrideTokens()` 宿主令牌层、隐藏壁纸层与弹窗壁纸、只保留本地 `--vyra-*` 兜底变量，不改宿主原生控件样式。
- **跟随壁纸模式（`auto.wallpaper`）**：新 `src/shared/palette.ts`（OKLCH ⇄ sRGB、采样、对比度求解、`makeWallpaperPack`）按当前壁纸实时生成主题；先用壁纸预览色即时出配色，再由图片像素 / 视频首帧（32×20 采样）细化。浅/深强调色对各自底色对比度硬保证 ≥ 4.5:1（全色相 0–345° 步进 15° 自测通过）。切换壁纸时 `--vyra-accent` 等动态块实时变化。
- **4 套精选主题 + 专属交互皮肤**：内置主题精简为 `official.ripple` 天青（默认）、`official.lavender` 青莲、`official.amber` 琥珀、`official.cinnabar` 朱砂；新 `src/shared/interactions.ts` 为每套主题定义不同的按钮圆角 / 悬停位移 / 按压反馈 / 焦点环 / 菜单指示条 / 标签下划线 / 弹窗圆角与阴影 / 插件 UI 变量（`--vyra-r-btn` 10 / 14 / 8 / 6px 等），并作用于宿主通用控件（`button`、`[role=menuitem]`、`[role=dialog]`、`[role=tab]`、输入框、`::selection`）。设置页移除主题市场 UI，只保留 4 套精选主题 + 2 种模式。
- **内置默认 5 秒视频壁纸「茶山少女」**：`assets/wallpapers/flow.mp4`（1280×800，24fps，H.264 yuv420p，5.000s / 120 帧，415 KB）+ 缩略图 `thumbs/flow.jpg`，壁纸 id `wp.flow`。画面为治愈系少女窗边捧茶插画，**固定镜头、不推拉不晃动**，只保留极轻的暖光呼吸、微尘漂浮与茶烟上升（5 秒周期无缝循环）；`DEFAULT_WALLPAPER_ID = 'wp.flow'`，全新安装默认使用它（内置壁纸 14 → 15，含 1 段视频）。
- **`vft list`** 现列出 4 套精选主题 + 2 种特殊模式（`official.native`、`auto.wallpaper`），`vft apply` 也接受这两个模式 id。

### 修复

- **CSS 主题块被浏览器整体丢弃**：`src/shared/tokens.ts` 的 `tokenBody()` 末尾多输出一个 `}`，`packBlock()` 又补一个 `}`，每个主题规则以 `}}` 结尾，导致全部配色规则（`--vyra-accent` / `--dsw-alias-*` 等）在 Chromium 中失效，只剩宿主 4 个表面变量在生效——这就是「主题只是换了点底色、颜色不明显」的根因。修复后 4 套主题 + 跟随壁纸的完整 OKLCH 双轨配色才真正作用到界面。
- **插件 UI 交互变量被固定默认值覆盖**：`buildInteractionCss()` 原来在 `.vyra-settings` 上重复声明默认 `--vyra-r-btn: 8px` 等，覆盖了 `body[data-vyra-pack]` 继承下来的主题值；现改为只靠 CSS `var(..., fallback)` 兜底，4 套主题的按钮 / 卡片 / 弹窗 / 切换器交互差异在插件界面与宿主控件中同时生效。
- **视频壁纸取消勾选无效**（v0.4.3 回归）：壁纸卡片 / 我的上传 / 市场已安装按钮统一走 `toggleWallpaperSelection(id)`——点击当前生效的卡片会 `wallpaperEnabled: false` 并提示「已取消勾选壁纸：xxx」，再次点击则重新应用；市场卡片「✓ 使用中」按钮不再禁用。

### 变更

- 默认主题 `official.mist` → `official.ripple`；`OFFICIAL_PACKS` 仍保留 15 条官方目录（4 套自带 + 11 套旧目录/市场兼容），`BUILTIN_PACKS` 与下发给客户端的 `official` 只暴露 4 套精选主题；市场静态产物按 4 built-in + 11 non-builtin 重建。
- 情绪关怀映射（`vft care`）：难过 → 天青 + `wp.tea` 云栖茶山；焦虑 → 天青 + `wp.ripple`；疲惫 → 琥珀 + `wp.harvest`；生气 → 青莲 + `wp.firefly`；开心 → 朱砂 + `wp.lighthouse`；平静 → 青莲 + `wp.lavender`；孤独 → 琥珀 + `wp.snowlamp`；庆祝 → 朱砂 + `wp.cinnabar`；专注 → 天青 + `wp.sage`；清晨 → 天青 + `wp.flow`（5s 视频）。
- 测试：`tests/packs.test.mjs` 更新内置数量、配对规则并新增交互 CSS / 跟随壁纸全色相 WCAG 断言；`tests/{cli,host-routes,market,market-artifacts,state,store}.test.mjs` 同步新默认值与 4 套内置语义；`scripts/smoke-client.mjs` 重写为 v0.4.4 流程（默认视频壁纸、4 套交互皮肤、官方原版释放 token、跟随壁纸切壁纸变色、上传/市场视频卡片取消勾选、4+2 切换器）。

### 测试

- `npm test`：91 例全绿。
- `npm run smoke`：71 项全绿（Chromium 无头真实点击；覆盖默认 `wp.flow` 视频、5 个动态/主题 CSS 块、4 套主题圆角 10/14/8/6px 与弹窗圆角 20/24/16/12px、官方原版释放宿主 token、图片与视频壁纸卡片 / 上传视频 / 市场视频取消勾选、跟随壁纸从 `wp.flow`（暖调少女插画取色琥珀 H76°）切到 `wp.cinnabar` 实时变色、顶部切换器 4 主题 + 2 模式 + 透明度 + 外观、CLI `care` 2 秒同步）。
- 桌面客户端真机验证（2026-12-24）：重启后默认 `official.ripple` + 5 秒视频壁纸「茶山少女」自动播放（`videoWidth 1280×800`、`duration 5`、`muted/loop`、`opacity 0.8`、播放进度推进）；设置页显示 4 套主题 + 2 模式、v0.4.4、无主题市场；壁纸页 15 张内置且 `wp.flow` 选中，点击取消勾选后视频隐藏并提示「已取消勾选壁纸：茶山少女」，再点恢复；跟随壁纸从少女插画取色琥珀 H76°；深色模式、官方原版（token 释放为 `#0f1115 / #fff`、弹窗圆角 28px、壁纸隐藏）、顶部切换器（4 宫格 + 官方原版 / 跟随壁纸 + 透明度 80% + 外观）均真机通过；截图见 `docs/screenshots/v0.4.4/`。

## 0.4.3 — 2026-12-24 · 6 张治愈系内置壁纸、外观模式真正生效并可快捷切换

### 新增

- **6 张治愈系画作内置壁纸**（不绑定固定主题，1600×1000 JPG + 320×200 缩略图，离线可用）：
  - `wp.tea` 云栖茶山（「一山云雾一山茶」）· 平静 / 专注 · 清晨 · 春夏
  - `wp.lighthouse` 海风灯塔（「向海借一盏灯」）· 温暖 / 活力 · 黄昏 · 夏
  - `wp.sakura` 春溪樱雪（「落花逐水到桥西」）· 温暖 / 平静 · 白天 · 春
  - `wp.firefly` 星野萤火（「一湖星子入梦来」）· 平静 / 忧郁 · 夜晚 · 夏
  - `wp.harvest` 秋日稻浪（「稻花香里说丰年」）· 温暖 / 平静 · 白天 / 黄昏 · 秋
  - `wp.snowlamp` 雪屋暖灯（「晚来天欲雪」）· 温暖 / 平静 · 黄昏 / 夜晚 · 冬
  - 内置壁纸总数 8 → 14；`BUILTIN_WALLPAPERS` 的 `theme` 改为可选（治愈系壁纸不占主题推荐位）。
- **情绪关怀联动**：`vft care` 中疲惫 → 秋日稻浪 `wp.harvest`、开心 → 海风灯塔 `wp.lighthouse`、平静 → 星野萤火 `wp.firefly`、孤独 → 雪屋暖灯 `wp.snowlamp`（主题沿用琥珀 / 落霞 / 青莲，离线可用）。
- **外观模式接入快捷切换器**：会话页头 Vyra 切换器面板在壁纸透明度滑杆下方新增「外观」三段开关（跟随系统 / 浅色 / 深色），与设置页「主题」标签的控件共用同一状态；点击后即时切换宿主浅深色并落盘。

### 修复

- **外观模式（跟随系统 / 浅色 / 深色）不生效**：此前 `state.themeMode` 只存插件自己的 `state.json` / `localStorage`，从未调用宿主。现在：
  - `store.syncHostThemeMode()` 在 `applyActive()` 与 `setHostThemeService()` 时比对 `ctx.theme.getTheme().preference`，不一致就调用 `ctx.theme.setTheme(mode)`，由 DSH 真正切换 `body[data-ds-dark-theme]`、自身 token 与 `theme/change` 快照；
  - `ctx.on('theme/change')` 监听里若发现用户在 DSH 自带「通用设置 › 外观」修改了偏好，会调用 `adoptHostThemePreference()` 反向同步回 `state.themeMode` 并写回插件状态（`adoptingThemeMode` 短暂护栏避免 2 秒 polling 旧状态把外观翻回去）；
  - 调用顺序保证 `syncHostThemeMode()` 先于 `pushHostTokens()`，避免 `overrideTokens()` 同步发出的 `theme/change` 把刚选的模式冲掉。
- **测试适配**：`packs.test.mjs` 断言内置壁纸 14 张、6 张治愈系 ID 与标签/文件/缩略图齐全、主题配对仅对绑定主题的壁纸校验；`host-routes.test.mjs` / `cli.test.mjs` 壁纸数量 8 → 14，`cli.test.mjs` 开心 → `wp.lighthouse`。

### 测试

- `npm test`：89 例全绿。
- `npm run smoke`：56 项全绿（新增：设置页外观三段控件、`setTheme` 调用、宿主外部 `theme/change` 反向同步；切换器外观三段控件、深色/浅色/跟随系统点击与面板保持打开；内置壁纸数量 14）。
- 桌面客户端真机验证：重启后插件保存的 `themeMode=dark` 自动把宿主切到深色（`data-ds-theme-source=dark`、`body[data-ds-dark-theme]`、layer-2 与弹窗底色同步变深）；设置页依次点浅色 / 跟随系统 / 深色，宿主 `data-ds-theme-source` 与整页明暗实时跟随；会话页头切换器面板点浅色 / 深色同样生效并保持面板打开；壁纸页展示 14 张内置壁纸（含 6 张治愈系并正常加载缩略图）；选「秋日稻浪」+ 浅色 80% 时主界面与设置弹窗背景均为治愈系壁纸。

## 0.4.2 — 2026-12-24 · 弹窗窗口铺壁纸、顶部切换器透明度滑杆

**「进入窗口后背景需要替换成壁纸中的图片；在上方切换壁纸的地方可以设置壁纸透明度，方便需要时修改看清对话框字体」反馈后的迭代**。

### 新增

- **对话框窗口以壁纸图片为背景**：壁纸开启且为图片类型时，`renderWallpaper()` 在 `<body>` 上写入 `--vyra-dialog-image-light` / `--vyra-dialog-image-dark`（当前壁纸 `url()` + 一层主题色 `color-mix` 玻璃渐变）并加 `body.vyra-wp-on`；注入样式 `body.vyra-wp-on [role="dialog"]` 将 DSH 的设置等对话框背景替换成该图片（`cover / center / fixed`）。玻璃层浓度跟 `wallpaperOpacity` 联动（浅色 `1 − 0.34k`、深色 `1 − 0.26k`，k = 透明度/100；默认 80% → 73% / 79%）：弹窗里能清楚看到当前壁纸、文字保持可读，调低透明度时弹窗背景同步变淡。视频壁纸或壁纸关闭时对话框回到宿主不透明主题色；`store.teardown()` / `mountWallpaper()` 卸载时清理 class 与 CSS 变量。
- **顶部切换器里的「壁纸透明度」滑杆**：会话页头 Vyra 切换器面板（网格下方）新增 0–100 滑杆 + 百分比，拖动实时预览（`previewWallpaperOpacity` 同时更新页头滑杆标签、壁纸层与弹窗背景），松手通过 `patch({ wallpaperOpacity })` 持久化；壁纸关闭时滑杆禁用并提示「壁纸已关闭」。面板宽度 264 → 280px，全中文。

### 修复

- **body[class] 观察者死循环风险**：`store.watchColorMode()` 监听 `body` 的 `class` 属性，而 `classList.add/remove` 即使 token 已存在/不存在也会重写属性；`applyDialogBackground()` / `clearDialogWallpaper()` 改为先 `contains()` 再增删，并对 `--vyra-dialog-image-*` 做同值跳过，避免 `renderWallpaper ↔ MutationObserver` 无限循环（冒烟测试中暴露并修复）。
- **冒烟测试两处时序**：设置页透明度测试改为 42% 验证后恢复默认 80%；市场壁纸删除后等待列表重渲染出 9 个「下载并应用」按钮再断言，消除竞态。

### 测试

- `npm test`：89 例全绿。
- `npm run smoke`：47 项全绿（新增：`body.vyra-wp-on`、`--vyra-dialog-image-light/dark` 含当前壁纸与 73%/79% 玻璃浓度、`[role="dialog"]` CSS 规则注入、切换器滑杆 0–100 显示与 60% 实时预览 / 落盘恢复）。
- 桌面客户端真机验证：设置弹窗背景显示当前壁纸（天青烟雨、青莲月雾截图验证：月亮与莲花清晰可见、文字可读）；拖动设置页滑杆到 40% 时弹窗渐变实时从 73% → 86%；会话页头切换器面板出现「壁纸透明度」滑杆，拖到 0% 整页回到主题底色，恢复 80% 正常。

## 0.4.1 — 2026-12-24 · 壁纸真正透出、透明度控制、国内镜像

**「只改了背景颜色，没有叠加背景图片；可以设置背景图片的透明度；壁纸市场使用国内镜像源」真机反馈后的修复**。

### 修复

- **壁纸被壳层盖住**：DSH 在 `body` → `frame` → `centerCol` → `tabHost` → `vms-root` 上叠了 4–5 层同色底（`--dsw-alias-bg-base` / `--dsw-specific-sidebar-fill`），旧版每层 64%–66% 不透明叠乘后壁纸只剩约 0.5% 可见度，真机上看起来就是纯色背景。现在壁纸开启时：`--dsw-alias-bg-base` = `transparent`（壳层完全让路）、`--dsw-specific-sidebar-fill` = 20% 薄染（Windows 标题栏 frame + 侧栏列保留层次）、`--dsw-alias-bg-layer-1` = 84% 玻璃（卡片 / 菜单 / 输入区可读）、`--dsw-alias-bg-layer-2` 保持不透明（设置对话框）；`packBlock(..., { translucent: true })` 的无宿主兜底同步调整。
- **壁纸层自带主题底色**：`.vyra-wallpaper` 用 `--dsw-alias-bg-layer-2` 铺底，buffer 透明度变化时是图片向当前主题色渐隐（0% 只剩主题底色），不会露出空白画布；`.vyra-wp-scrim` 改为不透明底色的轻薄雾（浅色 8% / 深色 45%），不再依赖已变透明的 `--dsw-alias-bg-base`。

### 变更

- **壁纸透明度**：`state.wallpaperOpacity`（0–100，默认 80）取代旧的「遮罩浓淡」`wallpaperDim`（0–60）；设置页「壁纸透明度」滑杆（0–100，步进 2，拖动实时预览、松手写入，拖动时关闭 buffer 过渡），CLI `vft wallpaper dim` → `vft wallpaper opacity <0-100>`，`vft current --json` / `vft wallpaper list --json` 输出 `wallpaperOpacity` / `opacity`；`POST /api/vyra-theme/state` 白名单字段改名为 `wallpaperOpacity`。
- **状态 schema v3**：`v2 → v3` 自动迁移丢弃旧 `wallpaperDim` 并设 `wallpaperOpacity = 80`（保留主题、壁纸固定、安装记录与历史）；`v1 → v2 → v3` 链路同步更新。
- **壁纸市场国内镜像优先**：默认索引 `MARKET_URL` 改为 `https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json`，回落顺序为 `fastly.jsdelivr.net` → `cdn.jsdelivr.net` → `gcore.jsdelivr.net` → GitHub Pages → `raw.githubusercontent.com` → 本地缓存（见 `src/shared/market.ts`、`skill/SKILL.md`、`docs/vyra-theme-market/README.md`）。

### 测试

- `npm test`：89 例全绿（新增 `wallpaperOpacity` 夹取 / 取整、v2 → v3 迁移、国内镜像候选顺序、`vft wallpaper opacity` CLI 用例；`packs.test.mjs` 断言透明 base / 20% 侧栏 / 84% layer-1 / 不透明 layer-2）。
- `npm run smoke`：43 项全绿（新增壁纸层 `--vyra-wp-opacity` 0.8、宿主 token 精确值、透明度滑杆 42% 实时预览与落盘）。
- 桌面客户端真机验证：天青烟雨壁纸在浅色主界面清晰透出（侧栏薄染、卡片 / 输入区可读、设置对话框不透明），透明度 40% / 80% / 100% 均有明显差异并实时生效；`state.json` 自动从 v2 升到 v3。

## 0.4.0 — 2026-12-24 · 壁纸市场、上传与情绪关怀

**「内置壁纸看不见、没有上传、没有壁纸市场、菜单是英文」真机反馈后的完整迭代**：主题与壁纸解耦，壁纸成为一等公民（内置 / 市场 / 我的上传三种来源），设置页三标签全中文，并内置情绪关怀技能。

### 新增

- **壁纸实体（`WallpaperMeta`）**：`wp.*` 内置、`market.*` 市场下载、`upload.*` 用户上传；主题与壁纸解耦，主题包用 `defaultWallpaper` 声明推荐壁纸（8 套内置包已声明），7 套市场主题由 `MARKET_WALLPAPERS[].theme` 配对。`state` 升到 v2：新增 `wallpaperId`（`null`=跟随主题推荐）、`wallpaperDim`（0–60，默认 24）、`installedWallpapers`；v1 → v2 迁移自动开启壁纸（修掉「内置壁纸默认看不到」）。
- **内置原创壁纸**：8 张中式写意 AI 绘作随插件打包（`assets/wallpapers/*.jpg` + `thumbs/`），离线可用，CC0-1.0；壁纸层按 `WallpaperMeta` 渲染图片或循环视频（`<video autoplay muted loop playsinline>`），叠加 `.vyra-wp-scrim` 蒙版（`--vyra-scrim = wallpaperDim/100`）。
- **上传壁纸 / 视频**：设置 › 壁纸 ›「选择图片或视频…」，支持 JPG / PNG / WebP（≤24 MB）与 MP4 / WebM（≤64 MB），魔数校验，存 `<dataDir>/uploads/`，上传后立即应用；「我的上传」可删除。
- **壁纸市场**：`docs/vyra-theme-market/index.json` 升到 `schemaVersion: 2`，新增 9 条 `wallpapers`（7 图 + 2 段 12 s 循环视频，含 sha256 / 大小 / 缩略图 / 配对主题），`build-market.mjs` 自动产出 `wallpapers/` 与 `wallpapers/thumbs/`；设置页可浏览、点「下载并应用」、已下载可「应用 / 删除」。
- **设置页三标签**（全中文，`lang.ts` 恒返回中文）：**主题**（当前主题卡 + 推荐壁纸缩略图、外观模式、8 张带壁纸缩略图的主题瓦片、官方主题市场）、**壁纸**（当前壁纸卡、开关、跟随主题、遮罩滑杆、上传、筛选：全部 / 内置壁纸 / 我的上传 / 壁纸市场、内置壁纸 8 卡、我的上传、壁纸市场列表）、**自动切换**（开关、心情、触发源、周期、避开最近、历史、情绪关怀说明卡）。页头切换器同样改为壁纸缩略图 + 中文。
- **情绪关怀**：`src/shared/care.ts` 定义 10 种情绪 → 内置主题 + 壁纸 + 安慰话（sad→竹青·竹影清风、anxious→天青·天青烟雨、tired/lonely→琥珀·琥珀光阴、angry/focused→黛蓝·远山黛、happy→落霞·落霞孤鹜、calm→青莲·青莲月雾、festive→朱砂·江花日出、morning→草色·草色烟光）；`vft care <情绪词> [--lock 分钟]`（默认锁定 90 分钟，历史 `trigger=care:<emotion>`）、`vft care --list`；新增 `vft wallpaper list|apply <id|auto|off>|install|upload|remove|dim`。
- **内置技能 `dsh-vyra-mood-care`**：`skill/dsh-vyra-mood-care/SKILL.md`，`installSkillAndShims()` 现在会扫描 `skill/` 下的子目录一并安装到 `<DSH_HOME>/skills/<目录名>/SKILL.md`（目录名与 frontmatter `name` 对齐）。
- **宿主端点**：`POST /api/vyra-theme/state` 支持 `wallpaperId` / `wallpaperDim`（未知壁纸抛 `not-installed` → 400；设置 `wallpaperId` 自动开启壁纸）；新增 `POST /api/vyra-theme/upload`（原始二进制 body）、`POST /api/vyra-theme/wp-install`、`POST /api/vyra-theme/wp-remove`；`GET /api/vyra-theme/asset` 同时服务包内资产、市场已下载壁纸（`<dataDir>/wallpapers/<id>/`）与上传文件（仅 `meta.file` / `meta.thumb`，防越权）。

### 修复（桌面客户端真机验证）

- **设置弹窗透出下层页面**：宿主 token 覆盖层不再把 `--dsw-alias-bg-layer-2` 透明化 —— DSH 用 layer-2 画设置对话框和浮层，半透明会让下层内容透上来、影响可读性；`--dsw-alias-bg-base`（64%）/ `--dsw-specific-sidebar-fill`（66%）/ `--dsw-alias-bg-layer-1`（70%）仍保持半透明，壁纸照样透出。
- **市场错误文案**：设置页不再直接显示 3 个候选 URL 和 `fetch failed` 原始错误，改为中文提示「官方市场暂时连不上（网络受限，或市场索引还没发布）…」；有缓存时显示「刷新失败，正在使用上次获取的市场索引」。
- **切壁纸瞬间仍显示占位渐变**：image 类型壁纸立即写入 `background-image`，`img.onload` 兜底（`src/client/wallpaper.ts`）。
- **子技能目录名**：`skill/mood-care` → `skill/dsh-vyra-mood-care`，与 frontmatter `name: dsh-vyra-mood-care` 一致。

### 测试

- `npm test`：87 例全绿（新增 `care` / `wallpaper` CLI 用例、上传 / 资产 / 删除路由、v2 状态迁移、市场 v2 产物校验、子技能安装）。
- `npm run smoke`：43 项全绿（三标签 DOM、内置 8 壁纸、上传 JPG/MP4、市场图片与视频下载应用、主题配对、`vft care` 联动、零控制台错误）。
- 桌面客户端真机（CDP）：设置页三标签与全中文文案、弹窗不透明、8 张内置壁纸缩略图、市场 9 条（本地静态镜像 `marketUrl` 覆盖）下载/应用/删除、UI 上传 JPG 与 MP4 并应用/删除、`vft care 难过` → 竹青 + 竹影清风 604 ms 内跟随。截图见 [docs/screenshots/v0.4](./docs/screenshots/v0.4)。

### 变更

- 15 套官方主题包升到 `1.1.0`（配色对比度重新校验；`lib/client.js` 79.8 KB / `lib/index.js` 97.5 KB / `lib/cli.mjs` 103.5 KB）。
- `vft market` 输出新增壁纸行。

## 0.3.0 — 2026-12-24 · 重写为「Vyra 主题壁纸商店」

**破坏性重写**：0.2.0 的 `theme.json` 文件主题、个人图库、ComfyUI 生图、代码壁纸、左侧菜单样式、「美人志」皮肤与 22+ CLI 命令全部移除；旧版仍可从 git 历史取回。

### 新增

- **主题引擎**：15 套官方主题包（`pack.json` 纯数据），8 套内置（`official.mist` 默认 / `ripple` / `sage` / `amber` / `aurora` / `lavender` / `mint` / `cinnabar`）+ 7 套市场包（`petal` / `stone` / `lapis` / `tangerine` / `silverrose` / `dawn` / `osmanthus`）；每套含明暗两轨 OKLCH 配色（`accent / bg / tx / sf / sf2 / motion×3`）与渐变壁纸。
- **壁纸层**：`#vyra-theme-wallpaper`，挂在 `[data-shell-overlay]` 首位（没有则 body 首位），双 buffer 600 ms 交叉淡入；支持 `gradient / image / video` 三种声明；壁纸开启时 4 个宿主表面变量自动 `color-mix` 透明化；`prefers-reduced-motion` 与标签页隐藏时暂停视频。
- **自动换肤**：触发源 `mood / time / season / interval`（周期 5/15/30/60/120 分钟）；槽位幂等；候选池 交集 → 并集 → 全池；`avoidRecent`；确定性种子随机；手动/Agent 切换默认锁定 60 分钟；`mood:<m>` 同时持久化 `auto.mood`；历史 50 条。
- **官方自托管市场**：静态 `docs/vyra-theme-market/index.json` + 15 个确定性 `.vyratheme` zip；GitHub Pages → jsDelivr → raw.githubusercontent → 本地缓存（5 分钟 TTL）；下载后 sha256 校验；`revoked` 撤回列表（已装被卸载并回落默认）；`marketUrl` 可指向任意静态镜像。
- **安装器**：条目白名单 + pack schema 校验 + 壁纸引用校验 + 内置包 id 拒绝 + staging 原子换入；单包 ≤16 MB，zip 解析带硬上限（防 zip bomb / 路径穿越 / 重复条目）；内置 `src/host/zip.ts`（store + deflate，无第三方依赖）。
- **宿主端点**：`/api/vyra-theme/{state,apply,tick,install,uninstall,market,asset}`，同源守卫（loopback peer 校验、`trustedHosts`、`sec-fetch-site`、`Origin`、`connection.requestRejection` 委派）。
- **界面**：设置页新增「主题与壁纸」分区（当前主题卡、外观模式、壁纸开关、主题网格、自动切换面板、市场列表）；会话页头新增 Vyra 切换器（胶囊 + 网格弹层）。
- **CLI + Agent**：`vft` 重写为 `list / current / apply / install / uninstall / auto / market`，全部支持 `--json`；随插件安装 `skill/SKILL.md` 与 `bin/vft(.cmd)` 垫片。
- **构建与测试**：`scripts/build.mjs`（esbuild；`lib/client.js` ≤120 KB 硬预算）、`scripts/build-market.mjs`、`scripts/smoke-client.mjs`（无头 Chromium 端到端，35 项检查）；`tests/` 10 个文件 80 例（含真实市场产物逐条安装校验）。

### 变更

- 数据目录沿用 `<DSH_HOME>/dsh-vyra-free-theme`（Web）与 `<DSH_HOME>/vyra-free-theme-desktop`（Desktop）。
- `state.json` 缺 `schemaVersion` 的旧状态按 v0 默认值迁移；损坏时回退 `state.json.bak` → 默认值。
- `dsh.engines.dsh` 提升为 `>=0.2.2-rc.1`；客户端 peer 注入收敛为 `@deepseek-ai/dsh-client-ui-conversation` 与 `@deepseek-ai/dsh-client-locale`；运行时零依赖。
- 包体积：`lib/client.js` 216 KB → 66.8 KB；`lib/cli.mjs` 147 KB → 79 KB。

### 移除

- `theme.json` 文件主题、`themes/`、`locale/`、个人图库上传、ComfyUI / AI 生图、代码壁纸、侧栏样式覆盖、`--profile` 私有配置、美人志（凡人修仙传同人）皮肤与相关素材。

### 修复

- 旧版「四不像」的定位问题：不再同时承担主题编辑器、图库、生图客户端和皮肤包。

### 修复（DSH 桌面客户端真机验证）

- **加载卡死**：宿主 `ctx.theme.overrideTokens()` 会同步 `emit('theme/change')`，原 `theme/change` 监听回调又走 `applyActive() → pushHostTokens() → overrideTokens()`，形成同步无限递归把渲染进程打满（真机卡在「Loading plugins…」）。监听现改为只 `refreshWallpaper()`；`pushHostTokens()` 增加 `pack@version:translucent` 幂等签名，同签名不再重复 `overrideTokens`。冒烟测试新增模拟宿主回归检查。
- **`vft` 垫片误开新窗口**：桌面端 `process.execPath` 是 Electron 主程序，原垫片直接跑 `lib/cli.mjs` 会再拉起一个 DSH 窗口；`vft(.cmd)` 现注入 `ELECTRON_RUN_AS_NODE=1`。
- **CLI 与桌面端读写不同步**：CLI 在任意 cwd（Agent shell / 终端）下原先固定落到 Web 数据目录，改不到桌面端 `vyra-free-theme-desktop/state.json`。垫片现写入 `DSH_VYRA_THEME_PROFILE=desktop`；`resolveDataDir()` 解析顺序改为 `VFT_DATA_DIR` → `DSH_VYRA_THEME_PROFILE` → cwd 位于 `profiles/` 下 → 自动探测（取最近写入 `state.json` 的目录，都没有时桌面版 profile 存在则 desktop）。
- **市场缓存残留**：`market-cache.json` 写入改用临时文件 + `renameSync`，失败时降级复制后删除临时文件，不再遗留 `.tmp-<pid>`。
- 测试：`tests/` 10 个文件 80 例（新增 `paths.test.mjs` 与垫片 profile 断言）；`scripts/smoke-client.mjs` 35 项检查。

## 0.2.0 及更早

见 git 历史（`git log -- plugins/vyra-free-theme`）。