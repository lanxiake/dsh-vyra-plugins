---
name: dsh-vyra-free-theme
description: 切换 DSH 的 Vyra 主题与壁纸（内置 4 套精选主题 + 官方原版 + 跟随壁纸取色、21 张随包内置壁纸 = 10 组现代唯美背景静图 + 10 组霓虹点亮终帧 + 默认雨夜窗台动态、19 段官方动态视频在壁纸市场点击下载、旧版壁纸市场、本地上传、顶部快捷切换器壁纸缩略图条、自动换肤、对话情绪自动关怀与顶部提示）。用户说“换个主题 / 换成 XX 心情的配色 / 回到官方原版 / 主题跟着壁纸颜色走 / 换个壁纸 / 换动态壁纸 / 壁纸关掉 / 上传壁纸 / 开自动换肤 / 心情不好换个壁纸 / 关掉情绪关怀”时使用。通过 `vft` 命令读写状态，不要手改 state.json；情绪关怀场景同时参考 `dsh-vyra-mood-care` 技能。
---

# Vyra 主题壁纸（vft 0.4.8）

`vft` 是 `dsh-vyra-free-theme` 的命令行入口，装在 `<DSH_HOME>/dsh-vyra-free-theme/bin/vft`
（Windows 为 `vft.cmd`；桌面端即 `C:\Users\<你>\.dsh\dsh-vyra-free-theme\bin\vft.cmd`）。PATH 里没有就直接用完整路径。
所有命令都支持 `--json`，**脚本或 Agent 一律加 `--json`**，从 stdout 读一个 JSON 对象，出错时退出码为 1 且 stderr 有原因。

数据目录：`<DSH_HOME>/dsh-vyra-free-theme/`（桌面端为 `vyra-free-theme-desktop/`）。
宿主（浏览器半侧）每 2 秒轮询一次 `state.json`，所以 CLI 改完主题/壁纸界面会自己跟着变，不需要刷新。

## 常用操作

| 用户意图 | 命令 |
| --- | --- |
| 看看有哪些主题 / 模式 / 壁纸、现在是哪套 | `vft list --json` / `vft current --json` / `vft wallpaper list --json` |
| 换成指定精选主题 | `vft apply official.cinnabar --json`（4 套：ripple 天青 / lavender 青莲 / amber 琥珀 / cinnabar 朱砂） |
| 回到 DSH 官方原版（不染色、不叠加壁纸） | `vft apply official.native --json` |
| 主题跟着壁纸配色自动变 | `vft apply auto.wallpaper --json` |
| 按心情换主题（算法从 4 套里挑一套） | `vft apply mood:calm --json` |
| 情绪关怀：按具体情绪换主题 + 壁纸 + 安慰话 | `vft care 难过 --json`（见 `dsh-vyra-mood-care` 技能） |
| 换指定壁纸 / 跟随主题 / 关闭壁纸 | `vft wallpaper apply wp.ink-bamboo --json` / `auto` / `off` |
| 上传本地图片或视频当壁纸 | `vft wallpaper upload D:\pics\sea.jpg --json`（同时应用） |
| 从壁纸市场下载并应用 | `vft wallpaper install market.petal --json`；官方动态视频如 `vft wallpaper install market.star-whale-video --json`（不随插件包分发，点击/按需下载） |
| 删除已上传 / 已下载的壁纸 | `vft wallpaper remove upload.xxx --json`（内置不可删） |
| 调整壁纸透明度（越大越清晰，0 只剩主题底色） | `vft wallpaper opacity 60 --json`（0–100） |
| 这几天先别自动换掉 | `vft apply official.ripple --lock 720 --json`（分钟） |
| 看市场里有什么（主题目录 + 壁纸） | `vft market --json`（加 `--refresh` 强制拉取） |
| 开 / 关自动换肤 | `vft auto on` / `vft auto off` |
| 设定自动换肤的心情 | `vft auto mood festive --json` |
| 自动换肤的周期 | `vft auto interval 30 --json`（只接受 5/15/30/60/120） |
| 自动换肤的依据 | `vft auto triggers mood,time --json`（mood / time / season / interval 任意组合） |
| 当前自动设置 | `vft auto status --json` |

`vft apply` 的值可以是：
- 4 套精选内置主题：`official.ripple` 天青（默认）、`official.lavender` 青莲、`official.amber` 琥珀、`official.cinnabar` 朱砂；
- 2 种特殊模式：`official.native` 官方原版（回到 DSH 原生界面）、`auto.wallpaper` 跟随壁纸（按当前壁纸主色实时生成主题配色）；
- 心情：`mood:calm | focus | energetic | warm | melancholy | festive`（在 4 套精选主题里挑一套，并立刻换成心情匹配的壁纸；同场景有动态视频时优先视频）。

壁纸 id 前缀：
- `wp.*` 随包内置 21 张（20 张现代唯美背景/霓虹静态图 + 默认动态，离线可用）：
  - 4 张精选主题配对：`wp.deepsea-library` 深海书房（天青）/ `wp.moonlit-rooftop` 月夜天台（青莲）/ `wp.autumn-glasshouse` 秋日暖房（琥珀）/ `wp.seaside-train` 海边列车（朱砂）；
  - 默认动态壁纸：`wp.rain-window-video`「雨夜窗台 · 动态」（5.1 秒固定机位无缝循环，配套静态图 `wp.rain-window`）；
  - 其余背景静态图：`wp.star-whale`、`wp.aurora-cabin`、`wp.sakura-stream`、`wp.ink-bamboo`、`wp.cyber-rain-cafe`；
  - 霓虹开机系列静态终帧：`wp.whale-girl`、`wp.star-whale-neon`、`wp.mecha-koi`、`wp.cyber-swordgirl`、`wp.astral-phoenix`、`wp.astro-cat`、`wp.sky-train`、`wp.cyber-samurai`、`wp.jellyfish-girl`、`wp.starlight-gate`；
  - 完整名称、诗句与标签以 `vft wallpaper list --json` 为准；
