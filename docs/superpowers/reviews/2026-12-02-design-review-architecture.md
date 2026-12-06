# 架构评审：Bot 一等公民（MVP）

> 日期：2026-12-02 ｜ 评审对象：`docs/superpowers/specs/2026-12-02-bot-first-class-design.md`（1297 行）+ `docs/superpowers/plans/2026-12-02-bot-first-class-mvp.md`（453 行）
> 方法：先读三份文档，再逐行核对现有实现（`plugins/dsh-vyra-agent-team/`），最后对照 DS-BOT 真实实现（`ds-bot@0.4.3`，只读）。
> 结论先行：**不能开始实施。** 有 2 个 blocker，都是"设计领域模型与宿主/现有实现的硬约束冲突"，不是实现细节。

| 严重度 | 条数 |
|---|---|
| blocker | **2**（B-1、B-3） |
| high | 6（H-1 … H-5、B-2） |
| medium | 5（M-1 … M-5） |
| low | 3（L-1 … L-3） |

---

## 0. 一句话

这份设计的**方向是对的**（Bot 常驻身份、任务=独立会话、按 task 认人、已结算不回退），术语和 DS-BOT 对齐得也准。
但它把 DS-BOT 的三层结构（身份层 / 路由层 / 承载层）**压成了两层**，漏掉了承载层里最关键的一件事——**一条 Bot 会话内部只跑一个 turn，而这个 turn 的"归属"是 Bot 级单值的**。于是"一个 Bot 同时跑 4 条任务"在现在的宿主与现在的代码里都没有立足点。

---

## 1. 严重度汇总

| # | 严重度 | 位置 | 问题 | 一句话 |
|---|---|---|---|---|
| B-1 | **blocker** | 设计 §3.4 / §4.2 / D.3 + `scheduler.js:320-328`、`snapshot.js:1051` | 并发闸门把"占会话名额"等同于"派单成功"，但**同一个 Bot 的多条任务会撞在同一个 `agent.sessionId` 上** | 4 条任务的派单 2/3/4 都会因为 `mayWake` 看到 `running` 而阻塞；即使放行，也是全部挤在一条会话的 inbox 里顺序执行，不是并发 |
| B-2 | **high** | 设计 §3.5 / 计划 T3.3 vs `scheduler.js:819-820`、`:604-608`、`:200`、`:607` | `isParked` 里有一条**成员级兜底** `store.parking.get(agentKey(team,agent)) === attemptId`，计划只改了 `parkedKey` 三处，且断言"漏一处会报错" | 这条兜底不改也照样跑、测试照样绿——"漏一处会报错"是错的安心。而且它是单值，搬成四元组也治不了"只记得最后一代" |
| B-3 | **blocker** | 设计 §3.2 `whoOwns` 第 199 行 / §1 I-3 vs `ds-bot/src/host/store.js:1093-1112`、`parts.js:4970-4976` | 设计把 I-3 理解成"已结算任务 → `undefined`"，DS-BOT 的硬不变量实际是"→ **不投到前台私聊**，但仍可解析到它自己那条会话" | 照设计实现，**60 秒后任务最后一次 `team_update` 会被 `rt.locate` 拒成 `unknown-session`**，也就是把 I-3 从一个投递保护变成了一个可用性 bug |
| H-1 | high | 设计 §3.4 第 318 行 | `findOrphan` 的判据写成 `isParked(teamId, t.id, t.attemptId)`——三个参数，`t.id` 落在 `botId` 位上；`parkedKey` 是四元组 | 参数位错一格，冷恢复**恒不命中** = 崩溃恢复整体失效。这是纯文字 bug，但原样抄就会写进去 |
| H-2 | high | 设计 §3.4 / 计划 T3.2 vs `group.js:1419-1421`、`:1424` | 并发闸门只改了 `claimTicket`，`onMemberIdle` 的忙判据 `held.length > 0 → busy` 和"一次只补一条"都没改 | 排队任务**永远补不上 work**（第 2 条起），`team_delegate` 里 `queued: true` 的任务永久静默排队 |
| H-3 | high | 设计 §2.2 / §2.3 vs `state/team.js:411`、`snapshot.js:1051`、`:1057` | 设计新加的 `maxConcurrentTasks` / `foregroundSessionId` / `workKind` 都不在 `AGENT_KEYS`/`TASK_KEYS` 里（这没问题，`assertTeamShape` 允许未知字段）；真问题是 `agents[*].status`（`assertTeamShape` 强校验的三值之一）与快照的 `activity` **在并发模型下没有语义** | `status` 只在失败路径上被改回 `idle`，成功结算从不改；`activity` 只从 `record.sessionId` 一条会话取。设计对这两个字段一个字没提 |
| H-4 | high | 设计 D.2 恢复判据表 | `in_progress` 且"没人跑"→「交给宿主自己恢复；我们不动」 | 宿主没有这条路。现有代码里 `in_progress` 只是 `advanceByToken` 写下的名册字段（`scheduler.js:689`），宿主不知道它的存在；"不动"= 这条任务永久占一个并发名额 |
| H-5 | high | 设计 §6 `planMigration` | 老任务的 `status` 原样搬、`sessionId` 一律置 `null`；老 `agents[*].sessionId` 变成 `foregroundSessionId`；`botId: toBotId(task.assignee)` 没处理 `assignee: null` | 迁移后所有老的在途任务都变成"`in_progress` 但 `sessionId: null`"，落进 H-4 的同一个死区；且 `teams/*.json` 与 `bots/` 迁移后是否双写没定义 |
| M-1 | medium | 设计 §2.1 存储布局 | Bot 是 profile 级实体，但没有任何一份存储定义"Bot 属于哪些团队"；任务带 `teamId` + `botId` 两个外键 | `activeTasksOfBot(teamId, botId)` 没有索引，每次都要扫 `tasks/` 全目录（而 §2.1 自己说任务会持续增长）；`teams/*.json` 的 `tasks` 字段去留也没说 |
| M-2 | medium | 设计 §3.2 `whoOwns` + 计划 MVP-1 出口条件 | `whoOwns(sessionId, { isActiveTask })` 是**同步**的，但 `tasks/` 是**一任务一文件**（异步读盘），而 `rt.locate` 被 `member.js:206`/`lead.js:301` 在**每个团队工具调用**里调到 | 设计没说 registry 的 `tasks` 从哪来。照 §3.2 字面实现，`index({bots, tasks})` 需要先读全部任务文件——D.5 陷阱 3 自己禁止了这件事，但没给替代方案 |
| M-3 | medium | 设计 §1 I-1 vs `agent/status` 驱动 | I-1 说"派单时新建会话，不复用"，但 `materialize` 的**默认行为就是复用**（`materialize.js:689-709`），而且调度器的每一次 kick 都先走它（`scheduler.js:847-850`） | 设计没有写"什么时候绕过 `materialize` 的复用"，`T2.2` 只说"或新写 `lib/bot/spawn.js`"——把最关键的 I-1 放在了"或"里 |
| M-4 | medium | 设计 D.4 删除顺序 | 「bot 标记 removed」——但 §2.2 的 `bots/<botId>.json` 字段表里**没有 `status`/`removed`**；D.4 的四步跨 4 个子系统，中间崩溃的形状没定义 | `task.botId` 悬空时 `whoOwns` 返回什么（`undefined` = 任务没主了？还是"幽灵 Bot"？）没有定义，而 §7 只提了一句 `bot-not-found`，没有对应常量 |
| M-5 | medium | 计划 MVP-1 出口条件 | 「`rt.locate(sessionId)` 改为走 `registry.whoOwns`（**保留旧签名**）」——旧签名返回 `{ teamId, agentId, isLead }`，新模型里 `teamId` 从哪来？ | `locate` 的 3 个调用点都在热路径（`index.js:911` 每条闲置边、`lead.js:301` + `member.js:206` 每个团队工具调用），全部依赖 `teamId` + `isLead`。Bot 不唯一属于一个团队（见 M-1），这个签名保留不住 |
| L-1 | low | 设计 §3.3 | `IDENTITY_ORDER = 10300`，而现有 `materialize.js:105` 的 `IDENTITY_ORDER = 10100`，两者**同名不同值**，且没有说明哪一个取代哪一个 | 两段身份文本会同时存在（persona 段 + 新的 Bot 身份段），内容重复；`constants.js` 里的 `IDENTITY_SECTION` 也会撞名 |
| L-2 | low | 设计 §3.3 `identityFor` | `lines.push('', '## Other work...', BUSY_HINT)` 把 `BUSY_HINT` 作为**独立一行**推进去，而不是拼进小节说明 | 输出会是 `## Other work you have in flight right now` / `These are separate tasks...` 两行，格式上成立，但和 `TASK_SESSION_RULE` 的写法（小节标题 + 正文拼一个字符串）不一致。属吹毛求疵，记在这里是因为这段代码会被照抄 |
| L-3 | low | 计划 T3.3 表格行号 | 表格写的 `:190` / `:606` / `:819` 与实际文件（1341 行）对得上，但设计附录 A.2 写 `lib/scheduler.js \| 1001`，实际是 **1341 行** | 附录 A.2 的其余行数也普遍偏小（`index.js` 写 1352 实为 1375、`web-routes.js` 写 1714 实为 1840）。不致命，但说明这份附录不是读文件写出来的 |

