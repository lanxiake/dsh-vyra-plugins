# 实现可行性评审：Bot 一等公民（MVP）

> 日期：2026-12-02 ｜ 评审对象：
> - 设计：`docs/superpowers/specs/2026-12-02-bot-first-class-design.md`（1297 行）
> - 计划：`docs/superpowers/plans/2026-12-02-bot-first-class-mvp.md`（473 行）
> - 实现：`plugins/dsh-vyra-agent-team/`（`node --test test/*.test.mjs` → **1051 pass / 0 fail**，本机实测）
> - 宿主：`C:\Users\75791\AppData\Local\Programs\DeepSeek Harness\resources\app.asar`（本机实测解包）
>
> 方法：把文档里的代码片段**逐字抄出来单独跑**（`$TEMP/revcheck/*.mjs`），再从 asar 里解出宿主真源码核对签名，
> 最后用现存测试的**断言分布**估算破坏面。
>
> 姊妹评审：`2026-12-02-design-review-architecture.md` 已覆盖领域模型层面的 B-1/B-2/B-3/H-1。
> **本评审不重复那几条**，只补"照着写会卡住 / 会返工"的实现层问题；必要处引用不重述。

---

## 0. 结论先行

**不能按现在的文档直接开工。** 有 **4 个 blocker**，都不是"难"，而是"照着写连不上"：

| # | 一句话 |
|---|---|
| **IB-1** | §3.2 `whoOwns` **不给 `teamId`**，但下游三个模块硬要求它 —— 而 MVP-1 出口条件却要求 `locate` 保持旧签名。**MVP-1 出不了口。** |
| **IB-2** | MVP-2 "派单新建会话"在宿主上**没有 API**：`agents.create` 的 `sessionId` 是宿主生成的，且 `meta` 白名单里没有"这是哪个 Bot / 哪条任务"这一维。§3.3 的身份注入在任务会话里**永远算不出来**。 |
| **IB-3** | 设计说"每期结束插件都可运行"，但 **MVP-1 的 schema 变更与 MVP-2 的会话变更是同一个原子改动**。中间态会让现有 1051 个测试成片失败，且插件在真宿主上派不出活。 |
| **IB-4** | §3.4 并发闸门把 `isParked` 的**参数位写错一格**（三位 vs 四位），而计划 T3.2 / T3.3 又把它拆到两期。照抄 → `isParked(teamId, t.id, undefined)` 恒 `false` → **孤儿检测永久失效**。 |

其余 7 条 high、7 条 medium、4 条 low 见下。

| 严重度 | 编号 | 一句话 |
|---|---|---|
| high | IH-1 … IH-7 | 反查表碰撞静默覆盖 / `parking` 兜底漏改 / `assignee` vs `botId` / `face()` 进浏览器包 / 工时偏低 / 暗含依赖 / **persona 渲染两遍** |
| medium | IM-1 … IM-7 | 常量 TDZ 与 `bot` 兜底 / 判重口径 / `HARD_CAP` 论据 / `toBotId` 未定义 / 验收命令路径 / e2e 门槛 / `@Nobody` 静默丢消息 |
| low | IL-1 … IL-4 | 行数全旧 / 新测试无用例目标 / `paths.js` 缺 `bots`/`tasks` / 事件落点未定义 |


---

## 1. 验证过的"能跑"，先确认（不占篇幅）

这些抄下来能跑、语义也对，实施时不必再怀疑：

| 片段 | 结论 |
|---|---|
| §3.1 `address.js`（`foregroundAddress` / `taskAddress` / `parseAddress`） | ✅ 往返正确，`taskAddress` 幂等（`task:` 前缀不重复加），畸形输入一律 `undefined`。纯函数，零依赖。 |
| §3.5 `parkedKey` 加 `taskId` | ✅ 拼接本身正确（`\u0000` 分隔，无歧义）。**问题不在函数，在调用点**（见 IB-4 / IH-2）。 |
| §3.3 `identityFor` 的输出结构 | ✅ 文本拼装正确，`BUSY_LIMIT = 5` 的折叠逻辑正确（抄出来跑过 7 条 → 显示 5 条 + "…还有 2 条"）。**常量定义顺序有隐患，见 IM-1。** |
| §D.3 "按 `botId` 数而不是按 `dispatchedBy` 数" | ✅ 判断方向完全正确。现有实现 `ownedOpenTask`（`tasks.js:439-445`）已经是按 `assignee` 数，改起来只是换字段名。 |
| 宿主 `systemPrompt.section({ name, order, text, interpolate })` | ✅ 签名与文档一致（`dsh-system-prompt/src/index.ts:53-76`、`439-499`）。`text` 支持 `(context) => string`，`interpolate: false` 真实存在。 |
| 宿主 `AssembleContext.agent` | ✅ 存在，且带 `agent.id`（`dsh-agent/src/runtime-types.ts:18-25` 模块增强 + `types.ts:17-18` `readonly id: SessionId`）。§3.3 的 `context?.agent?.id` 取法正确。 |
| `followup` / `steer` 签名 | ✅ `(message: UserMessage) => void`，只吃一个实参（`runtime-types.ts:252,261`）。现有 `delivery.js:476-483` 已经在这么用。 |

---

## 2. 发现

### IB-1 · blocker · §3.2 `whoOwns` 的返回值缺 `teamId`，MVP-1 出口条件自相矛盾

**位置**：设计 §3.2（第 190-202 行 `whoOwns` 返回值）、§3.3（第 286-294 行 `identityOfSession`）、计划 T1.2 用例表、计划「MVP-1 出口条件」第 161 行。

**问题**：
1. `whoOwns` 的返回类型是 `{ kind:'foreground', botId }` 或 `{ kind:'task', taskId, botId }` —— **没有 `teamId`**。
2. 但现有 `rt.locate(sessionId)` 的契约是 `{ teamId, agentId, isLead }`，三个**下游**都在检查 `teamId` 非空：
   - `lib/tools/lead.js:305`：`if (where === null || typeof where !== 'object' || !filled(where.teamId))` → 拒绝 `UNKNOWN_SESSION`
   - `lib/tools/member.js:206` 之后同构检查
   - `lib/session/assemble-hook.js:83-88`：靠 `where.isLead`
3. 计划「MVP-1 出口条件」写：**"`rt.locate(sessionId)` 改为走 `registry.whoOwns`（保留旧签名，内部换实现）"** —— 这句话**在技术上不成立**：`whoOwns` 的返回值里没有 `teamId`，也没有 `isLead`，而 `botId` 不等于 `agentId`（见 IM-4）。

**证据**（实测）：

```
whoOwns("s_fore", {isActiveTask}) = {"kind":"foreground","botId":"b1"}
lead.js:305 accepts it? -> false   <- 缺 teamId，工具层把它判成"这个会话不属于任何团队成员"
```

