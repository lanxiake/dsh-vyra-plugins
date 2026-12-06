# Bot 一等公民 · 详细设计（MVP 优先）

> 日期：2026-12-02 ｜ 状态：**设计定稿，待实施**
> 取代：[2026-12-02-agent-team-session-lead.md](./2026-12-02-agent-team-session-lead.md)
> 事实依据：[2026-12-02-dsbot-bot-task-session-model.md](../research/2026-12-02-dsbot-bot-task-session-model.md)（逐行读过 DS-BOT 源码）
> 用户裁定：**并发上限默认 4（可前端配置）**、**身份段要带"最近在忙的任务"摘要**、**MVP 一步步做扎实**

---

## 0. 一句话

**Bot 是一条常驻身份；任务是一条独立会话；你永远只在和 Bot 说话。**

```
           ┌──────────────────────────────┐
           │  Bot  b_7f3a  （身份，常驻）    │   ← 名字 / 人设 / 能力 / @ 名
           │      sessionId = 前台会话      │
           └───────────┬──────────────────┘
                       │ 一对多
        ┌──────────────┼──────────────┐
        ▼              ▼              ▼
   task k_a1      task k_b2      task k_c3        ← 每条 = 一条独立会话
   (running)      (running)      (completed)
        │              │
        └──── 结算 ─────┘──────▶ 回报到 Bot 的前台会话
```

---

## 1. 三个不变量（违反任何一个都是 bug）

| # | 不变量 | 为什么 | 怎么守 |
|---|---|---|---|
| **I-1** | 任务会话**永远不占用** Bot 的前台会话 | 前台对话和任务不能互相污染上下文 | 派单时**新建**会话，不复用 |
| **I-2** | 身份按 **会话 → 任务 → Bot** 反查，**不按会话直接认人** | 会话会在长对话时"搬家"（compaction / 分段），按 sessionId 认人一搬家就失效 | 稳定逻辑地址 `task:<taskId>` |
| **I-3** | **投递**绝不回退：已结算的任务地址解析不到时，绝不回退到 Bot 的前台会话 | 往死掉的任务发消息误投到私聊，是最隐蔽的 bug | `deliveryTargetOf()` 判 `isActiveTask`，否则 `undefined` |
| **I-3b** | **身份**不受 I-3 影响：已结算任务的会话**仍答得出"我是哪个 Bot"** | 结算后的收尾（`team_update` 只补 `note`，`member.js:317-320` 明确允许）必须还能用 | `ownerOf()` 对已结算任务照样答，只是 `taskId` 标已结算 |

> **★ I-3 与 I-3b 必须分开（架构评审 B-3）**
>
> 我第一版把两条写成一条，让 `whoOwns` 对已结算任务返回 `undefined`。那会让
> `member.js:198-213` 的 `locateCaller` 判成 `unknown-session`，于是**现有的**
> "终态任务补一句话"能力（`member.js:317-320`）**永久不可达**——把一条投递保护写成了可用性回归。
>
> DS-BOT 的原文（`threads.js:217-218`）作用域是 `resolveLogicalSession`（**投递/路由**）。
> 它的身份反查（`store.js:1093-1112`）对已结算任务的做法是：放进 `pastOwners`，
> **仍然带 `botId`**。两个问题、两张表、两种答案。

---

## 2. 数据模型

### 2.1 存储布局（变化）

```
$DSH_HOME/agent-team/
├── bots/<botId>.json        ★ 新：Bot 是 profile 级实体，不随团队存亡
├── teams/<teamId>.json        名册（保留，但 agents 降级为"团队里有哪些 Bot"）
├── tasks/<taskId>.json      ★ 新：每条任务一个文件（多变一，不塞进团队文件）
├── work.sqlite                账本（不变）
├── events/<teamId>.jsonl      账本（不变）
└── state.lock                 单写者锁（不变）
```

**为什么把 task 拆成独立文件**：一个团队现在最多 4 个 Bot × N 条任务，任务会持续增长。
塞进 `teams/*.json` 会让那个"小而热"的文件变成"大而热"，而它每写一次都是全量重写。
DS-BOT 把任务放在 `bot.tasks[]` 里，是因为它有 `MAX_SETTLED_TASKS = 50` 的清理；我们不打算做清理，
所以拆文件更安全。

### 2.2 `bots/<botId>.json`

```jsonc
{
  "schemaVersion": 1,
  "id": "b_7f3a21c0",
  "name": "lead",
  "role": "队长",
  "persona": "你是 lead，用户的常驻助手……",
  "instructions": "",              // 职责补充，追加在 persona 之后
  "capabilities": ["files", "shell", "web", "todo"],
  "denyTools": [],
  "skills": [],
  "model": { "provider": "deepseek", "model": "deepseek-chat" },
  "reasoningEffort": "medium",
  "maxConcurrentTasks": 4,         // ★ 用户裁定：可前端配置，默认 4
  "isDefault": true,               // 不 @ 任何人时由它回话；全局至多一个
  "foregroundSessionId": null,     // 前台会话（你打开它时的那条），可为 null
  "im": null,                      // P1-b：{ channel, target }
  "createdAt": 1733011200000
}
```

**为什么 `foregroundSessionId` 可以变**：你从侧栏点开 Bot、或者首次说话时创建。
换了之后旧会话进 `foregroundSegments[]`（保留可读，与 DS-BOT 的 `bot.segments` 同义）。

#### ★ `agents[*].status` 与快照 `activity` 在并发下的语义（评审 H-3）

现有 `agents[*].status ∈ ['idle','working','removed']`（`team.js:411` 强校验），而它**只在失败路径**
回到 `idle`（`rollbackByToken`、`markNeedsVerification`），**成功结算从不改回**——单任务时是提示，
并发下会永久卡在 `working`。快照的 `activity` 也只从**一个** `record.sessionId` 取（`snapshot.js:1051`）。

**处置**：

| 字段 | 新语义 | 写入点 |
|---|---|---|
| `agents[*].status` | **降级为"前台状态"**：只看前台会话在不在跑 | 前台会话的 `agent/status` 边 |
| 并发状态 | **一律从 `tasks/` 派生**，不写名册 | 快照层计算 |

快照字段改成三层（不再是一个 `activity`）：

```jsonc
{
  "foregroundActivity": "running" | "idle" | "unknown",   // 前台会话
  "busyCount": 2,                                          // 在跑任务数
  "queuedCount": 1,                                        // 排队任务数
  "tasks": [{ "id": "k_b1", "activity": "running" }]       // 每条的活体
}
```

**为什么不在名册里记并发的 `working`**：名册是"团队有什么"的声明，活体状态是"此刻在干什么"的事实。
把事实写进声明，就会出现"名册说 working、实际早就完了"——现有代码已经踩过这个坑
（只有失败路径才改回 `idle`）。

### 2.3 `tasks/<taskId>.json`

```jsonc
{
  "schemaVersion": 1,
  "id": "k_a1c2",
  "teamId": "t_3837cbb1",
  "botId": "b_7f3a21c0",           // ★ 归属 Bot
  "sessionId": "session-…",        // ★ 这条任务自己的会话
  "kind": "chat" | "task",         // chat = 用户直接对话；task = 派出去的活
  "subject": "拆出 token 校验模块",
  "description": "……",
  "dispatchedBy": "b_lead",        // 谁派的（可 null）
  "parentTaskId": null,
  "dependencies": [],
  "status": "pending" | "claimed" | "in_progress" | "completed" | "failed" | "cancelled",
  "attempt": 1,
  "attemptId": "att_91c",
  "result": null,
  "failure": null,
  "segments": [],                  // 会话搬家历史（只记 sessionId + endedAt）
  "createdAt": …, "updatedAt": …
}
```

---

## 3. 关键代码

### 3.0 ★ 地基：一条任务必须有自己的会话（评审 B-1，**先验证过**）

**问题**：现有 `materialize(rt, teamId, agentId)`（`materialize.js:636`）的键里**没有任务这一维**。
当 `needsRematerialize(agent) === false` 且活体会话还在时，它直接 `return { sessionId: agent.sessionId, reused: true }`
（`:689-709`）。也就是说：**同一个 Bot 反复派单，拿到的是同一条会话**，
N 条任务的 `followup` 全部挤进那条会话的 next-turn 队列——那是**排队**，不是并发。

同时 `mayWake`（`scheduler.js:320-328`）对 `running` 答 `false`，第二条任务**根本走不到并发闸门**。

**真宿主验证**（探针 `test/probes/p-bot-concurrency.mjs`，结果见
[`p-bot-concurrency-result.json`](../reviews/p-bot-concurrency-result.json)）：

| 问题 | 结果 |
|---|---|
| Q1 同一账号连调两次 `agents.create` → 两条独立会话？ | ✅ `session-1` / `session-2` |
| Q2 两条能否**同时** `running`？ | ✅ `overlapTicks: 1`（采样到两条同时 running） |
| Q3 两个 agent 是不同对象？ | ✅ 不同 |
| Q4 `agent/status` 按会话发？ | ✅ 事件里带的是会话 id |

**结论**：宿主**支持**一个 Bot 并行多条会话；障碍是**我们自己的 `materialize` 按 agentId 复用**。

**解法：新写 `lib/bot/spawn.js`，不复用 `materialize`**

```js
// lib/bot/spawn.js
/**
 * 为**一条任务**建一条新会话。
 *
 * ## 为什么不能复用 materialize
 *
 * `materialize(rt, teamId, agentId)`（`materialize.js:636`）的键里没有任务这一维，
 * 它的默认行为就是"有会话就复用"。并发要求"每条任务一条新会话"，语义相反。
 *
 * ## 与 DS-BOT 的对应
 *
 * `openTaskPart(bot, fromSessionId, task, ...)`（`parts.js:4914`）—— **签名里带 task**。
 * 它在里面 `rt.createSession(`${bot.name} · ${task.title}`, ...)`（`:4953`）。
 * 我们这里同样把 task 带进来，标题也带上任务名，便于用户在会话列表里认出来。
 *
 * @returns {Promise<{ ok:true, sessionId:string } | { ok:false, code:string, message:string }>}
 */
export async function spawnTaskSession(rt, { bot, task }) {
  if (typeof rt?.agents?.create !== 'function') {
    return { ok: false, code: 'no-host', message: 'rt.agents.create 不可用' }
  }
  const created = await rt.agents.create({
    // ★ 每条任务一个新 agent：这是"并发"成立的前提
    setup: (agentCtx) => composeBotSession(agentCtx, { bot, task }),   // 人格 + 能力 + 工具面
    meta: { title: `${bot.name} · ${task.subject}` },
  })
  const agent = created?.agent ?? created?.handle?.agent ?? null
  const sessionId = agent?.id ?? agent?.session?.id ?? null
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { ok: false, code: 'no-session', message: '宿主没有交出会话 id' }
  }
  return { ok: true, sessionId }
}
```

