# ds-bot 0.4.3 架构报告（代码考古 / 只读分析）

> 分析对象：`C:\Users\75791\.dsh\profiles\desktop\node_modules\ds-bot`（version 0.4.3，Apache-2.0，conda-free 的 npm 安装产物）
> 分析方法：只读源码，**未修改任何文件**。所有行号以安装产物为准；`entry.js`/`index.js` 各版本的差异不影响结论方向。
> 
> **编码说明**：产物里多处中文字面量已被转码弄乱（例：`tools.js:1080` 的 `zh: '鏂?Bot ...'`、`prompt.js:8` 的 `#W鈥?`），**一律以代码逻辑（正则、状态分支、控制流）为准**；凡结论依赖受损文本的地方，下文会标注「源文件该处编码损坏，按逻辑推断」。

---

## 0. 总览：ds-bot 是什么

一句话结论：**ds-bot 是"把一组 DSH root Session 当作常驻 Bot 来编排"的 harness 层**——它不新增 Session 事件类型，不在 Session 里塞私有消息，而是把"谁对谁说了什么、谁在等谁"全部搬到一个独立的 SQLite 协调库 + 一个 JSON 团队文件里，Session 本身只负责"说话"。

- 插件入口 `plugin.js` → `index.js` 的 `createRuntime()`；`inject` 声明 8 个 DSH 服务：`llm, tools, systemPrompt, sessionController, sessions, sessionTitle, workspaceRegistry, connection`（`src/host/entry.js:4`）。
- 60+ 个模块按固定顺序 `install(rt)`，每个模块把函数挂到共享的 `rt` 对象上（`index.js:95,105-124`）。模块**互不 import**，只通过 `rt.xxx` 运行期调用。
- 三个存储层：`state.json`（团队名册，on... 见第 2 节）、`coordination.sqlite`（work/call/wait 账本）、`ledger/*.jsonl`（对话记录，append-only）。

---

## 1. 一个 Bot 到底是什么？

**结论：Bot 不是一个对象，而是"一条逻辑身份 + 一条当前 root Session + 若干历史分段 + 若干旁路 Session"的绑定关系。对外 1 : N（分段），对并发工作再加 M（后台任务 / 群成员 Session），但在任一时刻 Bot 的"主对话"只有一条 Session。**

### 证据
- `store.js:40`：`bots: {}` 是个 map，每个 bot 记录体型见 `roster.js:469-487`。
- `store.js:1082-1116`：`indexSessions()` 把 `bot.id`、`chatOf(botId)`（当前 Session）、`bot.segments`（历史分段）、`bot.tasks[].sessionId`（后台任务）分别登记进 `chatOwners / taskOwners / pastOwners`。
- `store.js:1002-1013`（注释即设计文档）：
  > "A Bot's id is the Session id of its first own-chat segment and never changes; `bot.sessionId` is the current one, and `room.sessionId` the group's. Earlier segments ... are archived and stay readable."
- `store.js:1042` `const chatOf = botId => sessionIdOf(botOf(botId)?.sessionId) ?? botId`——**bot.id 就是它第一个 Session 的 id，且永不改变**；`bot.sessionId` 才是"现在说话的那条"。
- `store.js:1138-1151`：`selfOf(id)` / `isBotSession(id)` / `isTeamSession(id)`——Session→Bot 的反查表，`chatOwners ∪ groupOwners ∪ pastOwners`。

### 机制
一个 Bot `B` 拥有的 Session 槽位（**四种，不是三种**）：

| 槽位 | 存在形式 | 建在哪 | 归属表 |
|---|---|---|---|
| **① 自己的 chat（前台）** | `bot.id` = 首个 Session；当前段 `bot.sessionId`；历史段 `bot.segments[]` | `roster.js:328-345 createSession()` → `ctx.sessionController.create({workspaceId\|cwd, agentPreset})` | `chatOwners`（当前）/ `pastOwners`（历史段） |
| **② 群里的成员身份** | `room.sessions[botId]`，**每个群一个隐藏 Session**，群被删/成员被移走即归档 | 成员在群里第一次说话时建（`groups.js groupSessionFor`） | `groupOwners` |
| **③ 背景任务（task）** | `bot.tasks[].sessionId`，可再有 `task.segments[]` | `bot-tasks.js`（`task_start`、`spawnBotHandoffTask`） | `taskOwners`（活跃）/ `pastOwners`（已结束） |
| **④ 群自己的 relay Session** | `room.sessionId`，一个"只转发"的 Session，几乎不参与对话 | `roster.js:1000 createSession(title)`（不传 bot，无 preset） | `roomOwners` |

- **分段（part/segment）机制**是理解 Bot 的关键：长对话在上下文阈值处"搬家"到一条全新 Session（`parts.js:3102 startSwitch` → `parts.js:3250 runSwitch` → `parts.js:3362 moveOn`），旧 Session 被 `workspaceRegistry.archiveSession(..., {stopActivity:true})` 归档但仍可读（`parts.js:3278-3283`）。**搬家前会写"交接便签"**（handoff note，落在 `<home>/segment-notes/`，`store.js:48-125`）。
- 因此：**同一个 Bot 的"对话连续性"是插件自己维护的假象**——DSH 只看见一串互不相关的新 Session，而模型通过交接便签 + 最近消息获得连续感。

### 设计要点 / 坑
- ✅ **身份与载体解耦**：`bot.id` 稳定、`bot.sessionId` 可漂移，所有"引用一个 Bot"的地方都用 `bot.id`。这是长生命周期 agent 的必要设计。
- ⚠️ **map 是四重反查表**（`chat/task/group/past`），每次 `save()` 都全量重建（`store.js:902 indexSessions()`）。Bot 数量少时无所谓，规模上去了是 O(N) 重建。
- ⚠️ **群成员 Session 是"复制品"**：成员在群里和在自己 chat 里是两份上下文（`store.js:1002-1005` 注释坦言"a group turn never re-reads the member's private context"）。模型在群里不知道自己在私聊里说过什么，这是产品级取舍。

---

## 2. 状态持久化：state.json + 锁 + adoptLiveWork

**结论：三层数据、三类一致性策略——`state.json` 用"单写者文件锁 + 原子 rename"；`coordination.sqlite` 用 SQLite 事务；`ledger/*.jsonl` 用"append-only + 每书一个写队列"。重启时 `adoptLiveWork()` 通过 DSH 的 `deliveryStatus` 幂等判据把"中断的投递"逐个对账，而不是盲目重发。**

### 证据

**state.json 完整顶层键**（`store.js:40` 初始化 + 后续 `adopt()` 补键）：

