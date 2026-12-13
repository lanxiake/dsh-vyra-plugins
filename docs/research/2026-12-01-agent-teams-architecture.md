# dsh-agent-teams 架构考古报告

> 只读分析。对象：`plugins/dsh-agent-teams`（`@nanmicoder/dsh-agent-teams`，快照版本 `0.1.31-vyra.1`，MIT）。
> 目的：为另一个团队设计新插件提供精确的架构事实。
> 本机宿主：`@deepseek-ai/dsh` **0.2.2-rc.5**（自 `resources/app.asar` 读出，见 §3.5 的取证方法）。

## 0. 阅读约定

| 记号 | 含义 |
| --- | --- |
| `lib/xxx.js:N` | 插件内文件与行号（`plugins/dsh-agent-teams/` 下） |
| `宿主 subagent/src/index.ts:N` | 宿主包 `@deepseek-ai/dsh-subagent` 的 TypeScript 源码（asar 内） |
| `宿主 manager.ts:N` | `dsh-subagent/src/manager.ts` |
| `宿主 runtime-types.ts:N` | `dsh-agent/src/runtime-types.ts` |
| `client/*.tsx:N` | 指 `lib/client.js.map` 的 `sourcesContent` 里的**未压缩原源码**（见附录 B 的提取方法） |

**一句话总览**：这是一个「**队长 = 当前会话，成员 = 队长的 continuable 子代理**」的编排层。它不做任何模型推理编排，而是把
「会话/子代理生命周期」这件事**当成唯一的执行原语**，然后在磁盘上维护一张任务表 + 每个 agent 一个 JSONL 信箱，
用一个**事件驱动（不是轮询）的调度器**把空闲成员和就绪任务配对。Web 端完全靠 1 Hz 拉取一个服务端快照接口渲染。

---

## 1. 成员的生命周期

**一句话结论**：成员是用 `ctx.subagents.startActivation({ provider:'spawn', label, prompt, parent: captain, delivery:'parent', agentOptions, agentPreset? })` 创建的 **continuable 子代理**；`continuable` 意味着子会话是**持久 Session**（有 descriptor、可被 `sendMessage` 冷恢复到内存），所以成员「空闲后」不是重启，而是被同一条 inbox 投递路径**唤醒**；冷重启后凭「durable child session id + 磁盘 team.json」恢复，而 `agent-teams:<teamId>:<memberName>` 这个 **label** 是重建「子会话 ↔ 成员记录」映射的唯一钥匙（不是 3 位前缀，见 1.5 的勘误）。

### 1.1 创建成员用的是哪个 API

| 环节 | 证据 | 说明 |
| --- | --- | --- |
| 唯一创建入口 | `lib/harness-compat.js:58-73` | `startMember()`：**先探测 `typeof runtime.startActivation === 'function'`**（`:60`），命中就走 `startActivation`，否则退回 `startContinuable`（`:70-72`） |
| 能力判定 | `lib/harness-compat.js:55-57` | `usesManagedActivations()` 就是「有没有 `startActivation`」——整个插件用它区分「新一代宿主」与「旧宿主」 |
| provider 校验 | `lib/members.js:870-877` | 先 `getProvider(config.provider)`，再要求 `provider.prepareContinuable !== undefined`（没有它就**不可能**是 continuable） |
| preset 能力校验 | `lib/members.js:891-893` | 要求 `capabilities.agentPreset && !inheritsParentContext` |
| 实际 spec 构造 | `lib/members.js:907-934` | `{ provider, label, request: { prompt, parent: captain, persona｜agentPreset, toolFilter, agentOptions }, signal }` |
| 拿回 childId | `lib/members.js:936` | `member.id = start.childId`（`start` 是 `startActivation` 的 receipt） |

宿主侧对应契约（0.2.2-rc.5）：

- `startActivation(spec)`：`宿主 subagent/src/index.ts:269-294`。`spec.provider` → 查 provider；`spec.childId` 存在时必须 `prepareContinuable`（`:271-273`）；**必须有精确活着的 parent**：`this.ctx.get('agents')?.get(spec.parent.id) !== spec.parent` 直接 `UNAUTHORIZED`（`:277-279`）。
- `prepareContinuable` 存在 → 走 `manager.startLocal()`（本地子代理，可续聊）；否则 `provider.start()` → `startExternal()`（一次性外部执行，**不可续聊**）。`宿主 subagent/src/index.ts:281-293`。
- `SubagentActivationSpec` 形状：`宿主 subagent/src/types.ts:31-48`，含 `provider/label/name/childId/signal/delivery:'parent'|'caller'`。

### 1.2 "continuable" 到底意味着什么

宿主把 continuable 实现在 `SubagentManager` 里，关键在 **`materialize()`**：

- 冷恢复路径：`宿主 manager.ts:1216-1264` `restoreTarget()` → `observeContinuation()` 读**持久 session**（`manager.ts:1204-1213`）→ 折 `descriptor`（`manager.ts:1221`）→ 要求 `descriptor.mode === 'continuable'`，否则 `NOT_RESUMABLE`（`:1222-1227`）→ `agents.resume({ resumeSessionId, agentOptions, setup })`（`manager.ts:852-858`）。
- 投递路径：`宿主 manager.ts:1168-1202` `deliverToMember()`：目标**不在** `resident` Map（`:1185`）→ `restoreTarget()` → `submitMaterialized()` 把消息塞进子 inbox。

所以 **"continuable" = 子会话被持久化 + 可凭 id 重新 materialize + 可接受后续消息**。这三件事缺一不可，且**都依赖宿主服务**：`sessionPersistence`（`manager.ts:1337-1346`）和 `sessionQuery`（`manager.ts:1349-1358`），缺任何一个直接抛错。

对插件作者最重要的推论：**continuable 不是插件的能力，是宿主 provider 的能力**（`prepareContinuable` 方法存在与否），插件只能探测、不能提供。

### 1.3 成员空闲后如何被"唤醒"

成员的生命周期是 `idle ⇄ running` 的无限循环，每一圈由三个动作组成：

1. **队长或调度器投递**：`deliverToMember()`（`lib/members.js:965-978`）→ `queueMemberPrompt()` 或 `steerMemberPrompt()`（`lib/harness-compat.js:305-345`）。
2. **宿主把消息塞进成员 inbox 并唤醒**：`宿主 manager.ts:677-689` `sendWaking()` → `deliver()`（`:646-659`）：`steer` 走 `agent.steer(message)`，`queue` 走 `agent.followup(message)`，然后 `wake()`。
3. **成员跑完一轮变 idle** → 宿主发 `agent/status`（`宿主 runtime-types.ts:311`）→ 插件调度器接住 → 决定要不要再派一单（§5）。

`steer` 与 `queue` 的语义差（必须区分，抄的时候别混）：

| | `steer`（`'steer'`） | `queue`（`'queue'`） |
| --- | --- | --- |
| 宿主落点 | `agent/inbox.nextStep` | `agent/inbox.nextTurn` |
| 语义 | 「插到最近一个模型步之前」，用于**协调/纠正** | 「排到下一个 turn」，用于**派新任务** |
| 插件用法 | `kickMember` 投信箱、`send_message` 给成员 | `kickMember` 派任务单（`lib/scheduler.js:357`） |
| 证据 | `宿主 manager.ts:657-658`；`lib/scheduler.js:250`（steer）vs `:357`（queue） | |

### 1.4 冷重启后的恢复

恢复链（这是整套设计里最值得抄的一段）：

```
进程启动
  └─ ctx.agents.list()  ── 宿主已在冷启动时恢复了哪些 Agent
  └─ agent/created 事件 ── 之后新创建的子代理
        ↓  (lib/harness-compat.js:186-195 onAgentReady, 两条事件都订阅)
installContinuableMemberSetup 的 setup(childCtx, child)   (lib/members.js:510)
        ↓
读 child 自己的 session 事件 → foldSubagentDescriptor() → descriptor.label
        ↓  形如 "agent-teams:<teamId>:<memberName>"      (lib/members.js:894)
        ↓
readTeamSync(<cwd>/.agent-teams/<teamId>/team.json)       (lib/members.js:545-548)
        ↓
按 child.id === member.id 找到成员记录
        ↓
member.runtimeSetup = { persona, toolFilter }  ← ★ 从磁盘恢复，不靠宿主 descriptor
        ↓
childCtx.tools.restrict(setup.toolFilter) + systemPrompt.section(persona)
```

证据：`lib/members.js:510-581`，尤其是

- `lib/members.js:511-512`：`foldSubagentDescriptor(sessionOwnEvents(child.session))`，label 不是 `agent-teams:` 开头就**完全不管**这个子代理（所以插件不会污染别人的子代理）。
- `lib/members.js:545-553`：找不到 `runtimeSetup` 且新宿主（`usesManagedActivations`）且 descriptor 里没有 toolFilter → **拒绝恢复**，抛 `"saved member runtime setup is missing; refusing an unrestricted resume"`（`:553`）。这是个很好的安全默认：**宁可不恢复，也不要无工具限制地恢复**。
- `lib/members.js:937-941`：accept 时把 `runtimeSetup` 持久化进 member 记录，供冷重启用。

另有一条**双重校验**：`lib/members.js:590-592` 发现磁盘记录的 provider/model 与 descriptor 里的 `agentProvider/agentModel` 不一致 → 抛错。防止「成员是按 A 模型建的，重启后按 B 模型跑」。

### 1.5 「3 位前缀」这个前提需要勘误

任务里提到「为什么要 3 位前缀」。**代码里没有 3 位前缀**。label 的构造是：

```js
const label = `${MEMBER_LABEL_PREFIX}${team.id}:${member.name}`;   // lib/members.js:894
const MEMBER_LABEL_PREFIX = 'agent-teams:';                        // lib/members.js:100
```

真实存在的「长度约束」有三个，别搞混：

1. **宿主对 `name` 的限制是 1–32 字符小写字母数字连字符**（`宿主 subagent/src/types.ts:36-41`），那是 `spec.name`（模型可见的路径名，如 `lead/agent-1`），**不是** `label`。
2. `label` 走宿主 descriptor 持久化，**长度基本不限**，但它必须能被**精确重构**——`pendingSelectionKey(parentSessionId, label)` 用 `parentSessionId\0label` 当内存 key（`lib/members.js:318-320`），label 是唯一身份。
3. **真正有 3 位味道的是「前缀」本身**：`MEMBER_LABEL_PREFIX` 是**命名空间前缀 + 冒号分隔两段**（`<prefix><teamId>:<memberName>`），解析时 `identity.indexOf(':')` 切分（`lib/members.js:518-523`）。**teamId 与 memberName 都不允许含 `:`**，这是隐性约束。也就是说：**如果你是 fork 这个设计，用「`<ns>:` 前缀 + 恰好一个分隔冒号」的两段编码，而不是 3 位前缀**。

