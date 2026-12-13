# 第二阶段实施计划：多任务并行 · 单任务中止 · 团队状态可问

> 日期：2026-12-05 ｜ 状态：**M0–M6 全部落地**（M6 的真宿主验收已跑通，见
> [2026-12-06 记录](../reviews/2026-12-06-acked-at-implementation.md)；该次一并修掉了
> 三个让"并发其实没生效"的真 bug：判环误判重复边、`rt.botOf` 读旧缓存、工具层单条闸）
> 前置：[P0 计划](2026-12-01-dsh-vyra-agent-team-p0.md)、[Bot 一等公民 MVP](2026-12-02-bot-first-class-mvp.md)、[P1 融合](2026-12-02-agent-team-p1-fusion.md)
> 设计依据：[2026-12-02-bot-first-class-design.md](../specs/2026-12-02-bot-first-class-design.md) §3.4（并发闸门）、§3.0（任务 = 会话）
> 触发来源：用户 2026-12-05 的三条问题（工作区重复 / 会话可见性 / **一个 Bot 并行多任务 + 单任务中止**）

---

## 0. 先订正两处事实（上一轮口头回答有误）

在写计划之前，必须先纠正两处**说错的**结论，否则计划会建立在错误前提上。

### 0.1 订正一：`in_progress → cancelled` **是合法转移**

上一轮我说"`team_update` 的迁移表不允许 `in_progress → cancelled`，只能报 `failed`"。**这是错的。**

实测（`lib/tasks.js:143-150`）：

```js
export const TRANSITIONS = Object.freeze({
  pending:     Object.freeze(['claimed', 'cancelled']),
  claimed:     Object.freeze(['in_progress', 'failed', 'cancelled']),
  in_progress: Object.freeze(['completed', 'failed', 'cancelled']),   // ← cancelled 是合法目标
  ...
})
```

`lib/tools/member.js:265` 的 `team_update` 参数 enum 里也**已经**有 `cancelled`。

所以"成员不能取消任务"的原因**不是**状态机，而是：**它没有取消"别的那条任务"的工具**。
它只能取消"自己手上、带对了令牌"的那一条 —— 而它拿不到另外两条的令牌（令牌在各自的派单消息里，
每轮只出现在那个会话的上下文里）。

这一点在 M2 里会用到：**不需要**改迁移表。

### 0.2 订正二：面板的「N/M 在跑」读数当前是**坏的**

上一轮我没查这一处就默认它是好的。实测：

| 位置 | 读的字段 |
|---|---|
| `lib/client/bot-first.js:296-297` | `entry.activeTasks` / `entry.queuedTasks` |
| `lib/snapshot.js:556-557` | 实际产出的是 `busyCount` / `queuedCount` |

两套名字对不上。`botReadout()` 的 `derived` 分支因此恒为 `false`，读数**退回客户端自己数** `bot.tasks`
（`:299-300`）。也就是说：面板上的"在跑数"不是服务端算的，而是前端数列表长度。

这一条必须在本期修掉 —— 否则 M1 放开并发之后，"3 条并行"在面板上根本看不出来。

---

## 1. 这一期要解决什么

用户的原话（2026-12-05）：

> 那一个 BOT 已有在做三个任务时，我询问这个 BOT 任务进度如何，并且让他中止第三个任务。可以做到吗，是如何做到的

拆成三件可验收的事：

| # | 目标 | 现在的状态 | 完成后的可验证事实 |
|---|---|---|---|
| **A** | 一个 Bot **真的**能同时跑多条任务 | ❌ 调度器每成员只放一条，其余排队 | 上限 4 的 Bot 派出 3 条，三条同时 `in_progress`，三条会话各自独立 |
| **B** | 能问这个 Bot"手上三条进度如何" | ⚠️ 身份段列了任务 id + 标题 + 状态，但看不到第三条的进展细节、也看不到谁派的 | 它能准确说出三条各自的状态、标题、以及最新一条证据 |
| **C** | 能中止**指定的第三条** | ❌ 成员没有取消别的任务的工具 | 成员可以 `team_cancel(task_id)`；Lead 也可以；面板断点仍在 |

