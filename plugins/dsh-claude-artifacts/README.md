# dsh-claude-artifacts

**简体中文** · [English](README.en.md)

baoyu-design 系列插件（Claude 幻灯片、Claude 设计稿、Claude 设计系统、Claude 数据、Claude 文档、Claude 动画、Claude 白板、Claude 表格）在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 上共用的部分：侧栏里的 **作品**（Artifacts）页、编辑器评论送到 Agent、以及插件新版本提示与更新。

每个技能插件（`dsh-claude-slides`、`dsh-claude-design` 等）都依赖本包，其 bundle patch 会挂载本包的一行，因此它随技能插件一起装好，通常不需要自己安装。

即使某个技能自己的插件行被关掉，本包仍然继续运行——这正是「一个技能只留给某个 Agent 预设」能成立的原因。详见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)（English: [docs/DETAIL.md](docs/DETAIL.md)）。

## 它做什么

- **作品页。** 在左侧栏加入 **作品**（Artifacts）面板：Agent 用 baoyu-design 技能打开过的作品都列在这里，点一下即可回到它的对话和编辑器。
- **评论。** Agent 打开编辑器后，本插件负责等待评论（`comments <root> --wait`，收到一批后继续等下一批），把评论以及页面按钮发出的请求交给 Agent，并以卡片形式显示在对话里。
- **更新。** 本插件或任一已发布的 baoyu-design 技能插件有新版本时提示你，点一下通过应用的插件管理器更新。
- **远程设备。** 通过另一台设备上的浏览器使用 Harness 时，打开作品或评论线程会得到当前设备可访问的主人链接。

## 自己安装

只有从文件夹添加的插件才需要：应用不会替这类插件安装依赖。先添加本目录，再添加其他插件：

```sh
dsh plugin --profile web add link:/path/to/baoyu-design/dsh-plugins/dsh-claude-artifacts
```

要求 Node.js `>=20`、DSH `>=0.2.0-0`。

## 里面有什么

### Host 侧：`lib/index.js`

- **作品登记。** Agent 调用技能的 `open` 成功后，根据命令结果记录作品根目录、所属技能、会话与时间；作品元数据保存在 `$DSH_HOME/baoyu-design/artifacts`，缩略图在 `$DSH_HOME/baoyu-design/thumbnails`，删除后移入 `$DSH_HOME/baoyu-design/trash` 并支持撤销。若作品文件夹里还有别的文件，则只从作品页移除，不移动文件夹。
- **评论监听。** 为打开的编辑器启动 `comments <root> --wait`，把收到的评论与页面按钮请求（`requests`）经 `commentMessage` 交给 Agent：会话空闲时走 followup，否则注入；重试间隔 5 秒、连续快速失败 3 次后放弃；原会话不存在时停止等待。同一根目录已有监听时复用。
- **HTTP 路由。** 在 `/api/baoyu-design.artifacts` 下提供 `list`、`.open`、`.preview`、`.release`、`.thumbnail`、`.update`、`.delete`、`.restore`、`.updates`、`.install`。
- **技能脚本定位。** 从技能插件包中定位 `skills/<skill>/scripts/artifact.mjs`，即使该技能自己的插件行处于关闭状态也能找到并运行。
- **更新检查。** 向 npm registry 查询本插件与已发布技能插件的版本（优先用 profile 配置的 registry 及 fallback 源，8 秒超时，单次结果缓存 6 分钟），支持 `dsh-claude-dashboard → dsh-claude-data` 的改名迁移提示；更新说明取自包的 `baoyuDesign.releaseNotes`。
- **Node 可执行文件解析。** 优先级：插件行 `config.node`（必须是可执行文件的绝对路径）→ Electron 桌面自带的 Node runtime → `PATH` 中的 node → 以 `ELECTRON_RUN_AS_NODE=1` 启动当前 Electron。
- **跨设备入口。** 检测非回环 Host（或 `x-forwarded-host`），把编辑器的本地链接转换为当前设备可访问的地址；`BAOYU_DESIGN_REMOTE_HOST` 可显式指定主机名，设为 `off` 关闭。

### 应用窗口侧：`lib/client.js`

- **作品面板**（侧栏 `sidebar.panellist`，order 20）：网格 / 列表视图、搜索、按类型 / 打开时间 / 共享 / 固定筛选与排序、类型新建磁贴（含未安装技能插件的一键安装与提示词模板）、固定、重命名、复制链接、删除与撤销、缩略图、在侧栏或新标签页打开、远程设备打开提示。
- **评论卡片**：对话里的 `baoyu-design-comment` 节点，带 **View thread** 按钮打开对应编辑器。
- **更新提示**：`baoyu-design.update` 槽位，每 6 小时检查一次，通过应用的插件管理器安装；忽略某版本的状态保存在 `localStorage`。
- 内置中英文文案；`locale/*.json` 提供插件元数据。

### 其他文件

- `cordis.patch.yml`：bundle 层，挂载 `id: claude-artifacts` 行。
- `docs/DETAIL.md`、`docs/DETAIL.zh.md`：简短功能说明。
- `SOURCE.md`、`NOTICE.md`、`LICENSE`：上游来源与许可说明。

### 涉及的技能插件

| 技能 | 插件包 | 评论 | 页面请求 | 发布状态 |
|---|---|---|---|---|
| `claude-slides` | `dsh-claude-slides` | 是 | 是 | 已发布 |
| `claude-design` | `dsh-claude-design` | 是 | 是 | 已发布 |
| `claude-design-system` | `dsh-claude-design-system` | 是 | 是 | 已发布 |
| `claude-data` | `dsh-claude-data` | 是 | 是 | 已发布 |
| `claude-docs` | `dsh-claude-docs` | 是（仅 `@` 提及时） | 是 | 未发布 |
| `claude-motion` | `dsh-claude-motion` | 是 | 是 | 已发布 |
| `claude-whiteboard` | `dsh-claude-whiteboard` | 是 | 否 | 已发布 |
| `claude-sheets` | `dsh-claude-sheets` | 是 | 是 | 未发布 |

## 配置

在 profile 的 Cordis 配置或 patch 中，为本包所在行设置：

```yaml
- id: claude-artifacts
  config:
    node: /absolute/path/to/node   # 可选；运行技能脚本与 comments 的 Node 可执行文件
```

环境变量：

- `BAOYU_DESIGN_REMOTE_HOST`：跨设备访问时使用的主机名；设为 `off` 关闭远程链接。
- `DSH_HOME`：自定义 DSH 数据目录时，作品、缩略图与回收站随之迁移到 `$DSH_HOME/baoyu-design/`。

## 已知边界

- 本仓库是上游 [baoyu-design](https://github.com/JimLiu/baoyu-design) `v2.16.0`（commit `ed5972b364f58c44fdc8777473ef038f5ca002c8`）的快照，详见 `SOURCE.md`。上游只发布构建产物，因此 `lib/index.js` 与 `lib/client.js` 是可读的未压缩 bundle，而不是源码；重新导入上游会整体替换本目录。
- 许可并非单一 MIT：本包自身代码为 MIT，但技能文本、参考文档、重建的编辑器、内置引擎与图标字体等 Anthropic 材料以及第三方组件记录在 `NOTICE.md` 中。分发时不要移除 `NOTICE.md`。
- 当前快照不含测试目录；上游发版说明集中在 `package.json` 的 `baoyuDesign.releaseNotes`。
- 评论监听的 `comments` 命令由各技能插件自己的脚本提供；本包只负责启动与转发。

## License

本包自身代码与文件为 MIT；完整条款与例外见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