---

## 2. 逐条证据

### B-1（blocker）并发闸门没有立足点：`agent.sessionId` 是 Bot 级单值

**位置**：设计 §3.4「并发闸门」、§4.2「并发计数口径」、D.3；实现 `lib/scheduler.js:320-328`、`lib/snapshot.js:1051`

**设计怎么写的**：

```js
// 设计 §3.4
const active = activeTasksOfBot(teamId, botId)          // 含 claimed / in_progress
if (orphan !== undefined) { task = orphan }
else {
  if (active.length >= maxConcurrentTasksOf(bot)) return result(BUSY, ...)
  task = pickTask(team, agentId)
}
```

设计把这套判据放在 `claimTicket`（锁内）"④ 并发闸门"的位置，**替换掉**原来的 `ownedOpenTask`。但原来的第 ③ 步 `mayWake` 被原样保留（设计 §3.4 的注释说"冷恢复逻辑原样保留"，没有说 `mayWake` 怎么办）。

**现有代码**（`scheduler.js:320-328`）：

```js
// ③ `mayWake`：唯一闸门。……
const detail = cur.sessionId === null || cur.sessionId === undefined
  ? { activity: 'unknown', reason: 'absent' }
  : activityDetailOf(rt.agents, cur.sessionId)
if (!mayWake(cur, detail)) return result(DISPATCH_REASON.BLOCKED, { wakeReason: detail.reason })
```

`cur` 是 `team.agents[agentId]`，`cur.sessionId` 是**这一个成员记录上的一个**会话 id（`state/team.js:321`、`:413`：`sessionId` 是 `string | null`，单个值）。

`mayWake` 对 `running` 答 `false`（`presence.js:275-282`，`WAKE_BLOCKED_REASONS` 含 `'working'`）。

**推演**：Bot Bob 排在 `/4`，要派 4 条任务。

1. 派任务 A：`cur.sessionId` 为 `null` → `absent` → 放行；`materialize` 建会话 `sA` 并写回 `agents[Bob].sessionId = sA`（`materialize.js:834` 的 `commit`）；`followup` 投进 `sA` 的 next-turn 队列，**`sA` 立刻变 `running`**（`delivery.js:56-57`：「`followup` → `send` → `wakeDriver()` 在投递那一刻就同步调过了」）。
2. 派任务 B：`cur.sessionId` 仍是 `sA`，`activityDetailOf` 读到 `status: 'running'` → `reason: 'working'` → `mayWake` 答 **false** → `BLOCKED`。**B 根本走不到并发闸门那一步。**
3. 即使 `mayWake` 被绕过（比如设计悄悄把它改成了只看名册 `status`），`materialize` 会**复用 `sA`**（`materialize.js:689-709`：`needsRematerialize(agent) === false` 时 `live.handle !== null` 就 return `{ sessionId: agent.sessionId, reused: true }`），于是 4 条任务的 `followup` **全部投进同一条会话 `sA` 的 inbox**——`send(input, 'next-turn', true)` 的语义是排队，不是并行。这正是设计 §1 I-1 想禁止的"任务共用一条会话"，只是它发生在 Bot 自己的会话上。

**为什么设计里完全没有这件事**：看 D.3 的括号——「它已经占了一条会话（派单时建好了）」。设计默认"一条任务 = 一条新会话 = 一个新 agent"，也就是默认了 `materialize` 会为新任务建新 agent。但 `materialize` 的签名只有 `(rt, teamId, agentId)`（`materialize.js:636`），**没有任务这一维**；它按 `agentId` 复用是**设计意图**（模块注释「同一成员的两次调用严格串行……后到的那个读到它、判定为复用」）。要让它按任务建会话，得先把它的键从 `(teamId, agentId)` 改成 `(teamId, taskId)`，而设计附录 A.2 里 `members/materialize.js`（1029 行）连行都没提到。

**DS-BOT 是怎么做的**（对照 `parts.js:4914-5003`）：`openTaskPart(bot, fromSessionId, task, ...)` —— **传的是 `task`**，不是 `bot`。它在里面 `rt.createSession(`${bot.name} · ${task.title}`, { dir, bot })`（`:4953`）、或者 `sessionController.fork({ sessionId: fromSessionId })`（`:4942`）。也就是说 DS-BOT 的"一条任务一条会话"是靠**建会话时就把 task 带进去**实现的，不是靠"同一个 agent 反复派单"。设计把这个关键区别丢掉了。

**建议**（三选一，都必须写进设计）：

1. **`materialize` 按任务建**：`spawn(rt, teamId, botId, taskId)` 新建 agent + 会话，`task.sessionId` 独立持有；`agents[botId].sessionId` **只指前台会话**，不再是"当前主会话"。→ 这与 §2.2 的 `foregroundSessionId` 字段一致，也与 I-1 一致。
2. 如果坚持"一个 Bot 一个 agent"，就必须**撤销并发**的设计目标：`maxConcurrentTasks` 恒 1，任务之间是排队而不是并行。
3. 若要用 DS-BOT 的 fork 路线，需要先确认 `ctx.sessionController.fork` 在本宿主可用（现有代码从未用过它，`materialize.js` 只有 `agents.create`），并处理 fork 带来的上下文继承——那与"任务之间上下文不共享"（§3.3 的 `BUSY_HINT`）直接冲突。