**不在本期**：IM 绑定（微信/飞书）、数字人、质量门、跨团队调度。

---

## 2. 三个必须先说清的硬约束

### 2.1 并发不是"多开几条会话"就行 —— 有三道闸，且**都不在同一个地方**

| # | 闸门 | 位置 | 现在做什么 | 必须改成 |
|---|---|---|---|---|
| ① | `ownedOpenTask` 单条闸 | `lib/scheduler.js:379` | 名下有一条 `claimed`/`in_progress` → `BUSY` | 数**条数**，与 `maxConcurrentTasks` 比较 |
| ② | 账本"该成员已有 running" | `lib/state/db.js:545` | `agentRunning > 0` → 跳过该目标 | 允许同目标多条 `running` |
| ③ | 闲置边判忙 | `lib/group.js:1690` | `held.length >= limit` | **已经是正确的**（预算数），但要与 ①② 口径一致 |

**①和②必须同批改**。只改 ①：`claimTicket` 放行了，投递时 `claimWork` → `claimReady` 会
`agentRunning > 0` 跳过这一条，`claimWork` 返回 `null`，派单回滚成 `pending` —— 第 2 条
**永远派不出去**，而且日志里只有一行 `dispatch.no-work`，看起来像"没有信可投"。

### 2.2 `mayWake` 是第一道真闸门，它按**前台会话**判活体

`lib/scheduler.js:366-369`：

```js
const detail = cur.sessionId === null
  ? { activity: 'unknown', reason: 'absent' }
  : activityDetailOf(rt.agents, cur.sessionId)
if (!mayWake(cur, detail)) return result(DISPATCH_REASON.BLOCKED, …)
```

`cur.sessionId` 是**成员的前台会话**。如果这个 Bot 正在与用户闲聊（前台会话 `running`），
`mayWake` 返回 `false` → **任何新任务都派不出去**，哪怕并发名额空着。

这正是用户问的第 3 件事的答案的一半：**"一边闲聊一边跑任务"当前做不到**，卡在 `mayWake`。

**改法**：并发放开之后，"能不能叫醒"不再是单个会话的问题，而是"还有没有名额"。判据拆成：

- 前台会话在跑 **且** 这条任务将用**前台会话**（`kind: 'chat'`）→ 不能派（主对话必须串行）；
- 前台会话在跑 **但** 这条任务会新开自己的会话（`kind: 'task'`）→ **可以派**（会话不同，互不阻塞）；
- 前台会话空闲 → 照常。

### 2.3 主对话必须保持串行，且不能与任务抢同一个会话

`kind: 'chat'` 永远复用前台会话（`lib/members/materialize.js` 的复用路径）。
两条 chat 投进同一条会话 = 模型在同一轮看到两句指令（`group.js:1674-1684` 的 `chatHeld`
闸已经防住了这一条）。这个约束**不能因为放开并发而丢掉**。

---

## 3. 任务总览

| # | 任务 | 依赖 | 预估 | 风险 |
|---|---|---|---|---|
| **M0** | 修读数：`busyCount/queuedCount` 对齐 + 服务端补 `activeTasks` | — | 0.5 天 | 低（纯改名 + 补字段） |
| **M1** | 并发闸门：`claimTicket` + `claimReady` 两处同批改 | M0 | 1.5 天 | **高**（见 §2.1） |
| **M1b** | `mayWake` 按"会话隔离 + 名额"拆判 | M1 | 1 天 | 中 |
| **M2** | 成员进度自述：身份段补"谁派的 + 最新证据" | — | 0.5 天 | 低 |
| **M3** | `team_cancel`：成员取消**指定**任务 | M1 | 1.5 天 | 中 |
| **M4** | Lead 侧：`team_status` 支持按 Bot 过滤 + 取消建议 | M2 | 0.5 天 | 低 |
| **M5** | 面板：并发读数的可视化（"3/4" + 每条任务的状态灯） | M0 | 1 天 | 低 |
| **M6** | 真宿主验收 + 回归 | M1–M5 | 1.5 天 | 中 |

合计 **约 8 个工作日**。M0 / M2 / M5 可以并行开工；M1 → M1b → M3 必须串行。

