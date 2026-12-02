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
| **I-3** | 已结算的任务**绝不回退**到前台会话 | 往死掉的任务发消息误投到私聊，是最隐蔽的 bug | 解析时 `isActiveTask` 判，否则 `undefined` |

这四条与 DS-BOT 的 `threads.js:217-218` 是同一条硬不变量：

> "A settled/missing task or a deleted/removed room membership NEVER falls back to a Bot's foreground private chat — it returns `undefined`."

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

  function index({ bots, tasks }) {
    chatOwners.clear(); taskOwners.clear(); pastOwners.clear()
    for (const bot of bots) {
      if (typeof bot?.foregroundSessionId === 'string' && bot.foregroundSessionId !== '') {
        chatOwners.set(bot.foregroundSessionId, bot.id)
      }
      for (const seg of bot?.foregroundSegments ?? []) {
        if (typeof seg?.sessionId === 'string') pastOwners.set(seg.sessionId, { botId: bot.id })
      }
    }
    for (const task of tasks) {
      if (typeof task?.sessionId === 'string' && task.sessionId !== '') {
        taskOwners.set(task.sessionId, { taskId: task.id, botId: task.botId })
      }
      for (const seg of task?.segments ?? []) {
        if (typeof seg?.sessionId === 'string') pastOwners.set(seg.sessionId, { taskId: task.id, botId: task.botId })
      }
    }
  }

  /**
   * 会话属于谁。**已结算的任务不回退到前台**（I-3）。
   * @returns {{ kind: 'foreground', botId } | { kind: 'task', taskId, botId } | undefined}
   */
  function whoOwns(sessionId, { isActiveTask }) {
    const task = taskOwners.get(sessionId)
    if (task !== undefined) {
      // ★ 硬不变量：任务结算后，这条会话不再是投递目标。
      return isActiveTask(task) ? { kind: 'task', ...task } : undefined
    }
    const botId = chatOwners.get(sessionId)
    if (botId !== undefined) return { kind: 'foreground', botId }
    const past = pastOwners.get(sessionId)
    if (past?.taskId !== undefined) return isActiveTask(past) ? { kind: 'task', ...past } : undefined
    if (past?.botId !== undefined) return { kind: 'foreground', botId: past.botId }
    return undefined
  }

  return { index, whoOwns, chatOwners, taskOwners, pastOwners }
}
```

### 3.3 身份注入（每轮现算，含"最近在忙"摘要）

```js
// lib/bot/identity.js

