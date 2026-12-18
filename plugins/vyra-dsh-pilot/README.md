# DSH Pilot（DSH 遥控领航员）

**简体中文** · [English](README.en.md)

> **一句话看懂**：让 **外部命令行或其他 AI 客户端远程操作正在运行的 DSH**（主打「别人操作自己」）。

装上这个插件后，无论是你自己写脚本，还是在 **Claude Code、Cursor、Codex** 等其他 AI 客户端里，都可以通过 `vyra-pilot` 命令行直接操控本机正在运行的 DSH：

- **远程发消息对话**：新建会话、向 DSH 发送提示词、等待 AI 回复并提取 `replyText`、读取会话状态与事件
- **远程操作 DSH 界面与配置**：通过 `console.*` 代理调用 `DSH Console` 的全部能力（打开设置页、点击界面按钮、切换模型/主题、管理插件等，**需同时安装 `dsh-vyra-dsh-console`**）
- **调用 DSH 特色能力**：调用 Agent 团队（`dsh-vyra-agent-team`）、查看或终止后台任务、在独立 `dsh web` 模式下安全重启
- **自动化回放**：用 `vyra-pilot run` 把一连串操作写成 JSON 脚本，逐步执行并做断言、捕获变量、导出报告

### 和 `DSH Console` 有什么区别？

| 插件 | 主打场景 | 谁在操作 DSH | 典型用法 |
|---|---|---|---|
| **DSH Console** | **自己操作自己** | DSH 内部的 AI | 在 DSH 对话框里让 AI 自己点界面、改设置、切模型 |
| **DSH Pilot（本插件）** | **别人操作自己** | 外部终端、脚本或其他 AI 客户端 | 在外部通过 `vyra-pilot` CLI 远程驱动 DSH 干活、发对话、控界面 |

### 快速开始

1. **安装插件**（在插件面板安装，或让 Agent 执行）：

```sh
plugin_manager install_bundle plugins/vyra-dsh-pilot
```

> 如果需要从外部操作 DSH 的 UI 界面、模型或插件设置，请同时安装 `dsh-vyra-dsh-console`。在提供了 `connection` 鉴权服务的宿主上，CLI 需要凭据（见「端点、鉴权与发现」）；插件通常会把启动令牌写进发现文件，CLI 可自动完成兑换，一般无需手动复制。

2. **在外部终端或其他 AI 客户端中用 CLI 操控 DSH**：

```sh
vyra-pilot status                                                      # 查看 DSH 运行状态与可用能力
vyra-pilot actions                                                     # 列出所有支持的操作（带中文说明/示例/风险等级）
vyra-pilot call session.run --arg content=总结当前目录 --arg title=快速任务 # 一站式：新建会话→发消息→等回复并提取 replyText
vyra-pilot call session.create --json                                  # 新建一个 DSH 会话
vyra-pilot call session.prompt --arg sessionId=s_abc --arg content=你好 # 向该会话发消息
vyra-pilot call jobs.list --json                                       # 不传 sessionId 时自动跨会话汇总最近活跃会话的后台任务
vyra-pilot call console.ui.open --arg target=settings                  # 远程打开 DSH 设置页（需装 DSH Console）
vyra-pilot call console.ui.act --arg name=模型 --arg action=click      # 按名字直接点，不必先快照
vyra-pilot call console.ui.screenshot --arg scope=modal                # 截取当前弹窗并落盘为 PNG
vyra-pilot run ./walkthrough.json --report=./out                       # 回放自动化脚本并导出报告
```

> **Windows PowerShell 用户**：直接写 `'{"target":"settings"}'` 会被 PowerShell 吞掉双引号导致 JSON 解析失败。用 `--arg key=value`（可重复，数字/布尔/对象/数组按 JSON 解析，否则按字符串传入）或把参数放进 JSON 文件用 `--args-file=./args.json`，都不需要和引号搏斗。

---

## 安全边界