| 键 | 含义 | 证据 |
|---|---|---|
| `version: 1` | 结构版本，`!==1` 即判"更新版写的，拒绝加载" | `store.js:294-299` |
| `lastSeenVersion` | 上次运行的插件版本（用于发布说明） | `store.js:317-325` |
| `workspaceId` | 团队工作区 id | `index.js`/`store.js:311` |
| `mainBotIds: string[]` | Main Bot 列表（可多个，第一个是主） | `store.js:507-513` |
| `bots: Record<id, Bot>` | Bot 名册 | `roster.js:469-487` |
| `rooms: Record<id, Room>` | 群聊 | `roster.js:1009-1021` |
| `agents: Record<id, Agent>` | "团队的那一个普通 DSH Agent"（非 Bot） | `agents.js:9-14` |
| `sections: []` | 侧栏分组 | `store.js:515-527` |
| `privateArchives: []` | 私有 Bot 的归档 | `store.js:514` |
| `capabilities: {items}` | 共享 MCP/skill/pack 库 | `capabilities.js`/`store.js:353-359` |
| `plugins: {slots,enabled,offFor,custom,snapshots,sources,knownPrefixes}` | 插件槽位与每 Bot 开关 | `store.js:334-345` |
| `exchanges: []` | **LEGACY** 直连对话记录（迁到 ledger 后清空） | `delivery.js:151-185` |
| `exchangeTurns: Record<sid, number[]>` | 哪些 turn 是"Bot 之间私聊"（UI 隐藏） | `turns.js:608-621` |
| `works / closedWorks / pairLoops / workSeq` | **LEGACY** 旧 work 结构（SQLite 取代） | `store.js:549-552` |
| `requests / questions / views / closedCards / closedCardSeqs` | 卡片与去重请求 | `store.js:553,571-573` |
| `prefs / switching / contextParts / revision` | 偏好、正在搬家标记、上下文分段、写序号 | `store.js:899-940` |
| `retiredParts` | 待归档的旧 part（迁移遗留） | `store.js:443,677-740` |
| `roomBatches / roomReports` | **LEGACY** 群批处理 / 回执 | `store.js:554-563` |
| `imReplyOrigins` | IM 渠道回信源 | `store.js:565-570` |
| `computer / localAgents / whaleStored …` | 电脑操作、本地 CLI、迁移标记 | `store.js:332-345,536-544` |

**写入策略（`store.js:899-980`）**
- 单写者：`home-lock.js` 提供 `state.lock` 文件锁；非持有者进入 **read-only 模式**，`readOnly()` 返回一段人话原因（`store.js:255-260`），所有写操作被拒（`channel.js:660-664` 对非只读端点直接 `bot/read-only`）。
- 原子写：`writeFile(temp, snapshot, {encoding:'utf8', flush:true})` → `replaceFile(temp, statePath, ensureLock)`（`store.js:961-963`）；`replaceFile` 对 Windows 的 `EPERM/EACCES/EBUSY` 重试 6 次（`files.js:7-26`）。
- 合并写：`queued ??= queueWrite()`——**并发 save 合并为一次写**，快照在该写真正执行时取（`store.js:905-909`）。
- 双重版本检查：写前 `ensureLock()` 检查锁归属 + `lockEpoch`（adopt 递增）；文件被外部改过则抛 `ELOCKLOST`（`store.js:942-956`）。
- 读失败不静默覆盖：JSON 解析失败先 `copyFileSync` 备份成 `.broken-<ts>`，然后 `stuck` 置位 → 整个 host 变只读（`store.js:280-300`）。

**ledger（`ledger.js`）**
- 一本书一个文件 `<home>/ledger/<book>.jsonl`，**只 append**；"已投递/已答复"是另一条事件记录，不改旧行（`ledger.js:1-4` 注释）。
- 每本书一个 `writing` 队列串行化写入（`ledger.js:254-291`）；写失败会**把内存记录回滚并打 `torn` 标记**，下一行前置 `\n` 避免粘行（`ledger.js:257,266-281`）。
- 只读窗口做**增量尾部读取**（比较 inode/size，只读新增字节），最多缓存 32 本 / 32MB（`ledger.js:130-183,19-21`）。

**协调库（`coordination-db.js`）**：`work / call / wait / inbox / messages` 全部在 SQLite，事务内完成"建子 work + 建 call + 建 wait + 塞首消息"（`handoffs.js:403-532` 注释与实现）。

**重启收养 `adoptLiveWork`（`resume.js:171-357`）**
1. `adoptLiveTurnMaps()`：从 `ctx.get('agents').list()` 里找出 `status==='running'` 的 Session，重建 `turns.js` 的 `live` 内存表（`turns.js:399-437`）。
2. 只读窗口直接返回；否则跑 `migrateLegacyToCoordDb()`。
3. **清理孤儿审批 wait**：重启后已不存在的 approval 会话，把 `required` wait 标 cancelled，否则整条 work 永久死锁（`resume.js:207-247`）。
4. 给每个 Bot `ensureForegroundWork` 并 rebind 到最新 Session（`resume.js:249-263`）。
5. 对每条 `listInterruptedWorks()`：用 `work.activeDeliveryKey` 或 `activeTurn` 调 `queryDeliveryStatus()`（DSH 的 D2 能力），再 `reconcileDeliveryStatus()` 判 `adopt_live / settled / failed / stopped`（`resume.js:273-343`）。查不到投递凭证的才 `requeueInterruptedWork`（`resume.js:297-306`）。
6. 最后 `reconcileTasksAfterRestart` → `settleRoomBatches` → `reconcileApiRuns` → `kickScheduler`（`resume.js:346-352`）。

### 设计要点 / 坑
- ✅ **"重启不是重放"**：用投递幂等键向 DSH 反查"这条消息到底进没进模型"，再决定 adopt/结算。这是本插件最硬的一块工程。
- ✅ 状态分三档：**小而热**（state.json）、**结构化并发**（SQLite）、**只追加对话**（jsonl）。别把三者塞进一个文件。
- ⚠️ `state.json` 是**全量重写**：任何一次 `save()` 都序列化整个 state（含所有群日志、Bot 偏好）。为此他们把长文本外置（segment-notes、ledger、群行 `keepGroupLine`），并截断 `exchanges`（`store.js:937`）。如果新插件也有大体量状态，必须学这套外置。
- ⚠️ **多主机（Web + Desktop 同时开）会被降级成只读**，这是个显式的产品限制而非 bug。新插件若也持有单写文件，请复刻同一模式，否则两个窗口互踩。
- ⚠️ 模块装载顺序有硬约束（`index.js:88-95` 注释）：`store → contextRuntime → coordinationDb → ledger → dshAdapter` 必须最先，否则后面的模块拿不到 `rt.coordDb`。

---

## 3. 消息如何投递：从 `delegate_work` 到"B 的模型看到这句话"

**结论：Bot 间投递走"SQLite 信箱 + 单一调度泵 + `agent.followup()`"。`agent.followup` / `agent.steer` / `agent.appendNote` 是同一套 DSH inbox API 的三种车道：nextTurn 唤醒 / nextStep 打断 / 不唤醒静默。`sessionController.prompt()` 只用于"用户（或 UI）发话"，绝不用于 Bot 之间。**

### 证据：完整调用链

```
A 的模型调用 delegate_work                               tools.js:621-751
 ├─ 解析 target / 校验 loop / 隐私 / 群分支               tools.js:648-729
 └─ dispatchDelegation(...)                              tools.js:361-576
    ├─ rt.openCall(...)  ← 一个 SQLite 事务里建：
    │    childWork(kind=task|room_work) + call + wait(call) + inbox(request)
    │                                                    handoffs.js:406-532
    │    循环检测：upstreamOf() 命中即抛 coordination/wait_cycle  handoffs.js:442-450
    └─ rt.kickScheduler({botId, workId, throwOnError:true})   tools.js:526
        └─ dsh-adapter.js:1015-1107 单一泵
           └─ claimAndDispatch → rt.coordDb.claimReady({...})  dsh-adapter.js:1057-1062
              └─ dispatchClaimedWork(claim)                dsh-adapter.js:769-1011
                 ├─ 1:1 活跃占用检查（activeClaims / excludeSessionIds）
                 ├─ beginDeliveryAttempt() → deliveryKey   dsh-adapter.js:837-842
                 ├─ ensureCapabilities(sessionId)          dsh-adapter.js:858
                 ├─ agent = await rt.resolveAgent(sessionId)（= sessionController.resolveAgent）
                 ├─ 静默 note: agent.appendNote(...)       dsh-adapter.js:872-890
                 └─ 唤醒消息: createUserMessage({content, source})
                     agent.followup(message, {idempotencyKey})   dsh-adapter.js:945-950
                        （steer 仅在 payload.steer===true 且 CLI 支持时）
                 └─ await ctx.sessions.flush(agent.session)      dsh-adapter.js:952
```

