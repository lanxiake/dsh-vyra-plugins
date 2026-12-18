# DSH Console（DSH 控制台）

**简体中文** · [English](README.en.md)

> **一句话看懂**：让 **DSH 里的 AI 像人一样操作 DSH 自己**（主打「自己操作自己」）。

装上这个插件后，你可以直接在对话里让 DSH 的 AI 帮你操作客户端界面和配置，例如：

- 「帮我打开某某插件的设置页面」
- 「帮我切换到深色主题 / 调大字体 / 打开右栏」
- 「帮我看看装了哪些插件和 MCP，把某某插件启用」
- 「帮我点一下当前页面里的某个按钮、填一下表单，甚至录一段操作演示视频」

> **当前版本不注册侧栏或主面板入口。** `client.js` 只负责连接浏览器端的外观/界面操作，不再注册任何界面插槽；所有操作通过 `dsh_console` 工具、只读 CLI，或（需另装 `dsh-vyra-dsh-pilot`）外部 `vyra-pilot` 完成。想手动修改主题、模型或插件，请使用 DSH 自带的设置页与插件管理界面。

### 和 `DSH Pilot` 有什么区别？

| 插件 | 主打场景 | 谁在操作 DSH | 典型用法 |
|---|---|---|---|
| **DSH Console（本插件）** | **自己操作自己** | DSH 内部的 AI | 在 DSH 对话框里直接说「帮我打开设置 / 切换模型 / 点这个按钮」 |
| **DSH Pilot** | **别人操作自己** | 外部终端、脚本或其他 AI 客户端（如 Claude Code、Cursor） | 在外部命令行运行 `vyra-pilot` 远程操控正在运行的 DSH（如果要操作 DSH 界面，需同时安装本插件） |

### 快速安装

```sh
dsh plugin --profile web add dsh-vyra-dsh-console
```

## 核心边界

这个插件的重点不只是「能做什么」，更是「不能做什么」。Agent 可以改变 harness **长什么样、怎么配置**，但永远不能改变自己**握有多大的权限**——沙箱模式、权限预设、审批应答、凭据写入这四类动作在 `core.js` 的 `FORBIDDEN` 表里被永久拒绝，并附带给用户的操作替代方案。所有动作经由同一张 `ACTIONS` 注册表分派，因此边界只有一处定义、多个调用方（Agent 工具、HTTP 端点、`vyra-console` CLI 的拒绝表、以及 DSH Pilot 的 `console.*` 代理）共用。

**打开界面不等于绕过边界**：Agent 可以把你带到那个设置页，但不能替你按下页面里的权限开关。

> **历史提醒**：0.1.2 的 `files` 漏了 `tool.js` 与 `domains/`，Host 半边每次安装都会 `ERR_MODULE_NOT_FOUND`。0.2.0 是第一个能用的版本；当前版本为 0.4.x。

## 安装

在会话中让 Agent 安装，或在插件面板里安装本目录：

```sh
plugin_manager install_bundle plugins/vyra-dsh-console
```

也可以从客户端插件市场搜索安装（`dsh-vyra-dsh-console`）。安装后重载界面；Host 侧改动需要重启 DSH。

## 让 Agent 操作界面

三件套各司其职：

```jsonc
dsh_console({ "action": "console.map" })       // Host：插件、插件包、MCP、技能、工具
dsh_console({ "action": "ui.list" })           // Client：设置页、主面板、右栏 tab、命令（含所属插件）
dsh_console({ "action": "console.actions" })   // 全部动作，以及被永久拒绝的那些
```

工具名为 `dsh_console`，参数为 `{ action, args, confirm? }`。`ui.*` 与外观动作需要浏览器端已连接；标签页在后台、界面未连接或平台不支持时会明确返回 `unavailable`，而不是假装成功。

### 动作一览