外部调用默认开启 `allowPrivileged: true`，允许通过 CLI / 外部 Agent 调用全部功能（包括 `permission.setPreset`、`sandbox.setMode`、`credentials.set`、`approval.answer` 四类高权限动作，以及 `console.settings.set` 修改权限/凭据等设置命名空间）。如需收紧边界，可在插件设置中将 `allowPrivileged` 设为 `false`，恢复对上述四类高权限动作的永久拒绝（`status: forbidden`；`console.` 前缀写法同样受约束）。

`plugin.remove`、`jobs.kill` 以及被 Console 标记为不可逆的代理动作**默认需要先确认**：未带 `confirm: true` 时先返回 `confirm-required`，附带人话版影响说明（`impact`）与可直接重试的完整调用（`retry`）；用户同意后再带 `--confirm`（或 `confirm: true`）重试。仅当完全信任本 profile 的全部调用方时，才在插件设置里把 `confirmDestructive` 设为 `false`。参数本身不完整的调用会先由动作域报告缺少的参数，而不是返回一个无法执行的确认提示。

## 为什么它能写

`vyra-console` 的 CLI 只读，是因为 CLI 直接改文件会绕开 profile 锁、激活与回滚。
`vyra-pilot` 不碰文件：它把每个动作 POST 给正在运行的 DSH，由 DSH 自己的服务执行。
真正干活的始终是宿主，CLI 只负责「问」。

## 端点、鉴权与发现

```
POST /api/vyra-pilot/rpc   { action, args, confirm? }
其他方法                   405
```

端点同时应用：

- **loopback / origin 校验**（跨源或非本机来源返回 403）；
- **宿主自己的鉴权栅栏** `connection.requestRejection`（fail-closed）：缺少凭据返回 401，跨源返回 403；`connection` 服务缺失返回 503，检查异常或返回非法值返回 500。

凭据来源（按 CLI 实际行为）：

1. `--token=<launch-token>`（`dsh web` 启动时打印的 `?token=` 值）；
2. 环境变量 `$DSH_PILOT_TOKEN`；
3. 发现文件里的 `token` 字段（插件在端口绑定且 `connection` 挂载后写入，最多重试 20 次、间隔 250ms）；
4. 之前成功兑换并缓存的 cookie（按 origin 保存；当前实现固定缓存在 `~/.dsh/pilot/cookie.json`，不受 `$DSH_HOME` 影响）。

拿到启动令牌后，CLI 通过 `GET /connect?token=…` 换取带签名的 API cookie，并只保存 `name=value` 部分。发现文件 `$DSH_HOME/pilot/endpoint.json` 由插件在端口绑定后写入，内容为 `{ origin, pid, startedAt, rpcPath, plugin, token }`；Host 解析顺序为 `--url` → `$DSH_PILOT_URL` → 发现文件。发现文件里记录的进程若已不在，CLI 会明确报告陈旧记录，而不是静默连接死端口。

## 动作

`pilot.actions` 会列出全部动作及其 `mutating` / `destructive` / `requiresClient` / `riskLevel` 字段。

### 自描述与 Console 代理

| 动作 | 说明 |
|---|---|
| `pilot.actions` | 列出全部动作、是否改动、是否需要浏览器端，以及当前降级能力 |
| `console.*` | 代理 `DSH Console` 的全部动作（需同时安装 `dsh-vyra-dsh-console`）。去掉 `console.` 前缀即为 Console 动作名，例如 `console.plugin.list` → `plugin.list`、`console.ui.open`、`console.settings.set`；`console.map` / `console.actions` 保留原名。不可逆标记与确认闸门由 Console 自己的动作表决定；Console 未启用时返回 `unavailable`。`allowPrivileged: false` 时，四类高权限动作无论是裸名还是 `console.` 前缀都会被拒绝 |

### 会话（`session.*`）