补一条相关事实：`sanitizeKey()`（`lib/state.js:88-99`）会把名字压成路径段（保留 Unicode 字母数字，其余折叠成 `-`，超过 48 码点截断并追加 8 位 sha256 摘要）。**团队目录名、信箱文件名都是它生成的**，所以 `memberName` 大小写/标点差异会撞同一个信箱——见 §8 的历史包袱。

---

## 2. 成员是 subagent 而非 root session → 能力边界

**一句话结论**：成员**不能**有自己的侧栏会话、**不能**被当作普通会话打开、**不能**脱离父轮次独立存活；它唯一的存在形式是「父会话的 continuable 子代理 + 一条持久子会话」，用户只能通过 **subagent 专用导航**进入它的 transcript，写权限也只剩 4 个协调工具。

### 2.1 能不能有自己的侧栏会话

**不能。** 成员的子会话在 0.2.2 里是被宿主**排除在普通会话列表之外**的：`client/session-navigation.js:12-13` 的注释直接写明

> "Harness rc.8 intentionally removed cold subagents from the ordinary session list. They must first be rediscovered in their parent's catalog, then opened with the exact parent/child/mode address."

插件的打开方式是 `openAgentTeamMember()`（`client/session-navigation.js:17-39`），三级降级：

```
workspace.openSession({ parentSessionId, childSessionId, mode:'continuable' })   // 最新
→ sessions.openSubagent(address)  (前先 refreshSubagents(parentSessionId))      // 次新
→ sessions.open(childSessionId)                                                 // 最旧（普通会话导航）
```

### 2.2 能不能被用户直接打开

**能，但只能"以子代理身份"打开 transcript。** 面板里点成员行 → `onNavigate(captainSessionId, member.id)`（`client/ActivityPanel.js:406-410`）→ `openAgentTeamMember`。注意地址里**必须带 parent**（`mode:'continuable'`），因为宿主要先用父会话的 catalog 认领这个子会话。

副作用（抄的时候要照做）：**导航到成员时面板必须立刻收起**，否则会遮挡成员会话（`client/ActivityPanel.js:464-471` 注释 + `navigateToSession`）。

### 2.3 能不能独立于父轮次活着

**不能，且有两层强约束**：

| 约束 | 证据 | 后果 |
| --- | --- | --- |
| 投递必须由「精确活着的 root/sender」发起 | `宿主 manager.ts:695-709` `assertAdmitting()`；`宿主 subagent/src/index.ts:363-377` `sendMessage(sender, targetId, ...)` | **队长会话不在了，成员就没人能投递**。插件为此做了 `nearestLiveLead()`：队长不在线时找**最近的活着的 fork 后代**代投（`lib/lineage.js:155-187`） |
| 冷恢复要沿「创建祖先链」验证 | `宿主 manager.ts:588-621` `resolveCreationAncestry()` | 每一 hop 都要在父 catalog 里**找到记录**（`:604-607`），链条断裂就 `UNAUTHORIZED` |
| 宿主容量上限 | `宿主 subagent/src/index.ts:188-193`（`maxActiveSubagents` 默认 8）、`manager.ts:719-724`（per-root `ActivationPool`） | 同一棵树最多 8 个驻留激活；超过后冷恢复会 `delivery-unavailable` |

**这是一条非常重要的设计约束**：它决定了「成员」永远不能是「独立后台服务」。要真正的独立后台执行，宿主侧必须存在 root（新版有 `delivery:'caller'` 与 `workspace.openSession` 一类入口，见 §3.4），但**从根本上仍是某棵 subagent tree 的成员**。

### 2.4 工具与提示词边界

- **能力收窄**：`lib/capabilities.js:84-87` 对判定为 member 的 agent 调 `agent.ctx.tools.restrict({ deny: TEAM_TOOL_NAMES 里非 MEMBER_TOOL_NAMES 的项 })`。成员的 4 个工具是 `claim_task / update_task / send_message / status`（`lib/tool-names.js:9-11`）。
- **系统提示词分叉**：同一个 section 名，按 `states.get(agent)?.member` 返回队长协议或成员协议（`lib/capabilities.js:96-101`）。
- **判定时机**：必须在**首个 request 之前**，且**只判一次**并缓存，因为宿主要求 `setup` 同步返回（`lib/capabilities.js:54-62`；`lib/harness-compat.js:249` 注释 "Deliberately synchronous: awaiting here loses the first-request race"）。
- **进模型步前的二次准入**：成员每个 `agent/pre-step` 都会重新核对「它还是不是这个队的成员、队没 halted、没被 reassign」——不是就 `{ kind:'reject' }`（`lib/members.js:529-541`）。这是**最后一道防线**：即使有人绕过了插件的投递守卫，成员自己也拒绝开工。

**对我们的可借鉴点**：
1. 「成员身份判定 → 一次缓存 → 稳定前缀」这套是**避免 system/tools 前缀抖动**的关键。`lib/capabilities.js:45-47` 的注释说明白：prefix 变更会破坏 prompt cache，所以**团队生命周期不得改写队长前缀**。
2. 成员拒绝进模型步（`pre-step` 返回 reject）比「投递时拒绝」更可靠，因为它同时防住了「宿主内部唤醒」（`lib/members.js:527-528` 注释：内部结算唤醒会绕过公开投递守卫）。

---

## 3. 投递 API 的版本适配（`harness-compat.js`）

**一句话结论**：`queueMemberPrompt` / `steerMemberPrompt` 各是一条**按能力探测的降级链**，最高优先级是「tree delivery manager」（`manager.deliverToMember`），其次才是 `deliverPrompt`/`queuePrompt` 符号、`sendMessage`、`followup`、`live.steer()`；**本机 0.2.2-rc.5 走的是最底层的 `host.sendMessage` + `Symbol.for('dsh.subagent.deliverPrompt')` 两条都已消失、最终落到 `sendMessage`/`followup` 分支**——详见 3.5 的实测判定。

### 3.1 `queueMemberPrompt` 的探测顺序

`lib/harness-compat.js:305-321`：

```
1. tree = treeBoundary(runtime)          → manager.deliverToMember(root, childId, content, {..., delivery:'queue'})
2. host.followup(parent, childId, content, { source, signal })
3. host[Symbol.for('dsh.subagent.deliverPrompt')]  → (parent, childId, content, source, signal, 'queue')
4. host[Symbol.for('dsh.subagent.queuePrompt')]    → (parent, childId, content, source, signal)
5. unsupported('missing host FIFO delivery')
```

### 3.2 `steerMemberPrompt` 的探测顺序

`lib/harness-compat.js:323-345`：

```
1. tree boundary        → deliverToMember(..., delivery:'steer')
2. host[deliverPrompt]  → (parent, childId, content, source, signal, 'steer')
3. host.sendMessage(parent, childId, content, { signal })
4. host.followup        → 若 live 存在：校验 live.id===childId && live.session.header.parentSession===parent.id
                          然后 live.steer(createUserMessage({content, source}))  ← 同步插入
5. unsupported('missing step-boundary message delivery')
```

### 3.3 `treeBoundary()` 是什么

`lib/harness-compat.js:17-25`：运行时**鸭子类型**判定「这是不是新一代的树式投递管理器」：

```js
typeof tree.rootOf === 'function'
&& typeof tree.prompt === 'function'
&& typeof tree.manager?.deliverToMember === 'function'
&& typeof tree.manager.dispose === 'function'
&& tree.manager.resident instanceof Map
```

对上了才允许用 `manager.deliverToMember`——即**直接调用宿主内部方法**。这就是「行为对但接口私」的代偿。

### 3.4 这套适配的三个"代价"

| 代价 | 证据 | 说明 |
| --- | --- | --- |
| 用 `Symbol.for()` 摸私有槽 | `lib/harness-compat.js:12-15` | `dsh.subagent.queuePrompt` / `dsh.subagent.deliverPrompt` 都是宿主**未公开**的进程级符号。宿主 0.1.5 换代时符号就变过一次（注释 `:13-14`） |
| 直接改写宿主对象方法 | `lib/harness-compat.js:75-111`（`start/startContinuable/startActivation`）、`:347-450`（`followup`、两个符号、`sendMessage`）、`:352-379`（`manager.deliverToMember`） | 为了塞进「退役成员禁投」「委托深度守卫」两个策略，它**在宿主实例上重写方法**，并小心翼翼地按 own-descriptor 还原（`:99-107`、`:370-378`、`:429-448`）。这是一条**脆弱的**路径：宿主换用 prototype 方法或 getter，还原逻辑就要重写 |
| 两套局部契约并存 | `startMember`：`treeBoundary()===undefined ? {...spec, request, delivery} : { provider, label, ...request, signal, delivery }`（`lib/harness-compat.js:62-64`） | 同一个函数里有「嵌套 request」和「顶层平铺」两种 spec 形状，只在有没有 tree 时切换。这说明作者是**按宿主版本的实际形状**而非按语义写的 |

### 3.5 本机 0.2.2-rc.5 上实际走哪条路（实测判定）

把宿主源码从 asar 里读出来逐条对撞（方法见附录 A）：

| 探测点 | 0.2.2-rc.5 是否存在 | 证据 |
| --- | --- | --- |
| `startActivation` | ✅ | `宿主 subagent/src/index.ts:254-294` |
| `startContinuable` | ❌ | `index.ts` 全文无此方法 |
| `forestTree` / `manager.deliverToMember` | ❌ `SubagentManager` 把它声明为 `private` | `宿主 manager.ts:1168` `private async deliverToMember(...)` |
| `manager.rootOf` / `manager.prompt` | ❌ | `manager.ts` 有 `rootOf`（`:527-560` 一带用），但**没有** `prompt` |
| `runtime.rootOf()` / `runtime.prompt()` | 部分：`startActivation` 有 `rootOf`（`index.ts:302-304`），**没有** `prompt` | `treeBoundary()` 因缺 `prompt` 返回 `undefined` → **tree 分支整体不生效** |
| `runtime.sendMessage` | ✅ | `index.ts:370-377` |
| `runtime.followup` | ❌（那是 **Agent** 的方法，不是 `subagents` 服务的） | `index.ts` 无 |
| `Symbol.for('dsh.subagent.deliverPrompt')` | ❌ | `index.ts` 内无任何 `Symbol.for` |
| `Symbol.for('dsh.subagent.queuePrompt')` | ❌ | 同上 |
| `runtime.interrupt(targetId, {kind:'ancestor', agent})` | ✅ | `index.ts:394-396` |
| `runtime.registerContinuableSetup` | ❌ | 已被 `manager.materialize` 内建 `setup` 回调取代（`manager.ts:828-851`） |
| `runtime.drainChildren` / `drainContinuableChildren` | ❌ | 改成 `drainDescendants(parents)`（`index.ts:406-411`） |