**建议**：二选一，写进设计、别留给实现者猜：
- (A) `whoOwns` 返回值**补 `teamId`**（Bot 记录里存 `teamId`，或 `index({bots, tasks, teams})` 时一并建 `botTeams: Map<botId, teamId>`）；
- (B) 明确 `locate` **不再是 `whoOwns` 的薄包装**，而是在 `whoOwns` 之上再叠一层 `teamId` / `isLead` 解析，并为此单独写一条用例（"`locate` 在 Bot 模型下仍返回 `{teamId, agentId, isLead}`"）。

无论选哪个，**MVP-1 出口条件必须改写**，否则第 1 期就过不了验收。

---

### IB-2 · blocker · 宿主 `agents.create` 无法表达"这条会话属于哪个 Bot / 哪条任务"

**位置**：设计 §1 I-1、§2.3（`task.sessionId`）、§3.3（`identityOfSession(context?.agent?.id)`）、附录 B.2；计划 T2.2「派单新建会话」。

**问题**：整个设计的身份链是
`sessionId → registry.whoOwns → botId → identityFor`。
这条链能成立，**前提是派单那一刻我们就知道新会话的 `sessionId`，并且能把它写进 `tasks/<taskId>.json`**。但宿主不给这个能力：

1. `agents.create(options)` 的 `CreateAgentOptions.sessionId` 是**必填**（`dsh-agent/src/index.ts:66-68`：*"The caller supplies the single live `sessionId` shared by the agent registry and session log (e.g. an ACP-generated id)"*）。
2. 但现有物化代码**没传** `sessionId`（`lib/members/materialize.js:797-801`），而是 `create()` 之后再从 handle 里取：
   ```js
   handle = await rt.agents.create({ meta: ..., setup: compose })
   const sessionId = sessionIdOf(handle)
   ```
   → 说明**宿主工厂自己 mint 了 id**，调用方事先拿不到。
3. 反过来，如果我们要自己指定 `sessionId`（这样锁内就能落盘、再建会话），`meta` 的白名单**只有** `cwd / parentSession / isSeeded / origin / delegationDepth / agentPreset`（`index.ts:80-87`），**没有**"botId"或"taskId"这一维。
4. 于是任务会话里 `context.agent.id` 就是一个我们**无法在创建时绑定**的随机 id —— `identityOfSession` 只能靠"建完之后把 id 写回任务文件"再反查。这中间有个窗口：**会话已经在跑第一轮，`tasks/*.json` 还没写** → 身份段返回 `''` → 模型第一轮不知道自己是谁。

**证据**：
- `materialize.js:797-801`（不传 `sessionId`）、`:814`（从 handle 取）
- `dsh-agent/src/index.ts:66-68`（`sessionId` 文档说是 caller 提供）、`:80-87`（`meta` 白名单）
- 设计 §3.3 第 288 行 `if (owner === undefined) return ''` —— 这个窗口正好落在这条分支上

**建议**：
- 明确 T2.2 走**哪条路**，并写成决定：
  - (A) **我们生成 `sessionId` 再传给 `create`**（宿主文档允许），这样"锁内落盘 `sessionId` → 锁外建会话"成立，§D.5 陷阱 1 的顺序也才有意义；
  - (B) 保持宿主生成，则必须补一条"会话建好、任务文件未落盘"的补偿路径，并且承认**第一轮身份为空**是可接受的。
- 无论哪条，都需要**真宿主探针**（`DSH_PROBE=1`）先确认 `create({ sessionId })` 是否真的被接受 —— 现在的 `test/probes/` 里**没有任何一个探针**测这件事。

---

### IB-3 · blocker · "每期结束插件都可运行"在 MVP-1 → MVP-2 之间不成立

**位置**：计划第 6 行纪律「每期结束插件都是可运行的，不做半成品」+「依赖关系」第 436 行；设计 §6 迁移纪律第 4 条、§10 废弃清单。

**问题**：两个改动是**同一个原子变更**，拆开任何一半都会让插件处于不一致态：

| 改动 | 属于 | 依赖 |
|---|---|---|
| `bots/<botId>.json` 成为身份真相 | MVP-1 | 需要 `registry` 读到 bot 才能算身份 |
| `tasks/<taskId>.json` 拆出团队文件 | MVP-2 T2.1 | `registry.index({bots, tasks})` 需要**两份**输入 |
| 迁移老 `teams/*.json` → `bots/` + `tasks/` | MVP-6 | 上面两个都要先有 |

**MVP-1 结束时**（`bots/` 有了，但任务还在 `teams/*.json`、迁移没做）会发生什么：
- `registry.index({ bots, tasks })` 的 `tasks` 从哪来？`teams/*.json` 里还是 `agents`/`tasks` 的旧形状，**没有 `botId` 字段**（`state/team.js:328-346` 的 `TASK_KEYS` 只有 `assignee`）。
- 于是 `taskOwners` 全部建不出来 → `whoOwns` 对任务会话一律 `undefined` → 身份段返回 `''`。
- 而且 MVP-1 还没有迁移（MVP-6），**老数据一条都映射不出来**。

**MVP-2 结束时**会撞上另一条：`state/team.js` 的 `assertTeamShape`（`:380-434`）要求 `agents`/`tasks` 的**每个记录 `record.id === key`** 且 `TASK_KEYS` 17 个字段一个不缺。把任务搬到独立文件后，团队文件里的 `tasks` 要么留着（双写、两份真相）要么清空（`snapshot.js:1031` 读 `team.tasks`、`web-routes.js` 7 处、`group.js` 10 处全部读空）。

**证据**：
```
lib/snapshot.js:1031   const table = taskTableOf(... team.tasks ...)
lib/tools/lead.js      19 处 team.tasks
lib/tasks.js           17 处
lib/state/team.js       8 处（含 assertTeamShape 的 TASK_KEYS 校验）
lib/group.js           10 处
```
`team.tasks` 是**面板、工具、群聊、调度器共用的单一真相**，不是可以旁路的东西。

**建议**：
1. 把**迁移提前到 MVP-1 之前**或与 MVP-1 合并（T6.1 `planMigration` 是纯函数、1 小时，没有理由放到最后）。
2. 或者明确采用"**双写过渡期**"：`teams/*.json` 的 `tasks` 继续是真相，`tasks/*.json` 只是镜像，直到某一期切换。写进设计，并说明 `assertTeamShape` 怎么处理。
3. 「每期结束都能跑」这句话要么加限定（"除 MVP-1→2 之间"），要么就把 1、2 合成一期。

---

### IB-4 · blocker · §3.4 的 `isParked(teamId, t.id, t.attemptId)` 参数位错，且与 T3.3 的四元组冲突

**位置**：设计 §3.4 第 319 行；设计 §3.5 第 359-361 行；计划 T3.2（第 271 行）与 T3.3（第 280-294 行）。

**问题**：这是**三份文档互相对不上**：