**无论选哪条，都要补**：`mayWake` 在并发模型下的位置。现在它对"Bot 有一条会话在跑"答 false，而并发要的答案恰恰是"这个 Bot 还能不能再开一条"。这两个问题必须分开问。

---

### B-2（high）`isParked` 的成员级兜底：计划漏改了它，而且它的"漏改会报错"是错的

**位置**：设计 §3.5、计划 T3.3（列了 `:190` / `:606` / `:819` 三处）；实现 `scheduler.js:819-820`

**现有代码**：

```js
// scheduler.js:819 — dispatchOnce 里的闭包
const isParked = (team, agent, attemptId) => store.parked.has(parkedKey(team, agent, attemptId))
  || store.parking.get(agentKey(team, agent)) === attemptId
```

```js
// scheduler.js:604-608 — park()
function park(store, teamId, agentId, attemptId) {
  if (!filled(attemptId)) return
  store.parked.set(parkedKey(teamId, agentId, attemptId), true)
  store.parking.set(agentKey(teamId, agentId), attemptId)   // ← 成员级单值
}
```

`store.parking` 是 `(teamId, agentId)` → **最新一次停驻的 `attemptId`**，单值。计划 T3.3 的表格只列了三处（`:190` 的 `parkedKey`、`:606` 的 `store.parked.set`、`:819` 的 `isParked` 签名），**没有一处提到 `store.parking` 和 `agentKey`**。

**这条兜底挡的是哪件事**（读代码得出的准确结论，不要想当然）：`isParked` 的返回值只有一个用途——`claimTicket:346` 决定"这个 `claimed` 的孤儿要不要冷恢复"。所以 `store.parking` 的作用域是：**同一成员、当前这一代、要不要再做一次冷恢复**。

现有单任务模型下它的语义是自洽的：一个成员同时只有一条开放任务，`parking[agent]` 存的就是那条任务的令牌。

**新模型下它会漏判**：`park()`（`:604-608`）在**三种**路径上被调用——`rollbackByToken`（`:639`、`:643`）、`advanceByToken`（`:680`，**投递成功**）、`markNeedsVerification`（`:763`）。也就是说"投递成功"也会占住 `parking[Bob]`，而它只保留**最后一次**的值。

于是同一 Bot 两条任务并行时：

| 顺序 | `parked`（已按四元组修好） | `parking[Bob]` | 任务 B 的孤儿判定 |
|---|---|---|---|
| A 成功 → B 投递失败回滚 | B 那一代**在册** | `att_B` | 正确（`parked` 命中） |
| A 失败回滚 → B 成功 | A 那一代在册 | `att_B` | 正确（`parked` 命中） |
| 只有 A 在跑，B 新派 | — | `att_A` | 正确（`parked` 里没有 B，本来就该冷恢复） |

也就是说：**只要设计真的把 `store.parked` 的 key 加上了 `taskId`，`parking` 这条兜底就变成了冗余的**——它做的判断，`parked` 已经用更精确的 key 做过了。但它**仍然是单值的**，而它的命中条件是 `=== attemptId`，这在**单任务**模型下是"当前这一代"的等价物，在**多任务**下则不是。

**真正会咬人的地方在"设计没改它"这一侧**，准确说有三种后果，按可证实程度排：

1. **改造范围被低估（可确证）**：计划 T3.3 的表格只列 `:190`、`:606`、`:819` 三处，并且断言「这三处必须**一起改**，漏一处就会编译不过（好在是 JS，漏了会在运行时报"`undefined` 不是函数"）」。这个断言是**错的**：`parking`/`agentKey`（`:200`、`:607`、`:820`）根本不在那三处里，改了那三处之后 `parking` 仍然按 `(team, agent)` 存、按 `=== attemptId` 比。**不改它，代码照样跑，测试照样绿。**这是"漏一处就会报错"这个安慰性判断的反例。
2. **保留它就会留下一个只会变陈旧的单值（可确证）**：`parking[Bob]` 永远只记得**最后**一次 park 的那一代。一旦出现"最后一次 park 的是任务 A，而任务 B 的令牌恰好等于它"这种**跨任务令牌相等**（`newAttemptId()` 只是 `att_<32位随机>`，`ids.js`），B 会被误判成已停驻 → 那条 B **不再冷恢复**。概率极低，但这是**静默丢活**，与设计 §3.5 自己点名的风险同一类型，而设计的修法（加 `taskId`）**修不到它**。
3. **它挡的那个交错在新模型下已经不存在了**：模块注释说它挡的是"两条闲置边同时看到同一代"，而 `memberQueue`（`scheduler.js:160`，模块级串行通道）让同一成员的派单事务**本来就不并发**——`__dispatchTo` 在通道里取（`:809`），`claimTicket` 在通道内调用。所以这条兜底在单任务模型下就是冗余的，在多任务模型下更是。

**建议**：

1. **删掉 `store.parking` 与 `agentKey`**，别把它搬成四元组——它是单任务模型的遗留物，搬过去只是让一个已经冗余的单值继续存在。删掉之后 `isParked` 只剩 `store.parked.has(parkedKey(...))`，一个判据一个 key。
2. 若因为"不确定它对不对称交错有没有用"而保留，则 T3.3 的改动清单必须是**四处**（`:190`、`:607`、`:820`、`:200`），并且**删掉"漏一处会报错"那句**——它给了实施者一个错误的安心。
3. 补一条用例：**同一 Bot 两条任务，各自 park 过之后，第二代都能正确冷恢复**（这是"单值会不会丢信息"的直接检验）。现有验收「两条任务并行，A 停驻 → B 照常派」**检验不到这条**，因为它只覆盖"A 停驻、B 从没 park 过"的情形。

---

### B-3（blocker）I-3 被过度收紧：已结算任务应当"不回退到前台"，不是"解析不出来"

**位置**：设计 §1 I-3 表格、§3.2 `whoOwns`、附录 B.4；对照 `ds-bot/src/host/threads.js:217-218`、`store.js:1093-1112`、`parts.js:4970-4976`

**设计的写法**（§3.2:190-202）：

```js
function whoOwns(sessionId, { isActiveTask }) {
  const task = taskOwners.get(sessionId)
  if (task !== undefined) {
    // ★ 硬不变量：任务结算后，这条会话不再是投递目标。
    return isActiveTask(task) ? { kind: 'task', ...task } : undefined   // ← 返回 undefined
  }
  ...
}
```

并且 §1 把它写成"这四条与 DS-BOT 的 `threads.js:217-218` 是同一条硬不变量"，引文是：

> "A settled/missing task or a deleted/removed room membership NEVER falls back to a Bot's foreground private chat — it returns `undefined`."

**关键在读哪一段**：`threads.js:217-218` 的原文（我逐字读了文件，行号 217-218 确实是这段注释）说的是 **`resolveLogicalSession`**（`:219`）的返回值——**"不许回退到前台私聊"**。它的作用域是**投递/路由**（`task:` 地址解析不到就拒绝，绝不返回 `bot.sessionId`）。

DS-BOT 的**身份**是怎么从已结算任务的会话算出来的？看 `store.js:1093-1112`：

