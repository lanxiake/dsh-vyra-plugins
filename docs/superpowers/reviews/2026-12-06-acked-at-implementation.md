# 入模确认（`acked_at`）落地记录

> 日期：2026-12-06 ｜ 对应设计：[P2 期 §11](../specs/2026-12-01-dsh-vyra-agent-team-design.md) 的「`acked_at` 入模确认 + 重启对账」
> 对应计划：[2026-12-05-agent-team-p2-concurrency.md](../plans/2026-12-05-agent-team-p2-concurrency.md) 的 M1b 前置项

## 0. 一句话

账本上的三个时间戳终于各代表一件事：`claimed_at`（有人拿着租约）、`delivered_at`（宿主接受了）、
**`acked_at`（消息真的进了会话日志，模型下一轮就会读到）**。第三个以前只有列和写入函数，
**没有任何调用方** —— 它是一列死数据。

## 1. 为什么缺这一环是个真问题

投递层自己能证明的上限写在 [`lib/delivery.js`](../../../plugins/dsh-vyra-agent-team/lib/delivery.js) 的模块注释里：

> "`deliver` 成功的上限是「宿主接受了这次投递」，不是「模型看见了这条消息」"

`followup()` 返回之后，宿主的 driver 先 `claim` 走消息、再写 `user/message`，两者之间有一个窗口。
进程死在窗口里：账上 `delivered_at` 在，会话日志里没有那条消息。重启对账若按 `delivered_at` 判断，
就会得出「已送达，不必重投」—— 那条活永远没人干，而且**没有任何报错**。

`acked_at` 就是填这个坑的。它只认宿主会话日志里的 `user/message`。

## 2. 认领路径

```
session/event (session, event)
  → event.data.message.source.idempotencyKey      （我们投递时写进去的账键）
  → work.delivery_key                              （逐字相等那一列）
  → 键的后缀 #<inboxId>                            （每次投递一个唯一键：`<key>#<inboxId>`）
  → inbox.id 存在且属于这条 work
  → ackInbox(inboxId)  → acked_at
```

任何一步对不上就**什么都不做**。认错一条的后果比漏认严重：把别人的投递记成已入模，对账就会放过一条
本该重投的活。

### 为什么按「键」不按「消息 id」

宿主对我们的消息**没有跨投递去重**（`delivery.js` 模块注释第 4 条）：同一条消息投两次，日志里就是
两条。而每次投递都会生成新的 `message.id`。所以 id 不是稳定认领物，`source.idempotencyKey` 才是 ——
它就是我们自己写的那串 `<key>#<inboxId>`。

### 为什么后缀从**右**往左找 `#`

调用方的 key 本身可能含 `#`（组播键就是拼出来的）。从左找会把 `inboxId` 认成 key 的尾巴。

## 3. 改了什么

| 文件 | 改动 |
|---|---|
| `lib/ack-delivery.js` | **新增**。拆键、取键、认领、`acked_at` 写入；两种 `session/event` 载荷形状都认 |
| `lib/state/db.js` | 新增 `workByDeliveryKey` / `inboxRow` / **`unackedInbox`** 三个只读入口 |
| `lib/group.js` | **新增 `flagUndeliveredAcknowledgements`**（`acked_at` 的第一位读者），接进闲置边对账 |
| `index.js` | 新增第二个 `session/event` 订阅（与失败收尾**分开挂**），卸载时一并解绑；`rt.botOf` 加**写时更新**缓存 |
| `lib/scheduler.js` | 新增 `cycleAfterAddingEdge`：判环改成「加这条边会不会成环」 |
| `lib/tools/lead.js` | 判忙改成**按名额**（`active >= limit`），不再"手上有活就忙" |
| `lib/bot/team-sync.js` | `bridgeBotToTeam` 不再用旧记录覆盖刚设好的并发上限 |
| `test/ack-delivery.test.mjs` | 24 条：拆键 / 取键 / 增量 / 认领 / 端到端 / 降级 |
| `test/ack-db.test.mjs` | 4 条：**打在真库上**（SQL 真的跑得动，列名写错会红） |
| `test/unacked-inbox.test.mjs` | 5 条：三种时间戳组合各归各位 / 确认后下标 / 已结算不算 / 只查本团队 |
| `test/unacked-no-replay.test.mjs` | 4 条：**入模对账绝不能把活重投一遍**（含一条反证：真写 note 就会重投） |
| `test/cycle-after-edge.test.mjs` | 7 条：重复边不算环，真环（双向、三节点）仍然拦住 |
| `test/e2e-ack.mjs` | 1 条：真宿主 + 真会话 + 真 HTTP op |
| `scripts/run-e2e.mjs` | 把 `e2e-ack` 加进验收套件（现在 8 套） |

### 3.1 读取侧：谁在用这一列

写进去没人读，等于没做。所以同一次改动里加了**读者**：

`lib/group.js` 的 `flagUndeliveredAcknowledgements(db, teamId)` 在每次闲置边对账时查
`unackedInbox`：

| 账上状态 | 判据 | 处置 |
|---|---|---|
| `delivered_at` 空 | 投递还没成立 | **不动**（还在租约里等，正常路径会重投） |
| `delivered_at` 在、`acked_at` 在 | 模型真的读到了 | **不动**（它只是在跑） |
| `delivered_at` 在、`acked_at` 空、work 未结算 | 可能漏了 | 记一行运行日志（`agent-team: 入模对账：…`） |

**只报告、不重投，也一个字节都不写进账本**。第一版用 `db.appendInbox(workId, 'note', …)` 记这一笔，
被 `e2e-multi-task` 打回来：`claimReady` 的候选查询是

```sql
WHERE w.status = 'queued'
  AND EXISTS (SELECT 1 FROM inbox i WHERE i.work_id = w.id AND i.delivered_at IS NULL)
```

**它只看有没有未投递的信，不看 `kind`** —— 追加一条 note 就等于给那条 work 重新塞了一张船票，
本来在排队等的活会立刻被领走、再投一次。`test/unacked-no-replay.test.mjs` 把这一点钉死了
（含一条反证：真写 note 就会重投）。

误报的代价是"多一行日志"，漏报的代价是"活永远没人干且无告警"。两者不对称，所以宁可多报。

## 4. 验收

```
node --test --test-concurrency=1 test/*.test.mjs   →  1572 / 1572 通过
npm run test:e2e                                    →  8 套件全绿
  e2e-p0 7 · e2e-crud 1 · e2e-session-lead 1 · e2e-multi-bot 14
  e2e-model-settings 3 · e2e-tool-scope 1 · e2e-multi-task 1 · e2e-ack 1
node scripts/build-client.mjs --check               →  up to date
node ../../scripts/check-installable.mjs            →  every plugin installs and loads
```

`e2e-ack` 的真机输出：

```json
[e2e-ack] {"keyedMessages":1,"worksFound":1,"ackedRows":1,"taskStatus":"completed"}
```

## 5. 过程中被这个用例点破的一件事

第一版 `e2e-ack` 去读**名册上成员的前台会话**，结果 45 秒等不到任何 `user/message`，而任务明明已经
`completed`。原因：P2 之后**派活的落点是任务会话**（`agent-team-task-<taskId>`），不是名册上那个
`sessionId`。

这个诊断是靠给用例加「等不到就打印会话里的事件类型 + 账本里的 work」的探针做出来的 ——
只报"等不到"的话就得再跑一遍才能定位。

## 5.1 顺手挖出来的三个真 bug（P2 的并发其实一直没真正生效）

做这条 e2e 时 `e2e-multi-task` 反复红，顺着查下去发现**三个叠在一起的缺陷**。它们没有一个
是新写的，全都是 P2 放开并发之后没跟上的地方 —— 而且互相掩盖：修掉一个才看得见下一个。

### ① 判环把"重复的边"当成环（`scheduler.js` + `tools/lead.js`）

`wouldCycle(team, from, to)` 问的是「从 `from` 出发的链上有没有 `to`」，而它把**同一对成员已有的
边**也算进去：`Lead → Worker` 派过一次之后，Worker 名下那条任务写着 `dispatchedBy: Lead`，
从 `Lead` 出发走一步就撞上 `Worker`。于是「同一个 Lead 连派 3 条给同一个 Worker」第 2、3 条
被判 `cycle`。

单槽时代看不出来：第一单派完目标就 busy 了，**判忙在判环之前**，第 2 条根本走不到判环。
并发按名额开放之后它们真的走到这里 —— 这就是「3 条任务只跑 1 条」的第一个原因。

修法：`cycleAfterAddingEdge` 先剔掉**与这一条完全相同**的已有边再问（重复添加同一条边不改变
可达性，不可能因此新造出环）。真环仍然拦住 —— `Alice → Bob` 之后 `Bob → Alice` 是另一对方向。

### ② 判忙读的是内存索引，刚写进去的上限看不见（`index.js`）

`concurrencyLimitOf` 与 `team_delegate` 都吃 `rt.botOf`，而它读的是 `sessionIndexBots` ——
那是 `locate` 重建索引时才刷新的缓存（TTL 2 秒）。刚 `save-bot` 把上限调成 4、紧接着派活
（e2e 与真机都是这个顺序）时，缓存里还是旧值 → **回落成 1** → 第 2 条起全被判"忙"。