之后：
- **B 的模型真正看到文本**是 DSH 把这条 user message 放进 B 的 Session 上下文时；插件在 `turns.js:1273` 的 `session/event` → `user/message` 里拿到确认，并 `notifyTurnLifecycle({type:'turn/user-message'})` 让 SQLite 记 `ackInboxSeq`（`dsh-adapter.js:1116-1136`）。**"入库"与"入模"是两件事，中间隔着 DSH 的 commit。**
- B 结束时，`turns.js:1538-1926` 的 `turn/end` 分支计算结果、`rt.answerText()` 汇总、`settleWork(outcome:'done')`，写 `resultMeta.renderedText`（带 `[Work #W12 completed by ...]` 头，`dsh-adapter.js:1242-1244`）并 `kickScheduler` 唤醒 A。

### 三条车道对比（`delivery.js:230-402` + `dsh-adapter.js:461-545`）

| API | 语义（DSH） | ds-bot 里的用途 | 代码 |
|---|---|---|---|
| `agent.followup(msg, {idempotencyKey})` | 进 **nextTurn** 队列：等当前 turn 结束再开新 turn | **默认的唤醒投递**：Bot 间请求、结果回传、群消息、kickoff | `delivery.js:385-386`、`dsh-adapter.js:949`、`groups.js:3610` |
| `agent.steer(msg, {idempotencyKey})` | 进 **nextStep** 队列：当前 turn 的下一个 step 就插入 | 仅在"对方正在跑、消息需立刻进入其当前工作"时用：`delivery({steer:true})`、群里成员忙时（`groups.js:2280 steer: busy`）、`when:'now'` 的旧路径 | `delivery.js:385`、`groups.js:2280` |
| `agent.appendNote(msg, {idempotencyKey})` | **不唤醒**，只在下一次进入模型时随上下文附带 | 静默通知：`note_bot`、`cancel_work` 的取消说明、`stop_bot` 的停止原因、协调库里的 `kind='note'` 行 | `dsh-adapter.js:461-545`、`tools.js:989-999,1045-1052` |

能力探测在 `dshCapabilities(agent)`（`dsh-adapter.js:329-345`）：`zeroWakeNote / idempotency / beforePrompt / beforeSend / yieldTurn`。DSH 不支持 `appendNote` 时**降级**为"SQLite 里存 note 行 + 在 `agent/pre-step` 的第一步把未读 note 前置进 messages"（`dsh-adapter.js:393-458`）。

### 是否用了 `sessionController.prompt`？

**用了，但只用在一个地方，而且不是 Bot 间投递。**
- `channel.js:1784-1798`：`sendUser()`（用户从 UI/IM/API 发消息）→ `ctx.sessionController.prompt({requestId, sessionId, mode:'queue'|'steer', content})`，`steer` 不可用时回退 `queue`。
- `dsh-adapter.js:365-368` 明确写了反向结论：
  > "On official `0.2.2-rc.5` (no `beforePrompt` capability), DS Bot **never wraps or patches `sessionController.prompt`** — foreground isolation uses the public `agent/inbox/inserted` handoff path."
- `turns.js:1956-1993` 唯一的 `prompt` 介入是**只读包一层**捕获异常、给错误加 `details.reason`，不改语义。

### 设计要点 / 坑
- ✅ **"Bot 间消息 ≠ 用户消息"**：Bot 间一律走 `agent.followup/steer/appendNote`，用户发话才走 `prompt`。这条界线让"人在环"与"agent 协同"可以各自演进。
- ✅ **静默 = 不唤醒**，但消息仍要在"入模时"出现。`appendNote` 就是这个语义；没有它时用 pre-step 注入兜底。
- ⚠️ **双层可观测性要求**：投递成功 ≠ 模型看到。必须同时追踪"SQLite 发件记录"与"DSH turn 事件里的 `user/message`"，否则重启时无法判断该不该重发。
- ⚠️ `agent.steer` 打断会让当前 turn 被 abort；ds-bot 为此专门做 `STEER_CUT` 记载（`turns.js:1544-1546`）把已说出的文本 carry 到新 turn。**新插件若也用 steer，必须处理"被打断的 turn 已产出的内容"。**

---

## 4. 协调调度器：work 状态机与单一泵

**结论：work 有 7 个状态；就绪与否由 SQLite 里的 `status + 未读 inbox + open required waits` 联合判定；调度是"事件驱动的单一异步泵"（`pumping` 单例 + 待办集合），不是定时轮询。父 Bot 等子 Bot 结果时是"结束轮次"，不是"挂起等待"。**

### 状态与转移

状态集合（`handoffs.js` 全篇 + `groups.js:69`）：`idle`、`queued`、`running`、`waiting`、`paused`（含 `needs_verification`）、`done`、`failed`、`stopped`。
`TERMINAL_STATUSES = new Set(['done','failed','stopped'])`（`groups.js:69`）。

| 从 | 事件 | 到 | 证据 |
|---|---|---|---|
| — | `createWork(status:'idle')` + `createCall` + `receiveMessage(kind:'request')` | `idle` 且 inbox 非空 → **可被 claim** | `handoffs.js:461-485,492-522` |
| `idle` | 泵 `claimReady()` | `running`（内存 activeClaims） | `dsh-adapter.js:1057-1064` |
| `running` | turn 正常结束且**无** open required wait / 无跑着的 job / 无审批 / 无子 agent | `done` + `settleWork` | `dsh-adapter.js:1322-1382` |
| `running` | turn 结束但仍有 required wait / job / 审批 / 子 agent | `waiting`（`yieldWork nextStatus:'waiting'`） | `dsh-adapter.js:1323-1335` |
| `running` | `turn/yielded` 或 `kind==='foreground'` | 回到 `idle`（`yieldWork`） | `dsh-adapter.js:1272-1279` |
| `running` | `turn/failed` | `failed`（`settleWork`），若是"需要用户修"的失败码则暂停其余排队 work | `dsh-adapter.js:1280-1312` |
| `running` | `turn/aborted` | `stopped` | `dsh-adapter.js:1313-1321` |
| 任意活动态 | 用户/上层 `cancel_work` / `abortWorkExecution` | `stopped`（级联子 work） | `handoffs.js:717-764`、`dsh-adapter.js:1503-1542` |
| 任意活动态 | `pauseWork(status:'paused'\|'needs_verification')` | `paused` | `handoffs.js:766-771`、`resume.js:314-323` |
| `paused` | `resumeWork` | 重新入队 + `kickScheduler` | `handoffs.js:773-789` |
| 任意活动态 | 目标 Bot/群被删、放弃等待、重启不可恢复 | `stopped`（带 `[Waiting given up]` 说明文本） | `handoffs.js:857-928`、`1182-1212` |
| `idle/waiting` | 进程重启 | 由 `reconcileDeliveryStatus` 决定 → `adopt_live`(继续跑) / `queued`(重排) / 结算 | `resume.js:273-343` |

**优先级**：`priority: 'interactive'`（`when:'now'`）vs `'background'`（`when:'queue'`），见 `tools.js:437`；前台 work 固定 `'foreground'`（`tools.js:401`）。`claimReady` 里还有 `respectWorkspaceLock`、`excludeWorkIds`、`excludeSessionIds`（`dsh-adapter.js:1057-1062`）——**work 级、Bot 级、Session 级、工作区级四层互斥**。