```js
// store.js:1093-1095
// Background tasks keep their own stable records. Only
// active tasks stay in chatOwners/taskOwners; settled tasks move to pastOwners
// so folder/engine/model sweeps do not wake them again.
for (const task of bot.tasks ?? []) {
  const taskSid = sessionIdOf(task?.sessionId)
  ...
      if (isActiveTask(task)) {
        chatOwners.set(taskSid, botId)          // ← 活跃任务：身份也进 chatOwners
        taskOwners.set(taskSid, { botId, taskId: task.id, ...roomMeta, ... })
      } else {
        pastOwners.set(taskSid, { botId, ...roomMeta })   // ← 已结算：进 pastOwners，仍然带 botId
      }
```

已结算任务的会话落进 **`pastOwners`，值里仍然有 `botId`**。`pastOwners` 就是身份反查表（DS-BOT 的 `selfOf` / `indexSessions` 都从它答"我是哪个 Bot"）。所以 DS-BOT 对"已结算任务的会话"的答案是：**还是那个 Bot，只是不再从它投递、不再唤醒它**。

另外一条更直接的证据，`parts.js:4970-4976`：

```js
rt.chatOwners.set(sessionId, bot.id)          // ← 任务会话也登记进"前台"表
rt.taskOwners.set(sessionId, { botId: bot.id, taskId: task.id, ... })
```

任务会话**同时**在 `chatOwners` 和 `taskOwners` 里。`chatOwners` 是"这个会话属于哪个 Bot"（身份），`taskOwners` 是"这个会话是哪条任务"（路由）。设计 §3.2 的 `chatOwners` 注释写的是「（前台）」，只把 `foregroundSessionId` 放进去，**漏掉了 DS-BOT 把任务会话也放进 `chatOwners` 这件事**。

**照设计实现的后果**（能落到具体代码）：任务结算后，`whoOwns(taskSessionId)` → `undefined`。而 `rt.locate` 的现有调用方是：

- `lib/tools/member.js:198-213` 的 `locateCaller`：`where === null` → `UNKNOWN_SESSION`「会话 … 不属于任何团队的成员」。
- 于是 `team_update`（`member.js:295-296`）、`team_post`（`:758-759`）、`team_ask`（`:888-890`）全部拒绝。

而 `team_update` 有一条**明确允许"结算后再补一句话"**的能力（`member.js:317-320` 的注释与 `:344-345` 的判据）：「纯追加证据（只传 `note`）不要求令牌……终态任务补得进去」。这条能力要跑在**任务自己的会话**里——也就是结算**之后**。设计把 `whoOwns` 收成 `undefined` 之后，这条能力在新模型下**永远不可达**。

还有一个更常见的场景：任务结算的那一刻，Agent 的 turn 还在收尾（`team_update` 返回之后模型还要说一句"我做完了"）。这条尾巴上的任何工具调用都会变成 `unknown-session`。

**建议**：

1. `whoOwns` 拆成两个问题，别用一个函数答两件事：
   - `ownerOf(sessionId) → { kind, botId, taskId? }`：**身份**。已结算任务照样答得出（对应 DS-BOT 的 `pastOwners` / `chatOwners`）。
   - `deliveryTargetOf(address) → sessionId | undefined`：**投递**。这里才是"已结算 → `undefined`、绝不回退到 `foreground`"的那条硬不变量。
2. I-3 的表述改成 DS-BOT 的原意：**"已结算的任务地址绝不回退到 Bot 的前台会话；身份反查不受影响。"**
3. 补用例：**结算之后，在任务会话里调 `team_update({note})` 仍然成功**（这是现有能力的回归，不是新功能）。

---

### H-1（high）`findOrphan` 的参数位写错了

**位置**：设计 §3.4:319

```js
const orphan = findOrphan(active, (t) => isParked(teamId, t.id, t.attemptId))
```

而 §3.5 定义的新签名是 `parkedKey(teamId, botId, taskId, attemptId)`，`isParked` 也是四参数 `(team, bot, task, attemptId)`（计划 T3.3 表格的 `:819` 行）。

上面这行传了**三个**参数：`teamId`、`t.id`（**任务 id**）、`t.attemptId`。按四参数签名展开，`botId = t.id`（任务 id 落到了 Bot 位上），`taskId = t.attemptId`，真正的 `attemptId = undefined`。

后果：`parkedKey` 拼出 `team\0k_x\0att_y\0undefined`，**永远不可能命中**任何 `park` 写下的键（`park` 写的是 `team\0b_x\0k_x\0att_y`）。于是 `isParked` 恒 false → 每条 `claimed` 任务都被当成孤儿 → 每次 kick 都冷恢复它一次 → **重复投递**（正是设计自己最担心的"白跑一轮 / 重复做别人的活"，附录 C.2）。

这是纯文字错误，但它在"关键代码"小节里，是实施时会被逐字抄的地方。

**建议**：改成 `isParked(teamId, botId, t.id, t.attemptId)`；或（更稳）让 `isParked` 收一个 `{ teamId, botId, taskId, attemptId }` 对象——现有代码里 `claimTicket` 的 `isParked` 参数已经是位置化的字符串序列，`scheduler.js:786-787` 的注释明确说过「三者都是"另一个字符串"，位置写错时只会得到一个说不清原因的 `agent-unknown`」，设计却又犯了同一个错。

---

### H-2（high）并发闸门只改一半：`onMemberIdle` 仍然"一次只补一条 + 有活就 busy"

**位置**：计划 T3.2 只列了 `scheduler.js:330`；实现 `lib/group.js:1413-1428`、`:1424`、`:1363-1367`（模块注释「只补一条」）

现有 `onMemberIdle`（闲置边的处理体，`index.js:911-916` 在每次 `agent/status === 'idle'` 时调它）：

```js
// group.js:1417-1422
const open = typeof db.listOpenWorks === 'function' ? await db.listOpenWorks(teamId) : []
const held = open.filter((work) => work.to === agentId && workHolds(fresh, work))
if (held.length > 0) {
  cancelled = { reason: 'busy', detail: `名下有 ${held.length} 条还在跑的 work（${held[0].id}）` }
  return
}
```

`workHolds` 的判据（`tools/lead.js:929-937`）是「有一条 `pending` / `claimed` / `in_progress` 的任务指着这条 work，且 work 没结算」，而 `group.js:1346` 的注释还特意写明「⚠️ `pending` **算在内**」。

于是并发模型下：

1. Bob 的 `maxConcurrentTasks = 4`，但 `held.length = 1`（第一条任务在跑）→ **`busy` → `action: 'nothing'` → 不 kick**。
2. 即使放行，`pickQueuedFor`（`group.js:1482-1489`）只返回**一条** `pending` 任务，模块注释 `:1363-1367` 明写「一次闲置边**最多**补一条 work …… **不要**把 `onMemberIdle` 写成循环」。
3. 一条 idle 边 → 至多一条新任务有机会被派。而"一条 idle 边"= Bob 的一条会话跑完一轮。

**这条 idle 边在并发模型下还会变得更稀有**：`agent/status` 是**每个 agent 一个**状态（`presence.js:229-230` 只认宿主的 `Agent.status`）。如果按 B-1 的方案 1（一任务一 agent），每条任务的 agent 都会有独立的 idle 边，这就不成问题；但如果是"一个 Bot 一个 agent"（设计默认的、也不改 `materialize` 的话），那一条 idle 边同时代表"4 条任务里的某一条过渡"，无法区分——设计完全没有讨论 `agent/status` 事件在并发下的主语问题。