**结论（rc.5 上的真实路径）**：

- **创建**：`startMember` 走 `startActivation`（`lib/harness-compat.js:60-69`），因为 `treeBoundary` 为 `undefined`，发出的 spec 是**嵌套 request 形状** `{ provider, label, request:{...}, signal }`。⚠️ 见下方风险。
- **queue 投递**：`tree` 无 → `host.followup` 无 → `deliverPrompt` 无 → `queuePrompt` 无 → **`unsupported('missing host FIFO delivery')`**（`lib/harness-compat.js:318-319`）。
- **steer 投递**：`tree` 无 → `deliverPrompt` 无 → **`host.sendMessage` 命中**（`:332-333`）。
- **冷恢复 setup**：`registerContinuableSetup` 无 → 走 `onAgentReady` + `ctx.agents.list()` 的手工装配（`lib/harness-compat.js:240-302`）。
- **靶向停止**：`drainChildren ?? drainContinuableChildren` 都没有 → `unsupported('missing targeted child drain')`（`:566-568`）。

**两个必须在移植时立刻修掉的坑**：

1. **`startActivation` 在 rc.5 是顶层平铺契约**：`index.ts:270` 读 `spec.provider`、`:277` 读 `spec.parent.id`、`:281` 读 `spec.prompt/agentPreset/agentOptions`——**没有 `spec.request` 这一层**。而 `harness-compat.js:63` 在 `treeBoundary===undefined` 时发出的是 `{...spec, request}`，即 `spec.parent` 是 `undefined` → 会在 `index.ts:277` 抛 `Cannot read properties of undefined (reading 'id')`。本仓库的 `plugins/dsh-expert-orchestrator/CHANGELOG.md:55` 记录过**完全相同的故障**（rc.2 上同一行报错），其修复就是"改顶层平铺"。→ **形如本快照的版本在 rc.5 上无法 spawn 成员**。
2. **`manager.deliverToMember` 是 `private`**，但在 JS 里 `private` 只是 TS 修饰符、运行时照样可访问；因此只要某个宿主同时暴露 `runtime.prompt`，`treeBoundary()` 就会命中并直接调用这个内部方法。判据随宿主版本漂移，不建议后来者依赖。

**对我们的可借鉴点**：`harness-compat.js` 的**总体形状**值得抄，但**具体判据要换成 rc.5 的实际 API**。建议一个「单文件适配层」，只暴露 5 个原语：

```ts
createMember(spec)                     // rc.5: subagents.startActivation(平铺 spec + delivery:'parent')
deliverQueue(captain, memberId, text)  // rc.5: 缺少 followup/PromptQueue ⇒ 用 sendMessage + 明确"下一 turn"语义
deliverSteer(captain, memberId, text)  // rc.5: subagents.sendMessage(sender, targetId, content, {signal})
stopMember(captain, memberId)          // rc.5: subagents.interrupt(targetId, {kind:'ancestor', agent})
onChildReady(cb)                       // rc.5: agent/created(source) + agent/session-start(legacy) + agents.list() 补扫
```

**rc.5 上不需要承认的旧分支**见 §8。

---

## 4. 状态机：task / member / attempt

**一句话结论**：任务有 6 个持久状态 + 1 个**派生**的视觉状态（`blocked`）、成员有 3 个状态、`attempt` 是单调代数而 `attemptId` 是**该代的唯一能力凭证**；stale = 「你手里的 attemptId 已经不是磁盘上那个」；原子性靠**进程内 per-team promise 队列 + 单次 read-modify-write + 后置 stale 校验**，跨进程不保证。

### 4.1 任务状态与转移

```js
// lib/state.js:115-122
pending     → claimed | cancelled
claimed     → in_progress | failed | cancelled
in_progress → completed | failed | cancelled
completed / failed / cancelled  → []   // 终态
```

校验函数 `transitionError()`（`lib/state.js:129-136`）。注意 **`claimed` 不能直达 `completed`**（必须经 `in_progress`），这条规则在 `lib/index.js:112` 的队长协议里也明说了。

**派生视觉状态**（不入库，只给 UI/DAG 用）：`lib/state.js:1209-1226`

```
completed→completed | failed→failed | cancelled→cancelled
in_progress→running | claimed→claimed
其他(pending) → 任一依赖未 completed ? 'blocked' : 'open'
```

### 4.2 成员状态

`lib/types/types.d.ts:218` + `lib/state.js:700`：`'idle' | 'working' | 'removed'`。

另有几个**布尔旁路**不是状态但是硬约束：

| 字段 | 证据 | 语义 |
| --- | --- | --- |
| `stopping` | `lib/types/types.d.ts:262-263`；`lib/scheduler.js:109` | 正在 drain 后代，**不再接受新工作** |
| `spawnError` | `lib/types/types.d.ts:269` | 上次启动失败原因（成员 `id` 为空但仍在册时可见） |
| `fallbackActive / activeProvider / activeModel` | `lib/members.js:297-299` | 降级路由已在跑 |

**成员「可用」判定**：`lib/scheduler.js:108-113`

```js
member.stopping !== true && (live === undefined || live.status === 'idle')
```

注意 `live === undefined` 也算可用 —— 即「**冷进程里没有驻留 Agent 的成员仍然可被派单**」，因为派单本身就是冷恢复。

### 4.3 `attempt` 与 `attemptId` 的语义

| 字段 | 类型 | 语义 | 证据 |
| --- | --- | --- | --- |
| `attempt` | 单调整数 | **执行代数**。每次转派/重试 +1，老的代数全部作废 | `lib/state.js:159-162` `beginTaskAttempt()` |
| `attemptId` | uuid | **当前这一代的唯一能力凭证**。成员必须在上报时携带；不携带或携带旧的 → 被拒 | `lib/state.js:147-157` `activateTaskAttempt()` |
| `handoffId` | uuid | **撤销已发生但新代尚未开始**时的不透明代号 | `lib/state.js:179-187` `invalidateTaskAttempt()` |
| `handoffFromMemberId` | string | 上一个激活，等 drain 成功前保留（可重试） | `lib/types/types.d.ts:145-146` |
| `reassigning` | bool | 正在静默旧 owner，**调度器不得派单** | `lib/types/types.d.ts:147-148`；`lib/scheduler.js:120` |

**关键设计（值得抄）**：`attemptId` 不是"任务的一种状态"，而是**"过期即失效的令牌"**。任何持有旧令牌的更新，看到的都是"另一个人的任务"。

### 4.4 stale attempt 的判定与拒绝

成员带 `attempt_id` 调 `agent_teams_update_task` 时，宿主/插件做的是：

```js
// 概念等价（lib/tools.js:1750 起的参数说明 + 实现里的比对）
if (task.attemptId !== args.attempt_id) → 拒绝，提示 stale
```

更严格的一版在**成员终轮失败**路径上（`lib/members.js:145-168` `classifyMemberFailure()`）：

```
member.id !== observed.memberId                        → 'ignored'      // 成员代已换
task.attemptId !== observed.task.attemptId
  || task.attempt !== observed.task.attempt            → 'ignored'      // 任务代已换
无开放任务但曾有                              → 'noted_settled' // 只留一条审计消息，不改状态
否则                                          → 'failed_attempt'
```

这套分类的价值在于：**迟到的错误不许改写任何人**。`lib/members.js:164-166` 的三个条件是与在一起的，少一个都会让并发转派后的旧错误污染新代。

### 4.5 retry / reassign / takeover 的原子性

三层保险：

**第一层：per-team 进程内锁**（`lib/state.js:37-56`）

```js
withTeamLock(`team:${stateRoot}:${teamId}`, async () => { /* read → mutate → write */ })
```

promise 链实现，`finally` 里在确认自己仍是队尾时才 `delete`，避免长链泄漏（`:49-54`）。**粒度是「一个团队一个」**，不是全局。

**第二层：单次 RMW + 锁内重读**。所有改状态的地方都在锁内**重新 `readTeam`**，而不是用锁外那份快照。例：`lib/scheduler.js:260-346` 的派单事务。

**第三层：写入后再比对能力令牌**。派单失败回滚时（`lib/scheduler.js:362-393`）：

```js
withTeamLock(..., async () => {
  const fresh = await readTeam(...);
  const task = fresh.tasks.find(t => t.id === ticket.taskId);
  if (task?.attemptId !== ticket.attemptId) return;   // ★ 别人抢先改了 => 我不回滚
  ...回滚...
});
```

**reassign 的语义**（`lib/tools.js:1506`）：「**先撤销旧 attempt，再中断旧成员，最后唤醒新 owner**」。撤销先于中断，所以旧成员即使在中断信号到达前又发了一次 update，也已经 stale 了。

**takeover（队长接管）的边界**：

- 只有队长能接管（`assignee: 'captain'`）；
- 队长同一时刻只准持有 1 个未完成接管；
- **队长一旦 idle，未完成的接管任务自动回到共享池**——`lib/scheduler.js:405-434`，注释写得很清楚：队长没有"调度器通道"能在后面的轮次续上，所以不能留一个永远 `claimed` 的任务。这一条很容易漏，抄的时候一定要照做。

### 4.6 中断与「停驻」

`lib/scheduler.js:182-188` 的 `parkedAttempts`：

> 「本进程看到过 idle 边 ⇒ 该成员当时的开放 attempt 被**停驻**。宿主可能会 dispose 掉 AgentHandle，所以**注册表里查不到 ≠ owner 丢了**。这个记号是 sticky 的；只有**本进程从未观察到结算**的持久 attempt 才有资格做一次冷恢复。」

对应实现：`lib/scheduler.js:273-310`

```js
const parkedAttemptId = parkedAttempts.get(currentMember.id);
const recoverOwned = owned !== undefined
  && (owned.attemptId === undefined || owned.attemptId !== parkedAttemptId);
const task = recoverOwned ? owned
           : owned === undefined ? nextReadyTask(...)
           : undefined;      // 停驻中 —— 不派任何新活
```

**这是整个调度器最精妙的一处**：区分「成员自己还握着活但闲着（等人给它消息）」与「进程重启后继承来的孤儿 attempt（该恢复）」。前者**绝不自动重试**（会重复劳动），后者**只恢复一次**（`parkedAttempts.set` 在 `:308` 先落记号再投递）。