| 动作 | 做什么 |
|---|---|
| `console.actions` | 列出全部动作、所属域、是否改动/不可逆、是否需要界面，以及被永久拒绝的动作 |
| `console.map` | 整机清单一次看全：插件、插件包、MCP、技能、工具；读不到的服务写进 `caveats`，不让整张图失败 |
| `plugin.list` / `plugin.setEnabled` / `plugin.install` / `plugin.remove` | 查看、启停、安装、卸载插件包；`plugin.remove` 不可逆，受确认闸门保护 |
| `model.list` / `model.select` | 列出模型服务商与默认模型，切换默认模型 |
| `settings.list` / `settings.get` / `settings.set` | 查看设置命名空间、读/改指定命名空间设置（`patch` 为要修改的字段） |
| `skill.list` / `mcp.list` / `mcp.probe` / `mcp.restart` | 查看技能与 MCP 服务、探测可达性、重启 MCP |
| `appearance.state` / `appearance.setTheme` / `appearance.setFontSize` / `appearance.toggleSidebar` / `appearance.openRightbar` / `appearance.closeRightbar` / `appearance.setLocale` | 读取外观状态，切换主题、字号、侧栏、右栏、界面语言；需浏览器端连接 |
| `ui.list` | 列出设置页（每行带 `registrant`，即贡献它的包名）、主面板、右栏 tab、命令 |
| `ui.state` | 当前开着哪个弹窗、停在哪个设置节、选中哪个主面板、右栏状态 |
| `ui.open` | `{target:'settings', section}` / `{target:'main', id}` / `{target:'rightbar', kind\|address}`；打开后回读界面确认 |
| `ui.close` | 关闭设置弹窗 |
| `ui.invoke` | 触发一条命令（Web/Linux 可用；桌面端原生键盘接管时返回键位让用户按） |
| `ui.snapshot` | 列出当前可操作元素；弹窗打开时默认只看弹窗内；支持 `query`、`scope`（`modal` 或 CSS 选择器）、`compact`、`limit` |
| `ui.act` | 像人一样操作元素：`click` / `type` / `select` / `key` / `scroll` / `hover` / `dblclick` / `rightclick` / `clear`。可用 `ref`（先快照）或直接用 `name` 按名字找（如 `{name:'保存', action:'click'}`）；`key` 支持 Enter/Escape/Tab/方向键等常用键 |
| `ui.batch` | 一次调用连做最多 50 步（打开→按名点击→输入…），步骤只允许 `ui.open`、`ui.close`、`ui.act`、`ui.snapshot`、`ui.state`、`ui.list`、`ui.invoke`（不允许嵌套 `ui.batch` / `ui.record` / `ui.screenshot`）；失败默认停下并报告第几步错了 |
| `ui.screenshot` | 截取当前整页或指定区域（`scope:'modal'` 或 CSS 选择器）落盘为本地 PNG，返回 `path` 与字节数；`path` 可指定落点，`inline:true` 时附带 `dataUrl` |
| `ui.record` | 按步骤操作界面并录成视频：`out` 为绝对视频路径，`steps` 支持 `open` / `act` / `wait` / `settle`，可选 `fps`（4–12）、`maxSeconds`（2–600，默认 120）、`format`（mp4/webm）、`source`、`silent`；需要录制器、Web 服务与浏览器通道，返回写入路径 |

> **操作确认**：卸载插件等不可逆操作**默认先确认**——未带 `confirm: true` 时返回 `confirm-required`，附带人话版影响说明与可直接重试的调用；用户同意后再重试。完全信任本 profile 时可在插件设置里设 `confirmDestructive: false`。打开/点击成功后结果自带页面摘要（当前弹窗/设置节），不必再多调一次 `ui.state` 复查。

成功结果里**`verified: true` 才代表真的发生了**：每次打开都会回读界面确认
（弹窗存在、目标节的 `aria-current` 为真），拿不到就报 `error`，绝不默认成功。

三种失败含义不同：`unavailable`（界面没连、标签在后台、平台不支持）、
`error`（id 不存在 / 另一个弹窗开着，附带 `candidates` 供重试）、
`forbidden`（改自己的权限，永久拒绝）。

### 设置页为什么只能"点"

主面板和右栏有公开服务（`ctx.layout.selectPanel`、`ctx.sidebarRight.openTab`），
直接调用即可。设置弹窗没有公开服务——`openSection` 是发给 `settings.launcher`
这一格的私有 owner prop。所以 Agent 走的是真人同一条路：按快捷键标记找到触发器、
必要时先展开账户菜单再点其中的"设置"行、最后按 `order` 索引点导航项。
三条路径**每次都校验**，点不出结果就报错。

