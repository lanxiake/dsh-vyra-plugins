# DSH Pilot

从外部驱动真实的 DeepSeek Harness：`vyra-pilot` 命令行 + `dsh_pilot` 工具。

- 建会话、发消息、等回合结果、读状态与事件
- 操作整机控制台（`console.*` 直接转发给 `vyra-dsh-console` 自己的 dispatcher，不复制动作表）
- 调用 Agent 团队（走 `dsh-vyra-agent-team` 自己的 HTTP 面）
- 查看/终止后台任务
- 在独立 `dsh web` 实例上安全重启（桌面端托管时拒绝并给出官方操作指引）
- 可回放的分步脚本 `run`，逐步断言、导出报告

```sh
vyra-pilot status
vyra-pilot actions
vyra-pilot call session.create --json
vyra-pilot call session.prompt '{"sessionId":"s_abc","content":"hi"}'
vyra-pilot run ./walkthrough.json --report=./out
```

安装：

```sh
# 在插件面板里安装本目录，或：
plugin_manager install_bundle plugins/vyra-dsh-pilot
```

改变权限的四类动作（沙箱模式、权限预设、审批应答、凭据写入）永远拒绝；
`plugin.remove` 与 `jobs.kill` 受 `confirmDestructive` 约束。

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