---

## 5. 调度器

**一句话结论**：`ctx.on('agent/status', ({agent,status}) => ...)` 给出 `idle|running` 边；调度器在**每个 idle 边 + 每次任务图变更**后，对**每个成员**做一次「串行化的单成员事务」：先投信箱，再尝试领取**恰好一个**就绪任务；重复唤醒靠「同成员串行队列 + 派单前重读 + 派单后写 `working`」挡住。

### 5.1 `agent/status` 拿到什么

```ts
// 宿主 runtime-types.ts:311
'agent/status'(this: Scoped<Agent>, payload: { agent: Agent; status: AgentStatus }): void
// runtime-types.ts:137
type AgentStatus = 'idle' | 'running'
```

即：**只有两个值、没有原因、没有任务上下文**。所以调度器必须自己把「Agent id」翻译成「哪个队的哪个成员」：

```js
// lib/scheduler.js:397-404
const located = await findTeamByParticipant(stateRoot, agent.id);
if (located === undefined) { parkedAttempts.delete(agent.id); return; }
```

`findTeamByParticipant()`（`lib/state.js:342-369`）会扫 `<cwd>/.agent-teams/*/team.json`，匹配 `captainSessionId`、lead 链、或 `members[].id`。⚠️ **每次状态边都做一次目录扫描 + 全部 team.json 解析**，这是它的一个性能隐患（§8）。

### 5.2 「一个空闲成员只领一个 ready 任务」

三个机制叠加：

**① 单成员串行队列**（`lib/scheduler.js:190-205` `serializeMember`）

```js
const memberQueueKey = (stateRoot, teamId, memberName) => `${stateRoot}\u0000${teamId}\u0000${memberName}`;
await serializeMember(queueKey, async () => { /* 读 → 判 → 派 → 写 */ });
```

一次 status 边、一次 `kickTeam` 循环、一次任务图变更后的补派 —— 全部走同一个队列，**同一成员的事务永不并发**。

**② 事务开始就判可用 + 重读确认**（`lib/scheduler.js:231-241` 与 `:264-266`）

```js
if (member === undefined || !isMemberAvailable(ctx, member)) return;   // 锁外快照判一次
...withTeamLock(... => {
  const fresh = await readTeam(...);
  const currentMember = fresh.members.find(...);
  if (currentMember === undefined || !isMemberAvailable(ctx, currentMember)) return;  // 锁内再判
```

**③ `nextReadyTask()` 只取一个**（`lib/scheduler.js:118-124`）

```js
const ready = tasks.filter(t => t.status === 'pending'
  && t.reassigning !== true
  && unsatisfiedDependencies(tasks, t.dependencies).length === 0);
return ready.find(t => t.assignee === memberName)        // 1) 指名给我的
    ?? ready.find(t => t.assignee === undefined);        // 2) 无主的（第一个）
```

注意 `ready.find(...)` 是**单个**，不是列表。`ownedOpenTask()`（`:114-117`）先判"是否已有开放任务"，有就不再领。**「成员不能同时拥有两个未完成任务」是硬约束**，工具描述里也写了（`lib/tools.js:1642`）。

**④ 派单即写 `working`**（`lib/scheduler.js:311-312`）

```js
currentMember.status = 'working';
await writeTeam(stateRoot, fresh);
```

在**投递之前**落盘。所以：投递失败有回滚（`:362-393`），投递成功则磁盘已经是 `working`，下一个 status 边看到 `running` 就不会再派。

### 5.3 如何避免重复唤醒

| 手段 | 证据 | 说明 |
| --- | --- | --- |
| 单成员串行 | `lib/scheduler.js:190-205` | 并发 source 排队，不并行 |
| 锁内重读 + 再判可用 | `:264-266` | 排队期间状态已变 → 直接返回 |
| 派单前 `hasOwnTask` | `:267` `ownedOpenTask` | 已有开放任务 → 不再领新任务 |
| `reassigning` 过滤 | `:120`、`:121` | 正在静默旧 owner 的任务不可领 |
| 派单后立刻 `working` | `:311-312` | 幂等屏障 |
| 停驻记号 | `:182-188`、`:273-310` | 观察过的 open attempt 不重复唤醒 |
| 信箱优先于任务 | `:234-259` | 先把未读信箱投出去，投递**成功才** ack；失败 release 租约 |

**信箱的租约（lease）机制**（`lib/state.js:443-494`）：

```js
readPendingMailbox()  → deliveredAt===undefined 且 (无 claim 或 claim 已过 60s)
claimMailboxDelivery(ids)   // 标 deliveryClaimedAt
...投递...
markMailboxDelivered(ids)   // 成功 → deliveredAt
releaseMailboxDelivery(ids) // 失败 → 清 claim，下次可重投
```

`MAILBOX_DELIVERY_LEASE_MS = 60_000`（`lib/state.js:26`）。这是**防「投递中进程崩溃导致永久丢信」**的标准解法，非常值得抄。

### 5.4 队长单独的特殊处理

`lib/scheduler.js:405-434`：队长 `idle` 时，把所有 `assignee==='captain'` 的**非终态**任务 `invalidateTaskAttempt()` 并 `reassigning=false`，然后 `kickTeam`。即"队长的接管只在一个 turn 内有效"。这个策略避免了「队长回答完用户、接管任务还挂着」。

### 5.5 谁在"kick"

`kickTeam` / `kickMember` 的调用点：

| 触发 | 证据 |
| --- | --- |
| `agent/status === 'idle'` | `lib/scheduler.js:462-463` |
| 队长 idle 后重排 | `:432-433` |
| 任务图变更后（工具实现里） | 由 `registerAgentTeamsTools` 注入 `config.kickTeam`（`lib/tools.js` 内部调用，见 `:535`/`:742` 附近的同类编排） |
| 派单失败回滚后不 kick（等下一次 status） | `:362-393` |

**没有定时器、没有轮询**。整个调度是**纯事件驱动**的，这是它能"空闲成员不烧 token"的原因。

**对我们的可借鉴点**：
1. `serializeMember` 这个「按 (team, member) 串行」的轻量 keyed mutex 只有 15 行，非常值得直接抄。
2. `parkedAttempts` 的"sticky + 只冷恢复一次"是**区分"故意闲置"与"孤儿在跑"**的最小状态机，抄了能省掉大量重复派活。
3. **信箱优先、ack 后置、60s 租约**：任何"投递 + 记录"双写场景都该这么写。
4. 坑：`findTeamByParticipant` 每次全目录扫描（§8）。

---

## 6. Web UI 的数据通道

**一句话结论**：宿主侧注册 **5 条** `/plugins/dsh-agent-teams/*` 原始 HTTP 路由（state / halt / plan / presets / assets），客户端用**一个 1 Hz 的拉取循环**（带 ETag 304 短路，无团队时降到 5 s）拿快照，通过 `useSyncExternalStore` 推给 React；活动面板挂在 `shell.overlay`，另有 `sidebar.right.pane.tab`、`conversation.session.header.actions`、`conversation.chat.turnTail`、`conversation.chat.node`、`conversation.chat.commandview` 六个 slot。

### 6.1 路由清单

`lib/index.js:170-495`，全部通过 `authenticatedWebRoutes()` 包了一层鉴权（`lib/web-routes.js:93-117`）。

| # | 方法 | 路径 | 注册位置 | 作用 |
| --- | --- | --- | --- | --- |
| 1 | GET/HEAD | `/plugins/dsh-agent-teams/state` | `lib/index.js:182-201` | 快照：`?session=<captain>` 限定、`?summary=1` 省略编辑器文本、`?archived=1` 读归档。带 ETag |
| 2 | POST | `/plugins/dsh-agent-teams/halt` | `:202-257` | 停团队；`sessionId + teamId` 双校验；`ctx.agents.get(sessionId)` 拿活队长 → 由 `captain.session.header.cwd` 反推 stateRoot |
| 3 | POST | `/plugins/dsh-agent-teams/plan` | `:258-405` | 暂存计划的 `approve / continue / discard / update_member / update_task / add_task / remove_task` |
| 4 | GET/HEAD | `/plugins/dsh-agent-teams/presets` | `:409-439` | 本地扩展：`ctx.get('agentPresets').list()` 的只读投影（`id/name/description/broken`） |
| 5 | GET | `/plugins/dsh-agent-teams/assets/<name>.png` | `:454-487` | 白鲸头像/动作图，`kind:'prefix'` + **显式白名单**（`:444-453`）防穿越 |

**鉴权是必须注意的**：`lib/web-routes.js:92-93` 注释 —— *"Raw WebServer routes do not inherit Connection's authentication fence."* → 必须自己包一层：

```js
const gate = connection();
const rejection = gate === undefined ? 503 : gate.requestRejection(req);  // lib/web-routes.js:99-102
```

即 `Connection` 对象必须提供 `requestRejection(req) → 401|403|undefined`。（`dsh-client-connection` 0.2.2-rc.5 导出 `ConnectionRequestRejection` 类型，见 `宿主 dsh-client-connection/src/index.ts:32`。）

**服务发现用了双键降级**：`WEB_SERVER_KEYS = ['webServer','httpServer']`、`WORKSPACE_KEYS = ['workspaceRegistry','workspace']`（`lib/index.js:38-40`），并在 `ctx.on('internal/service', name => ...)` 里**惰性重试注册**（`:490-495`），因为并发激活下服务可能晚于插件挂载。

### 6.2 客户端如何拿到数据

`client/activity-monitor.js:170-307` `startActivityPolling()`：

```
ACTIVITY_POLL_MS  = 1000   // 有 canvas 目标时
ACTIVITY_PROBE_MS = 5000   // 只有"发现会话"时（探测低频）
ACTIVITY_STATE_URL = '/plugins/dsh-agent-teams/state'
```

行为要点：

1. **按会话聚合**：`owners = new Set(目标 sessionId)`；>1 个 owner 就不带 `session` 参数（拉全量，客户端再过滤）。`:182-188`。
2. **带 ETag 的条件请求**：`conditionalHeaders(tag)` → `if-none-match`；304 就跳过 publish（`:189`、`:218-249`）。
3. **`stillPublished()` 守卫**：只有当"当前展示的快照 == 发条件请求时的快照"才应用 304；否则说明并发写已经改了 UI（`:190-192`、`:246-249`）。这是**拉取循环里最容易被漏的一个竞态**。
4. **归档按需再拉**：只有当某个目标从 live 列表消失、或归档快照需刷新时才发 `?archived=1`（`:251-282`）。归档是不变数据（每次 team 一代），所以"拉到即停"（`settleTargets`，`:280-282`）。
5. **热/冷档位自适应**：发现会话找到第一个团队后 `hot = true` 并 `reschedule()`（`:240-244`）。
6. **认证方式**：同源 `fetch`，靠 cookie；且 `cache:'no-store'`，不依赖浏览器缓存。

