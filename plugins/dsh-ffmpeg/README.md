**简体中文** · [English](README.en.md)

# FFmpeg

**把已有音视频处理成需要的成品。**

DeepSeek Harness（`>=0.2.2-rc.3`）本机音视频处理插件：内置 11 个工具，封装 FFmpeg / FFprobe 进行媒体探测、剪辑拼接、预设转码、字幕烧录、音轨/画面/字幕提取、变速/音量调整、分镜总览图与 GIF 导出，兼容 Windows 滤镜路径转义。

[![npm](https://img.shields.io/npm/v/dsh-ffmpeg)](https://www.npmjs.com/package/dsh-ffmpeg) [![downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ffmpeg-downloads.svg)](https://www.npmjs.com/package/dsh-ffmpeg) [![total downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ffmpeg-total-downloads.svg)](https://www.npmjs.com/package/dsh-ffmpeg)

**[安装使用](#安装) · [使用流程](#开始使用) · [完整说明](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/REFERENCE.zh.md)**

<picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ffmpeg/master/docs/assets/intro/workflow-zh-mobile-dark.svg">
  <source media="(max-width: 640px)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ffmpeg/master/docs/assets/intro/workflow-zh-mobile-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ffmpeg/master/docs/assets/intro/workflow-zh-dark.svg">
  <img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ffmpeg/master/docs/assets/intro/workflow-zh-light.svg" alt="把已有音视频处理成需要的成品。 · 流程示意" width="100%">
</picture>

## 功能

- **11 个工具**：`ffmpeg_probe`（媒体参数与多路视频流）、`ffmpeg_cut`（流拷贝或重编码剪辑）、`ffmpeg_concat`（2–20 段拼接，混合有声/无声素材时为无声段补静音，重编码可统一画布与帧率）、`ffmpeg_encode`（`bilibili-1080p` / `bilibili-4k` / `vertical-1080p` / `web-720p` 预设，可覆盖 CRF、帧率、缩放）、`ffmpeg_subtitle`（SRT/ASS 字幕烧录）、`ffmpeg_extract`（音轨、帧序列、单帧、字幕流）、`ffmpeg_gif`（两遍调色板）、`ffmpeg_frames`（按秒间隔或时间点批量抽图，默认每次写入独立 `run-*` 目录）、`ffmpeg_storyboard`（分镜总览图）、`ffmpeg_adjust`（变速、音量、静音、旋转）、`ffmpeg_health`（ffmpeg / ffprobe 自检）。
- **先看画面再动刀**：分镜总览图按时长均匀采样并拼成 PNG，可设采样格数（2–36，默认 12）、列数（1–6，默认 4）、单格宽度（160–640，默认 320）与起止范围；返回各格**采样目标秒数**而非逐帧时间码，也不代表自动镜头识别，不保证覆盖所有短镜头。
- **保留源文件**：默认不覆盖同名成品，自动追加 `_1`、`_2`… 序号；即使开启 `overwrite` 也绝不覆盖输入、字幕源及其别名（含符号链接、junction、硬链接）。
- **直接调用子进程**：所有命令以参数数组启动，不经过 shell；分镜图在私有临时目录拼装成功后才发布 PNG，失败或取消会清理临时文件。

## 安装

在 DSH 桌面版「插件」面板安装 `dsh-ffmpeg`。已配置命令行时也可使用：

```bash
dsh plugin --profile desktop add dsh-ffmpeg
```

网页版把 `desktop` 改为 `web`；安装后重启对应的 DSH。宿主要求以包声明 `>=0.2.2-rc.3` 为准。

## 开始使用

无需手写复杂的 FFmpeg 命令行参数，按直觉三步即可完成剪辑与转码：

1. **准备环境与素材**：确认本机已安装 `ffmpeg` / `ffprobe`，可先让助手运行 `ffmpeg_health` 自检（或直接问「检查一下 FFmpeg 环境能用吗」），将音视频或字幕文件放进当前工作区。
2. **先看画面再动刀（长视频推荐）**：如果不记得具体时间点，先让助手生成**带采样时间点的分镜总览图**，看着画面挑出起止秒数，避免盲剪。
3. **一句话交办处理 & 播放验收**：直接说明目标用途（剪片段、多段拼接、压小体积发群、烧录双语字幕、提取音频/字幕、导出动图 GIF 或调整变速/音量/旋转）；插件默认不覆盖同名成品并自动加序号，生成后打开返回路径播放核对画面与声音。

常用场景怎么对助手说（可直接复制）：

- **不知道剪哪段**：`先给 demo.mp4 生成一张带采样时间点的分镜总览图，方便我挑要保留的片段。`
- **裁切 + 压缩体积**：`把录屏 01:15 到 03:40 剪出来，转成适合发微信/网页播放的轻量 H.264 720p MP4，保留原文件。`
- **烧录字幕 / 导出动图**：`把 subtitles.srt 烧录进 talk.mp4 生成成品，再把前 6 秒导出成清晰度适中的 GIF 预览图。`

## 开始前要知道

- 需要本机 FFmpeg / ffprobe；输入与输出的相对路径按当前会话工作区解析，且需位于允许访问的位置。
- 配置写在 profile 的 `cordis.patch.yml`（`dsh-ffmpeg` 行）：`ffmpegPath` / `ffprobePath` 未设置时依次读取环境变量 `DSH_FFMPEG_PATH` / `DSH_FFPROBE_PATH`，再回落到 `ffmpeg` / `ffprobe`；`timeoutMs` 默认 300000 毫秒（5 分钟，范围 10000–7200000）；`graceMs` 默认 15000 毫秒（1000–120000）；`overwrite` 默认 `false`，仅显式设为 `true` 时允许覆盖普通同名成品，且仍绝不覆盖源文件。
- 抽帧序列若自定义输出，文件名须包含且仅包含一个 `%d` 或 `%0Nd` 占位符；`times` 最多 20 个时间点，`every` 模式默认上限 100 帧（`maxFrames` 1–500）。

配置、完整工具与排错见[详细使用说明](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/REFERENCE.zh.md)。

## 插件更新

在工作台或原生插件详情页底部检查更新。默认自动检查，**默认不自动安装**；是否安装、何时重启由你决定。Suite 管理的组件随整包更新。[查看更新规则](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/REFERENCE.zh.md)。

## 文档

- [详细使用、配置与边界](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/REFERENCE.zh.md)
- [更新记录](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/CHANGELOG.md)
- [验证范围与历史](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/VALIDATION.md)

## 反馈与贡献

如果插件帮到了你，欢迎 Star，让更多人发现它。问题和建议请提交 [Issues](https://github.com/STARDUSTLC666/dsh-ffmpeg/issues)，也欢迎代码与文档 [PR](https://github.com/STARDUSTLC666/dsh-ffmpeg/pulls)。反馈时附上版本与复现步骤，并移除凭据。

## License

[MIT](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/LICENSE)

<a id="依赖与配置"></a>

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