| 出处 | `isParked` / `parkedKey` 参数 |
|---|---|
| 现实现 `scheduler.js:190` | `parkedKey(teamId, agentId, attemptId)` —— 三元 |
| 设计 §3.4（第 319 行） | `isParked(teamId, t.id, t.attemptId)` —— **三元**（`t.id` 落在 agentId 位） |
| 设计 §3.5（第 359-361 行） | `parkedKey(teamId, botId, taskId, attemptId)` —— **四元** |
| 计划 T3.2 | 只改闸门，不碰 `isParked` |
| 计划 T3.3 | 三处改四元组 |

照 §3.4 抄（三元）而 §3.5 已落地（四元），结果是：

```js
// 四元函数被三个实参调用
isParked('t1', 'k_1', 'att_1')
// -> teamId='t1', botId='k_1', taskId='att_1', attemptId=undefined
// -> parkedKey 拼出 "t1\0k_1\0att_1\0undefined"，永远不在 store.parked 里
// -> 恒 false -> 每一代都"没被观察过" -> 每轮 kick 都冷恢复一次 -> 活锁
```

**证据**：抄出来跑过（`$TEMP/revcheck/orph.mjs`）；并且 `findOrphan` 这个函数**在设计、计划、仓库里都不存在**（全文搜索无命中），是伪代码里凭空出现的名字。

**建议**：
- 把 §3.4 那一行改成 `isParked(teamId, botId, t.id, t.attemptId)`，并在 §3.4 / §3.5 **统一标识**（现在有时叫 `agentId`，有时叫 `botId`）。
- `findOrphan` 要么定义出来（签名 `(tasks, predicate) => task | undefined`），要么直接写成 `active.find(...)`。
- 计划 T3.2 与 T3.3 **必须同批**，不能拆——T3.3 那句"三处必须一起改，漏一处就会编译不过（好在是 JS，漏了会在运行时报 `undefined` 不是函数）"是**错的**：JS 里少传一个参数不会报"不是函数"，会静默变成 `undefined`，然后**永远返回 false**（见 IH-2）。

---

### IH-1 · high · MVP-1 的 `whoOwns` 在"任务会话搬家 + 前台会话"上有一个不可达分支

**位置**：设计 §3.2 第 190-202 行。

**问题**：`chatOwners` 先于 `pastOwners` 查，但 `taskOwners` 先于 `chatOwners` 查。于是：

```js
// 一条已结算任务留下的会话 id，被复用成某个 Bot 的前台会话
r.whoOwns("s_shared", { isActiveTask })  // -> {"kind":"task", ...}  前台 Bot 不可达
r.whoOwns("s_shared", { isActiveTask: () => false })  // -> undefined  前台 Bot 依然不可达
```

任务会话"不归档、保留可查"（设计 §D.4 明确说"任务终态后**不立即**归档"），所以这种碰撞在长期使用后不是理论问题。

另外两处同源问题：
- **前台段的旧会话会盖掉别人的当前前台**：`pastOwners.set(seg.sessionId, { botId })` 无覆盖保护；`chatOwners` 先查所以当前前台还活着时没事，但**一旦步子跨大（两个 Bot 的 segments 有交集）就答错人**。
- **不同任务共用同一 `sessionId`** 时后者覆盖前者（`taskOwners.set` 无条件写）：

**证据**（实测）：
```
7 collision (settled) -> {"kind":"task","taskId":"k_c3","botId":"b1"}   <- foreground b1 UNREACHABLE
7b collision (task ended) -> undefined                                  <- foreground b1 UNREACHABLE
8 dup fg segment -> {"kind":"foreground","botId":"b1"}   chatOwners=true  pastOwners={"botId":"b2"}
9 duplicate sessionId across tasks -> {"kind":"task","taskId":"k_2"} (last write wins)
```

**建议**：`index()` 里对 `/already owned: ${where}/` 之类冲突**至少 `warn` 一次**（现在是静默覆盖），并在设计里写清"一个 `sessionId` 只属于一个 owner"是**被断言的**，不是被假设的。

---

### IH-2 · high · 计划 T3.3 的"三处"漏掉了 `:607` 的成员级兜底

**位置**：计划 T3.3 第 280-294 行的三行表格 vs 现实现 `scheduler.js:604-608`、`:819-820`。

**问题**：计划说"改 `scheduler.js` 三处（已核实调用点）"，列的是 `:190` / `:606` / `:819`。但 `park()` 里还有**第四行**：

```js
function park(store, teamId, agentId, attemptId) {
  if (!filled(attemptId)) return
  store.parked.set(parkedKey(teamId, agentId, attemptId), true)   // :606  ← 计划列了
  store.parking.set(agentKey(teamId, agentId), attemptId)         // :607  ← 计划漏了
}
```
以及 `dispatchOnce` 的 `isParked` 是**两个条件或**（`:819-820`）：
```js
const isParked = (team, agent, attemptId) => store.parked.has(parkedKey(team, agent, attemptId))
  || store.parking.get(agentKey(team, agent)) === attemptId      // ← 第二条件，计划也没提
```

`agentKey` 是 `(teamId, agentId)` 的**单值**（`store.parking` 是 `Map` 到单个 `attemptId`）。并发后两个任务并行，后一次 `park` 会覆盖前一次的 `attemptId` —— 于是"任务 A 的停驻把任务 B 误判成停驻"正是 §3.5 想防的那个 bug，**四元组只改了第一条件，第二条件照样误判**。

**证据**：`scheduler.js:604-608`、`:819-820` 实读；计划表格只列 `:190`/`:606`/`:819`。

**建议**：T3.3 必须**同时删掉 `parking` / `agentKey` 这条成员级兜底**（并发下它的语义本来就只对"一个成员一条活"成立），或者把它改成 `Map<agentKey, Set<attemptId>>`。计划里"漏一处会报错"的说法要删掉——它会让人以为改动是安全的。

---

### IH-3 · high · `assignee` vs `botId`：D.3 的推论建立在一个不存在的字段上

**位置**：设计 §2.3（`tasks/<taskId>.json` 用 `botId`）、§D.3 第 1210-1220 行；现实现 `state/team.js:328-346`（`TASK_KEYS`）、`tasks.js:442`。

**问题**：设计给任务引入了 `botId`，并断言「改派时 `task.botId` 变了但 `taskId` 不变，`activeTasksOf` 按**当前** `botId` 数，所以自然只算在新 Bot 头上」。但：