### 6.3 前端用了哪些宿主 slot

`client/index.js:21-86` + `lib/types/client/WorkspaceActivity.d.ts:5-6`：

| slot | 组件 | 证据 | 说明 |
| --- | --- | --- | --- |
| `shell.overlay` | `ActivityPanel`（`Panel`） | `client/index.js:63-69` | **活动面板本体**，右上角浮动/停靠 |
| `sidebar.right.pane.tab` | `WorkspaceActivity` | `client/index.js:53-61` | 原生「团队协作」标签页（`TEAM_TAB_KIND='agent-teams'`） |
| `sidebarRightTabs`（服务） | 注册 tab 定义 | `client/index.js:38-43` | 让标签栏出现这个 kind |
| `conversation.session.header.actions` | `TeamChatEntry` | `client/index.js:44-47` | 会话标题栏的「查看团队」按钮 |
| `conversation.chat.turnTail` | `TeamTurnCard` | `client/index.js:48-52` | 回合末尾的团队卡片 |
| `conversation.chat.node` | `AgentTeamsCard` | `client/index.js:78-85` | 由 `agent_teams_create` 的 `tool/call+tool/result` 折叠出的持久卡片 |
| `conversation.chat.commandview` | `HiddenAgentTeamsCommand`（返回 null） | `client/index.js:73-76` | 抑制 slash 命令的重复结果行 |
| 客户端服务 | `uiConversation.events.register(...)` | `client/index.js:77` | 注册 Conversation Node 定义 |

客户端 `inject`：`['uiConversation','slots','sessions','locale','modelDirectories','layout']`（`client/index.js:10`）。可选服务用 `ctx.get('uiWorkspace')`（`:26`）。

**强烈注意**：`sidebarRight/sidebarRightTabs` 走 `ctx.inject([...])` 的**可选服务作用域**（`client/index.js:36-37` 注释），服务消失（含 HMR）时整个原生贡献自动摘除；而 `shell.overlay` 走的是 `ctx.slots.inject`，始终在。这个"降级双层"是它能在旧宿主上不炸的原因。

### 6.4 活动面板（ActivityPanel）展示哪些字段

**快照结构**（服务端组装，`lib/snapshot.js:102-141`）：

```
team:   workspace, teamId, name, description?, captainSessionId,
        phase('staged'|'running'), planReviewState?, halted?,
        loopState?/deliverable?/delivery?{ok,blockers,warnings},   ← 有 workspacePath 时才有
        members[], tasks[], messageCount, captainInbox(last 5)

member: id, name, role, provider, model, reasoningEffort,
        status(idle|working|removed),
        activity('working'|'idle'|'unknown'|'idle'),
        progress(round(done/total*100)), done, total,
        currentTask(首个 in_progress 的 id), unread(未读信箱条数)

task:   id, subject, status, state(派生视觉状态), assignee,
        model('provider/model'), dependencies[], depth,
        kind?, round?, verdict?, verdictStale?, updatedAt
```

`state` 来自 `taskVisualState()`（`lib/state.js:1209`）；`depth` 来自 `taskDepthsById()`（`:1230-1257`，DAG 列号）；`verdictStale` 来自工作区审计（`lib/snapshot.js:96-101`）。

#### 徽标清单（名字 + 判定条件）

**A. 成员状态徽标** `memberStateLabel()` — `client/ActivityPanel.js:124-139`（**按顺序短路，先命中者胜**）

| 徽标（zh / en） | 判定条件 | 证据 |
| --- | --- | --- |
| 工作中 / Working | `member.activity === 'working'` | `:126-127` |
| 有失败 / Has failures | 该成员名下任一任务 `status === 'failed'` | `:128-129` |
| 等待 / Waiting | 该成员名下任一任务 `state === 'blocked'`（依赖未完成） | `:130-131` |
| 已交付 / Delivered | 名下有任务且**全部** `completed` | `:132-133` |
| 已离队 / 已移除 / Left / Removed | `member.status === 'removed'`（historic 时用 left） | `:134-135` |
| 待执行 / Pending | 名下有任务（未命中以上） | `:136-137` |
| 待派工 / Awaiting assignment | 名下无任务 | `:138` |

外层还会先短路三个：`discarded → member.state.notCreated`、`stopped → member.state.stopped`、`phase==='staged' → member.state.staged`（`client/ActivityPanel.js:410-415`）。

**B. 成员状态行（副文案）** `memberStatusText()` — `client/ActivityPanel.js:140-171`

`executing / executingModel`（working 且有 currentTask，带模型名）→ `working` → `waitingOn {taskId}·{assignee}` / `waitingPrerequisite`（blocked）→ `waitingAssignment`（total 0）→ `delivered`（done==total）→ `task.detail.failed` → `settled` → `idle`/`unknown`。

**C. 队长状态徽标** `captain.state.*` — `client/ActivityPanel.js:377-391`

| 徽标 | 条件（顺序） |
| --- | --- |
| 已放弃 / Discarded | `historic && phase==='staged'` |
| 正在执行 {tasks} / Working on | 队长名下存在非终态任务（`captainBusy`） |
| 待反馈 / Awaiting feedback | `phase==='staged' && planReviewState==='awaiting_feedback'` |
| 待确认 / Awaiting approval | `phase==='staged'` |
| {count} 人执行中 / {count} active | 有成员 `activity==='working'` |
| 已收齐 / All reports received | 所有任务 `completed` |
| 已终结 / Settled | 所有任务终态 |
| 等待回报 / Waiting for reports | 其余 |

**D. 任务徽标** `task.status.*` — `client/ActivityPanel.js:79-90`
`pending(待领取) / claimed(已认领) / in_progress(进行中) / completed(已完成) / failed(失败) / cancelled(已取消)`，外加上下文里的 `notRun(未执行，仅 discarded 团队)`。
配色键 `taskTone()`（`:107-113`）：`failed/cancelled` 覆盖视觉状态，其余直接用 `task.state`（`completed/failed/cancelled/running/claimed/blocked/open`）。

**E. 总进度图例** `progress.*` — `client/ActivityPanel.js:219-227`
`■ 进行中 {n}`（state==='running'）、`■ 已认领 {n}`、`■ 等待依赖 {n}`（state==='blocked'）、`■ 已交付 {n}`（status==='completed'）。整体 `summaryTone`：`discarded → warning → completed → running`（`:225`）。

**F. 团队级 pill**：`team.discarded / team.ended`（historic）、`team.stopped`（halted）—— `client/ActivityPanel.js:369`。

**G. 折叠徽标**：右上角圆角药丸，`count` = 可见团队数，`data-busy` = 任一成员 working（`client/ActivityPanel.js:121-123`、`:688`）。

#### DAG（`DependencyMap`）

`client/ActivityPanel.js:241-316` + `client/activity-model.js:190-237`：

- 列 = 依赖深度 stage（`taskStages`，`activity-model.js:168-182`），行 = 同 stage 内按 id 自然序。
- 边用三次贝塞尔：`M{x1} {y1}C{x1+14} {y1},{x2-14} {y2},{x2} {y2}`（`activity-model.js:219-223`）。
- **无真实依赖时自动切网格布局**（`usesParallelTaskGrid`，`activity-model.js:129-134`），避免一排列很丑。
- 焦点优先级：`pinned > keyboard > hover`（`dependencyFocusTaskId`，`activity-model.js:164-166`），hover 有 180 ms 延迟防抖（`ActivityPanel.js:254-267`），`Escape` 清 pin（`:272-281`）。
- 高亮是**双向链**：`relatedTaskIds()` 同时走上游和下游，且**带环保护**（`activity-model.js:245-279`）。
- 节点上会渲染 `claimed` 小徽标与 `running` 的活动 glyph（`ActivityPanel.js:301`）。

**对我们的可借鉴点**：
1. **服务端组装快照**（而不是客户端拼状态）是它对的最重要决定之一：`lib/snapshot.js:1-9` 注释说「读磁盘真相 + 补活体活动，模型没按协议更新状态也不会骗人」。这条一定要抄。
2. **拉取循环 + ETag + stillPublished 守卫**这套组合（`activity-monitor.js:190-282`）比 WebSocket 简单得多且自愈，且没有"连接断了状态就旧了"的问题。
3. **两类徽标分开**：`member.status`（持久，3 值）与 `member.activity`（活体，来自 `ctx.agents.get(id)?.status`，`lib/members.js:1062-1071`）。**持久状态可能滞后于真实情况，活体活动不会**。所有 UI 判定都优先用 `activity`（`ActivityPanel.js:126`、`:144`、`:150`、`:688`）。这是"磁盘真相 + 活体补丁"的具体落地。

---

## 7. 成员如何带上 agent preset（本仓库的本地扩展）

**一句话结论**：`agent_preset` 是**本仓库为这份 fork 加的**三处入口参数；preset 本身**不是运行时动态注册**，而是**静态声明在 profile 里**、由 `@deepseek-ai/dsh-agent-preset-registry` 的 `agentPresets` 服务枚举；成员只是把 preset **id** 透传给宿主的 `startActivation({ agentPreset })`，由宿主 provider（`spawn`）去 `mount`。**`lib/preset.js` 里没有任何 `agentPresets.register` 调用，它只做 `list()` + 校验。**

### 7.1 三处入口

| 入口 | 参数 | 证据 |
| --- | --- | --- |
| 工具 `agent_teams_add_member` | `agent_preset` | `lib/tools.js:1185`（参数说明）+ `:1243`（`resolveMemberPreset`）+ `:1253`（写进 member） |
| `agent_teams_create({ plan:{ members:[{agent_preset}] } })` | `agent_preset` | `lib/tools.js:1087` |
| `agent_teams_edit_plan` / Web plan 路由 `update_member` | `agent_preset` | `lib/index.js:353`；`lib/tools.js:600-606` |
| profile 成员行 | `agent_preset` | `lib/profiles.js:326-330` |
| Web 暂存编辑器下拉 | `<select name="agentPreset">` + `agent_preset` 提交 | `lib/client.js:1485-1495`、`:1418`；数据来自 `/plugins/dsh-agent-teams/presets`（`lib/index.js:409-439`） |
| 成员快照回显 | `agent_preset: member.agentPreset ?? ''` | `lib/tools.js:2243` |

