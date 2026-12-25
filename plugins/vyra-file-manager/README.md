# 文件管理（dsh-vyra-file-manager）

**简体中文** · [English](README.en.md)

在 DSH 右侧栏浏览、预览和管理工作区里的全部文件，并保留音视频原地播放。

> 从 `dsh-vyra-media-studio` 改名而来。id 之外的文字都换了，`/api/vyra-media/*` 路由与已存的偏好键保持原样，所以升级不会丢设置。

```sh
dsh plugin --profile web add dsh-vyra-file-manager
```

## 功能截图

![文件管理功能截图 1](./assets/screenshots/01-grid-images.jpg)
![文件管理功能截图 2](./assets/screenshots/02-grid-videos.jpg)
![文件管理功能截图 3](./assets/screenshots/03-grid-audio.jpg)
![文件管理功能截图 4](./assets/screenshots/04-grid-documents.jpg)
![文件管理功能截图 5](./assets/screenshots/05-media-carousel.jpg)

## 能做什么

- 在右侧栏浏览当前工作区内的全部文件：图片、视频、音频、文档、压缩包、代码与其他类型
- **网格 / 列表两种视图**；网格支持全局缩略图缩放（滑杆 + `Ctrl` 滚轮）
- **默认开启「只看本会话文件」**，此时以**对话时间线**呈现：每条用户消息一个节点，附该轮产出的文件，按今天 / 昨天 / 日期分节，**没有产出文件的纯问答轮次自动隐藏**；时间线支持网格（真实缩略图：图片原图、视频首帧）与列表（类型图标）两种排布，并**跟随类型筛选**（筛空的轮次整轮隐藏）
- 关闭「只看本会话文件」后回到完整文件视图：列表支持**树形（默认）/ 平铺**，网格按全部文件展示；列表支持「简洁 / 详细」两档（简洁显示文件名、后缀与路径，详细再加修改日期、类型与大小）
- **筛选与搜索**：类型筛选默认单选，`Ctrl / Cmd + 点击`可多选（类型含「HTML」，`.html` / `.htm` 归入该项）；搜索框按名称、路径或类型匹配；支持时间（今天 / 近 7 天 / 近 30 天）、大小（小于 10 MB / 10–100 MB / 大于 100 MB）、排序（名称 / 时间 / 大小 / 类型，升序 / 降序）与文件夹定位
- 默认显示隐藏文件；依赖 / 构建目录默认排除，可在筛选面板勾选包含（较慢）
- **默认打开行为**：右侧栏只有单独的「guide」标签且没有其它插件占用同类 `files` 标签时，展开右侧栏会自动把文件管理开成第一个标签（每个会话只自动切换一次，避免你手动关掉后又被打开）；可在筛选面板关闭「展开右侧栏时默认打开文件管理」
- **拖放**：把文件 / 文件夹拖到另一个文件夹上即移动；拖到对话输入框即插入 `@相对路径 ` 引用
- 右键「复制文件 / 复制文件夹」把文件放进**系统剪贴板**，可直接在资源管理器粘贴；「在资源管理器中打开」在 Windows 上会选中该文件，文件夹则直接打开
- 对话里点本轮改动卡片中的**图片 / 视频 / 音频**，直接在本面板里预览、播放（不会再落到「二进制文件无法比较」的文本对比页）；已注册右侧栏的视频 / 音频标签
- `Ctrl / Cmd + 点击`批量勾选，最多 200 项，支持批量引用、复制到文件夹、复制到系统剪贴板、删除；文件夹同样支持右键操作：展开 / 折叠、定位、引用、复制、重命名、复制到文件夹、打开所在位置、用系统应用打开、删除、移到文件夹…
- **网格、列表与预览中都可右键或点「更多」**：引用到输入框、移到文件夹…、复制到文件夹、复制地址、重命名、打开所在位置、用系统应用打开、删除
- 网格 / 列表缩略图：文本类文档用真实内容缩略图；PDF / Office / 压缩包 / 代码使用按类型配色的图标缩略图
- **富预览**：Markdown 渲染、代码语法高亮、JSON 格式化、CSV / TSV 表格、HTML 沙箱渲染（可切源码）、纯文本；PDF 在面板内预览；Office / 压缩包等交给系统应用
- 视频 / 音频卡片内原地播放；点击卡片打开面板内灯箱（缩放、缩略图、计数、全屏）；切换标签时音频继续播放；音视频有可拖动进度条
- 预览弹层提供：引用到输入框、在标签页打开、下载原文件、更多操作；无法直接预览的文件提供「用系统应用打开」
- 本地大文件通过支持 Range 的 Host 路由流式读取，可拖动进度

