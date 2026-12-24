# NOTICE

`dsh-vyra-free-theme`（Vyra 主题壁纸商店）以 MIT 许可发布，见 [LICENSE](./LICENSE)。

## 迁移与借用的第三方成果

| 来源 | 许可 | 用在哪里 | 说明 |
|---|---|---|---|
| [dsh-bloom-theme](https://github.com/webkubor/dsh-bloom-theme)（Copyright (c) webkubor） | MIT | `src/shared/packs.ts` 的 15 套 OKLCH 明暗配色（`accent / bg / tx / sf / sf2 / motion` 令牌值） | 由 `scripts/` 之外的一次性脚本从 bloom 的 `palette.ts` 读取并转为数据；令牌名已改为本插件命名（`accentL` 等），不再包含 `--bloom-*` 变量。mood / time / season 标签、描述、诗句、字形、渐变壁纸配方为本插件新增。 |
| dsh-bloom-theme | MIT | DSH 客户端 / 宿主集成契约（`__ModuleLoader__.load`、`slots.register`、`theme.overrideTokens`、`webServer.register({ kind: 'exact' })`、trusted-host 守卫思路） | 只参考调用方式，未复制其源码；这些是 DSH 公开扩展点的用法。 |
| [dsh-skin-rotation](https://github.com/luoyuejun9/dsh-skin-rotation)（MIT，Copyright (c) 2026 luoyuejun9） | MIT | 自动换肤的状态机思路（槽位、历史、锁定、回退） | 仅借鉴设计思路，未复制源码；相关实现为本插件独立编写（`src/shared/rules.ts`、`src/shared/state.ts`）。 |
| [dsh-wallpaper-rotation](https://github.com/h2682503133/dsh-wallpaper-rotation)（MIT，Copyright (c) 2026 dsh-wallpaper-rotation contributors） | MIT | 壁纸双图层淡入、深浅色监听、`[data-shell-overlay]` 锚点、`/asset` 端点做法 | 仅借鉴设计思路，未复制源码；相关实现为本插件独立编写（`src/client/wallpaper.ts`、`src/host/store.ts` `resolvePackAsset`）。 |

> dsh-bloom-theme 的 MIT 许可要求保留版权与许可声明；本文件与每个官方 `.vyratheme` 包内的 `CREDITS.md` 即为该声明。

## 官方主题包素材

- **配色**：如上，来自 dsh-bloom-theme（MIT）。
- **内置主题（v0.4.4 起 4 套精选）**：`official.ripple` 天青、`official.lavender` 青莲、`official.amber` 琥珀、`official.cinnabar` 朱砂，各自带专属交互皮肤（按钮 / 菜单 / 标签页 / 弹窗圆角与动效，`src/shared/interactions.ts`）；另提供 `official.native` 官方原版模式（释放宿主 token，不覆盖任何原生样式）与 `auto.wallpaper` 跟随壁纸模式（按当前壁纸像素实时生成 OKLCH 配色，`src/shared/palette.ts`）。旧版 11 套目录包保留在市场产物中仅作兼容。
- **内置壁纸（15 张，`assets/wallpapers/` + `thumbs/`）**：主题配对 4 张 —— `wp.ripple` 天青烟雨、`wp.lavender` 青莲月雾、`wp.amber` 琥珀光阴、`wp.cinnabar` 江花日出；默认 5 秒固定镜头视频 `wp.flow` 茶山少女（`flow.mp4`，1280×800 H.264 24fps，治愈系少女窗边捧茶插画，暖光 / 微尘 / 茶烟轻动，全新安装默认壁纸）；其余 6 张主题配对（`wp.mist`、`wp.sage`、`wp.afterglow`、`wp.mint`）与治愈系画作 6 张 —— `wp.tea` 云栖茶山、`wp.lighthouse` 海风灯塔、`wp.sakura` 春溪樱雪、`wp.firefly` 星野萤火、`wp.harvest` 秋日稻浪、`wp.snowlamp` 雪屋暖灯 —— 均为 Vyra 画室原创绘制 / AI 绘作，以 **CC0-1.0** 发布，随插件离线分发，不含任何第三方图片。
- **市场壁纸（9 条，`docs/vyra-theme-market/wallpapers/`）**：`market.petal` 桃夭春色、`market.stone` 赭石秋山、`market.lapis` 碧海星夜、`market.tangerine` 橙黄橘绿、`market.silverrose` 银红画屏、`market.dawn` 粉霞晓色、`market.osmanthus` 轻黄桂影 7 张图片，以及 `market.afterglow-loop`、`market.lapis-loop` 2 段 12 s 循环视频（由对应静帧经 ffmpeg 生成），同为 Vyra 画室原创，CC0-1.0。缩略图位于 `wallpapers/thumbs/`（320×200）。
- **用户上传**：只保存在用户本机 `<dataDir>/uploads/`，不上传、不再分发；版权归用户本人所有。
- **字体 / 图标**：不含自定义字体；图标 `icon.svg` 为本仓库原创；界面使用宿主字体与系统 emoji / 单字字形。

## 明确未使用的素材来源

调研结论（见 `docs/research/2026-12-24-free-theme-redesign-and-wallpaper-market-research.md` §5）：Pexels、Unsplash、Pixabay、Coverr、Mixkit、Wallhaven、Bing 每日壁纸等来源的许可均不允许把素材打包进可再分发的主题包 / 壁纸应用，或禁止永久热链。因此本插件及其官方市场**不收录、不下载、不缓存**上述来源的任何素材。

## 运行时依赖

无。`lib/` 由 `esbuild` 打包，只引用宿主提供的 DSH 扩展点与 Node 内置模块（`node:fs`、`node:path`、`node:zlib`、`node:crypto`、`node:url`）。

## 开发期依赖

`esbuild`（MIT）、`playwright-core`（Apache-2.0，仅 `npm run smoke` 使用，不随包分发）。