### 7.2 `preset.js` 做的是什么（以及它**不**做什么）

```js
// lib/preset.js:18-34
export async function resolveMemberPreset(ctx, value) {
  const presetId = (typeof value === 'string' ? value.trim() : '');
  if (presetId === '') return undefined;
  const presets = ctx.get('agentPresets');                 // ← 注入式读取，不进 inject
  if (presets === undefined) throw ...('mount @deepseek-ai/dsh-agent-preset-registry');
  const roster = await presets.list();                     // ← 只读枚举
  const preset = roster.find(e => e.id === presetId);
  if (!preset) throw ...('unknown agent_preset ... (available: ...)');
  if (preset.broken !== undefined) throw ...('cannot compose a session: ...');
  return presetId;                                         // ← 只回 id
}
```

它做的三件事：**去空白 / 校验存在 / 校验未 broken**。它**不做**：注册、组合、mount、降级。`test/preset.test.mjs` 覆盖了这 5 个分支。

### 7.3 preset 在哪生效：宿主的 `applyChildComposition`

```ts
// 宿主 manager.ts:828-851（setup 回调）
const setup = async (childCtx, child) => {
  // 只有「新建」才写 descriptor/policy；冷恢复是 replay 已持久化的事件
  if (inputs.composition.agentPreset !== undefined) {
    await applyChildComposition(childCtx, create?.parent, inputs.composition);
  }
  if (create !== undefined) {
    if (inputs.composition.agentPreset !== undefined)
      child.session.append('agent-preset/selected', { agentPreset: ... });   // ← 落盘，供冷恢复
    child.session.append('subagent/descriptor', create.descriptor);
    ...
  }
  if (inputs.composition.agentPreset === undefined)
    await applyChildComposition(childCtx, create?.parent, inputs.composition);
```

冷恢复时读回 preset：

```ts
// 宿主 manager.ts:1231-1254
const projectedPreset = source.projections?.values.agentPreset;
if (projectedPreset === undefined && source.events.some(e => e.type === 'agent-preset/selected'))
  throw new SubagentError('...has no agent preset projection for restoration', 'NOT_RESUMABLE');
const agentPreset = projectedPreset ?? source.header.agentPreset;
...
composition: { agentPreset: agentPreset ?? undefined, persona: descriptor.persona, toolFilter: descriptor.toolFilter }
```

所以 **preset 的持久化不是插件的功劳**，是宿主把 `agent-preset/selected` 写进子会话事件里的。

### 7.4 "运行时注册"在哪

**不在这个插件里。** registry 包 `@deepseek-ai/dsh-agent-preset-registry`（0.2.2-rc.5，asar 内有 `lib/index.js` + `lib/types/`）对外提供 `list()`；注册面 `agentPresets.register(definition)` 存在，但本插件只调用 `list()`（`lib/preset.js:25`、`lib/index.js:424`）。

仓库里**确实**存在 `agentPresets.register` 的运行时用法，但在**别的插件**：

| 插件 | 证据 |
| --- | --- |
| `plugins/vyra-studymate/bin/dsh-plugin.ts:61,66,74-88` | `export const inject = ['agentPresets']` + `ctx.effect(() => ctx.agentPresets.register(config))` |
| `plugins/dsh-expert-orchestrator/lib/summon-preset.js:31`（及相关注释） | 按内容 hash 动态注册 per-summon preset，`presets.mount(childCtx, id)` |

所以回答任务的问题：**本插件的 `agent_preset` 是"选择已有的静态注册 preset"，不是运行时注册**。如果你要"每个成员一个动态 preset"，应该照 `dsh-expert-orchestrator` 的做法。

### 7.5 preset 与 persona / toolFilter 的互斥（**最容易踩的坑**）

```js
// lib/members.js:904-915
const setup = { persona: presetId === undefined ? personaText : '', toolFilter };
const promptText = presetId === undefined ? opening : `${personaText}\n\n---\n\n${opening}`;  // ← 团队协议挪进首条消息
return startMember(ctx.subagents, {
  ...,
  request: {
    prompt: [{type:'text', text: promptText}],
    parent: captain,
    ...presetId === undefined ? { persona: personaText } : { agentPreset: presetId },   // ← 二选一
    toolFilter,
    agentOptions: {...},
  },
});
```

规则：**有 preset 就不能再传 `persona`**（会覆盖 preset 自己的 persona），所以团队协议被**塞进首条 user 消息**；同时 `runtimeSetup.persona` 存**空串**，冷恢复时**不注册 persona section**（`lib/members.js:559-569` 注释："registering the same-named section with empty text would shadow the preset's own persona"）。`toolFilter` 仍然叠加。

### 7.6 依赖与门禁

- 必须 `memberProvider: 'spawn'`（`fork` 继承父上下文 → 宿主 `assertCapabilities` 直接拒：`index.ts:583-588` 要求 `capabilities.agentPreset && !inheritsParentContext`）。插件自己的报错在 `lib/members.js:891-893`。
- 依赖的宿主服务：`agentPresets`（`ctx.get` 注入式读取，**刻意不进 `inject`**，否则旧宿主会硬拒载——同理见 `plugins/dsh-expert-orchestrator/CHANGELOG.md:334` 的 "T10" 记录）。
- README 自述：`README_ZH.md:27-29`。

**对我们的可借鉴点**：
1. **"选择 id 而不是提交组合"** 是正确的权限姿态：模型只能选 owner 已声明的 preset / tool policy，不能自己拼。
2. `resolveMemberPreset` 用 `ctx.get('agentPresets')`（反射读）而非 `inject` 声明——**这是 cordis 里接可选服务的唯一安全做法**：`inject` 是硬依赖，缺 impl 整插载拒载。
3. 坑：preset 与 persona 互斥，必须把"团队协议"从 system prompt 降级到首条消息，这会让成员的**首轮 prompt 变长**且**协议不再享受 prompt cache**。

---

## 8. 值得抄的 / 历史包袱

### 8.1 值得抄（按性价比排序）

| # | 设计 | 证据 | 为什么值得 |
| --- | --- | --- | --- |
| 1 | **磁盘即真相 + 活体补丁** | `lib/snapshot.js:1-9` + `lib/members.js:1062-1071` | 模型会偷懒不调工具；UI 却能如实显示。活体 `status` 覆盖持久 `status` |
| 2 | **事件驱动调度，零轮询** | `lib/scheduler.js:465-469` + `:190-205` | 空闲成员不烧 token；单成员串行队列 15 行 |
| 3 | **attempt 令牌（attempt / attemptId / handoffId）** | `lib/state.js:147-187` | 迟到的更新与错误无法污染新代，并发可控 |
| 4 | **投递前落盘 `working` + 失败按令牌回滚** | `lib/scheduler.js:311-312`、`:362-393` | 派单幂等的关键 |
| 5 | **停驻记号（parkedAttempts）** | `lib/scheduler.js:182-188`、`:273-310` | 区分"故意闲置"与"孤儿 attempt" |
| 6 | **信箱：claim 租约 + 投递成功才 ack** | `lib/state.js:443-516`、`lib/scheduler.js:234-259` | 崩溃不丢信、不重复投 |
| 7 | **原子写 + Windows EPERM 降级** | `lib/state.js:558-631` | `rename` 失败重试 3 次（50 ms）后直接覆写；`AggregateError` 报双失败 |
| 8 | **拉取循环 + ETag + stillPublished 守卫** | `client/activity-monitor.js:190-282` | 自愈、省流、无连接态 |
| 9 | **身份缓存的稳定 prompt 前缀** | `lib/capabilities.js:45-47`、`:54-62` | 避免 team 生命周期改写 system/tools 前缀砸 cache |
| 10 | **`pre-step` 二次准入（成员自拒）** | `lib/members.js:529-541` | 兜住宿主内部唤醒这条旁路 |
| 11 | **原始路由必须自己包鉴权** | `lib/web-routes.js:92-117` | `WebServer.register()` 不继承 Connection 栅栏 |
| 12 | **tool policy 只能按 id 选** | `lib/tool-policies.js:1-26`、`:171-187` | 权限姿态正确；allow∩deny 的不可逆语义明确 |
| 13 | **`runtimeSetup` 缺失就拒绝恢复** | `lib/members.js:550-554` | 宁可不恢复也不无限制恢复 |
| 14 | **DAG 布局含环保护与并行降级** | `client/activity-model.js:129-134`、`:245-279` | 脏数据不炸 UI |

### 8.2 历史包袱（它付出/欠下的代价）

| 包袱 | 代价 | 证据 |
| --- | --- | --- |
| **多宿主版本适配层** | `harness-compat.js` 570 行里约 **60%** 是给已消失的 API 兜底 | 见 8.3 明细 |
| **用合成 `Symbol.for` 摸私有槽** | 宿主换符号就静默降级 | `lib/harness-compat.js:12-15` |
| **monkey-patch 宿主对象方法** | `start/startContinuable/startActivation/followup/sendMessage/deliverToMember` 全被改写，还原逻辑极脆（按 own descriptor 比对） | `:75-111`、`:347-450`、`:352-379` |
| **`findTeamByParticipant` 全目录扫描** | 每个 `agent/status` 边都 `readdir + 解析全部 team.json`；团队多/文件大时明显 | `lib/state.js:342-369` |
| **`readTeamSync` 在热路径同步读盘** | 成员装配、能力 hydration、委托守卫都要同步读 | `lib/state.js:229-245`；`lib/members.js:545`、`:1027` |
| **单进程锁** | 多 DSH 进程同时改同一团队不保证一致（README 自认） | `lib/state.js:37-56`；`README_ZH.md:208` |
| **`sanitizeKey` 折叠名字** | `Alice` 与 `alice`、`foo_bar` 与 `foo bar` 落同一个信箱/目录 → 第二个成员被判重名 | `lib/state.js:88-99`；`lib/state.js:826-836`（重名检查用的正是 `sanitizeKey`） |
| **`events.js` 基本是死代码** | 自定事件类型不在宿主白名单时**静默跳过**（只 debug 日志） | `lib/events.js:26-47`，`KNOWN_SESSION_EVENT_TYPES` 不含 → 全部跳过 |
| **`toolVisualState` 把 `open` 当下游** | UI 有 `open` 状态但**没有对应 locale 徽标**，只能靠 summary 文案体现 | `lib/state.js:1209-1226` vs `client/locales.js:51-57` |
| **默认宿主落后** | `compatibility.json:3` recommendedHost=`0.2.1-rc.2`；支持表里**最多到 0.2.2-rc.2**，**不含 rc.5** | `compatibility.json:5-94` |
| **质量门禁代码体量巨大** | `quality-gates.js` 85 KB、`tools.js` 164 KB，绝大多数新插件用不到 | 文件大小 |