**建议**：

1. `onMemberIdle` 的忙判据从"`held.length > 0`"改成"`held.length >= maxConcurrentTasksOf(bot)`"（读同一份 `limits`，不要在 `group.js` 里硬编码 4）。
2. "一次只补一条"改成"补到并发上限"或"补一条后再次 kick 自己"（要防止无限循环）。**附录 D.3 的"哪些算并发"必须同时覆盖这一处**，否则 UI 上显示 `1/4`、实际永远只跑 1 条。
3. 明确 `agent/status` 在并发下的主语：是每条任务的 agent 各发一条（→ 必须改 `materialize`），还是 Bot 级一条（→ 必须给出"如何从一条 idle 边推断出该补哪条任务"的判据）。

---

### H-3（high）`agent.status` 在并发模型下的语义没有定义

**位置**：设计 §2.2 / §2.3；实现 `state/team.js:411`、`snapshot.js:1051`、`:1057`、`constants.js:24`

`assertTeamShape` **强制** `agents[*].status ∈ ['idle','working','removed']`（`team.js:411`），`newAgent` 默认 `'idle'`（`:501`），`claimTicket` 派单时写 `'working'`（`scheduler.js:392`），`rollbackByToken` 写 `'idle'`（`:652-656`）。

**先说清楚一件事，免得误判**：设计新加的 `maxConcurrentTasks` / `foregroundSessionId` / `foregroundSegments` / `workKind` **不在** `AGENT_KEYS`（`team.js:307`）/ `TASK_KEYS`（`:328`）里——但这**不是**问题：`assertTeamShape` 只查"缺"不查"多"（`:404-405` 的 `missingKeys`），未知字段原样保留，`team.js:370-372` 的注释还明写了「未知的额外字段允许存在」。所以新字段加得进去、写得回去。✅

真问题在**字段语义**：`agents[*].status` 是 `assertTeamShape` 强校验的三值之一，而它的现有含义是"这个成员有没有在干活"——**二值的**。并发之后：

- 4 条任务在跑 → `working`；3 条结算、1 条还在跑 → 仍是 `working`；**全部结算** → 谁把它改回 `idle`？`team_update` 明确写着「**不写 `spawnError`、不改成员状态**」（`member.js:375`）。现在回到 `idle` 只有两条路：`rollbackByToken`（失败回滚）和 `markNeedsVerification`（`scheduler.js:766`）——**都在失败路径上**。
- 也就是说：**成功结算从来不会把 `status` 从 `working` 改回 `idle`**。现有单任务模型下这不明显（`working` 只被当作提示），但并发下这个字段会永久卡在 `working`，而它是面板徽标 ① 的入参之一（`snapshot.js:1057` 的 `agentBadge({ activity, status: ... })`）。
- 更根本的是：`activity` 也只从 `record.sessionId` **一个**会话取（`snapshot.js:1051`：`activityOf(agents, record.sessionId)`）。并发下 Bot 可能"第一条会话 idle、第二条会话 running"，而快照只能显示一个。

设计 §2.2 引入了 `foregroundSessionId` 与 `foregroundSegments[]`，等于把"Bot 当前的会话"重新定义了，但**没有说 `agents[botId].status` 该怎么办**，也没有说快照的 `activity` 该从哪条会话取。

**建议**：

1. 明确 `agents[*].status` 在 Bot 模型下**保留但降级为"前台状态"**（与 `foregroundSessionId` 同源），并发状态一律从 `tasks/` 派生——这正好对应设计 §5.3 已经写好的 `activeTasks: 2, queuedTasks: 1`。
2. 快照的 `activity` 改成"Bot 级三层"：`foregroundActivity` / `busyCount` / `tasks[].activity`，而不是一个 `activity` 字段。
3. 补一条"全部任务结算之后 `agents[*].status` 回到 `idle`"的写入点（现在**没有**这个写入点）。

---

### H-4（high）D.2 的第三种情况把恢复责任交给了一个不存在的"宿主恢复"

**位置**：设计 D.2 表格第三行

| 重启后看到 | 说明 | 动作 |
|---|---|---|
| `in_progress` 且没人跑 | host 重启丢了执行 | **交给宿主自己恢复；我们不动** |

**现有代码的事实**：`in_progress` 是**本插件自己的名册字段**，写在 `advanceByToken`（`scheduler.js:689`：`task.status = 'in_progress'`）。宿主完全不知道它存在——宿主只认 Session / Agent / inbox。宿主重启后，那条会话如果是持久 Session，宿主自己的确会恢复 turn（`dsh-agent-loop` 的行为），但：

- 会话**不在**（`materialize` 判定 `absent`）时，宿主没有任何东西可恢复。这时 `in_progress` 就是一条**永久**占着并发名额的死任务。
- 设计把这种情况写成"我们不动"，等于让一条死任务永久消耗 1/4 的并发预算，而且 §7 的失败分类里**没有**这种情况、D.6 的六种事件里**也没有** `recover` 以外的对应项（`recover` 只覆盖 orphan-claimed）。

现有代码对这种情况本来是有处理的：`ownedOpenTask` 只在 `claimed` 时冷恢复，`in_progress` 一直占着成员（`scheduler.js:341-345`：`owned.status !== 'claimed'` → `BUSY`）。这在单任务模型下是"这个成员忙"的合理答案；**并发 + 名额预算下它变成"预算泄漏"**。

**建议**：

1. `in_progress` 的恢复判据要和 `claimed` 一样有出口。可用的信号现成就有：`activityDetailOf(rt.agents, task.sessionId)` 的 `reason === 'absent'`（会话确实不在）→ 这是"这条任务的会话没了"的**强证据**，可以据此把任务判 `failed`（带 `code: 'session-gone'`）或回 `pending`。
2. D.6 的事件表补一种 `{ kind: 'reap', taskId, reason: 'session-gone' }`，否则"Bot 卡在 4/4 不动"排查不出来（D.6 自称"用户报没反应时按这个顺序查必有答案"，这里恰好是个空洞）。
3. 名额预算要能"因故障释放"：给 `active` 计数加一个"会话已不在的任务自动出列"的路径。

---

### H-5（high）迁移（§6）会造出一批 `in_progress` 但没有会话的任务

**位置**：设计 §6 `planMigration`、计划 T6.1

```js
// 设计 §6
out.tasks.push({
  ...
  botId: toBotId(task.assignee),      // ← assignee 可以是 null（无主任务）
  sessionId: null,                    // 老任务没有自己的会话，下次派单建
  kind: 'task',
  ...
  status: task.status,                // ← claimed / in_progress 原样搬
  attempt: task.attempt ?? 0,
  attemptId: task.attemptId ?? null,
```

三个问题：