**ready 判定**（在 `coordination-db.js` 的 `claimReady` 里，被 `dsh-adapter.js:1057` 调用）：状态可跑 + 有未读唤醒消息 + 无阻塞的 open required wait + 未被别人 claim。调度器侧再加两条软约束：
- `collectBusySessions()`：一个 Session 同时只能有一个 claim（`dsh-adapter.js:761-767,818-821`）；
- CLI 引擎的 `exclusiveWorkspace`：同一 Bot 同一目录只跑一个（`dsh-adapter.js:822-830`）。

**`kickScheduler` 的触发点**（全部是"状态刚变化"的时刻，不轮询）：
`dispatchDelegation`（`tools.js:526`）、`ask_back`（`tools.js:818-819`）、`answer_work`（`tools.js:896-898`）、`cancel_work`（`tools.js:962`）、`closeWork`（`handoffs.js:840-842`）、`abandonWork`（`handoffs.js:924-926`）、`forgetBot`（`handoffs.js:1210`）、`resumeWork`（`handoffs.js:785-787`）、每类 turn 结束后 `queueMicrotask(() => kickScheduler())`（`dsh-adapter.js:1216-1218,1365,1401`）、`abortWorkExecution`（`dsh-adapter.js:1540`）、`adoptLiveWork` 收尾（`resume.js:352`）。

**泵实现**（`dsh-adapter.js:1015-1107`）：`pendingPumpAll / pendingWorkIds / pendingBotIds` 三个待办集合 + `pumping` 单例；`while` 循环每轮取快照、清空集合、按批次（`maxBatch = 64`）逐个 claim+dispatch。**同一时刻只有一个泵在跑**，新触发只是往集合里加东西。

**阻塞语义（关键）**：
- `dispatchDelegation` 的回执直接告诉模型（`tools.js:543`）：
  > "Delegated work #W12 to B. Its result returns automatically and closes the work when done; **do not wait or poll**."
- `tools.js:546` 更明确："When you have handed on everything, **end your turn**: each completed sub-work brings you back..."
- 即：**父 Bot 不挂起，它结束当前 turn；子 work 完成后由泵把结果作为一条新的 user message 投回父 Session，开启新的 turn。** 同一个 Bot 的多个子 work 全部回来后，`answerText()`（`handoffs.js:979-1014`）把它们拼成一份"交付包"给上级。

### 设计要点 / 坑
- ✅ **"结束轮次而不是挂起"** 是本架构最重要的可伸缩性决定：没有任何进程内的 promise 在跨 turn 等待，重启后状态全在 SQLite 里。
- ✅ 单一泵 + 三集合去重，天然避免"多处触发导致双投递"。
- ⚠️ **`maxBatch = 64`** 意味着一次泵最多派发 64 个 work；大量并发时靠后续触发补。规模更大的实现要评估这个上限。
- ⚠️ 群里的 work 被泵**主动跳过**：`kind==='room_work' && originKind==='group'` 一律 `yieldWork(nextStatus:'waiting')`（`dsh-adapter.js:773-784`），群编排归 `groups.js` 的 relay 管，**绝不能绕开 relay 直投**（`resume.js:276-278` 同义）。
- ⚠️ 循环检测有两层：Bot 级（`upstreamOf`，`handoffs.js:442-450`）与 work 级（`detectWaitCycle`，`room-message.js:118-139`）。缺一个就会出现 A→B→A 的活锁。

---

## 5. 轮次与状态：live、空闲、阻塞、失败分类

**结论：`live` 是**纯内存**的"这个 Session 现在这个 turn 在干什么"表，专为 UI 与超时判定服务，永不落盘；运行/空闲/阻塞分别由"进程内 turn 事件"、"DSH agent.status"、"SQLite wait 图 + `bot.blocked`"三种来源判定；失败分成"用户能修的阻塞码（暂停 Bot）"与"自动暂停码（防跑飞）"两类。**

### 证据
- `turns.js:256-257`：
  > "**@type {Map<string, {turn?, pending?, pendingText?, info?, texts:string[], opened?, ...cut?, ...}>}**"
  - `live` 是 `Map<sessionId, entry>`；注释明确 "Process-local: it is rebuilt from live events and **never saved**"（`turns.js:519-520` 说的是 `activity`，同理适用）。
- entry 的关键字段（`turns.js:1197-1271` 的 `turn/start` 与各处赋值）：`turn`（DSH turn 号）、`since`、`info`（本 turn 的触发源 source）、`texts[]`（已产出的助手文本）、`shown`、`step`、`toolCount`、`workToolCount`、`uiToolCount`、`calls`（进行中的工具调用）、`cut`（被 steer 打断标记）、`carry`（打断后要延续的内容）、`joined` / `later`（turn 期间并入/待回传的请求）、`askedBackWork`、`usage`、`switched`。
- 判定：
  - **运行中** = `rt.live.get(sessionId)?.turn !== undefined`（`handoffs.js:1243`）。
  - **空闲** = 不在 live（`turn` 已清）且 DSH `agent.status === 'idle'`（`parts.js followPreset` 用 `agent.status`）。
  - **阻塞（blocked）** = `bot.blocked` 字段存在（`turns.js:887-900 blockBot`）或某个 work 处于 `paused/needs_verification` 且有 open wait（`handoffs.js:1255-1272`）。
  - **"等到"** = `waitingView()`：有 open `call`/`ask` wait、持有者非 running 且未在跑 turn（`handoffs.js:1096-1122`）。
- 恢复：
  - `adoptLiveTurnMaps()` 从 DSH 正在跑的 agent 重建 `live`，用 `RECOVERED_TURN` 占位（`turns.js:399-437`）。
  - `resumeBot()`：用户点"继续"→ 若有未发 kickoff 先发；否则用 `deliver({role:'continue'})` 让模型"回答用户最后一条未答复的消息"（`turns.js:1012-1027`）。
  - `unblockBots({ref, signedIn, keyed})`：**当用户补了密钥/登录后自动解除阻塞**（`turns.js:908-920`）——这是"用户修好即自愈"的机制。

### 失败分类
| 类别 | 集合/常量 | 后果 | 证据 |
|---|---|---|---|
| **用户才能修的阻塞** | `BLOCKING_CODES = {MISSING_CREDENTIAL, INVALID_CREDENTIAL, AUTH, QUOTA, ACCOUNT_QUOTA, ACCOUNT_SIGN_IN_REQUIRED, ...}` | `bot.blocked = {code,status,requestId,provider,at}` 落盘；同 Bot 其余排队 work 立即 `failed`（不再往死 Bot 里灌）；进 Inbox 的 `fix` 组 | `turns.js:20,887-900`；`dsh-adapter.js:1296-1312`；`inbox.js:17,159-169` |
| **自动暂停（防跑飞）** | `TURN_PAUSED_LOOP`：连续全错步 `CONSECUTIVE_TOOL_ERROR_PAUSE`、重复相同工具调用 `REPEAT_TOOL_CALL_PAUSE`、两步循环 `REPEAT_TOOL_CYCLE_PAUSE` | 抛 `LlmError(code:'TURN_PAUSED_LOOP')` 中止当前 turn，用户点 Continue 用"换个思路"的提示继续 | `turns.js:974-1007,1019-1021` |
| **上下文溢出** | `CONTEXT_WINDOW_EXCEEDED` / `overflowFailure` | 触发搬家（新 part）而非失败 | `turns.js:1603-1605`；`parts.js:3102` |
| **输出被截断** | `reason.kind === 'max-tokens'` | 把文本标注为 `[cut off at the model's output limit]`，仅告警不阻断 | `turns.js:1635-1643,1698` |
| **模型/路由失效** | `NO_ADAPTER` / `UNKNOWN_MODEL` / `HOSTED_ENGINE_ROUTE` | 自动重施模型选择（`reapplyModel` / `selectRoomSession`） | `turns.js:1607-1627` |
| **会话丢失/日志损坏** | `session/not-found` 与磁盘上确有 `.jsonl` 时升级为 `session/log_unreadable` | **fail closed**：work 转 `needs_verification`，绝不假装 `not_found` 再跑一遍 | `dsh-adapter.js:547-611` |
| **投递状态不可读** | `delivery_status_unreadable` | work 转 `needs_verification` | `dsh-adapter.js:986-999` |