修法：`rt.botOf` 加一层**写时更新**的缓存（`botsKnown`），`readBot` / `writeBot` 成功时回填。
Bot 记录只可能被我们自己的 `writeBot` 改，所以写时更新比等 TTL 更可靠。

顺带修了 `bridgeBotToTeam` 的一处：它用 `readBot` 出来的**旧记录**做底去补 `teamIds`，
`...bot` 展开会把刚设好的 `maxConcurrentTasks` 一起盖回去。

### ③ 工具层的"忙"是单条闸，不是名额闸（`tools/lead.js`）

`team_delegate` 原来是 `open.some(...)` —— 目标名下**只要有一条**未结算 work 就算忙，
然后"只落任务、不建 work"。并发放开之后这条判据让第 2、3 条永远停在 `pending`，
等一个永远不来的闲置边（`onMemberIdle` 只在成员**空闲**时触发，而它一直有名额却没被派满）。

修法：`active >= limit`（默认上限仍是 1，单槽语义原样保留，`tools-lead.test.mjs` 那条照旧通过）。

### 教训

这三个都属于同一类：**P2 改了闸门的一处，没有把"读闸门的所有人"一起改**。并发名额写了三遍
（账本 `claimReady`、调度器 `concurrencyLimitOf`、工具层 `team_delegate`），只改中间那一个，
另外两个仍按"一个成员一条活"的旧世界运行 —— 而它们的旧判据在单槽时代**永远不会被触发**，
所以既有的 1560 条用例一条都不会红。

`e2e-multi-task` 是唯一能看见它的地方，而它当时是"偶发红"（三条里跑一条还是两条取决于时序）。
这一轮把它跑到**连跑 3 次全绿**才算收。

## 6. 同一轮补上的两条 P2 遗留

### 6.1 `adopt_live` / `requeue` / `needs_verification`（`lib/reconcile.js`）

规格 §5.3 的三条判据终于有了实现。它是**纯函数**，只吃 `work` + `inboxRows` + 会话 id +
一个活体查询，所以能单测（`test/reconcile.test.mjs` 10 条）。

| 账上 | 判 | 动作 |
|---|---|---|
| `acked_at` 有 + 会话活着 | `adopt_live` | **不动**（真的在读/在跑） |
| `acked_at` 有 + 会话没了/问不出 | `needs_verification` | 判死，还回名额 |
| `delivered_at` 有、`acked_at` 无 | `needs_verification` | **不重投**，只留痕 |
| `claimed_at` 有、`delivered_at` 无 | `requeue` | 退回队列（信从没到过宿主） |

接在 `group.js` 的 `reconcileDeliveries`：只处理"有任务指着它、且任务仍在跑"的那一档 ——
孤儿交给 `reconcileOrphans`，终态交给 `settleWork`。

**为什么第 2 档不 requeue**：宿主没有跨投递去重，重投 = 模型看两遍。规格 §5.3 的
fail-closed 原文就是这句。

**为什么第 1 档还要再问一次活体**：`acked_at` 只证明"消息进过上下文"，不证明"会话还活着"。
拿不到活体证据时**不 adopt**，退回 `needs_verification` —— 与调度器 `mayWake` 同一条纪律。

### 6.2 `team_resume`（`lib/tools/lead.js`）

规格 §9.1 本来就列了它，P0 阶段因为"halt 单向"没做。现在补上，并且**回执里必须说清一件事**：

> halt 时被取消的任务（`cancelled`）是**终态**，resume **捡不回来**。

这是 pause/resume 这类接口最常见的误解 —— 用户以为恢复团队等于恢复工作。测试第五条
（`test/tools-lead.test.mjs` 的 `team_resume` 一节）专门钉住"cancelled 任务在 resume 之后
仍然是 cancelled"。

顺带修了三处**名字表与注册表漂移**：`LEAD_ONLY_TOOL_NAMES` 与 6 个测试里写死的名单都要跟着
从 5 变 6。这类漂移本来会被 `tools-scope.test.mjs` 的"名字与名字表一致"抓到 —— 说明那条
用例是有用的。

### 6.3 失败分类（`lib/failure-class.js`，规格 §12.1）

`turn-failure.js` 以前把**所有**报错一律落成 `failure.code = 'turn-error'`。
那把两件完全不同的事混成一件：

| 真实现象 | 改之前 | 现在 |
|---|---|---|
| 没配模型 / key 失效 / 余额不足 | 任务失败，**下一句话照样派进去**再失败 | 成员标 `blocked`，调度器**直接拦住** |
| 连续错步 / 重复调用 | 同上，一直烧 token | 标 `paused`，等人点继续 |
| 限流 / 超时 / 网络 | 同上 | 只让这一轮失败，下一轮照常 |

**为什么按“用户能做什么”分，而不是按错误来源分**：用户看到的是
“Bot 不回话了”，他要的是“我该做什么”。按 HTTP 状态码或 SDK 异常类型分，
模型改一行就漂了；按“去设置里填 key”这种产品语义分，漂得慢。

**顺序很要紧**：`needs-user` 必须胜过 `transient`。真实世界里
`403 invalid api key (rate limited)` 这种混写很常见，被 `rate limited` 抢走就会让用户
一直重试一直失败。用例专门钉了这一条。

**自愈的判据是行为，不是按钮**：我们看不到“key 现在有效了”这个事实
（它在宿主的 `llm` 服务里）。所以解除点放在**一轮正常结束**之后
（`turn/end` 的 `reason.kind ∈ {stop, tool-calls}`）—— 那一轮真的跑完了，说明凭据至少现在是对的。
比让用户点一个“我修好了”按钮更可靠：按钮可以在没修好的时候被点。

一个副产品：`task.failure.code` 从笼统的 `'turn-error'` 变成了分类码
（`needs-user` / `runaway` / `transient` / `turn-error`）。面板与用户看的就是这个。

### 6.4 闲置任务会话释放（`lib/idle-sessions.js` + `lib/idle-release.js`，Q1 / R4）

规格 R4：“常驻会话数多时内存/上下文成本 —— 大团队不可用”。一个团队跑一周之后，
每派过一条任务就留下一条 `agent-team-task-<taskId>` 会话，几十条躺在那儿。

**Q1（阈值）的答案：30 分钟。** 短于它，“去泡杯茶回来接着干”就会被误收；
长于它，收益不明显。这是**产品判断**，不是安全边界 —— 安全边界在下面三条。

**三道闸同时成立才收**：够久没动静 + 没有开放的活 + 是**任务**会话。少一条都不收。

**一个必须说清的安全边界：主对话会话永不释放。** 成员的前台会话就是用户点进去
看到的那条聊天记录；释放它等于把对话从界面上摘掉，而用户对此毫不知情。所以只收任务会话 ——
数量增长的主要来源恰好也是它们（主对话每个成员只有一条）。

**执行顺序是硬约束：先 `dispose`，后清名册。** 反过来会出现一个“两条会话同时在跑”
的窗口：名册说没有会话 → 下一次派活新开一条 → 旧会话还在宿主里跑。所以 dispose 失败时
**名册一个字节都不许改**，而 dispose 成功、名册写失败时要如实报 `roster-not-cleared`。

**丏一个细节：定时器默认不挂。** 只有配置里显式给了 `sessionSweepMs` 才启用。
理由：宿主生命周期里多一个定时器就多一份不确定性；而这是个低频扫描，不属于“不做就不对”的东西。

## 6.5 关系图（`lib/client/graph.js` + `graph-view.js`，P1 / 设计 §10.2）

一个独立视图：成员是节点、任务是方框，三种边分开画（派活 / 依赖 / 回报）。

**布局是纯函数**（`buildGraph` → 坐标表），渲染层只按坐标画 SVG。这样"点和线的位置对不对"
能脱离浏览器测；`hitTest` / `targetOf` 也都在同一层，点节点跳会话的判据不散在事件处理里。

**上限是硬的**（`MAX_MEMBER_NODES = 24` / `MAX_TASK_NODES = 60`）。超了不画，给一句
"还有 N 个没画出来"—— 一张画到看不清的图比不画更糟，而且 SVG 元素上千之后面板会卡。

## 6.6 计划审阅（`lib/staging.js` → 面板 `plan-view.js` + `approve-plan` 三个 op）

规格 §10.5 的三条硬性规则，逐条落在代码里：

1. **计划没批就不派活** —— 团队停在 `phase: 'staged'`，调度器不 wake。
2. **模型不能自己批自己的计划** —— `canApprove` 要求 `humanSpokeAt > plan.stagedAt`。
   "人类说过话"的证据是 `seenTurns` 里最大的 `at`（只有用户消息会写那张表）；
   读不到就给 `null`，`canApprove` 如实拒绝（`no-human`），**不猜一个时间**。
3. **批完要通知模型** —— `approvalSteerText` 那条控制消息，由 `approve-plan` 返回的
   `steer` 带出去。

**三个动作共用一条 op 实现**（`opPlanAction`），只差一个状态迁移。拆成三个函数就得把
"读名册 / 比对 plan / 落盘 / 把拒绝翻成 HTTP"抄三遍，而抄出来的三份迟早会在某个判据上
分叉 —— 那正是"面板上两种不同错误"的来源。