## 性能

- 扫描只收集文件名、扩展名与类型，**不逐文件 `stat`**
- 大小与修改时间由 `POST /api/vyra-media/stat` 按可见页批量读取（单批最多 200 条）
- 扫描结果在 Host 内存缓存 15 秒（最多 8 份），手动刷新或任何写操作立即失效
- 默认跳过 `.git`、`node_modules`、`dist`、`build` 等目录；可在筛选面板选择包含
- 缩略图与文本片段只在进入视口时加载

## 可调配置

在「设置 → 插件 → dsh-vyra-file-manager」里可以按机器性能调整单次扫描的上限（显式查询参数仍可覆盖）：

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `maxEntries` | `20000` | 单次扫描最多返回的文件条目数（100–200000） |
| `maxDepth` | `16` | 递归扫描的最大目录层数（1–32） |
| `budgetMs` | `12000` | 单次扫描的时间预算，毫秒；到点返回已扫到的部分并标记截断（500–60000） |

## Host 路由

所有路由都注册在 `ctx.connection.fetch` 上（`/api/vyra-media/*`），继承浏览器令牌、桌面端私有 cookie 与来源校验；每个请求都通过 `workspaceFiles.scopeOf` 解析会话工作区并做归属校验。

| 路由 | 方法与用途 |
| --- | --- |
| `/api/vyra-media/list` | `GET` 扫描工作区文件；支持 `includeHidden`、`includeBuild`、`refresh` 及扫描上限覆盖 |
| `/api/vyra-media/file` | `GET` / `HEAD` 流式读取单个文件；支持 ETag / `If-None-Match`、Range 与 `If-Range` |
| `/api/vyra-media/diagnose` | `GET` 报告媒体路由实际能看到的工作区与错误原因 |
| `/api/vyra-media/session-changes` | `GET` 读取会话事件，生成本轮改动与对话时间线节点 |
| `/api/vyra-media/stat` | `POST` 批量读取大小与修改时间（最多 200 条） |
| `/api/vyra-media/text` | `GET` 读取文本预览，默认 256 KB，上限 1 MB |
| `/api/vyra-media/html-asset` | `GET` 为沙箱 HTML 预览解析并内联 CSS / JS / 图片 / 字体资源 |
| `/api/vyra-media/rename` | `POST` 重命名文件或文件夹 |
| `/api/vyra-media/copy` | `POST` 复制到工作区内目标文件夹 |
| `/api/vyra-media/move` | `POST` 移动到工作区内目标文件夹 |
| `/api/vyra-media/delete` | `POST` 删除（默认进系统回收站，可传 `permanent: true`） |
| `/api/vyra-media/reveal` | `POST` 在系统文件管理器中定位 |
| `/api/vyra-media/open` | `POST` 用系统默认应用打开 |
| `/api/vyra-media/batch` | `POST` 批量复制 / 删除（最多 200 条，互不影响） |
| `/api/vyra-media/clipboard` | `POST` 把文件写入系统剪贴板（最多 100 条，仅工作区路径） |

## 复用成熟开源项目

不重复造轮子，重 UI 交给现成库，Host 侧交给成熟的基础包：