### 设计要点 / 坑
- ✅ **"用户能修的错误"要能被机器识别成同一类**，才能做到"补上 key 自动解封 / 同 Bot 其余工作不再排队等死"。
- ✅ 防跑飞用**硬信号**（连续错误步、重复调用签名），不用文本启发式。旧版的 `pairLoops` 已被显式废弃为 no-op（`handoffs.js:1076-1083`）。
- ⚠️ `live` 是进程内的，进程重启即失效——所以任何"根据 live 做决定"的地方都必须能容忍空表；恢复逻辑集中在 `adoptLiveTurnMaps`。
- ⚠️ **fail-closed 优于 fail-open**：会话读不出来时宁可停在 `needs_verification` 等用户看，也别重跑（重跑 = 重复副作用）。

---

## 6. 群聊机制

**结论：群是一个"有 relay Session 的调度器"——用户消息先进群 Session，群 Session 被强制只调用 `group_relay`，relay 起一个 round，round 里有多个 slot（每个成员一个），slot 并行或按序开跑；`[PASS]` 是"说完了但没话说"，不是错误。**

### 证据

**群的两层 Session**：`roomId` 本身 = 群的 relay Session（`roster.js:1000`），每个成员另有 `room.sessions[botId]`（`store.js:1002-1013`）。
**relay 的 prompt 是硬编码的单工具指令**（`prompt.js:100-106`）：
> "This conversation is a group chat ... You are only the relay, not a participant. For every new user message: **call group_relay exactly once** with no arguments, then end your turn with an empty reply."

`group_relay` 工具本体：`groups.js:3310-3339`——取 `rt.roomInbox` 里的待转发帖、写一个 ledger `anchor`、然后 `startRound()` / `joinRound()`，最后 `yieldToolTurn(exec,'group_relay')` 结束 relay 这一轮。

**谁先答：`openingCall()`（`groups.js:2816-2859`）** 是唯一的"点名"判定函数，把每一帖分类成 `visible / invite / call / result`：
- 用户消息 → `mentionsIn(text)` → `resolveUserInvite({members, adminId, mode, mentions})`（`room-message.js:83-99`）。
- **`admin` 模式**：`mentions.found.length>0` 时只唤醒被 @ 的人（`room-message.js:86-88`）；**没有 @ 且 `mode==='admin'` 且有 admin 时只唤醒 admin**（`room-message.js:89-91`）；否则全体（有序）。
- **`everyone` 模式**：有序唤醒全体（admin 优先）（`room-message.js:92-98`）。
- `ROOM_MODES = ['everyone','admin']`，缺省 `'admin'`（`roster.js:1017`、`store.js:604-609` 迁移逻辑）。
- Bot 发言默认**零回声**：`openingCall` 对没有显式 `route` 的 Bot 帖直接返回 `[]`（`groups.js:2852`），正文里写 `@Name` **不会**创建新唤醒（`room-message.js:101-111,105`）。

**@ 提及解析（`src/shared/mentions.js`）**：
- `ALL_WORDS = ['all','everyone','所有人','全体']`；
- `USER_NAMES = ['user','you']`——**这两个词不能当 Bot 名**，因为它们在聊天里代表用户（`nameProblem`，`mentions.js:11-19`）；
- 跳过代码块/行内代码/Markdown 链接（`LITERAL` 正则）；
- 名称按长度降序匹配（长名优先，避免 "A" 吞掉 "Alice"）；
- `NAME_GOES_ON` 要求 `@Name` 后不能紧跟字母数字，`ADDRESS_BEFORE` 要求 `@` 前不能是字母数字（避免 `foo@Name`、`@Alice2`）。

**并行启动（`groups.js:2575-2609 runRound` + `2412-2417 startable`）**：
- round 主循环 `while` 遍历 `round.slots`，对每个 `startable()` 的 slot 启动 `memberTurn()` 并 `turns.add(...)`，**不 await**——因此未标 `ordered` 的成员**全部并行**。
- `ordered === true` 的 slot 必须等前面所有 ordered slot 讲完（`groups.js:2414-2416`）——这就是"admin 先答、其余按序"的 `everyone` 模式落点。
- 每个 slot 的生命周期由 `memberTurn` 里的 `roomTurn` 完成；同时挂 `ROOM_REPLY_TIMEOUT_MS = 240_000` 的"还没说完"超时（`groups.js:2231-2237`）与 `ROOM_WORK_GRACE_MS` 的"开始干活"宽限。

**`[PASS]` 沉默（`groups.js:133`）**：
```js
export const isPass = text => text === '' || /^\s*[[【(（]\s*pass\s*[\]】)）]|^\s*pass\s*[.。!！]?\s*$/i.test(text)
```
- 成员最终文本 `isPass(reply)` → `slot.status = 'passed'`（`groups.js:2733-2741`），**不往群里发任何行**；若整轮只有 admin 且它 PASS，会补一条系统 notice `admin-passed`（`groups.js:2603-2608`）。
- 工作中的"步骤行"同样过 `isPass` 过滤（`groups.js:2242-2247`）。
- 在"Bot 之间私聊"场景里 `[PASS]` 另有意义：`[Work #W.. completed ...; reply [PASS] if nothing needs to be told to the user]`（`delivery.js:49`）——此时 PASS 表示"不用再打扰用户"，`turns.js:1734-1743` 会把该 turn 标记为隐藏（`isSilentTurnText`，`constants.js:107-113`，词表含 `pass/silent/静默/收工/完毕/跳过/待命` 等）。
  > `constants.js:107-109` 该处中文词表在产物中**编码完好**，可确认包含 `静默|收工|完|完毕|无回复|无需回复|略|跳过|待命`。

**Session 隔离**：
- 成员在群里的发言只落在 `room.sessions[botId]`，与它的私聊 `chatOf(botId)` **完全分离**（`store.js:1002-1005`）；群有独立账本 `<ledger>/group-<id>.jsonl`（`groups.js bookOf(room.id)`，`groups.js:3275`）。
- 群有自己的 `work_dir` / `permission` / `extraDirs`，成员在群里的工作目录被强制在该目录内（`tools.js:1158`）。
- 群成员被移出时：`dropGroupSession()` 归档 Session、清 `questions/views`、`abortRoomWaiters`（`store.js:1154-1192`），并在 `updateRoom` 里先"原子停止该成员的 room work"再丢 Session（`roster.js:1110-1129`）。

### 设计要点 / 坑
- ✅ **relay 模式**（群里有一个专职转发的 Session）把"多 agent 群聊"降维成"单点调度 + 多 Session 并行"，避免了 N×N 的上下文互灌。
- ✅ **零回声**：Bot 说的话绝不因为正文含 `@Name` 而再触发唤醒。只有显式信封（`call`/`result`）或用户的 `@` 能开边缘。
- ✅ **`[PASS]` 必须是一等公民**：任何多 agent 群聊都会遇到"这个成员没什么可说"，没有 PASS 就会逼模型说废话。
- ⚠️ `ordered` 与并行混用时的插入顺序逻辑（`groups.js:2400-2406`）很微妙，迁移时要谨慎。
- ⚠️ 群成员 Session 与私聊 Session 割裂，导致"我把结论记在私聊里，群里完全不知道"。若要新插件，考虑给成员一条显式的 `read_own_chat` 通路（ds-bot 有：`groups.js:3341-3427`）。

---

