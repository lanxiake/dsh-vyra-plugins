# DS-BOT 是否实现了「Bot = 一个实例，任务 = 一条会话」

> 日期：2026-12-02 ｜ 方法：直接读 `~/.dsh/profiles/desktop/node_modules/ds-bot`（0.4.3）源码，只读
> 问题来源：用户要求"调研一下 DS-BOT 是否支持或实现了"下列模型

```
Bot = 一个实例（身份常驻）      同一时刻可以跑多条任务
任务 = 一条会话（承载上下文）    你永远只在和 Bot 说话
```

## 结论：**三点全部实现了，而且是它的核心架构**

| 主张 | 结论 | 硬证据 |
|---|---|---|
| **Bot 是常驻实例** | ✅ 是 | `threads.js:2-5`：Bot 有前台 thread + 后台 tasks，每个 task 有稳定 id |
| **任务 = 一条会话** | ✅ 是 | `bot-tasks.js:3-7`：「Each task is a dedicated Session stored in `bot.tasks[]`, never swapped into `bot.sessionId`」 |
| **同一时刻多条任务** | ✅ 是 | `parts.js:5034`：`(bot.tasks ??= []).push(stored)` —— 数组追加，无单任务限制 |
| **你只在和 Bot 说话** | ✅ 是 | 任务结束**回报给前台**：`bot-tasks.js:954-955` `reportAddress = { foreground: true }` |

---

## 1. 证据一：任务是一条独立会话，且绝不占用前台会话

`bot-tasks.js:1-7`（原文件头注释）：

```js
// Background tasks of a Bot (#783).
//
// Each task is a dedicated Session stored in `bot.tasks[]`, never swapped into
// `bot.sessionId`. A task keeps a stable `id` across context part switches,
// runs an explicit lifecycle state machine, delivers all messages through `rt.deliver`
```

**"never swapped into `bot.sessionId`"** 这句是关键：任务会话**永远不占用** Bot 的前台会话，
所以前台对话和后台任务天然隔离。

`threads.js:13` 把两件事分开：

```js
export const currentSession = bot => bot?.sessionId ?? bot?.id
```
- `bot.sessionId` = **前台对话**（你直接和 Bot 说话的那条）
- `bot.tasks[].sessionId` = **每条任务自己的会话**

`threads.js:3-7` 说明了为什么这样设计：

```js
// A Bot's own chat has one foreground thread (`bot.sessionId` with its earlier parts in
// `bot.segments`), plus Bot-owned background tasks in `bot.tasks`, each with a stable
// taskId across part switches and never swapped into `bot.sessionId` (#783).
// Parts never share a chain: a handoff reads only the thread it belongs to, so
// background work and the foreground chat cannot leak into each other.
```

**"background work and the foreground chat cannot leak into each other"** —— 这正是你说的
"任务之间上下文不共享"，DS-BOT 是**有意**这么做的。

---

## 2. 证据二：同一 Bot 可以同时跑多条任务

`bot-tasks.js:1124-1135`（`startTask`）里**唯一**的限制是**嵌套**：

```js
async function startTask(fromSessionId, { title, brief, workdir }, exec, options = {}) {
  if (rt.taskOwners?.has(fromSessionId)) {
    throw Object.assign(new Error('Background tasks cannot start nested background tasks.
      Finish this task and report back to your chat instead.'), { code: 'bot/invalid' })
  }
```

> 只禁止「任务里再开任务」，**没有**「这个 Bot 已经有任务了」这种检查。

`parts.js:5034` 追加进数组：

```js
;(bot.tasks ??= []).push(stored)
```

`threads.js:21` 用**复数**取活跃任务：

```js
export const activeTasksOf = bot => (bot?.tasks ?? []).filter(isActiveTask)
export const ACTIVE_TASK_STATUSES = new Set(['running', 'waiting_work', 'waiting_approval'])
```

**两条任务可以同时处于 `running`** —— 状态集合里没有任何"互斥"语义。

`threads.js:155-158` 进一步证明：一个 Bot 同时持有**多个活跃会话**：

```js
export const ownChatSessions = bot => [
  currentSession(bot),                                      // 前台
  ...activeTasksOf(bot).map(task => task.sessionId),        // ← 复数条任务
]
```

---

## 3. 证据三：你永远只在和 Bot 说话（任务结束回报前台）

`bot-tasks.js:954-955`：

```js
} else {
  reportAddress = { foreground: true }        // ← 任务的结果回到 Bot 的前台对话
}
```

`bot-tasks.js:945`：

```js
const wantsReport = task.origin !== 'bot-handoff' && task.origin !== 'api' && (notifyForeground || parentWork !== undefined)
```

任务跑完 → 往 **`{ foreground: true }`** 投一条 `role: 'task-report'` 的消息
（`bot-tasks.js:975-983`）。用户看到的还是那个 Bot 在说话，不需要去翻某个任务会话。

