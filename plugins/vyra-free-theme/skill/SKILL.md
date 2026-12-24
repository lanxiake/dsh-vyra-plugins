---
name: dsh-vyra-free-theme
description: 切换 DSH 的 Vyra 主题与壁纸（内置 8 套主题 + 14 张壁纸含 6 张治愈系、壁纸市场、本地上传、自动换肤、情绪关怀）。用户说“换个主题 / 换成 XX 心情的配色 / 换个壁纸 / 壁纸关掉 / 上传壁纸 / 装一套新主题 / 开自动换肤 / 心情不好换个壁纸”时使用。通过 `vft` 命令读写状态，不要手改 state.json；情绪关怀场景同时参考 `dsh-vyra-mood-care` 技能。
---

# Vyra 主题壁纸（vft 0.4）

`vft` 是 `dsh-vyra-free-theme` 的命令行入口，装在 `<DSH_HOME>/dsh-vyra-free-theme/bin/vft`
（Windows 为 `vft.cmd`；桌面端即 `C:\Users\<你>\.dsh\dsh-vyra-free-theme\bin\vft.cmd`）。PATH 里没有就直接用完整路径。
所有命令都支持 `--json`，**脚本或 Agent 一律加 `--json`**，从 stdout 读一个 JSON 对象，出错时退出码为 1 且 stderr 有原因。

数据目录：`<DSH_HOME>/dsh-vyra-free-theme/`（桌面端为 `vyra-free-theme-desktop/`）。
宿主（浏览器半侧）每 2 秒轮询一次 `state.json`，所以 CLI 改完主题/壁纸界面会自己跟着变，不需要刷新。

## 常用操作

| 用户意图 | 命令 |
| --- | --- |
| 看看有哪些主题 / 壁纸、现在是哪套 | `vft list --json` / `vft current --json` / `vft wallpaper list --json` |
| 换成指定主题 | `vft apply official.ripple --json` |
| 按心情换主题（算法从符合的包里挑一套，壁纸跟随主题） | `vft apply mood:calm --json` |
| 情绪关怀：按具体情绪换主题 + 壁纸 + 安慰话 | `vft care 难过 --json`（见 `dsh-vyra-mood-care` 技能） |
| 换指定壁纸 / 跟随主题 / 关闭壁纸 | `vft wallpaper apply wp.sage --json` / `auto` / `off` |
| 上传本地图片或视频当壁纸 | `vft wallpaper upload D:\pics\sea.jpg --json`（同时应用） |
| 从壁纸市场下载并应用 | `vft wallpaper install market.petal --json` |
| 删除已上传 / 已下载的壁纸 | `vft wallpaper remove upload.xxx --json`（内置不可删） |
| 调整壁纸透明度（越大越清晰，0 只剩主题底色） | `vft wallpaper opacity 60 --json`（0–100） |
| 这几天先别自动换掉 | `vft apply official.ripple --lock 720 --json`（分钟） |
| 装 / 卸一套市场主题 | `vft install official.petal --json` / `vft uninstall official.petal --json` |
| 看市场里有什么（主题 + 壁纸） | `vft market --json`（加 `--refresh` 强制拉取） |
| 开 / 关自动换肤 | `vft auto on` / `vft auto off` |
| 设定自动换肤的心情 | `vft auto mood festive --json` |
| 自动换肤的周期 | `vft auto interval 30 --json`（只接受 5/15/30/60/120） |
| 自动换肤的依据 | `vft auto triggers mood,time --json`（mood / time / season / interval 任意组合） |
| 当前自动设置 | `vft auto status --json` |

`vft apply` 的值可以是：
- 包 id：`official.` 命名空间下内置 8 套（mist 黛蓝、ripple 天青、sage 竹青、amber 琥珀、aurora 落霞、lavender 青莲、mint 草色、cinnabar 朱砂），
  市场安装的包（official.petal 桃夭 / stone 青石 / lapis 夜山 / tangerine 橘颂 / silverrose 银红 / dawn 粉霞 / osmanthus 金桂）安装后也可用；
- 心情：`mood:calm | focus | energetic | warm | melancholy | festive`。

壁纸 id 前缀：`wp.*` 内置 14 张（8 张主题配对：wp.mist 远山黛 / wp.ripple 天青烟雨 / wp.sage 竹影清风 / wp.amber 琥珀光阴 / wp.afterglow 落霞孤鹜 / wp.lavender 青莲月雾 / wp.mint 草色烟光 / wp.cinnabar 江花日出；6 张治愈系独立壁纸：wp.tea 云栖茶山 / wp.lighthouse 海风灯塔 / wp.sakura 春溪樱雪 / wp.firefly 星野萤火 / wp.harvest 秋日稻浪 / wp.snowlamp 雪屋暖灯）；`market.*` 壁纸市场（7 图 + 2 视频，`vft wallpaper install <id>` 下载后可用）；`upload.*` 用户上传（图片 jpg/png/webp 或视频 mp4/webm，≤64MB）。

心情 / 时段 / 季节的中文对应：
calm=宁静、focus=专注、energetic=活力、warm=温暖、melancholy=忧郁、festive=节庆；
morning=清晨、day=白天、dusk=黄昏、night=夜晚；spring=春、summer=夏、autumn=秋、winter=冬。

## 规则（回答前先看）

- 手动 `apply`（包括 `mood:`、`care`）会锁住自动换肤一段时间，默认 60 分钟（`care` 默认 90）；`--lock 0` 表示不锁。
- `apply mood:xxx` 会同时把 `auto.mood` 记为 `xxx`，之后自动换肤按这个心情来。
- 壁纸默认 `auto`（跟随当前主题推荐的那张）；一旦指定了具体壁纸就是固定，主题再变壁纸也不变，除非再 `wallpaper apply auto`。`care` 会同时设主题和对应壁纸。
- 自动换肤（`auto`）只在「自动换肤已开启」且「当前时段/季节/周期槽位和上次不同」时才动作，
  规则引擎优先找心情 ∩ 时段 ∩ 季节都匹配的包，没有再退回并集。
- 内置包不能卸载（`uninstall` 会报 `builtin`）；卸载当前正在用的包会回落到 `official.mist`；内置壁纸不能删。
- 市场索引默认走国内镜像（`https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json`），
  失败会依次回落 jsDelivr（fastly / cdn / gcore）、GitHub Pages、raw.githubusercontent，再回落本地缓存（`market-cache.json`）。
- 不要直接编辑 `state.json`、`packs/`、`wallpapers.json` 或 `uploads/`：绕过校验会让宿主读不到状态。

## 输出示例

```json
$ vft apply mood:calm --json
{"from":"official.mist","to":"official.sage","trigger":"mood:calm","state":{...},"packs":[...],"official":[...],"ok":true}
```

`to` 是实际生效的包 id；把主题的中文名 `name` 和一句 `poem` 告诉用户即可。

```json
$ vft care sad --json
{"emotion":"sad","label":"难过低落","message":"给你换上「竹青 · 竹影清风」——…","theme":{"id":"official.sage","name":"竹青","poem":"…"},"wallpaper":{"id":"wp.sage","name":"竹影清风"},"state":{...}}
```