1. 现有任务记录**没有 `botId`，只有 `assignee`**（`TASK_KEYS` 17 项里是 `assignee`）。设计没说 `assignee` 是删掉、改名、还是并存。
2. `assignee` 与 `dispatchedBy` 是**两个不同的字段**，D.3 自己也在强调"按 `assignee`（归属）数，不按 `dispatchedBy`（谁派的）数"。引入 `botId` 后变成**三个概念**（`botId` / `assignee` / `dispatchedBy`），没说清谁是谁。
3. 更关键：**改派期间（`reassigning: true`）记录的 `assignee` 仍指向旧 Bot**，直到新一次派单落盘。所以 D.3 说的"不占两个名额"只在**改派完成的瞬间**成立；在改派窗口里，旧 Bot 的名额**还没释放**（`in_progress` 仍算 active），而新 Bot 已经在排队等它。设计 §D.5 陷阱 2 说"先结算→再改 botId→再派"，但没写"改派中"这个状态怎么数。

**证据**（实测，用真实字段名 `assignee`）：
```
bob = 2  alice = 1
while reassigning k_2 away from bob:
  bob slot still occupied -> true
task owned by a REMOVED bot still counts: 1
```

**建议**：写明 `botId` 与 `assignee` 的关系（建议：**`botId` 取代 `assignee`**，`dispatchedBy` 保持"谁派的"），并补一条 **`reassigning` 期间的计数规则**（建议：仍算在旧 Bot，直到落盘；同时把它从 `pickTask` 候选里排除——现有 `pickTask` 已经这么做了吗？也值得写清）。

---

### IH-4 · high · MVP-5 的 `face()` 与 `limits` 需要后端模块进浏览器包，但没人说这条约束

**位置**：设计 §5A.6（`limits` 从快照读，前端不硬编码）、§5B.1（`face()` 是唯一渲染入口）；计划 T5.2、T5.3；`scripts/build-client.mjs`。

**问题**：
1. 计划说 `DEFAULT_MAX_CONCURRENT` / `HARD_CAP` 放 `lib/bot/limits.js`，前端**不硬编码**、从快照 `limits` 读 —— 这条是对的。
2. 但 `client.js` 是**生成物**，由 `scripts/build-client.mjs` 把 `lib/client/index.js` 的 import 图**递归内联**成一个包（`build-client.mjs:35-46`）。现在这个包已经带了 `members/capabilities.js`（`lib/client/index.js` 直接 import 它），说明**后端模块进浏览器包是既有做法**。
3. 于是 `lib/bot/limits.js` 一旦被客户端 import，就必须**对浏览器友好**（`build-client.mjs:42` 会直接拒绝 `node:` 裸导入）。而 `lib/bot/store.js` / `tasks.js` 必然会 `import { readFile } from 'node:fs/promises'`。
4. 文档没说这条边界，实现者很可能把 `maxConcurrentTasksOf` 从 `store.js` 里 export 出去，然后客户端 import 时**炸在 `node:fs` 上**。
5. 配套：任何 `lib/client/*` 改动都要 `node scripts/build-client.mjs` 重新生成 `client.js`（`--check` 会红）。文档的验收命令里有 `--check`，但**没说"改完要跑一次生成"**，实现者会卡在"`--check` 红了不知道为什么"。

**证据**：
```
lib/client/index.js 的 import 里有：import { CAPABILITY_IDS } from '../members/capabilities.js'
build-client.mjs:42  throw new Error(`${id}: bare import ${specifier} is not allowed in the browser bundle`)
build-client.mjs:28  IMPORT_RE 只认 `import { … } from '…'` 这一种形状
bundled modules: 8（client/index, client/data, client/badges, constants, client/panel, client/locales, client/styles, members/capabilities）
```

**建议**：在设计里加一条硬约束——**`lib/bot/limits.js` 必须是纯常量 + 纯函数模块（零 `node:` 导入）**，`store.js` / `tasks.js` 不许被 `lib/client/**` 引用。并在每个 MVP 的验收里加 `node scripts/build-client.mjs`（生成）再 `--check`。

---

### IH-5 · high · 工作量估计普遍偏低，最明显的五个

**位置**：计划各 T 标题里的括号时长。

| 任务 | 文档估 | 依据 | 合理估计 |
|---|---|---|---|
| **T2.2 派单新建会话** | **2h** | 要动 `materialize.js`（1297 行）的**队列键**（现在 `agent-team:materialize:${teamId}`，是**团队级**，`:647`）、会话复用判据（`:686-700`）、`commit` 事务（`:1039-1095`）、`probeWritable`、旧会话说明（`:849-861`）。并且要先解决 IB-2（宿主不给 sessionId）+ IB-3（`team.tasks` 的去留）。**这是本计划最大的单点。** | **1.5–2 天** |
| **T1.3 Bot 存储 1h** | 1h | "形状校验 + 只读窗口 + `listBots` 跳过坏 JSON"听起来简单，但 `state/team.js` 同一个职责用了 **882 行**（含 `mutateTeam` 事务、`broken-json` 重读 3 次、备份、`isHeld` 每次重问）。只做 `readBot` 可以 1h，但"写"一定要过同一套纪律，否则并发窗口又会写坏。 | **0.5–1 天** |
| **T1.2 三层反查 1h** | 1h | 文档只说"三层 Map"。实测一次就撞出**三类覆盖/碰撞**（IH-1），且 `index()` 的输入形状（`{bots, tasks}` 从哪个存储来）还没定（IB-3）。纯函数本身半小时够，**把碰撞规则定下来**才占时间。 | **半天** |
| **T5.0~T5.6 合计 8h** | 8h | 7 个子任务覆盖"侧栏信息架构重做 + 概览视图 + 编辑器 + face + @ 补全 + 进度摘要 + 并行网格"。`client/index.js` 44344 B、`client/panel.js` 20080 B、`client/data.js` 42803 B。**只是重排侧栏（T5.0）就不止 1h**，因为它要新增视图路由。 | **3–4 天** |
| **T3.2 改闸门 2h** | 2h | 闸门本身 2h 合理，**但它依赖 T3.3 同批**（IB-4），且 `claimTicket` 里 ④ 之后紧接 ⑤ `taskHasWork` / ⑥ `wouldCycle`（`:367-378`），"排队"要在这里返回一个**新的** `DISPATCH_REASON`（现在没有"排队"这个码，只有 `BUSY`/`IDLE`）。新增原因码会波及快照与客户端徽标。 | **半天** |

**总计**：文档给出的 T 时长合计约 **20 小时**；按上面重估，**MVP-1~2 单独就要 3–4 天**，整个六期 **3–4 周**（含 e2e 与回归），而不是"20 小时"。

**建议**：把 T2.2 单独拆成一期（"任务=会话"），并先做一个**真宿主探针**（见 IB-2）确认 `create({ sessionId })` 可行，再估。

---

### IH-6 · high · 实现顺序里有两处暗含依赖没标出来

**位置**：计划「依赖关系」第 436-443 行。

**问题**：

1. **T2.0 `isCurrentDelivery` 标在 MVP-2，但它依赖 `attemptId` 的语义，而 `attemptId` 的换发点在 `claimTicket`**（§3.4 要改的同一段）。文档把它放在 2.0（最先），但 `findDuplicateDispatch`（§D.1）与 `isCurrentDelivery`（§C.2）都读 `task.attemptId`；`claimTicket` 一旦按 IB-4 改了参数，这两个判据的输入跟着变。**先写测试、后改闸门**是可以的，但计划没写这条顺序。