**两个坑**：

- 计划状态串是**连字符**（`awaiting-approval`），不是下划线。客户端的 `PLAN_STATE` 副本
  第一版写成了下划线，于是每一次批准都被服务端判成 `bad-state`。
- `rt.mutateTeam` 成功时返回**写好的名册本身**，不是 `{ ok: true }`。第一版按
  `written.ok` 判，于是每一次成功都被当成 500（`计划没能落盘`）。

## 6.7 历史团队归档（`lib/client/archive-view.js` + `archive-team` / `unarchive-team`）

归档是**从主列表挪走**，不是删除：`archivedAt` 一个时间戳，数据一个字节都不动，
随时能拉回来。

**不让归档的三种情况**，每种给一句能照着做的话：还有没完成的任务（`open-tasks`）、
停在计划审阅（`staged`）、已经归档过了（`archived`）。判据只在
`archivabilityOf` / `opArchiveTeam` 里各写一次，**面板不另写一份**。

`listTeams` 的摘要为此多了两个字段：`archivedAt` 与 `openTaskCount`。后者只数**真任务** ——
把 `kind: 'chat'` 算进来会让每个聊过天的团队都归不了档。

## 6.8 这一轮抓出来的一个真 bug（`isRecord` 没定义）

给 `listTeams` 加 `openTaskCount` 时，`openTaskCountOf` 用了 `isRecord`，而
`lib/state/team.js` **没有这个函数**。后果不是"那个字段是错的"，而是 `listTeams` 整个抛错 →
每个团队都进 `skipped` → **22 条用例同时红**（`list-teams`、`create-team`、迁移、默认团队名、
模型设置……全都挂在"列表是空的"上）。

教训：一个未定义标识符在**读列表**这一层炸掉时，症状会散布在整个面板上，而报错信息里
完全看不到它。先跑一遍全量再看局部，比盯着一条红用例猜要快得多。

## 6.9 同一轮挖出的两个「判据对、链路断」bug

这两个都不是判定写错了 —— 判定是对的，用例也是绿的，但**数据没送到判据手上**。

### ① `needs-attention` 永远不可能亮

`agentBadge` 里有一条判据：`input.blocked` / `input.paused` 存在 → 返回 `needs-attention`。
但 `runSnapshot` 调它时**只传了三个字段**：

```js
agentBadge({ activity, status: record.status, taskStates: work.map(t => t.state) })
```

`blocked` / `paused` 从来没进过这个对象。于是：判定用例直接喂 `agentBadge`，全绿；
真机上那个徽标**永远不会出现**。用户看到的是一个"卡住但看起来正常"的成员。

另一处同源问题：`AGENT_BADGE` 表里**没有** `needs-attention`（服务端与客户端的副本都漏了）。
于是还有第二条用例在暗处等着：`agentBadge()` 的每个返回值都必须在这张表里 ——
一旦真的产生这个值，那条断言就会红。

**修法**：快照把 `blocked` / `paused` 原样下发（面板还需要它们说"为什么要处理"），
两边的 `AGENT_BADGE` 补上这个值，`AGENT_BADGE_ORDER` / `TONE` / `agentBadgeValue`
（客户端那份同源判定表）一起对齐。

### ② `needs_verification` 只写了一行日志

`reconcile.js` 早就算出了"投递成立、入模未证实"这个结论，但 `group.js` 只把它 push 进
一个数组、打一行日志。对用户来说那等于不存在：他看到的是"我发了消息，Bot 一直没回"，
然后去重发 —— 而宿主不做跨投递去重，重发会让模型看见两遍同一句话。

**修法**：快照按**成员**汇总条数（`needsVerification`），面板在卡片上出一条横幅，
明确写"**不要直接重发**"。仍然**不自动重投** —— 是否重投是用户的决定。

两个细节：账本读不到时给 `null` 而不是 `0`（"不知道"不是"零条"），
并且这条横幅与 `blocked` / `paused` 合成**一条**（用户要做的是同一件事），
先报根因、再带待核实的数字。

### 教训

**判定用例与链路用例是两种用例。** 前者喂一个手搓的对象给纯函数，证明"给定这些输入，
输出对"；后者从入口（`snapshot(rt, teamId)`）跑一遍，证明"真实数据真的能走到那个函数"。
只有前者的项目，会在"函数都对、功能全不工作"的状态下保持长时间全绿。

这一轮之前，`needs-attention` 与 `needsVerification` 都只有前者。

## 6.10 手动解除 blocked / paused（`clear-member-block`）

§6.9 之后标记能看见了，但**只能看、不能清**。而自动自愈的条件是"下一轮健康
`turn/end`"—— 被 `blocked` 的成员恰恰是跑不起来的那一个（没配 key、余额不足），
它**永远等不到那一轮**。用户把 key 配好之后，没有任何东西会自己恢复。

所以补了 `clear-member-block` 与横幅上的「我处理好了」按钮。

**它不调 `shouldClearBlock`。** 那条判据要求"这一轮真的跑完了"，而这里用户点按钮**就是**
证据 —— 两者的证据来源不同（模型行为 vs 人的确认），混在一起会让按钮永远点不动。

**但一定要留痕**：写一条 `member-unblocked` 事件，带 `by: 'user'`、清掉的是哪几种标记、
以及**原来那条原因**。自动清不记原因，手动清必须记 —— 它是"它之前为什么停的"唯一证据。

两个细节：待核实那条**没有**按钮（正确处置是去确认，不是抹掉标记）；
`blocked` 与 `paused` 同时挂着时一次清掉两个（不让用户点两次）。

## 6.11 活动浮层（`shell.overlay`，设计 §10.1）

设计里唯一没做的那一块：用户不在团队面板里时，也该看见"团队还在干活"。

**它必须按 owner session 门控**，这是设计 §10.1 明文记的"必抄的坑"：`shell.overlay`
挂**根作用域、不随路由重挂**。不做门控，用户在 A 会话里就会看到 B 会话的团队在跑，
点它还会跳走当前工作。判据与 `lib/session/claim.js` 同源 —— 归属会话 =
`agents[leadId].sessionId`（认领时写进去的那一条）。

**三层拆分**，每一层的失败模式不同：

| 层 | 文件 | 只可能错成 |
|---|---|---|
| 判据 | `overlay-model.js` | 该显示的不显示 / 不该显示的显示了（**纯函数，22 条用例**） |
| 画法 | `overlay-view.js` | 画得难看（12 条用例） |
| 装配 | `index.js` 的 `OverlayPanel` + `ctx.slots.inject` | 注册不上 / 拿不到当前会话（6 条链路用例） |

这样分的理由很实际：`shell.overlay` 是根作用域的，**它抛错整个浮动层就没了**，而宿主
没有错误边界兜它。把会错的（判据）挪进纯函数，渲染层剩下的只是"照着画"。

**两个必须记住的实现细节**：

1. **根节点 `pointer-events: none`**。宿主那一层是点击穿透的，但插件自己铺一层全屏 div
   会把它盖死 —— 用户点哪儿都没反应。面板本体再 `auto` 收回。
2. **id 必须是自己前缀**（`agent-team.activity`）。`shell.overlay` 是 additive seat：
   复用宿主已有的 id 会**替换掉**别人那一格（宿主 catalog 原话）。

形态是**用户的持久偏好**，不是数据的函数：用户主动收起过，有活动也**不自动展开** ——
那是他明确表达过的意图。

## 6.12 又两个"字段名猜错、静默降级"

这一轮挖出的两个 bug 与 §6.9 是同一类：**不报错，只是不对**。

### ① 关系图一个成员节点都画不出来

装配层按 `snapshot.snap.members` 取成员。而快照的字段名是 **`agents`**
（`lib/snapshot.js` 的 `agents: members`）——`members` 只存在于 `plan` 里。
于是 `agents` 恒为 `[]`，真机上关系图**只有任务框、没有任何成员节点**。

`buildGraph` / `renderGraph` 的用例全绿：它们直接喂一份 `{agents:[...]}`。链路是断的。

### ② "Lead 居中"从未生效

`graph-view.js` 读 `team.leadId`，而快照的 `team` 只有 `{id,name,phase,halted}` ——
`leadId` 从来没下发。于是所有成员按名册顺序排在环上：看起来是对的，只是 Lead 不在中间。

这一条更隐蔽：布局不报错，"看起来像一张图"，只是语义没实现。

**修法**：`team` 加 `leadId`，装配层改读 `agents`，并加两条**链路用例**
（`client-graph-view.test.mjs`）直接从"快照模块的字段名"出发钉住，而不是喂手搓对象。

### 教训（第三次记同一条）

`needs-attention`（§6.9）、`needsVerification`（§6.9）、`leadId` 与 `members/agents`：
四次都是"判定层全绿、数据没送到"。**每次补一个功能，都要问一句"这个字段真的存在于
上游给我的那份对象里吗"** —— 而不是"我的纯函数拿到它会算对吗"。

## 6.13 为什么"改了却什么都没变"：profile 里是旧拷贝