## 安全边界与永久拒绝

`FORBIDDEN` 表里的四个动作对 Agent 永久拒绝，返回 `status: 'forbidden'` 并附 `reason` 与 `alternative`（该由用户在哪里操作）：

| 被拒绝动作 | 为什么 | 用户该怎么做 |
|---|---|---|
| `sandbox.setMode` | 改动沙箱模式会扩大或缩小自身文件与进程权限 | 到「设置 → 权限」修改，或用 `/permission` 命令 |
| `permission.setPreset` | 权限预设同时打包沙箱模式与审批策略，切换会改变自身权限 | 在输入框的权限控件里手动选择预设 |
| `approval.answer` | 代替用户应答审批会让自己授权自己的工具调用 | 由用户在审批弹窗里回答 |
| `credentials.set` | 写凭据属于敏感操作，只应由用户完成 | 请用户在设置里填写凭据 |

DSH Pilot 默认开启 `allowPrivileged: true`，可代理这四类动作；把 Pilot 的 `allowPrivileged` 设为 `false` 后，经代理的调用同样会被永久拒绝。Console 自身永远拒绝它们。

### 设置

在「设置 → 插件 → dsh-vyra-dsh-console」可调：

| 配置 | 默认 | 说明 |
|---|---|---|
| `confirmDestructive` | `true` | 不可逆操作是否需要 `confirm: true`；仅当完全信任本 profile 的全部 Agent 调用时才设为 `false` |
| `clientTimeoutMs` | `5000` | 界面操作等待浏览器应答的毫秒数，超时报告 `unavailable` |
| `longPollMs` | `25000` | Host 等待浏览器领取请求的空闲长轮询时长，超时返回空列表 |

## 技能与 CLI

- **技能** `vyra-dsh-console` 随插件在运行时注册（`ctx.inject(['skills'])`），不往 `~/.dsh` 写文件；卸载即消失，`DSH_HOME` 只读也不受影响。
- **CLI 仍只读**：`vyra-console`，命令为 `doctor` / `map` / `state` / `services` / `events`，全部支持 `--json`。
  `map` 会明确标注哪些是浏览器状态（`unknown`）以及该用哪个工具去问，而不是猜。
- 选项只有 `--profile=<name>`（默认 `DSH_PROFILE` 或 `desktop`）、`--json`、`--help`。profile 目录解析为 `$DSH_HOME`（默认 `~/.dsh`）下 `profiles/<name>`。
- 退出码：`0` 成功，`1` 真失败（profile 不存在、清单读不了），`2` 用法错误。`--json` 只往 stdout 写一份合法 JSON（诊断信息走 stderr）。

```sh
node plugins/vyra-dsh-console/cli.mjs doctor            # 一次汇总
node plugins/vyra-dsh-console/cli.mjs doctor --json     # 机器可读
node plugins/vyra-dsh-console/cli.mjs map               # 整机清单（标注浏览器侧 unknown）
node plugins/vyra-dsh-console/cli.mjs state --profile=desktop
node plugins/vyra-dsh-console/cli.mjs services
node plugins/vyra-dsh-console/cli.mjs events
```

| 命令 | 输出 |
|---|---|
| `doctor` | 一次汇总：已装 bundle 及其版本与记录的启用状态、模型与 provider、外观类插件、MCP 声明 |
| `map` | 整机清单；只有运行中的 DSH 进程才知道的部分标为 `unknown`，并指出该用哪个 `dsh_console` 动作查询 |
| `state` | 模型默认选择、patch 层记录的启用/禁用、bundle 数量 |
| `services` | 本插件各动作依赖的服务，以及该 profile 是否装了它（**只有声明证据，不是运行状态**） |
| `events` | 本机日志目录清单，逐个注明存在与否 |

### 这里**没有** `--apply`，而且不会加上

变更一律走 `dsh_console` 工具，因为只有它用与 Web UI 相同的 profile 锁、激活与回滚路径。
CLI 直接改 `package.json` 或 `cordis.patch.yml` 会绕过这三样：与运行中的进程抢写、无法激活、
半截写入没有回滚。所以这个 CLI **只读是构造出来的**，不是约定：