## 7. Agent preset：Bot 如何选预设，`BOT_IDENTITY_SECTION` 在防什么

**结论：Bot 的 Session 一律带一个 `agentPreset`；但如果这个预设是"完整 persona 组合"（自带身份段、会覆盖全局段），ds-bot 的 `bot-identity` 段就会消失，Bot 就不再是"这个 Bot"了——所以 `presetFits()` 用一个**装配探针**检查该预设下 `bot-identity` 段是否仍然存在，不存在就判为不可用。**

### 证据
- 段注册：`prompt.js:85-99`
  ```js
  const offIdentity = ctx.systemPrompt.section({
    name: 'bot-identity',
    order: 10300,
    interpolate: false,
    text: context => identityFor(context?.agent?.id),
  })
  ```
  同文件 `bot-team-rules` 段 `order: 640`（`prompt.js:80-86`）。
- 检查：`roster.js:212-241`
  ```js
  const BOT_IDENTITY_SECTION = 'bot-identity'
  async function presetFits(id) {
    const presets = ctx.get?.('agentPresets')
    const prompt  = ctx.get?.('systemPrompt')
    if (typeof presets?.acquireScope !== 'function' || typeof prompt?.assemble !== 'function') return { fits: true, unverified: true }
    const lease = await presets.acquireScope(id)
    const assembly = await prompt.assemble({ scope: lease.key })
    return (assembly?.sections ?? []).some(s => s?.name === BOT_IDENTITY_SECTION)
      ? { fits: true }
      : { fits: false, reason: "DS Bot needs the Bot's own prompt, which this preset replaces" }
  }
  ```
  注释（`roster.js:212-216`）解释得很直白：
  > "A composition whose persona is complete **replaces every global section** — the Bot's identity, its instructions and the Main Bot rules included — so DS Bot does not offer it."
- 选预设：`effectivePreset()`（`roster.js:246-272`）
  1. 用户显式选过 → 在名册里、不 broken、`presetFits` 通过才 `usable`；
  2. 否则优先 `'standard'`；
  3. `'standard'` 不可用则用 `agentPresets.defaultId` 并同样做 `presetFits`；
  4. DSH 无探针能力时返回 `undefined`（= 让 DSH 自己决定，保持旧行为）。
- 应用到 Session：`sessionPreset()`（`roster.js:286-291`）→ `ctx.sessionController.create({ ..., agentPreset })`（`roster.js:341`）。本地 CLI 引擎的 Bot 不设预设（`roster.js:296`、`335-336`）。
- **改预设 ≠ 就地生效**：Session 保留创建时的预设，所以换预设会触发"搬家到新 part"（`roster.js:831-838` → `parts.js applyBotPreset:4825` → `followPreset` → `startSwitch({preset:true})`）。
- 面向前端的预设列表也带 fit 结果：`channel.js:697-701`（`rt.agentPresetRows({fit:true})`），不可用的预设**仍然列出但带 `broken` 原因**（`roster.js:200-211`）。

### 机制说明（"为什么一个完整 persona 的预设会替换掉 Bot 自己的 prompt"）
DSH 的 system prompt 是**分段拼装**的：预设可以声明自己的段，也可以声明"我是一个完整 persona"从而**替换全局段**。ds-bot 把 Bot 的身份（名字、role、instructions、Main Bot 规则）放在自己注册的 `bot-identity` 段里（`prompt.js:58-83`）。一旦预设把全局段整体替换，`bot-identity` 不再是装配结果的一部分 → Bot 的 Session 里就没有"你是 Researcher，你的职责是……"，只剩预设的 persona。对 ds-bot 而言这是**功能性失效**（Bot 的 `instructions` 被静默丢弃）。

于是 `presetFits` 的做法是：**不去读预设的声明**（"reads no declaration"，`roster.js:215`），而是**真的装配一次**，用装配结果判断该段在不在。这避免了猜测预设语义。

### 设计要点 / 坑
- ✅ **"装配探针 > 声明解析"**：要判断"某个可插拔部件会不会破坏我的注入"，最可靠的做法是跑一遍真实装配再检查自己的段是否还在。这个模式可以直接复用到任何"插件往 system prompt 注入段"的场合。
- ✅ 探针必须 `acquireScope` / `[Symbol.asyncDispose]`（`roster.js:222-240`），否则会泄漏作用域。
- ✅ **探针失败要 fail-closed**：`catch` 分支返回 `fits:false`，"cannot be verified → refused rather than offered"（`roster.js:229-234`）；但**DSH 完全没有探针能力时**返回 `unverified:true` 并放行——区分"能力不存在"与"能力存在但失败"。
- ⚠️ 预设属于**用户专属**：`updateBot` 里任何 Bot 自己改 `agentPreset` 都直接拒绝（`roster.js:676-680`）。权限边界要显式建模。
- ⚠️ 换预设必须换 **Session**（因为预设是创建参数）：这带来"分段搬家"的复杂度。新插件如果也要支持切换，先想清楚是否接受这个成本。

---

## 8. 工具面：全局注册 vs Bot 作用域

**结论：两者都用，但**主路径是"Bot 自己的作用域注册"**。`rt.teamTools` 只是**定义仓库**；`shareBotTools(agent)` 在 Bot 的 Agent context 上逐个 `agent.ctx.tools.register(def)`，并用 `agent.ctx.tools.restrict({deny})` 屏蔽它不该看到的**全局**工具。群 relay Session 只拿到 `group_relay` 一个工具。**

### 证据
- `index.js:111-113`：
  > "The Bot-only tools each module defines; **tools.js registers them in each Bot Session's own scope, never globally** (see `shareBotTools`)."
- 定义：`tools.js` 全文用 `rt.teamTools.push(defineTool({...}))`（26 个，见 `tools.js:156/621/753/…/2508`）。
- 分发：`tools.js:1836-1946 shareBotTools(agent)`
  ```js
  const owns = rt.isBotSession(id)
  const relayOnly = !owns && rt.roomOf(id) !== undefined
  const hiddenScoped = relayOnly ? null : hiddenTeamToolsFor(id)
  for (const def of [...rt.teamTools, ...(localBot ? rt.localAgentTools : [])]) {
    if (relayOnly && def.name !== 'group_relay') continue          // relay 只有一个工具
    if (!relayOnly && hiddenScoped.has(def.name)) continue          // 作用域裁剪
    const dispose = agent.ctx.tools.register(def)                   // ← Bot 作用域注册
    ...
  }
  ```
- 触发点：`agent/created`（`tools.js:2309-2317`）、`system-prompt/assemble` 前置（`tools.js:2347-2356`）、`resolveAgent()` 里每次取 Agent 都调 `rt.hideBotUnusedTools(agent)`（`delivery.js:22`）、`syncScopedTools()`（`store.js:1133`）。
- 作用域计算：`scopeOf(id)` → `{main, hasRooms, inRoom, isGroup, isTask, hasTaskRoom, preserveTaskPrefix, hasPacks}`（`tools.js:1721-1735`），`hiddenTeamToolsFor(id)`（`tools.js:1737-1762`）据此产生隐藏集（如非 Main 隐藏 `MAIN_ONLY_TOOLS`、不在群隐藏 `GROUP_ONLY_TOOLS`）。
- 屏蔽全局工具：`maskHiddenTools / maskTaskGlobalTools / maskConnectorTools / maskPluginTools`（`tools.js:2237-2215`）统一用
  `agent.ctx.tools.restrict({ deny: names })`——因为 `restrict()` **只作用于继承来的全局工具**，名字在自己 scope 里的会整批失败 → 代码里逐名重试（`tools.js:2072-2082`）。