export const IDENTITY_SECTION = 'agent-team:bot-identity'
/** 与 ds-bot 同区间 10300：在 DSH 静态段（>10200）之后，不打碎跨 Bot 的共享前缀 cache。 */
export const IDENTITY_ORDER = 10300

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
const active = activeTasksOfBot(teamId, botId)          // 含 claimed / in_progress
const orphan = findOrphan(active, (t) => isParked(teamId, t.id, t.attemptId))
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
  task = pickTask(team, agentId)                       // 挑这个 Bot 名下最该干的那条
}
```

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
| 1 | **唯一的渲染入口** `face(bot, size)` | 全站所有出现 Bot 的地方（侧栏 / 头卡 / 群聊 / 任务行 / 设置）都调它，换形状只改这一个函数 |
| 2 | **尺寸令牌** `--avatar-xs` (20) / `sm` (26) / `md` (40) / `lg` (64) / `xl` (96) | 布局不写死像素；换 3D/视频时不撑破 |
| 3 | **数据字段** `bot.face = { kind, src }`，现在只有 `kind:'initial'` | 加类型不用改模型结构 |

```js
// 现在
function face(bot, size) {
  const n = el('span', 'face ' + size)
  n.style.setProperty('--h', hueOf(bot.id))
  if (bot.live) n.dataset.live = '1'          // 在线呼吸环
  // 未来：
  //   kind==='avatar3d' → 挂 <canvas> 或 <model-viewer>
  //   kind==='pet'      → 挂 <span> + 逐帧 CSS
  //   kind==='image'    → n.appendChild(<img src={bot.face.src}>)
  n.textContent = (bot.name || '?')[0].toUpperCase()
  return n
}
```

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

### MVP-1：Bot 实体与身份（**必须最先**）

| 步骤 | 产出 | 验收 |
|---|---|---|
| 1.1 | `lib/bot/address.js` + 测试 | `foreground:b_1` / `task:k_1` 解析往返 |
| 1.2 | `lib/bot/registry.js` + 测试 | 三层反查；**已结算任务 `whoOwns` 返回 undefined** |
| 1.3 | `lib/bot/store.js`（bots 读写）+ 测试 | CRUD、形状校验、只读窗口拒绝 |
| 1.4 | `lib/bot/identity.js` + 测试 | 含 persona / 默认 Bot 规则 / **在忙任务摘要** / 任务会话规则 |
| 1.5 | `index.js` 挂 `system-prompt/assemble` section | 每轮现算；拿不到会话返回 `''` |

**MVP-1 完成时**：任何会话只要有归属，就知道"我是哪个 Bot"。这是后面所有事情的地基。

### MVP-2：任务 = 会话

| 步骤 | 产出 | 验收 |
|---|---|---|
| 2.1 | `lib/bot/tasks.js`（任务 CRUD，独立文件） | 一 Bot 多任务；`activeTasksOf` 返回复数 |
| 2.2 | 派单时**新建**会话 | 两条任务的 `sessionId` 不同；都不等于前台会话 |
| 2.3 | 结算回报到**前台** | 任务完成 → 消息进 Bot 的前台会话 |
| 2.4 | 会话搬家时进 `segments[]` | 搬家后 `whoOwns` 仍答得出来 |

**MVP-2 完成时**：一个 Bot 能同时跑多条任务，你只在和 Bot 说话。

### MVP-3：并发控制

| 步骤 | 产出 | 验收 |
|---|---|---|
| 3.1 | `maxConcurrentTasks` 字段 + `maxConcurrentTasksOf` | 缺省 4；非法值回落；上限 16 |
| 3.2 | 调度器改闸门 | 第 5 条进排队，不建会话 |
| 3.3 | 停驻 key 改四元组 | 两条任务并行时互不干扰 |
| 3.4 | 快照 `activeTasks` / `queuedTasks` | 与服务端计数一致（客户端不自己算） |

### MVP-4：@ 派发与默认 Bot

| 步骤 | 产出 | 验收 |
|---|---|---|
| 4.1 | `routeMessage` | @ 谁给谁；没 @ 给当前；都没有给默认 |
| 4.2 | 群聊输入框 `@` 补全 | 列 Bot 名 |
| 4.3 | 零回声 | Bot 说的话里的 `@` 不触发派发 |

### MVP-5：面板

| 步骤 | 产出 |
|---|---|
| 5.1 | "我的 Bots" 视图（每 Bot 一卡：前台摘要 + 在跑 N 条 + 排队 M 条） |
| 5.2 | Bot 编辑器加"并发任务上限"（1–16，标红不夹紧） |
| 5.3 | Bot 详情：任务列表（可同时多条 running） |

### MVP-6：迁移

| 步骤 | 产出 |
|---|---|
| 6.1 | `planMigration` + 备份 |
| 6.2 | 幂等执行 + 失败不阻断 |

**P1-b（本期不做）**：IM 绑定（`bot.im` 字段先留空）。
**P2（本期不做）**：任务间上下文共享、Bot 的长期记忆。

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
| `index.js` | 1352 | 装配 `rt`、挂钩子、串模块 | 加 identity section |
| `lib/bot/` | **新增** | Bot 实体、身份、地址、反查 | 全部新增 |
| `lib/scheduler.js` | 1001 | 选任务、派单、停驻 | 并发闸门、parked key |
| `lib/tasks.js` | 512 | 状态机、依赖、环检测（**纯函数**） | 基本不动 |
| `lib/delivery.js` | 393 | followup/steer 投递 | 结算投到前台 |
| `lib/state/team.js` | 589 | 名册读写与校验 | agents 降级 |
| `lib/web-routes.js` | 1714 | HTTP 面 11 个 op | 加 bot CRUD |
| `lib/snapshot.js` | 806 | 面板快照（服务端组装） | 加 bots/health |
| `lib/client/*` | ~2200 | 界面 | 整体重做 |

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
