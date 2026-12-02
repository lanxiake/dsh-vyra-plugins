# 架构评审 · 采纳记录

> 评审日期：2026-12-02 ｜ 评审报告：[2026-12-02-design-review-architecture.md](./2026-12-02-design-review-architecture.md)
> 被审对象：设计 [`2026-12-02-bot-first-class-design.md`](../specs/2026-12-02-bot-first-class-design.md) 与计划 [`2026-12-02-bot-first-class-mvp.md`](../plans/2026-12-02-bot-first-class-mvp.md)

## 0. 评审结论与我的处置

评审给的是「**不能开始实施**」。我逐条核对了证据，结论是：**技术上可行，但设计确实有三处错误**。
下面按处置分三类。

| # | 评审发现 | 我的处置 | 落在 |
|---|---|---|---|
| **B-1** | 并发闸门没立足点：`materialize` 按 `agentId` 复用会话 | **先验证再定** → 探针证明宿主支持并行 → 新写 `spawn` | 设计 §3.0、计划 T2.2 |
| **B-3** | I-3 被过度收紧，身份解析被判死 | **完全采纳**，拆成 I-3 / I-3b | 设计 §1、§3.2 |
| **H-1** | `findOrphan` 参数位写错（三参 vs 四参） | **完全采纳**，并改成收对象 | 设计 §3.4 |
| **H-2** | 并发只改 `claimTicket`，`onMemberIdle` 没改 | **完全采纳** | 设计 §3.4f、计划 T3.2b |
| **H-3** | `agents[*].status` 语义未定义 | **完全采纳** | 设计 §2.2 |
| **H-4** | `in_progress` 死区"交给宿主恢复"是错的 | **完全采纳** | 设计 D.2 |
| **H-5** | 迁移造出无会话的在途任务 | **完全采纳** | 设计 §6 |
| **M-1** | 没定义 Bot 属于哪个团队 | **完全采纳** | 设计 §6 第 5 点 |
| **M-2** | `whoOwns` 同步但任务一任务一文件 | **采纳**（索引目录） | 设计 §6 第 5 点 |
| **B-2** | `store.parking` 成员级兜底漏改 | **采纳建议 1**：删掉它 | 计划 T3.3 |
| **M-3** | I-1 与 `materialize` 复用语义未对齐 | 由 B-1 的 `spawn` 一并解决 | 设计 §3.0 |
| **M-4** | Bot 删除的崩溃窗口 | **采纳**，加删除顺序 | 设计 D.4 |
| **M-5** | `rt.locate` "保留旧签名"保留不住 | **采纳**，改为内部分叉 | 设计 §3.2 |

## 1. B-1：先验证，再说"不能实施"

评审判定 B-1 是 blocker，理由是"`materialize` 只按 agentId，同一下 Bot 派单拿到同一条会话"。
**这一点评审是对的**——我读了 `materialize.js:689-709`，确实有 `reused: true` 分支。

但评审的结论里有一句推论是**没验证的假设**：

> "即使 `mayWake` 被绕过，`materialize` 会**复用 `sA`**……4 条任务的 `followup` 全部投进同一条会话"

这说的是"我们的代码会复用"，**不是**"宿主不支持并行"。两者结论完全不同：
- 如果是前者 → 改我们的代码（新写 `spawn`）；
- 如果是后者 → 整个并发目标要撤销。

所以我没有直接按评审改设计，而是**写探针验证**：
`plugins/dsh-vyra-agent-team/test/probes/p-bot-concurrency.mjs`

### 探针结果（真宿主，2026-12-02）

| 问题 | 结果 |
|---|---|
| Q1 同一账号连调两次 `agents.create` → 两条独立会话？ | ✅ `session-1` / `session-2` |
| Q2 两条能否**同时** `running`？ | ✅ `overlapTicks: 1`（100ms 采样内两条同时 running） |
| Q3 两个 agent 是不同对象？ | ✅ 不同 |
| Q4 `agent/status` 按会话发？ | ✅ 事件带会话 id |

**结论：宿主支持一个 Bot 并行多条会话。B-1 是"我们的代码复用"，不是"宿主不支持"。**

处置：新写 `lib/bot/spawn.js`，每条任务 `agents.create` 一条**新**会话；
`materialize` 保持不动，继续服务老路径。评审给的"方案 1"被采纳。

> 顺带更正：评审说"计划 T2.2 的 1 小时估时错了"——**这条也对**，已改成 1 天。

## 2. B-3：我确实把两条不变量写成了一条

这是本次评审里**最有价值**的一条。

我第一版写：

```js
function whoOwns(sessionId, { isActiveTask }) {
  const task = taskOwners.get(sessionId)
  if (task !== undefined) return isActiveTask(task) ? { kind: 'task', ...task } : undefined
  //                                                                          ▲ 已结算返回 undefined
}
```