- 列举修正：DSH 装配出来的 `assembled.tools` 里可能缺"刚注册但尚未列出"的工具，`system-prompt/assemble` 里用 `ctx.tools.schemas(agent)` 回填（`tools.js:2358-2388`，`held.unlisted`）。
- 运行期守卫：`ctx.tools.guard(exec => ...)`（`tools.js:2290-2308`）在**执行层**再兜一次底（禁止 Bot 调用阻塞式 `ask_user`、按插件配置禁用、后台任务禁调度工具等）。**注册面 ≠ 执行面，两层都做。**
- 动态增删：`addTeamTool / removeTeamTool`（`tools.js:1956-1995`）会把新工具补进所有已 scoped 的 Agent。

### 设计要点 / 坑
- ✅ **共享定义、局部注册**：工具定义只写一次（`rt.teamTools`），但注册发生在每个 Agent 的 ctx 上，天然按 Session 隔离，且 `dispose` 可精确回收（`unscope`，`tools.js:1788-1803`）。
- ✅ **裁剪靠"不注册 + restrict 全局"** 两层：自己 scope 里的工具靠"不注册"，继承来的全局工具靠 `restrict({deny})`。
- ⚠️ **`restrict` 只能遮蔽继承工具**这一点很容易踩坑（导致"清单里拒绝某个名字，整个列表失败"）。ds-bot 的逐名回退是必要的补丁。
- ⚠️ **必须处理"工具刚注册但本轮 list 里还没出现"** 的时序问题（`unlisted` 回填）。否则 Bot 会在一两轮里"看不见"自己刚获得的工具。
- ⚠️ 模块间存在**隐式顺序依赖**：`tools.js` 依赖 `store.js` 的 `indexSessions → syncScopedTools`（`store.js:1129-1133`）。

---

## 9. 客户端取数通道：`call(endpoint, payload)`

**结论：不是 Typert / 不是 Cordis Service 调用，而是一个**自定义的 HTTP POST 单端点** `/api/bot`，body 为 `{endpoint, payload}`，响应为 `{ok, value} | {ok:false, error:{code,message,details}}`。host 侧用一个巨大 `switch(endpoint)` 分发，客户端用 `fetch` + 统一错误封装。**

### 证据

**客户端（`src/client/api.js`，在打包产物 `client.js:23490-23528`）**
```js
var ROUTE = "api/bot";
var REFUSALS = new Set(["bot/refused","bot/invalid","bot/read-only","bot/not-found","bot/browser-off"]);
var call = async (endpoint, payload, signal) => {
  try {
    response = await fetch(ROUTE, { method:"POST", credentials:"same-origin",
      headers:{"content-type":"application/json"},
      body: JSON.stringify({ endpoint, payload: payload ?? null }), signal });
  } catch (error) {
    if (error?.name === "AbortError") throw error;                 // 取消：原样抛出
    throw markNoted(Object.assign(new Error(t("Could not reach DSH. Check that it is still running.")), { code:"NETWORK", cause:error }));
  }
  if (!response.ok) throw Object.assign(new Error(hostText(`HTTP ${response.status}`)), { code:`HTTP_${response.status}` });
  const result = await response.json();
  if (!result.ok) { ... throw Object.assign(new Error(message), { code, ...details }); }
  return result.value;
};
```
- **无内置超时**：`signal` 由调用方传入（AbortController）。`AbortError` 与网络错误被刻意区分。
- **错误分级**：`REFUSALS` 里的 code 是"用户能理解的拒绝"，**不上报**；其余（含 `NETWORK`、`HTTP_*`、`bot/internal`）会 `noteClientError` 并 `markNoted` 防重复上报。
- **`bot/internal` 会附一句**"Settings → Feedback has the details"（指向 host 侧已经 `rt.noteFailure()` 记录的堆栈，`channel.js:1666-1679`）。

**Host 侧**
- `ROUTE` 常量 + 路由注册（`channel.js:1878-1902`）：
  ```js
  const stopRoute = ctx.connection.fetch.register({
    path: ROUTE, methods: ['POST'], requestBody: 'buffered',
    fetch: async (request) => {
      const result = await handle(String(body?.endpoint ?? ''), body?.payload, request.signal, { requestOrigin })
      return new Response(JSON.stringify(result), { status:200, headers:{'content-type':'application/json'} })
    },
  })
  ```
  → 用的是 DSH 的 `ctx.connection.fetch.register()`（`inject` 里声明了 `connection`），**走宿主已有的 HTTP 通道与会话 cookie 鉴权**，不是自建 WebSocket 或 IPC。
- 分发：`channel.js:650-1681` 的单函数 `handle(endpoint, payload, signal, metaOrRemote)`。
  - 入口统一 `await rt.refresh()` + `readOnly` 检查；**读端点白名单** `READS`（`channel.js:479`），非白名单端点在只读窗口直接 `bot/read-only`（`channel.js:660-664`）。
  - 返回 `ok(value)` / `fail(message, code, details)`（`channel.js:135-137`）。
  - 未知端点 `fail(..., 'bot/not-found')`（`channel.js:1664`）；`session-*` / `plugins-*` / `engine-feedback-*` 前缀再委派（`channel.js:1579-1663`）。
  - 统一 catch：`errorCode()` 决定 `bot/internal`（TypeError/ReferenceError/E_* 等）还是 `bot/refused`（`channel.js:75-86,1666-1680`）。
- **同一 handler 复用给手机端**：`rt.phoneServe((endpoint, payload, signal) => handle(endpoint, payload, signal, { remote:true, ownerComposer:true }))`（`channel.js:1684`）——`remote` 标记用于**收窄敏感字段**（如审批的 `alwaysAllow` 被剥掉，`channel.js:672-685`）。

**失败/超时处理总结**
| 层 | 行为 |
|---|---|
| 客户端网络失败 | `code:'NETWORK'`，好友化文案"Could not reach DSH…"；AbortError 直接抛 |
| 客户端 HTTP != 200 | `code:'HTTP_<status>'` |
| 服务端业务失败 | `{ok:false, error:{code, message, details}}` → 客户端抛出同 code 的 Error |
| 服务端内部异常 | `bot/internal` + host 侧 `rt.noteFailure()` 记堆栈 + 客户端提示去 Feedback |
| 超时 | **框架不提供**；由调用方传 `signal`（DSH 的 `AbortSignal.timeout(...)` 在 host 内部使用，如 `channel.js:1789` 的 30s prompt 超时） |
| 增量轮询 | `state` 端点支持 `{since: state.revision, models: modelsKey(), live: liveKey}`，三项都命中返回 `{unchanged:true}`（`channel.js:686-689`）——**长轮询/条件请求的轻量版本**，避免途传全量 |

### 设计要点 / 坑
- ✅ **单端点 + 信封**：一个 `POST /api/bot`，body `{endpoint, payload}`，天然便于加鉴权、审计、只读降级、跨端复用（Web / 桌面 / 手机 / IM 全走这一条）。
- ✅ **读端点白名单**做只读降级，而不是给每个端点写两套。
- ✅ **`revision + liveKey` 条件返回**让客户端可以高频轮询而不搬全量。
- ⚠️ `handle()` 是个 1000+ 行的 `switch`，可读性差；新插件应按领域拆分 handler map。
- ⚠️ 客户端 `call` 被**闭包捕获**在客户端 bundle 里（`client.js:23493` 的局部 `call`），**不是 Cordis Service**，因此没有"按 Session scope 路由"的能力；多用户/多会话隔离只能靠 payload 里带 id + host 侧校验。

---

## 10. 可复用清单

### A. 可以直接搬（或照抄设计）的模块