| 动作 | 说明 |
|---|---|
| `session.list` | 列出已有会话，先拿到 `sessionId` |
| `session.create` | 新建真实会话（可带 `workspaceId` / `cwd` / `sessionId` / `agentPreset`），返回 `sessionId` |
| `session.rename` | 修改会话标题 |
| `session.prompt` | 向会话发消息（`content` 字符串或 PromptContentPart 数组；`mode`: `queue` 默认 / `steer`） |
| `session.cancel` | 取消会话正在进行的回复 |
| `session.state` | 读取会话当前状态 |
| `session.wait` | 等待本轮回复完成。默认精简 `assistant/message` 中冗长的 `stream` 分片并附带顶层 `replyText`；传 `includeStream: true` 保留原始分片 |
| `session.events` | 读取会话事件记录（支持 `throughSeq` / `beforeSeq` / `maxMessages`） |
| `session.selectModel` | 仅给该会话切换模型（`provider`、`model`、可选 `reasoningEffort`），不改全局默认 |
| `session.search` | 按关键词搜索会话内容 |
| `session.fork` | 从某个时间点分叉新会话（可选 `atSeq`、`allowMigration`） |
| `session.run` | 一站式任务：不传 `sessionId` 时自动创建会话，传了则复用该会话；可选按 `title` 改名、按 `provider`/`model`/`reasoningEffort` 切换模型 → 发送内容 → 等待回复（默认 `timeoutMs: 120000`）。返回 `sessionId`、`created`、`replyText` 与精简记录；`includeStream: true` 保留流式分片。`title`、`cwd`、`agentPreset` 在新建时生效，`title` 也会用于给已有会话改名 |

### Agent 团队（`team.*`）

`dsh-vyra-agent-team` 的 HTTP 面：

| 动作 | 说明 |
|---|---|
| `team.list` | 列出全部 Agent 团队（先拿 `teamId`） |
| `team.snapshot` | 查看指定团队快照（`teamId`） |
| `team.op` | 对团队执行操作，例如 `create-task`、`send-user-message`、`halt`（`op` + `body`） |

### 后台任务（`jobs.*`）

| 动作 | 说明 |
|---|---|
| `jobs.list` | 传 `sessionId` 时列出该会话启动的后台任务。**不传 `sessionId` 且无归属任务列表为空时**，会自动检查最近活跃的 20 个会话并汇总任务，返回 `{ status:'ok', aggregated:true, sessionsChecked, jobs }`；无法汇总时返回 `unavailable` 并给出 `fix` 与 `example`，不会假装「没有任务」 |
| `jobs.read` | 读取任务详情与输出（`id`，建议带 `sessionId`） |
| `jobs.kill` | 终止后台任务（`id`，不可逆，需用户确认）；跨会话访问会返回 `JOB_FOREIGN_SESSION` |

### 宿主生命周期（`host.*`）

| 动作 | 说明 |
|---|---|
| `host.status` | 查看运行形态：`kind` 为 `standalone` 或 `desktop-shell`，并返回 `hosted`、`reasons`、`origin`、`pid`、`platform`、`relaunch` 与（桌面端时的）`notice` |
| `host.relaunch` | 独立运行（`standalone`）时：以分离进程重启一个新的 `dsh web`，复用原启动参数并把实际端口固定下来；当前进程在响应发出后延迟约 800ms 优雅退出。桌面端托管（`desktop-shell`）时拒绝执行，并提示通过官方客户端菜单完整退出后重新打开 |

## CLI

`vyra-pilot <command> [options]`，命令只有四个：`actions`、`status`、`call <action> [args-json]`、`run <steps.json|->`。

| 命令 | 作用 |
|---|---|
| `actions` | 列出全部动作（说明、示例、风险等级） |
| `status` | 查看 Host 位置及是否可达 |
| `call <action> [args-json]` | 分派单个动作；位置参数可传 JSON 对象，也可以用 `--arg` / `--args-file` |
| `run <steps.json\|->` | 逐步回放自动化脚本；`-` 表示从标准输入读取。支持每步 `action`、`args`、`confirm`、`label`、`expect`（默认 `ok`，可选 `error` / `forbidden` / `refused` / `unavailable` / `confirm-required`）、`capture`（`name` 或 `name=field`，`field` 支持点号路径如 `value.teams.0.id`）、`sleepMs`、`stopOnFail`（默认 `true`）。后续步骤的 `args` 中用 `$name` 或 `${name}` 引用捕获值；`--report=<dir>` 会写入 `report.md` 与 `steps.json` |