---

## M0：先修读数（0.5 天）

**为什么最先**：M1 放开并发之后，如果面板读数还是错的，"3 条并行"在界面上看不出来，
验收就没有肉眼依据。

### T0.1 服务端补字段（半小时）

**改** `lib/snapshot.js` 的 `botsOf()`（`~:519-560`）：在 `bots[*]` 上补三个字段，与
`members[*]` 同源：

```js
activeTasks: member?.busyCount ?? 0,     // 占名额：claimed / in_progress
queuedTasks: member?.queuedCount ?? 0,   // pending
maxConcurrentTasks: maxConcurrentTasksOf(bot),
```

**保住** `busyCount` / `queuedCount`：`test/snapshot.test.mjs:1367-1477` 有四条断言读它们。

### T0.2 客户端改成读对的那一份（半小时）

**改** `lib/client/bot-first.js:293-312` 的 `botReadout()`：优先 `activeTasks`，
回落 `busyCount`（老快照兼容），最后才是自己数列表。

**验收**：

| 用例 | 断言 |
|---|---|
| `test/snapshot.test.mjs` | `bots[i].activeTasks === bots[i].busyCount`（同一份数据两个名字） |
| `test/client-bot-first.test.mjs` | 快照带 `activeTasks: 2` → `readout.running === 2` 且 `readout.derived === true` |
| 老快照（只有 `busyCount`） | 仍然读得出 2（不因缺字段退回前端计数） |

**出口条件**：面板"2/4 在跑"里的 2 是服务端给的，不是前端数的。

---

## M1：放开并发（1.5 天，本期风险最高）

### T1.1 新增 `openTasksOf`（半小时）

**改** `lib/tasks.js`，**不动** `ownedOpenTask`（`test/tasks.test.mjs` 有 25 处引用它）：

```js
/** 名下**占名额**的全部任务（`claimed` / `in_progress`）。 */
export function openTasksOf(team, agentId) {
  if (!isAgentId(agentId)) return []
  return taskList(team)
    .filter((item) => item.assignee === agentId && OPEN_TASK_STATUS.includes(item.status))
    .sort(compareTaskAge)
}
```

> ⚠️ **不要合并 `OPEN_TASK_STATUS` 的四份定义**（计划 §T3.2 的老坑）：
> `lib/tasks.js:161` 是 `['claimed','in_progress']`（占名额），`lib/group.js:348`、
> `lib/tools/lead.js`、`lib/tools/member.js` 是 `+pending`（"还有没有活"）。
> 两种语义，合并必错一方。

### T1.2 调度器：单条闸 → 名额闸（2 小时）

**改** `lib/scheduler.js:371-443`（`claimTicket` 的第 ④ 步）。

现在的结构是"有 `owned` 就处理它（忙 / 冷恢复），没有就挑新的"。新结构：

```js
// ④ 并发闸门：名额按 Bot 算（设计 §3.4）
const bot = typeof rt?.botOf === 'function' ? rt.botOf(teamId, agentId) : undefined
const limit = maxConcurrentTasksOf(bot)          // lib/bot/store.js 已有，默认 4，硬上限 16
const active = openTasksOf(team, agentId)

// ④a 冷恢复：只针对 claimed + 本进程没见过的那一代（逻辑原样搬运）
const orphan = active.find((t) => t.status === 'claimed'
  && filled(t.attemptId)
  && !isParked(teamId, agentId, t.id, t.attemptId))
let task
let recovery = null
if (orphan !== undefined) {
  task = orphan
  recovery = { status: orphan.status, assignee: orphan.assignee, attempt: orphan.attempt, attemptId: orphan.attemptId, result: orphan.result ?? null }
} else {
  // ④b 名额满 → busy。注意：**不再**因为"名下有一条在跑"就 busy。
  if (active.length >= limit) {
    return result(DISPATCH_REASON.BUSY, { blockedBy: 'concurrency-limit', active: active.length, limit })
  }
  task = pickTask(team, agentId)
  if (task === null) return result(DISPATCH_REASON.IDLE)
}
```