1. **`status` 原样搬 + `sessionId: null`**：老团队里正在跑的 `claimed` / `in_progress` 任务，迁移后都是"没有会话的在途任务"。`claimed` 靠 D.2 的孤儿冷恢复能救；`in_progress` 落进 H-4 的死区。**没有一个在途任务能在迁移后继续**。
2. **`botId: toBotId(task.assignee)`**：`assignee` 在 `newTask` 里默认 `null`（`state/team.js:542`），`assertTeamShape` 允许它是 `string | null`（`:431` 只校验 `dispatchedBy`，但 `__addTask` 的 `assignee` 就是 `?? null`）。`toBotId(null)` 会产出什么，设计没说；一个 `botId: "b_null"` 或 `botId: null` 的任务会让 `activeTasksOfBot` 与 `whoOwns` 都出错。
3. **`foregroundSessionId: record.sessionId ?? null`**：老 `agents[*].sessionId` 是"这个成员当前的唯一会话"。迁移成 Bot 的**前台会话**之后，它同时也**曾经是**某条在途任务正在用的会话（H-5 第 1 点）。迁移把这条会话的所有权从前台与任务**二选一**，而它实际上两者都是。

另外，设计 §6 的迁移纪律第 3 条说「`teams/*.json` 原样保留（只读）。回滚 = 删掉 `bots/`」。但**迁移之后 `bots/` 与 `teams/*.json` 会同时被读**吗？设计没说。如果 `whoOwns` 只看 `bots/` + `tasks/`，而 `readTeam`/`snapshot`/`lead.js` 仍然只看 `teams/*.json`（设计 §10 的废弃清单里 `lib/state/team.js` 只是"agents 降级"，并没说名册不再被读），那么**同一时刻有两份真相**，而它们从迁移那一秒起就会分叉（`teams/` 冻结、`bots/` 继续变）。

**建议**：

1. 迁移时把在途任务**全部**回 `pending` 并清 `attemptId`（宁可重做一条，也不要留一条占着名额的死任务），并在迁移报告里明确写"你之前的 N 条在途任务已重置"。
2. `assignee === null` 的任务：`botId` 保持 `null` 并明确"无主任务"在新模型下的归属（由谁派？`pickTask` 的"无主候选"规则 `tasks.js:413-416` 在新模型下是否保留）。
3. 明确写死**迁移后的唯一真相源**：`teams/*.json` 是否继续被读？如果是，双写规则是什么？如果否，§10 的废弃清单要加上 `readTeam` 的全部调用方（`scheduler.js`、`snapshot.js`、`lead.js`、`member.js`、`web-routes.js` 都在用）。

---

### M-1（medium）三份存储没有定义"Bot 属于哪个团队"

**位置**：设计 §2.1

```
├── bots/<botId>.json        ★ Bot 是 profile 级实体，不随团队存亡
├── teams/<teamId>.json        名册（保留，但 agents 降级为"团队里有哪些 Bot"）
├── tasks/<taskId>.json      ★ 每条任务一个文件
```

§2.2 的 `bots/<botId>.json` 字段里**没有 `teamIds`**；§2.3 的 `tasks/<taskId>.json` 有 `teamId` + `botId` 两个外键。于是：

- "Bot 属于哪些团队"只能**反推**（扫所有 `tasks/`？还是读所有 `teams/*.json` 的 `agents` 键？）。设计 §10 说 `agents[*].sessionId` "保留字段但不作为身份判据"，暗示 `agents` 仍然是团队成员表——但 §2.1 又说 `bots/` "**不随团队存亡**"，两者是矛盾的：如果 Bot 独立于团队，删掉团队时 `bots/` 里那些 Bot 的 `agents` 归属就丢了。
- `activeTasksOfBot(teamId, botId)`（§3.4:318）需要"某个团队里某个 Bot 的在途任务"，但没有索引：要么扫 `tasks/` 全目录（任务会持续增长，§2.1 自己说"任务会持续增长"），要么在 `teams/*.json` 里维护一份 `botId → [taskId]` 索引（那又回到"大而热的文件"，正是拆文件的理由）。
- §3.4 的 `pickTask(team, agentId)` 是从**团队任务表**里挑的（`tasks.js:399`），而 `tasks/` 是独立文件——这两个任务表是同一份吗？设计没有说 `teams/*.json` 的 `tasks` 字段还在不在（§2.1 只提到 `agents` 降级，没提 `tasks`）。

**建议**：在 §2.1 补一张归属表：`bot.teamIds: string[]`（或以 `teams/<teamId>.json` 的 `botIds: string[]` 为权威），并在 `tasks/<taskId>.json` 上补 `botId` 索引目录（`tasks/by-bot/<botId>/<taskId>.json` 或一个轻量 index 文件）。**不定义这个，`activeTasksOfBot` 就是一个 O(全部任务) 的扫描**。

---

### M-2（medium）`whoOwns` 是同步的，但任务是一任务一文件

**位置**：设计 §3.2 `createRegistry().index({ bots, tasks })`

`index` 接收 `tasks` **数组**，说明调用方已经把所有任务读进内存了。而 `rt.locate`（`index.js:771-787`）是**异步**的、且被高频调用：

- `index.js:911`：每次 `agent/status` 闲置边。
- `member.js:206` / `lead.js:301`：**每次团队工具调用**。

现有实现在 `index.js:623-645` 里为了性能做了两件事：`SESSION_INDEX_TTL_MS = 2000` 的缓存（`:602`）与"命中即答、未命中当场重建"（`:778-783`），并且**只读 `teams/*.json`**（团队数 × 一个 JSON）。

新模型要读 `tasks/` **全部文件**才能建 `taskOwners` / `pastOwners`。设计 D.5 陷阱 3 自己禁止了"每次 locate 都重建"，建议"写名册后失效，下次读时重建"——但**任务文件的写入是高频的**（每次 `team_update`、每次派单、每次结算都写一个 `tasks/<id>.json`）。如果每次任务写入都 `invalidateSessionIndex()`，那么每次任务变更之后的**第一个** `locate` 都要全量重读 `tasks/`。在 4 Bot × 16 并发 + 数百条历史任务下，这个开销会直接落在闲置边与工具调用上。

**建议**：

1. registry 分成两层：`bots + foregroundSegments`（低频，跟着 `bots/` 失效）+ `taskOwners`（只索引**活跃**任务，维护一个 `active-task-sessions.json` 小索引，任务进终态时从里面摘掉）。`pastOwners` 只在**解析未命中**时按需读那个 task 文件（一次读一个，不是全量）。
2. 明确写出"任务写入**不**使 `bots` 那半失效"，否则 `locate` 的调用频率与任务变更频率线性相关。

---

### M-3（medium）I-1 与 `materialize` 的复用语义没有对齐

**位置**：设计 §1 I-1、计划 T2.2

计划 T2.2 写：

> **改** `lib/members/materialize.js` 或新写 `lib/bot/spawn.js`：每条任务派单时 `agents.create` 一条**新**会话，写入 `task.sessionId`。**关键**：**不复用**任何已有会话。这是 I-1。

问题在于 `materialize` 的核心逻辑**就是**"复用"（`materialize.js:689-718`）：

```js
if (!needsRematerialize(agent)) {
  const live = liveHandle(rt, agent.sessionId, agent.name)
  if (live.handle !== null) { ... return { ok: true, sessionId: agent.sessionId, reused: true, ... } }
```

而且它有一整套围绕复用建立的不变量：`runtimeSetup.personaHash`（`personaHash`，`:423`）、`needsRematerialize`（`:456`）、"旧会话的 note"（`RESTART_NOTE`，`:202-204` 与 `:844-865` 的发送条件）、`raced`（`:896`）。"每条任务一条新会话"意味着：

