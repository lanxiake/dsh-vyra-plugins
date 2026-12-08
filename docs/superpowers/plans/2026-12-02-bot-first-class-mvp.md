# Bot 一等公民 · MVP 实施计划

> 日期：2026-12-02 ｜ 状态：**M0–M5 已落地并全绿；P1-b（IM 绑定）与 P2（数字人）未开工**
> 设计：[2026-12-02-bot-first-class-design.md](../specs/2026-12-02-bot-first-class-design.md)
> 事实依据：[2026-12-02-dsbot-bot-task-session-model.md](../research/2026-12-02-dsbot-bot-task-session-model.md)
> 纪律：**每期结束插件都是可运行的**，不做半成品；每期都跑全量验收。

## 0. 为什么要分这么多期

上一轮我把"认领"一次做完，结果方向错了、848 行测试作废。
这次改成：**每一期只加一件可验证的事，做完就跑真宿主 e2e**。

### 0.1 两份独立评审的结论（2026-12-02）

| 评审 | 结论 | 处理 |
|---|---|---|
| [架构](../reviews/2026-12-02-design-review-architecture.md) | 2 blocker + 6 high，判"不能实施" | 全部核对；**B-1 用探针证伪**（宿主支持并行），其余 8 条已改 |
| [实现](../reviews/2026-12-02-design-review-implementation.md) | 4 blocker + 7 high，判"不能照文档开工" | 全部核对；**IB-2 用探针证伪**（可自定义 sessionId），其余已改 |
| [采纳记录](../reviews/2026-12-02-architecture-review-disposition.md) | 逐条处置 | — |

**两个 blocker 被探针推翻、两个被证实**：

- ❌ **B-1「宿主不支持并行」** → 探针 `p-bot-concurrency` 实测 `overlapTicks: 1`，宿主**支持**。
  真问题是我们自己的 `materialize` 按 agentId 复用。→ 新写 `spawn`。
- ❌ **IB-2「身份无法在第一轮成立」** → 探针 `p-session-id` 实测：**调用方可以自己指定 `sessionId`**，
  且 id 里能带出任务号。→ `spawn` 自己命名 `agent-team-task-<taskId>`。
- ✅ **B-3「I-3 被过度收紧」成立** → 拆成 I-3 / I-3b。
- ✅ **IB-3「每期可运行的承诺不成立」成立** → 重排分期，M0 提前。

**教训**：评审的**证据**要逐条核对，评审的**推论**要用探针验。
两份报告里各有一条"从证据推出的不可行结论"被实测推翻——直接照改会做出错误的设计。

| 期 | 一句话 | 完成后的可验证事实 |
|---|---|---|
| **M0** | 数据模型 + 迁移 | 老用户升级后**仍看得到团队**；`bots/` `tasks/` `teams/` 三份一致 |
| **M1** | 身份 | 任何归属会话都知道"我是哪个 Bot"，**含第一轮** |
| **M2** | 任务 = 会话 | 一个 Bot 同时跑 2 条任务，你只在和它说话 |
| **M3** | 并发控制 | 第 5 条排队，不建会话；闲置边一次补到满 |
| **M4** | @ 派发 | `@Bob` 找 Bob，`@没这人` 报错而不是静默丢 |
| **M5** | 面板 | 看得见每个 Bot 在跑几条；形象位入口留好 |
| **P1-b** | IM 绑定 | 微信绑到一个 Bot，双向对话（本期不做，字段先留） |
| **P2** | 数字人 / 宠物 | 静态立绘 → 状态帧 → Live2D/3D（本期不做，接口留好） |

**★ 与第一版分期的三点不同（两份评审的结论）**

1. **M0 提前到最前**（原 MVP-6）：迁移放最后，老用户一装新版本就看到"团队没了"。
2. **M0 把三份存储一次做完**（原 MVP-1 只加 `bots/`）：`registry` 需要 `bots + tasks + teams` 三个都到位，
   只加一个时身份恒为 `''`——"每期仍可运行"的承诺不成立（评审 IB-3）。