**`composeBotSession` 就是现在 `materialize.js:739-800` 的 `compose`**（人格段、能力目录、团队工具、deny）
——**同一份逻辑，搬出来复用**，不重写。

#### ★ 身份链怎么在第一轮就成立（评审 IB-2 的答案）

实现评审指出：`CreateAgentOptions.meta` 的白名单只有
`cwd / parentSession / isSeeded / origin / delegationDepth / agentPreset`（`dsh-agent/src/index.ts:80-87`），
**没有 bot/task 这一维**。所以"这个会话属于哪条任务"不能靠 meta 传。

**答案在 `CreateAgentOptions.sessionId` 本身**。契约原文（`index.ts:60-68`）：

> "The caller supplies the single live `sessionId` shared by the agent registry and session log
> (e.g. an ACP-generated id)"

**会话 id 本来就该由调用方给**，只是现有 `materialize` 从不传，宿主才自己 mint 一个。

**真宿主验证**（探针 `test/probes/p-session-id.mjs`）：

| 问题 | 结果 |
|---|---|
| S1 传自定义 `sessionId` → `agent.id` 就是它？ | ✅ `agent-team-task-k_dead01` 原样保留 |
| S2 能被 `agents.get(id)` 查到？ | ✅ |
| S3 重复 id 被拒？ | ✅ `session "…" already exists` |
| S4 能从 id 反查出任务号？ | ✅ `k_dead01` |

**所以 `spawn` 自己命名会话**，把任务号编进 id：

```js
const sessionId = `agent-team-task-${task.id}`        // 与 S4 的解析正则对应
await rt.agents.create({ sessionId, setup: (agentCtx) => composeBotSession(agentCtx, { bot, task }), meta: {} })
```

于是**第一轮就能现算身份**，不需要等写入 `tasks/` 之后再读一次盘：

```js
// identityOfSession 的兜底路径：先查 registry，查不到就解析 id
function identityOfSession(sessionId) {
  const owner = registry.ownerOf(sessionId)
  if (owner !== undefined) return renderFor(owner)
  const m = /^agent-team-task-([A-Za-z0-9_]+)$/u.exec(sessionId ?? '')
  if (m === null) return ''
  const task = taskById(m[1])
  if (task === undefined) return ''
  return renderFor({ kind: 'task', botId: task.botId, taskId: task.id, settled: false })
}
```

**为什么这条兜底必要**：`agents.create` 之后、`task.sessionId` 落盘之前有一个窗口，
那个窗口里 registry 还不知道这条会话。id 命名把身份写进了**会话本身**，窗口消失。

**`mayWake` 怎么办**：它问的是"这个 **agent** 能不能被叫醒"，并发要问的是"这个 **Bot** 还能不能再开一条"。
**两个问题分开问**：

```js
// 派单闸门里，不再问 mayWake(bot)，而是：
if (activeTasksOfBot(team, botId).length >= maxConcurrentTasksOf(bot)) return BUSY(concurrency-limit)
// mayWake 只在「复用一条已有会话」时才用（前台对话那条路）
```

**`materialize` 的处置**：**不改它**。它继续服务"成员物化"那条老路径；
Bot/任务这条新路径走 `spawn`。两者并存，直到 MVP-6 迁移完成后统一。

> **工作量更正**：第一版计划把这个放在 T2.2「1 小时 / 或新写 spawn.js」里——**估时是错的**。
> `spawn` 要把 `compose` 从 `materialize` 里抽出来、要处理工具注册与能力应用、要接进调度器，
> 还要改 `mayWake` 的调用位点。**实际 1 天**。

### 3.1 稳定逻辑地址（照 DS-BOT `threads.js`）

```js
// lib/bot/address.js

/** 前台地址：一个 Bot 的主对话 */
export const foregroundAddress = (botId) =>
  typeof botId === 'string' && botId !== '' ? `foreground:${botId}` : undefined

/** 任务地址：一条任务（跨会话搬家稳定） */
export const taskAddress = (taskId) =>
  typeof taskId === 'string' && taskId !== '' ? (taskId.startsWith('task:') ? taskId : `task:${taskId}`) : undefined

/** 解析地址 */
export function parseAddress(address) {
  if (typeof address !== 'string' || address === '') return undefined
  if (address.startsWith('foreground:')) {
    const botId = address.slice('foreground:'.length)
    return botId === '' ? undefined : { kind: 'foreground', botId }
  }
  if (address.startsWith('task:')) {
    const taskId = address.slice('task:'.length)
    return taskId === '' ? undefined : { kind: 'task', taskId }
  }
  return undefined
}
```

### 3.2 会话 → 任务 → Bot 反查（**取代现在按 sessionId 扫名册**）

```js
// lib/bot/registry.js

/**
 * 三层反查表。每次读名册后重建（与现在的 sessionIndex 同寿命），
 * 但**多一层 task**：同一 Bot 多条任务时，靠 taskId 而不是 botId 认人。
 *
 * @type {{
 *   chatOwners: Map<string, string>,   // sessionId -> botId      （前台）
 *   taskOwners: Map<string, { taskId: string, botId: string }>,  // sessionId -> 任务
 *   pastOwners: Map<string, { taskId: string }>,                 // 搬家前的旧会话
 * }}
 */
export function createRegistry() {
  const chatOwners = new Map()
  const taskOwners = new Map()
  const pastOwners = new Map()
  /** ★ botId → teamId（评审 IB-1：`ownerOf` 必须答得出 teamId） */
  const botTeam = new Map()
  /** ★ teamId → leadBotId（`isLead` 的判据） */
  const teamLead = new Map()

  function index({ bots, tasks, teams }) {
    chatOwners.clear(); taskOwners.clear(); pastOwners.clear(); botTeam.clear(); teamLead.clear()
    for (const team of teams ?? []) {
      if (typeof team?.id !== 'string') continue
      teamLead.set(team.id, team.leadBotId ?? team.leadId ?? null)
      for (const botId of team.botIds ?? Object.keys(team.agents ?? {})) {
        botTeam.set(botId, team.id)
      }
    }
    for (const bot of bots) {
      if (typeof bot?.foregroundSessionId === 'string' && bot.foregroundSessionId !== '') {
        chatOwners.set(bot.foregroundSessionId, bot.id)
      }
      for (const seg of bot?.foregroundSegments ?? []) {
        if (typeof seg?.sessionId === 'string') pastOwners.set(seg.sessionId, { botId: bot.id })
      }
    }
    for (const task of tasks) {
      // ★ 索引时就打上 active：`ownerOf` / `deliveryTargetOf` 都靠它，
      //   而它们**同步**（被 agent/status 边和每次工具调用调用），不能每条再查一次任务表。
      const active = ACTIVE_STATUSES.has(task.status)
      if (typeof task?.sessionId === 'string' && task.sessionId !== '') {
        taskOwners.set(task.sessionId, { taskId: task.id, botId: task.botId, teamId: task.teamId, active })
      }
      for (const seg of task?.segments ?? []) {
        if (typeof seg?.sessionId === 'string') {
          pastOwners.set(seg.sessionId, { taskId: task.id, botId: task.botId, teamId: task.teamId, active })
        }
      }
    }
  }

  /** `botId → { teamId, isLead }`。一个 Bot 只属于一个团队，所以是单值。 */
  function teamBitsOf(botId) {
    const teamId = botTeam.get(botId) ?? null
    return { teamId, isLead: teamId !== null && botId === teamLead.get(teamId) }
  }

  /**
   * **身份**问句：这条会话属于哪个 Bot？
   *
   * 已结算的任务**照样答得出**（I-3b）——只是 `settled: true`。
   * 这与 DS-BOT `store.js:1093-1112` 把已结算任务放进 `pastOwners`（**仍带 botId**）是同义。
   *
   * ★ 必须带 `teamId` 与 `isLead`（评审 IB-1）：
   *   - `lead.js:305` 硬校验 `!filled(where.teamId)` → 拒绝 `UNKNOWN_SESSION`；
   *   - `lead.js:315` 的 `requireLead` 看 `where.isLead === true`。
   *   少了这两个字段，`rt.locate` 换实现之后**所有 Lead 工具立刻拒绝**。
   *
   * @returns {{ kind:'foreground'|'task', botId:string, teamId:string, isLead:boolean,
   *             taskId?:string, settled:boolean } | undefined}
   */
  function ownerOf(sessionId) {
    const task = taskOwners.get(sessionId)
    if (task !== undefined) {
      return {
        kind: 'task',
        botId: task.botId,
        teamId: task.teamId,                       // ★ 从索引里带出来
        isLead: task.botId === leadIdOf(task.teamId),
        taskId: task.taskId,
        settled: !task.active,
      }
    }
    const botId = chatOwners.get(sessionId)
    if (botId !== undefined) return { kind: 'foreground', botId, ...teamBitsOf(botId), settled: false }
    const past = pastOwners.get(sessionId)
    if (past?.taskId !== undefined) {
      return {
        kind: 'task',
        botId: past.botId,
        teamId: past.teamId,
        isLead: past.botId === leadIdOf(past.teamId),
        taskId: past.taskId,
        settled: true,
      }
    }
    if (past?.botId !== undefined) return { kind: 'foreground', botId: past.botId, ...teamBitsOf(past.botId), settled: false }
    return undefined
  }

  /**
   * **投递**问句：往哪个会话发？—— **I-3 只管这里**。
   *
   * 已结算 / 不存在 → `undefined`，**绝不回退到 Bot 的前台会话**。
   *
   * @param {{ kind:'foreground', botId } | { kind:'task', taskId }} address
   * @returns {string | undefined}
   */
  function deliveryTargetOf(address) {
    if (address?.kind === 'foreground') return foregroundSessionOf(address.botId)
    if (address?.kind === 'task') {
      const task = taskById(address.taskId)
      // ★ 硬不变量：任务结算后，这条会话不再是投递目标，且**不回退**
      return task !== undefined && task.active ? task.sessionId : undefined
    }
    return undefined
  }

  return { index, ownerOf, deliveryTargetOf, chatOwners, taskOwners, pastOwners }
}
```

**两个问句分开，是因为它们要的答案相反**：

| 场景 | `ownerOf` | `deliveryTargetOf` |
|---|---|---|
| 活跃任务会话 | `{kind:'task', settled:false}` | 它的 `sessionId` |
| **已结算任务会话** | `{kind:'task', settled:true}` ← **照答** | `undefined` ← **不回退** |
| 前台会话 | `{kind:'foreground'}` | `bot.foregroundSessionId` |
| 不认识的会话 | `undefined` | `undefined` |

### 3.3 身份注入（每轮现算，含"最近在忙"摘要）