2026-12-07 用户报："前端没有看到变化，输入框 @ 也看不到 agent 名字。"

**数据是好的、代码是好的、门禁全绿** —— 但我一直在验证**另一个 profile**。

### 事实链

| 事实 | 怎么查到的 |
|---|---|
| 桌面版 GUI 加载的是 `~/.dsh/profiles/**desktop**` | `cordis_inspect_query(Config)` → `packageDir` 指向 `profiles\desktop` |
| `desktop` 里那份是**目录拷贝**，457KB，21:30 | `lstat` + 比字节 |
| 源码那份是 550KB，08:18，含 overlay/plan/archive | `build-client` 的输出 |
| 我此前所有验证都指向 `profiles\**web**`（符号链接） | 只查了 `web` 就下结论 |

那个旧拷贝**没有** `overlayModel`、没有 `.at-ov{`、没有 `.at-plan{`、没有 `.at-archive{` ——
用户看不到变化是**完全正确**的，因为他跑的就是旧代码。

### 为什么我漏了

`check-installable.mjs` 只回答"这个包能不能被安装和加载"，它**不看 profile**。
于是"包是好的"与"用户看到的还是旧的"可以同时成立，而且没有任何东西会提醒我。

`@` 看不到名字也不是独立问题：`mentionPopup` 读 `snapshot.bots`，而快照里 5 个 Bot
全在（我用真实数据根跑过 `snapshot()` 验证：`@ 能列出的名字: 架构师, 开发, 需求官, 审核, Lead`）。
**它同样只是旧 bundle 的症状。**

### 修法

1. `profiles\desktop\node_modules\dsh-vyra-agent-team` → 换成指向源码的 junction
   （旧拷贝备份为 `.bak-<ts>`）。以后 rebuild 立刻生效。
2. 新增 `scripts/check-profiles.mjs`：逐个 profile 检查它装的那份是不是最新的。
   - 链接 → 看指向（断链 / 指向别处都报）
   - 目录拷贝 → 逐字节比 `client.js` / `index.js` / `package.json` / `cordis.patch.yml`
   - `--strict` 时有任何过期就 exit 1
3. 把它接进 `npm test`：`check:installable && check:client && check:profiles && test:unit`。
4. 给**检查脚本自己**写了 9 条用例（`test/check-profiles.test.mjs`），造出"链接到源码 /
   链接到别处 / 断链 / 拷贝一致 / 拷贝过期 / 多 profile 混合"六种场景 ——
   因为一个永远输出"全绿"的检查脚本比没有更糟。

### 教训

**"我验证过了"必须先回答"我验证的是用户打开的那一个吗"。**
一台机器上可能同时有 `desktop` / `web` / `headless` 多个 profile，各自的
`node_modules` 是不同的东西（有的是链接、有的是拷贝）。只在自己顺手的那一个上验证，
等于没验证。

## 6.14 `team_update` 的 132 次死循环（真机事故，2026-12-07）

用户给了 `session.v4.jsonl`（851KB / 700 行）的逐条分析。我照着核对了代码，**他的诊断全部成立**。

### 事故

一个 Lead 会话被问「你现在有几个团队成员」。第 1 步 `team_list` 拿到花名册、第 2 步
`team_post` 成功发言 —— **然后第 3 到第 134 步全部卡在 `team_update`**，132 次调用的参数
逐字节相同：`{"task_id":"k_404c8428"}`。198 秒后被人工 abort，任务卡永远停在 `working`。

模型每一轮 reasoning 都在写"这次一定带上 status"，第 40 步甚至写下 "I'm stuck in a loop"
—— **它想加，但发出去的就是没有。**

### 四个原因（逐条对应到代码）

| # | 原因 | 代码位置 | 后果 |
|---|---|---|---|
| ① | schema 只强制 `task_id` | `member.js` `required: ['task_id']` | 约束解码收敛到"最短合法 JSON"，稳定生成只含必填字段的参数 |
| ② | 校验失败是**软**错误 | `refusal()` 返回 `{ok:false}` | 宿主判 `isError: false`，模型读成"我少了个字段，补上再试" |
| ③ | 错误里**不回显**它实际发来的参数 | 同上 | "我明明带了"的错觉无法打破 |
| ④ | 无熔断 | 宿主告警只提醒、且第 3 次后不再触发 | 一直跑到 135 步被人掐断 |

### 修法（按用户的排序，四条都做了）

**① schema 逼它带**（`anyOf`）—— 这是约束解码下唯一可靠的约束点：

```js
anyOf: [{ required: ['status'] }, { required: ['note'] }]
```

**② 把"参数与意图明显不符"改成硬错误**（`hardRefusal` 抛错 → 宿主 `isError: true` →
模型走错误分支）。判据收得很窄：只有"重试同一个参数必然同样失败"的那一类才抛；
`stale` / `terminal` / "不是你的活" 仍然走软 `refusal`（模型读文案能改）。

**③ 逐字回显它发来的 JSON**，并给一个可照抄的样例。回显**不做任何美化或补全** ——
一旦"补上"缺的字段，就正好强化了那个错觉。

**④ 熔断**：同一会话 + 同一工具 + 同一参数（键序归一后的指纹）**连续第 3 次** → 硬错误，
文案要求"改用 team_post 说明并结束本回合，不要再调用 team_update"。按**连续**计数：
中间夹了别的调用就重置（用户可能真的要对同一条任务追加两次，那不是卡住）。

**没做的一条**：turn 级步数上限。那是宿主的策略（`agent-loop`），不属于插件该管的地方 ——
插件能做的是"让这一次调用不再是一个可以无限重试的软失败"，也就是上面四条。

回归用例：`test/team-update-loop.test.mjs`（12 条），四条原因各自钉住，外加"合法调用不受影响"。

## 6.15 普通会话里的 `@`（用户 2026-12-07 的第 1、2 条）

用户原话：「我说的是在普通会话中 @ AGENT，并不仅仅是 AGENT 团队的群聊中」，
并且「列表应该在输入框上方，使用小下拉框便于观看和选择」。

### 之前为什么只在群聊里

团队面板的群聊输入框是我们**自己**画的，`mentionPopup` 只管那一处。宿主的普通会话输入框
从来没有接进来 —— 所以"@ 看不到名字"在那边是**根本没做**，不是坏了。

### 挂在哪（先查了宿主，没猜）

`conversation.input.overlay` —— 宿主 composer 自带的浮层槽（`slash-menu` / `command-popup`
也在那一格）。它的 catalog 原话是 "Floating entries rendered inside the resident composer
card"，正是"输入框上方"那个位置。

宿主另外给了一条硬约束：**fixed 浮层必须 portal 到 document.body**，因为 docked composer
会把它裁掉（"the docked composer contains them"）。我们照做了。

### 一个必须说清的取舍

composer props 只给 `sessionId` 与 `inputActions`（`captureInsertion` / `insertText` /
`setDraft`），**没有给草稿文本与光标位置**。所以那两样只能从 DOM 读。

这是一处**有意的、被隔离的**耦合：DOM 读取全在 `mention-view.js`，判据在
`mention-input.js`（21 条纯函数用例）。DOM 结构变了最坏的结果是"下拉框不弹"，
不会把别的功能带下去；判错光标位置才是真正危险的（会把名字插到用户没在看的地方），
所以那部分被严格测住。

三处细节：
1. **不抢焦点** —— `onMouseDown` + `preventDefault`，否则点候选时输入框失焦，宿主先收起
   浮层，点击就丢了。
2. **插入走 `insertText(text, span)`**，不用 `setDraft`：前者是一次可撤销编辑。
3. **span 必须是刚 capture 的那一份**，且在 `insertText` 之前复核 `span.start === @` 的位置
   —— 弹框期间用户可能又打了字，用旧位置插会插错地方。

## 6.16 `@` agent 类目：第一版做错了位置（2026-12-07 第二轮）

用户第一轮反馈后我挂了一个自己的浮层（`conversation.input.overlay`）。用户第二轮实测：

> 输入 `@` 只看到文件与文件夹和对话的列表，没有看到 agent 分类的列表数据。

**那句话里有一半是我一直没看见的事实**：宿主的 `@` **本来就是一套成熟的触发词系统**
（`inputTriggers`），文件 / 文件夹 / 对话都是它的 source。它自己负责扫 `@token`、分组、
键盘导航、drill、以及插入引用 chip。

我那一层只是在**旁边多画了一个从来没被触发的浮层** —— 判定用例全绿、链路用例也"通"，
因为它测的是"我画的浮层画得对不对"，而真正的问题是**它根本不在那个菜单里**。

### 正确做法

`inputTriggers.registerSource({ trigger: '@', name: 'agent', order: 10, showGroupTitle: true, candidates, onPick })`。

契约是从 asar 里逐字核对出来的（不是猜）：

| 字段 | 事实 |
|---|---|
| `candidates(session, { query, signal })` | **必须可异步**；返回 `InputTriggerCandidate[]` |
| `Candidate.name` | 唯一必填项 —— 身份 + 精确匹配键 + 第一个搜索键 |
| `onPick({ candidate, action })` | 返回 `{ insert: ReferenceInsert }` 才会变成引用 chip |
| `insert` | `{ source, ref, label, appearance, clipboardText }`；`appearance` 只接受 `session`/`file`/`folder` |