- `market.*` 壁纸市场（共 28 条：9 条旧市场壁纸 + 19 段官方动态视频 `market.<key>-video`）；官方动态视频包含其余 9 段背景循环与 10 段霓虹动态，不随插件包分发，必须由用户点击下载（设置页「官方动态壁纸 › 下载并应用」或 `vft wallpaper install <id>`）后才到本机；
- `upload.*` 用户上传（图片 jpg/png/webp 或视频 mp4/webm，≤64MB）。

心情 / 时段 / 季节的中文对应：
calm=宁静、focus=专注、energetic=活力、warm=温暖、melancholy=忧郁、festive=节庆；
morning=清晨、day=白天、dusk=黄昏、night=夜晚；spring=春、summer=夏、autumn=秋、winter=冬。

## 规则（回答前先看）

- 全新安装默认：主题 `official.ripple` 天青 + 壁纸固定为内置视频 `wp.rain-window-video`「雨夜窗台 · 动态」（透明度 80%）。
- **快捷换壁纸**：用户可在会话页头 Vyra 切换器的「壁纸」缩略图条点选即换（21 张随包内置 + 已下载市场 + 上传，面板保持打开），右上角「跟随主题」可切回跟随当前主题推荐；也可以让用户直接告诉你换哪张。19 段官方动态视频体积较大，不要替用户直接 `wallpaper install`，先说明需在设置 › 主题与壁纸 › 壁纸 › 官方动态壁纸里点击下载（或用户明确同意下载后再执行对应 `vft wallpaper install market.<key>-video`）。
- **对话情绪自动关怀**：宿主会监听真实用户消息（`session/event` 且 `source.kind === 'user'`），命中「今天好累 / 有点伤心 / 心情不好 / 换个阳光一点的」等情绪信号时自动切到对应主题 + 壁纸，并在页面顶部弹出关怀 toast；同一情绪 30 分钟内不重复、不同情绪立即触发。自动关怀默认开启（`state.moodCareEnabled=true`），可在设置 › 主题与壁纸 › 自动切换里关闭，或 `official.native` 官方原版下不打扰。宿主已自动换肤时不用重复调 `vft care`；如果被关闭或未命中，仍可手动 `vft care <情绪词> --json`。开关可通过 `vft current --json` 看 `moodCareEnabled`，或让用户到设置页切换。
- 手动 `apply`（包括 `mood:`、`care`）会锁住自动换肤一段时间，默认 60 分钟（`care` 默认 90）；`--lock 0` 表示不锁。
- `apply mood:xxx` 会同时把 `auto.mood` 记为 `xxx`，并换成心情匹配的壁纸；之后自动换肤按这个心情来，壁纸也会跟着换。
- 手动 `apply official.*` 不会改已固定的壁纸。`wallpaperId` 为 `null` = 跟随当前主题推荐壁纸（`wallpaper apply auto`）。`care`、`mood:` 和自动换肤会同时设主题和对应壁纸。用户上传壁纸按文件名 / 画面颜色 / 手动心情标签参与匹配。
- `official.native` 官方原版下壁纸层不显示；切回任意精选主题或 `auto.wallpaper` 后恢复。
- `auto.wallpaper` 跟随壁纸：先用壁纸预览色立即生成配色，再用图片像素 / 视频首帧细化，浅/深强调色对底色对比度 ≥ 4.5:1；切换壁纸后颜色实时更新。
- 自动换肤（`auto`）只在「自动换肤已开启」且「当前时段/季节/周期槽位和上次不同」时才动作，
  规则引擎优先找心情 ∩ 时段 ∩ 季节都匹配的包，没有再退回并集；候选只来自 4 套精选主题。
- 内置 4 套精选主题不能卸载（`uninstall` 会报 `builtin`）；卸载当前正在用的已安装主题包会回落到 `official.ripple`；内置壁纸不能删。
- 开机动画由本插件负责：启动时最先全屏播放一段视频（默认 `wp.rain-window-video`），只接受视频素材；可在设置 › 主题与壁纸 › 开机动画里开关、选片。选中视频会马上预览一次。
- 市场索引默认走国内镜像（`https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json`），
  失败会依次回落 jsDelivr（fastly / cdn / gcore）、GitHub Pages、raw.githubusercontent，再回落本地缓存（`market-cache.json`）。
- 不要直接编辑 `state.json`、`packs/`、`wallpapers.json` 或 `uploads/`：绕过校验会让宿主读不到状态。

## 输出示例

```json
$ vft apply mood:calm --json
{"from":"official.cinnabar","to":"official.lavender","trigger":"mood:calm","state":{...},"official":[...],"ok":true}
```

`to` 是实际生效的包 id；把主题的中文名 `name` 和一句 `poem` 告诉用户即可。

```json
$ vft care sad --json
{"emotion":"sad","label":"难过低落","message":"给你换上「天青 · 雨夜窗台」——…","theme":{"id":"official.ripple","name":"天青","poem":"…"},"wallpaper":{"id":"wp.rain-window-video","name":"雨夜窗台 · 动态"},"state":{...}}
```