```js
// lib/bot/identity.js

// ★ 复用现有常量，不要新造：lib/constants.js:92 已有
//     export const IDENTITY_SECTION = 'agent-team:identity'
//   materialize.js:745 已经在用同名 section 挂"人格段"。
//   本模块是**同一个 section 的新实现**（把静态 persona 换成每轮现算），不是第二个 section。
export const IDENTITY_SECTION = 'agent-team:identity'
export const IDENTITY_ORDER = 10100            // 与 materialize.js:105 的 IDENTITY_ORDER 同值
```

> **★ 宿主没有"覆盖"语义（评审 IH-7）**
>
> 同名 section 注册第二次会**追加**，不会替换 —— 本仓库自己的探针
> `test/probes/t3-section-probe.mjs:10-12` 已写明这一点。
>
> 所以：
> - **不能**既保留 `materialize.js:744-748` 的静态 persona 段、又加一个 `bot-identity` 段，
>   否则人格出现**两次**（一次静态、一次在 `identityFor` 里）。
> - **Id 兜底也不能只靠 section**：`agents.create` 之后、`tasks/` 落盘之前有一个窗口，
>   那时 registry 里还没有这条会话。靠"会话 id 带任务号"解决（见 §3.0 的 S4 探针）。

```js

/**
 * 这一轮的身份文本。**每轮按会话现算**（DS-BOT `prompt.js:64-104` 同一做法）。
 *
 * @param {object} input
 * @param {object} input.bot       Bot 记录
 * @param {object} [input.task]    当前会话承载的任务（前台会话时是主对话任务）
 * @param {object[]} [input.busyTasks]  这个 Bot **其它**正在跑的任务（摘要用）
 * @param {boolean} [input.isDefault]
 * @returns {string}
 */
export function identityFor({ bot, task, busyTasks = [], isDefault = false }) {
  const lines = ['# Your identity']
  lines.push(`You are ${bot.name}, a Bot on the user's team.${bot.role ? ` Your role: ${bot.role}.` : ''}`)

  if (bot.persona) lines.push('', bot.persona)
  if (bot.instructions) lines.push('', bot.instructions)
  if (isDefault) lines.push('', DEFAULT_BOT_RULE)

  if (task?.kind === 'task') {
    lines.push('', TASK_SESSION_RULE(task))
  }

  // ★ 用户裁定：任务之间上下文不共享，但**要知道自己手上还有什么**。
  if (busyTasks.length > 0) {
    lines.push('', '## Other work you have in flight right now', BUSY_HINT)
    for (const t of busyTasks.slice(0, BUSY_LIMIT)) {
      lines.push(`- ${t.id}「${oneLine(t.subject, 60)}」（${t.status}）`)
    }
    if (busyTasks.length > BUSY_LIMIT) lines.push(`- …还有 ${busyTasks.length - BUSY_LIMIT} 条`)
    lines.push('', 'You do not see their conversations, only this list. Ask the user if you need what is in them.')
  }

  return lines.join('\n')
}

const BUSY_LIMIT = 5

const DEFAULT_BOT_RULE =
  'You are the default Bot: when the user addresses the team without naming anyone, you answer.'

const BUSY_HINT =
  'These are separate tasks, each with its own conversation that you cannot read from here. '
  + 'Use this list only to stay aware of what you owe the user.'

const TASK_SESSION_RULE = (task) => [
  `# This conversation`,
  `This session carries task ${task.id}「${task.subject}」.`,
  'Finish it, report with team_update, then end your turn. Your result goes back to the user automatically.',
].join('\n')

const oneLine = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
```

注册（在 `apply` 里）：

```js
ctx.effect(() => {
  const off = ctx.systemPrompt.section({
    name: IDENTITY_SECTION,
    order: IDENTITY_ORDER,
    interpolate: false,
    text: (context) => identityOfSession(context?.agent?.id),
  })
  return () => off?.()
}, 'agent-team: bot identity')

/**
 * 会话 → 身份文本。拿不到（不认识的会话）返回空字符串 —— 宁可不说话，也不要编一个身份。
 */
function identityOfSession(sessionId) {
  const owner = registry.whoOwns(sessionId, { isActiveTask })
  if (owner === undefined) return ''
  const bot = botOf(owner.botId)
  if (bot === undefined) return ''
  const task = owner.kind === 'task' ? taskOf(owner.taskId) : foregroundTaskOf(owner.botId)
  const busy = activeTasksOf(owner.botId).filter((t) => t.id !== task?.id)
  return identityFor({ bot, task, busyTasks: busy, isDefault: bot.isDefault === true })
}
```

**`interpolate: false` 是必须的**：身份文本里可能有 `${...}` 形状的用户输入（人名、任务标题），
交给插值会炸。DS-BOT 也是这么写的（`prompt.js:91,97`）。

### 3.4 并发闸门（替换 `ownedOpenTask`）

现在的代码（`scheduler.js:330-358`）：

```js
// ④ `ownedOpenTask`：手上还有没结束的活 → 不领新
const owned = ownedOpenTask(team, agentId)
if (owned !== undefined) { /* busy 或冷恢复 */ }
else { task = pickTask(team, agentId) }
```

改成：

```js
// ④ 并发闸门（Bot 维度，不再是"一个成员一条活"）
//
// 冷恢复仍然只针对 claimed 且没被本进程观察过的孤儿 —— 这部分逻辑原样保留，
// 只是从"占住整个 bot"变成"占住一条任务"。
const active = activeTasksOfBot(team, botId)            // 含 claimed / in_progress
const orphan = findOrphan(active, (t) => isParked(teamId, botId, t.id, t.attemptId))
//                                                                 ▲     ▲        ▲
//                                        ★ 四个参数，一个都不能少（评审 H-1）
if (orphan !== undefined) {
  task = orphan                                        // 冷恢复这一条，不影响别的
} else {
  if (active.length >= maxConcurrentTasksOf(bot)) {
    return result(DISPATCH_REASON.BUSY, {
      blockedBy: 'concurrency-limit',
      active: active.length,
      limit: maxConcurrentTasksOf(bot),
    })
  }
  task = pickTask(team, botId)                         // 挑这个 Bot 名下最该干的那条
}
```

> **★ 位置参数是这份设计里最危险的一行（评审 H-1）**
>
> 第一版写的是 `isParked(teamId, t.id, t.attemptId)` —— 只有三个参数。按四参数签名展开，
> `botId = t.id`（任务 id 落在 Bot 位上），`attemptId = undefined` →
> `parkedKey` 拼出 `team\0k_x\0att_y\0undefined`，**永远命不中** `park` 写的键 →
> 每条 `claimed` 都被判成孤儿 → **每次 kick 都重复投递一次**。
>
> `scheduler.js:786-787` 的现有注释已经警告过同一件事（"位置写错时只会得到一个说不清原因的
> `agent-unknown`"），而我在新代码里又犯了一次。
>
> **更稳的写法**（建议采用）：把 `isParked` 改成收对象，位置错误从"静默出错"变成"读不到字段"：
>
> ```js
> const isParked = ({ teamId, botId, taskId, attemptId }) =>
>   store.parked.has(parkedKey({ teamId, botId, taskId, attemptId }))
> ```

**`maxConcurrentTasksOf`**：

```js
const DEFAULT_MAX_CONCURRENT = 4
const HARD_CAP = 16

function maxConcurrentTasksOf(bot) {
  const wanted = bot?.maxConcurrentTasks
  if (!Number.isInteger(wanted) || wanted < 1) return DEFAULT_MAX_CONCURRENT
  return Math.min(wanted, HARD_CAP)
}
```

**HARD_CAP 为 16 的理由**：4 个 Bot × 16 = 64 条并发会话，这是宿主能扛、用户能看懂的量级。
不设上限的话，一次误配置会把宿主的会话表撑爆。

**`activeTasksOfBot` 只数它自己的**（边界见附录 D.3）：

```js
const ACTIVE = new Set(['claimed', 'in_progress'])

// team 是锁内读到的那份名册（任务已按 botId 索引）
function activeTasksOfBot(team, botId) {
  return Object.values(team.tasks ?? {}).filter(
    (t) => t.botId === botId && ACTIVE.has(t.status),
  )
}
```

> **★ 一个已经存在的陷阱：`OPEN_TASK_STATUS` 有四种不同定义**
>
> 实测（2026-12-02）：
>
> | 文件 | 定义 | 语义 |
> |---|---|---|
> | `lib/tasks.js:161` | `['claimed', 'in_progress']` | **占名额**（已建会话） |
> | `lib/group.js:342` | `['pending','claimed','in_progress']` | 未完成 |
> | `lib/tools/lead.js:134` | `['pending','claimed','in_progress']` | 未完成 |
> | `lib/tools/member.js:108` | `['pending','claimed','in_progress']` | 未完成 |
>
> `tasks.js` 那份是**刻意**不含 `pending` 的（注释原话："开放（未结束、还没到终态）"，
> 但它实际用于 `ownedOpenTask` 的"手上有没有活"）。
>
> **本期的写法**：并发计数用 `['claimed','in_progress']`（与 `tasks.js` 一致，因为 `pending` 没建会话）；
> 而"这个人还有没有活"仍用含 `pending` 的三态。
> **两个问题、两个集合，不要合并成一个常量**——合并会让其中一方语义错掉。

**`findOrphan` 的正确写法**（这里最容易写错）：

```js
/**
 * 找"漏派"的那一条。判据是**令牌**不是时间：
 * 本进程派过的每一代都在 parked 里留一笔，所以"这一代没记号"= 从没见过 = 死在落盘与投递之间。
 *
 * @returns {object|undefined}
 */