两个照抄来的细节：**组名必须唯一**（重名宿主直接 `throw`）；
**`candidates` 不能抛**（宿主自己的 `reference` 会抛，因为它需要 retained session；
我们这一组是附加信息，抛错会把整次 `@` 菜单染红，连文件都选不了）。

### 三次试错（每一次都被真机或真实装配测试否掉）

这是本轮最值得记的一段 —— 同一个功能，我连续三次用错了探测方式：

| # | 写法 | 真机结果 | 为什么错 |
|---|---|---|---|
| 1 | 自己画浮层挂 `conversation.input.overlay` | `@` 里只有文件/对话，没有 agent | 宿主的 `@` 是 `inputTriggers` 那套系统；我画的浮层**根本不在那条路径上**，永不被触发 |
| 2 | `ctx.get('inputTriggers')` + 判 undefined 就 warn 跳过 | 日志里**什么都没有** | cordis 服务是异步 committed 的，`apply()` 那一刻还没就绪 → 静默走了跳过分支 |
| 3 | 把 `inputTriggers` 写进 `inject: [...]` | **整个插件 pending**，面板一起消失 | 服务不可用时 cordis 不调 `apply()`；真实装配里它确实不可用 |

**正解是 `ctx.inject([deps], cb)`** —— cordis 的**可选**服务作用域：

```js
ctx.inject(['inputTriggers'], (scoped) => {
  const triggers = scoped.inputTriggers
  return triggers.registerSource(source)   // 返回值就是卸载函数
})
```

服务就绪 → 建作用域并调 callback；服务缺席 → **callback 不执行**，插件其余部分照常。
`ui-conversation` 自己就是用这个写法挂 `commandUi` 的（asar 里可查，不是我推的）。

三次错误的形状不同，但根子是同一个：**我没有先确认"这个能力在宿主里到底通过哪条路暴露"，
就先动手写了**。第 1 次错在渲染位置，第 2 次错在时序，第 3 次错在依赖声明方式。

### 一条被真实装配测试抓住的装配错误

第一版日志出口写成直接读 `ctx.log`：

```js
CLIENT_HOST_LOG = typeof ctx.log === 'function' ? { log: ctx.log } : null   // ✗
```

cordis 的 ctx 是受限代理，**访问未 `inject` 的服务会抛**
`cannot get property "log" without inject`。单元测试发现不了 —— 它需要真的跑一遍宿主装配，
而仓库里正好有那条用例（`test/client-loader.test.mjs` 的
`★ 30: the real host loader activates the entry`），立刻红了四条。改成 `ctx.get('log')`
（那个方法是**允许**的探测）。

### 第四次：数据源挂在了**另一个组件的生命周期**上（这才是真因）

前三次都在查"注册"这条路。第四次才发现问题根本不在注册 —— 而在**数据**：

```js
// ✗ 上一版
async candidates(_session, req) {
  const snap = sourceOf().state().snap   // ← 这是**团队面板自己轮询**的快照
  return candidatesFromSnapshot({ snapshot: snap, query: req.query, t })
}
```

用户是在**普通会话**里打 `@`。那时团队面板没打开、轮询没启动，`snap` 永远是初始空值 →
`candidates()` 回 `[]` → **宿主不渲染这一组**。

而"这一组不渲染"的症状与"根本没注册"**完全一样**（`@` 里只有文件/对话），
所以前三次我一直在注册方向上找，越查越远。

**修法**：`candidates()` 自己取数据（`collectBots()` → `list-teams` + `snapshot` 两个 op），
与面板是否打开完全无关。加 1.5 秒缓存 + 在途去重（`candidates` 每次按键都调，
4 字查询否则会打 8 个请求）；失败时回**上一份成功结果**而不是空数组
（空数组会让菜单里的 agent 组突然消失）。

### 第五次：`insert.source` 编了一个不存在的名字

排序修好、能看到 agent 组之后，用户 @ 了 Lead 并发出去，报：

```
slash: no serializer for reference source "agent-team"
```

**这不是"少注册一个序列化器"，而是"我编了一个 source 名"。**

宿主的 `serializeReference(source, ref)`：

```js
const owner = this.deps.roster.all().find((s) => s.name === source)
if (owner?.codec === undefined) return Promise.reject(new Error(`slash: no serializer …`))
return owner.codec.serialize(ref, signal)
```

它按 **`s.name === source`** 反查 owner。我的 source 注册名是 `'agent'`，而 `insert.source`
我写成了 `'agent-team'`（当时觉得"更清楚"）—— 同一个 registry、两套名字，必然对不上。
契约里 `codec` 那行也写得很直白：**`required for sources producing insert outcomes`** ——
我看到了那句，判断是"我用了 insert，应该要加吧"，然后**没有回头去加**。

两处修：

1. `insert.source` 改成**由组名派生**（`MENTION_REF_SOURCE = MENTION_SOURCE.name`），只有一处真相；
2. source 上挂 `codec: { clipboardText, serialize }`。`serialize` **永远 resolve**
   （契约原文：失败会*阻断发送*）—— 拿不到名字就退回 `@agentId`。

一个连带细节：`codec.serialize(ref)` 只拿得到 `ref`（agentId），拿不到显示名。
所以 `onPick` 时把 `agentId → 名字` 记进一张有上限的 Map，序列化时查回去，
否则模型会收到 `@b_6d1fcec1` 这种它看不懂的东西。

### 四次的共同形状

| # | 错在哪 | 我当时以为的问题 |
|---|---|---|
| 1 | 渲染位置（自己画浮层） | "浮层画得对不对" |
| 2 | 探测时序（`ctx.get` 在 apply 时还没就绪） | "服务在不在" |
| 3 | 依赖声明（写进 `inject` 让整插件 pending） | "怎么保证服务可用" |
| 4 | **数据源**（读别人的组件状态） | "注册成功了吗" |
| 5 | **标识符**（自编 source 名）+ 缺 `codec` | "名字更清楚更好" |
| 6 | **`order` 方向**（`lower = higher` 读反了） | "10 比文件名靠前" |

**这六次里，没有一次是"逻辑写错了"。** 全部是"我对宿主契约的理解差了半步"：
要么没读全（5、6），要么读了 API 名没读语义方向，要么验证路径不是用户的实际路径（2、3、4）。

**四次里只有第一次是"我写错了"，其余都是"我验证的不是用户的真实路径"。**
每次我都用一条**看起来通过**的用例说服了自己，而那条用例的输入是手搓的对象。

真正的教训不是"要多写测试"，而是：**测试必须复现用户的实际处境**
（普通会话、面板未打开、服务异步就绪），以及**读契约要把"可选/必填、方向、谁按它反查"
三件事一起读完**。这一轮的 `test/client-mention-wiring.test.mjs` 与
`test/client-mention-source.test.mjs` 就是据此写的。

### 教训

**纯函数用例证明不了"它是被挂在那里的"。** 这已经是同一个根因的第三次表现
（前两次是 `needs-attention` / `leadId` 的"判定对、数据没送到"）。

现在每条新功能都必须有一条从 `apply()` 出发、断言"宿主真的收到了什么"的用例。
这一轮补的是 `test/client-mention-wiring.test.mjs`（9 条），最关键的两条是：
**stub 没有 `inputTriggers` 时面板仍要照常装上**（钉住第 3 次那个错误），
以及 **`candidates` 必须自己取数据**（钉住第 4 次）。

## 6.17 日志：让下一次排查不用再解析 851KB 的 jsonl（用户第 2 条）

用户原话：「为了避免死循环这种情况，需要尽量打印运行日志，好进行排查和判断。」

那次 132 次循环之所以只能人肉逐条解析，是因为**成功的调用不留痕、失败的调用只回给模型、
日志里什么都没有**。三件事都补了：

### ① 客户端 `logClient`（`lib/client/index.js`）

- 全部带 `[dsh-vyra-agent-team]` 前缀（宿主控制台里混着上百个插件）。
- 分级；`debug` 用 `window.__DSH_AT_DEBUG__ = true` 打开 —— 默认关，因为 `@` 候选
  每次按键都算一遍，默认打开会把控制台刷爆，**那反而让人不想看日志**。
- **双出口**：宿主日志（`ctx.get('log')`）+ 控制台。控制台会被刷新清掉，宿主日志不会。
- 三个关键点各留一行：source 注册成功 / 没有 `inputTriggers`（这是"@ 里没有 agent 类目"
  的唯一线索）/ 候选数量。

### ② 工具层 `logLine`（`lib/tools/member.js`）

`team_update` **每次调用**都留一行，成功也留：

```
team_update 成功 task_id=k_xxx status=completed note=0字 证据=0
team_update 第 2 次连续相同参数 task_id=k_xxx
team_update 拒绝（缺 status/note）task_id=k_xxx 参数={"task_id":"k_xxx"} 连续第 3 次
team_update 熔断：连续 3 次相同参数 task_id=k_xxx，已要求模型换路线
```