2. **T1.5 挂 section 依赖 `registry` 能读到 `bots`，而 `bots` 的数据来源是 T1.3 的 `store` + MVP-6 的迁移**。文档把 MVP-6 放到最后（可以并行），但**没有迁移就没有 `bots/` 文件**，T1.5 的真宿主验收（"任何归属会话都知道我是哪个 Bot"）跑不起来。这条从 IB-3 直接推出来。

3. **T3.4 快照数字依赖 T3.2 的闸门语义**（"排队" vs "busy"），但反过来 `DISPATCH_REASON` 新增"排队"码会让 `snapshot.test.mjs`（62 个用例）里断言徽标的那些一起红。这条顺序也是暗的。

### IH-7 · high · 新增身份段会让 persona 在系统提示词里出现**两遍**

**位置**：设计 §3.3 第 231 行（`if (bot.persona) lines.push('', bot.persona)`）、第 274-281 行（注册 `agent-team:bot-identity` / order `10300`）；现实现 `lib/constants.js:88-92`、`lib/members/materialize.js:744-748`。

**问题**：

1. 现在物化时**已经**给每个成员会话注册了一段人格：
   ```js
   agentCtx.systemPrompt.section({
     name: IDENTITY_SECTION,   // 'agent-team:identity'
     order: IDENTITY_ORDER,    // 10100
     text: () => outcome.persona,
   })
   ```
   （`materialize.js:744-748`；常量在 `constants.js:88-92`）
2. 设计新增**第二段** `agent-team:bot-identity`（order `10300`），且 `identityFor` 里**又写了一遍** `bot.persona`（第 231 行）。
3. 宿主的系统提示词是**按 order 拼接**、没有覆盖语义——这不是猜测，本仓库自己的探针已经写明：
   > "It does NOT test 'a higher order overrides a lower one': the Host concatenates sections in order and **has no override semantics**"
   > —— `test/probes/t3-section-probe.mjs:10-12`
4. 于是同一个 Bot 的 persona 在系统提示词里**出现两次**（10100 一次、10300 一次）。后果不是"多花几个 token"：同一段文字说两遍会让模型把角色描述当成强调指令，`persona` 里若包含"你只做 X"这类约束，重复会强化成"必须只做 X"。

**证据**：`constants.js:92`（`'agent-team:identity'`）、`materialize.js:744-748`（order 10100）、设计 §3.3 第 231/275 行、`t3-section-probe.mjs:10-12`（宿主无覆盖语义）。

**建议**：二选一，写进设计：
- (A) **改造物化那段**：`materialize` 不再注册 persona 段（人格改成每轮现算的一部分），`bot-identity` 成为**唯一**人格来源。这会影响 `materialize.test.mjs`（53 条里 8 条断言 `identitySection`）与 `runtimeSetup.identitySection` 字段。
- (B) `identityFor` **不再输出 `bot.persona`**，只输出 name/role/默认规则/任务规则/在忙摘要——但那样"平时（前台会话）人格也每轮现算"就退化成"只有物化时那一次"。

方案 (A) 与设计的本意（`§6 迁移纪律`、`I-2`"身份每轮现算"）更一致，但**它是 MVP-1 里最容易被漏掉的一步**，而文档一个字没提。

---

### IM-1 · medium · §3.3 `identityFor` 的常量定义在下方，且缺 `bot` 兜底

**位置**：设计 §3.3 第 227-267 行。

**问题**：
- `identityFor` 引用了 `DEFAULT_BOT_RULE` / `BUSY_HINT` / `TASK_SESSION_RULE` / `BUSY_LIMIT` / `oneLine`，这些都在**函数之后**声明（第 252-267 行）。`const` 是 TDZ 的——**函数声明提升所以调用时没问题**（实测能跑），但如果实现者写成 `export const identityFor = (...) => …` 就会 `ReferenceError: Cannot access 'BUSY_LIMIT' before initialization`。文档没提示这个坑，而现代代码库更倾向 `const` 箭头函数。
- `bot` 为 undefined 时抛 `TypeError`（实测：`Cannot read properties of undefined (reading 'name')`）。计划 T1.4 的验收表里有"空 Bot 名 → 不抛"，但**没有"bot 不存在 → 不抛"**。§3.3 的 `identityOfSession` 已经在调用前判了 `bot === undefined`，但 `identityFor` 的契约本身没写。

**证据**（实测）：
```
=== A: empty bot name -> "# Your identity\nYou are , a Bot on the user's team."   (不抛，但很难读)
=== B: bot undefined  -> THROW: Cannot read properties of undefined (reading 'name')
=== F: subject undefined -> "- k_9「」（undefined）"                              (能跑，靠 oneLine 兜底)
```

**建议**：在文档里把常量挪到函数上方（或注明"必须是 `function` 声明"），并把 `identityFor` 的入参契约写成"`bot` 必填，缺 `bot` 抛"。另外"空 Bot 名"应该退化成 `identityFor({ bot: { name: '(unnamed bot)' } })` 的可读文本，而不是 `You are , a Bot`。

---

### IM-2 · medium · §D.1 `findDuplicateDispatch` 用 `description === goal` 判重，而 `goal` 在仓库里没有对应字段

**位置**：设计 §D.1 第 1165-1172 行；计划 T2.1 的 `workKind`；现实现 `scheduler.js:555-571`（`taskText` 把 `subject + '\n\n' + description` 拼成 `goal`）。

**问题**：
1. 参数叫 `{ botId, subject, goal }`，函数体却拿 `t.description === goal` 比 —— **`goal` 与 `description` 是不是同一个东西，文档没说**。
2. 现实现里 "goal" 是**拼接产物**：`const goal = [subject, description].filter(...).join('\n\n')`（`scheduler.js:556`）。用它反比 `t.description` 几乎永不相等。
3. 判重是**字符串精确相等**，一个多余空格、一个换行、模型把同一件事换个说法，全部判不出重复。

**证据**（实测）：
```
A exact match        -> hit
B goal 是拼接串       -> undefined        (永不命中)
C 重发带换行          -> undefined
D 仅差一个空格的输入   -> 实际上等于 A（这份实现里 subject/description 直接比）
F 一条 pending 的排队任务 -> 命中，于是"用户在限流期想重新派一条同名活"会被误拒
```

**建议**：
- 明确判重键。建议 **`(botId, subject)` 归一化后（trim + 折叠空白）在未结算集合里唯一**，`goal`/`description` 不参与——因为模型重发时 `description` 最容易变。
- "pending 也算重复"这条要重新想：并发闸门会让第 5 条进 `pending`，此时用户再派同一句话，会被"已派过"拒掉。要么判重只看 `claimed`/`in_progress`，要么返回"已排队 k_b1"而不是拒绝。