function findOrphan(active, isParked) {
  return active.find((t) =>
    t.status === 'claimed'                    // 只有 claimed 可能是孤儿
    && typeof t.attemptId === 'string'        // 没有令牌的 claimed 不可恢复
    && t.attemptId !== ''
    && !isParked(t.id, t.attemptId))          // 本进程没见过这一代
}
```

**为什么 `in_progress` 不参与孤儿判定**：`in_progress` 说明投递已成立、活正在跑。
把它当孤儿"恢复"会给同一条活反复开新代、再投一遍（现有代码 `scheduler.js:341-348` 已经这么判了，
这里只是换维度，判据不变）。

### 3.4b 接入点：改哪几行（**实测 5 处**）

现有 `claimTicket(rt, teamId, agentId, isParked, byAgentId)` 的签名要动。已核对的行号：

| 位置 | 现在 | 改成 |
|---|---|---|
| `:190` | `parkedKey(teamId, agentId, attemptId)` | `parkedKey(teamId, botId, taskId, attemptId)` |
| `:308` | `claimTicket(rt, teamId, agentId, isParked, byAgentId)` | 形参 `agentId` → `botId`（语义变了，**名字也要改**） |
| `:606` | `store.parked.set(parkedKey(teamId, agentId, attemptId), true)` | 加 `taskId` |
| `:819` | `isParked = (team, agent, attemptId) => …` | `(team, bot, task, attemptId)` |
| `:836` | `claimTicket(rt, teamId, agentId, isParked, byAgentId)` | 同上（调用点） |

**这五处必须同时改**（附录 D.5 陷阱 2 的同理）。漏一处不会编译报错（JS），
而是运行时报 `undefined is not a function`，且**只在并发第二条任务时才触发**——
普通测试很容易漏过去。所以 T3.3 的验收用例必须造"两条并行"的场景。

> 附：`parkedKey` 在**测试**里还有引用，改签名时 `test/scheduler-parked.test.mjs`
> 与 `test/scheduler-concurrency.test.mjs` 要一起改。

### 3.4d `ownedOpenTask` 的处置（不要直接删）

现有实现（`lib/tasks.js`）：

```js
export function ownedOpenTask(team, agentId) {
  if (!isAgentId(agentId)) return undefined
  const open = taskList(team)
    .filter((item) => item.assignee === agentId && OPEN_TASK_STATUS.includes(item.status))
    .sort(compareTaskAge)
  return open[0]                                   // ← 只回**最老的一条**
}
```

它当初的作用是"手上还有活就别领新的"。并发之后这个语义不再成立，但**它仍在被两处依赖**：

| 依赖点 | 现在用它干什么 | 改造后 |
|---|---|---|
| `scheduler.js:338` 的派单闸门 | 判断"这个成员有没有开放任务" | 换成 `activeTasksOfBot` + 计数 |
| 面板/快照的状态派生 | 判断"这个人现在在不在干活" | 换成 `activeTasksOfBot(...).length > 0` |

**处置：保留函数，改语义为"第一个"而不是"唯一一个"**，并新增复数版：

```js
// lib/tasks.js 新增（不动现有导出，避免破坏 1051 个测试里的引用）
export function openTasksOf(team, botId) {
  if (!isAgentId(botId)) return []
  return taskList(team)
    .filter((item) => item.botId === botId && OPEN_TASK_STATUS.includes(item.status))
    .sort(compareTaskAge)                          // 仍然是"最老的优先"
}
```

**为什么不直接删 `ownedOpenTask`**：它被现有测试直接引用（`test/tasks.test.mjs` 等）。
本期的纪律是**增量改造**，不顺手清理——清理放到迁移那一期，那时才有余力验证。

**`pickTask` 也要跟着改**：现在它按"指名的先给、无主的第一个"挑。
并发后要在**同一 Bot 的开放任务**里挑，且要尊重"最老优先"，否则新任务会插队。

### 3.4e 名额什么时候释放

| 事件 | 释放？ | 为什么 |
|---|---|---|
| 任务 `completed` / `failed` / `cancelled` | ✅ | 终态不占名额 |
| 投递失败回滚到 `pending` | ✅ | 会话没建成功，不该占 |
| 任务改派给另一个 Bot | ✅（原 Bot） | 见附录 D.3 |
| 进程崩溃 | ✅（重启后） | 重启后按 `claimed` + 孤儿判据重新算 |
| **会话已不在**（`reason === 'absent'`） | ✅（并判 `failed`） | 见下方 H-4 |

### 3.4f 并发只改 `claimTicket` 是不够的（评审 H-2）

我第一版以为并发闸门只在 `claimTicket` 一处。核实后**至少还有两处**：

| 位置 | 现有代码 | 并发下会怎样 | 改法 |
|---|---|---|---|
| `group.js:1417-1419` | `if (held.length > 0) { cancelled = { reason:'busy' } }` | 第 1 条任务的 work 一占上，第 2 条**永远补不上** | 改成 `held.length >= limit`，且按 task 判"是不是同一条的" |
| `group.js:1363-1367`（模块注释） | 「一次闲置边**最多**补一条 work……**不要**写成循环」 | 空闲时只补一条，第 2、3 条永远排不上 | 改成"补到名额满为止"，但**必须**保留"不要在一次事件里开出一串"的防护——用 `while` + 名额上限，而不是无界循环 |

**为什么原注释要求"不要写成循环"**：单任务模型下，一次事件开一串活毫无意义（成员只能跑一轮）。
并发模型下这条前提变了，但**防护不能丢**——否则一次闲置边可能开出 16 条。
正确的写法是"**循环到名额满**"，名额本身是上界。

```js
// group.js onMemberIdle 的判忙，改后
const held = open.filter((work) => work.to === botId && workHolds(fresh, work))
const limit = maxConcurrentTasksOf(botOf(teamId, botId))
if (held.length >= limit) {
  cancelled = { reason: 'busy', detail: `名下已满 ${held.length}/${limit}` }
  return
}

// 补单：循环补到名额满，名额即上界
let filled = 0
while (held.length + filled < limit) {
  const target = pickQueuedFor(fresh, botId, { exclude: [/* 已选的 */] })
  if (target === null) break
  /* 建 work …… */
  filled += 1
}
```

### 3.5 停驻记号改三元组

```js
// 现在
export function parkedKey(teamId, agentId, attemptId) {
  return `${teamId}\u0000${agentId}\u0000${attemptId}`
}

// 改成
export function parkedKey(teamId, botId, taskId, attemptId) {
  return `${teamId}\u0000${botId}\u0000${taskId}\u0000${attemptId}`
}
```

**为什么必须加 `taskId`**：同一 Bot 两条任务并行，任务 A 的停驻会把任务 B 误判成停驻，
于是 B 永远不派 —— 而且没有任何报错。这是"并发"引入的**新**风险，不是老 bug。

### 3.6 @ 派发（谁是默认 Bot）

```js
// lib/bot/route.js

/**
 * 一句话该给谁。
 *
 * 规则与群聊的 admin-first 同判据，但落点是** Bot 的主对话任务**：
 *   @ 了谁 → 谁
 *   没 @   → 当前正在对话的那个 Bot
 *   都没有 → 默认 Bot
 *
 * @returns {object[]} 目标 Bot 列表（不会为空，除非一个 Bot 都没有）
 */
export function routeMessage({ text, bots, currentBotId, mentions }) {
  if (mentions.length > 0) return mentions.map((m) => m.bot).filter(Boolean)
  const current = bots.find((b) => b.id === currentBotId)
  if (current !== undefined) return [current]
  const dflt = bots.find((b) => b.isDefault === true)
  return dflt !== undefined ? [dflt] : bots.slice(0, 1)
}
```

**零回声**（沿用 `group.js` 既有规则）：Bot 自己说的话里出现 `@Name` **不**触发新的派发。
只有用户发言才走 `routeMessage`。

---

## 4. 状态机与并发

### 4.1 一个 Bot 的所有任务

```
                 pending
                    │ 派单（并发闸门放行）
                    ▼
                 claimed ──投递失败──▶ pending（回滚，attempt -1）
                    │ 投递成功
                    ▼
               in_progress
                    │
        ┌───────────┼───────────┐
        ▼           ▼           ▼
    completed     failed    cancelled
```

### 4.2 并发计数口径

**算进并发的是**：`claimed` + `in_progress`。
**不算**：`pending`（排队中，还没占会话）、`completed` / `failed` / `cancelled`。

**为什么 `claimed` 要算**：它已经占了一条会话（派单时建好了），只是还没确认投递。
不算的话，派单失败回滚之前可以无限建会话。

---

## 5. UI：并发配置

用户裁定"需要在前端增加配置的功能"。落点：

### 5.1 Bot 编辑器的"基本信息"分区

```
并发任务上限   [ 4 ]  （1–16）
              同时最多跑几个任务。超出的会排队，队列里的任务进来时你可以在任务列表看到。
```

- 输入框 + 上下限校验；超出范围时**就地标红**，不静默夹紧（夹紧会让用户以为设置生效了）。
- **默认 4**，与后端 `DEFAULT_MAX_CONCURRENT` 同一个常量（前端不硬编码，从快照读 `limits`）。

### 5.2 Bot 卡片上的并发指示

```
Bob  工作中          ⏳ 3/4   ← 3 条在跑，上限 4
```

满了显示 `4/4 · 排队 2`，并用 warn 色 —— 这解释了"为什么我派了活没动"。

### 5.3 快照新增字段

```jsonc
{
  "bots": [{
    "id": "b_7f3a", "name": "lead", "maxConcurrentTasks": 4,
    "activeTasks": 2, "queuedTasks": 1,      // 派生，客户端不算
    "foregroundTaskId": "k_a1c2"
  }],
  "limits": { "maxConcurrentPerBot": { "default": 4, "min": 1, "max": 16 } }
}
```

`limits` 由服务端给，这样"默认值改了"只需要改一处。

---

## 5A. 前端设计（这一期必须一起改）

> 原型：[2026-12-02-agent-team-bot-first-prototype.html](../prototypes/2026-12-02-agent-team-bot-first-prototype.html)
> 上一版原型（fusion）是"名册/配置"视角，这一版是"**和 Bot 相处**"视角。
> 两者不冲突：fusion 的配置页保留，Bot 的运行态换成本节。

### 5A.1 为什么前端必须改，不能只改后端

旧前端的**信息架构**就是错的：它把"成员"当成"一条会话"来展示（一个成员一张卡、一个会话 id、一个状态灯）。
Bot 一变多任务，旧布局没有地方放"N 条并行任务"，硬塞会让用户以为"这个 Bot 卡住了"。

三个必须重做的地方：

| 位置 | 旧 | 新 | 为什么 |
|---|---|---|---|
| 侧栏 | 一个「Agent 团队」面板入口 | **先列 Bot**（每个带形象 + `2/4 在跑` + 排队数），下面是视图入口 | 你打开的是 Bot，不是面板 |
| 主区 | 成员卡 + 任务表 | **Bot 头卡**（形象/角色/并发条）+ **它的 N 条任务** | 一屏回答"它现在在忙什么" |
| 并发 | 无 | 头卡进度条 + 侧栏 `N/M` + 满的时候 `满` 标记 | 解释"为什么我派了活没动" |

### 5A.2 侧栏结构（已实现于原型）

```
我的 Bots                      [+]
 ● L  lead   队长 [默认]        1/4 在跑
 ● B  Bob    后端              2/4 在跑 · 📱
 ● C  Carol  测试              排队 1
 ● R  Reviewer 代码审查         空闲
─────────────────────────────
视图
 ▸ 概览     ▸ 任务     ▸ 群聊
─────────────────────────────
默认 Bot：lead
不 @ 任何人时由它回话
```

**关键读数**：每个 Bot 行同时给出「在跑 / 上限」和「排队数」，这两个数字来自快照的 `activeTasks` / `queuedTasks`（§5.3），**客户端不自己算**。

### 5A.3 主区：Bot 头卡

```
┌──────────────────────────────────────────────────────────────┐
│  (L)  lead  队长  [默认 Bot]              ▓▓░░  1/4 在跑       │
│       你是 lead，用户的常驻助手……          已绑定 wechat · 文件传输助手 │
└──────────────────────────────────────────────────────────────┘
```

并发条在满额时变 warn 色并附一个 `排队 N` 徽标 —— 这是**唯一**解释"派了没动"的地方。

### 5A.4 任务行（一个 Bot 多条）

```
拆出 token 校验模块                        [执行中] [停止]
k_b1  会话 session-bob-t1 · 已跑 3 步

