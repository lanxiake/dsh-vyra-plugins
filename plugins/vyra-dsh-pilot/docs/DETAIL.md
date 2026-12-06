# DSH Pilot — 外部驱动真实 DSH

`vyra-pilot` 是 DSH 的「遥控领航员」：在 DSH 之外，用命令行或任意程序驱动一个**真实运行中**
的 DSH —— 建会话、发消息、等回合结果、操作整机控制台、调用 Agent 团队、查看后台任务，
以及在独立实例上安全重启。

它与 `vyra-console` 的区别是本质的：那个 CLI 只读；这个 CLI **会写**，但写的不是文件，
而是向正在运行的 DSH 进程发 POST。所有动作都由 DSH 自己的服务执行（和 Web UI 走同一条路），
所以不会被 profile 锁、激活与回滚机制绕开——这里根本没有绕开的可能。

## 装好之后能用什么

| 命令 | 作用 |
|---|---|
| `vyra-pilot status` | DSH 在哪、通不通、是桌面端托管还是独立实例 |
| `vyra-pilot actions` | 全部动作、哪些会写、哪些域当前降级 |
| `vyra-pilot call <action> [json]` | 执行一个动作 |
| `vyra-pilot run steps.json` | 可回放的分步脚本，逐步断言、可导出报告 |

动作族：

| 域 | 动作 | 说明 |
|---|---|---|
| `console.*` | 任意 `vyra-dsh-console` 动作 | 直接转发给 console 插件的 dispatcher，不复制动作表 |
| `session.*` | `list` `create` `rename` `prompt` `cancel` `state` `wait` `events` `selectModel` `search` `fork` | 经由宿主 `sessionController`，就是 Web UI 自己在调的那个服务 |
| `team.*` | `snapshot`、`op`（`create-team` / `create-task` / `send-user-message` …） | 经由 `dsh-vyra-agent-team` 自己的 `/api/agent-team/*` 接口 |
| `jobs.*` | `list` `read` `kill` | 后台任务 |
| `host.*` | `status` `relaunch` | 实例形态与重启 |

## 三条硬约束

1. **权限动作永久拒绝**：沙箱模式、权限预设、审批应答、凭据写入，任何调用方都不行。
2. **`host.relaunch` 分两种形态**：桌面端托管（Electron 外壳）时**拒绝并给出官方操作指引**
   —— 插件杀宿主会让外壳弹「应用无法启动或已意外停止」，自己再拉起会与宿主抢端口；
   独立 `dsh web` 实例则「先起新进程、老进程优雅退出」，成功判据只有一条：端口重新开始监听。
3. **仅限本机 loopback，无令牌**（按使用者决定）。端点 `POST /api/vyra-pilot/rpc` 只接受
   Host 头为本机地址、非同跨站标记、Origin 与 Host 一致的请求。

## 怎么找到正在跑的 DSH

插件在 Web 服务绑定端口后写一份发现文件：

```
$DSH_HOME/pilot/endpoint.json
{ "origin": "http://127.0.0.1:49503", "pid": 12345, "startedAt": …, "rpcPath": "/api/vyra-pilot/rpc" }
```

CLI 的解析顺序是 `--url` → `$DSH_PILOT_URL` → 发现文件。记录里的 pid 已经不在了，
`status` 会标 `[STALE]`，提示你换 `--url` 指向活着的实例，而不是让你对着死端口猜
`ECONNREFUSED`。

## 回放脚本

`run` 是一份 JSON：每一步一个 `action`，可带 `args`、`expect`（默认 `ok`）、`capture`
（把 `value` 存下来，后续步骤用 `$名字` 引用）、`stopOnFail`。`--report=<dir>` 会写出
`report.md` 与 `steps.json`。这是把「手动点一遍」变成「可回归的一条命令」的那一环。

## 典型场景

- **测试**：起一个新会话 → 发一句 → 等回合结束 → 断言产物 → 关掉，全程一条 `run`。
- **外部程序集成**：你的脚本/守护进程通过 `call` 驱动 DSH 干活，不需要打开界面。
- **Agent 自省**：会话里的 Agent 用 `dsh_pilot` 工具检查自己的会话、任务与整机状态。