### 8.3 如果只针对 0.2.2-rc.5，可以砍掉什么

**可以直接删的分支**（本机实测不存在，见 §3.5）：

| 可删 | 位置 | 理由 |
| --- | --- | --- |
| `startContinuable` 分支 | `lib/harness-compat.js:70-72` | `SubagentRuntime` 已无此方法 |
| `treeBoundary()` / `deliverTreePrompt()` 整个树式投递 | `:17-25`、`:44-54`、`:308-310`、`:326-328`、`:349-381` | rc.5 的 `manager.deliverToMember` 是 `private` 且无 `runtime.prompt` |
| 两个 `Symbol.for` 槽 | `:12-15`、`:314-320`、`:329-331`、`:392-395` | rc.5 `index.ts` 内无 `Symbol.for` |
| `host.followup` 分支 | `:311-313`、`:334-343` | `subagents` 服务上无 `followup`（那是 Agent 的） |
| `registerContinuableSetup` 兼容面 | `:227-303` | rc.5 只有 `onAgentReady` + `agents.list()` |
| `drainChildren / drainContinuableChildren` | `:566-569` | 改为 `drainDescendants(parents)`（`宿主 subagent/src/index.ts:406-411`） |
| `guardSubagentDelivery` 的 legacy 四路 | `:382-449` | 目标 API 只剩 `sendMessage` 一个 |

**必须改（否则 rc.5 上跑不起来）**：

1. `startMember` 的 spec 必须**顶层平铺**（`index.ts:270/277/281`），当前 `lib/harness-compat.js:63` 的 `{...spec, request}` 在 rc.5 上会崩（见 §3.5 风险 1）。
2. **`queue` 语义缺失**：rc.5 没有 FIFO 队列接口，`queueMemberPrompt` 会失败。要"下一 turn"语义只能自己用 `sendMessage` + 在文本里明示，或接受 `steer` 的"最近步"语义。

**可以砍（跟 0.2.2 无关，是新插件用不到的）**：

- `quality-gates.js`（85 KB）全部质量门禁：`kind/verdict/findings/acceptance/verify/revisions` 一整套。
- `workspace-audit*.js`（11 KB）：`verdictStale` 审计。
- `events.js` / `event-types.js`（已是死代码）。
- `profiles.js`（23 KB）：命名多角色 profile 模板。
- `command.js` 的 profile 别名命令（`/agent-teams-<profile>`）。
- 5 份兼容矩阵脚本（`scripts/compatibility.mjs`、`doctor.mjs`、`legacy-session-source-repair.mjs`）。
- `lib/index.js` 的 `WEB_SERVER_KEYS/workspace_KEYS` 双键降级（rc.5 只有一套）。

**必须保留**：§8.1 那张表里的 1/2/3/4/5/6/8/9/10/11。

**新插件的建议规模**：如果只要"队长 + N 个持久成员 + 依赖 DAG + 活动面板"，核心约 **2.5 k 行 JS**（state 600 / scheduler 400 / members 400 / compat 250 / snapshot 250 / tools 400 / web-routes 120 / client 500）就够，是该插件当前体量（约 700 KB JS）的 1/5。

---

## 9. 可复用的 UI 与运行设计

这一节是给新插件**直接照抄清单**，每条都标注「抄什么」+「宿主版本注意」。

### 9.1 值得照抄的状态徽标

| 徽标 | 颜色/语义键 | 判定条件（精简） | 抄的时候注意 |
| --- | --- | --- | --- |
| **成员：工作中** | `data-activity="working"` | `member.activity==='working'`（活体） | **必须优先用活体 activity**，别用持久 status |
| **成员：等待依赖** | `waiting` | 其名下任一支任务 `state==='blocked'` | 需要一个"派生视觉状态"，别把 blocked 写进库 |
| **成员：有失败** | `failed` | 名下任一 `status==='failed'` | |
| **成员：已交付** | `delivered` | 名下全 `completed` | |
| **成员：待派工** | `unassigned` | 名下 0 任务 | 这就是"冷启动后还没被派到活"的真实呈现 |
| **任务：已认领 vs 进行中** | `claimed` vs `running` | 持久 `claimed` vs `in_progress` | **必须区分**：claimed 表示"已派但模型还没回应"，是"派单卡住"的唯一可观测信号（该插件为此专门发过一个版本：`release-notes/v0.1.26.md:6`） |
| **任务：等待依赖** | `blocked` | 派生：任一依赖非 completed | 不入库 |
| **队长：接管中** | `captain.state.takeover` | 队长名下有非终态任务 | 队长接管必须自动回滚（§4.5），否则这个徽标会永远亮着 |
| **队长：待确认 / 待反馈** | `staged / awaitingFeedback` | `phase==='staged'` × `planReviewState` | 两态是**人机交互契约**，不是内部状态 |
| **团队：已停止** | `team.stopped` | `halted===true` | |

**统一建议**：把「持久状态」和「派生视觉状态」分成两层，**只让 UI 消费派生层**（该插件正是这么做的：`snapshot.tasks[].state = taskVisualState(...)`，`lib/snapshot.js:124`）。

### 9.2 值得照抄的交互

#### (a) staging plan（暂存计划）—— 最高价值

**为什么**：一个多 agent 任务最大的风险是"模型自作主张拉了 8 个人、跑了 20 分钟、做错方向"。staging 把**"计划"变成一个可审阅的数据产物**，人是唯一能 approve 的主体。

该插件的实现要点（全部照抄）：

1. **两阶段持久化**：`phase: 'staged' | 'running'`（`lib/types/types.d.ts:330-334`）。`staged` 时**不创建任何子会话、不派任何任务**（`lib/index.js:107` 的协议第 1 条、`lib/scheduler.js:210`/`:226`/`:262` 三处 `phase==='staged'` 直接 return）。
2. **子态**：`planReviewState: 'awaiting_review' | 'awaiting_feedback'`（`lib/types/types.d.ts:335-341`）。`awaiting_feedback` 的含义是"用户点了『返回对话修改』，队长必须**先问改什么**再改"，且**不得自动重建**（`README_ZH.md:245`）。
3. **模型不得在规划那一轮自己批准**：协议明文（`lib/index.js:109`："never approve in that planning turn"）；工具描述也写（`lib/tools.js:1145`）。
4. **Web 批准要让模型知道**：`lib/index.js:299-318`，`approve` → 落 `approvedAt` → **再 `captain.steer(...)` 一条控制消息**。注释点明原因：*"The browser receives the HTTP result, so the model needs its own control message."*
5. **批准通知失败不回滚**（`:310-314`），避免用户看到失败去重试导致重复批准。
6. **编辑是原子的**：`agent_teams_edit_plan({ operations: [...] })` 一次提交（`lib/tools.js:1012`），Web 端则是逐个 `update_member/update_task/add_task/remove_task`（`lib/index.js:331-398`）。
7. **有未保存编辑时禁止批准**：`hasPendingEdits` → approve 按钮 disabled（`client/StagingPlanEditor.js:386`、`:492`）。
8. **Discard 两段确认**：先 `setDiscardArmed(true)`，第二次才真删（`client/StagingPlanEditor.js:461-477`、`:492`）。

#### (b) approve

- 三按钮：**确认并启动 / 返回对话修改 / 放弃本次计划**（`client/StagingPlanEditor.js:492`）。
- 三态流程条：`1 审阅 → 2 创建 → 3 运行`（`client/StagingPlanEditor.js:478`，`plan.flow.*`）。
- **批准必须由一个"非规划轮次"的显式用户动作触发**：工具路径要求 `confirmation: string`（`lib/tools.js:1145`）；Web 路径由 HTTP POST 触发（`lib/index.js:299`）。

#### (c) activity panel

- **三形态**：折叠药丸 / 停靠（吸在会话右缘，**会挤压会话列**）/ 浮动窗口（可拖可缩放）。尺寸/位置持久化在 `localStorage`（`client/ActivityPanel.js:46-55`、`:503-508`、`:794-806`）。
- **"挤压会话"通过 CSS 变量 + 属性实现**，而不是改宿主布局组件：
  ```css
  html{--agent-teams-panel-shift:420px}
  html[data-agent-teams-panel-open] [data-phase=active]{ padding-right: var(--agent-teams-panel-shift) }
  ```
  证据：`lib/client.js:842` 的 CSS 字符串；`client/ActivityPanel.js:575-590` 写入属性与变量。
- **自动展开只发生一次**，且只对"恢复完成之后新出现的活团队"（`activityPanelShouldAutoExpand`，`client/activity-model.js:151-156`）；页面加载后 4 s 内的恢复**只显示折叠徽标**（`AUTO_OPEN_SETTLE_MS = 4000`，`client/ActivityPanel.js:38`），避免一进页面就把会话挤走。
- **无团队时 2 s 后自动收起**（`AUTOCLOSE_GRACE_MS`，`:32`、`:678-686`）。
- **跨会话不泄漏**：面板挂在 `shell.overlay` 上、**不随路由重挂**，所以必须显式按 owner session 门控（`activityPanelExpandedForSession`，`client/activity-model.js:143-145`；`client/ActivityPanel.js:554-571`）。**这是个必抄的坑**。

#### (d) task DAG

- 布局：列 = 依赖深度，行 = 同列 id 序；边 = 三次贝塞尔。
- **无依赖 → 自动网格**。
- 焦点高亮 = 上游 + 下游全链（含环保护）；`pinned > keyboard > hover`。
- 点节点**固定（pin）**，`Esc` 解除；详情栏落到 `blocked > running > claimed > 第一个`（`client/ActivityPanel.js:284-288`）。
- 节点内文本：`id · subject · [kind · rN · verdict · ⚠stale · model]`（`taskTitle()`，`:94-105`）。**注意 `verdictStale` 要显式加 ⚠**——因为审过的字节可能已经变了。

### 9.3 值得照抄的运行设计

| 设计 | 落点 | 一句话 |
| --- | --- | --- |
| 状态目录结构 | `<workspace>/.agent-teams/<teamId>/{team.json, inbox/<agentKey>.jsonl, retired-members.json}` + `archive/` | 天生 gitignore-able、可人工排障（`lib/state.js:4-13`） |
| 原子写 | `atomicWriteText` (`lib/state.js:591-631`) | tmp + rename + Windows EPERM 降级 |
| 锁 | `withTeamLock(key, fn)` (`:37-56`) | 15 行 keyed promise queue |
| 单成员串行 | `serializeMember` (`lib/scheduler.js:190-205`) | 同上，key 带 `\0` 分隔 |
| 派单 | `beginTaskAttempt` → `write working` → `deliver` → 失败按令牌回滚 | `lib/scheduler.js:294-312`、`:362-393` |
| 停止 | `halt` → 取消未完成任务 + 清 `attemptId`，成员保留 | `lib/index.js:202-257` |
| 归档 | `archiveTeamDir`（rename 到 `archive/`，同名覆盖留 `.previous-`） | `lib/state.js:1135-1174` |
| 幂等派活 | `parkedAttempts` | `lib/scheduler.js:182-188` |