**`session-gone` 那条分支保留**：它现在挂在 `owned` 上，改成挂在 `active` 的循环里
（遍历 active，把 `in_progress` 且会话 `absent` 的逐条判失败）。

> ⚠️ **`parkedKey` 是四元组**（`lib/scheduler.js:202`）：`(teamId, botId, taskId, attemptId)`。
> `isParked` 必须传满四个参数 —— 少传一个 `taskId`，键就永远命不中，每条 `claimed`
> 都被判成孤儿，**每次 kick 都重复投递一次**。设计 §3.4 的评审 H-1 就是踩这个。

### T1.3 账本：允许同目标多条 running（1 小时）

**改** `lib/state/db.js:536-552` 的 `claimReady`。

现在：

```js
if (stmt.agentRunning.get(teamId, row.to_agent).n > 0) continue
```

改成按"该目标当前 running 的 work 数 < 上限"判断。上限从哪来？账本不认识 Bot 配置，
所以**由调用方传**：

```js
async function claimReady({ teamId, excludeAgentIds = [], limitOf = null } = {}) {
  // limitOf: (agentId) => number | null；null = 不限制（老调用方）
  ...
  const running = stmt.agentRunning.get(teamId, row.to_agent).n
  const limit = typeof limitOf === 'function' ? limitOf(row.to_agent) : 1
  if (limit !== null && running >= limit) continue
}
```

**默认值必须是 1**：老调用方（测试、其它插件入口）不传 `limitOf` 时行为**逐字不变**。

> 这条默认值不是保守，是**必须**。`test/db.test.mjs:277` 有一条用例
> "同一个 agent 已经有 running 的 work 时，不再领第二条" —— 它是账本条目的**契约**。
> 改默认值会让它红，而它的语义是对的：账本自己不知道 Bot 配置，就不该猜。

### T1.4 调度器把上限传下去（半小时）

`lib/scheduler.js:576` 的 `db.claimReady({ teamId, excludeAgentIds })` 加上
`limitOf: (agentId) => maxConcurrentTasksOf(rt.botOf(teamId, agentId))`。

### T1.5 闲置边口径对齐（半小时）

`lib/group.js:1690` 的 `held.length >= limit` **已经是正确的**（数 work 条数对名额）。
检查它与 M1 之后"work 条数"和"任务条数"是否仍然一一对应 —— 现在一条任务一条 work，
所以成立；但要在注释里写死这个前提。

**验收**（M1 出口条件）：

| 用例 | 断言 |
|---|---|
| `test/scheduler-concurrency.test.mjs`（新建） | 上限 4、3 条排队 → 连派 3 次全部 `delivered`，三条任务各自 `in_progress` |
| 同上 | 第 4 条 → `busy / concurrency-limit`，`active: 4, limit: 4` |
| 同上 | 一条 `completed` 后 → 第 5 条被派（**不**需要重启） |
| 同上 | 上限 1（Bot 配置）→ 第 2 条 `busy`，行为与改造前一致 |
| 同上 | 老调用方 `claimReady` 不传 `limitOf` → 行为逐字不变（`test/db.test.mjs` 全绿） |
| `test/scheduler.test.mjs` | 58 条旧用例全绿（尤其"两个 idle 边并发只派一单"那条——**它测的是同一任务不被双派，不是同一 Bot 只跑一条**） |

---

## M1b：`mayWake` 按"会话隔离"重判（1 天）

### T1b.1 判据拆分（2 小时）

**改** `lib/scheduler.js:360-369`。

现在的判据把"这个成员能不能被叫醒"与"前台会话在不在跑"绑死。改成分支：

```js
const cur = team.agents[agentId]
const frontDetail = cur.sessionId === null || cur.sessionId === undefined
  ? { activity: 'unknown', reason: 'absent' }
  : activityDetailOf(rt.agents, cur.sessionId)

// 这条任务会用哪条会话？决定它和前台会话是否互相阻塞。
const willUseForeground = /* ticket.kind === 'chat' 或 task.sessionId 为空 */ 
if (!mayDispatch(cur, { detail: frontDetail, willUseForeground })) { … }
```