---

### IM-3 · medium · §3.4 的 `HARD_CAP = 16` 不构成系统级上限，理由与数字不符

**位置**：设计 §3.4 第 337-348 行。

**问题**：文档的理由是"**4 个 Bot × 16 = 64 条并发会话，这是宿主能扛、用户能看懂的量级**；不设上限的话，一次误配置会把宿主的会话表撑爆"。但：

- `HARD_CAP = 16` 是**每 Bot** 的上限，不是全局。Bot 数量本身没有上限约束（设计没写 `MAX_BOTS`；现有 `MAX_AGENTS_PER_TEAM = 12` 是**团队**的，`constants.js:86`）。
- 所以"4 个 Bot"是设计自己假设的场景。**12 个 Bot × 16 = 192**，按现有团队上限算。

**证据**（实测）：
```
4 bots x HARD_CAP = 64 sessions       (文档假设的场景)
// 若沿用现有团队上限 MAX_AGENTS_PER_TEAM = 12：
12 x 16 = 192
```

**建议**：要么引入**全局**并发上限（`MAX_TOTAL_SESSIONS`），要么把理由改成"每 Bot 上限 16 是为了让单个 Bot 的会话表不失控"，不要用"4×16=64"当论据 —— 因为 Bot 数不是常数。

---

### IM-4 · medium · `botId` 与现有 `agentId` 的关系没定，`toBotId(agentId)` 是"a_x → b_x"的字符串替换

**位置**：设计 §6 第 615 行 `const botId = toBotId(agentId)`；现实现 `ids.js`（`newAgentId` 用 `a_` 前缀）。

**问题**：
- `toBotId` 在文档里**没有定义**（只在迁移注释里出现）。"a_x -> b_x"暗示是字符串前缀替换，但 `newAgentId()` 生成的格式（`ids.js`）如果不正好是 `a_<hex>`，这个替换就不可靠。
- 更根本：迁移之后，旧任务里的 `dispatchedBy: toBotId(task.dispatchedBy)` —— 如果 `task.dispatchedBy` 是 `null`，`toBotId(null)` 会返回什么？文档没说。
- 而且迁移**不删老数据**（纪律 3），于是 `a_x` 和 `b_x` 会**长期并存**（`teams/*.json` 只读、`bots/` 是新真相）。任何"从旧 id 查新 id"的地方都要有映射表，文档没有。

**证据**：`ids.js` 的 `AGENT_ID_PREFIX`/`TASK_ID_PREFIX`/`TEAM_ID_PREFIX` 三处前缀常量；设计只给出 `toBotId` 的名字与一句注释。

**建议**：把 `toBotId` 写出来并加测试（含 `null` 输入），并明确"迁移后是否还需要 `a_*` → `b_*` 的运行时映射"（如果 `teams/*.json` 只读且不再被读，就不需要；但 `group.js`/`snapshot.js` 今天还在读 `team.leadId`，那是 `a_*`）。

---

### IM-5 · medium · §9 的验收命令里 `node ../../scripts/check-installable.mjs` 路径依赖工作目录

**位置**：设计 §9 第 745-750 行；计划「全局验收」第 425-431 行。

**问题**：设计 §9 的四条命令**没有 `cd`**，而 `node ../../scripts/check-installable.mjs` 是**相对仓库根**的。计划那边补了 `cd plugins/dsh-vyra-agent-team`（第 426 行），两条命令因此**自相矛盾**：从插件目录执行，`../../scripts/` 是仓库根的 `scripts/`（对）；从仓库根执行，`../../scripts/` 就跑到仓库外了（错）。设计里 `test/*.test.mjs` 也是相对路径，只有从插件目录才对。

**证据**：设计 §9 无 `cd`；计划第 426 行有 `cd plugins/dsh-vyra-agent-team`。

**建议**：统一成计划那一版（带 `cd`），并把设计 §9 改成引用计划，避免两处漂移。

---

### IM-6 · medium · 每期"跑全量 e2e"在 MVP-2 之前跑不通新套件

**位置**：计划第 6 行「每期都跑全量验收」、第 239-250 行（`test/e2e-bot-tasks.mjs` 属于 MVP-2）、`scripts/run-e2e.mjs`。

**问题**：`scripts/run-e2e.mjs` 是一个**硬编码的套件列表**（三个文件），不是目录扫描：

```js
const suites = [
  join(here, '..', 'test', 'e2e-p0.mjs'),
  join(here, '..', 'test', 'e2e-crud.mjs'),
  join(here, '..', 'test', 'e2e-session-lead.mjs'),
]
```

计划说"并入 `scripts/run-e2e.mjs`"，但没说 MVP-1 阶段新套件**还没写**时这四条验收怎么算"绿"。而且 MVP-2 的 e2e 有三条前置（①建 Bot ②派两条任务 ⑤结果出现在前台）都要**真宿主**，而 `e2e-*.mjs` 全部靠 `DSH_PROBE=1` 门控（`run-e2e.mjs` 里统一注入），本地没装宿主就必须 `skip`——"全量验收绿"因此含义模糊。

**建议**：写明"每期验收 = `node --test`（1051 + 新增）+ `run-e2e`（三个现存套件）"，新 e2e 只在它自己的期结束时加进去；并说明无宿主时 e2e 视为 `skip` 而非 `pass`。

---

### IM-7 · medium · §3.6 `@Nobody` 会静默丢掉整条消息

**位置**：设计 §3.6 第 382-388 行。

**问题**：`mentions.map((m) => m.bot).filter(Boolean)` —— `m.bot` 是**解析后的 Bot 对象**。用户打错一个字（`@Bobb`），解析失败 → `m.bot` 是 `undefined` → `filter(Boolean)` 剔掉 → **返回 `[]`**。调用方拿到空数组，通常的写法就是"没人接 → 什么都不做"。

同函数的注释写"**不会为空，除非一个 Bot 都没有**"，这句话是错的。

**证据**（实测）：
```
B @Nobody (m.bot undefined) -> []
  ^ 返回 [] —— 消息被整个丢掉，用户什么都看不到。也没有回落到默认 Bot。
```

对照：现有 `whoAnswers`（`group.js:449`）遇到不认识的 @ 会**退回 Lead 并附一条 `NOTICE.UNKNOWN_AGENT`** —— 而且它返回的是 `{ answers, notices, ignored, routing, refusal, fallbackReason }` 的**信封**，不是一个裸数组。`group.js:543-561` 在"一个应答者都没有"时也会 push 一条 `NOTICE.NOBODY_ANSWERS`（`'这句话没有被任何人接走。'`）。新函数把这条既有保护**弄丢了**。

