<div align="center">

<img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/icon.svg" alt="dsh-music-panel" width="96" height="96" />

# dsh-music-panel

**在 DeepSeek Harness 里，把本地曲库、在线音乐和自建服务器装进一台播放器。**

本地音乐 · 网易云 · QQ 音乐 · 酷狗（含酷狗概念版）· 波点 · 汽水 · Navidrome / Subsonic
歌词 · Folia 歌词舞台 · 在线歌单 · 播放统计 · 音量均衡 · 均衡器

[![npm](https://img.shields.io/npm/v/dsh-music-panel.svg?color=%235686fe)](https://www.npmjs.com/package/dsh-music-panel)
[![release](https://img.shields.io/badge/release-0.42.0-5686fe)](https://github.com/Aliboder/dsh-music-panel/releases)
[![CI](https://github.com/Aliboder/dsh-music-panel/actions/workflows/ci.yml/badge.svg)](https://github.com/Aliboder/dsh-music-panel/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/dsh-music-panel.svg)](LICENSE)

[安装](#安装) · [功能](#功能) · [快速开始](#快速开始) · [配置与接口](#配置与接口) · [截图](#截图) · [隐私与边界](#隐私与边界) · [English](README.en.md)

<img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/library-grid.webp" alt="dsh-music-panel library" width="100%" />

</div>

**简体中文** · [English](README.en.md)

---

## 为什么是它

大多数音乐插件只做到“能播”。dsh-music-panel 想做的是一台**真正属于 DSH 的播放器**：本地曲库、在线平台、歌词舞台、缓存和播放统计共享同一套界面与队列，不用在应用之间来回切换。

- **一个队列，所有来源**：硬盘、网易云、QQ、酷狗（含概念版）、波点、汽水、Navidrome 的歌可以排在一起，切来源不会清空正在播放的队列。
- **像播放器，不像文件列表**：专辑网格、可拖拽队列、断点续播、播放统计、深浅色宿主主题、键盘快捷键。
- **歌词不只是滚动**：14 种可选的 Folia 歌词舞台，逐字时间线、翻译 / 罗马音、封面取色主题和动态背景；默认「莫奈」，支持随机轮换。
- **在线歌单像本地一样顺**：扫码登录后浏览云端歌单、喜欢、最近播放、推荐和云盘；歌单缓存、预取、后台刷新都在。
- **曲库能自己维护**：在线匹配标签和封面、校准歌词、检测重复、删除进回收站，不需要打开第三方工具。
- **Agent 也能点歌**：内置 `music_control` 工具，模型可以按歌名/歌手播放、暂停、上一首/下一首。
- **数据留在本机**：Cookie、缓存和播放记录由 Host 保存在本地，浏览器端不直连外部域名。

> 歌词舞台、背景、歌词解析与部分在线架构大量参考并移植自 **[Folia](https://github.com/chthollyphile/folia-major)**。完整归属见 [Credits](#credits)。

## 功能

| 模块 | 你能做什么 |
| :--- | :--- |
| **本地音乐** | 多目录扫描、歌曲 / 专辑 / 歌手 / 文件夹 / 喜欢 / 统计、续播、回收站、右键查看详细信息。 |
| **在线音乐** | 网易云、QQ、酷狗 / 酷狗概念版、波点、汽水；扫码登录、云端歌单、推荐、云盘、VIP 识别。 |
| **Navidrome** | 连接自建 Navidrome / Subsonic，搜索、播放、歌词、封面、收藏与歌单。 |
| **歌词** | LRC / KRC / QRC / YRC / TTML / VTT、逐字高亮、翻译、罗马音、偏移与字号。 |
| **Folia 舞台** | 14 种歌词样式、封面取色、动态背景、逐字时钟，支持随机轮换。 |
| **播放体验** | 10 段均衡器、AutoEQ、EBU R128 音量均衡（ReplayGain 模式）、智能过渡（crossfade）、音频焦点避让。 |
| **整理** | 在线补全标签、替换封面、匹配歌词、重复检测、批量收藏 / 歌单。 |
| **DSH 原生** | 侧栏入口、输入框上方歌词条、会话内播放、`music_control` 工具、宿主主题与设置页。 |

## 安装

**要求：DSH Web / Desktop。** 插件需要浏览器载体播放音频，并依赖 DSH 提供的网络与存储。

### 插件市场（推荐）

在 DSH **插件市场**搜索 **dsh-music-panel**，或让 Agent 执行：

```text
plugin_manager install_bundle dsh-music-panel
```

### npm

在 DSH profile 目录下：

```bash
pnpm add dsh-music-panel
```

安装后**完整退出并重启 DSH**。npm 包：<https://www.npmjs.com/package/dsh-music-panel>

## 快速开始

**本地音乐**：左侧栏打开音乐 → 设置 → 音乐库 → 添加文件夹 → 扫描 → 双击播放。

**在线音乐**：顶栏切到网易云 / QQ / 酷狗 / 波点 / 汽水 → 设置 → 在线 → 扫码登录。未登录也可以播放平台免费曲目。

**Navidrome**：设置 → 在线 → Navidrome → 填写服务器地址与账号 → 连接。
需要完整曲库时勾选「保存密码，启用完整曲库」；默认使用随机采样的全部歌曲。

**设置页**：共 7 个页签 —— 外观、歌词、播放、在线、音乐库、存储、关于。

## 配置与接口

### 配置项

安装种子来自 profile 的 `cordis.patch.yml`（`id: music` 行）；用户从设置页保存后写入
`$DSH_HOME/music/settings.json`（默认 `~/.dsh/music/settings.json`），已保存值优先于种子。

| 键 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `roots` | `[]` | 本地音乐目录列表（最多 32 个） |
| `hiddenRoots` | `[]` | 在侧栏隐藏的目录（必须是 `roots` 的子集） |
| `depth` | `4` | 扫描深度，范围 0–8 |
| `extensions` | `mp3, flac, m4a, wav, ogg, oga, opus, aac, mp4` | 扫描的扩展名；空表示默认列表；支持的扩展名为 `mp3, flac, m4a, wav, ogg, oga, opus, aac, mp4, m4b` |
| `cacheDir` | `''`（插件数据目录下的 `cache/`） | 媒体缓存目录，支持 `~`；切换后旧目录缓存不会自动迁移 |
| `watchFolders` | `false` | 监视已导入文件夹并在变化时自动重新扫描 |
| `dshHome` | `$DSH_HOME` 或 `~/.dsh` | 数据根目录覆盖（仅在 patch 种子中读取） |
| `onlineQuality` | 固定 `standard` | 在线音质目前固定为标准，没有用户可选项 |

在线缓存（音频/封面/歌词）默认关闭，可在设置 → 存储里开启并设置上限（默认 5 GB，0 为不限）。

### Agent 工具

**`music_control`**：由宿主注册给模型的工具，面板无需打开（操作会排队约 2 秒内由播放器应用）。

| 参数 | 取值 | 说明 |
| :--- | :--- | :--- |
| `action` | `play` / `pause` / `next` / `previous` | 播放、暂停、下一首、上一首 |
| `query` | 字符串 | `play` 时按歌名或歌手查找 |
| `source` | `local` / `netease` / `qq` / `kugouLite` / `bodian` / `qishui` / `navidrome` | 来源，默认 `local`；在线源未登录只播免费曲目 |

### HTTP 接口

宿主通过 DSH `webServer` 注册 `/music` 前缀；**仅允许本机回环访问并做同源校验**（远程访问被拒绝，跨站请求返回 403）。所有文件路径参数都会重新校验是否位于已配置的 `roots` 内。

| 范围 | 代表路由 |
| :--- | :--- |
| 配置与曲库 | `GET/POST /music/config`、`GET /music/browse`、`GET /music/library`、`GET /music/library/revision`、`GET /music/stream`（支持 Range）、`GET /music/cover` |
| 歌词 | `GET /music/lyrics`、`/music/lyrics/search`、`/lyrics/fetch`、`/lyrics/save`、`/lyrics/auto`、`/lyrics/choice`、`/lyrics/import`、`/lyrics/calibrate`、`/lyrics/match-apply`、`/lyrics/pure-music`、`/lyric-match/*` |
| 播放与状态 | `/music/state`、`/music/play`、`/music/playback`、`/music/position`、`/music/stats`、`/music/control/pending`、`/music/audio-focus/*` |
| 管理与数据 | `/music/favorites`、`/music/playlists`、`/music/remove`、`/music/trash`、`/music/trash/restore`、`/music/tags`、`/music/replaygain`、`/music/online-search`、`/music/data`、`/music/data/clear`、`/music/data/export-lyrics`、`/music/reveal`、`/music/reveal-dir`、`/music/eq/presets` |
| 在线平台 | `/music/online/*`：`providers`、`search`、`stream`、`login/*`、`account*`、`liked`、`my-playlists`、`cloud`、`discover`、`album`、`artist`、`cover`、`cache*`、`lyric*`、`navidrome/login`、`subsonic-cover`、`report-playback` 等 |
| 静态资源 | `/music/assets/lyric-style-thumbs/*`、`/music/assets/icu-folia/*` |

## 截图

| 本地曲库 | 播放页 |
| :---: | :---: |
| <img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/library-grid.webp" alt="Local library" /> | <img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/now-playing-lyrics.webp" alt="Now playing" /> |

| 播放队列 | Folia 歌词舞台 |
| :---: | :---: |
| <img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/queue.webp" alt="Queue" /> | <img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/folia-stage.webp" alt="Folia stage" /> |

## 隐私与边界

- Cookie、token、缓存、登录数据和播放记录保存在 `$DSH_HOME/music/`（默认 `~/.dsh/music/`）；在线请求由 Host 代理，`/music` 接口仅限本机回环访问并拒绝跨站请求。
- Navidrome 默认只保存盐化 token；勾选「保存密码，启用完整曲库」会把密码以明文额外写入本机登录数据 `sessions.json`（权限 0600），且原生接口是 Navidrome 的内部接口，可能随版本变化，请只在可信设备上使用。
- 在线平台使用非官方接口，可能失效、限流或改版；失败会在界面提示，不影响本地播放。
- 曲库扫描与歌单各最多保留 5000 首；超出时界面会提示只显示前 5000 首。
- Folia 的 Automix（节拍 / 分轨）引擎尚未接入播放链路，目前过渡只有 crossfade 模式；部分分析模块（响度均衡、节拍/鼓点分析等）已移植用于音量均衡与动感效果。
- 平台图标仅用于平台识别，商标归各平台所有。

## 开发

本仓库是发布快照：根目录直接可运行（`index.js` + `client.js` + `src/host/`），根目录不含构建脚本和测试目录。
上游开发树在 `source/`：

```bash
cd source
npm install
npm run build        # scripts/build-client.mjs：由 src/client/** 生成 client.js
npm run check        # 语法检查、i18n key 检查、各产物 --check
```

`source/package.json` 的 `npm test` 指向的 `test/` 目录未随本快照提供；根目录发布快照版本为 0.42.0，`source/package.json` 为 0.43.0，实际发布以根目录为准。`source/src/` 包含客户端、Folia 移植层与宿主源码，根目录 `src/host/` 是发布快照的宿主半边。详见 [SOURCE.md](./SOURCE.md)、[中文使用详情](docs/使用详情.md) 与 [English usage details](docs/使用详情-英文.md)。

## Credits

本项目**大量参考并移植了 [Folia](https://github.com/chthollyphile/folia-major)**（folia-major-main，AGPL-3.0-only）的代码：

- src/folia/**：歌词舞台、背景、逐字歌词渲染；
- src/client/utils/lyrics/**：歌词解析、staff / 副歌 / 行过滤、icu-folia 分词；
- 在线层的能力位、注册表、统一门面和失败分类参考了 Folia 的架构；
- 移植只改宿主边界（React props、播放时钟、主题、音频带、存储 / worker shim），渲染与解析尽量保持上游原样。

平台接口、AutoEQ 数据和其他第三方来源见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

## License

[AGPL-3.0-only](LICENSE) © Aliboder。
因为包含 Folia 的 AGPL 移植代码，本项目整体保持 AGPL-3.0-only。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