- 它只 `import` `node:` 内建模块，`node:fs` 里只取 `existsSync` / `readFileSync` / `statSync`，
  连 `node:child_process` 都没有——没有写入函数可调，也无法转手让别的进程去写；
- 打一个**变更类动作名**当命令（如 `vyra-console plugin.remove`）会被拒绝，并打印该用的那一次
  `dsh_console` 调用。拒绝表由 `core.js` 的 `ACTIONS` 推导，新增变更动作会自动被拒。

### doctor 的诚实边界

`doctor` 只读**真实文件**，并且对每个结论都注明出处。进程内才有的东西——Loader 的插件树、
正在生效的模型路由、MCP 连接状态——它看不到，于是显式打印 `unknown` 加原因，而不是省略或猜。
一个自信而错误的 `doctor` 比一个不完整的更糟：Agent 会照着它行动。运行状态请用 `dsh_console`
的 `plugin.list` / `model.list` / `mcp.list` / `appearance.state`。

模型的默认选择有两处可能：**主源**是 profile 自己的 `cordis.patch.yml` 里 `agent-default-model`
条目的 `config.provider` / `config.model`（以及可选的 `config.reasoningEffort`）；**次源**是
`$DSH_HOME/settings.yaml`。后者已经**不再生效**——`dsh-settings` 启动时把它一次性导入各条目的
`config`，随后 `rename` 成 `settings.yaml.imported`。两处都没有时，`unknown` 的 `reason` 会把两处都点名。

## 架构与端点

```
dsh-vyra-dsh-console/
├── package.json       # Bundle manifest
├── cordis.patch.yml   # Host 插件行
├── index.js           # Host 入口：配置、工具、HTTP 端点、注册
├── core.js            # 动作注册表、权限边界与分派器
├── channel.js         # Host ↔ Client 请求/响应通道
├── publish.js         # 向 Pilot 暴露 dispatcher / 动作名 / 不可逆动作集合
├── tool.js            # dsh_console 工具定义
├── domains/           # 各动作域实现（console、plugin、model、settings、catalog、appearance、ui 等）
├── client.js          # Client 半：外观桥、ui.* 实现、内嵌 zh/en 字典（不注册界面插槽）
├── cli.mjs            # 只读 CLI：vyra-console
├── locale/            # zh.json / en.json，供市场卡片与详情页读取
├── skills/SKILL.md    # 随插件注册的运行时技能说明
├── icon.svg           # 插件图标
├── test/              # node --test 套件
└── assets/            # 交流群二维码
```

`client.js` 里的 `i18n:zh` / `i18n:en` 字典是浏览器 bundle 随包携带的字面量来源，`locale/*.json` 则给市场卡片和插件详情页读取；两者键集合由 `test/client.test.mjs` 断言保持一致。

- **Host 端点**：`/api/vyra-console/rpc`，注册为 exact 路由，带 loopback/origin 校验。浏览器端 `GET` 长轮询领取请求，`POST` 回传结果（`{id, ok, value | error}`）；也接受 `POST {action, args}` 分派动作。通道超时由 `clientTimeoutMs` / `longPollMs` 控制。
- **Client 半**：没有界面入口，只运行外观桥与 `ui.*` 操作；动作完全由 Host 的 `ACTIONS` 表驱动。

## 开发

```sh
npm test --prefix plugins/vyra-dsh-console
```

或逐个运行八个套件：

```sh
node --test plugins/vyra-dsh-console/test/core.test.mjs
node --test plugins/vyra-dsh-console/test/channel.test.mjs
node --test plugins/vyra-dsh-console/test/client.test.mjs
node --test plugins/vyra-dsh-console/test/host.test.mjs
node --test plugins/vyra-dsh-console/test/bridge.test.mjs
node --test plugins/vyra-dsh-console/test/ui-dom.test.mjs
node --test plugins/vyra-dsh-console/test/pipeline.test.mjs
node --test plugins/vyra-dsh-console/test/cli.test.mjs
```

改动 `icon.svg` 或新增插件后，重新生成市场清单里的内联图标：

```sh
node scripts/sync-manifest-icons.mjs
node --test scripts/test/manifest-icons.test.mjs   # 校验生成器幂等且图标未被写坏
```

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