**建议**：`routeMessage` 应当沿用 `whoAnswers` 的信封形状（`{ targets, notices }`），@ 解析失败时至少给一条"没有叫 X 的 Bot"；**不能静默返回 `[]`**。这也顺带解决 §3.6 与 `group.js` 返回类型不一致的问题（见 §3 破坏面表 MVP-4 行）。

---

### IL-1 · low · 文档里所有文件行数都是旧的，且 §A.4 的行号引用已漂

**位置**：设计 §A.2 表格"现状行数"、§A.4「本仓库（要改的）」表格、§3.4「现在的代码（`scheduler.js:330-358`）」。

**证据**（实测）：

| 文件 | 文档称 | 实际 |
|---|---|---|
| `index.js` | 1352 | **1376** |
| `lib/scheduler.js` | 1001 | **1342** |
| `lib/state/team.js` | 589 | **882** |
| `lib/web-routes.js` | 1714 | **2125** |
| `lib/snapshot.js` | 806 | **1169** |
| `lib/members/materialize.js` | 954 | **1297** |
| `lib/tasks.js` | 512 | **756** |
| `lib/delivery.js` | 393 | **562** |
| `lib/session/claim.js` | 219 | **271** |
| `lib/session/assemble-hook.js` | 76 | **99** |

`§A.4` 的 `index.js:748-764`（"会话索引 → locate"）实际是 `771-787`；`lib/scheduler.js:308-360`（"claimTicket 第 ④ 步"）`claimTicket` 定义在 `308`，第 ④ 步在 `330-357`（**这个对**）；`lib/scheduler.js:180-195`（`parkedKey`）实际 `177-192`。

**建议**：行号引用改成"函数名 + 行号"（如 `claimTicket` 第 ④ 步），因为函数名不会漂。

---

### IL-2 · low · 计划的 `test/bot-*.test.mjs` 命名与现存 `test/` 的文件数对不上

**位置**：计划 T1.1–T1.5、T2.0–T2.4、T3.1–T3.4 的"新建 `test/xxx.test.mjs`"。

**问题**：现存 32 个 `.test.mjs`、1051 个用例。计划要新建 **12 个**新文件。`node --test test/*.test.mjs` 会全跑，但**没有任何一条说明新文件的用例数目标**（不像 `e2e-*.mjs` 那样有明确的断言列表）。验收会变成"绿了就算过"，而计划自己也承认"上一轮我把认领一次做完，结果方向错了、848 行测试作废"—— 同样的风险在新测试上重演。

**建议**：每个 T 给一个"最少用例数 + 每条用例的一句话"，和 T1.2 的表格同格式。

---

### IL-3 · low · `state/paths.js` 没有 `bots/` 与 `tasks/` 的路径函数

**位置**：设计 §2.1 存储布局；现实现 `lib/state/paths.js`。

