# dsh-vyra-free-theme — DSH 主题与皮肤

[![License](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%3E%3D0.2.0--rc.1%20%7C%20%3E%3D0.2.1--rc.1-2563eb)](#faq)
[![Status](https://img.shields.io/badge/status-private%20%C2%B7%20source--only-lightgrey)](#installation)
[![Version](https://img.shields.io/badge/version-0.2.0-informational)](./package.json)

**简体中文** · [English](README.en.md)

为 DeepSeek Harness 提供可热切换的主题与皮肤：支持内置编译皮肤、`theme.json` 文件主题、自定义明暗配色、品牌位、静态/动图/视频/代码壁纸、左侧菜单样式与个人图库，并保留「官方」外观一键回退。Web 与 Desktop 两种 profile 均可使用。

## 安装

当前版本 **v0.2.0** 处于源码维护状态：`package.json` 标记 `private: true`，已从插件市场下架，不通过 npm 或市场分发，因此不要使用 `dsh plugin add dsh-vyra-free-theme` 从远端安装。请从本仓库源码挂载：

```sh
# 在 dsh-vyra-plugins 仓库根目录执行
dsh plugin --profile web add ./plugins/vyra-free-theme
# DSH Desktop
dsh plugin --profile desktop add ./plugins/vyra-free-theme
```

安装后重启 DSH 并刷新页面。仓库随附构建产物 `lib/`、`themes/`、`assets/`；如果拉取源码后改过 `src/`，先在插件目录执行 `npm install && npm run build`。

更新：`git pull` 后如有源码改动重新 `npm run build` 并重启 DSH，或先 `dsh plugin --profile web remove ./plugins/vyra-free-theme` 再重新添加。卸载：

```sh
dsh plugin --profile web remove dsh-vyra-free-theme
```

**DSH 版本要求**：`dsh.engines.dsh` 与 peer 依赖要求 `>=0.2.0-rc.1 || >=0.2.1-rc.1`。不满足版本要求的 DSH 无法安装或加载。

## 可选外观

| 选择 ID | 来源 | 说明 |
|---|---|---|
| `official` | 内置选项，默认 | 恢复 DeepSeek Harness 官方品牌、背景与 favicon，保留主题切换器与官方明暗配色 |
| `meirenzhi` | 内置编译皮肤 | 凡人修仙传 · 美人志：绯红鎏金明暗配色、浮层毛玻璃与氛围动画，内置 6 张壁纸 |
| `lumii` | 随包文件主题（`themes/lumii/theme.json`） | 暖色明暗配色、圆角、半透侧栏与覆盖设置，可作为自制主题的起点 |
| 任意合法 ID | 用户文件主题 | 放在数据目录 `themes/<id>/theme.json`，启动时发现并注册 |

- **`official`**：撤销扩展主题的品牌、背景与 favicon，恢复官方外观；不会改动你的浅色/深色/跟随系统偏好。
- **`meirenzhi`（凡人修仙传 · 美人志）**：**非官方粉丝作品**，与《凡人修仙传》版权方无关联、未获授权。内置 6 张壁纸（「云台雅集」合照与慕沛灵、紫灵、南宫婉、南宫阙、银月）均为 AI 生成同人画作；品牌图标采用产品主人提供的图样，BEAUTY 徽章由 HTML/CSS 绘制，萤火粒子由 CSS 伪元素与径向渐变绘制，不含官方素材。文案标语为「云鬓花颜 · 霞衣夜月 · 凡尘问道」。
- **`lumii`**：schema v1 文件主题，作者 lanxiake，版本 0.1.0；暖色明暗配色、`radius-lg` 12px、通透度 Web 55 / Desktop 72、侧栏 `frost` 包，`coverage` 为 `{ shell: true, scopes: ["sidebar"] }`，标语「天亮了，今天开场。」。
- 每套主题自带明暗配色并跟随「外观配色」（浅色 / 深色 / 跟随系统）自动切换。

## 个性化面板与个人图库

点击主题卡片旁的齿轮打开该主题的个性化面板；切换主题时面板跟随切换并实时预览，窄窗口下与主题列表上下堆叠。面板直接提供以下 4 个字段（其余 `theme.json` 字段通过编辑文件或 CLI 配置）：

| 字段 | 能做什么 | 默认值 |
|---|---|---|
| **壁纸** | 在主题内置精选（如美人志的 6 张壁纸）与「个人图库」之间选择，可删除图库图片 | 主题自带默认值或 `null` |
| **品牌名称** | 替换窗口/页面显示的品牌名，中文、英文各一份（各 ≤ 60 字） | 主题 `brand.title` 或 `name` |
| **标语** | 新会话页引导语，中文、英文各一份（各 ≤ 40 字） | 主题 `brand.slogans` |
| **面板通透度** | 0–100%，联动面板、壁纸遮罩与模糊；0% 壁纸完全透出，100% 完全遮蔽 | 美人志：Web 35 / Desktop 66；其他主题见 `translucency`，默认 Web 55 / Desktop 66 |

说明：

- 修改立即生效，停顿约 0.5 秒自动保存；双标签页同步，离线时写入控件禁用并给出重试，冲突时提示「保存失败」而不是静默覆盖；恢复默认只重置该主题的非默认字段，并在确认弹窗中列出将重置的项目。
- 「恢复默认」只在存在覆盖值时显示；Desktop 使用页面内 `<dialog>` 确认，Web 使用浏览器原生确认框。
- **文字可读性**：通透度降低时文字承载区域保留可读衬底（文字地板）；美人志在 Web 默认 35% 及以下不引入壁纸模糊与全局玻璃，35% 以上模糊平滑上升，100% 时到 12px。
- **恢复模式**：配置文件损坏时面板进入只读恢复提示，确认后只重建索引、隔离坏文件，不删除个人图库中的图片。
- **面板布局**：`wallpaper` 网格前 18 张图库项直接显示，其余折叠在「还有 N 张未显示」按钮后。

### 个人图库上传规则

- 支持一次多选，逐张上传并逐张播报进度与失败原因；图库没有数量上限，所有主题共用一份。
- 接受 PNG / JPEG / WebP / GIF；单张 ≤ 20MB、像素 ≤ 4000 万，GIF ≤ 1200 万像素；拒绝动画 WebP 与 SVG。
- 删除被引用的图片或清空图库前，会先列出所有受影响的主题与字段，确认后执行；服务器依据可信元数据重建资源路径，绝不按请求中的原始文件名拼路径。

## theme.json（schema v1）

用户主题位于 `<数据目录>/themes/<id>/theme.json`，目录名必须等于 `id`。`theme.json` 是唯一真相，CLI 只是对它的谨慎编辑。校验采用 fail-closed：任何问题都会带稳定错误码与路径报告，存在问题的主题不会被注册，但会在主题目录响应的问题列表中暴露，不会影响其他主题。内置主题位于包的 `themes/<id>/theme.json`，只读；若用户主题与内置主题 ID 冲突，内置主题优先。

顶层只接受以下字段（未知字段报错）：

| 字段 | 说明 |
|---|---|
| `schema` | 必须为 `1` |
| `id` | 2–40 位小写字母/数字/连字符，以字母开头 |
| `name` | `{ zh, en }` 两个非空字符串，各 ≤ 60 字 |
| `author` / `version` | 可选元信息 |
| `brand` | `{ title?, mark?, favicon?, slogans?, heroMark? }`；`title` 为 `{zh,en}`，`slogans` 为 `{zh,en}`（各 ≤ 40 字），`mark`/`favicon`/`slogans` 均为主题内资源或内联数据；`heroMark` 取 `auto`（有 `mark` 用图，否则中性圆环）/ `ring` / `text` / `none` |
| `colors` | 必填 `{ light, dark }`，两侧必须声明完全相同的令牌集合；令牌名匹配 `--[a-z0-9-]+`，值 ≤ 64 字；`--dsw-alias-bg-base` 必填且为 `#RRGGBB`；随动令牌（`--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1/2/3`、`--dsw-alias-bg-module-platform`、`--dsw-specific-sidebar-fill`）必须是 `#RRGGBB`，才能按通透度换算 alpha |
| `shape` | 可选令牌表，值均为 ≤ 64 字字符串（如 `--dsw-alias-radius-lg`） |
| `translucency` | `{ web?, desktop?, baked? }`，0–100；默认 `web: 55`、`desktop: 66`；`baked` 只能给随动令牌且值为 0–100 |
| `wallpaper` | 静态 `image`、动图 `animated`、视频 `video` 或代码 `code`；见下 |
| `coverage` | `{ shell: boolean, scopes: ("sidebar" \| "topbar" \| "rightpanel")[] }`，默认 `{ shell: false, scopes: ["sidebar"] }` |
| `sidebar` | `{ pack?, surface?, blur?, radius?, density?, icon?, states?, divider?, background? }`；`pack` 为 `inherit` / `frost` / `hairline` / `obsidian` / `neon`，`surface` 为 `inherit` / `solid` / `frost` / `wallpaper` / `custom`，`density` 为 `compact` / `cozy` / `comfortable`，`blur` 0–24 整数，`radius` 为 `{ card, item }`（各 0–32 整数），`icon` 为 `{ light, dark }`，`states` 为状态颜色覆盖，`divider` 为 `{ color, style? }`（`solid`/`dashed`/`none`），`background` 为 `{ light, dark? }` |
| `decorations` | 可选数组，主题装饰扩展 |

### 壁纸类型

- **`image`**：`{ kind: "image", light?: { src, ... }, dark?: { src, ... } }`，至少声明一侧；图片扩展名支持 `.webp`、`.png`、`.jpg`、`.jpeg`、`.avif`、`.gif`。
- **`animated`**：结构同图片，但只接受 `.gif` 与 `.webp` 动图。
- **`video`**：`{ kind: "video", light?, dark? }`，每一侧为 `{ src, poster?, overlay?, blur? }`；`src` 必须是 `.mp4` 或 `.webm`，`poster` 为可选图片路径；播放器静音循环，带 poster 与明暗切换；`prefers-reduced-motion` 下停止播放。
- **`code`**：`{ kind: "code", entry }`，`entry` 必须是主题目录内的 `.js` 文件；运行时以仅允许脚本的沙箱 iframe 挂载，并带 watchdog 回退。
- 资源路径相对于主题目录，通过 `/dsh-vyra-free-theme/theme/<themeId>/<path>` 提供；主题内图片与视频不会越出主题目录。

## 侧栏、覆盖范围与运行时

- **侧栏预设**提供 5 种配色包，另可逐项覆盖表面、模糊、圆角、密度、图标色、交互状态色、分隔线与自定义背景；未指定的值从主题自身配色推导。运行时给侧栏交互元素打独立属性，再按主题作用域生成 CSS，避免依赖会随上游构建变化的 css-module 类名。
- **覆盖范围** `coverage.scopes` 控制主题覆盖哪些区域（`sidebar`、`topbar`、`rightpanel`）；`coverage.shell` 控制是否覆盖外壳。
- **壁纸层**：静态/动图经 `body::before` 绘制；视频使用真实 `<video>` 节点；代码壁纸使用沙箱 iframe。切换到无图主题或 `official` 时卸载对应层。
- **Desktop**：通过 cwd 是否为 `$DSH_HOME/profiles/desktop` 识别 profile。Windows Desktop（`html[data-windows-titlebar]`）下外壳使用不透明皮肤底色，壁纸只在会话区显示；全屏右栏面板与插件面板使用实色皮肤底，不透出壁纸，滚动渐隐接缝被移除以免产生叠层；`prefers-reduced-motion` 下关闭氛围动画。
- **品牌位**：`sidebar.brand.mark` / `sidebar.brand.name` 与 `conversation.hero.brand.mark` 由主题的 `brand` 配置驱动。

## 切换器与选择

侧栏底部注册 `sidebar.footer.action` / `skins-switcher`（order 4），中英文标签分别为「主题切换」与「Theme Switcher」。弹层包含：

1. **外观配色**：浅色、深色、跟随系统，调用官方主题服务，与「设置 → 通用 → 外观」保持同步。
2. **选择皮肤/主题**：`official` 排第一，其后为内置编译皮肤、随包文件主题与用户主题，附齿轮按钮打开当前主题的个性化面板。点击立即切换并持久化，弹层保持打开。

选择规则与持久化：

- 无任何已保存选择时默认 `official`。
- 宿主在 `selection.json` 中保存 `{ skinId, updatedAt }`，这是权威来源；`?skin=<id>` 深链优先于已保存选择，`?skin=default` 作为历史别名映射到 `official`。
- 本地 `localStorage` 键 `dsh-vyra-free-theme:active` 作为宿主选择尚未同步时的回退；宿主选择在文件主题延迟加载完成后重新采纳，未知或已移除的主题 ID 会被忽略并回到可用选择。
- URL 示例：`/?skin=official`、`/?skin=lumii`、`/?skin=meirenzhi` 或任意用户主题 ID。

## 数据目录与迁移

| profile | 数据目录 | 旧目录一次性复制来源 |
|---|---|---|
| Web | `$DSH_HOME/dsh-vyra-free-theme/` | `$DSH_HOME/dsh-skins` |
| Desktop | `$DSH_HOME/vyra-free-theme-desktop/` | `$DSH_HOME/dsh-skins-desktop`，其次 `$DSH_HOME/dsh-skins` |

- 旧数据只在目标目录不存在时复制一次：先复制到同父级临时目录，再原子重命名为目标目录；**不移动、不修改旧目录**，此后新旧目录独立。复制失败时不留下半成品目录。
- 数据目录内容：`themes/<id>/theme.json`（用户主题与资源）、`selection.json`（当前选择）、`state.json`（个性化覆盖与图库元数据）、`assets/u_<hex>.<ext>`（上传的图库文件）、`quarantine/`（恢复模式隔离的坏文件）。
- 所有写入串行化并带 revision；并发写入按字段合并，冲突返回 409 并提示重试；配置与图库位于数据目录，与插件安装目录物理隔离，升级或重装插件不会删除它们。

## CLI（vft）

`vft` 是面向人类与 Agent 的主题编辑工具。包内 `bin/vft` 是 POSIX 启动脚本；Windows 或直接用 Node 时可运行 `node cli/vft.mjs`（或构建后的 `node lib/cli.mjs`）。所有命令支持 `--json` 与 `--profile web|desktop`（默认按数据目录存在情况推断）。

```text
vft theme list|show|create|rename|delete|apply|reset|export|import
vft wallpaper list|add|set|gen|video
vft sidebar list|set|tune
vft colors suggest <id> [--apply] [--seed #RRGGBB]
vft brand set <id> --title … --title-en … --slogan … --mark …
vft appearance set <id> --translucency-web 45 --coverage-shell on --scopes sidebar
vft theme check [id…] [--json]
vft reset
```

常用语义：

- `theme create --from <id> --id <new>`：以内置或用户主题为模板创建用户主题；`theme apply <id>` 写入 `selection.json`；`theme reset <id>` 只清该主题的个性化覆盖；`theme delete` 需要 `--force`；`theme export` / `theme import` 在目录间导入导出主题。
- `theme check`：校验主题并为配色打分，低于门禁阈值或存在错误时退出码为 2。
- `wallpaper add/set`：把图片加入主题并设置明暗两侧；`wallpaper list` 查当前壁纸。另有未列在顶层帮助中的 `wallpaper recipes`、`wallpaper art`、`wallpaper anim` 子命令：`recipes` 列出程序化图形配方，`art` 生成静帧，`anim` 生成动态壁纸（需 `ffmpeg`，可用 `--ffmpeg` 或 `FFMPEG_PATH` 指定）。
- `wallpaper gen`：调用本机 ComfyUI 运行 Qwen-Image 文生图；地址与认证取 `COMFYUI_URL` / `COMFYUI_AUTH` 或 `--comfy-url` / `--comfy-auth`。
- `wallpaper video`：调用本机 ComfyUI 运行 HunyuanVideo 1.5 图生视频；输入为主题现有图片或 `--image`，可传 `--prompt`、`--seconds`、`--fps`、`--size`、`--seed`，输出 `.mp4` 与海报图并写回 `theme.json`。
- `sidebar list/set/tune`：查看/设置侧栏包并微调模糊、圆角、密度与图标色；`colors suggest` 给出配色建议；`brand set` 修改品牌信息；`appearance set` 修改通透度与覆盖范围；`vft reset` 回官方主题。
- 退出码：`0` 成功；`2` 校验或配色门禁未通过；`3` 需要确认或缺少依赖（例如找不到 `ffmpeg` / ComfyUI）；`1` 一般错误。

## HTTP 路由与安全

插件在宿主注册以下本地路由，所有请求先经过 DSH 浏览器信任栅栏：

| 方法 | 路径 | 作用 |
|---|---|---|
| GET / PATCH | `/dsh-vyra-free-theme/config` | 读取快照 / 按字段操作修改个性化与图库，带 revision 检查 |
| GET | `/dsh-vyra-free-theme/themes` | 返回已发现且校验通过的文件主题与问题列表 |
| GET（前缀） | `/dsh-vyra-free-theme/theme/<themeId>/<path>` | 提供文件主题目录内资源，路径经过严格校验 |
| GET / POST | `/dsh-vyra-free-theme/selection` | 读取 / 写入宿主当前主题选择 |
| POST | `/dsh-vyra-free-theme/recovery` | 确认恢复模式：重建索引并隔离坏文件 |
| GET / POST | `/dsh-vyra-free-theme/library` | 读取快照 / 上传图库图片 |
| DELETE（前缀） | `/dsh-vyra-free-theme/library/<assetId>` | 删除图库图片，返回受影响的主题列表 |
| GET（前缀） | `/dsh-vyra-free-theme/assets/<file>` | 提供内置壁纸与图库资源 |

信任栅栏要求请求来自本地可信来源：`Host` 为 loopback 时必须来自 loopback TCP 对端；其他主机必须在宿主提供的 `trustedHosts` 中；拒绝 `Sec-Fetch-Site: cross-site`，有 `Origin` 时必须与 `Host` 同源；若官方 `connection.requestRejection` 可用则优先调用，判定异常或抛错时 fail-closed 返回 403。JSON 配置响应带 `no-store`，资源响应带不可变缓存策略；上传有大小上限与魔数、像素校验，所有路径由服务端可信元数据重建。路由在 `webServer` 就绪后挂载，挂载失败不会阻止插件其他部分启动。

## 构建与测试

```sh
npm run build          # 构建 lib/client.js、lib/index.js、lib/cli.mjs
node cli/vft.mjs --help
npm test               # node --test tests/*.test.mjs
npm run verify:colors  # 配色检查
npm run check          # build + 语法检查 + test + verify:colors
```

同步或校验本 README 与英文版的一致性：

```sh
node scripts/verify-readme-pairing.mjs --write   # 编辑完两份 README 后写入哈希
node scripts/verify-readme-pairing.mjs           # 校验 README.i18n.yaml 是否匹配
```

## FAQ

**支持哪些 DSH 版本？**
`package.json` 的 `dsh.engines.dsh` 与 peer 依赖声明为 `>=0.2.0-rc.1 || >=0.2.1-rc.1`。低于该范围的 DSH 不满足依赖门槛；未明确验证的同系列后续构建不作额外承诺。

**支持 Desktop profile 吗？**
支持。Web 与 Desktop 使用独立安装与独立数据目录，互不影响。Windows Desktop 采用实色外壳 + 会话区壁纸的形态，并适配全屏右栏/插件面板；其他桌面平台按 Web 形态回退。

**为什么没有「检查更新」按钮？**
更新职责不在主题切换器内：本插件不内置自更新器。源码状态下通过 `git pull`、重建并重启 DSH 更新。

**怎么彻底回到官方界面？**
在切换器中选择「DeepSeek Harness（官方）」，或打开 `/?skin=official`（或 `vft reset`）。它撤销扩展主题的品牌、背景与 favicon，保留切换器，也不会改动浅色/深色/跟随系统偏好。

**为什么 0% 时侧栏和输入框还留着一块底色？**
那是文字可读性衬底：侧栏列、输入框与文字承载区始终保留最低衬底，保证壁纸暴露区文字可读；0% 的语义是「除文字衬底外全透」。

**外观偏好在不同浏览器间同步吗？**
在 DSH 所在机器的本地浏览器中，选择与个性化由 Host 持久化并共享；远程浏览器会保留本地 `localStorage` 回退，数据由宿主同步后以宿主为准。

**个性化配置会随升级丢失吗？**
不会。主题、选择、覆盖与图库都在 `$DSH_HOME` 对应的数据目录，升级/重装只替换插件安装目录。磁盘级损坏时恢复模式会重建索引并隔离坏文件，不删除图库图片。

## 已知边界

- 不要同时启用多个会修改 body 背景、品牌位或 favicon 的视觉皮肤插件，它们可能互相覆盖。
- `meirenzhi` 为未授权粉丝作品，内置 6 张壁纸为 AI 生成同人图，与《凡人修仙传》版权方无关联；如涉及版权问题请自行评估使用场景。
- 代码壁纸运行在 `allow-scripts` 沙箱 iframe 中，只应加载信任的 `.js` 文件；其余壁纸与用户上传图片经魔数/像素校验，但上传内容仍需自行确权。
- 动画与视频壁纸遵循 `prefers-reduced-motion`，此时动画/视频停止，仅显示静态海报或背景。
- `wallpaper gen` / `wallpaper video` 依赖本机可访问的 ComfyUI 及对应模型/工作流，`wallpaper anim` 依赖 `ffmpeg`；缺失时 CLI 以退出码 3 提示而不会生成假文件。
- Windows Desktop 的已知取舍：全屏右栏面板为实色皮肤底，不透出壁纸；非 Windows Desktop 未启用该项外壳对齐。

## License

[MIT](./LICENSE)

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