- `personaHash` / `needsRematerialize` 这套"定义变了才重建"的判据**全部失效**（每次派单都重建）；
- `RESTART_NOTE` 的逻辑（"你的定义已更新，新会话已经按新定义建好"）会在**每次派单**时发给上一条任务的会话——那是噪音，甚至会误导上一条正在跑的任务；
- `runtimeSetup` 的落盘（`:825-834` 的 `commit`）会变成"每派一条任务写一次成员记录"。

计划用"或新写"把这件事一笔带过。按 B-1 的分析，**这是整个设计的立足点**，不能放在"或"里。

**建议**：把 T2.2 从"1 小时 / 或新写"升级成一个独立的设计小节：`spawn.js` 的完整契约（建 agent 的参数从哪来、`personaHash` 还留不留、`RESTART_NOTE` 在任务模型下发给谁、并发上限如何与 agent 数量挂钩）。并且明确 `materialize` 在 Bot 模型下的新职责边界——按 B-1 的方案 1，它应该只服务**前台会话**。

---

### M-4（medium）Bot 删除的崩溃窗口没有定义

**位置**：设计 D.4

```text
1. 拒绝新的派活（bot 标记 removed）
2. 等它手上的任务结算或强制 cancel
3. 归档它所有的会话（前台 + 各任务）
4. 删 bots/<botId>.json
```

`bot 标记 removed` —— 但 §2.2 的 `bots/<botId>.json` 字段表里**没有 `status` / `removed`**。这个标记写在哪？如果写在一个新字段上，`assertBotShape`（计划 T1.3）需要它；如果写在 `teams/<teamId>.json` 的 `agents[*].status = 'removed'`（现有 `AGENT_STATUS` 里有这个值，`constants.js:24`），那又和"Bot 不随团队存亡"矛盾。

崩溃窗口：在第 2 和第 3 步之间崩溃 → `bots/<botId>.json` 还在，但任务已 cancel；在第 3 和第 4 步之间崩溃 → 会话已归档、文件还在，下一次启动 Bot 还存在但会话没了。`whoOwns` 对"`task.botId` 指向一个不存在的 Bot"（§7 提到的 `bot-not-found`）的行为没有定义——是返回 `undefined`（那这个任务就没主了），还是返回一个"幽灵 Bot"？

**建议**：把删除做成**可断点续做**的两阶段：先写 `bots/<botId>.json` 的 `removedAt`（幂等标记），再依次清任务、归档会话、最后删文件；重启时看到一个带 `removedAt` 的 Bot 就从"清任务"那一步接着做。并且明确 `whoOwns` 遇到悬空 `botId` 时返回 `undefined` 还是抛错。

---

### M-5（medium）`rt.locate` "保留旧签名"保留不住

**位置**：计划 MVP-1 出口条件

> `rt.locate(sessionId)` 改为走 `registry.whoOwns`（保留旧签名，内部换实现）

旧签名（`index.js:93`、`index.js:786`）返回 `{ teamId, agentId, isLead }`。新模型里：

- `agentId` → `botId`，这个能映射；
- `isLead` → `isDefault`？"默认 Bot"和"团队 Lead"是两回事（设计 §3.6 的 `routeMessage` 用 `isDefault`，而 `lead.js` 的权限闸用 `isLead`，`requireLead` 在 `lead.js:602` / `:721` / `:1222`）。**`team_tool` 的权限模型没有在新设计里被重新定义**。
- `teamId` → 从 `botId` **推不出来**（M-1：Bot 不唯一属于一个团队）；
- `locate` 返回 `null` 的语义 → 现在是"这个会话不属于任何团队"，而新模型里已结算任务的会话**应该**答得出来（B-3）。

`locate` 的调用方是**三处**，但都在热路径上：`index.js:911`（每条 `agent/status` 闲置边）、`lib/tools/lead.js:301` 的 `locateCaller`（5 个 Lead 工具的**每一个** `execute` 都先调它：`:600`、`:719`、`:1085` 等）、`lib/tools/member.js:206`（3 个成员工具同理：`:295`、`:758`、`:888`）。**注意**：`web-routes.js` **不**调 `rt.locate`（它只用 `leadOf` 和名册直读），所以影响面是"所有团队工具的每一次调用"，不是"面板"。`isLead` 的判据在 `lead.js:319` 的 `requireLead`。

**建议**：别"保留旧签名"。把 `locate` 拆成 `locateBot(sessionId)`（身份）与 `locateTeam(sessionId)`（团队上下文），并在 MVP-1 里明确 `isLead` / `isDefault` / 团队权限三者的关系——**这是 MVP-1 的地基，不能标成"出口条件"里的一句话**。

---

### 设计里**是对的**、值得确认的部分

简短确认，不凑数：

1. **`interpolate: false`**（§3.3:297-298）：理由（身份文本含用户输入，形如 `${...}` 会被插值）与 DS-BOT 的写法一致。✅
2. **`IDENTITY_ORDER = 10300` 与"放在 DSH 静态段之后不打碎共享前缀 cache"**（§3.3:214-215）：DS-BOT `prompt.js:61-63` 的注释确实是这个理由。✅（但注意 L-1 的撞名）
3. **把 task 拆成独立文件的动机**（§2.1:58-61）："`teams/*.json` 小而热，塞任务会让它大而热，而它每写一次都是全量重写"——这与 `state/team.js:654-679` 的 `writeTeam` 确实是整份重写一致。✅
4. **D.1 的幂等判据**（§D.1：同 `(botId, subject, goal)` 未结算的已存在 → 拒绝而不是静默成功）：拒绝比静默成功正确，理由（静默成功会让模型以为拿到了新 task id）成立。✅
5. **§5.1 / §5A.6 "超范围标红，不静默夹紧"**：§3.4 的 `maxConcurrentTasksOf` 对**后端**回落到默认值、对**前端**标红，两者不冲突（后端要能容忍坏数据，前端要对人诚实）。这个区分是清楚的。✅
6. **HARD_CAP = 16** + `limits` 由服务端下发（§5.3）：方向对。✅（但 cap 的乘数"4 个 Bot × 16 = 64"是拍脑袋，且 B-1 解决前这个数字无意义）

---

## 3. 总体判断：**不能开始实施**

理由按严重度排：

1. **B-1 是地基问题，不是细节。** 「一个 Bot 同时跑 N 条任务」要求"一条任务一条 Bot 会话"，而现有 `materialize(rt, teamId, agentId)` 的键里**没有任务这一维**，它的默认行为就是复用。设计把这个当成"派单时新建会话"一句话带过（计划 T2.2："或新写"），但 `mayWake`（`scheduler.js:320-328`）与 `snapshot.js:1051` 都建立在这个"一个 agent 一条会话"的假设上。**不先解决这个，MVP-2 的第一条验收（"一个 Bot 同时跑 2 条任务"）就跑不过。**
2. **B-3 是一个可用性回归，被包装成了不变量。** 把 `threads.js:217-218` 的"投递不回退"读成"身份解析不出来"，会让"结算后补一句话"这条**现有能力**（`member.js:317-320`）永久失效。这是一条会被写进测试、然后所有人都以为它是正确行为的错误不变量。
3. **H-2 / H-3 / H-4 合起来说明：并发只改了 `claimTicket` 一处，而"并发"在现有代码里牵动至少五处**（`claimTicket` 的 `mayWake`、`onMemberIdle` 的忙判据、`onMemberIdle` 的"一次一条"、`agents[*].status` 的语义、快照的 `activity`）。计划 D.3 的"哪些算并发"只覆盖了其中第一处。
4. 剩下的 M/L 级问题独立可修，但数量与位置说明：**这份设计没有做过"新模型 × 现有 13 个模块"的逐模块核对**。附录 A.2 的行数（`scheduler.js` 1001 vs 实际 1341、`index.js` 1352 vs 1375、`web-routes.js` 1714 vs 1840）也说明那张表不是读文件写出来的。