---

## 4. 最精妙的一层：稳定逻辑地址

`threads.js:160-194` —— 这是整套设计的解耦核心：

```js
export const foregroundAddress = botId => `foreground:${botId}`
export const taskAddress = taskId => `task:${taskId}`
export const roomMemberAddress = (roomId, botId) => `room:${roomId}:${botId}`
```

`threads.js:9-12` 解释了为什么：

```js
// Logical addresses (`foreground:<botId>`, `task:<taskId>`, `room:<roomId>:<botId>`)
// decouple collaboration routing from mutable DSH Session containers: part rollovers
// update the underlying Session mapping without changing logical addresses, and an
// inactive/missing task or room address NEVER falls back to a Bot's foreground DM.
```

**这解决了我们插件里的一个真问题**：会话会在长对话时"搬家"（`parts.js` 的 segment 切换），
如果路由按 `sessionId` 认人，搬一次家就全乱。DS-BOT 按 `task:<taskId>` 认，会话怎么换都不影响。

还有一条**硬不变量**（`threads.js:217-218`）：

```js
// HARD INVARIANT: A settled/missing task or a deleted/removed room membership NEVER
// falls back to a Bot's foreground private chat — it returns `undefined`.
```

任务结束后，往它发消息**不会**误投到 Bot 的私聊。这是"一个 Bot 多条任务"最容易出的 bug，
DS-BOT 用一条硬不变量挡住。

---

## 5. 身份是怎么常驻的

`prompt.js:64-104`：

```js
const identityFor = (id) => { ... return ['# Your identity', `You are ${bot.name}, a Bot on the user's team...`] }
ctx.systemPrompt.section({
  name: 'bot-identity',
  order: 10300,
  interpolate: false,
  text: context => identityFor(context?.agent?.id),   // ← 每轮按会话 id 现算
})
```

配合 `rt.selfOf(id)`（会话 → Bot 的反查表，`store.js:1138-1151`），**任意会话**
（前台、任务、群成员）都能算出"我是哪个 Bot"。

`prompt.js:61-63` 还说明了一个容易被忽略的点：

```js
// Per-Bot identity (and Main Bot authority rules) sits after DSH static sections (>10200)
// so per-Bot or role-specific text never busts shared static prefix caching across Bots.
// A group Session renders exactly its Bot's text, so both share one cached prefix.
```

**`order: 10300` 是刻意选的**：放在静态段之后，这样切换 Bot 不会打碎共享的 prompt cache。

---

## 6. 对我们插件的结论

### 要照搬的四件事

| # | DS-BOT 的做法 | 我们该怎么用 |
|---|---|---|
| 1 | 任务 = 一条独立会话，`never swapped into` 前台会话 | 我们的 `task.sessionId` 现在是任务的会话；要保证派单时**新建**而不是复用 |
| 2 | `activeTasksOf(bot)` 复数 | 删掉 `ownedOpenTask` 的单活约束（`scheduler.js:330`），改成并发上限 |
| 3 | 稳定逻辑地址 `task:<taskId>` | **重要**：我们的 `rt.locate(sessionId)` 是按会话认人的，长对话一搬家就失效。应改成按 task 认 |
| 4 | 任务结束回报 `{ foreground: true }` | 我们的 `settle` 已经投回 Lead，但投的是**具体会话**；应投到 Bot 的前台 thread |

### 可以不复制的

- **`parts.js`（5158 行）**：会话搬家 + 交接便签。DSH 自带的 compaction 已经能覆盖，规格 §1.2 已列为非目标。
- **群成员独立会话**：我们的团队群聊是单一会话，不需要"每个群一个隐藏会话"。

### 一个被 DS-BOT 印证的判断

上一轮我担心"一个 Bot 多条任务，界面上到底算一个还是多个"。DS-BOT 的答案是：
**界面层一个 Bot**（`bot.name` 一个身份），**存储层 N 条会话**（`bot.tasks[]`），
**中间用逻辑地址解耦**。这正是你说的模型，而且他们已经跑了 783 个 issue 那么久。

---

## 7. 与本插件现状的差距（可直接转成任务）

| 现状 | 应改为 | 位置 |
|---|---|---|
| `ownedOpenTask` 单活 | `openTasksOf(botId).length < 上限` | `scheduler.js:330` |
| 停驻 key `(botId, attemptId)` | `(botId, taskId, attemptId)` | `scheduler.js:190` |
| `rt.locate(sessionId)` 走名册扫 `sessionId` | 增加 `sessionId → taskId → botId` 反查表 | `index.js:748` |
| `agent.sessionId`（一变一） | `tasks[]`（一变多）+ Bot 前台会话 | `team.js` |
| 结算投给具体会话 | 投给 Bot 前台 thread | `delivery.js` |