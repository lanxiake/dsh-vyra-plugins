# DSH Pilot（DSH 遥控领航员）

> **一句话看懂**：让 **外部命令行或其他 AI 客户端远程操作正在运行的 DSH**（主打「别人操作自己」）。

装上这个插件后，无论是你自己写脚本，还是在 **Claude Code、Cursor、Codex** 等其他 AI 客户端里，都可以通过 `vyra-pilot` 命令行直接操控本机正在运行的 DSH：

- **远程发消息对话**：新建会话、向 DSH 发送提示词、等待 AI 回复、读取会话状态与事件
- **远程操作 DSH 界面与配置**：通过 `console.*` 代理调用 `DSH Console` 的全部能力（打开设置页、点击界面按钮、切换模型/主题、管理插件等，**需同时安装 `dsh-vyra-dsh-console`**）
- **调用 DSH 特色能力**：调用 Agent 团队（`dsh-vyra-agent-team`）、查看或终止后台任务、在独立 `dsh web` 模式下安全重启
- **自动化回放**：用 `vyra-pilot run` 把一连串操作写成 JSON 脚本，逐步执行并做断言、导出报告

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

> 如果需要从外部操作 DSH 的 UI 界面、模型或插件设置，请同时安装 `dsh-vyra-dsh-console`。

2. **在外部终端或其他 AI 客户端中用 CLI 操控 DSH**：

```sh
vyra-pilot status                                                      # 查看 DSH 运行状态与可用能力
vyra-pilot actions                                                     # 列出所有支持的操作（带中文说明/示例/风险等级）
vyra-pilot call session.run --arg content=总结当前目录 --arg title=快速任务 # 一站式：新建会话→发消息→等回复并提取 replyText
vyra-pilot call session.create --json                                  # 新建一个 DSH 会话
vyra-pilot call session.prompt --arg sessionId=s_abc --arg content=你好 # 向该会话发消息
vyra-pilot call jobs.list --json                                       # 不传 sessionId 自动跨会话汇总后台任务
vyra-pilot call console.ui.open --arg target=settings                  # 远程打开 DSH 设置页（需装 DSH Console）
vyra-pilot call console.ui.act --arg name=模型 --arg action=click      # 按名字直接点，不必先快照
vyra-pilot call console.ui.screenshot --arg scope=modal                # 截取当前弹窗并落盘为 PNG
vyra-pilot run ./walkthrough.json --report=./out                       # 回放自动化脚本并导出报告
```

> **Windows PowerShell 用户**：直接写 `'{"target":"settings"}'` 会被 PowerShell 吞掉双引号导致 JSON 解析失败。用 `--arg key=value`（可重复，数字/布尔自动按类型传入）或把参数放进 JSON 文件用 `--args-file=./args.json`，都不需要和引号搏斗。

---

## 安全边界

外部调用默认开启 `allowPrivileged: true`，允许通过 CLI / 外部 Agent 调用全部功能（包括 `permission.setPreset`、`sandbox.setMode`、`credentials.set` 以及 `console.settings.set` 修改权限/凭据等全部设置命名空间）。如需收紧边界，可在插件设置中将 `allowPrivileged` 设为 `false`，恢复对上述四类高权限动作的永久拒绝（`status: forbidden`）。

`plugin.remove` 与 `jobs.kill` 等不可逆操作**默认需要先确认**：未带 `confirm: true` 时先返回 `confirm-required`，附带人话版影响说明与可直接重试的完整调用；用户同意后再带 `--confirm`（或 `confirm: true`）重试。仅当完全信任本 profile 的全部调用方时，才在插件设置里把 `confirmDestructive` 设为 `false`。

## 为什么它能写

`vyra-console` 的 CLI 只读，是因为 CLI 直接改文件会绕开 profile 锁、激活与回滚。
`vyra-pilot` 不碰文件：它把每个动作 POST 给正在运行的 DSH，由 DSH 自己的服务执行。
真正干活的始终是宿主，CLI 只负责「问」。

## 端点与发现

```
POST /api/vyra-pilot/rpc   { action, args, confirm? }
GET  (其它方法一律 405)
```

仅本机 loopback，无需令牌（使用者的决定）。发现文件
`$DSH_HOME/pilot/endpoint.json` 由插件在端口绑定后写入；CLI 的解析顺序是
`--url` → `$DSH_PILOT_URL` → 发现文件。

## 结构

```
index.js              Host 入口：动作表装配、RPC 端点、发现文件、工具与技能注册
core.js               FORBIDDEN / ACTIONS / dispatch，唯一的分派与边界
tool.js               dsh_pilot 工具定义
domains/pilot.js      自描述：动作、边界、当前降级域
domains/console-proxy.js  转发给 console 插件的 dispatcher
domains/session.js    sessionController 的全部会话动作
domains/team.js       dsh-vyra-agent-team 的 HTTP 面
domains/jobs.js       后台任务
domains/host.js       形态判定与独立实例的 detached 重启
cli.mjs               vyra-pilot：actions / status / call / run
cli.mjs               run 的步骤执行、变量捕获、断言、报告
```

## 交流群

有问题、想提功能、想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

QQ 群二维码：`assets/qq-group.png`（与其它插件同一张）。
