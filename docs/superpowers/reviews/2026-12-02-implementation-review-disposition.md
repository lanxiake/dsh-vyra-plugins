# 实现评审 · 采纳记录

> 评审日期：2026-12-02 ｜ 报告：[2026-12-02-design-review-implementation.md](./2026-12-02-design-review-implementation.md)
> 共 24 条发现（4 blocker / 7 high / 其余中低）

## 0. 结论

评审判「不能照现在的文档直接开工」。我逐条核对后：

- **2 条 blocker 的推论被探针推翻**（IB-2、以及 IB-4 与架构评审 H-1 重叠部分的严重度）；
- **2 条 blocker 成立**（IB-1、IB-3），已改；
- **7 条 high 全部成立**，已逐条改进设计与计划。

## 1. 被探针推翻的：IB-2

**评审说**：`CreateAgentOptions.meta` 白名单里没有 bot/task 这一维
（`dsh-agent/src/index.ts:80-87`），所以"任务会话第一轮"无法知道自己是哪条任务，
§3.3 的身份链在任务会话第一轮必然落进 `return ''`。

**证据核对**：评审引用的 `meta` 白名单**是对的**。我核对了原文：

```ts
readonly meta?: {
  readonly cwd?: string
  readonly parentSession?: SessionId
  readonly isSeeded?: boolean
  readonly origin?: 'subagent'
  readonly delegationDepth?: number
  readonly agentPreset?: string      // ← 确实没有 bot/task
}
```

**但推论不成立**。同一个接口的上方写着（`index.ts:60-68`）：

> "The caller supplies the single live `sessionId` shared by the agent registry and session log
> (e.g. an ACP-generated id)"

而且 `sessionId` 是**必填**字段（`readonly sessionId: SessionId`），不是可选的。
**评审漏看了这一行**——身份不需要走 `meta`，走 `sessionId` 本身即可。

### 探针验证（`test/probes/p-session-id.mjs`，真宿主）

| 问题 | 结果 |
|---|---|
| S1 传自定义 `sessionId` → `agent.id` 就是它？ | ✅ `agent-team-task-k_dead01` 原样保留 |
| S2 能被 `agents.get(id)` 查到？ | ✅ |
| S3 重复 id 被拒？ | ✅ `session "…" already exists` |
| S4 能从 id 反查出任务号？ | ✅ `k_dead01` |

**处置**：`spawn` 自己命名会话 `agent-team-task-<taskId>`，`identityOfSession` 加一条
"解析 id" 的兜底。`agents.create` 之后、`tasks/` 落盘之前的那个窗口也就不存在了。

## 2. 成立的 blocker：IB-1（`whoOwns` 缺 `teamId`/`isLead`）

**评审证据准确**。我核对了：

```js
// lib/tools/lead.js:305
if (where === null || typeof where !== 'object' || !filled(where.teamId)) {
  return { where: null, refusal: refusal(LEAD_TOOL_CODE.UNKNOWN_SESSION, …) }
}
```

我第一版的 `whoOwns` 返回 `{ kind, botId }`，**没有 `teamId`**。照那样换 `rt.locate` 的实现，
**所有 Lead 工具立刻变成 `unknown-session`**。而计划里还写着"保留旧签名"——那是不可能的。

**处置**：`ownerOf` 返回 `{ kind, botId, teamId, isLead, taskId?, settled }`，
registry 的 `index()` 额外建 `botTeam`（botId→teamId）与 `teamLead`（teamId→leadBotId）两张表。
验收里加一条：**替换 `rt.locate` 后 `lead.js` 一行不改，Lead 工具仍可用**。

## 3. 成立的 blocker：IB-3（"每期可运行"不成立）

**评审证据准确**：`registry.index({ bots, tasks })` 两个都要，
而第一版 MVP-1 只加 `bots/`，`tasks/` 留到 MVP-2 —— MVP-1 结束时身份恒为 `''`。

**处置**：重排为 M0–M5：

| 期 | 内容 |
|---|---|
| **M0** | 数据模型（`bots/` + `tasks/` + `teams/` 三份一次做完）+ 迁移 |
| M1 | 身份 |
| M2 | 任务 = 会话（`spawn`） |
| M3 | 并发 |
| M4 | @ 派发 |
| M5 | 面板 |