| 依赖 | 用途 |
|---|---|
| [`yet-another-react-lightbox`](https://github.com/igordanchenko/yet-another-react-lightbox) | 面板内灯箱、视频 slide、缩放、缩略图、计数、全屏（MIT） |
| [`lucide-react`](https://github.com/lucide-icons/lucide) | 图标（ISC） |
| [`fast-glob`](https://github.com/mrmlnc/fast-glob) | 工作区文件扫描（MIT） |
| [`mime-types`](https://github.com/jshttp/mime-types) | 响应媒体类型（MIT） |
| [`range-parser`](https://github.com/jshttp/range-parser) | HTTP Range 解析（MIT） |
| [`markdown-it`](https://github.com/markdown-it/markdown-it) | Markdown 渲染（MIT） |
| [`highlight.js`](https://github.com/highlightjs/highlight.js) | 代码语法高亮（BSD-3-Clause） |

播放控制使用浏览器原生 `<video>` / `<audio controls>`，不另写一套播放器。完整许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 安装

已经在本仓库的市场清单里，用插件市场搜索「文件管理」即可安装。

也可以直接从 Git 装（`<commit>` 用市场清单里 pin 住的那个提交）：

```sh
dsh plugin add "git+https://github.com/lanxiake/dsh-vyra-plugins.git#<commit>&path:/plugins/vyra-file-manager"
```

本地开发时在 profile 的 `package.json` 中把依赖指向本目录：

```json
"dsh-vyra-file-manager": "link:E:/my-project/dsh-vyra-plugins/plugins/vyra-file-manager"
```

安装后在 profile 的 bundles 中启用 `dsh-vyra-file-manager`，重启 DSH（Host 侧的 `lib/` 改动不会热更新）。

## 开发

```sh
# 安装依赖
pnpm install

# 重建浏览器 bundle（修改 src/client 后必须执行）
pnpm run build:client

# Host 路由 + 客户端注册测试
pnpm test
```

`client.js` 是 `src/client/` 经 esbuild 打包后的产物；不要直接手改。

## 文件操作边界

- 重命名、复制、移动、删除使用 Host 进程文件系统，因此面向**本地文件系统后端**；远程 SSH 后端暂不支持写操作（扫描同样为本地实现）。
- 「复制到…」「移到文件夹…」的目标只能是工作区内的文件夹；移动是同卷 rename、跨卷先复制再删除源；拒绝移入自身或冲突目标，禁止操作工作区根目录。
- 「复制文件 / 复制文件夹」把文件列表写进**系统剪贴板**：Windows 用 `lib/clipboard.ps1`（WPF `SetFileDropList` + `Flush`），macOS 走 `osascript` 的 `POSIX file`，Linux 走 `xclip -t text/uri-list`；其余平台直接报错而不是假装成功。剪贴板只接受工作区内的**相对路径**，单个请求最多 100 项。
- 「在资源管理器中打开」与「用系统应用打开」只接受工作区内路径。Windows 上交给资源管理器的是**编码后的 file URL**（不带裸路径）：`explorer.exe` 自己按逗号与等号切分命令行，裸路径遇到空格、`,`、`=` 或中文名会打开「文档」而不是目标文件夹——这也是以前「点了没反应 / 打开的不是这里」的根因。文件夹直接打开；资源管理器退出码 1 视为成功。
- 路径可用工作区相对写法，也可用**绝对写法**（会话卡片、`dsh-resource://file/absolute/…` 地址带过来的是绝对路径）；绝对路径同样先做归属校验，落点在工作区外一律拒绝。
- 删除默认走系统回收站：Windows 用 .NET `Microsoft.VisualBasic.FileIO` 的 `SendToRecycleBin`，macOS 移到 `~/.Trash`（重名自动另存），Linux 走 `gio trash`；回收站失败时才返回可改用永久删除的提示。`permanent: true` 直接永久删除。
- 「引用到输入框」通过 `conversation.input.left` 的 composer bridge 插入 `@相对路径 ` 提及；也可以把文件拖到对话输入框触发同样的引用。
- 文件夹操作同样使用 Host 进程文件系统：复制 / 移动为递归处理，删除走系统回收站。
- 时间线缩略图只对**仍在工作区**的图片和视频发起请求；文件已不存在时回退为类型图标，不发空请求。
- HTML 预览在 opaque-origin 沙箱（`allow-scripts allow-forms allow-popups allow-modals allow-downloads`，**不含** `allow-same-origin`）中运行：脚本能跑，却读不到本页 DOM、存储和 Cookie。
- `<link rel=stylesheet>` / `<script src>` / `<img src>` 三类外链由 `html-asset` 路由代理内联成 `data:` URL：单资源上限 2 MB、总计 8 MB、单次请求超时 5 s、同一资源最多内联 32 次、只允许 CSS / JS / 图片 / 字体类型，远程请求最多手动跟随一次 HTTP 重定向且不带凭据；内联失败时保留原引用，页面照常渲染。
- 文件流式响应上限 8 GiB，按 1 MiB 分块输出并支持 ETag 与 Range。

## 文档与原型

- [设计文档](docs/设计文档.md)
- [前端原型](prototype/index.html)（纯 HTML/CSS/JS，直接打开或用静态服务器）
- 原型说明与截图：[prototype/README.md](prototype/README.md)

## 当前边界

不包含服务端缩略图生成、PDF 首页渲染、Office 内容解析、拖拽上传（仅支持工作区内拖放移动 / 拖到输入框引用）、远程 SSH 文件写入、音频波形图（时间线里音频仍显示类型图标）。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

![QQ 交流群二维码，群号 1121362543](./assets/qq-group.png)