| 模块 | 为什么值得搬 | 要注意什么 |
|---|---|---|
| **`files.js` `replaceFile()`（27 行）** | 跨平台"原子替换 + Windows 忙重试"的最小实现，含 `check()` 钩子让写入方在重试间校验锁仍在自己手上。 | 重试次数/退避是硬编码（6 次 × 40ms×n）；大文件要自己加长。 |
| **`home-lock.js` + `store.js` 的单写者/只读降级** | 多窗口（Web+Desktop）共享一份状态时的正解：抢锁 → 抢不到就只读 → 定期 `refresh()` 检测对方退出并接管（`store.js:827-872`）。 | 必须给用户**看得懂**的只读原因（`store.js:255-260`）；`save({required:true})` 与合并不冲突的语义要一并搬。 |
| **`store.js` 的 `adopt()` 迁移 + 失败隔离** | 每次加载都把历史数据"修一遍"（补默认、删坏值、迁旧键），坏 JSON 先备份再只读。 | 迁移函数会成为永久负担；建议新插件用 `schemaVersion` + 单步迁移链，而不是"每次全量体检"。 |
| **`ledger.js`** | append-only + 每书写队列 + `torn` 行修复 + 只读窗口增量尾部读取，是一个非常干净的"事件型对话日志"实现。 | 一个书全量进内存（上限 32 本/32MB）；书很大的场景需要真正的索引。 |
| **`mentions.js`（共享）** | `@Name` 解析的边界处理（代码块/链接排除、长名优先、`@` 前后字符约束、`all/everyone` 特殊词、`user/you` 保留）几乎可直接用。 | 语言相关的保留词需要按产品改。 |
| **`room-message.js` 的 `resolveUserInvite()` / `classifyBotGroupSpeech()` / `waitsOnMember()`** | 把"群聊里谁说话"抽成**纯函数 + 显式路由枚举**（`visible/invite/call/request/result`），最容易单测、最容易改。 | 依赖一个"成员列表 + adminId + mode"，调用方必须先准备好。 |
| **"装配探针"判定可插拔 prompt 部件**（`roster.js presetFits`） | 任何"我的段会不会被别人覆盖"的问题，都可以用"真装配一次 + 检查我的段在不在"解决，比读声明可靠。 | 要 `acquireScope` / `asyncDispose`；探针失败要 fail-closed。 |
| **`dsh-adapter.js` 的 `dshCapabilities()` 能力探测 + 逐项降级** | `zeroWakeNote / idempotency / beforePrompt / yieldTurn` 四项能力各自有 fallback，代码里到处是"有就用、没有就退"。 | fallback 路径会长期存在，要保证两条路径行为一致（这正是他们要 `pendingFallbackNoteAcks` 之类状态的原因）。 |
| **"结束轮次而非挂起"的委派模型**（`tools.js` 回执文案 + `handoffs.js` 结算 + 泵唤醒） | 无跨 turn 的进程内 promise，重启可恢复，天然支持"一个 Bot 同时等多个子结果"。 | 需要配套的 `answerText()` 汇总（`handoffs.js:979-1014`）把多个结果合成一份回执；否则上级会收到一堆碎片。 |
| **`dispatchNote` / `appendNote` 的"静默但可见"投递** | 是"不唤醒、但下次入模能看到"的标准实现；没有原生能力时的 pre-step 注入 fallback 也可抄。 | 必须与 `isContextOnlySource`（`context-messages.js`）配套，否则静默消息会被误算成 turn 触发。 |
| **`inbox.js` 的"派生态待办列表"** | 不新增存储，从既有状态（审批/卡片/请求/阻塞/paused work）**派生**一份人类待办，按 `decide/fix/suggest` 分组排序（`inbox.js:13-19,198-203`）。 | 派生源要稳定有 id；`refresh()` 的增量 diff 要小心首轮基线（`inbox.js:211-253`）。 |
| **`channel.js` 的单端点信封 + 只读白名单 + `revision/liveKey` 条件返回** | 客户端取数的极简、可扩展形态。 | `switch` 要拆；敏感字段在 `remote` 模式下单独裁剪。 |
| **工具面"共享定义 + per-Agent scope 注册 + restrict 兜底 + 执行层 guard"** | 四层防线（`shareBotTools` / `restrict` / `system-prompt/assemble` 回填 / `tools.guard`）。 | `restrict` 只挡继承工具；`unlisted` 回填不可省。 |

### B. 值得借鉴但**不要照抄**的

| 反模式 | 为什么不抄 |
|---|---|
| **`state.json` 全量重写** | 每 `save()` 序列化整份团队状态，为此不得不外置长文本、截断 exchanges、加 32MB ledger 上限。新插件应一开始就用"多文件 + 增量"或直接 SQLite。 |
| **`channel.js` 千行 `switch`** | 可读性差、加端点靠改巨型函数。用 `Map<endpoint, handler>` + 领域子路由。 |
| **`groups.js`（200KB 单文件 / `parts.js` 286KB / `bot-tasks.js` 186KB）** | 明显超出单文件可维护上限，且群聊逻辑与 work 状态机深度耦合。群聊部分建议拆：`round 状态机` / `slot 调度` / `点名规则` / `记账` 四层。 |
| **`parts.js` 的"搬家"机制** | 2950 行处理"Session 如何续命"。如果新插件的对话不必无限长（或能接受 DSH 自带的 compaction），**别自己做分段**；它的成本主要花在"交接便签预算、调度迁移、归档竞态、重启续跑"。 |
| **`[PASS]` 的词表启发式（`SILENT_TURN_TEXT`）** | 用正则判断"模型是不是在说废话/表示静默"，本质是猜。ds-bot 自己也在往"硬信号"迁移（`handoffs.js:1076-1083` 把旧的 pairLoop 计数器降级为 no-op）。能设计成显式协议（工具/标记）就别靠正则。 |
| **同一 Bot 的多份 Session 上下文（私聊 / 每个群一份）** | 隔离性强但连续性差。若产品更看重"记住"而非"隔离"，请用共享记忆层而不是多 Session。 |
| **`live` 之类的纯内存关键状态** | `live` 丢了只影响 UI 与超时判定，但同类设计如果承载"该不该重发"的决策就会在重启后出错。判据应落库（ds-bot 把关键判据放在 `deliveryKey / activeTurn` 上，`live` 只做展示——这是正确的边界）。 |

### C. 一句话的移植建议

> 如果你的新插件要"编排多个长期 Agent"，**抄第 2/3/4 节的骨架**（分档存储 + 幂等投递 + SQLite 状态机 + 结束轮次而非挂起），**抄第 7/8 节的注入与工具作用域技巧**，**借第 6 节的群聊纯函数**，**避开 `parts`/`groups`/`channel` 这三块巨型实现**——它们解决的是 ds-bot 特有的规模化与产品复杂度，而不是通用问题。

---

## 附：本次分析的已知盲区

1. **未逐行读** `parts.js`（286KB）、`groups.js`（204KB）、`bot-tasks.js`（186KB）、`memory.js`（160KB）、`tools.js` 的中间工具段（`show_view`/`ask_user`/`group_todo` 等 UI 类工具）——本报告涉及它们的部分只覆盖与题设九个问题相关的入口函数。
2. **编码受损处的推断**：`prompt.js:8-19` 的 `#W鈥?`、`tools.js:1080/1168` 的 `鏂?Bot`/`鐨勫悗鍙颁换鍔?` 等，均为安装产物转码损坏，不影响控制流判断。
3. **`coordination-db.js` 的 SQL schema** 未逐表列出（3551 行）；本报告只覆盖 `claimReady / settleWork / yieldWork / pauseWork / resumeWork / reconcileDeliveryStatus` 这组与状态机直接相关的语义。
4. 本文所有行号基于 `C:\Users\75791\.dsh\profiles\desktop\node_modules\ds-bot` 下的 0.4.3 产物。