3. **M3 的闸门与闲置边同批改**：只改 `claimTicket` 会让第 2 条任务永远补不上（评审 H-2）。

**M0 为什么必须最先**：迁移的本质是"把老名册读成 Bot 与任务"。先有目标模型才谈得上怎么迁；
先迁，插件启动后才看得到团队。**两者拆开必有中间态。**

**数字人为什么不算在 MVP 内**：它不影响数据模型，只换 `face()` 的实现。
本期把 `face()` 做成唯一入口、尺寸做成令牌，就已经把路铺好了（设计 §5B）。

### 对照两个参考插件后的增补（设计附录 C）

| 发现 | 处置 | 期 |
|---|---|---|
| 任务没有类型 → 没有质量门 | **只加 `workKind` 字段**，门禁留给独立一期 | MVP-2 |
| 派活回执可能已过期（会重复做别人的活） | **做**：`isCurrentDelivery` + 溯源头 | MVP-2 |
| 侧栏只说"N/M"不说在忙什么 | **做**：进度摘要 | MVP-5 |
| 无依赖任务画成 DAG 很丑 | **做**：并行网格 | MVP-5 |
| 产物没有版本身份 | 不做（等门禁那一期） | — |

**没有采纳的**（并说明理由）：

| 参考实现 | 为什么不采纳 |
|---|---|
| `quality-gates.js`（1832 行：审查裁决 / findings / 修复轮次） | 是独立子系统，塞进来本期做不完也验不了 |
| `artifacts.js`（文件字节哈希） | 只服务于质量门，本期没有评审就没有意义 |
| `StagingPlanEditor`（暂存计划编辑器） | 我们的 Lead 直接在会话里派活，不需要暂存区 |
| `lineage.js`（迁移血缘） | 我们的 Bot 不 fork，没有血缘链 |

---

## MVP-1：Bot 实体与身份

### T1.1 逻辑地址（半小时）

**新建** `lib/bot/address.js`：
- `foregroundAddress(botId)` / `taskAddress(taskId)` / `parseAddress(s)`

**新建** `test/bot-address.test.mjs`：

```js
test('往返：构造再解析，拿回同一个对象')
test('畸形输入一律 undefined（空串、缺 id、未知前缀）')
test('taskAddress 幂等：已带 task: 前缀不再重复加')   // DS-BOT 有这个防御
```

**验收**：`node --test test/bot-address.test.mjs`

---

### T1.2 三层反查表（1 小时）

**新建** `lib/bot/registry.js`：`createRegistry()` → `{ index, ownerOf, deliveryTargetOf }`

> **★ 必带 `teamId` 与 `isLead`（评审 IB-1）**：`lead.js:305` 硬校验 `!filled(where.teamId)`
> → 拒绝 `UNKNOWN_SESSION`；`lead.js:315` 的 `requireLead` 看 `where.isLead === true`。
> 少这两个字段，`rt.locate` 换实现后**所有 Lead 工具立刻拒绝**。

**新建** `test/bot-registry.test.mjs`：

| 用例 | 断言 |
|---|---|
| 前台会话 | `ownerOf` → `{kind:'foreground', botId, **teamId**, **isLead**}` |
| 任务会话 | → `{kind:'task', taskId, botId, teamId, isLead, settled:false}` |
| **已结算任务** | `ownerOf` → `settled:true`（**照答**）；`deliveryTargetOf` → `undefined` |
| 搬家前旧会话（任务） | 活跃时答得出来；结算后 `ownerOf` 仍答、`deliveryTargetOf` 为 undefined |
| 不认识的会话 | 两者都 `undefined` |
| ★ **替换 `rt.locate` 后 Lead 工具仍可用** | 集成：`lead.js` 不改一行，工具正常 |

**验收**：`node --test test/bot-registry.test.mjs`

---

### T1.3 Bot 存储（1 小时）

**新建** `lib/bot/store.js`：
- `readBot(root, botId)` / `listBots(root)` / `writeBot(root, botId, bot)`
- 形状校验 `assertBotShape`（与 `state/team.js` 的 `assertTeamShape` 同风格）
- 写入门禁：`isHeld(root)` 为假抛 `read-only`