新增 `lib/members/presence.js` 的 `mayDispatch`（**不改 `mayWake`**，它有自己的 7 档契约与用例）：

```js
/**
 * @param {object} agent 成员记录
 * @param {{ detail: object, willUseForeground: boolean }} input
 * @returns {boolean}
 */
export function mayDispatch(agent, { detail, willUseForeground } = {}) {
  // 前台会话在跑：只挡"还要用这条会话"的单子；用独立会话的任务不受影响。
  if (detail?.reason === 'working') return !willUseForeground
  return mayWake(agent, detail)   // 其余七档原样交给 mayWake
}
```

**关键点**：`working` 那一档**不能**直接放行任务 —— 还要确认这条任务**确实**会新开会话。
判据是 `openSessionFor` 里的分支（`lib/scheduler.js:960-1040`）：`kind === 'chat'` 复用前台，
`kind === 'task'` 且 `task.sessionId` 为空 → `spawnTaskSession` 新开。

### T1b.2 冷恢复那条路径别漏（半小时）

`task.sessionId` 非空的恢复单会复用**已有的任务会话**，与前台会话无关 → 也不受 `working` 影响。
`willUseForeground` 只对 `kind === 'chat'` 为真。

**验收**：

| 用例 | 断言 |
|---|---|
| `test/scheduler-concurrency.test.mjs` | 前台会话 `running`（用户在闲聊）+ 派一条 `kind: 'task'` → `delivered` |
| 同上 | 前台会话 `running` + 派一条 `kind: 'chat'` → `blocked / working`（主对话必须串行） |
| `test/presence.test.mjs` | `mayDispatch` 对七种 `reason` 与 `mayWake` 的答案一致（唯一例外是 `working` + 任务单） |
| `test/group.test.mjs` | 主对话"一次只放一条"仍然成立（`chatHeld` 那条闸没动） |

---

## M2：成员能被问"手上的活"（0.5 天）

### T2.1 身份段补两样（半小时）

**改** `lib/bot/identity.js:117-127` 与 `lib/bot/identity-section.js:72-77`。

现在每轮列的是（`identity.js:119-124`，注意这是**提示词里的文本**，不是本文档的标题）：

```text
# Other work you have in flight right now      ← 三级标记，不是 h2
- k_xxx「拆接口」（in_progress）
```

缺两样：**谁派的**、**最新一条进展**。

改成：

```
- k_xxx「拆接口」（in_progress，Lead 派，3 分钟前更新）
```

`busyTasks` 的每条需带 `dispatchedBy` / `updatedAt` / `evidence` 末条 —— 在
`identity-section.js` 里从名册的 `tasks` 取（**纯函数，不额外读盘**）。

**注意 `BUSY_LIMIT = 5`**：3 条任务没问题，10 条只列 5 条。这是有意的（身份段每轮进上下文），
保留；但要把"还有 N 条"那句写准。

### T2.2 Lead 的 `team_status` 支持按人过滤（半小时）

**改** `lib/tools/lead.js` 的 `teamStatusTool`：加一个可选 `bot` 参数，只返回那一个成员的
任务明细。答"他在干什么"时不用拉整个团队。

**验收**：

| 用例 | 断言 |
|---|---|
| `test/bot-identity-section.test.mjs` | 3 条在跑 → 身份段列出 3 条，带派活人与时间 |
| 同上 | 超过 `BUSY_LIMIT` → 列 5 条 + "还有 N 条" |
| 同上 | 任务缺 `dispatchedBy` → 不显示"undefined 派"，整段省略 |
| `test/tools-lead.test.mjs` | `team_status({bot: '架构师'})` 只返回他的任务 |

---

## M3：`team_cancel`（1.5 天）

### T3.1 工具定义（1 小时）

**新建** 于 `lib/tools/member.js`，并加进 `lib/tools/index.js:56` 的 `MEMBER_TOOL_NAMES`
（Lead 通过拼接自动拿到，`ROLE_TOOLS` 不用改）。