更新文档示例                              [排队中]
k_b3  尚未分配会话（排队）
```

**`尚未分配会话` 是刻意的**：排队中的任务**没有**会话（我们只在派单时才建），
显示出来能证明"排队不占资源"，而不是让用户以为它只是慢。

### 5A.5 群聊与 @ 补全（已实现于原型）

- 输入 `@` 弹出 Bot 列表，**带每个 Bot 的并发读数**（`2/4`），你点名前就知道它忙不忙。
- 弹层底部固定一句「不 @ 任何人时，由默认 Bot 回话」。
- 消息里的 `@Name` 高亮。

### 5A.6 设置抽屉：并发上限（用户裁定要的配置）

```
并发任务上限  [ 4 ]
              同时最多跑几个任务（1–16）。超出的会排队，任务列表里看得见。
```

**校验策略：超范围标红，不静默夹紧**。

```js
const bad = !Number.isInteger(n) || n < limits.min || n > limits.max
field.classList.toggle('bad', bad)
hint.textContent = bad
  ? `请填 ${limits.min}–${limits.max} 之间的整数（现在是 ${input.value || '空'}）。`
  : DEFAULT_HINT
```

**为什么不夹紧**：夹紧（把 99 悄悄改成 16）会让用户以为"我设成 99 了、它生效了"。
标红 + 说清边界，才是如实。

---

## 5B. 数字人与宠物（预留，单独一期）

> 用户："后续会给 bot 绑定对应的数字人或者宠物。"

这一期**不做**接入，但**必须把位置留好**，否则后面要改所有布局。

### 5B.1 已经留好的三件事

| # | 留好的 | 落点 |
|---|---|---|
| 1 | **唯一的渲染入口** `face(bot, size, state)` | 全站所有出现 Bot 的地方都调它 |
| 2 | **尺寸令牌** `--avatar-xs` (20) / `sm` (26) / `md` (40) / `lg` (64) / `xl` (96) | 布局不写死像素 |
| 3 | **数据字段** `bot.face = { kind, src }` | 加类型不改模型结构 |

### 5B.1b `face()` 的完整契约（照这个实现，不要各写各的）

```js
/**
 * Bot 形象的**唯一**渲染入口。
 *
 * @param {object} bot   Bot 记录，用到的字段：id, name, face{kind,src,frames}
 * @param {'xs'|'sm'|'md'|'lg'|'xl'} size
 * @param {'idle'|'speaking'|'working'|'queued'|'error'} [state]  缺省 'idle'
 * @returns {HTMLElement}
 */
