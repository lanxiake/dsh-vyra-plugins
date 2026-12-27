# Vyra 主题壁纸市场（官方自托管）

这个目录是插件的静态市场索引，由 GitHub Pages 直接托管（仓库 `docs/` 为 Pages 根）：

- 默认（国内优先）：`https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json`
- 回落镜像：`https://fastly.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json`、`https://cdn.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json`、`https://gcore.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json`
- 源站：`https://lanxiake.github.io/dsh-vyra-plugins/vyra-theme-market/index.json`（GitHub Pages，仓库 `docs/` 为 Pages 根）、`https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json`

**不要手改这里的内容。** 修改 `plugins/vyra-free-theme/src/shared/packs.ts` / `market-wallpapers.ts` 后在插件目录执行：

```sh
npm run build:market     # = node scripts/build-market.mjs [--out <dir>]
```

会重新生成 `index.json`、`packs/<id>-<version>.vyratheme`（确定性 zip，固定时间戳）与 `wallpapers` 条目；产物没变时 `generatedAt` 不变、不会产生无意义 diff。壁纸文件与缩略图本身放在 `docs/vyra-theme-market/wallpapers/`（由画室脚本生成并人工验收后入库），`build-market.mjs` 负责计算 sha256 / 字节数并写进索引。

## 文件

| 路径 | 说明 |
|---|---|
| `index.json` | `schemaVersion: 2`，`generatedAt`，`packs: MarketEntry[]`，`wallpapers: MarketWallpaperEntry[]`，可选 `revoked: ["id@version", "id"]` |
| `packs/official.<name>-1.1.0.vyratheme` | 每个官方主题包一个 zip：`pack.json` + `LICENSE` + `CREDITS.md`；0.4 起壁纸不随主题包分发，主题用 `defaultWallpaper` 指向壁纸库 |
| `wallpapers/<name>.jpg\|mp4\|webp` | 28 条市场壁纸媒体文件：9 条旧市场壁纸（7 图 + 2 段 12s 循环视频，其中 `afterglow.jpg` / `lapis.jpg` 复用为视频封面）+ 19 段官方 aurora-dream 动态视频（9 段背景 5.1s + 10 段霓虹 6.6s，约 104 MB，随插件包不再分发，点击下载） |
| `wallpapers/thumbs/<name>.jpg` | 320×200 缩略图，市场列表与主题配对卡片使用（旧市场复用原图封面 + 19 段官方动态视频缩略图） |

所有市场壁纸为 Vyra 画室原创 AI 绘作，CC0-1.0。19 段 `official: true` 的官方动态视频（id `market.<key>-video`）与插件内置的 20 张静态图 + 默认 `wp.rain-window-video` 一一对应；静态图与默认动态随插件包离线可用，这些大视频只在本市场按需下载。

## MarketEntry（主题）

`id`、`name`、`nameEn`、`glyph`、`poem`、`description`、`version`、`kind: 'theme'`、`license`、`author`、`minApp`、`builtin`、`defaultWallpaper`、`tags{mood,time,season}`、`size`、`sha256`、`url`（相对路径 `packs/…`）、`preview{light{bg,accent},dark{bg,accent}}`。

## MarketWallpaperEntry（壁纸）

`id`、`name`、`poem`、`kind: 'image' | 'video'`、`file`（相对路径 `wallpapers/…`）、`thumb`（相对路径 `wallpapers/thumbs/…`）、`size`、`sha256`、`license`、`author`、`theme`（配对主题 id，可空）、`official`（可选布尔值，`true` 表示官方动态视频、点击下载，不随插件包分发）、`duration`（视频秒数，可选）、`preview{top,bottom}`。

插件端会校验：`sha256` 与 `size` 必须吻合，包内条目必须命中白名单，`pack.json` 必须通过 `validatePackManifest`，内置包 id（`official.ripple` / `official.lavender` / `official.amber` / `official.cinnabar` 4 套精选主题）拒绝安装；壁纸下载后落到 `<dataDir>/wallpapers/<id>/wallpaper.<ext>`（缩略图 `thumb.<ext>`），可随时在设置页删除。

## 挂到别的主机 / CDN

`url` / `file` / `thumb` 都是相对索引地址解析的，所以把整个目录原样放到任意静态主机即可；如果媒体与索引不在同一目录，可在 `index.json` 顶层加 `"baseUrl": "https://cdn.example.com/vyra"`。用户也可以在 `state.json` 里设置 `marketUrl` 覆盖默认索引地址（例如指向本地 HTTP 镜像做验收）。

## 发布一个新包 / 新壁纸

1. 主题：在 `src/shared/packs.ts` 增加或修改 `PackManifest`；壁纸：把媒体放进 `wallpapers/`、缩略图放进 `wallpapers/thumbs/`，在 `src/shared/market-wallpapers.ts` 增加 `MarketWallpaperSeed`（`source: 'market'`，官方大视频加 `official: true`）；
2. `npm run build && npm test`；
3. `npm run build:market`，提交 `docs/vyra-theme-market/` 的 diff 即可（Pages 会自动发布）。