```js
{
  name: 'team_cancel',
  description: '把一条**你名下**的任务标记为取消，并真的中断它的会话。'
    + '只能取消归你名下的；取消别人的会被拒（让他自己取消，或用 team_ask 问他）。',
  parameters: {
    type: 'object',
    properties: {
      task_id: { type: 'string', description: '要取消的任务 id（从 team_list / team_status / 身份段里拿）' },
      attempt_id: { type: 'string', description: '这条任务当前的令牌（身份段里能看到）' },
      reason: { type: 'string', description: '为什么取消（会写进任务失败原因）' },
    },
    required: ['task_id'],
  },
}
```

**为什么不要求 `attempt_id`**：取消是**幂等且方向安全**的动作（只会让活停下来，不会让它继续）。
要求令牌会让"我发现这条活已经跑偏了，但令牌在别的会话上下文里"变成死局。但**必须校验归属**：

### T3.2 归属与安全（2 小时）

三条判据，缺一不可：

1. **`task.assignee === 调用者`** —— 只能取消自己的；
2. **任务未终态** —— `TERMINAL_STATUS` 里的一律拒绝（`cancelled` 不重复取消，返回 `ok` 幂等）；
3. **由 `rt.locate(exec.agent.id)` 反推调用者** —— 与 `team_update` 同一条身份链，
   防止"随便一个会话就能取消别人"。

```js
const where = await rt.locate(sessionId)          // 已有
const team = await rt.readTeam(where.teamId)
const task = team.tasks[taskId]
if (task === undefined) return refusal('unknown-task', …)
if (task.assignee !== where.agentId) {
  return refusal('not-assignee', `任务 ${taskId} 不在你名下（它属于 ${task.assignee}）。`)
}
```

### T3.3 真的停（1 小时）

**复用** `lib/web-routes.js:2250` 的 `stopLiveTask` —— 它已经做了两件事：
`agent.cancel()` 中断会话 + `settleWork(stopped)` 释放名额。

**但它是 `web-routes.js` 的私有函数**。两个选择：

| 方案 | 代价 |
|---|---|
| ① 搬到 `lib/session/stop.js`，两边都 import | 动 `web-routes.js` 一处 import，纯搬运 |
| ② 在 `member.js` 里重写一份 | 第二份实现，迟早分叉 |

**选 ①**。`stopLiveTask(rt, { sessionId, workId, agentId })` 签名不变，只是换了文件。

### T3.4 与 `team_update` 的关系（半小时）

`team_update({status: 'cancelled'})` 已经存在（enum 里有）。两者的区别要写清：

| | `team_update({status:'cancelled'})` | `team_cancel` |
|---|---|---|
| 对象 | **当前这一代**（必须带对令牌） | **任意一条自己名下的**任务（可不带令牌） |
| 前提 | 任务处于 `claimed`/`in_progress` | 任意未终态 |
| 用途 | 模型自己决定不干了 | 用户/Lead 要求停某一条 |

两条都收敛到同一个 `cancelled` 终态 + `settleWork(stopped)`。

**验收**：

| 用例 | 断言 |
|---|---|
| `test/tools-member.test.mjs` | 取消自己名下 `in_progress` → `cancelled`、work `stopped`、会话被 `cancel()` |
| 同上 | 取消**别人的** → `not-assignee`，任务不变 |
| 同上 | 取消已 `completed` → `terminal`，work 不动 |
| 同上 | 重复取消 → 第二次 `ok: true`（幂等），不重复结算 |
| 同上 | 取消 `pending` 的任务 → 不用停会话，只改状态 |
| `test/client-send-invariants.test.mjs` | 工具注册面：成员 4 个（+`team_cancel`），Lead 9 个 |

---

## M4：Lead 侧（0.5 天）

已由 M3 的 `MEMBER_TOOL_NAMES` 拼接自动获得 `team_cancel`（Lead 也有）。
再补一条：`team_delegate` 遇到"目标名额已满"时的文案改成**说清名额**，而不是现在的"手上还有一条活"。

**改** `lib/tools/lead.js:799-823` 的 `busy` 文案：

```
「架构师」手上 4/4 条在跑，这条已排队（它一空出来就派）。
```

**验收**：`test/tools-lead.test.mjs` —— 名额满时文案含 `N/M`，且任务进队列不丢。