**新建** `test/bot-store.test.mjs`：

| 用例 | 断言 |
|---|---|
| 写读往返 | 逐字段相等 |
| 缺必需字段 | 抛 `invalid-bot` |
| 只读窗口 | 抛 `read-only`，文件未变 |
| `listBots` 跳过坏 JSON | 进 `skipped`，不让整个列表 500 |

**验收**：`node --test test/bot-store.test.mjs`

---

### T1.4 身份文本（1 小时）

**新建** `lib/bot/identity.js`：`identityFor({ bot, task, busyTasks, isDefault })`

**新建** `test/bot-identity.test.mjs`：

| 用例 | 断言 |
|---|---|
| 基础 | 含 `# Your identity`、Bot 名、角色 |
| persona | 出现在身份段里 |
| 默认 Bot | 含"你是默认 Bot"那句 |
| **在忙任务摘要** | 其他任务列出；**当前任务不在列里** |
| 摘要上限 | 超过 5 条折叠成"…还有 N 条" |
| 任务会话 | 含 `# This conversation` 与任务 id |
| 空 Bot 名 | 不抛，退化成一个可读文本 |

**验收**：`node --test test/bot-identity.test.mjs`

---

### T1.5 挂 section（1 小时）

**改** `index.js`：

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
```

**新建** `test/identity-section.test.mjs`（模拟 `systemPrompt.section`）：

| 用例 | 断言 |
|---|---|
| 注册 | `name` / `order` / `interpolate:false` 都对 |
| 每轮现算 | 同一个 session 两层读，`text` 被调两次（不是缓存一次） |
| 不认识的会话 | 返回 `''`，不抛 |
| 卸载 | disposer 被调用 |

**验收**：`node --test test/identity-section.test.mjs && node --test test/*.test.mjs`

---

### MVP-1 出口条件

- 全量测试绿
- `rt.locate(sessionId)` 改为走 `registry.whoOwns`（保留旧签名，内部换实现）
- 提交信息写清"这一期加了什么、废弃了什么"

---

## MVP-2：任务 = 会话

### T2.0 回执不过期（半小时）

**来源**：反思 C.2 —— `dsh-agent-teams/lib/mailbox.js:7-20` 的 `isCurrentMail`。

**新建** `lib/bot/mail.js`：

```js
export function isCurrentDelivery(task, { attemptId }) {
  if (task === undefined) return false
  if (task.attemptId !== attemptId) return false          // 换过代
  return task.status === 'claimed' || task.status === 'in_progress'
}
```

投递内容带上溯源头（与 DS-BOT 的 `[Source task X, attempt_id Y]` 同义）：

```
[任务 k_b1，第 1 代 att_91c]
拆出 token 校验模块：……
```

**为什么放在 MVP-2 而不是更晚**：并发一开，这个窗口立刻出现。
已结算 / 已换代的任务还躺在队列里，Bot 被叫醒会**重复做别人的活**。

**验收**：`test/bot-mail.test.mjs`
- 同代 + `in_progress` → 成立
- 换代 → 不成立
- 已 `completed` → 不成立（**这条是核心**）
- 任务不存在 → 不成立

### T2.1 任务存储（1 小时）

**新建** `lib/bot/tasks.js`：任务文件读写 + `activeTasksOf(botId)`（复数）

数据里带 `workKind`（反思 C.1，本期只存不判）：

```js
workKind: 'work'   // 'work' | 'requirements' | 'implementation' | 'verification'
                   //         | 'review' | 'repair' | 'integration'
```

**验收**：`test/bot-tasks.test.mjs` —— 一 Bot 三条任务，`activeTasksOf` 返回 2（1 条已结算）。

### T2.2 派单新建会话（**1 天**，原估 2 小时——评审 B-1 更正）

> **★ 这是本期的地基，不是一个小任务。**
>
> `materialize(rt, teamId, agentId)`（`materialize.js:636`）按 **agentId 复用会话**
> （`:689-709`：有活体会话就 `reused: true`）。同一 Bot 反复派单拿到的是**同一条**，
> N 条任务的 `followup` 全挤进一个 next-turn 队列 —— 那是排队，不是并发。
>
> 真宿主探针（`test/probes/p-bot-concurrency.mjs`）已证实：**宿主支持**一个 Bot 并行多条会话
> （`Q1` 两条独立 id、`Q2 overlapTicks: 1`）。障碍在我们自己的复用逻辑。

**新建** `lib/bot/spawn.js`：`spawnTaskSession(rt, { bot, task })`（完整实现见设计 §3.0）。

**四件事必须一起做**：

| # | 做什么 | 为什么 |
|---|---|---|
| 1 | `agents.create` 时把 `task` 带进 `setup`，标题 `${bot.name} · ${task.subject}` | 与 DS-BOT `openTaskPart(bot, fromSessionId, **task**)` 同义 |
| 2 | 把 `materialize.js:739-800` 的 `compose` 抽成 `composeBotSession` 复用 | 人格/能力/工具面的逻辑不重写 |
| 3 | `mayWake` 从派单闸门里**拿掉**，换成并发计数 | `mayWake` 对 `running` 答 false，会挡死第二条 |
| 4 | `task.sessionId` 独立持有，**不写回** `bot.foregroundSessionId` | 这是 I-1 |

**`materialize` 不改**：它继续服务老路径，直到 MVP-6 迁移完成。

**验收**：
- `test/bot-spawn.test.mjs`（假 rt）：两条任务 → 两个不同 sessionId，都不等于前台会话
- `test/e2e-bot-tasks.mjs`（**真宿主**）：派 2 条 → 两条**同时** `running`（不是排队）

### T2.3 结算回报前台（1 小时）

**改** `lib/delivery.js` 或结算路径：任务完成后投到 `foreground:<botId>` 对应的**当前**会话。

**注意用 `deliveryTargetOf`**：它查的是 `bot.foregroundSessionId`（Bot 当前的前台会话），
**不是**任务会话自己的 id —— 这样前台搬家之后仍然投得对。

**验收**：`test/bot-settle.test.mjs`
- 任务完成 → 目标会话 === `bot.foregroundSessionId`
- 前台会话搬过家 → 投到**新的**那个（证明按 Bot 而不是按旧 sessionId）

### T2.4 会话搬家（1 小时）

任务或前台的会话被替换时，旧的进 `segments[]`。

**验收**：`test/bot-segments.test.mjs` —— 搬家后 `whoOwns(旧sessionId)` 仍答得出来。

### MVP-2 出口条件

**必须有真宿主 e2e**：`test/e2e-bot-tasks.mjs`

```
① 建 Bot
② 派两条任务
③ 断言两条同时 running、sessionId 不同、都不是前台会话
④ 等先完成的那条结算
⑤ 断言它的结果出现在 Bot 前台会话里
⑥ 断言已结算任务的会话不再接收消息（I-3）
```

并入 `scripts/run-e2e.mjs`。

---

## MVP-3：并发控制

### T3.1 字段与默认值（半小时）

`lib/bot/store.js` 加 `maxConcurrentTasks`；`lib/bot/limits.js`：

```js
export const DEFAULT_MAX_CONCURRENT = 4
export const HARD_CAP = 16
export function maxConcurrentTasksOf(bot) { … }
```

**验收**：`test/bot-limits.test.mjs`
- 缺省 → 4；`0` / 负数 / 小数 / 字符串 → 4（回落）；`20` → 16（夹紧到硬上限）

### T3.2 调度器改闸门（2 小时）

**改** `lib/scheduler.js` 第 ④ 步：`ownedOpenTask` → `activeTasksOfBot` + 计数。

**新增** `lib/tasks.js` 的 `openTasksOf(team, botId)`（复数版，**不动**现有 `ownedOpenTask`）。

**★ 一个已存在的陷阱（实测）**：`OPEN_TASK_STATUS` 有**四种**定义

| 文件 | 定义 |
|---|---|
| `lib/tasks.js:161` | `['claimed','in_progress']` ← **占名额** |
| `lib/group.js:342` | `+pending` |
| `lib/tools/lead.js:134` | `+pending` |
| `lib/tools/member.js:108` | `+pending` |

**并发计数用前者**（`pending` 没建会话，不该占名额），"还有没有活"用后者。
**不要合并成一个常量** —— 合并必错一方。加一条用例钉住这个区别。

**为什么不动 `ownedOpenTask`**：`test/tasks.test.mjs` 有 **25 处**引用它。
本期是增量改造，清理留到 MVP-6。

**验收**：`test/scheduler-concurrency.test.mjs`
- 上限 2，派 3 条 → 第 3 条 `busy / concurrency-limit`，**且没有建会话**
- 一条完成 → 第 3 条被派
- 冷恢复（孤儿 claimed）仍然生效，且不占额外名额
- ★ `pending` 的任务**不算**占名额（这条防"合并常量"那个错）

### T3.2b `onMemberIdle` 也要改（1 小时，评审 H-2）

**评审发现**：并发闸门只改 `claimTicket` 是不够的。`lib/group.js` 的闲置边处理里还有两处：

| 位置 | 现有代码 | 并发下的后果 |
|---|---|---|
| `group.js:1417-1419` | `if (held.length > 0) → busy` | 第 1 条 work 一占上，第 2 条**永远补不上** |
| `group.js:1363-1367`（注释） | 「一次闲置边**最多**补一条……**不要**写成循环」 | 空闲时只补一条，第 2、3 条永远排不上 |

**改法**：判忙改成 `held.length >= limit`；补单改成"循环到名额满"——
**名额本身就是上界**，所以没有丢原注释"不要在一次事件里开出一串"的防护。

```js
const limit = maxConcurrentTasksOf(botOf(teamId, botId))
if (held.length >= limit) { cancelled = { reason: 'busy', detail: `${held.length}/${limit}` }; return }
let filled = 0
while (held.length + filled < limit) {
  const target = pickQueuedFor(fresh, botId, { exclude: already })
  if (target === null) break
  /* 建 work；already.push(target.id) */
  filled += 1
}
```

**验收**：`test/group-concurrency.test.mjs`
- Bot 上限 2、队列 3 条 → 一次闲置边补 **2** 条（不是 1 条、不是 3 条）
- 已有 2 条在跑 → 补 **0** 条
- 已有 1 条在跑 → 补 **1** 条

### T3.3 停驻 key 改四元组（1 小时）

**改** `lib/scheduler.js` **五处**（已实测行号）：

| 行 | 现在 | 改成 |
|---|---|---|
| `:190` | `parkedKey(teamId, agentId, attemptId)` | `parkedKey(teamId, botId, taskId, attemptId)` |
| `:308` | `claimTicket(rt, teamId, agentId, isParked, byAgentId)` | 形参改名 `botId` |
| `:606` | `store.parked.set(parkedKey(teamId, agentId, attemptId), true)` | 多传 `taskId` |
| `:819` | `isParked = (team, agent, attemptId) => …` | `(team, bot, task, attemptId)` |
| `:836` | `claimTicket(rt, teamId, agentId, isParked, byAgentId)` | 调用点同步 |

**五处必须一起改**。漏一处不会编译报错（JS），而是运行时报
`undefined is not a function`，且**只在并发第二条任务时才触发**。

**验收**：`test/scheduler-parked.test.mjs`
- 两条任务并行，A 停驻 → B 照常派（**旧实现会误挡，这条用例就是防它**）
- 同一任务换了一代（attemptId 变）→ 旧记号不再命中
- 测试文件里所有 `parkedKey(...)` 调用同步更新（改了签名不改测试会直接红，这是好事）

### T3.4 快照计数字段（半小时）

`foregroundActivity` / `busyCount` / `queuedCount` / `tasks[].activity`（设计 §2.2 的三层结构）。

**验收**：`test/snapshot.test.mjs` —— 快照数字与 `activeTasksOf` 一致。

---

## 现有测试的处置（**评审指出的隐性成本：300–400 / 1051 条断言会动**）

这是本期最大的一块"看不见的工作"。逐期处理，**不一次性重构**。

| 文件 | 影响 | 处置 | 期 |
|---|---|---|---|
| `test/session-claim.test.mjs` 等 4 个（848 行） | 全部作废（认领语义被取代） | **删除** | M1 |
| `test/tools-team-lead.test.mjs` | `team_lead` 的认领用例 | **删除** | M1 |
| `test/scheduler*.test.mjs` | `parkedKey` 签名、`ownedOpenTask` 语义 | **改断言**，不删 | M3 |
| `test/tasks.test.mjs`（25 处 `ownedOpenTask`） | 函数保留、语义不变 | **不动** | — |
| `test/web-routes.test.mjs` | 快照字段改三层 | 改断言 | M3 |
| `test/group.test.mjs` | `onMemberIdle` 行为变 | 改断言 | M3 |
| 其余（约 600 条） | 不受影响 | 不动 | — |

**迁移期的双写**：M0 完成后，`teams/*.json` 的 `tasks` 与 `tasks/` **同时存在**一段时间，
让老测试先绿；M2 之后再删 `teams/*.json` 的 `tasks` 字段。

**为什么允许双写**：一次性把 200+ 条断言改对，几乎必然改错几条，而错的那几条会伪装成
"新代码的 bug"。分批改、每批跑一次全量，能定位到具体一条。

---

## MVP-4：@ 派发

### T4.1 `routeMessage`（1 小时）

**验收**：`test/bot-route.test.mjs`
- `@Bob` → Bob
- 无 @ + 有当前 Bot → 当前
- 无 @ + 无当前 + 有默认 → 默认
- 无 @ + 什么都没有 → 空（不猜）
- ★ **`@没这个人` → 明确报错**，不是静默丢掉这条消息（评审提醒：
  静默丢会让用户以为发出去了，实际没人收到）

### T4.2 零回声（半小时）

**验收**：Bot 发言里的 `@Name` 不产生派发（复用 `group.js` 现有判据，加一条集成用例）。

> 群聊输入框的 `@` 补全属于界面，放在 MVP-5 的 T5.4。

---

## MVP-5：面板

> 原型：[2026-12-02-agent-team-bot-first-prototype.html](../prototypes/2026-12-02-agent-team-bot-first-prototype.html)（已在浏览器验证过四个界面）

**信息架构先换，再谈样式**：旧面板把"成员"当"一条会话"展示，Bot 一变多任务就没地方放。
所以 T5.0 是前提，不是美化。

### T5.0 侧栏改「先列 Bot」（1 小时）

`lib/client/index.js` 的 `SLOT_SIDEBAR` 从"一个面板入口"改成"每个 Bot 一行 + 视图入口"。

**验收**：`test/client-panel.test.mjs`
- 3 个 Bot → 侧栏 3 行 + 3 个视图入口
- 每行显示 `N/M 在跑`，数字来自快照而不是客户端计算

### T5.1 "我的 Bots" 概览（2 小时）
Bot 头卡（形象 / 角色 / 并发条）+ 它的全部任务。

**验收**：一 Bot 3 条任务（2 在跑 1 排队）→ 概览里有 3 行；排队那条显示"尚未分配会话"。

### T5.2 并发上限配置（1 小时）
数字输入 1–16，**超范围标红不夹紧**（设计 §5A.6）。

**验收**：`test/client-*.test.mjs` —— 填 `99` → 输入框带 `bad` 类，提示文案含实际值与范围。

### T5.3 形象位 `face()`（1 小时）

**这是为"数字人/宠物"留的接口**（设计 §5B）。现在渲染的是**形象位**（`face()` 产出一个带
`--h` 色相的元素，内容可换）；全站出现 Bot 的地方（侧栏/头卡/群聊/任务行/设置）都调它，
**不许各写各的**。

**验收**：`test/client-bot-first.test.mjs`（`face` 相关断言 61 条）
- 给定 `{ id, name }` → 渲染出形象位，且 `--h` 色相稳定（同 id 同色）
- `size` 参数产出对应的 `face sm|md|lg` 类名
- **尺寸来自 CSS 令牌**：用例断言用的是 `--avatar-*` 变量，不是硬编码像素

### T5.4 群聊 `@` 补全（1 小时）
输入 `@` 列出 Bot，带并发读数；底部固定"不 @ 时默认 Bot 回话"。

**验收**：输入 `@B` → 列表只剩 Bob；点选后输入框变成 `@Bob `。

### T5.5 侧栏进度摘要（1 小时）

**来源**：反思 C.3 —— `activity-model.js:114-127` 的 `teamProgressSummary`。

侧栏每个 Bot 行不能只写 `2/4 在跑`，还要说**在跑什么**：

```
Bob   2/4 在跑
      拆 token 校验、补测试
```

最多 2 条，多了用 `…`。空着的时候不显示第二行（避免布局跳动）。

**为什么值得做**：4 个 Bot 都写 `2/4`，你不知道该点谁。

**验收**：`test/client-panel.test.mjs`
- 2 条在跑 → 显示两条标题，用 `、` 连接
- 3 条在跑 → 只显示前两条 + `…`
- 0 条在跑 → 不出现第二行

### T5.6 无依赖时用并行网格（1 小时）

**来源**：反思 C.4 —— `activity-model.js:129-134` 的 `usesParallelTaskGrid`。

```js
export function usesParallelTaskGrid(tasks) {
  const ids = new Set(tasks.map(t => t.id))
  return tasks.every(t => t.dependencies.every(d => !ids.has(d)))
}
```

全部无依赖 → 铺满宽度的网格（每格显示 Bot 名 + 并发读数）；有依赖 → 保持列式 DAG。

**为什么**：一个 Bot 同时跑 5 条互不依赖的任务，全堆在第 0 列既丑又看不出"并行"。

**验收**：`test/client-tasks.test.mjs` —— 5 条无依赖 → 网格类名；1 条有依赖 → DAG 类名。

---

## MVP-6：迁移

### T6.1 `planMigration` + 备份（1 小时）

**新建** `lib/bot/migrate.js`：`planMigration(team)` → `{ bots, tasks }`（设计 §6）。

**关键纪律**：
1. 写 `bots/` 之前把整个 `agent-team/` 复制成 `agent-team.backup-<ts>/`
2. `bots/` 已有文件 → 跳过（幂等）
3. `teams/*.json` 原样保留（只读），回滚 = 删 `bots/`
4. 失败只 `warn`，不阻断启动

### T6.2 幂等执行（半小时）

**验收**：`test/bot-migrate.test.mjs`
- 老团队 → bots 数量正确、Lead → `isDefault: true`
- 二次执行跳过（幂等）
- 备份目录存在
- 迁移失败只 warn，插件仍启动

---

## 全局验收（每期都跑）

```bash
cd plugins/dsh-vyra-agent-team
node --test test/*.test.mjs
node scripts/run-e2e.mjs
node ../../scripts/check-installable.mjs
node scripts/build-client.mjs --check
```

## 依赖关系

```
M0 ──▶ M1 ──▶ M2 ──▶ M3 ──▶ M5
              └──▶ M4 ──┘
M5 ──▶ P2 数字人（不阻塞任何一期）
```

**严格串行 M0→M1**：M1 的 `registry` 要读 `bots/` 与 `tasks/`，两者在 M0 才有。
**M3 与 M4 可并行**（一个改调度、一个改路由）。
**M5 的 T5.3（`face()`）不依赖后端**，可以和 M0 同时开工。

## 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 反查表没建好 → 身份为空 | Bot "失忆" | `identityOfSession` 返回 `''` 而不是编造；加一条"不认识的会话不崩"用例 |
| 任务会话泄漏到前台（I-3 破） | 最隐蔽的 bug | `whoOwns` 里硬判 `isActiveTask`；专门用例 |
| 并发上限放开后会话暴涨 | 宿主撑不住 | `HARD_CAP = 16`；快照里显示排队数 |
| 迁移写坏老数据 | 用户丢团队 | 迁移前整目录备份；`teams/*.json` 只读不删；失败不阻断 |
| 又一次方向错 | 重复上一轮的返工 | 每期只加一件事，每期跑 e2e；偏差时损失限于当期 |