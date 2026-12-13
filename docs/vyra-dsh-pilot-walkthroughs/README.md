# vyra-dsh-pilot 真机走查

这 15 个 `steps.json` 是**对着真实运行的 DSH** 跑的验收脚本——不是单测的替身。
配套说明见 [../vyra-dsh-pilot-real-client-test.md](../vyra-dsh-pilot-real-client-test.md)。

## 用法

```sh
# 1. 起一个独立实例（不要用 desktop profile，别碰你在用的那个）
dsh --profile web --no-open --port 45991

# 2. 跑（CLI 会自己从发现文件取凭据，不需要手抄 token）
cd plugins/vyra-dsh-pilot
node cli.mjs run ../../docs/vyra-dsh-pilot-walkthroughs/smoke.json --report=/tmp/pilot-out
```

`--report=<dir>` 会写出 `report.md`（人看）和 `steps.json`（机器看）。
退出码：`0` 通过、`1` 有步骤失败、`2` 用法错误。

## 两个前置条件

| 走查 | 前置 |
|---|---|
| `appearance` / `ui-full` | **浏览器页面要开着**（channel 才连得上），并等 2 秒 |
| `team-*` / `settings-paging` | profile 要有**可写的团队数据根**与合法模型配置 |

`coverage.json` 第一步带 `sleepMs: 2000`，就是给浏览器 channel 的握手时间——
页面刚打开就立刻调用会拿到 `unavailable`，那是真话，不是你测错了。

## ⚠️ `relaunch-busy.SEPARATE.json` 必须单独跑

这个走查在一条长回合正在跑时触发 `host.relaunch`。重启会**轮换启动密钥**，
同一批里它后面的走查全部会 401。这不是缺陷——密钥确实换了，新密钥由插件
写回发现文件，下一次调用照常工作。

## 覆盖一览

| 文件 | 步数 | 覆盖 |
|---|---|---|
| `smoke.json` | 9 | 端到端基本链路 |
| `coverage.json` | 16 | console 目录、团队、jobs、权限（含握手等待） |
| `session-actions.json` | 10 | rename/selectModel/prompt/wait/fork/cancel/events |
| `session-advanced.json` | 19 | 双会话并发、fork 后继续、长回合取消、空标题、不存在会话 |
| `jobs.json` | 10 | 会话作用域、read、确认门、跨会话拒绝 |
| `boundaries.json` | 23 | 非法参数、三会话并发、四个权限动作、超时 |
| `console-ops.json` | 14 | model/settings/skill/mcp、插件启停、未知动作 |
| `settings-paging.json` | 17 | settings 读写、非法 patch、mcp、分页 |
| `appearance.json` | 9 | 主题、侧栏、locale（含错误形状） |
| `ui-full.json` | 12 | 真浏览器开设置/点击/关闭、坏 ref、坏 verb |
| `team-lifecycle.json` | 13 | 建队、派活、幂等键、halt、halt 后拒绝 |
| `team-advanced.json` | 13 | 多 agent、bot、halt/resume、不存在团队 |
| `team-claim.json` | 17 | 认领/抢占/释放、删 Lead 被拒、删成员幂等、默认模型 |
| `team-e2e.json` | 8 | 群消息 → 真干活 → completed |
| `relaunch-busy.SEPARATE.json` | 4 | 带运行中回合重启 |

## 写新走查时

- `capture` 决定怎么取值：`"sid=sessionId"` 取顶层字段，`"tid=value.teams.0.id"`
  走点号深路径，裸名 `"x"` 取 `{status, value}` 信封的 `value`。**存不到就本地失败**，
  不会把字面量 `$x` 发给宿主。
- `expect` 默认 `ok`；要断言失败就写 `error` / `forbidden` / `unavailable` / `confirm-required`。
- 负向用例要断言**具体状态**，别只断言「不是 ok」——`forbidden` 和 `error` 是两回事。
- 团队/Bot 这类会持久化的对象，名字要唯一（`Date.now()` 或固定名 + 断言已存在），
  否则第二次跑会撞名。