---

## M5：面板（1 天）

### T5.1 任务行显示所属会话与取消按钮（半小时）

`lib/client/bot-card.js:190-196` 已有"停止"按钮（走 `cancel-task` op）。
补：每条任务行显示它的 `sessionId` 末 6 位（证明"每条任务一条会话"）。

### T5.2 并发读数（半小时）

`lib/client/bot-first.js:382` 的 `N/M 在跑` 在 M0 之后就是真的了。再补：
名额满时数字变 warn 色（`botReadout().full` 已有判据，只是之前 `derived=false` 导致没生效）。

### T5.3 概览卡的"正在处理"（半小时）

`lib/client/bot-card.js` 的 `activity` 行现在只显示**一条**主对话。
并发之后应当显示"3 条任务在跑"的汇总 —— 数据来自 M0 的 `activeTasks`。

**验收**：`test/client-bot-first.test.mjs` / `test/client-overview.test.mjs` / `test/client-styles.test.mjs`。

---

## M6：真宿主验收（1.5 天）

### T6.1 新增 e2e：一个 Bot 并行三条（半天）

**新建** `test/e2e-multi-task.mjs`：

```
1. 建团队 + 一个 Bot（上限 4）
2. 派 3 条任务给它（各自不同的 subject）
3. 断言：3 条任务都是 in_progress，3 条会话 id 互不相同
4. 断言：面板快照里 activeTasks === 3
5. 问它"手上三条进度如何" → 群里回话含三条的标题
6. 让它取消第三条 → 第三条变 cancelled，另两条仍在跑
7. 断言：另两条的会话没被中断
```

### T6.2 回归（半天）

全量：`node --test test/*.test.mjs` + `scripts/run-e2e.mjs` + `check-installable` + `build-client --check`。

### T6.3 真机验证（半天）

用临时 profile + 真实模型（与 2026-12-05 的做法一致），人工确认：

- 三个任务真的同时在跑（日志里三条 `dispatch.delivered` 时间接近）；
- 用户在闲聊时派任务，任务照样能跑（M1b）；
- 取消第三条后，另两条继续。

---

## 4. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| **只改 ① 不改 ②** | 第 2 条永远派不出去，日志只有 `dispatch.no-work` | M1 的 T1.2 + T1.3 **同一个提交里改**；用例钉"连派 3 次全部 delivered" |
| `parkedKey` 少传参数 | 每条 claimed 被当孤儿，**每次 kick 重复投递** | `isParked` 用对象入参（设计 §3.4 的 H-1 建议）；用例钉"同一代不重复投递" |
| `claimReady` 默认值改成无限 | 老调用方（其它插件、测试）行为突变 | 默认 `1`，只有调度器显式传 `limitOf` |
| 放开并发后会话暴涨 | 宿主撑不住 | `HARD_CAP_CONCURRENT = 16` 已有；M0 之后面板能看见，用户可调 |
| 主对话被并发挤掉 | 用户说话没反应 | `chatHeld` 闸不动；M1b 只放行 `kind: 'task'` |
| 成员取消别人的任务 | 权限越界 | M3 的三条判据 + 用例 |
| 身份段变长 | 每轮 prompt 变大 | `BUSY_LIMIT = 5` 保留；只加"派活人/时间"两个短字段 |

---

## 5. 依赖关系

```
M0 ──▶ M5 ──┐
            ├──▶ M6
M1 ──▶ M1b ─┤
  └──▶ M3 ──┘
M2 ─────────┘
```

**严格串行**：M1 → M1b → M3（M3 依赖 M1 的多任务前提：没有多任务就没有"取消第三条"）。
**可并行**：M0 / M2 与 M1 无数据依赖。

---

## 6. 批准之后的第一步

**只做 M0 + T1.1**（合计约 1 天），跑全量测试，确认：

1. `bots[*].activeTasks` 真的出现在快照里；
2. `readout.derived === true`；
3. 没有任何一条旧用例变红。

这两步都是低风险、可回滚的。**确认读数是对的，再动并发闸门** —— 否则 M1 放开之后，
"3 条并行"这个事实在界面上看不见，等于没验收。