function face(bot, size = 'sm', state = 'idle') {
  const n = el('span', `face ${size} face--${state}`)
  n.style.setProperty('--h', hueOf(bot.id))        // 同一个 Bot 永远同一个色相
  n.setAttribute('role', 'img')
  n.setAttribute('aria-label', bot.name)

  const kind = bot.face?.kind ?? 'initial'
  switch (kind) {
    case 'image':
      n.appendChild(img(bot.face.src, bot.name))
      break
    case 'frames':                                  // 2D 立绘 + 状态帧
      n.dataset.state = state
      n.style.setProperty('--img-idle', `url(${bot.face.frames.idle})`)
      n.style.setProperty('--img-working', `url(${bot.face.frames.working})`)
      break
    case 'initial':
    default:
      n.textContent = (bot.name || '?')[0].toUpperCase()
  }
  return n
}
```

**三条硬约束**（写进测试，违反就是 bug）：

1. **只此一处**：全站不允许出现 `bot.name[0]` 直接画头像的写法。
2. **色相稳定**：`hueOf(bot.id)` 决定颜色，改名字不换色。
3. **`prefers-reduced-motion` 时不动画**。

### 5B.1c 状态从哪来（不用新数据）

| 形象状态 | 判据（数据已有） |
|---|---|
| `working` | `activeTasksOf(botId)` 里至少一条 `in_progress` |
| `queued` | 有 `pending` 但没有 `in_progress` |
| `speaking` | 该 Bot 的会话正在 `turn/*` 中（有活体会话状态可读） |
| `error` | 最近一条任务 `failed` |
| `idle` | 以上都不满足 |

### 5B.2 接入时要做的四件事（写在这里，免得将来重想）

1. **选型**：2D 立绘（图片 + 3 帧状态）/ Live2D / 3D（glTF + `<model-viewer>`）。
2. **状态映射**：`idle` / `speaking` / `working` / `queued` / `error` → 各自的动画。
   这些状态我们已经有了（`activity` + `activeTasks`），不需要新数据。
3. **性能约束**：侧栏每个 Bot 都挂 3D 会吃 GPU。
   **规则：列表用静态图（`sm`/`xs`），只有 Bot 详情页的 `lg`/`xl` 用重资源。**
4. **无障碍**：跟随 `prefers-reduced-motion`，动效关掉；`alt` 用 Bot 名。

### 5B.3 建议顺序（成本从低到高）

| 步 | 做什么 | 成本 | 效果 |
|---|---|---|---|
| 1 | 静态立绘（图片）+ 在线/离线两态 | 半天 | 已经明显比首字母好 |
| 2 | 加 `speaking` / `working` 帧（CSS 切换） | 1 天 | 能看出"它在不在干活" |
| 3 | Live2D（口型/眨眼） | 1 周 | 需要模型与驱动 |
| 4 | 3D 数字人 | 2 周+ | 需要建模与性能预算 |

**建议 MVP 只做第 1–2 步**：成本低、收益最直接，而且把 `face()` 的接口验证了。

---

## 6. 迁移（老数据）

现有 `teams/*.json` 的 `agents` → `bots/`。

```js
// lib/bot/migrate.js

export function planMigration(team) {
  /** @type {{ bots: object[], tasks: object[] }} */
  const out = { bots: [], tasks: [] }
  for (const [agentId, record] of Object.entries(team?.agents ?? {})) {
    if (record?.status === 'removed') continue
    const botId = toBotId(agentId)                     // a_x -> b_x（保持可读的对应关系）
    out.bots.push({
      schemaVersion: 1,
      id: botId,
      name: record.name,
      role: record.role ?? '',
      persona: record.persona ?? '',
      instructions: '',
      capabilities: [...(record.capabilities ?? [])],
      denyTools: [...(record.denyTools ?? [])],
      skills: [...(record.skills ?? [])],
      model: record.model ?? null,
      reasoningEffort: record.reasoningEffort ?? null,
      maxConcurrentTasks: 4,
      isDefault: record.isLead === true,               // Lead 变成默认 Bot
      foregroundSessionId: record.sessionId ?? null,   // 原来的会话变前台
      im: null,
      createdAt: record.createdAt ?? team.createdAt,
    })
  }
  for (const [taskId, task] of Object.entries(team?.tasks ?? {})) {
    out.tasks.push({
      schemaVersion: 1,
      id: taskId,
      teamId: team.id,
      botId: toBotId(task.assignee),
      sessionId: null,                                  // 老任务没有自己的会话，下次派单建
      kind: 'task',
      subject: task.subject,
      description: task.description ?? '',
      dispatchedBy: toBotId(task.dispatchedBy),
      parentTaskId: task.parentTaskId ?? null,
      dependencies: [...(task.dependencies ?? [])],
      status: task.status,
      attempt: task.attempt ?? 0,
      attemptId: task.attemptId ?? null,
      result: task.result ?? null,
      failure: task.failure ?? null,
      segments: [],
      createdAt: task.createdAt, updatedAt: task.updatedAt,
    })
  }
  return out
}
```

**迁移纪律**：

1. **一次性、带备份**：写 `bots/` 之前把整个 `agent-team/` 目录复制成 `agent-team.backup-<ts>/`。
2. **幂等**：`bots/` 已存在且有文件 → 跳过，不覆盖。
3. **不删老数据**：`teams/*.json` 原样保留（只读）。回滚 = 删掉 `bots/`。
4. **迁移失败不阻断启动**：只 `warn`，插件照常以"没有 Bot"开局并提示用户。

**★ 五点必须补的（评审 H-5 / M-1）**：

1. **在途任务一律重置**：老任务的 `claimed` / `in_progress` 全部改回 `pending` 并清 `attemptId`。
   老任务**没有自己的会话**（`sessionId: null`），留在途只会变成"占着名额的死任务"。
   迁移报告里明写"你之前的 N 条在途任务已重置为待派"。

   ```js
   const ACTIVE = new Set(['claimed', 'in_progress'])
   status: ACTIVE.has(task.status) ? 'pending' : task.status,
   attemptId: ACTIVE.has(task.status) ? null : (task.attemptId ?? null),
   ```

2. **`assignee` 可能为 `null`**（`state/team.js:542`）：`botId: task.assignee === null ? null : toBotId(task.assignee)`，
   并且 `activeTasksOfBot` / `ownerOf` 要容忍 `botId === null`（无主任务不算任何 Bot 的名额）。

3. **先定唯一真相源**：迁移后 `teams/*.json` 的 `agents` **只读保留**，`bots/` 与 `tasks/` 是唯一可写真相。
   `readTeam` 仍被 5 个模块用（`scheduler` / `snapshot` / `lead` / `member` / `web-routes`），
   **本期不删它们**，但明确：**名册的 `agents[*].sessionId` 不再被当作身份判据**（降级为"团队里有谁"）。

4. **前台会话二选一**：老 `agents[*].sessionId` 既是"这个成员的会话"也是"在途任务正在用的会话"。
   迁移规则：**只有该成员名下有在途任务时，这条会话才归前台**；否则它同时是任务会话，
   迁移时把任务重置为该 `sessionId` 的**唯一**所有者，避免一条会话挂两个身份。

5. **`Bot 属于哪个团队`要有定义**（评审 M-1）：`bots/<botId>.json` 加 `teamIds: string[]`，
   与 `teams/<teamId>.json` 的 `agents` 键互相校验；**权威在 `teams/`**（删除团队不影响 Bot 本身）。
   `activeTasksOfBot` 用 `tasks/by-bot/<botId>/` 索引目录，不扫全量（评审 M-2）。

---

## 7. 失败分类（新增）

| 情况 | 结果 | 用户可见 |
|---|---|---|
| 并发满了 | `busy / concurrency-limit` | Bot 卡上 `4/4 · 排队 2` |
| 任务会话建不出来 | 任务回 `pending`，`attempt -1` | 任务行标"派发失败：<原因>" |
| 身份段算不出来（不认识会话） | 返回空字符串 | 无（不该发生；有就说明反查表没建好） |
| Bot 找不到（已删） | `bot-not-found` | 会话里提示"这个 Bot 已被删除" |

---

## 8. MVP 分期（一步步做扎实）

> **★ 分期被两份评审重排过（见 [架构评审采纳记录](../reviews/2026-12-02-architecture-review-disposition.md)）**
>
> 第一版的分期有个隐藏矛盾（评审 IB-3）：**MVP-1 只加 `bots/`、把 `tasks/` 留到 MVP-2**，
> 但 `registry.index({bots, tasks})` 两个都要 —— MVP-1 结束时 `tasks` 无从而来，
> 身份恒为 `''`，而计划又承诺"每期插件仍可运行"。**这个承诺在当时不成立。**
>
> 还有：**迁移不能放最后**。老数据还在 `teams/*.json` 时，`bots/` 是空目录，
> 插件一启动就"没有 Bot"，用户看到的是团队消失了。

### 重排后的分期

| 期 | 内容 | 为什么这个顺序 |
|---|---|---|
| **M0** | 数据模型 + 迁移（`bots/` + `tasks/` + `teams/` 一起落，含老数据迁移） | 三份存储是**一个原子变更**，拆开必然出现"身份算不出来"的中间态 |
| **M1** | `address` + `registry` + `identity`（身份每轮现算） | 有数据才谈得上身份；这是后面一切的地基 |
| **M2** | `spawn`（一条任务一条会话）+ 结算回报前台 + 回执不过期 | 并发成立的技术前提，已在真宿主验证 |
| **M3** | 并发闸门（`claimTicket` + `onMemberIdle` 同时改）+ 停驻 key | 两处必须同批，只改一处会"永远补不上" |
| **M4** | @ 派发 + 零回声 | 依赖身份（M1）与任务（M2），但彼此独立 |
| **M5** | 面板 | 最后做，因为它读的快照字段在 M1–M3 才稳定 |

**M0 为什么是"数据模型 + 迁移"合在一起**：迁移的本质是"把老名册读成 Bot 与任务"。
先有目标模型，才谈得上怎么迁；先迁，才谈得上插件启动后还看得到团队。**两者拆开必有中间态。**

### M0：数据模型与迁移（**≈2 天**）

| 步骤 | 产出 | 验收 |
|---|---|---|
| 0.1 | `lib/bot/store.js`：`bots/<botId>.json` 读写 + 形状校验 + 只读拒写 | 往返、坏 JSON 跳过、只读窗口拒绝 |
| 0.2 | `lib/bot/tasks.js`：`tasks/<taskId>.json` + `tasks/by-bot/<botId>/` 索引目录 | 按 Bot 列任务 O(1)，不扫全量 |
| 0.3 | `bots/<botId>.json` 加 `teamIds`；`teams/*.json` 加 `botIds` | 归属双向可查（评审 M-1） |
| 0.4 | `planMigration` + 备份 + 幂等执行 | 在途任务重置为 `pending`；`assignee:null` 不产 `b_null` |
| 0.5 | 启动时：`bots/` 空且有老数据 → 自动迁移一次 | 老用户升级后**看得到团队** |

### M1：身份（**≈1.5 天**）

| 步骤 | 产出 | 验收 |
|---|---|---|
| 1.1 | `lib/bot/address.js` | `foreground:` / `task:` 往返 |
| 1.2 | `lib/bot/registry.js`：`ownerOf`（带 `teamId`/`isLead`）+ `deliveryTargetOf` | **已结算任务：`ownerOf` 照答、`deliveryTargetOf` 为 undefined** |
| 1.3 | `lib/bot/identity.js` + section 注册（复用现有 `IDENTITY_SECTION`，order 10100） | 身份含 persona / 在忙摘要 / 任务说明；**不重复 persona**（评审 IH-7） |
| 1.4 | `identityOfSession` 的 id 兜底解析（`agents.create` 窗口） | 建会话后**第一轮**就有身份（探针 S4 已验证可行） |
| 1.5 | `rt.locate` 内部分叉：从 `ownerOf` 转旧形状 | `lead.js` / `member.js` 一行不改 |

### M2：任务 = 会话（**≈2 天**）

| 步骤 | 产出 | 验收 |
|---|---|---|
| 2.1 | `lib/bot/spawn.js`：`spawnTaskSession`，会话 id 带任务号 | 两条任务两个会话（真宿主） |
| 2.2 | ~~`compose` 从 `materialize` 抽出复用~~ → **改为给 `materialize` 加 `forceNew` / `sessionId` 两个可选参数**（不传时行为逐字不变） | 人格/能力/工具面行为不变 |
| 2.3 | 结算回报到 `deliveryTargetOf({kind:'foreground'})` | 前台搬家后仍投得对 |
| 2.4 | `lib/bot/mail.js`：`isCurrentDelivery` + 溯源头 | 换代/已结算的回执不投 |

### M3：并发（**≈1.5 天**）

| 步骤 | 产出 | 验收 |
|---|---|---|
| 3.1 | `maxConcurrentTasksOf`（缺省 4，上限 16） | 非法值回落 |
| 3.2 | `claimTicket` 换闸门 + **`onMemberIdle` 同批改** | 上限 2 → 一次补 2 条，不是 1 条也不是 3 条 |
| 3.3 | 停驻 key 四元组（**五处 + 删 `store.parking`**） | 两任务并行互不误挡 |
| 3.4 | 快照 `foregroundActivity` / `busyCount` / `queuedCount` | 客户端不自己算 |

### M4：@ 派发（**≈1 天**）

| 步骤 | 产出 | 验收 |
|---|---|---|
| 4.1 | `routeMessage` | @ 谁给谁；**`@没这个人` 要报错，不能静默丢**（评审提醒） |
| 4.2 | 零回声 | Bot 发言里的 `@` 不派发 |

### M5：面板（**≈2.5 天**）

侧栏先列 Bot（带 `N/M` 与在跑摘要）、Bot 头卡、任务列表、并发配置（1–16 标红不夹紧）、
`@` 补全、无依赖用网格。

---

### 旧分期（**已废弃，留作对照**）

原来按"加一个模块"排：MVP-1 身份 → MVP-2 任务 → … → MVP-6 迁移。
问题：MVP-1 单独跑不起来（缺 `tasks`），迁移放到最后会让老用户"丢了团队"。
**保留这段只为说明为什么重排**，不要按它执行。

---

## 9. 每期都要跑的验收

```bash
node --test test/*.test.mjs
node scripts/run-e2e.mjs          # t00–t08 现状 + 新增
node ../../scripts/check-installable.mjs
node scripts/build-client.mjs --check
```

**MVP-2 必须有真宿主 e2e**：`test/e2e-bot-tasks.mjs`
- 建 Bot → 派 2 条任务 → 两条同时 `running`
- 两条任务的 `sessionId` 互不相同、且都不是前台会话
- 先完成的那条，结果出现在 Bot 前台会话里
- 已结算任务的会话**不再**接收消息（I-3）

---

## 10. 与旧实现的废弃清单

| 文件 | 处置 |
|---|---|
| `lib/session/claim.js`（219 行） | **删除**（认领语义被 Bot 实体取代） |
| `lib/session/assemble-hook.js`（76 行） | **改写**为 `lib/bot/identity.js` 的 section 注册（保留"每轮兜底装工具"的部分） |
| `test/session-claim.test.mjs` 等 848 行 | 删除，替换为 `lib/bot/*` 的新测试 |
| `lib/scheduler.js` 的 `ownedOpenTask` 调用 | 换成并发闸门 |
| `lib/state/team.js` 的 `agents[*].sessionId` | 保留字段但不作为身份判据（降级为"团队里有哪些 Bot"） |

**不删**：任务状态机、依赖与环检测、单写者锁、快照与路由骨架、`mentions.js`、群聊零回声。

## 附录 A · 整体架构

### A.1 分层

```
┌─────────────────────────────────────────────────────────────────────────┐
│ DSH 宿主                                                                 │
│  agents.create({setup})   systemPrompt.section()   tools.register()      │
│  ctx.get('connection')    agent/status 事件         turn/* 事件           │
└───────────────▲──────────────────▲──────────────────────▲───────────────┘
                │                  │                      │
┌───────────────┴──────────────────┴──────────────────────┴───────────────┐
│ 装配层 index.js（1352 行）                                                 │
│  rt 对象：把宿主服务收成一份纯依赖，所有模块只认 rt                          │
└───────────────▲──────────────────────────────────────────────────────────┘
                │
   ┌────────────┴───────────┬──────────────────┬──────────────────┐
┌──┴──────────┐   ┌─────────┴────────┐  ┌──────┴───────┐  ┌───────┴──────┐
│ 身份层       │   │ 调度层            │  │ 存储层        │  │ 界面层        │
│ bot/        │   │ scheduler.js     │  │ state/*.js   │  │ client/*     │
│  identity   │   │  tasks.js        │  │  bots/       │  │  index       │
│  address    │   │  delivery.js     │  │  tasks/      │  │  data        │
│  registry   │   │  members/*       │  │  teams/      │  │  panel       │
│  store      │   │  group.js        │  │  work.sqlite │  │  face()      │
└─────────────┘   └──────────────────┘  └──────────────┘  └──────────────┘
       ▲                  ▲                     ▲                 ▲
   ┌───┴──────────────────┴─────────────────────┴─────────────────┴───┐
   │ 工具面 tools/  lead.js（5 个）  member.js（3 个）                   │
   │ HTTP 面 web-routes.js（11 个 op）                                  │
   └───────────────────────────────────────────────────────────────────┘
```

### A.2 模块职责与依赖方向

**依赖只能向下**：`client → web-routes → snapshot → state → 文件系统`，
`tools → scheduler/tasks/delivery`，`bot → state`。

| 模块 | 现状行数 | 职责 | 本期改动 |
|---|---|---|---|
| `index.js` | 1375 | 装配 `rt`、挂钩子、串模块 | 加 identity section |
| `lib/bot/` | **新增** | Bot 实体、身份、地址、反查 | 全部新增 |
| `lib/scheduler.js` | 1341 | 选任务、派单、停驻 | 并发闸门、parked key |
| `lib/tasks.js` | 512 | 状态机、依赖、环检测（**纯函数**） | 加 `openTasksOf` |
| `lib/delivery.js` | 393 | followup/steer 投递 | 结算投到前台 |
| `lib/state/team.js` | 589 | 名册读写与校验 | agents 降级 |
| `lib/web-routes.js` | 2124 | HTTP 面 11 个 op | 加 bot CRUD |
| `lib/snapshot.js` | 806 | 面板快照（服务端组装） | 加 bots/health |
| `lib/group.js` | 1224 | 群聊与闲置边 | **改 `onMemberIdle` 的忙判据与补单循环** |
| `lib/members/materialize.js` | 954 | 建会话（**按 agentId 复用**） | **不改；新写 `lib/bot/spawn.js`** |
| `lib/client/*` | ~2200 | 界面 | 整体重做 |

> 行数用 `(Get-Content f -Encoding UTF8).Count` 量（`Measure-Object -Line` 会漏空行，
> 上一版附录因此普遍偏小）。

### A.3 数据流：一条消息的三条出路

```
用户消息
   │
   ├─▶ 1. 身份解析   registry.whoOwns(sessionId)   → 我是哪个 Bot
   │       └─▶ identityFor() → systemPrompt.section → 模型看到身份
   │
   ├─▶ 2. 路由派发   routeMessage(text, current, mentions)
   │       └─▶ @ 谁给谁 / 当前 / 默认
   │
   └─▶ 3. 调度执行   kick(botId) → claimTicket → 新建会话 → followup
```

### A.4 关键参考代码路径

**本仓库（要改的）**

| 内容 | 路径 | 说明 |
|---|---|---|
| 身份注入参考 | `lib/session/assemble-hook.js` | 上一轮的钩子，本期改写成 identity section |
| 派单闸门 | `lib/scheduler.js:308-360` | `claimTicket` 第 ④ 步要换 |
| 停驻记号 | `lib/scheduler.js:180-195` | `parkedKey` 加 taskId |
| 会话索引 | `index.js:748-764` | `locate` 换 registry |
| 写入口 | `index.js` 的 `writeTeam` / `mutateTeam` | 已加索引失效 |
| 工具注册 | `lib/tools/index.js:200-300` | `installToolsFor` |
| 能力目录 | `lib/members/capabilities.js:49-80` | 扩到 13 项 |

**外部参考（只读，不复制代码）**

| 内容 | 路径 | 学什么 |
|---|---|---|
| 身份每轮现算 | `ds-bot/src/host/prompt.js:64-104` | section + `text: ctx => identityFor(ctx.agent.id)` |
| 任务=会话 | `ds-bot/src/host/bot-tasks.js:1-7` | `never swapped into bot.sessionId` |
| 逻辑地址 | `ds-bot/src/host/threads.js:160-218` | `foreground:`/`task:` + 硬不变量 |
| 任务启动 | `ds-bot/src/host/bot-tasks.js:1124-1140` | 只禁止嵌套，不限并发 |
| 会话创建 | `ds-bot/src/host/parts.js:4914-5040` | `(bot.tasks ??= []).push(stored)` |
| 结算回报 | `ds-bot/src/host/bot-tasks.js:940-983` | `reportAddress = { foreground: true }` |
| 任务类型 | `dsh-agent-teams/lib/types.js:11-22` | 六类任务 + 评审裁决 |
| 质量门 | `dsh-agent-teams/lib/quality-gates.js:1-45` | 评审轮次上限、修复次数 |
| 产物字节身份 | `dsh-agent-teams/lib/artifacts.js:1-30` | 评审记录它看的是哪个版本 |
| 信箱过期 | `dsh-agent-teams/lib/mailbox.js:7-20` | `isCurrentMail` 丢弃过期回执 |
| 进度摘要 | `dsh-agent-teams/lib/client/activity-model.js:104-145` | 一条横幅说清"在忙什么" |
| 并行网格 | `dsh-agent-teams/lib/client/activity-model.js:129-134` | 无依赖时切网格布局 |

---

## 附录 B · 核心业务流程图

### B.1 你不 @ 时，一句话怎么走

```
用户说 "把这些串起来"
        │
        ▼
┌───────────────────┐
│ 这条会话属于谁？    │  registry.whoOwns(sessionId)
└────────┬──────────┘
   ┌─────┴──────┬──────────────┐
   ▼            ▼              ▼
 前台任务      任务会话        不认识
   │            │              │
   │            │       routeMessage：有当前→它
   │            │       否则→默认 Bot
   ▼            ▼              │
┌──────────────────────────────┴─────┐
│ identityOfSession() 每轮现算        │
│  - Bot 名 / 角色 / persona          │
│  - 当前任务（若是 task 会话）        │
│  - **其它在忙的任务摘要**            │
└────────────────┬───────────────────┘
                 ▼
        模型看到身份，决定怎么做
```

### B.2 派一条活（并发闸门）

```
Lead 调 team_delegate(to="Bob", goal="…")
        │
        ▼
┌────────────────────────────────────┐
│ mutateTeam 单写者锁                 │
│ ① 团队 halted?          → 拒绝      │
│ ② Bob 不存在/removed?   → 拒绝      │
│ ③ 会绕环? (wouldCycle)  → 拒绝      │
│ ④ 有孤儿 claimed 且本进程没见过?    │
│      → 冷恢复它，返回                │
│ ⑤ activeTasksOf(Bob) >= 上限?       │
│      → **排队，不建会话**            │
│ ⑥ 否则：                            │
│      - 新建会话（不复用！I-1）       │
│      - task.sessionId = 新会话       │
│      - status=claimed, attempt+1    │
│      - 新 attemptId                 │
└───────────────┬────────────────────┘
                ▼
        投递 followup（锁外）
      ┌─────────┴─────────┐
      ▼                   ▼
    成功                失败
 acknowledged        回滚：→pending
                      attempt-1
                      会话保留待复用
```

### B.3 任务跑完，结果回到你

```
Bob 在任务会话里调 team_update(status="completed")
        │
        ▼
┌──────────────────────────────────┐
│ 1. attemptId 是当前代？  → 否则 stale│
│ 2. 状态机允许？          → 否则拒绝  │
│ 3. task.status = completed        │
│ 4. 释放并发名额                    │
└───────────────┬──────────────────┘
                ▼
┌──────────────────────────────────┐
│ 结算投递到 **Bot 的前台会话**       │
│ bot.foregroundSessionId           │
│ （按 Bot 找，不按旧 sessionId）     │
└───────────────┬──────────────────┘
                ▼
   你的主对话出现一条
   "k_b1「拆出 token 校验」完成了：…"
   —— 不用翻任务会话
```

### B.4 会话搬家

```
任务会话 session-A 满了 → compaction → session-B
        │
        ▼
task.segments.push({ sessionId:'session-A', endedAt: now })
task.sessionId = 'session-B'
        │
        ▼
registry 重建：
  taskOwners[session-B] = { taskId, botId }
  pastOwners[session-A] = { taskId, botId }

往 session-A 发消息 → 活跃时答 task:k_b1
任务结算后 → 两条都答 undefined（I-3）
```

### B.5 并发满时的排队与解释

```
用户：再看看文档
        │
        ▼
Bob 已 4/4
        │
        ▼
新建 task k_b5, status=pending
**不建会话**（省资源）
快照 queuedTasks +1
        │
        ▼
面板立刻显示：
  侧栏  Bob  4/4 在跑 · 排队 1
  头卡  ▓▓▓▓ 4/4 在跑 [排队 1]
  任务  k_b5  尚未分配会话（排队）
        ← 这就是"为什么没动"的答案

某条结算 → 名额释放 → kick → k_b5 被派，建会话
```

---

## 附录 C · 反思：原型与设计还缺什么

> 对照两个参考插件逐项比对后，下面六项是**真实缺口**（不是"锦上添花"）。
> 每项标注：缺了会怎样、参考哪份代码、本期做不做。

### C.1 任务没有「类型」，因此没有质量门（**最重要**）

**现状**：我们的 `task.kind` 只有 `chat | task` 两种，纯粹是"这条会话干嘛用的"。
**参考**：`dsh-agent-teams/lib/types.js:11-19`

```js
const TASK_KINDS = ['requirements', 'implementation', 'verification',
                    'review', 'repair', 'integration']
```

以及 `quality-gates.js:13-20`：

```js
const DEFAULT_REVIEW_POLICY = {
  requirementsMinRounds: 1, requirementsMaxRounds: 4,
  codeMaxRounds: 3, maxRepairAttempts: 2,
}
const WRITE_KINDS = ['implementation', 'repair']       // 只有这两类能写文件
```

**缺了会怎样**：Bot 之间派活只能靠自述"我做完了"。没有一个可核查的"评审 → 修复 → 复审"回路，
`completed` 只是**它说自己完了**，不是**真的过了**。

**本期处置**：**只加 `workKind` 字段，不实现门禁逻辑**。

```js
// task 上加一个字段（可选，缺省 'work'）
workKind: 'work' | 'requirements' | 'implementation' | 'verification'
        | 'review' | 'repair' | 'integration'
```

理由：字段现在加进去，将来做门禁不用迁数据；而门禁本身是一期独立工作（涉及评审裁决、
findings、轮次上限），塞进 MVP 会让本期失焦。

### C.2 派活回执可能是"过期"的（**会咬人**）

**现状**：我们投递用 `followup`，但没有"这条回执现在还成立吗"的判断。
**参考**：`dsh-agent-teams/lib/mailbox.js:7-20` 的 `isCurrentMail`：

```js
export function isCurrentMail(team, message) {
  if (message.discardedAt !== undefined) return false
  if (message.sourceAttemptId !== undefined && !team.tasks.some(task =>
      task.id === message.sourceTaskId && task.attemptId === message.sourceAttemptId))
    return false                                   // ← 这次尝试已经换了代
  if (message.attemptId === undefined) return true
  return team.tasks.some(task => task.id === message.taskId
    && task.attemptId === message.attemptId
    && task.status !== 'completed' && task.status !== 'failed')
}
```

**缺了会怎样**：任务已经结算、甚至已经改派给别人了，队列里还躺着一封"给你的活"。
Bot 被叫醒后发现这活不是自己的，要么白跑一轮，要么**重复做了别人的活**。
并发越多，这个窗口越大。

**本期处置**：**要做，放进 MVP-2**。投递前（或 Bot 取信时）判一次"这封还成立吗"。

```js
// lib/bot/mail.js —— 极简版
export function isCurrentDelivery(task, { attemptId }) {
  if (task === undefined) return false
  if (task.attemptId !== attemptId) return false   // 换过代
  return task.status === 'claimed' || task.status === 'in_progress'
}
```

### C.3 UI 没有「一眼看全」的进度摘要

**现状**：原型的 Bot 头卡显示 `2/4 在跑`，但没说清**在跑什么**。
**参考**：`dsh-agent-teams/lib/client/activity-model.js:114-127`：

```js
export function teamProgressSummary(team, separator) {
  const workingMembers = team.members.filter(m => m.activity === 'working')
  const runningTasks = team.tasks.filter(t => t.status === 'claimed' || t.status === 'in_progress')
  const labels = runningTasks.map(t => t.subject).filter(Boolean)
  if (workingMembers.length > 0 || labels.length > 0)
    return { working: Math.max(workingMembers.length, labels.length),
             detail: labels.slice(0, 2).join(separator) }
  ...
}
```

**缺了会怎样**：侧栏 4 个 Bot 都写着 `2/4 在跑`，你不知道它们在忙什么，只能一个个点进去。

**本期处置**：**要做，放进 MVP-5**。侧栏每行加一句"在跑 2 条：拆 token、补测试"（最多 2 条 + 省略号）。

### C.4 无依赖的任务不该画成 DAG

**现状**：原型"任务"视图一律按依赖深度分列。
**参考**：`activity-model.js:129-134`：

```js
export function usesParallelTaskGrid(tasks) {
  const taskIds = new Set(tasks.map(t => t.id))
  return tasks.every(t => t.dependencies.every(d => !taskIds.has(d)))
}
```

**缺了会怎样**：一个 Bot 同时跑 5 条互不依赖的任务时，DAG 全堆在第 0 列，长得很怪，
而且看不出"它们是并行的"。

**本期处置**：**要做，放进 MVP-5**。无依赖 → 铺满宽度的网格（每格标并发读数）。

### C.5 没有「这段产物属于哪次评审」的身份

**参考**：`dsh-agent-teams/lib/artifacts.js:1-18`：

> *"a quality verdict must record which revision it judged (issue #161), so delivery
> can refuse to advertise bytes no review ever saw"*

**缺了会怎样**：现在还不咬人（我们没有评审）。但一旦做 C.1 的门禁，**必须有**——
否则"评审通过"到底是通过了哪个版本说不清。

**本期处置**：**不做**。在 C.1 的门禁那一期一起做。

### C.6 Bot 之间的信箱没有过期机制

**现状**：`team_ask` 产生的子任务，回执进 Lead 的会话。
**参考**：同上 `mailbox.js`，以及 `mailboxContent()` 里给回执带上
`[Source task X, attempt_id Y, status=Z]` 的溯源头。

**缺了会怎样**：多 Bot 并发时，回执穿错人的概率上升。

**本期处置**：**部分做**——C.2 的 `isCurrentDelivery` 已经覆盖大部分；溯源头在 MVP-2 一起加。

---

### 反思结论：本期做什么

| 项 | 处置 | 落在 |
|---|---|---|
| C.1 任务类型 | **只加字段**，不实现门禁 | MVP-1（数据模型） |
| C.2 回执过期 | **做** | MVP-2 |
| C.3 进度摘要 | **做** | MVP-5 |
| C.4 并行网格 | **做** | MVP-5 |
| C.5 产物身份 | 不做（等门禁那一期） | — |
| C.6 信箱溯源 | **部分做**（溯源头） | MVP-2 |

**为什么 C.1 只加字段**：门禁（评审裁决 + findings + 轮次上限）是另一个完整子系统，
`dsh-agent-teams` 用 1832 行实现它。塞进"Bot 一等公民"这一期，会让本期既做不完也验不了。

---

## 附录 D · 深入细节（实施前必须定下的边界）

> 附录 A–C 讲"是什么、怎么流"。本附录讲**会出错的地方**——它们是实现时最容易写错的，
> 每一条都给出判据和反例。

### D.1 幂等：同一个动作重复到达怎么办

三个入口都可能重复（网络重试、用户手抖、模型重发）：

| 动作 | 重复到达的后果 | 判据 | 处理 |
|---|---|---|---|
| 派活 `team_delegate` | 同一活派两遍，两条会话 | `(botId, subject, goal)` 未结算的已存在 | **拒绝**，回"已派过 k_b1" |
| `team_update` 上报 | 覆盖已有结果 / 白白换代 | `attemptId` 不是当前代 | **拒绝** `stale-attempt` |
| 建 Bot | 两条同名 Bot | `name` 精确重复（不折叠大小写） | **拒绝** `name-taken` |
| 认领（已废弃） | — | — | 本期删除 |

**反例（必须拒绝）**：Bot 超时重发 `team_delegate`。不能因为"反正幂等"就静默成功——
静默成功会让模型以为拿到了一个新的任务 id。

```js
// lib/bot/idempotent.js
export function findDuplicateDispatch(tasks, { botId, subject, goal }) {
  return tasks.find((t) =>
    t.botId === botId
    && t.subject === subject
    && t.description === goal
    && (t.status === 'pending' || t.status === 'claimed' || t.status === 'in_progress'))
}
```

### D.2 崩溃恢复：进程在派单中途死掉

派单是**两步**：① 锁内落盘 `claimed`；② 锁外投递 `followup`。
进程可能死在 ①②之间。

```
① 落盘 claimed ──✗ 进程死了──▶ ② 投递永远没发生

重启后：
  任务停在 claimed，attemptId 已生成，会话已建，但没人跑
```

**恢复判据**（沿用现有 `parkedAttempts` 的思路）：

| 重启后看到 | 说明 | 动作 |
|---|---|---|
| `claimed` 且本进程**见过**这一代 | 投递过、还没结算 | 不重派（可能在跑） |
| `claimed` 且本进程**没见过** | 死在 ①② 之间 | **冷恢复**：重新投递一次（不是新建） |
| `in_progress` 且会话**还在** | 宿主在跑 | 不动（等它结算） |
| `in_progress` 且会话**已不在**（`reason === 'absent'`） | 会话没了，活永远跑不完 | **判 `failed`（`code:'session-gone'`），释放名额** |

> **★ 第三、四行是我第一版写错的地方（评审 H-4）**
>
> 第一版写的是"`in_progress` 且没人跑 → 交给宿主自己恢复；我们不动"。
> 但 `in_progress` 是**本插件自己的名册字段**（`scheduler.js:689`），宿主根本不知道它存在。
> 宿主重启后，如果那条会话不在，**没有任何东西会来恢复它** ——
> 于是它永久占着 1/4 并发名额，Bot 卡在 `4/4` 再也不动，而且**没有任何报错**。
>
> 出口现成就有：`activityDetailOf(rt.agents, task.sessionId).reason === 'absent'`
> 是"这条任务的会话确实没了"的强证据。

**为什么"见过"能区分**：每次投递成功都在 `parked` 里留一笔（现有机制）。
"这一代没记号"正是"本进程从没见过它"——这是**唯一**可靠的判据，不能靠时间戳猜。

### D.3 并发计数的边界：哪些算、哪些不算

```
        ┌─────────── 占会话名额 ────────────┐
pending  claimed  in_progress  completed  failed  cancelled
   ✗        ✓         ✓            ✗        ✗        ✗
   │        │         │
   │        └─ 已建会话（投递中）          └─ 终态：不占
   └─ 排队中，**没有会话**
```

**为什么 `claimed` 要算**：它已经建好了会话。不算的话，投递失败回滚之前可以无限建会话。

**一个容易写错的边界**：任务从 `in_progress` 改派（`reassigning`）时，**新旧两代同时占名额**吗？

答案：**不**。改派是"同一任务换人"，`task.botId` 变了但 `taskId` 不变，
`activeTasksOf` 按**当前** `botId` 数，所以自然只算在新 Bot 头上。

```js
// 错的写法：按 dispatchedBy 数
const n = tasks.filter(t => t.dispatchedBy === botId && isActive(t)).length   // ✗

// 对的写法：按当前归属数
const n = tasks.filter(t => t.botId === botId && isActive(t)).length          // ✓
```

### D.4 会话生命周期：谁建、谁回收

| 会话类型 | 谁建 | 何时建 | 谁回收 |
|---|---|---|---|
| Bot 前台会话 | 用户打开 / 首次说话 | 首次 | 用户归档；Bot 删除时归档 |
| 任务会话 | 调度器 | 派单时 | 任务终态后**不立即**归档（保留可查），Bot 删除时归档 |

**为什么不立即归档任务会话**：用户可能想看"那条任务到底做了什么"。
DSH 的归档是可读的，所以保留成本低。
但如果任务多，会话列表会很长——**这是可接受的**，因为面板按 Bot 分组，不按会话列。

**Bot 删除时的顺序**（不能反）：

```
1. 拒绝新的派活（bot 标记 removed）
2. 等它手上的任务结算或强制 cancel
3. 归档它所有的会话（前台 + 各任务）
4. 删 bots/<botId>.json
```

跳过第 2 步会留下**孤儿任务**：`task.botId` 指向一个不存在的 Bot。

### D.5 时序陷阱：三个必须对的顺序

**陷阱 1：先建会话还是先落盘？**

```
✗ 错：先建会话 → 落盘失败 → 会话孤儿（没人认领，白占一个）
✓ 对：锁内落盘 → 锁外建会话 → 建失败则回滚 status
```

**陷阱 2：先改 task.botId 还是先结算？**

改派时如果先改 `botId` 再结算，原 Bot 的并发名额会**永远不释放**（它已不在那个任务上了）。
```
✓ 对：先结算（释放原 Bot 名额）→ 再改 botId → 再派
```

**陷阱 3：registry 何时重建？**

```
✗ 错：每次 locate 都重建 → Bot 一多，每次读全部任务文件
✓ 对：写名册后失效（现有的 invalidateSessionIndex 就是这个思路），下次读时重建
```

### D.6 观测：出问题时怎么查

**必须有一条可查的轨迹**，否则"Bot 没反应"永远查不清。

事件账本（沿用现有 `events/<teamId>.jsonl`）至少记这六种：

```jsonc
{ "at":..., "kind":"dispatch", "taskId":"k_b1", "botId":"b_bob", "attemptId":"att_91c", "sessionId":"..." }
{ "at":..., "kind":"deliver",  "taskId":"k_b1", "ok":true, "lane":"followup" }
{ "at":..., "kind":"park",     "taskId":"k_b1", "reason":"idle-observed" }
{ "at":..., "kind":"settle",   "taskId":"k_b1", "status":"completed", "by":"b_bob" }
{ "at":..., "kind":"block",    "taskId":"k_b1", "reason":"concurrency-limit", "active":4 }
{ "at":..., "kind":"recover",  "taskId":"k_b1", "reason":"orphan-claimed" }
```

**为什么这六种**：它们正好覆盖"派了没动"的六种可能——没派、投递失败、停驻、已结算没收到、
被并发挡住、崩溃恢复。**用户报"没反应"时，按这个顺序查必有答案。**

### D.7 测试的边界：哪些必须真宿主，哪些不用

| 层 | 要不要真宿主 | 为什么 |
|---|---|---|
| `bot/address` / `registry` / `identity` | **不用** | 纯函数，假数据足够 |
| `bot/store` / `tasks` | **不用** | 真临时目录就够 |
| 并发闸门 | **不用** | `scheduler` 可注入假 `rt` |
| 会话创建 / 投递 | **必须真宿主** | `agents.create` 与 `followup` 的行为是宿主决定的，假不出来 |
| 身份每轮现算 | **必须真宿主** | `systemPrompt.section` 的调用时机只有宿主知道 |

**判据**：凡是"宿主要参与"的，假实现一定会**乐观地**通过；只有真宿主能暴露时序问题。
上一轮 `locate` 索引失效那个 bug 就是真宿主 e2e 才抓到的。
