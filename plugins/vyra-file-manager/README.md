# 文件管理（dsh-vyra-file-manager）

在 DSH 右侧栏浏览、预览和管理工作区里的全部文件，并保留音视频原地播放。

> 从 `dsh-vyra-media-studio` 改名而来。id 之外的文字都换了，`/api/vyra-media/*` 路由与已存的偏好键保持原样，所以升级不会丢设置。

```sh
dsh plugin --profile web add dsh-vyra-file-manager
```

## 能做什么

- 在右侧栏浏览当前工作区内的全部文件：图片、视频、音频、文档、压缩包、代码与其他类型
- ✅ 网格 / 列表两种视图；列表支持树形（默认）与平铺；网格支持全局缩略图缩放（滑杆 + Ctrl 滚轮）
- ✅ 列表支持“简洁 / 详细”两档：简洁显示文件名、后缀与路径，详细再加修改日期、类型与大小
- ✅ “只看本会话文件”筛选（默认开启）：只显示本会话开始后创建 / 修改的文件
- ✅ 类型筛选默认单选，`Ctrl / Cmd + 点击`可多选；类型含「HTML」，`.html` / `.htm` 归入该项
- ✅ 展开右侧栏时默认打开文件管理（可在筛选面板关闭）
- ✅ 右键「复制文件 / 复制文件夹」把文件放进**系统剪贴板**，可直接在资源管理器粘贴
- ✅ 「在资源管理器中打开」在 Windows 上会选中该文件，文件夹则直接打开
- ✅ 对话里点本轮改动卡片中的**图片 / 视频 / 音频**，直接在本面板里预览、播放（不会再落到「二进制文件无法比较」的文本对比页）
- ✅ `Ctrl / Cmd + 点击`文件批量勾选，支持批量引用、复制、删除和复制地址
- ✅ 文件夹同样支持右键操作：展开/折叠、定位、引用、复制、重命名、打开所在位置、系统打开、删除
- ✅ 面包屑与文件夹弹层定位；显示隐藏文件、包含依赖/构建目录
- ✅ 列表默认展示**对话时间线**：每条用户消息一个节点，附该轮产出的文件，按今天 / 昨天 / 日期分节；**没有产出文件的纯问答轮次自动隐藏**
- ✅ 时间线支持网格 / 列表两种排布：网格用真实缩略图（图片原图、视频首帧），列表用类型图标
- ✅ 时间线**跟随类型筛选**：顶部选中「图片」后，网格与列表都只剩图片文件；筛空的轮次整轮隐藏
- ✅ 网格、列表与预览中都可右键或点“更多”：引用到输入框、复制到文件夹、复制文件地址、重命名、打开所在位置、用系统应用打开、删除
- ✅ 文本类文档用真实内容缩略图；PDF/Office/压缩包/代码使用按类型配色的图标缩略图
- ✅ 富预览：Markdown 渲染、代码语法高亮、JSON 格式化、CSV/TSV 表格、HTML 沙箱渲染（可切源码）、纯文本
- ✅ PDF 在面板内预览；Office/压缩包等交给系统应用
- ✅ 视频/音频卡片内原地播放；点击卡片打开面板内灯箱；切换 tab 时音频继续播放
- ✅ 本地大文件通过支持 Range 的 Host 路由流式读取，可拖动进度

## 性能

- 扫描只收集文件名、扩展名与类型，**不逐文件 `stat`**
- 大小与修改时间由 `POST /api/vyra-media/stat` 按可见页批量读取（单批最多 200 条）
- 扫描结果在 Host 内存缓存 15 秒，手动刷新或任何写操作立即失效
- 默认跳过 `.git`、`node_modules`、`dist`、`build` 等目录；可在筛选面板选择包含

## 可调配置

在「设置 → 插件 → dsh-vyra-file-manager」里可以按机器性能调整单次扫描的上限（显式查询参数仍可覆盖）：

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `maxEntries` | `20000` | 单次扫描最多返回的文件条目数（100–200000） |
| `maxDepth` | `16` | 递归扫描的最大目录层数（1–32） |
| `budgetMs` | `12000` | 单次扫描的时间预算，毫秒；到点返回已扫到的部分并标记截断（500–60000） |
- 缩略图与文本片段只在进入视口时加载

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

- 重命名、复制、删除使用 Host 进程文件系统，因此面向**本地文件系统后端**；远程 SSH 后端暂不支持写操作（扫描同样为本地实现）。
- “复制到…”落地为**复制到工作区内的目标文件夹**（在面板里操作文件系统）。
- “复制文件 / 复制文件夹”把文件列表写进**系统剪贴板**：Windows 走 `Set-Clipboard -LiteralPath`（真正的 `CF_HDROP`，资源管理器里粘贴得到副本），macOS 走 `osascript` 的 `POSIX file`，Linux 走 `xclip -t text/uri-list`；其余平台直接报错而不是假装成功。
- 剪贴板与“在资源管理器中打开”只接受工作区内路径，单个请求最多 100 项。
- 路径可用工作区相对写法，也可用**绝对写法**（会话卡片、`dsh-resource://file/absolute/…` 地址带过来的是绝对路径）；绝对路径同样先做归属校验，落点在工作区外一律拒绝。
- Windows 上交给资源管理器的是**编码后的 file URL**（不带裸路径）：`explorer.exe` 自己按逗号与等号切分命令行，裸路径遇到空格、`,`、`=` 或中文名会打开“文档”而不是目标文件夹——这也是以前“点了没反应 / 打开的不是这里”的根因。
- 删除默认走系统回收站：Windows PowerShell 回收站、macOS `~/.Trash`、Linux `gio trash`；失败时才提示永久删除。
- “引用到输入框”通过 `conversation.input.left` 的 composer bridge 插入 `@相对路径 ` 提及。
- 文件夹操作同样使用 Host 进程文件系统：复制为递归复制，删除走系统回收站；禁止操作工作区根目录。
- 时间线缩略图只对**仍在工作区**的图片和视频发起请求；文件已不存在时回退为类型图标，不发空请求。
- HTML 预览在 opaque-origin 沙箱（`allow-scripts`，但**不含** `allow-same-origin`）中运行：脚本能跑，却读不到本页的 DOM、存储和 Cookie。
- `<link rel=stylesheet>` / `<script src>` / `<img src>` 三类外链由 `html-asset` 路由代理内联成 `data:` URL，单资源上限 2 MB、总计 8 MB、超时 5 s；内联失败时保留原引用，页面照常渲染。

## 文档与原型

- [设计文档](docs/设计文档.md)
- [前端原型](prototype/index.html)（纯 HTML/CSS/JS，直接打开或用静态服务器）
- 原型说明与截图：[prototype/README.md](prototype/README.md)

## 当前边界

不包含服务端缩略图生成、PDF 首页渲染、Office 内容解析、拖拽上传、远程 SSH 文件写入、音频波形图（时间线里音频仍显示类型图标）。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