**问题**：`paths.js` 只导出 `teamPath` / `eventsPath` / `lockPath` / `workDbPath`，并且有 `requireSafeTeamId`（拒绝 `/`、`\`、`:`、`..`、NUL）这道**路径穿越防线**。新增 `bots/<botId>.json` 与 `tasks/<taskId>.json` 必须复用同一个防线，否则 `botId` 来自 HTTP 参数时会写出数据目录。

**建议**：在 T1.3 / T2.1 里明确"`botsPath(root, botId)` / `taskFilePath(root, taskId)` 复用 `requireSafeTeamId` 的同一判据（只是错误文案不同）"，并补一条"`botId` 含 `..` → 拒绝"的用例。

---

### IL-4 · low · §D.6 的六个事件种类没说落哪个文件

**位置**：设计 §D.6 第 1272-1281 行。

**问题**：事件账本是 `events/<teamId>.jsonl`（**按团队**分文件，`paths.js:eventsPath`）。但 §D.6 的 `dispatch` / `settle` 等事件带的是 `taskId` + `botId`，而任务拆出团队文件后，`teamId` 仍留在任务记录里 —— **一条任务永远属于一个团队**，所以按团队落没问题。但设计没说"Bot 没有团队时（前台对话）事件往哪写"，而 Bot 是 profile 级实体、**可以不归属任何团队**。

**建议**：明确"没有 `teamId` 的事件写到 `events/_profile.jsonl`"或"只在有 `teamId` 时记事件"。

---

## 3. 破坏面：1051 个测试会挂多少

按"断言触及了要被改的字段/行为"统计（不是估算，是 grep 计数后按用例归属折算）：

| 期 | 会被改动的对象 | 相关测试文件（用例数） | 预计挂掉 / 需改断言 |
|---|---|---|---|
| MVP-1 | `rt.locate` 返回形状 | `index.test.mjs`(40)、`session-claim.test.mjs`(13)、`claim-routes.test.mjs`(8)、`tools-team-lead.test.mjs`(10)、`assemble-hook.test.mjs`(7) | **约 30–40 条**：所有 `assert.deepEqual(await rt.locate(...), {teamId, agentId, isLead})` 的地方（`index.test.mjs:560-563,786-794,1526-1540`；`session-claim.test.mjs:142,205,209,233-244,260`；`e2e-session-lead.mjs:132,170`）。文档**完全没提**这些断言要改成什么。 |
| MVP-1 | 新增 `IDENTITY_SECTION` | `materialize.test.mjs`(53)、`assemble-hook.test.mjs`(7) | **人格渲染两遍**（见 IH-7）。 |
| MVP-2 | `team.tasks` 拆出 | `snapshot.test.mjs`(62)、`tools-lead.test.mjs`、`tools-member.test.mjs`、`group.test.mjs`(56)、`team.test.mjs`(45)、`web-routes.test.mjs`(78)、`tasks.test.mjs`(61) | **约 200+ 条**触及 `team.tasks`。这是**本计划最大的一块**。设计 §10 说"`lib/state/team.js` 的 `agents[*].sessionId` 保留字段但不作为身份判据"——**只提了 agents，没提 tasks**。 |
| MVP-3 | `parkedKey` 四元组 + `isParked` 签名 | `scheduler.test.mjs`(53)、`tasks.test.mjs`(61，`ownedOpenTask` 25 处引用) | **约 20–30 条**。计划 T3.3 只列"三处"，`tasks.test.mjs` 里 `ownedOpenTask` 的 25 处期望值会跟着闸门语义变。 |
| MVP-3 | 新增 `DISPATCH_REASON`（"排队"） | `scheduler.test.mjs`、`snapshot.test.mjs` | 现有 `BUSY` 的用例会把"并发满"也判成 `BUSY`，需要区分。 |
| MVP-4 | `routeMessage` 替代 `whoAnswers` | `group.test.mjs`(56)、`mentions.test.mjs`(28) | 设计 §3.6 说"规则与群聊的 admin-first 同判据"，但 `whoAnswers` 的返回是 **agent id 数组**，`routeMessage` 返回 **bot 对象数组**。`group.test.mjs` 里 56 条虽然有 24 处 `team.tasks`、5 处 `assignee`，路由断言另算。**约 10–20 条**。 |
| MVP-5 | 侧栏/面板重做 | `client-panel.test.mjs`(25)、`client-data.test.mjs`(28)、`client-badges.test.mjs`(12)、`client-styles.test.mjs`(8)、`client-bundle.test.mjs`(5) | **约 40–60 条**。信息架构换了，`SLOT_SIDEBAR` 的断言几乎全要重写。 |

**合计：约 300–400 条需要改断言（占 1051 的 30–38%）**。文档只在 §10 一句"`test/session-claim.test.mjs` 等 848 行 删除"提了**一个文件**，**其余全没提**。

**建议**：在计划里加一张"每期要改哪些测试文件、每文件改哪几条断言"的表。没有这张表，实施者会在每期结束时发现"全量测试绿"这个门槛根本过不去，然后开始改测试——那正是上一轮 848 行作废的同一机制。

---

## 4. 分期可行性逐期判定

| 期 | 文档承诺"结束时插件可运行" | 判定 | 理由 |
|---|---|---|---|
| MVP-1 | ✅ | **❌ 不成立** | (1) 出口条件 IB-1 直接不可实现；(2) 没有迁移就没有 `bots/`，身份恒为 `''`（IB-3）；(3) 新增身份段与现有 persona 段**双重人格**（§3 破坏面表第 2 行）。 |
| MVP-2 | ✅ | **❌ 不成立** | T2.2 依赖宿主能力缺口（IB-2）；`team.tasks` 拆出会一次性打掉 200+ 条断言（IB-3）。 |
| MVP-3 | ✅ | **⚠️ 有条件成立** | 前提是 T3.2 与 T3.3 **同批**（IB-4）并删掉 `parking` 兜底（IH-2）。单独做 T3.2 会引入活锁。 |
| MVP-4 | ✅ | **✅ 成立** | `routeMessage` 是纯函数、独立于存储。唯一要补：返回形状与 `whoAnswers` 的 `{ answers, notices, … }` 信封不同（见 IM-7），调用方要对齐。 |
| MVP-5 | ✅ | **⚠️ 有条件成立** | 依赖 MVP-3 的快照字段（`activeTasks`/`queuedTasks`/`limits`）。`face()`(T5.3) 确实可以独立先做，文档这条判断是对的。 |
| MVP-6 | ✅ | **⚠️ 应提前** | 放在最后会让 MVP-1/2 无法验收。`planMigration` 是纯函数，没有理由排最后。 |

---

## 5. 总体判断

### 能不能照着做？

**不能。** 但**方向是对的，大部分片段也能跑**——问题的性质不是"设计错了"，而是**"设计与现有代码之间那层胶水没写"**：

- §3.1 address、§3.3 identityFor 的文本、§D.3 的计数方向、§3.5 的 key 拼接 —— **都对，抄下来能跑**。
- 宿主 API 的形状（`systemPrompt.section` / `AssembleContext.agent` / `followup`）—— **文档描述是准确的**，这点我核实过。
- 卡住的集中在**四件事**：`whoOwns` 的返回值不够用（IB-1）、宿主不给"会话属于谁"（IB-2）、分期把同一件事拆断了（IB-3）、伪代码参数位错（IB-4）。

### 必须先补的（按顺序）

| 顺序 | 补什么 | 为什么先补它 |
|---|---|---|
| 1 | **真宿主探针**：`agents.create({ sessionId })` 是否被接受；若接受，`tasks/*.json` 就能在锁内落盘（解掉 IB-2）。 | 这一条决定了 MVP-2 是"改 2 小时"还是"重做会话承载层"。`test/probes/` 里现在**没有**这个探针。 |
| 2 | **确认 `agents.create` 的 `meta` 是否允许自定义字段**（Bot id / task id）。 | 若允许，绕开 IB-2 的方式完全不同。 |
| 3 | **定 `locate` 的新契约**（IB-1）+ 列出所有受影响断言。 | 不定这个，MVP-1 出不了口，后面全卡。 |
| 4 | **把 MVP-6 前置**，或明确"双写过渡"（IB-3）。 | 不定这个，MVP-1 拿不到数据。 |
| 4b | **定 persona 的单一来源**（IH-7）。 | 不定这个，每份系统提示词都带两遍人格；且它决定 `materialize` 里那段要不要删。 |
| 5 | **T3.2 + T3.3 合成一个任务**，并删 `parking` 兜底（IB-4 / IH-2）。 | 拆开做会引入活锁，且活锁**没有报错**——最贵的一类 bug。 |
| 6 | **一张"每期要改哪些测试"的表**（§3 破坏面）。 | 没有它，"全量测试绿"这个每期门槛过不去。 |
| 7 | **统一 id 词汇**：`botId` / `assignee` / `dispatchedBy` / `agentId` 四个词谁是真相（IH-3、IM-4）。 | 现在设计里混用，实现时一定会有两处不一致。 |
| 8 | **修 `@Nobody` 静默丢消息**（IM-7）。 | 这是把现有 `whoAnswers` 已有的保护**退回去**了。 |

补完 1–5 再重估工作量；补完 6–8 才能开工。**按现在的文档直接开工，最可能的结果是 MVP-1 做到一半发现 `locate` 出不了口，然后回头改 §3.2，连带 T1.2 的用例表一起返工**——也就是文档第 10 行自己说的"上一轮的教训"，重演一次。

---

## 附：验证脚本位置

本评审的可执行证据都在 `%TEMP%\revcheck\`（临时目录，未入库）：

| 文件 | 验的是什么 |
|---|---|
| `registry.mjs` / `t1.mjs` / `t2.mjs` | §3.1 + §3.2 逐字抄录，跑往返与碰撞场景（IB-1、IH-1） |
| `identity.mjs` / `t3.mjs` | §3.3 逐字抄录，跑空名/缺 bot/超限折叠（IM-1） |
| `gate.mjs` | §3.4 的 `maxConcurrentTasksOf` 与 4×16 算术（IM-3） |
| `orph.mjs` | §3.4 `isParked` 三元 vs 四元（IB-4） |
| `dup.mjs` | §D.1 `findDuplicateDispatch` 判重口径（IM-2） |
| `d3.mjs` | §D.3 按 `assignee` 计数与 `reassigning` 窗口（IH-3） |
| `route.mjs` / `route2.mjs` | §3.6 `routeMessage` 的 `@Nobody` 与空名册（IM-7） |
| `t4.mjs` | `whoOwns` 返回值过不了 `lead.js:305` 的 `teamId` 检查（IB-1） |

宿主源码核对：`app.asar` 里的 `@deepseek-ai/dsh-system-prompt/src/index.ts`、`dsh-agent/src/runtime-types.ts`、`dsh-agent/src/index.ts`、`dsh-agent/src/types.ts`（用 `test/probes/_tooling/asar-reader.mjs` 解出，integrity hash 校验通过）。