**建议的下一步**（按顺序，不并行）：

1. 先做一个**一天的验证性原型**：改 `materialize`（或新写 `spawn`），让同一个 `botId` 建出**两条不同的会话**，并在真宿主上验证：
   - 两条会话各自的 `agent/status` 事件是否独立；
   - 同一 Bot 的两条任务能否真正同时 `running`（而不是 inbox 排队）。
   **这一步的结论会决定 B-1 走方案 1 还是方案 2，也决定 M-3 的工作量。**
2. 按原型结论重写 §1 的不变量与 §2 的数据模型（`agent.sessionId` 与 `foregroundSessionId` 的关系、`agents[*].status` 的语义、`locate` 的拆分），并把 I-3 改成"投递不回退 + 身份照答"。
3. 把 D.2 的恢复表补上 `in_progress` 的出口，把 §6 的迁移改成"在途任务一律重置"，把 `onMemberIdle` 的忙判据与"一次一条"写进 T3.2。
4. 然后才谈 MVP 分期。现有分期（MVP-1 → MVP-6）把 B-1 藏在了 MVP-2 的 T2.2（1 小时）里，**这个估时本身就是错的**。

---

## 附录：本报告用到的证据位置一览

### 本仓库（`plugins/dsh-vyra-agent-team/`）

| 文件:行 | 内容 |
|---|---|
| `lib/scheduler.js:320-328` | `mayWake` 只看一个 `cur.sessionId`，`working` → 拒绝 |
| `lib/scheduler.js:338-361` | `ownedOpenTask` 单活闸 + 冷恢复分支 |
| `lib/scheduler.js:604-608` | `park()` 同时写 `parked`（二元组）与 `parking`（成员级单值） |
| `lib/scheduler.js:819-820` | `isParked` 的成员级兜底（设计漏掉的那一处） |
| `lib/scheduler.js:190-192` | `parkedKey(teamId, agentId, attemptId)` |
| `lib/scheduler.js:1098` | `const store = { parked: new Map(), parking: new Map() }`（进程级） |
| `lib/members/materialize.js:105` | `IDENTITY_ORDER = 10100`（与设计 §3.3 的 10300 撞名不同值） |
| `lib/members/materialize.js:636` | `materialize(rt, teamId, agentId)` —— 键里没有 task |
| `lib/members/materialize.js:689-718` | 复用分支：`needsRematerialize` 为假且活体在 → `reused: true` |
| `lib/members/materialize.js:825-834` | `commit()` 把会话 id 写回**成员记录** |
| `lib/members/presence.js:229-230` | 只认宿主 `Agent.status` 的 `idle` / `running` |
| `lib/members/presence.js:275-282` | `WAKE_BLOCKED_REASONS` 含 `'working'` |
| `lib/group.js:1417-1422` | `held.length > 0` → `busy`（并发下必然触发） |
| `lib/group.js:1482-1489` | `pickQueuedFor` 只返回一条 |
| `lib/group.js:1363-1367` | 模块注释：「一次闲置边**最多**补一条 work …… 不要写成循环」 |
| `lib/state/team.js:307-346` | `AGENT_KEYS` / `TASK_KEYS` 全集 |
| `lib/state/team.js:411` | `agent.status` 必须是 `AGENT_STATUS` 之一 |
| `lib/state/team.js:542` | `assignee: init.assignee ?? null` |
| `lib/state/team.js:654-679` | `writeTeam` 整份重写 |
| `lib/tasks.js:399-417` | `pickTask` 含"无主候选"退路 |
| `lib/tasks.js:439-445` | `ownedOpenTask` 只认 `claimed` / `in_progress` |
| `lib/tools/member.js:198-213` | `locateCaller`：`rt.locate` 回 null → `unknown-session` |
| `lib/tools/member.js:317-320` | 「纯追加证据……终态任务补得进去」（B-3 的牺牲品） |
| `lib/tools/member.js:375` | `team_update`「**不**改成员状态」 |
| `lib/tools/lead.js:795-799` | `team_delegate` 用 `assignee: target.id` 建任务 |
| `lib/tools/lead.js:929-937` | `workHolds`（`pending` 也算占） |
| `lib/snapshot.js:1051` | `activityOf(agents, record.sessionId)` —— 单会话 |
| `lib/snapshot.js:1057` | `agentBadge({ activity, status, taskStates })` |
| `index.js:591-645` | `sessionIndex` + `rebuildSessionIndex`（只读 `teams/*.json`） |
| `index.js:771-787` | `rt.locate` 实现（TTL 2000ms + 未命中重建） |
| `index.js:908-922` | 闲置边：`rt.locate` → `rt.group` → `kickAgent` |
| `lib/constants.js:24` | `AGENT_STATUS = ['idle','working','removed']` |

### DS-BOT（`C:\Users\75791\.dsh\profiles\desktop\node_modules\ds-bot\src\host\`）

| 文件:行 | 内容 |
|---|---|
| `threads.js:1-13` | 实现头注释：`never swapped into bot.sessionId`；三类逻辑地址 |
| `threads.js:217-218` | `HARD INVARIANT` 注释（**作用域是 `resolveLogicalSession`**，`:219`） |
| `threads.js:238-239` | `parsed.kind === 'task'` 分支，从 `state.bots` 找 task 记录 |
| `store.js:1093-1112` | 活跃任务 → `chatOwners` + `taskOwners`；**已结算 → `pastOwners`（仍带 `botId`）** |
| `parts.js:4914` | `openTaskPart(bot, fromSessionId, task, ...)` —— **签名里带 task** |
| `parts.js:4953` | `rt.createSession(\`${bot.name} · ${task.title}\`, { dir, bot })` |
| `parts.js:4970-4976` | 任务会话**同时**进 `chatOwners` 与 `taskOwners` |
| `bot-tasks.js:945-955` | `wantsReport` + `reportAddress = { foreground: true }` |
| `bot-tasks.js:1126-1127` | `startTask` 只禁止嵌套，不限并发 |

---

## 附：本次评审未覆盖的部分（如实说明）

- **前端**（设计 §5 / §5A / §5B）：只核对了 `limits` 由服务端下发这一条与 §3.4 的一致性；没有评审原型 HTML 的可用性、`face()` 的接口设计、无障碍。
- **`workKind`（附录 C.1）**：只确认了"字段先加、门禁后做"这个处置本身不引入新的不一致；没有评审将来门禁那一期的设计（那份设计还不存在）。
- **IM 绑定（P1-b）与数字人（P2）**：本期不做，未评审。
- **`dsh-agent-teams` 那六个可借鉴点（附录 C）**：只核对了 `mailbox.js` 的 `isCurrentMail` 判据与 `activity-model.js` 的两条派生是否被正确引用；没有逐行核对其源码行号（那些文件在本仓库 `plugins/dsh-agent-teams/` 下，属另一个插件）。