**迁移从最后提到最前**（评审也指出 MVP-6 应提前）：放最后的话，老用户一装新版本就看到"团队没了"。

## 4. IB-4 与架构评审 H-1 是同一处

两份评审**独立指出同一个错误**：`isParked(teamId, t.id, t.attemptId)` 三参 vs 四参。
这是最强的信号——两个不相干的人读到同一行都发现它错了。

**处置**：已改成四参，并建议整个 `isParked` 收对象（位置错从"静默出错"变成"读不到字段"）。

## 5. high：全部采纳

| # | 发现 | 处置 |
|---|---|---|
| IH-2 | T3.3 漏了 `store.parking` / `agentKey`，且"漏一处会报错"是错的 | 已列入，并**删掉 `store.parking`**（评审建议 1） |
| IH-5 | T2.2 估 2h 偏低 | 改 **1 天**，并列了四件必须一起做的事 |
| IH-7 | **persona 渲染两遍** | 已改：复用同一 `IDENTITY_SECTION`，不新增第二个 |
| IH-3 | `agents[*].status` 语义未定义 | 降级为"前台状态"，并发从 `tasks/` 派生 |
| IH-4 | 破坏面 300–400/1051 条断言没写 | 见下方第 7 节 |
| IH-6 | 快照 `activity` 单会话 | 改成三层字段 |
| IH-1 | `onMemberIdle` 没改 | 计划 T3.2b |

### IH-7 的核对（这条最容易漏）

评审说"宿主无覆盖语义，同 order 会追加"，引的是本仓库自己的
`test/probes/t3-section-probe.mjs:10-12`。**我读了那个文件，原文确实这么写**：

> "It does NOT test 'a higher order overrides a lower one': the Host concatenates sections
> in order and has no override semantics, so that risk does not exist"

所以必须**复用** `IDENTITY_SECTION`（`constants.js:92`）与 `IDENTITY_ORDER = 10100`，
让新实现**替换** `materialize.js:744-748` 的静态 persona 注册，而不是并存。
我第一版写的 `agent-team:bot-identity` / `10300` 会让人格出现两次。已改。

## 6. 评审确认"文档是对的"的四条（已核对）

评审从 asar 解出源码核实的四条，与文档一致：

- `systemPrompt.section({ name, order, text, interpolate })`
- `AssembleContext.agent`（带 `agent.id`）
- `followup` / `steer(message: UserMessage)`
- `§3.1 address` / `§3.3 文本拼装` / `§D.3 计数方向` / `§3.5 key 拼接写法`

## 7. 破坏面（评审提出，我采纳并细化）

评审估：**约 300–400 / 1051 条断言要改（30–38%）**，其中 `team.tasks` 拆出一次性影响 200+ 条。

**这是本期最大的隐性成本**，计划里只提了 `session-claim.test.mjs` 一个文件，确实不够。

处置：
- **M0 的任务里明确写"现有测试的处置"**：哪些断言要改、哪些要删、哪些保留。
- 迁移期允许**临时双写**（`teams/*.json` 的 `tasks` 与 `tasks/` 同时存在），
  让老测试先绿，M2 之后再删。**不一次性重构测试。**

## 8. 我自己发现的评审没提的一条

`OPEN_TASK_STATUS` 在四个文件里**有四种定义**：

| 文件 | 定义 |
|---|---|
| `lib/tasks.js:161` | `['claimed','in_progress']`（占名额） |
| `lib/group.js:342` | `+pending` |
| `lib/tools/lead.js:134` | `+pending` |
| `lib/tools/member.js:108` | `+pending` |

并发计数必须用**第一种**（`pending` 没建会话不占名额），"还有没有活"用后三种。
**不能合并成一个常量**——合并必错一方。已写进计划 T3.2。

## 9. 结论

两份评审合起来，把设计从「拍脑袋的 6 期」变成了「**先验证地基、按证据修复、再谈分期**」：

- 2 条不成立的推论被探针推翻（省下了对错误方向的返工）；
- 2 条成立的 blocker、13 条 high 全部改进设计与计划；
- 分期重排为 M0–M5，迁移提前，避免"升上去团队没了"。

**现在可以开工了**，起点是 M0。