### 9.4 照抄时的宿主版本问题（0.2.2-rc.5 专项）

| 事项 | rc.5 事实 | 你的插件必须怎么做 |
| --- | --- | --- |
| 创建子代理 | 只有 `startActivation(spec)`，**spec 顶层平铺**（`index.ts:269-294`） | 不要写 `spec.request.*`；`parent` 必须是**同一个 Agent 实例**（`index.ts:277`） |
| 冷恢复 setup | 无 `registerContinuableSetup`；靠 `onAgentReady`(`agent/created` + `agent/session-start`) + `ctx.agents.list()` 补扫（`lib/harness-compat.js:186-195`、`:285-296`） | setup 必须**同步**返回 teardown；异步会输给首个 request（`harness-compat.js:249` 注释） |
| 投递 | 只有 `sendMessage(sender, targetId, content, {signal})`（`index.ts:370-377`），语义 **steer** | 没有"排队到下一 turn"的公开 API；要用 queue 语义需自建（或接受 steer） |
| 用户侧投递 | `prompt(request, signal)`（`index.ts:452-494`，`@Remote name:'prompt'`） | 浏览器端推消息走这条，不是模型工具 |
| 停止 | `interrupt(targetId, {kind:'ancestor', agent})` 或 `{kind:'user'}`（`index.ts:394-396`） | 注意它"fire and return"，目标可能继续跑 |
| 批量停止 | `drainDescendants(parents: Agent[])`（`index.ts:406-411`） | **整棵树**，不是按 id |
| 容量 | `maxActiveSubagents` 默认 8（`index.ts:188-193`） | 成员上限要 ≤ 这个值，或者接受冷恢复 `delivery-unavailable` |
| preset | `startActivation({agentPreset})`，要求 provider `capabilities.agentPreset && !inheritsParentContext`（`index.ts:583-588`） | 用 `ctx.get('agentPresets')`，**别进 `inject`** |
| 事件 | `agent/status` 只有 `idle|running`（`runtime-types.ts:137`、`:311`）；`agent/pre-step` 可返回 `{kind:'reject'}`（`:352`） | 调度器必须自己把 agentId 映射回 (team, member)，**建议自己维护 Map 而不是每次扫目录** |
| Web 路由 | `webServer.register({kind:'exact'|'prefix', path, handler})`（`宿主 dsh-host-webserver/src/index.ts:446-453`），**重复路径直接 throw** | 路径必须唯一；且**必须自包鉴权**（`lib/web-routes.js:92-117`） |
| 客户端 slot | `shell.overlay` 是根作用域、不随路由重挂 | 必须按 owner session 门控（见 9.2c） |
| `agents.list()` | 返回当前活 Agent 列表 | HMR 时 Agent 存活但插件 setup 已 dispose（`harness-compat.js:292-294` 注释），所以 setup 必须幂等（`installed WeakSet`） |

### 9.5 一句话建议

> **抄结构、不抄兼容层。** 它的骨架（磁盘真相 → 事件驱动调度 → attempt 令牌 → 服务端快照 → 拉取式面板 → staging 审批）是正确且可复用的；
> 它的 570 行 `harness-compat.js` 是为 0.1.2-alpha.2 到 0.2.2-rc.2 十几个宿主版本付的税，
> 在只面向 **0.2.2-rc.5** 的新插件里，这部分应该压到 **150 行以内**，并且**按 rc.5 的平铺 spec 重写**（否则连 spawn 都过不去）。

---

## 附录 A：本报告对宿主源码的取证方法（可复现）

宿主 0.2.2-rc.5 在 Electron 的 `resources/app.asar` 里，**包含未压缩的 TypeScript 源码**（`dsh/node_modules/@deepseek-ai/dsh-*/src/*.ts`），所以可以逐行引用而不是猜。

asar 格式：`[8 字节头部][4 字节 JSON 长度 u32le][JSON 目录][文件体连续排列]`。最小读取器（只读，放到临时目录）：

```js
// asar.js —— 用法：node asar.js <app.asar> read <内部路径> [字符数]
const fs = require('fs');
const hdr = JSON.parse(fs.readFileSync('header.json', 'utf8'));  // 先 dump 出来的 JSON 头
const fd = fs.openSync(process.argv[2], 'r');
const b = Buffer.alloc(16); fs.readSync(fd, b, 0, 16, 0);
const base = 16 + b.readUInt32LE(12);                              // 文件体起点
const getEntry = (p) => p.split('/').reduce((n, s) => (n && n[s]) || null, hdr.files);
const e = getEntry(process.argv[4]);
const buf = Buffer.alloc(e.size); fs.readSync(fd, buf, 0, e.size, base + Number(e.offset));
process.stdout.write(buf.toString('utf8'));
```

验证过的关键包版本：`dsh` / `dsh-subagent` / `dsh-agent` / `dsh-agent-preset-registry` / `dsh-host-webserver` / `dsh-client-connection` 全部 **0.2.2-rc.5**。

## 附录 B：从 `client.js.map` 恢复客户端原源码

`lib/client.js.map` 是单行巨型 JSON（278 KB），`sourcesContent[15]` 里是**未压缩的原始 `.tsx/.ts`**：

```js
const map = JSON.parse(require('fs').readFileSync('lib/client.js.map', 'utf8'));
map.sources.forEach((s, i) => require('fs').writeFileSync(
  `${String(i).padStart(3,'0')}-${s.replace(/\W/g,'_')}`, map.sourcesContent[i]));
```

产出 15 个文件：`icons / session-navigation / activity-model / activity-monitor / artwork / AgentTeamsCard / StagingPlanEditor / panel-geometry / ActivityPanel / workspace-state / WorkspaceActivity / agent-teams-card-definition / TeamChatEntry / locales / index`。

⚠️ 两个必须注意的坑：

1. `lib/client/*.js` 是**另一种编译产物**（React.createElement 风格），**不含** `agent_preset`（例如 `client/StagingPlanEditor.js` 里没有 preset 下拉），而 `lib/client.js`（打包后的浏览器 bundle）**有**（`:1485-1495`）。**客户端真源要以 `client.js.map` 或 `client.js` 为准，不能读 `lib/client/*.js`。**
2. `lib/client.js.map` 的 `sourcesContent` 也**不含** preset 编辑器（那是本地 fork 在 tsdown 之外追加的），所以 preset 下拉的真实实现只在 `lib/client.js` 的编译产物里（行 `1315-1495`）。

## 附录 C：14 个工具的职责（签名级）

来源：`lib/tool-names.js:2-8`（登记）+ `lib/tools.js`（定义）。**`AGENT_TEAMS` 的四个协调工具对成员可见，其余 10 个仅队长可见**（`lib/tool-names.js:9-12`；由 `lib/capabilities.js:84-87` 的 `tools.restrict({deny})` 实施）。

| 工具 | 行 | 可见性 | 参数（必填加粗） | 职责 |
| --- | --- | --- | --- | --- |
| `agent_teams_create` | `:795` | 队长 | **name**；description / approval(`required`\|`automatic`) / **plan**{members[],tasks[]} / profile | 建队。`approval:"required"` → 两阶段：只落盘可编辑草案，**不 spawn、不领取** |
| `agent_teams_approve` | `:1145` | 队长 | **confirmation** | 批准并启动暂存计划；**只能在用户显式批准的后续轮次调用** |
| `agent_teams_edit_plan` | `:1012` | 队长 | **operations[]**（update_member/update_task/add_task/remove_task/remove_member） | 原子批量改计划；运行中只允许改**从未开始**的 pending 任务 |
| `agent_teams_add_member` | `:1177` | 队长 | **name**；role / provider / model / reasoning_effort / executionPrompt / tool_policy / agent_preset | 加成员（只入册，不 spawn；spawn 发生在有活时） |
| `agent_teams_remove_member` | `:1287` | 队长 | **name** | 安全移除：撤销 attempt → 未完成任务回池 → 中断 → 标记 removed |
| `agent_teams_create_task` | `:1347` | 队长 | **subject**；description / assignee / dependencies[] / kind | 建任务；`kind` 缺省 `work`；`review` 必须挂 `reviewedTaskId` |
| `agent_teams_reassign_task` | `:1506` | 队长 | **task_id** + **assignee**（成员名或 `captain`）；reason | 原子 retry/reassign/takeover：先撤销旧 attempt，再中断，再派 |
| `agent_teams_claim_task` | `:1642` | **成员** | **task_id**；assignee（已废弃） | 成员领取自己的就绪任务，返回 `attempt_id`；不派活 |
| `agent_teams_update_task` | `:1750` | **成员** | **task_id**；attempt_id / status(in_progress\|completed\|failed\|cancelled) / output / verdict / findings / acceptanceResults / commandsRun / changedPaths / evidence_note | 上报；stale attempt 拒绝；终态不可变，只可追加证据 |
| `agent_teams_amend_task` | `:1977` | 队长 | **task_id** + **reason**；objective/acceptance/verify/inScope/outOfScope | 队长专属合约修订；记 `revisions` 账；复审通过后冻结 |
| `agent_teams_send_message` | `:2057` | **成员** | **to** + **content**；from / source_task_id / source_attempt_id | 队内直达消息；返回 `delivered: live\|wake\|mailbox\|duplicate` |
| `agent_teams_status` | `:2186` | **成员** | （无） | 团队快照；队长看所有信箱，成员只看自己的 |
| `agent_teams_resume` | `:2333` | 队长 | **reason** | 显式恢复 halted 团队；不重建已取消任务 |
| `agent_teams_delete` | `:2386` | 队长 | （无） | 中断成员 + 归档（移到 `archive/`），不物理删除 |

补充：除 14 个工具外，插件还注册了 **1 个系统提示词 section**（`agent-teams:usage`，order 默认 117，`lib/capabilities.js:96-101`）和 **1 个 slash 命令** `/agent-teams`（+ 每个 profile 一个 `/agent-teams-<name>`，`lib/command.js:73-118`），以及一条 `agent/pre-step` 手势边界（`lib/command.js:119-147`）。