一个正在打转的会话会在日志里变成十几行一模一样的东西 —— **那是最好认的信号**。
走结构化通道 `rt.log.log(level, event, ctx)`（与 `group.js` 的 `logAt` 同一个出口），
宿主日志面板按 level 过滤时能正确归类。

### ③ 日志本身不许搞坏功能

`logLine` / `logClient` 的每个 `try` 都有 catch。有一条用例专门钉这个：让 `rt.log` 抛错，
断言一次合法上报仍然 `ok: true`。

## 6.18 `create-task` 建了任务卡却没建 work（2026-12-07，用真实团队发现的）

用户要求「使用真实的团队测试」。我用脚本给 4 个真实成员派了 4 条代码审查任务 ——
`create-task` 全部返回 `ok: true`、`taskId` 也有，但**四条任务全停在 `pending`，四个成员全 `idle`**。

日志给出了答案（这正是那一轮加日志的价值）：

```
{"ev":"dispatch.no-work","team":"t_f1db549e","agent":"a_6d1fcec1","task":"k_495ee3f6"}
```

`dispatch.no-work` = 调度器 `claimTicket` 的第 ⑤ 道闸 `taskHasWork(task)` 拦住了：
名册上必须有 `task.outgoing.workId`，没有就在**落盘之前**退出。而那一行的注释写着：

> 人建的任务由工具层在有 work 之后再来 kick（Task 19/20 的契约）

**但面板上的「建任务」没有那个"工具层"。** 于是它建出来的每一条任务都是一张
永远排不出去的死卡 —— 用户看到的是"点了建任务，什么都没发生"，而且**没有任何报错**。

### 修法（`web-routes.js` 的 `opCreateTask` + 新的 `attachWork`）

与 `group.js` 派群消息那一段同构：`db.createWork(...)` → 把 `workId` 写进
`task.outgoing` → 路由层的 `KICK_AFTER` 再发起 kick。

三个照抄来的细节，每个我都先写错过一次：

| 细节 | 正确值 | 我第一版写的 | 后果 |
|---|---|---|---|
| `createWork` 的 `kind` | `delegation` | `'task'` | 账本 `invalid_argument`（那是**名册里**任务的 kind，不是 work 的） |
| 要不要 `appendInbox` | **不要** | 又插了一条 | `createWork` 自己就插了 `request` 信；多插那条 kind 非法 |
| `rt.db` 的形状 | 可能是**函数** | 直接当对象用 | `typeof db.createWork` 判 undefined，work 静默没建 |

顺序是硬约束：**先建 work，再写名册**。反过来一旦 `createWork` 失败，名册上就留下一个
指向不存在 work 的引用 —— 调度器会去领它、`ledgerProbe` 回 null、每轮 `no-work`，
而且看不出是数据坏了。

降级：`assignee` 为空（还没决定给谁）时不建 work（没信可投是对的）；账本不可用时任务卡
照常建出来、`workId` 如实回 `null` —— 任务卡本身有意义，不该因为建不了 work 就失败。

### 用真实名册 + 真实 SQLite 验证

`scripts/verify-create-task.mjs` 复制真实名册到临时目录、起真账本、跑真路由：

```
ok: true
taskId: k_e02742e5
workId: w_4d057309
名册 outgoing: {"workId":"w_4d057309"}
账本 work: queued to=a_6d1fcec1 kind=delegation
待投递的信: 1 request
✔ 通过：work 建好了，调度器会认它
```

写那个脚本时也踩了三个坑（都记在脚本注释里）：写权锁按数据根判定（临时目录必须建在
系统 temp，不能建在真实数据根旁边）、`isHeld()` 问的是"**本窗口**持有吗"（不是"被别人
持有吗"）、`acquire()` 回的是 `{ readOnly: false }` 而不是 `{ ok: true }`。

## 6.19 团队审查（真实名册，4 个角色各自的维度）

用 `scripts/audit-arch.mjs` 做了机器化的架构审查：

```
模块 63 个，内部 import 123 条，循环依赖 0 处
被依赖最多：lib/state/team.js(8) / lib/tasks.js(8) / lib/bot/store.js(7) / lib/ids.js(7)
client 越界 import 服务端模块：无
```

**三项都是好的**：没有环、耦合中心是"数据层 + 常量"，client/server 边界干净
（`lib/client/*` 只 import `constants` / `ids` / `capabilities` 这三个共享面）。

实现审查（静默 catch）我写了个扫描器，报了 87 处 —— 但抽查发现**假阳性太多**
（它把注释里的 `return null` 也算了进去），于是**把那个脚本删了**：
一个输出不可信结论的检查工具比没有更糟，这一点在这一轮已经吃过四次教训。

## 6.20 真实团队的四份审查（2026-12-07，重启后跑通）

`create-task` 修好之后，四个真实成员被真的唤醒了。派了四条审查任务，
**三条完成、一条因并发名额排队**：

| 角色 | 任务 | 结论 |
|---|---|---|
| 架构师 | 验证 create-task 是否建 work | ✅ 独立复现："重启前 4 条任务连 `outgoing` 键都不存在、全 pending；重启后 `k_04d26354` 挂上 `w_8a20bb3` 并已派工" |
| 审核 | 测试是否覆盖真实路径 | ⚠️ **「1811 条单元用例 0 个加载真宿主；真宿主 e2e 30 条且默认 gate 不含。44 处 `doesNotThrow`、249 处 `===true`。」** |
| 需求官 | 用户可见的缺口 | ⚠️ 三条需求："#2 日志满足、#1 部分、#3 部分"，并指出了四个静默失败面 |
| 开发 | 错误处理与失败路径 | ⏳ 排队中（并发名额） |

### 「审核」的那条是最有价值的批评

它定量指出了我这几轮反复翻车的**结构性原因**：`npm test` 跑的是 1821 条单元用例，
它们**一个都不加载真宿主**。而真正能抓住"挂错位置 / 服务探不到 / 数据源挂错组件"的
那 30 条真宿主用例，**不在默认 gate 里**。

这直接解释了 §6.13 里那个「我验证的不是用户的真实路径」。

### 「需求官」挖出的四个静默失败面

1. **`@名字` 之外，`@agentId` 不被识别** —— 实测 `parseMentions('@b_6d1fcec1 …')` 返回 `[]`。
   若宿主某条路径让正文里出现 id（剪贴板、草稿恢复、markdown 化），整条消息会**静默回退给 Lead**。
   → **本轮已修**：`mentions.js` 加 `registerAgentIds`，`group.js` 在解析前登记 id 表。
2. **`unknown-mention` 的说明用户看不到**：notice 只挂在失败信封的 `error.notices` 上，
   成功路径（回退给 Lead）的前端没有任何消费点。
3. **双点名 `@架构师 @Lead` 只由 Lead 回答**，用户以为叫了两个人。
4. **「有没有回答」停在"发出去了"**：状态条显示的是"欠着回复"，而成员不调 `team_post`
   用户在群聊里一个字都看不到。

这四条我**没有全部修完** —— 第 1 条修了，其余三条记在这里（见 §7）。

## 6.21 一条死卡堵死整个成员（2026-12-07，真实团队排队时暴露）

`create-task` 修好之后，四条审查任务里**只有「开发」那条永远 pending**。日志里没有它的
任何记录，只有修复前那条旧死卡的重复：

```
{"ev":"dispatch.no-work","agent":"a_d2d6be6f","task":"k_000eccc1"}   ← 修复前建的，没有 work
（k_fda069e7 —— 有 work 的那条 —— 一次都没被领过）
```

### 根因

`pickTask` 按 id 升序挑第一条 pending，挑中 `k_000eccc1`（id 更小）→ `claimTicket` 的
第 ⑤ 道闸 `taskHasWork` 判 `no-work` → **整个 claim 退出**（不是"跳过它看下一条"）。

于是**一条没有 work 的历史任务，会永久堵住同一个成员后面所有的活卡**。
用户看到的是"我建了任务，它一直 pending"，而且没有任何报错。

这不是我这一轮引入的 bug —— 它是"人建任务没有 work"那个老问题的**长期后果**：
以前所有面板建的任务都是死卡，它们堆在队列前面，把后面正常的活全挡住了。

### 修法

`pickTask(team, agentId, { skipWithoutWork })`：在选择阶段就跳过没有 `outgoing.workId`
的任务，让后面的活卡有机会被挑中。`scheduler.claimTicket` 传 `true`。

两处细节：

1. **`blockedForMe` 的判据要跟着走**。否则"我名下有一条没 work 的死卡"会命中它，
   把整个选择也堵死 —— 那就等于没修。
2. **默认 `false`**，保持 `pickTask` 的历史契约不变（"有没有 work"是调度器的知识，
   不该由这个纯函数自己猜）。

守护：`claimTicket` 里那道闸**保持原样**（派一条没有信的空任务会让它被误标
`in_progress`，那更糟）。跳过的位置只能在选择阶段。

### 这条是怎么被发现的

**不是我读代码读出来的，是真实团队跑出来的。** 三条审查任务完成、一条卡住，
"为什么偏偏是这一条"逼出了整条链路。这正是用户要求"使用真实的团队测试"的价值 ——
单元用例不会排队，也不会有历史死卡。

## 6.22 熔断的两处加固（「开发」审查的高风险项）