后果（评审给的最具体的一条证据）：`lib/tools/member.js:317-320` 有一条**现有能力**——
"纯追加证据（只传 `note`）不要求令牌……终态任务补得进去"。它要跑在**任务自己的会话**里，
也就是**结算之后**。`whoOwns` 收成 `undefined` 之后，`locateCaller`（`member.js:198-213`）
判 `unknown-session`，这条能力**永久不可达**。

而且还有更常见的场景：任务结算那一刻，Agent 的 turn 还在收尾，尾巴上的任何工具调用都会变成
`unknown-session`。

**我读错了 DS-BOT 的原文作用域**：`threads.js:217-218` 那条 `HARD INVARIANT` 说的是
`resolveLogicalSession`（**:投递/路由**），而 DS-BOT 的**身份**反查（`store.js:1093-1112`）
对已结算任务的做法是放进 `pastOwners`，**仍然带 `botId`**。

### 已改

- I-3（投递）与 I-3b（身份）拆开；
- `whoOwns` 拆成 `ownerOf`（身份，已结算照答）与 `deliveryTargetOf`（投递，已结算 `undefined`）；
- 索引时给每条目打 `active` 标记，两个问句共用同一份索引。

| 场景 | `ownerOf` | `deliveryTargetOf` |
|---|---|---|
| 活跃任务会话 | `{kind:'task', settled:false}` | 它的 sessionId |
| **已结算任务会话** | `{kind:'task', settled:true}` | `undefined` |
| 前台会话 | `{kind:'foreground'}` | `bot.foregroundSessionId` |

## 3. 其余 high：都是真的，已逐条改

- **H-1** `findOrphan` 写成三参 → 冷恢复恒不命中 → **每次都重复投递**。已改四参，并建议整个
  `isParked` 改成收对象（位置错从"静默出错"变成"读不到字段"）。
- **H-2** `onMemberIdle` 的 `held.length > 0 → busy` 会让第 2 条任务**永远补不上**。已加进设计 §3.4f
  与计划 T3.2b，并给出"循环到名额满"的写法（名额即上界，保留原注释的防护）。
- **H-3** `agents[*].status` 只在失败路径回 `idle`，并发下会永久卡 `working`。已降级为"前台状态"，
  并发状态一律从 `tasks/` 派生。
- **H-4** `in_progress` "交给宿主恢复"是错的——它是**我们自己的名册字段**，宿主不知道。
  已改为：会话 `absent` → 判 `failed(session-gone)` 并释放名额。
- **H-5** 迁移把 `status` 原样搬 + `sessionId: null` → 所有在途任务迁移后都活不了。
  已改为**在途任务一律重置为 `pending`**。

## 4. 评审里我**不完全同意**的一处

评审在 B-2 里说 `store.parking`「挡的那个交错在新模型下已经不存在了」，建议删掉。
我同意删，但**理由要补一条**：现有 `memberQueue`（`scheduler.js:160`）已经让同一成员的派单事务串行，
所以它本来 redundent。删掉后 `isParked` 只剩 `store.parked`，一个判据一个 key。**这点采纳。**

## 5. 评审指出的事实性错误（已全部更正）

| 位置 | 我写的 | 实际 |
|---|---|---|
| 附录 A.2 | `scheduler.js` 1001 行 | **1341** 行 |
| 附录 A.2 | `index.js` 1352 行 | **1375** 行 |
| 附录 A.2 | `web-routes.js` 1714 行 | **2124** 行 |
| §3.3 | `IDENTITY_ORDER = 10300` | **10100**，且 `IDENTITY_SECTION` 已存在（`constants.js:92`） |
| §3.4b | 停驻 key 三处 | **五处**（`:190` `:308` `:606` `:819` `:836`） |
| 附录 A.2 | 没提 `group.js` / `materialize.js` | 两者都要改/复用 |

行数偏小的原因：用 `Measure-Object -Line` 量，它漏数空行。已改用 `(Get-Content -Encoding UTF8).Count`。

## 6. 评审自己也收窄过的两条（值得记）

- `store.parking` 最初判 blocker，重推后降为 high —— 这种自我修正比凑数有价值。
- `AGENT_KEYS` 不含新字段：评审**确认不是问题**（`assertTeamShape` 只查缺不查多，`team.js:370-372`），
  并把它从 high 里移出。这个核实帮我避免了一次无谓的 schema 改动。

## 7. 结论

- 评审的 **2 个 blocker 里，B-3 是设计错误（已改），B-1 是技术障碍（探针证明可解，已给方案）**。
- **6 个 high 全部成立，已逐条改进设计。**
- 设计从"拍脑袋的 6 期计划"变成"**先验证地基、再按证据修复**"。

下一步：等实现评审（`impl-reviewer`）结果，两份合并后再定实施顺序。