| 选项 | 说明 |
|---|---|
| `--url=<origin>` | 指定目标 Host，例如 `http://127.0.0.1:49503` |
| `--token=<launch-token>` | `dsh web` 打印的 `?token=` 值，用于换取 cookie |
| `--arg <key=value>` | 设置一个参数，可重复；值会按 JSON 解析（数字、布尔、对象、数组），否则保留字符串 |
| `--args-file=<path>` | 从 JSON 文件读取参数对象 |
| `--confirm` | 为动作设置 `confirm: true`，通过不可逆操作确认闸门 |
| `--timeout=<ms>` | 单次请求超时，默认 `120000` |
| `--json` | stdout 输出机器可读 JSON |
| `--quiet` | 不打印 `run` 的逐步摘要 |
| `--report=<dir>` | 写出 `report.md` 与 `steps.json` |
| `--help` | 用法说明 |

退出码：`0` 成功，`1` 真失败（宿主不可达、动作被拒绝、断言失败），`2` 用法错误。

## 配置

在「设置 → 插件 → dsh-vyra-dsh-pilot」可调：

| 配置 | 默认 | 说明 |
|---|---|---|
| `confirmDestructive` | `true` | 不可逆操作是否需要 `confirm: true` |
| `allowPrivileged` | `true` | 是否允许通过 Pilot 调用四类高权限动作；设为 `false` 恢复永久拒绝 |
| `clientTimeoutMs` | `5000` | 经 Console 通道等待浏览器端应答的毫秒数，超时报告 `unavailable` |
| `longPollMs` | `25000` | Console 通道空闲长轮询时长 |

## 技能与工具

插件同时向 DSH 内注册：

- 工具 `dsh_pilot`（`{ action, args, confirm? }`），与 CLI / HTTP 端点共用同一个 `dispatch`；
- 运行时技能 `vyra-dsh-pilot`（`source: 'dsh-vyra-dsh-pilot'`），说明如何从会话内驱动另一个会话或检查安装。

> 注意：随包 `skills/SKILL.md` 仍写着四类高权限动作对一切调用方永久拒绝；这与代码里 `allowPrivileged` 默认 `true` 不一致，以代码与下方配置表为准。

## 结构

```
vyra-dsh-pilot/
├── index.js            Host 入口：配置、动作表装配、RPC 端点、发现文件、工具与技能注册
├── core.js             FORBIDDEN / ACTIONS / dispatch，唯一的分派与边界
├── core.entry.js       core 的稳定导出入口
├── tool.js             dsh_pilot 工具定义
├── domains/pilot.js    自描述：动作、边界、当前降级域
├── domains/console-proxy.js  转发给 console 插件的 dispatcher
├── domains/session.js  sessionController 的全部会话动作与 session.run / 精简等待
├── domains/team.js     dsh-vyra-agent-team 的 HTTP 面
├── domains/jobs.js     后台任务（含跨会话自动汇总）
├── domains/host.js     形态判定与独立实例的 detached 重启
├── domains/privileged.js  allowPrivileged 开启时执行四类高权限动作
├── cli.mjs             vyra-pilot：actions / status / call / run（含变量捕获、断言、报告）
├── bench.mjs           基准脚本
├── skills/SKILL.md     运行时技能正文
├── docs/DETAIL.md      补充说明（部分鉴权描述为旧版，以本 README 与代码为准）
├── docs/SKILL-REGISTRATION.md  技能注册约定
├── locale/             市场卡片与详情页文案
├── cordis.patch.yml    Host 插件行
├── test/               core / domains / host / cli / skill 测试
└── assets/             交流群二维码
```

## 开发

```sh
npm test --prefix plugins/vyra-dsh-pilot
node --test plugins/vyra-dsh-pilot/test/skill.test.mjs   # 技能注册测试（package.json 的 test 脚本尚未包含）
```

## 交流群

有问题、想提功能、想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

QQ 群二维码：`assets/qq-group.png`（与其它插件同一张）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