「开发」那份审查里最狠的两条，我按它们的判断改了：

### ① 熔断计数在内存里，重启归零

`noteRepeat` 的表挂在 `rt` 的 Symbol 上 —— **进程内**。重启就归零，于是"每次重启又白送
3 次同样的死循环"。那次 132 次的事故在长会话 / 频繁重启下照样可能复发。

修：熔断触发时把 `agent.blocked`（`reason: 'tool-loop'`）**落盘**。那是名册上的持久标记，
`failure-class.js` 认它、调度器据此不再派活、面板 `needs-attention` 徽标也会亮；
清它只有"下一轮健康 `turn/end`"或用户手动解除 —— 正好是"需要人看一眼"该有的语义。

写名册失败**不挡熔断**（主作用还是抛错），只留一行 warn 并在文案里说清。

### ② 参数一扰动，熔断就形同虚设

原来的判据是"连续同一参数（逐字节指纹）"。模型只要在 `task_id` / `note` 上多一个空格、
换个措辞，每次都是"新参数"，计数永远回到 1 —— 熔断形同虚设。

修：加**第二道闸**「同一工具连续抛硬错误 N 次」（`FAILURE_WINDOW = 4`），不看参数。
一次成功就清零（否则长会话里零散的正常 `stale` 会累积到上限，把正常会话误熔断）。

判据收得明确：**只算抛硬错误的那一类**。`stale` 是软错误（返回不抛），不计 ——
因为模型读到 stale 能改（换令牌 / 等下一次派活），那不是"卡住"。

### 一条自我修正

写这两条时我先写了「参数变了就该重置计数」的用例 —— 那是**旧语义**。
新语义下"参数变但一直失败"必须熔断，两个用例直接冲突。我改的是用例的期望，
不是把第二道闸删掉：因为它防的正是那个漏洞。

## 6.23 e2e 真的接进 gate 之后，立刻抓出两个 bug（2026-12-07）

用户批准「把 e2e 接进 `npm test`」之后，第一件事就是它开始**自己抓 bug**。这不是"测试变慢
了所以偶发"——两次都是**能被证明的插件缺陷**，而且都是"用户会真的遇到、且不会自愈"的那种。

### ① 只有 `failed` 的任务会被顺手报出来，`failure.message` 之外什么都没有

`waitSnapshot` 超时只吐 `{id, status, assignee, subject}`，于是抓到的那一轮只知道
「Lead 的主对话失败了」，不知道**为什么**。加了 `failure` 字段之后真相立刻出来：

```
failure.code    = 'turn-error'
failure.message = "Cannot read properties of undefined (reading 'kind')"
failure.hostCode= UNKNOWN
```

这是一句**只知道结果、不知道位置**的报错。本插件里所有 `.kind` 读点都有 `isRecord` 护栏，
光看代码推不出来是谁读的 —— 而宿主**一直在** `reason.error.stack` 里给栈。

修：`turn-failure.js` 采 `stackOf(error)`（只留前 8 个调用帧，第一行 `Error: message` 不重复
留），一路带到 `task.failure.stack` 与 `agent.session.log` 的 `turn.failed`。没有栈时**不写这个
键** —— `stack: undefined` 会让宿主的 lossless-JSON 校验把整条工具结果判非法（§6.15 踩过）。

这也是排查纪律本身的一条：**证据要留在能被看到的地方**，不能只留 half of it。

### ② 「Bot 明明空闲、任务却一直待派工」，而且**永远不会自己好**

真正要命的是第二次抓到的形状（e2e `t04`）：

```
k_93aea87b  status=pending  assignee=Bob   work=w_375a1d15
Bob: activity=idle  busy=0  max=4  current=null
```

Bob 完全空闲、名额 0/4、任务有 work —— 但它就是不动，45 秒都没动。追下去是一条**死路**：

1. 群里 `@Bob 一句话` → `dispatchTo` 建 work + 任务，然后 `kickAgent`；
2. 那次派单**失败**（物化 / 投递 / `no-work` 任一条）→ `rollbackByToken` 把任务退回 `pending`、
   work 退回 `queued`、成员回 `idle`；
3. 之后**再也没有事件** —— 成员本来就是 `idle`，再写一次 `idle` 不产生新的状态边。

于是"下一次闲置边"是最后一次机会。而 `onMemberIdle` 在这里返回的是
**`already-has-work` / `busy` → `IDLE_ACTION.NOTHING`**（注释写着"等调度器派"）。

**那个注释是错的**：调度器不是守护进程，它只在被 `kickAgent` 叫醒时才动作。没人叫醒就
永远不派。用户看到的是「Bot 空闲、任务待派工」，而且**不会自愈**（没有"下一次"）。

顺带还挖出一条更隐蔽的同类：`chatHeld` 那道闸（"主对话那条还没答完，下一条闲置边再放"）
把**还没投出去的** `queued` work 也算成"主对话正在答"，于是同样回 `busy` 而不叫醒 —— 两条
合起来正好是 e2e 抓到的那个形状。

修（`group.js` 的 `onMemberIdle`）：在名额 / 主对话两道闸**之前**加一道判据 ——
名下有没有 `queued` 的 open work？有就返回 `{ ok: true, reason: 'work-queued', promoted: 0 }`，
装配层据此 `kickAgent`。

- 判据用**账本上那条 work 的状态**，不用"有没有 work"：`running` 说明已在投或模型正在跑，
  那时再 kick 只是空跑一次（`running` 仍然走原来的 `busy`）。
- `ok: true` 是**故意**的：契约里 `ok: true` 只表示"调用方应当 kick"，不代表新建了 work；
  `promoted: 0` 把这件事说清楚。
- 顺手改掉了一条**钉住错误行为**的旧用例（它断言这里回 `nothing`）。那不是"测试变红所以改
  期望"，而是那条断言本身就是死路的守卫 —— 我在用例里写清了为什么。另加一条反向用例：
  work 已经 `running` 时**不许**再 kick（否则每次闲置都空跑一次）。

### 这一节的教训

「把 e2e 接进 gate」的价值不在于覆盖率数字，而在于它**立刻找出了两条只靠读代码找不出来的
缺陷** —— 一条是"证据没留全"，一条是"永远不自愈的死路"。两者都不在 1826 条单元用例的
视野里：前者要靠**真实报错**，后者要靠**真实时序**。

### 修完之后立刻反查：这条修复自己会不会变成新的死路

`work-queued` 让"kick → 派不出去 → 闲置边 → 再 kick"成为可能。如果那条 work 是**结构性**
派不出去（模型没配 → 物化一直失败；信箱空了 → 永远 `no-work`），就会无限转：每次都真的去
建会话、去投递、打一行日志，而结果永远是「待派工」。

所以同一次改动里加了活锁闸：同一条 work 最多白试 `KICK_ATTEMPTS = 3` 次，之后**不再自动
重试**。计数挂在 `rt` 的 Symbol 上（进程内，与工具层熔断同一做法 —— 重启归零可接受，因为
重启本来会走一遍重启对账）。

关键在"之后"的形状：它返回 `reason: 'kick-exhausted'`，且 `createGroup` 把它归进
**`BLOCKED`**（不是悄悄 `NOTHING`），并 warn 出该去看哪几条日志
（`dispatch.materialize-failed` / `dispatch.delivery-failed` / `dispatch.no-work`）。

**悄悄停掉就是修复前那个坑**（"永远不自愈且没有原因"）；放弃自动重试可以，但必须让人看见。
这条纪律写成了用例：断言 `action === BLOCKED`、断言 warn 里点名了日志事件名。

## 6.24 一条卡了 72 分钟的任务，和一个从没跑过的扫描（2026-12-07）

派真实团队审这次改动时，**审查任务自己卡住了**。这不是巧合 —— 它正好演示了那个缺陷。

### 现场（账本上的证据链完整且矛盾）

```
task:  status=in_progress   attemptId=att_d5f2002e   sessionId=agent-team-task-k_0670d95a-…
work:  status=running       deliveryKey=att_d5f2002e#30   activeTurn=null
inbox: deliveredAt=21:07:52.972   ackedAt=21:07:53.454
会话日志: 只有 1 行 `session` 头，isSeeded=false       ← 这一轮从来没开跑
```

翻译：宿主接受了这条消息（投递成立）、模型也把它读进了上下文（入模确认），
**然后什么都没有发生** —— 连 `turn/end` 都没有。

而 `turn-failure.js` 只在**收到** `turn/end` 时收尾。没有事件，就没有回调：任务永远
`in_progress`，`work` 永远 `running`，那个 Bot 的并发名额被永久占住，用户下一句话只能排队。

### 修：加"停滞收尾"这一档

新增 `stallOf()`（纯函数）与 `failStalledTasks()`，判据是**三个证据同时成立**：

| 证据 | 为什么必须有 |
|---|---|
| 投递成立（有 `deliveredAt`） | 没投出去的归"重启对账"那一档，不是卡住 |
| 入模已确认（有 `ackedAt`） | 同上 —— `needs_verification` 明确要求**不自动判死** |
| 超过 10 分钟没有任何进展 | 模型慢 ≠ 卡死；10 分钟足够任何一次正常推理跑完并被 `turn/end` 记下 |

三个同时成立时，"这一轮没跑"是唯一解释。收尾动作与 `failOpenTasksOf` 保持一致
（落 `failed`、清令牌、结算 work），但**不标 `blocked`** —— 认不出原因就不惩罚成员
（`failure-class.js` 的既定纪律），只把分子回落成 `idle` 释放名额。

加了独立定时器（5 分钟一次，`unref` 过，可注入 `stallSweepMs` / `stallSetInterval`）。
它和"闲置会话释放"**分开**挂，因为默认行为必须不同：后者不挂只是不整洁，前者不挂就是
永远卡死。

真机回验：那条卡了 72 分钟的任务，`stallOf` 准确判 `{ stalled: true, idleMs: 4349453 }`。

### 顺手挖出来的第二个 bug：一个从没跑过的扫描

写这个定时器时把依赖显式传成参数（而不是靠闭包），理由是"`rt` / `config` / `log` 都在
`apply` 里"。写完顺手检查旁边那个 `sweepIdleSessions` —— **它也是模块作用域**，
同样直接引用 `rt` / `config` / `log`。

也就是说：**闲置会话释放那个扫描，自写出来起每一次调用都在抛
`ReferenceError: rt is not defined`**，而调用点是

```js
void sweepIdleSessions().catch(() => undefined)
```

异常被 `.catch` 静默吞掉。所以它从来没有真正跑过，而且**没有任何地方能看出来**
（`sessions.swept` 那行日志一次都没出现过）。既有用例只断言"定时器挂上了"，从不跑回调，
所以一直是绿的。

修法：两个扫描函数的依赖全部显式传参；另加一个 `rt.sweepStalled()` 出口，让用例验
**扫描本体**而不是"能不能手摇定时器"（后者会被"只读窗口不写盘"那道正确的守卫挡住，
于是用例变成空转）。

### 第三次踩同一个坑：依赖注入不是风格问题

把停滞定时器的回落从 `every`（测试替身）改成真实 `setInterval` 之前，它让"手摇一次
定时器"跑了两件事，`对方退出后定时器必须恢复写权`那条用例当场红。`every` 那个替身的
契约是"**只有一个回调**"，第二个消费者必须有自己的接缝 —— 这与 `sessionSetInterval`
当初被造出来的理由逐字相同。

### 教训

单元用例断言"定时器挂上了"，而真实缺陷发生在"回调跑起来之后"。**挂上 ≠ 跑得动**。
这类缺口只有"手摇一次、并且断言它真的做了事"才抓得到 —— 这与 §6.23 那条"e2e 接进 gate
立刻抓出两个 bug"是同一类：**覆盖率的数字不说明问题，能跑到的那条路径才算**。

### 真机回验（重启之后，2026-12-07 22:40）

重启让新代码生效，第一次 tick（5 分钟后）就收掉了那条卡了 90 分钟的任务：

```json
{"ev":"turn.stalled","team":"t_f1db549e","agent":"a_e35117ea",
 "tasks":["k_0670d95a"],"idleMs":5438147,"thresholdMs":600000}
```

结果是**全链路都对**：

| 观测点 | 结果 |
|---|---|
| 任务状态 | `in_progress` → `failed` |
| `failure.code` | `stalled` |
| 用户可见消息 | 「这一轮在 91 分钟里没有任何进展……已自动判失败并释放并发名额 —— 这句话可以重发。」 |
| `attemptId` | 已清空（迟到的 `team_update` 会被判 stale） |
| 成员状态 | `working` → `idle`，名额 `1/4` → `0/4` |
| work | 已结算，`summary` 写上收尾原因；该团队开放 work `1` → `0`（没留孤儿） |

再派一条新任务给同一个成员：`pending → in_progress → completed`，一切正常。
所以"卡死"不再是一个需要人介入的终局 —— **它会自己结束，而且结束之后系统是干净的**。

### 顺带确认的一件事：中文没有编码问题

复测时用 PowerShell 的 `Invoke-WebRequest -Body` 发中文，正文变成了 `??`（90 个中文全变
问号）。查下来是**调用方**的问题：PowerShell 那个参数默认不是 UTF-8，文本在**发出之前**
就坏了。换成 `fetch`（一定按 UTF-8）之后，`subject` / `description` 读回来一字不差，
审核也回了「是：UTF-8 复测中文完整」。

记一笔是为了下次别再误判：`??` 的形状很像插件破坏了编码，但实际是发请求那一侧的问题。
`scripts/post-task-utf8.mjs` 现在是"确定用 UTF-8 的调用方"的样板。

## 7. 还没做的（诚实）

- **失败分类的关键词表没有真机验证过**。只见过一条真实报错（`no provider/model`），
  其余几十条是按"最可能的说法"写的。认不出的会落 `unknown`（最保守的一档，不会误伤），
  但真要让它可信，得用真实报错研磨一遍这张表。
- **入模对账不自动重投**。这是**有意**的（见 §3.1 / §6.1）：宿主没有跨投递去重，
  `acked_at` 空还可能是"模型还没跑到下一轮"。真要重投必须由人确认。
- **闲置会话释放默认不启用**：需要配置里给 `sessionSweepMs`。这是有意的（不给宿主多
  一个定时器），但也意味着**它现在基本不会跑** —— 得有人真开着它才知道能不能用。
- **误报窗口**：`unackedInbox` 只看 `acked_at`，不区分“投递后 50ms”与“投递后 50 分钟”。
  所以"待核实 N 条"在刚投递的几十毫秒内也可能闪一下。
- **活动浮层 / `@` 类目都未在浏览器里肉眼验证**。装配链路有用例从 bundle 的 `apply()`
  走到底，能证明"注册进了 `shell.overlay` / 调了 `inputTriggers.registerSource`、门控生效、
  不抛错"；但"看起来对不对"只能靠肉眼。桌面版 GUI 的访问凭据是 authority 绑定的签名
  cookie，属于宿主的认证边界，没有绕过它去截图。
- **`npm test` 现在含真宿主 e2e**（2026-12-07 用户批准后接入，§6.23）。它一上来就抓出两条
  真 bug —— 所以那条"结构性原因"已经补上了。代价是 `npm test` 从 ~40s 变成 ~225s，且需要
  本机有装好的 DSH（没有时那 8 个套件会 `⊘ skipped` 而不是红）。
- **`unknown-mention` 的说明用户看不到**：notice 只挂在失败信封上，成功路径（回退给 Lead）
  的前端没有消费点。「需求官」审出来的，未修。
- **双点名 `@架构师 @Lead` 只由 Lead 回答**：用户以为叫了两个人。设计如此还是缺陷待定。
- **「有没有回答」停在"发出去了"**：状态条显示"欠着回复"，成员不调 `team_post` 时
  用户在群聊里看不到任何东西 —— 他无法区分"没发出去"和"发出去了但没回"。

## 8. 整期现在的状态

| 条目 | 状态 |
|---|---|
| `acked_at` 入模确认 | ✅ |
| 重启对账 `adopt_live` / `requeue` / `needs_verification` | ✅（含面板可见） |
| 失败分类 | ✅（关键词表待真机验证） |
| 重派 / 接管 `reassign` | ✅ |
| `team_resume` | ✅ |
| work 级祖先链循环检测 | ✅ |
| 闲置会话释放（Q1） | ✅（默认不启用） |
| 关系图（§10.2） | ✅ |
| 计划审阅（§10.5，三个 op + 面板卡片） | ✅ |
| 历史团队归档（§11.3 末条） | ✅ |
| `needs-attention` 徽标 + 「待你处理」横幅 | ✅ |
| 手动解除 blocked / paused | ✅（`clear-member-block` + 按钮 + 事件留痕） |
| 活动浮层（§10.1 `shell.overlay`，三形态 + owner-gate） | ✅（链路已验，肉眼待验） |
| `team_update` 死循环（schema / 硬错误 / 回显 / 熔断） | ✅ |
| 普通会话输入框的 `@` 下拉框 | ✅（改为 `inputTriggers` source，链路已验） |
| 运行日志（客户端 + 工具层） | ✅ |
| `create-task` 建 work（面板建的任务能真派出去） | ✅ |
| `@agentId` 形态解析（`registerAgentIds`） | ✅ |
| 死卡（无 work）不再堵住活卡（`pickTask` 跳过） | ✅ |
| 熔断落盘（`agent.blocked`）+ 失败窗口第二道闸 | ✅ |
| 失败栈留存（`failure.stack` + `turn.failed` 日志） | ✅ |
| 「挂 queued work 却不叫醒」的死路（`work-queued`） | ✅ |
| 配套活锁闸（`kick-exhausted` + `BLOCKED` 告警） | ✅ |
| 真宿主 e2e 接进 `npm test` | ✅ |
| 停滞收尾（`stallOf` + `failStalledTasks` + 独立定时器） | ✅ |
| `sweepIdleSessions` / `sweepStalledTasks` 的闭包依赖（从没跑过） | ✅ |

验收：`npm test` → **1835 / 1835** 单元用例 + **8/8** 真宿主 e2e 套件（一次跑完）；
`build-client --check`、`check-installable`、`check-profiles --strict` 三项均通过。
