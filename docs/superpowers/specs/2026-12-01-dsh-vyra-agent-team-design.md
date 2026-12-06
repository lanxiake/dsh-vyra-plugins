# dsh-vyra-agent-team — 设计规格

> 状态：待审阅
> 日期：2026-12-01
> 作者：lead（AI agent）
> 调硇依据：`docs/research/2026-12-01-ds-bot-architecture.md`、`docs/research/2026-12-01-agent-teams-architecture.md`、`docs/research/2026-12-01-agent-manager-and-preset-paths.md`
>
> **证据分级约定**（取自 web-clone 技能，全文遵守）：
> `[S]` = SOURCE，有文件:行号的硬证据；`[P]` = PARTIAL，是下一步的把手但还没定论；`[G]` = GUESS，没有直接证据的重建，**动手前必须先升级到 S**。未标记者按 `[G]` 处理。

---

## 0. 一页速览

**做什么**：一个新插件 `dsh-vyra-agent-team`，把一组**常驻的 root Session Agent** 组织成团队——可视化看到它们的关系与运行状态、像群聊一样下指令、模型可以动态派活给多个 Agent 并行工作。

**不做什么**：不改 `ds-bot`、不改 `vyra-agent-manager`、不改 `dsh-agent-teams`；不冒充 DS Bot 的 Bot；不抢任何 `@local/*` 包名。

**技术路线的三条硬依据**：

1. **成员用 root Session，不用 subagent**。`[S]` AgentTeams 报告 §2.3：subagent 成员"投递必须由精确活着的 root 发起"（宿主 `manager.ts:695-709`）、"冷恢复要沿创建祖先链逐跳验证"（`manager.ts:588-621`）、"同一棵树最多 8 个驻留激活"（`index.ts:188-193`）。这三条决定了 subagent **永远不能当独立后台服务**。
2. **Agent 间投递绝不走 `sessionController.prompt`**。`[S]` ds-bot `dsh-adapter.js:365-368`：DS Bot 在 rc.5 上"never wraps or patches `sessionController.prompt`"，Bot 间一律走 `agent.followup` / `agent.steer` / `agent.appendNote`。`prompt` 只用于用户发言。
3. **委派 = 父结束轮次，不挂起等待**。`[S]` ds-bot 给模型的回执原话：`"do not wait or poll"`、`"end your turn"`。`[S]` 本架构里没有任何进程内 promise 跨 turn 等待，重启后状态全在库里。

> **本规格 `[S]` 级引用的边界**：它们证明的是**被引用的那段代码是这么做的**，不是"在 0.2.2-rc.5 上照抄就能跑通"。凡属于"rc.5 上能不能用"的断言，一律在 §11.1 用 T-1 ~ T-6 实测；**没有实测过的，全文按 `[P]` / `[G]` 处理**。

**已确认的产品决策**（用户 2026-12-01）：

| # | 决策 | 结论 |
|---|---|---|
| D1 | Agent 人格改在哪生效 | 对**下一次创建会话**生效；进行中的会话下一条消息生效 |
| D2 | MVP 群聊回复规则 | 只做 **admin-first**（Lead 先答，其余成员被 `@` 才说话） |
| D3 | 插件归属 | 放本仓库 `plugins/dsh-vyra-agent-team/`，自己发版 |
| D4 | 分期 | 实现分期，**设计与计划必须完整** |
| D5 | 参考来源 | 允许克隆技能辅助拆解；额外参考本仓库 `dsh-agent-teams` |
| D6 | 交互节奏 | **Lead 派完活结束轮次**，worker 跑完自动叫醒它（不阻塞等待） |
| D7 | 暂存计划审批 | **MVP 就要** staging + 人工批准（落点在 P1，见 Q5） |

---

## 1. 目标与非目标

### 1.1 目标（按优先级）

1. **看得见**：一张关系图，每个 Agent 一个节点，节点上有头像、角色、**活体状态灯**（工作中/空闲/等待依赖/有失败/已交付/待派工）、当前任务。
2. **叫得动**：在团队群会话里用 `@Name` 直接指挥某个 Agent；不用先想"该派给谁"。
3. **派得开**：Lead 可以一次派活给多个 Agent 并行做，结果自动回传。
4. **不翻车**：计划先落到可审阅的草案，人点"确认并启动"才真的开跑。
5. **重启不丢**：进程重启后，正在跑的工作能被判明"到底进没进模型"，而不是盲目重放或悄悄丢弃。

### 1.2 非目标（明确不做，避免范围蔓延）

| 不做 | 理由 |
|---|---|
| 多层级组织（成员带小队） | 推迟到 P3；`[S]` ds-bot 的循环检测分 Bot 级 + work 级两层（`handoffs.js:442-450`、`room-message.js:118-139`），多层级会把活锁风险放大 |
| 自建长对话分段（ds-bot 的 `parts.js`） | `[S]` ds-bot 报告 §10-B 明确列为"不要照抄"：2950 行只为解决会话续命，MVP 用 DSH 自带 compaction |
| 群聊 everyone 模式 | 用户决策 D2；`everyone` 需要 `ordered` 与并行混用的微妙插入顺序（`[S]` ds-bot 报告 §6 坑） |
| 质量门（requirements/review/repair 循环） | `[S]` AgentTeams `quality-gates.js` 85KB，MVP 用不到 |
| 从 agent-manager 派生 Agent | 推迟；只在 P3 做只读导入（`[S]` agent-manager 报告 §1：它的目录是自管事实源，外部写入会被下次 save 覆盖） |
| 导出成 DSH 原生预设（让 Agent 出现在"新建会话"列表） | 推迟到 P3，按需再走 bundle 路径 |
| 移动端 / IM 桥接 | 不做 |
| 多进程并发写同一团队 | 单写者 + 只读降级（同 ds-bot），显式产品限制 |

---

## 2. 架构

### 2.1 分层

```
┌─────────────────────────────────────────────────────────────┐
│  client（浏览器）                                             │
│  sidebar.panellist 图标 + main 面板 + shell.overlay 活动面板   │
│           │ 1Hz 拉取 + ETag 304 + stillPublished 守卫          │
├───────────┼─────────────────────────────────────────────────┤
│  web-routes   POST /api/agent-team/<op>（自包鉴权）            │
│           │   GET  /api/agent-team/snapshot（ETag）            │
├───────────┼─────────────────────────────────────────────────┤
│  snapshot（服务端组装：磁盘真相 + 活体补丁）                    │
├─────────────────────────────────────────────────────────────┤
│  scheduler（事件驱动单一泵 + 单成员串行队列）                   │
│     claimReady → 落盘 working → deliver → 成功 ack / 失败回滚  │
├─────────────────────────────────────────────────────────────┤
│  delivery（两条车道）                                          │
│     followup（下一 turn 唤醒） │ steer（插入当前步）            │
├─────────────────────────────────────────────────────────────┤
│  members（root Session 生命周期）                              │
│     create → 挂人格/工具面 → adopt → wake                      │
├─────────────────────────────────────────────────────────────┤
│  state（磁盘即真相）                                           │
│     teams/<teamId>.json │ work.sqlite │ events.jsonl          │
└─────────────────────────────────────────────────────────────┘
```

### 2.2 为什么这么分层

| 层 | 唯一职责 | 约束来源 |
|---|---|---|
| `state` | 存"团队是什么样"和"谁欠谁什么" | `[S]` ds-bot 报告 §2：小而热（json）、结构化并发（sqlite）、只追加（jsonl）三档分开 |
| `members` | 一个 Agent 的载体生命周期 | `[S]` ds-bot §1：身份稳定、会话载体可漂移 |
| `delivery` | 一条消息进某个会话的**唯一入口** | `[S]` ds-bot §3：多个 API 多套语义，不能混用 |
| `scheduler` | 决定"现在该给谁派什么" | `[S]` AgentTeams §5：事件驱动、零轮询、单成员串行 |
| `snapshot` | 把状态翻译成 UI 能直接渲染的事实 | `[S]` AgentTeams §6.4：服务端组装，不让模型偷懒骗人 |
| `web-routes` | 客户端取数与写操作的唯一通道 | `[S]` AgentTeams §6.1：原始路由**不继承** Connection 鉴权栅栏 |

**层与层之间不互相 import**：都通过一个共享的 `rt` 对象在运行期调用（`[S]` ds-bot `index.js:95,105-124` 的模块装配模式）。这样每个模块可以独立单测。

### 2.3 依赖的宿主服务

```js
// 顶层 inject（硬依赖，缺失即拒载）
export const inject = ['tools', 'systemPrompt', 'sessions', 'sessionController', 'workspaceRegistry']
```

**刻意不进 `inject` 的可选服务**（`[S]` AgentTeams §7.6 + expert-orchestrator CHANGELOG:334 T10：cordis 的 `inject` 是硬依赖，缺任一项整个插件拒载）：

```js
ctx.get('agents')           // 可选：活体状态与 handle（缺失时 activity 一律 'unknown'）
ctx.get('agentPresets')     // 可选：P3 的「导出为原生预设」
ctx.get('connection')       // 鉴权栅栏，可能不存在
ctx.get('pluginManager')    // 可选：P3 导出 bundle
```

**`webServer` 必须走内层 inject**：

```js
ctx.inject(['webServer'], owner => owner.effect(() => owner.webServer.register({...})))
```

> `[S]` agent-manager `index.js:71-75` 的教训：`webServer` 在自己的 init 阶段才绑端口，插件可能先 apply。直接 `ctx.get('webServer')` 拿到 `undefined` 就**永久丢端点**。

---

## 3. 数据模型

### 3.1 存储布局

```
$DSH_HOME/agent-team/
├── teams/<teamId>.json      # 团队名册（小而热，全量重写可接受）
├── work.sqlite              # work / call / wait / inbox（结构化并发）
├── events/<teamId>.jsonl    # 对话账本（append-only，每书一文件）
├── archive/                 # 归档团队（rename 进来，不物理删除）
└── state.lock               # 单写者锁
```

`[S]` ds-bot §2 明确警告"`state.json` 全量重写"是反模式：它为此不得不外置长文本、截断 exchanges、给 ledger 加 32MB 上限。**我们从第一天就分三档**。

### 3.2 `teams/<teamId>.json`

```jsonc
{
  "schemaVersion": 1,
  "id": "t_7f3a",                    // 不含 ':' 与路径分隔符
  "name": "重构前端",
  "createdAt": 1733011200000,
  "workspaceId": "ws_x",
  "leadId": "a_lead",
  "mode": "admin",                   // 群聊模式；MVP 只有 admin
  "phase": "staged" | "running" | "halted",
  "planReview": null | "awaiting_review" | "awaiting_feedback",
  "agents": {
    "a_lead": {
      "id": "a_lead",
      "name": "Lead",
      "role": "队长",
      "isLead": true,
      "persona": "你是这个团队的队长……",
      "model": { "provider": "deepseek", "model": "deepseek-chat" },
      "reasoningEffort": "medium",
      "capabilities": ["files", "shell", "web", "skills"],
      "denyTools": ["plugin_manager"],
      "skills": ["agent-builder"],
      "status": "idle" | "working" | "removed",
      "stopping": false,
      "spawnError": null,
      "sessionId": "s_x" | null,     // 当前主会话；null = 尚未物化
      "segments": [],
      "runtimeSetup": null | { "personaHash": "...", "capabilityIds": ["files"] },
      "createdAt": 1733011200000
    }
  },
  "tasks": {
    "k_1": {
      "id": "k_1",
      "parentTaskId": null,
      "dispatchedBy": "a_1",
      "subject": "把 auth 模块拆出来",
      "description": "……",
      "status": "pending" | "claimed" | "in_progress" | "completed" | "failed" | "cancelled",
      "assignee": "a_3",
      "dependencies": ["k_2"],
      "attempt": 3,
      "attemptId": "att_x",
      "handoffId": null,
      "reassigning": false,
      "result": null | { "text": "...", "completedAt": 1733011300000 },
      "failure": null | { "code": "...", "message": "..." },
      "createdAt": 1733011200000,
      "updatedAt": 1733011300000
    }
  },
  "halted": false,
  "haltReason": null
}
```

**关键设计**（`[S]` AgentTeams §4.3/§4.4）：

- `attempt` 是**代数**，每次转派/重试 +1，老代数全部作废。
- `attemptId` 是**过期即失效的令牌**，上报必须携带；不携带或携带旧的 → 拒绝。
- `reassigning === true` 时不派单（正在静默旧 owner）。
- 迟到的错误**不许改写任何人**：`[S]` `members.js:145-168` 的三条件与在一起才判 `ignored`。

### 3.3 `work.sqlite`

```sql
CREATE TABLE work (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  parent_work_id TEXT,
  kind TEXT NOT NULL,           -- 'delegation' | 'group_post' | 'foreground'
  status TEXT NOT NULL,         -- 见 §6.3
  from_agent TEXT NOT NULL,     -- 'user' 或 agentId
  to_agent TEXT NOT NULL,
  priority INTEGER NOT NULL,    -- 0 = interactive, 1 = background
  delivery_key TEXT,
  active_turn INTEGER,
  summary TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE call (
  work_id TEXT PRIMARY KEY,
  parent_work_id TEXT,
  caller_agent TEXT NOT NULL,
  callee_agent TEXT NOT NULL,
  status TEXT NOT NULL,         -- 'open' | 'closed' | 'stopped'
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);

CREATE TABLE wait (
  work_id TEXT NOT NULL,
  kind TEXT NOT NULL,           -- 'call' | 'approval' | 'job'
  ref TEXT,
  required INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,         -- 'open' | 'satisfied' | 'cancelled'
  created_at INTEGER NOT NULL
);

CREATE TABLE inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id TEXT NOT NULL,
  kind TEXT NOT NULL,           -- 'request' | 'reply' | 'note' | 'control'
  payload TEXT NOT NULL,
  claimed_at INTEGER,           -- 投递租约（60s）
  delivered_at INTEGER,         -- 投递成功才写
  acked_at INTEGER,             -- DSH 的 user/message 事件确认
  created_at INTEGER NOT NULL
);
```

### 3.4 `events/<teamId>.jsonl`

每行一条事件，**只 append，永不改旧行**：

```jsonc
{ "t": 1733011200000, "kind": "user",     "by": "user",  "text": "把登录重构了" }
{ "t": 1733011205000, "kind": "dispatch", "work": "w_1", "from": "a_lead", "to": "a_3", "text": "..." }
{ "t": 1733011300000, "kind": "settle",   "work": "w_1", "outcome": "done", "ref": "#W1" }
{ "t": 1733011301000, "kind": "reply",    "work": "w_1", "by": "a_3", "text": "..." }
{ "t": 1733011400000, "kind": "group",    "by": "a_5", "text": "..." }
{ "t": 1733011400000, "kind": "pass",     "by": "a_5" }
{ "t": 1733011500000, "kind": "control",  "what": "approved" | "halted" | "resumed" }
```

`[S]` ds-bot `ledger.js` 的三条纪律：每书一个写队列串行化；写失败回滚内存记录并打 `torn` 标记，下一行前置 `\n` 避免粘行；只读窗口做增量尾部读取（比较 size，只读新增字节）。

### 3.5 能力目录（capability）

**用"能力 id → 工具集"的映射**，不让用户直接写 YAML 行。`[S]` agent-manager `core.js:25-123` 的 `capabilityDefs` 证明这套可行，但它用**手写 YAML 解析器**去猜系统预设的能力（`[S]` agent-manager 报告 §6 不足 #1）。我们的做法不同：**我们是 `agents.create` 的调用方，握着 `agentCtx`**，所以目录在自己创建会话时直接生效，不需要解析任何东西，也不需要猜。

| 能力 id | 提供的工具 |
|---|---|
| `files` | read / write / edit / glob / grep |
| `shell` | pwsh（Windows）/ bash（其他） |
| `jobs` | job_list / job_output / job_kill |
| `web` | web_search / web_fetch |
| `skills` | skill（指向团队技能目录） |
| `todo` | todo_write |

**"删行"而非"deny"**（`[S]` studymate `preset/qa/agent.cordis.yml:15-16`："删行才是配置层的保证，不是提示词祈祷"；`[S]` expert-orchestrator `summon-preset.js:16-21`："组合级省略比 restrict deny 更强"）：**MVP = 在 agentCtx 上按目录注册（删行）+ 对全局工具 `restrict({deny})` 兜底**——`[S]` ds-bot `tools.js:1836-1946` `shareBotTools` 的两层做法。

> ⚠️ `[S]` ds-bot 报告 §8 的坑：`restrict()` **只作用于继承来的全局工具**，名字在自己 scope 里的会整批失败 → 必须逐名重试。

---

## 4. Agent 的运行时表示

### 4.1 身份与载体分离

`[S]` ds-bot §1：`bot.id` 是第一条 Session 的 id 且永不改变，`bot.sessionId` 是"现在说话的那条"。

**我们做得更干净**：`agent.id` 是独立生成的 `a_<8hex>`，**从一开始就与会话 id 解耦**。`[S]` ds-bot 把 `bot.id` 绑到首个 Session 后，所有"引用一个 Bot"的地方都必须用 `bot.id` 而不是 `sessionId`，带来持续的心智负担；我们不需要为兼容历史这么做。

```
agent.id (稳定) ──┬─> sessionId    (当前主会话，可漂移)
                  ├─> segments[]   (历史，MVP 不产生)
                  └─> runtimeSetup (挂在这个会话上的东西)
```

### 4.2 物化（materialize）：从定义到活会话

```
materialize(agent):
  1. 若已物化且会话仍活 → 复用（并核对该会话的 runtimeSetup 是否与当前定义一致）
  2. 否则：
     a. 解析 workspaceId（团队工作区）
     b. agents.create({ meta: { cwd }, agentOptions, setup })
     c. 在 setup(agentCtx) 里：
        - systemPrompt.section({ name: 'agent-team:identity', order: 10100, text: () => persona })
        - 按 §3.5 的能力目录逐项注册工具
        - tools.restrict({ deny: 全局不该给它的工具 })
     d. 写回 agent.sessionId 与 runtimeSetup
```

**为什么用 `agents.create` 而不是 `sessionController.create`**：

| 方式 | 拿到 `agentCtx` | 能挂人格/工具面 |
|---|---|---|
| `sessionController.create()` `[S]` ds-bot `roster.js:341` | ❌ 只返回 sessionId | ❌ 只能靠 `agentPreset` |
| `agents.create({ setup })` `[S]` `plugins/vyra-xianyu-delivery/lib/agent.js` + `plugins/vyra-wechat-local/lib/live/agent.js` | ✅ `setup(agentCtx)` 同步回调 | ✅ 直接 `systemPrompt.section()` + `tools.register()` |

**这条决定了整个方案不需要"运行时注册预设"**——上一轮我担心的"注册后 UI 列不列得出来"那个未证实的问题，在这里直接消失了。人格是挂在**这条会话的 ctx** 上的。

### 4.3 人格与工具变更的生效时机（决策 D1）

| 变更 | 生效时机 |
|---|---|
| `persona` | **新建的会话**立即生效；已有会话 → 下一次物化时生效 |
| `capabilities` / `denyTools` | 同上 |
| `model` / `reasoningEffort` | 同上（`agentOptions` 是创建参数） |
| `name` / `role` | 立即（纯展示字段） |

**`runtimeSetup` 的作用**：记录"这个会话是用哪份定义物化的"。派活时若发现定义已变（`personaHash` 或 `capabilityIds` 不一致），**不复用**，而是新建一条会话，并在旧会话上留一条 note 说明"已按新定义重启"。`[S]` AgentTeams `members.js:590-592` 的双重校验防的是"成员按 A 模型建、重启后按 B 模型跑"，同一个问题的同一个解法。

### 4.4 会话是 root，不是 subagent

| | root Session（我们的选择） | subagent（AgentTeams 的选择） |
|---|---|---|
| 能否被用户单独打开 | ✅ 直接进 | ❌ 必须以父会话的 continuable 子代理身份打开 `[S]` §2.2 |
| Lead 不在时能否工作 | ✅ 能 | ❌ "没人能投递" `[S]` §2.3 |
| 数量上限 | 无硬上限 | 8 `[S]` 宿主 `index.ts:188-193` |
| 能否重启恢复 | ✅ 独立恢复 | ❌ 要沿祖先链逐跳验证 `[S]` |
| 上下文连续性 | ✅ 自己累积 | ✅ 也累积 |
| 成本 | 每条会话都占内存 | 更轻 |

### 4.5 会话的所有权

**MVP 的决定**：`agents.create` 返回的 handle 由 `members` 层存在内存 `Map<agentId, handle>`；`sessionId` 落盘。

- 宿主的 `agents.list()` 能看到这条会话（它是真的 root Agent）。
- `ctx.get('agents').get(sessionId)` 用于**活体状态**读取。
- **不调用 `agent.dispose()`**——交给宿主的生命周期管理。插件卸载时只清内存 Map 与 `ctx.effect` 注册的监听，**不 dispose 会话**。

**未证实** `[P]`：`agents.create` 返回的 handle 与别处 `agents.get(sessionId)` 拿到的**是不是同一实例**。若不同实例，`runtimeSetup` 校验与 `activity` 读取一律以 `agents.get` 为准。**验证落点：T-2 的扩展用例。**

---

## 5. 投递层

### 5.1 两条车道

`[S]` ds-bot §3 的三车道，我们用其中两条（MVP 不做静默 note 的单独通路，见 §5.2）：

| API | DSH 语义 | 我们用它做什么 |
|---|---|---|
| `agent.followup(msg, { idempotencyKey })` | 进 `nextTurn` 队列，当前 turn 结束后开新 turn | **默认派活 / 结果回传 / 群消息 / 叫醒** |
| `agent.steer(msg, { idempotencyKey })` | 进 `nextStep` 队列，下一个模型步就插入 | **用户插话**（群里说"停一下改方向"）|

`[S]` rc.5 上 `agent.followup` / `agent.steer` 是 **Agent 实例的方法**，不是 `subagents` 服务的（`[S]` AgentTeams 报告 §3.5 实测："`runtime.followup` ❌ —— 那是 Agent 的方法"）。

### 5.2 我们和 ds-bot 的差异

`[S]` AgentTeams §9.4 指出 rc.5 上的缺口：**subagent 没有"排队到下一 turn"的公开 API，只有 `sendMessage`（等价 steer）**。

但**我们用 root Agent，不是 subagent**，所以 `agent.followup` 直接可用——这是选 root 路线带来的额外收益之一。

**仍未证实** `[P]`：`agent.followup` 在 rc.5 的 Agent handle 上确实存在（`[S]` ds-bot `delivery.js:385-386` 在用），但其**幂等键语义**（重复投递是否真去重）未单独验证。**验证方式见 §11.1 的 T-1**，必须在 P0 完成前跑通。

### 5.3 幂等与投递状态

`[S]` ds-bot §3 的核心洞察：**"入库"与"入模"是两件事，中间隔着 DSH 的 commit**。

```
投递：
  inbox.claimed_at = now()          ← 租约，防崩溃丢信（60s）
  deliver(agent, msg, idempotencyKey)
  inbox.delivered_at = now()        ← 投递 API 返回成功
  work.delivery_key = key

入模确认（异步）：
  监听 session/event → user/message
  若 source.idempotencyKey === key → inbox.acked_at = now()
```

**重启对账**（`[S]` ds-bot `resume.js:273-343`）：

1. `acked_at` 非空 → 模型看到了 → `adopt_live`
2. `delivered_at` 有、`acked_at` 无 → 查 DSH 投递状态（若有该能力）；查不到则 `requeue`
3. `claimed_at` 有、`delivered_at` 无 → 上次投递中断 → `requeue`

> `[G]` "查 DSH 投递状态"这一步在 rc.5 上有没有公开 API **未证实**。**降级方案**：没有就一律按"`delivered_at` 有、`acked_at` 无"判 `needs_verification`——`[S]` ds-bot §5 的 fail-closed 原则："宁可停在 needs_verification 等用户看，也别重跑（重跑 = 重复副作用）"。

---

## 6. 状态机

### 6.1 Agent 状态

```js
'idle' | 'working' | 'removed'
```

**旁路布尔**（`[S]` AgentTeams §4.2）：`stopping`（正在 drain，不再接新活）、`spawnError`（上次物化失败原因）。

**"可用"判定**（`[S]` AgentTeams `scheduler.js:108-113`）：

```js
agent.stopping !== true && (live === undefined || live.status === 'idle')
```

注意 `live === undefined` **也算可用**——"冷进程里没有驻留 Agent 的成员仍可被派单"，因为派单本身就是冷恢复。

### 6.2 任务（task）状态

```
pending     → claimed | cancelled
claimed     → in_progress | failed | cancelled
in_progress → completed | failed | cancelled
completed / failed / cancelled  → []      (终态)
```

`[S]` AgentTeams `state.js:115-136`。**`claimed` 不能直达 `completed`**（必须经 `in_progress`），这条要写进 Lead 的协议。

**派生视觉状态**（不入库，只给 UI，`[S]` `state.js:1209-1226`）：

```js
completed→'completed' | failed→'failed' | cancelled→'cancelled'
in_progress→'running' | claimed→'claimed'
pending → 任一依赖未 completed ? 'blocked' : 'open'
```

### 6.3 work 状态（调度层的账）

```
queued   → running | stopped
running  → waiting | done | failed | stopped
waiting  → running | done | failed | stopped
```

**`running` → `waiting` 的条件**（`[S]` ds-bot `dsh-adapter.js:1323-1335`）：turn 结束但**仍有** open required wait / 跑着的 job / 审批 / 子 work。这是"父结束轮次"成立的另一半：结束轮次时若还有没回来的东西，记 `waiting`，等最后一个回来时整包结算。

**MVP 做单层，但数据模型按可嵌套设计**：

- `task.parentTaskId` 字段 MVP 就留（值为 `null`）。
- **P0 的循环检测需要第二条边 `task.dispatchedBy`**（派活人的 agent id，P0 起就有值）。只留 `parentTaskId` 是不够的：P0 它是恒 `null` 的，光靠它连"Lead→Alice→Lead"都检不出来——而 AgentTeams 的 `wouldCycle` 恰好能检，正是因为它同时走 `parentTaskId` 和请求的发送方。两条边各自必要，`wouldCycle` 两条都走。

- `call` 表天生支持多级（`parent_work_id` 链）。
- **循环检测从 P0 就做**：派活前沿 `parent_work_id` 向上走，若目标 agent 已在链上 → 拒绝并告知模型。`[S]` ds-bot 报告 §4："循环检测有两层（`upstreamOf`、`detectWaitCycle`）。**缺一个就会出现 A→B→A 的活锁**。"

---

## 7. 调度器

### 7.1 事件驱动，零轮询

`[S]` AgentTeams §5.5："**没有定时器、没有轮询**。整个调度是纯事件驱动的，这是它能'空闲成员不烧 token'的原因。"

| 触发 | 说明 |
|---|---|
| `agent/status` 变 `idle` `[S]` 宿主 `runtime-types.ts:311` | 某个 Agent 跑完了，看有没有活给它 |
| 工具调用完成（派活/改任务/重派） | 图刚变 |
| 投递失败回滚后 | 不立刻重试，等下一次 status |
| 重启对账完成 | 一次性补派 |

### 7.2 单成员串行队列

`[S]` AgentTeams `scheduler.js:190-205` 的 15 行 keyed promise 队列，**直接抄**：

```js
const queues = new Map()   // key -> 队尾 promise
function serializeMember(key, fn) {
  const prev = queues.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)                 // 前一个失败也继续
  const tail = next.catch(() => {})              // 只保留一个 tail 引用
  queues.set(key, tail)
  tail.finally(() => { if (queues.get(key) === tail) queues.delete(key) })
  return next
}
```

**一次 status 边、一次 kick 循环、一次图变更补派——全部走同一个队列，同一成员的事务永不并发。**

### 7.3 派单事务

```js
async function dispatchTo(teamId, agentId) {
  return serializeMember(`${teamId}\u0000${agentId}`, async () => {
    // ① 锁外快照判一次
    if (!isAvailable(readTeam(teamId).agents[agentId])) return

    // ② 锁内：只做「读-判-落盘 claimed」，不 await 任何 IO 之外的事
    const ticket = await withTeamLock(teamId, () => {
      const fresh = readTeam(teamId)
      const cur = fresh.agents[agentId]
      if (!isAvailable(cur)) return null                  // 排队期间状态已变
      if (ownedOpenTask(fresh, agentId)) return null      // 已有开放任务 → 不领新
      const task = pickTask(fresh, agentId)               // 指定给我 → 无主的第一个
      if (!task) return null
      task.status = 'claimed'
      task.attempt += 1
      task.attemptId = newAttemptId()
      cur.status = 'working'
      writeTeam(fresh)
      return { taskId: task.id, attemptId: task.attemptId, attempt: task.attempt }
    })
    if (ticket === null) return

    // ③ 出锁：物化（可能几百毫秒）
    try {
      const agent = await materialize(teamId, agentId)
      // ④ 出锁：投递
      await deliver(agent, taskMessage(ticket), { key: ticket.attemptId })
      await markDelivered(ticket.attemptId)
    } catch (error) {
      // ⑤ 重新加锁，按令牌回滚（别人抢先改了就不回滚）
      await withTeamLock(teamId, () => {
        const again = readTeam(teamId)
        const t = again.tasks[ticket.taskId]
        if (!t || t.attemptId !== ticket.attemptId) return   // ★ 关键
        t.status = 'pending'
        t.attempt -= 1
        t.attemptId = null
        again.agents[agentId].status = 'idle'
        again.agents[agentId].spawnError = String(error?.message ?? error)
        writeTeam(again)
      })
    }
  })
}
```

`[S]` 各步对应 AgentTeams `scheduler.js:231-241` / `:264-266` / `:267` / `:118-124` / `:311-312` / `:362-393`。

**两处必须自己补的缺口**：

1. **物化失败要写 `spawnError`**，否则 UI 只显示"待派工"，看不出是失败了。
2. **`withTeamLock` 内不能 `await` 投递**。投递可能几百毫秒，锁住整团队会阻塞所有 status 边。上面已按"锁内只落盘、锁外再投递、失败重加锁回滚"组织。`[S]` AgentTeams 正是如此（写盘在锁内，投递在锁外，回滚重新加锁）。

### 7.4 停驻记号（parkedAttempts）

`[S]` AgentTeams `scheduler.js:182-188`：

> "本进程看到过 idle 边 ⇒ 该成员当时的开放 attempt 被**停驻**。宿主可能会 dispose 掉 AgentHandle，所以**注册表里查不到 ≠ owner 丢了**。这个记号是 sticky 的；只有**本进程从未观察到结算**的持久 attempt 才有资格做一次冷恢复。"

```js
const parkedAttempts = new Map()   // `${agentId}\0${attemptId}` -> true（sticky，永不清）

// 收到 idle 边时
const owned = openTaskOf(team, agentId)
if (owned?.attemptId) parkedAttempts.set(`${agentId}\0${owned.attemptId}`, true)

// 派单时
const parked = owned !== undefined && owned.attemptId !== undefined
  && parkedAttempts.has(`${agentId}\0${owned.attemptId}`)
const task = parked ? undefined                     // 停驻中 —— 不派任何新活
           : owned !== undefined ? owned            // 基线没见过 ⇒ 孤儿，冷恢复一次
           : pickTask(team, agentId)
```

**记号是 `(agentId, attemptId)` 二元组，不是 `agentId → attemptId` 单值**。`[G]` 单值会让"同一个成员第二次、第三次闲置"互相覆盖，把新孤儿误判成停驻。这是对 AgentTeams 原始实现的形状修正（`scheduler.js:182-188` 只用 `agentId` 作 key）。**升级到 `[S]` 的方式：P0 写一个"成员两轮闲置"的用例钉死。**

### 7.5 信箱租约

`[S]` AgentTeams `state.js:443-516`，`MAILBOX_DELIVERY_LEASE_MS = 60_000`：

```
readPending   → delivered_at IS NULL AND (claimed_at IS NULL OR claimed_at + 60s < now)
claim         → claimed_at = now()
markDelivered → delivered_at = now()      (投递成功后)
release       → claimed_at = NULL         (失败，下次可重投)
```

**防"投递中进程崩溃导致永久丢信"的标准解法。**

#### 两处与宿主的**有意**差异（Task 6 评审裁定）

1. **边界是半开区间 `[claimed_at, claimed_at + 60s)`**，即满 60s 的那一毫秒仍在租约内，
   过了一毫秒才可重投。宿主 `[S]` `state.js:448` 用的是 `>=`（满 60s 即可重投）。
   我们选 `<` 的理由：**租约是一个时间区间，半开区间的右端不属于区间本身**，于是
   「到期」是一个明确的点。无论取哪个，测试与本节措辞必须一致 —— 否则读代码的人会
   以为我们在实现宿主语义。
2. **门槛写成 `claimed_at + 60s < now`，而不是 `claimed_at < now - 60s`**。两者在时钟
   单调时**完全等价**（同减 60s），区别只在于**时钟回拨**：前者把到期时刻钉在这一行
   自己的 `claimed_at` 上，回拨不会移动它；后者的门槛是一个外部算出来的数，若 `now`
   曾被回拨到 `claimed_at` 之前再追回来，门槛会落在更靠前的位置，等于**延长租约**，
   最坏情况让信被永久扣住。这条让正确性不依赖「系统时钟单调」这个我们控制不了的前提。

#### `pendingInbox` 与 `claimReady` 用的是**不同**的判据

| 方法 | 判据 | 为什么 |
|---|---|---|
| `pendingInbox(workId)` | `delivered_at IS NULL` + 租约已过期 | 决定「这封信现在能不能投」 |
| `claimReady` 的候选 | 只要求 `delivered_at IS NULL` 的**存在**，**不看租约** | 决定「这条 work 有没有信可投」 |

**`claimReady` 必须要求「有未投递的信」**（Task 6 评审 Critical）：领到一条没有信可投的
work，投递层无话可说 → 成员永不唤醒 → 而同一 agent 的其它 work 又被「同 agent 已有
running」挡住 → **整条链卡死，且没有任何报错**。

而它**不看租约**是因为两者的语义不同：一封被别的连接短暂领走、稍后会释放的信仍然是
「有信」。若这里也叠加租约条件，投递层刚 `claimInbox` 完的那一瞬间这条 work 就会被误判成
「没信」而被跳过 —— 那才是真正会丢派单的写法。

---

## 8. 群聊

### 8.1 两种会话，分开

| 会话 | 用途 |
|---|---|
| **团队群会话** | 你在这里下指令、看成员发言。一条独立 root Session，**不挂任何 Agent 人格** |
| **每个 Agent 的主会话** | 它自己的工作台（§4.2 物化） |

`[S]` ds-bot 用"群 relay Session"做同样的事：`prompt.js:100-106` 给 relay 的硬编码指令是"你只是转发者，不是参与者"。

**我们的差异**：不搞"假 Agent 的 relay 会话"，而是**真实的群会话 + 服务端判定**。理由：relay 会话要跑一轮模型（浪费 token）；"谁该答"本来就是纯函数（`[S]` ds-bot `room-message.js:83-111`），不需要模型来做。**群会话本身不挂模型**（见 Q4）。

### 8.2 admin-first 判定（决策 D2）

```js
function whoAnswers(team, userAtMentions) {
  if (userAtMentions.length > 0) return userAtMentions   // 用户 @ 了谁就是谁
  return [team.leadId]                                   // 否则只有 Lead
}
```

`[S]` ds-bot `room-message.js:86-91`。

### 8.3 @ 提及解析

`[S]` ds-bot `src/shared/mentions.js` 的六条边界，**直接抄**：

| 规则 | 为什么 |
|---|---|
| 跳过代码块、行内代码、Markdown 链接 | 否则示例里的 `@foo` 也会触发 |
| 名称按长度降序匹配 | 否则 `A` 会吞掉 `Alice` |
| `@Name` 后不能紧跟字母数字 | 否则 `@Alice2` 命中 `Alice` |
| `@` 前不能是字母数字 | 否则 `foo@Name`（邮箱）误触 |
| `all` / `everyone` / `所有人` / `全体` 是保留词 | 广播 |
| `user` / `you` 不能当 Agent 名 | 它们在聊天里代表用户 |

### 8.4 沉默

`[S]` ds-bot `groups.js:133` 的 `isPass` 正则。但 `[S]` ds-bot 报告 §10-B 把它列为"**不要照抄的反模式**"："用正则判断模型是不是在说废话，本质是猜。"

**我们的做法**：给群成员一个 `team_post` 工具——想说就调，不说就不调，这是**显式协议**。`[PASS]` 正则只作兜底（防模型不用工具却输出了 `[PASS]`），P2 评估是否移除。

### 8.5 零回声

`[S]` ds-bot `room-message.js:101-111`：**Agent 说的话绝不因为正文含 `@Name` 而再触发唤醒**。只有显式的派活（工具调用）或用户的 `@` 能开新的边。这条必须写进 Lead 协议，否则会死循环。

---

## 9. 工具面

### 9.1 工具清单

**Lead 可见（7 个）**：

| 工具 | 参数 | 职责 | 阶段 |
|---|---|---|---|
| `team_list` | — | 列出 Agent、它们的状态、未完成任务 | P0 |
| `team_delegate` | `to`, `goal` | 派一个任务给某个 Agent，返回 work id；**派完就结束轮次** | P0 |
| `team_status` | — | 团队快照（含活体状态） | P0 |
| `team_halt` | `reason` | 停团队（单向） | P0 |
| `team_plan` | `members[]`, `tasks[]` | 提交**暂存计划**，不 spawn、不派单 | P1 |
| `team_approve` | `confirmation` | 批准并启动；**只能在用户显式批准的后续轮次调用** | P1 |
| `team_resume` | `reason` | 恢复 halted 团队 | P2 |

**成员可见（3 个，全在 P0）**：

| 工具 | 参数 | 职责 |
|---|---|---|
| `team_update` | `task_id`, `attempt_id`, `status`, `output?` / `failure?` | 上报；stale attempt 拒绝 |
| `team_post` | `text` 或 `pass: true` | 在群里发言，或明确表示没话说 |
| `team_ask` | `to`, `question` | 问另一个 Agent（产生子 work） |

**可见性实施**（`[S]` AgentTeams `capabilities.js:84-87`）：member 的 agent ctx 上**不注册** Lead 专属工具 + `tools.restrict({ deny })` 兜底。两层。

### 9.2 `team_delegate` 的回执文案（关键）

`[S]` ds-bot `tools.js:543,546` 的语义必须照抄：

```
已把 #W12 派给 后端(Alice)。它的结果会自动回来并关闭这个 work；
  不要等待或轮询。
你把所有事情都交出去之后，结束你的轮次——每完成一个子任务都会把你带回来。
```

**为什么这段文案是核心**：它把"结束轮次"这个架构事实**教给了模型**。

### 9.3 系统提示词注入

`[S]` AgentTeams `capabilities.js:45-47`：**prefix 变更会破坏 prompt cache，所以团队生命周期不得改写系统提示词前缀**。

- 团队协议在**会话创建时**写死进 persona，之后不改。
- 团队规模变化（加人）**不**触发提示词重写，只通过 `team_list` 让模型现查。
- 判定"我是 Lead 还是成员"**只做一次**并缓存。

---

## 10. UI

### 10.1 挂载点

| slot | 组件 | 阶段 |
|---|---|---|
| `sidebar.panellist` | 团队图标（入口） | P0 |
| `main` | 团队面板（卡片网格 + 任务列表 → P1 升级为关系图） | P0 |
| `shell.overlay` | 活动面板（折叠药丸 / 停靠 / 浮动） | P1 |

`[S]` AgentTeams `client/index.js:63-69` 证明 `shell.overlay` 可行。**必抄的坑**（`[S]` §9.2c）：`shell.overlay` 挂根作用域、**不随路由重挂**，必须**按 owner session 门控**。

### 10.2 关系图（P1）

**节点 = 一个 Agent**：头像（名字首字母 + id 哈希色相，`[S]` agent-manager `core.js:417-422`）、名字/角色、状态灯、当前任务、未读信箱数。

**边 = 派活历史**：A 派过活给 B → A→B 一条边，标最近 N 条的计数。（**Q2 待定**：也可解释为组织归属。）

**布局**：Lead 居中，其余环绕。不做力导向（`[G]` 节点少时固定布局更可读）。

### 10.3 状态徽标（照抄 AgentTeams §6.4）

**Agent 徽标**（按顺序短路，先命中者胜；`[S]` `ActivityPanel.js:124-139`）：

| 徽标 | 判定 |
|---|---|
| 工作中 | `activity === 'working'`（**活体优先**） |
| 有失败 | 名下任一任务 `status === 'failed'` |
| 等待 | 名下任一任务 `state === 'blocked'` |
| 已交付 | 名下有任务且全部 `completed` |
| 待执行 | 名下有任务（未命中以上） |
| 待派工 | 名下无任务 |
| 已离队 | `status === 'removed'` |

**`agent.status`（持久，3 值）与 `agent.activity`（活体，来自 `agents.get(sessionId)?.status`）是两层，所有 UI 判定优先用 `activity`**（`[S]` §6.4 可借鉴点 #3）。

**任务徽标**：`pending` / `claimed` / `running` / `blocked` / `completed` / `failed` / `cancelled`。

**`claimed` 与 `running` 必须分开**（`[S]` AgentTeams `release-notes/v0.1.26.md:6` 专门为此发版）：`claimed` = "已派但模型还没回应"，是**派单卡住**的唯一可观测信号。

### 10.4 数据通道

**服务端组装快照**（`[S]` AgentTeams `snapshot.js:1-9`："读磁盘真相 + 补活体活动，模型没按协议更新状态也不会骗人"）：

```js
function snapshot(teamId) {
  const team = readTeam(teamId)                    // 磁盘真相
  const live = ctx.get('agents')?.list() ?? []     // 活体补丁
  return {
    team: { id: team.id, name: team.name, phase: team.phase, halted: team.halted },
    agents: Object.values(team.agents).map(a => ({
      ...a,
      activity: live.find(x => x.id === a.sessionId)?.status ?? 'unknown',   // ★ 活体覆盖
      progress: pct(tasksOf(team, a.id)),
      currentTask: firstInProgress(tasksOf(team, a.id))?.id,
      unread: unreadCount(teamId, a.id),
    })),
    tasks: Object.values(team.tasks).map(t => ({ ...t, state: visualState(team, t), depth: depthOf(team, t) })),
    messageCount: countEvents(teamId),
  }
}
```

**客户端拉取**（`[S]` AgentTeams `activity-monitor.js:170-307`）：

```
ACTIVITY_POLL_MS  = 1000     // 有团队在看
ACTIVITY_PROBE_MS = 5000     // 只探测
带 if-none-match；304 就跳过 publish
stillPublished() 守卫：只有"当前展示的快照 == 发条件请求时的快照"才应用 304
```

`[S]`："**`stillPublished()` 守卫是拉取循环里最容易被漏的一个竞态**"。

### 10.5 staging 审批（决策 D7，P1）

```
模型调用 team_plan({ members, tasks })
  → 落盘 phase='staged'（不 spawn、不派单）
  → 面板出现"计划审阅"卡片
用户操作：
  [确认并启动]   → POST /approve → 落 approvedAt → 给 Lead 一条 steer 控制消息 → 开始调度
  [返回对话修改] → planReview='awaiting_feedback' → Lead 必须先问"改什么"再改
  [放弃本次计划] → 二次确认 → 归档
```

**必抄的六条**（`[S]` AgentTeams §9.2a）：

1. `staged` 时**不创建任何子会话、不派任何任务**（三处 guard）。
2. **模型不得在规划那一轮自己批准**（协议明文 + 工具描述都写）。
3. Web 批准要让模型知道 → **steer 一条控制消息**（`[S]` `index.js:299-318`："浏览器收到 HTTP 结果，所以模型需要自己的控制消息"）。
4. **批准通知失败不回滚**（避免用户重试导致重复批准）。
5. **有未保存编辑时禁止批准**。
6. **Discard 两段确认**。

---

## 11. 分期

**每期都能单独安装使用，每期结束时插件不是半成品。**

### P0 — 能跑起来的最小闭环

**目标**：一个 Lead + N 个成员，能在群会话里 `@` 指挥，能派活并行做事，能在面板看到状态灯。

| 能力 | 范围 |
|---|---|
| 数据 | `teams/<id>.json` + `work.sqlite` + `events.jsonl` + 单写者锁 |
| Agent | `agents.create` 物化、人格挂载、能力目录、`runtimeSetup` 校验 |
| 投递 | `followup` / `steer` 两条车道 + 信箱租约 |
| 调度 | 事件驱动泵、单成员串行、派单事务、停驻记号 |
| 群聊 | 群会话 + admin-first + `@` 解析 + `team_post` 显式发言 |
| 工具 | Lead 4 个（list / delegate / status / halt）+ 成员 3 个 |
| UI | `sidebar.panellist` + `main` 面板（Agent 卡片网格 + 任务列表）+ 状态灯 |
| 交付判据 | §11.1 的 T-1~T-6 全绿 **+** §11.2 的 A-1~A-3 全绿 |

**P0 明确不做**：关系图、活动面板 overlay、staging、重启对账、多层级。

### 11.2 P0 的业务验收（T 门槛通过之后）

| # | 验收什么 | 通过判据 |
|---|---|---|
| **A-1** | 建团队 → 派活 → 成员跑完 → Lead 被叫醒 → 结果在群会话里可见 | 全链路无人工干预跑通；`events.jsonl` 里 `dispatch` / `settle` / `reply` 三条齐全 |
| **A-2** | 并发两个成员同时跑 | 两个 Agent 的 `activity` 同时为 `working`；各自 `currentTask` 不同；无重复派单 |
| **A-3** | 面板状态灯与真实状态一致 | 派活后 1s 内变"工作中"；跑完后变"已交付"；杀掉进程重启后能从磁盘恢复成"已交付" |

### P1 — 看得见关系，看得见进度

- 关系图画布（节点拖拽、点节点跳会话）
- `shell.overlay` 活动面板（折叠药丸 / 停靠 / 浮动三形态 + owner session 门控）
- **staging**：`team_plan` / `team_approve` 两个工具 + 计划审阅 UI（决策 D7）
- 任务依赖 DAG（列 = 依赖深度，无依赖自动切网格）
- 历史团队归档视图

### P2 — 重启不丢，失败可恢复

- `acked_at` 入模确认 + 重启对账（`adopt_live` / `requeue` / `needs_verification`）
- 失败分类：用户能修的阻塞（缺 key / 登录失效 / 余额）vs 自动暂停（连续错误步 / 重复调用）
- 重派 / 接管（`reassign` + attempt 令牌作废）+ `team_resume`
- 循环检测的**work 级祖先链**（P0 只有同层检测，P2 补全多级）
- 闲置会话释放（Q1）

### P3 — 组织与生态

- 多层级（成员带小队）
- 从 agent-manager 只读导入 Agent（读 `agent.json`）
- 导出为 DSH 原生预设（走 bundle 路径，按 agent-manager 报告 §7 的三条路径选型）
- 用量统计（token / 会话数 / 工具耗时）
- 质量门（可选）

---

### 11.1 P0 的验收测试（先跑通，再写业务代码）

| # | 验证什么 | 怎么验 | 不通怎么办 |
|---|---|---|---|
| **T-1** | `agent.followup` 在 rc.5 的 Agent handle 上存在，且幂等键真的去重 | `agents.create` → 同 key 连发两次 → 数 `user/message` 事件里 `source.idempotencyKey` 相同的条数：**1 条 = 去重生效；2 条 = 不去重** | 不去重 → §5.3 的对账改为"扫事件找 key"，以 `acked_at` 最早那次为准，**不依赖 API 幂等**。注意 T-1 只验"同 key 连发"，不证明"跨重启同 key 会不会重复入模"——后者由 P2 的重启对账测试覆盖 |
| **T-2** | `agents.create({ setup })` 的 `setup` 同步执行，且在**首个 request 之前** | setup 里 `systemPrompt.section()`，然后立刻发一条消息，读装配结果 | `[S]` expert-orchestrator `harness-compat.js:249`："Deliberately synchronous: awaiting here loses the first-request race"。若异步 → 人格改由首条消息携带（降级方案） |
| **T-3** | 挂上去的人格**真的生效** | **装配探针**（`[S]` ds-bot `roster.js:212-241`）：装配一次 system prompt，检查 `agent-team:identity` 段在不在 | 不在 → section 名字或 order 被覆盖，换 order |
| **T-4** | `tools.restrict({ deny })` 只影响继承来的工具 | 注册一个工具 + deny 同名 → 观察是否整批失败 | `[S]` ds-bot `tools.js:2072-2082`："逐名重试"是必要的补丁 |
| **T-5** | `agent/status` 事件在 root Agent 上会发 | 起一个会话、发消息、订阅事件 | 不发 → 调度器改由 `turn/end` 事件驱动 |
| **T-6** | 原始 HTTP 路由**必须自包鉴权** | 检查 `connection.requestRejection(req)` 可调用 | `[S]` AgentTeams `web-routes.js:92-117`："Raw WebServer routes do not inherit Connection's authentication fence" |

**T-1 ~ T-6 全部通过后，才开始写 P0 的业务代码。** 这是本规格的**硬门槛**——`[S]` web-clone 纪律："凡是 GUESS 级的实现，照抄前必须先升级到 SOURCE。"

---

## 12. 错误处理

### 12.1 失败分类（`[S]` ds-bot §5）

| 类别 | 例子 | 后果 |
|---|---|---|
| **只有用户能修** | 缺凭据 / 凭据失效 / 余额不足 / 未登录 | 该 Agent 标 `blocked`，其余排队工作立即 `failed`（不往坏掉的 Agent 灌）；进"待办"面板 |
| **自动暂停（防跑飞）** | 连续全错步、重复相同工具调用 | 中止当前 turn，标 `paused`，等用户点继续 |
| **投递失败** | 会话不可达、API 抛错 | 按令牌回滚该次派单，等下一次 status 边 |
| **会话丢失** | `session/not-found` 但磁盘上有日志 | **fail closed**：转 `needs_verification`，绝不假装没发生再跑一遍 |
| **用户修好即自愈** | 补了 key / 登录成功 | 扫所有 `blocked` 的 Agent，符合条件就解除阻塞 |

### 12.2 必须 fail-closed 的地方

1. **`runtimeSetup` 缺失** → 拒绝恢复（`[S]` AgentTeams `members.js:550-554`："宁可不恢复，也不要无工具限制地恢复"）。
2. **`attemptId` 不匹配** → 拒绝更新并告知 stale。
3. **会话读不出来** → `needs_verification` 而非重跑。
4. **能力存在但探针失败** → 拒绝（`[S]` ds-bot `roster.js:229-234`）；但**能力根本不存在**时放行（`unverified: true`）。

### 12.3 用户在面板上直接操作时，Agent 怎么知道

`[S]` ds-bot `tools.js:600-618`：用户取消时**同时给对端发一条 `role: 'cancelled'` 的说明消息**。我们照做：面板上的每个写操作，都向**被影响的 Agent 的会话**投一条 `control` 消息。

**不做"系统发言进群"**：`[G]` 这需要群会话有一个"系统角色"，而群会话刻意不挂模型（§8.1），所以系统事件只在 UI 层的"操作记录"折叠区展示，**不进入模型的对话流**。

---

## 13. 多窗口与并发

`[S]` ds-bot `home-lock.js` + `store.js` 的单写者模式：

```
启动 → 尝试抢 state.lock
  ├─ 抢到   → 正常读写
  └─ 抢不到 → readOnly() 返回一句人话原因 → 写操作被拒，读操作正常
            → 定期 refresh() 检测对方退出 → 接管
```

**写策略**：

- 临时文件 + `rename` 原子替换。
- Windows 的 `EPERM`/`EACCES`/`EBUSY` 重试（`[S]` AgentTeams `state.js:558-631`：重试 3 次 × 50ms 后直接覆写）。
- 并发 `save()` 合并为一次写（快照在实际执行时取）。
- JSON 解析失败 → **先备份成 `.broken-<ts>`**，然后只读（`[S]` ds-bot `store.js:280-300`）。

### ⚠️ Windows 上 `rename` 不是"原子替换"（实测，2026-12-01）

Task 2 实现与探针（自测脚本，非推测）确认了三条关键事实：

1. **目标文件被任何句柄打开着时，`rename` 会以 `EPERM` 失败**——读者正在读，写者就替换不了。关闭句柄后立刻成功。
2. 因此在本插件"边写边读"的真实负载下，**正常路径会频繁退到降级覆写**，而不是像 POSIX 那样永远走 `rename`。
3. **降级覆写会撕裂**：`writeFile` 就地重写会先截断，并发读者能读到半截 JSON。改 `copyFile` 只是缩小窗口，实测 40 轮仍有 17 次读到 `broken-json`。

**对后续任务的含义**：

- **Task 3（锁）与 Task 4（团队状态）不能假设"写是原子的"**。既然并发读者一定会撞上撕裂窗口，那么"读到 `broken-json`"是**正常工况**，不是异常。
- `readJsonOr` 的调用方**不得**把 `broken-json` 当成"数据损坏，备份并只读"。正确语义是：**重读 + 短暂退避**；只有连续多次重读仍是坏 JSON，才降级为只读并备份。这一条必须在 Task 4 落地，否则一次正常的并发写就会把团队锁成只读。
- 更根本的解法是**避免并发读写同一文件**：`events.jsonl` 已经用 append-only 规避；`teams/<id>.json` 应通过单写者锁（§13）+ 读方缓存短 TTL 来规避，而不是指望原子替换。

**显式产品限制**：多进程同时改同一团队不保证一致。`[S]` AgentTeams `README_ZH.md:208` 自认同一问题。

---

## 14. 测试策略

| 层 | 测什么 | 怎么测 |
|---|---|---|
| `state` | 原子写、锁、只读降级、迁移 | `node --test`，临时目录 + 假时钟 |
| `scheduler` | 派单事务、串行队列、停驻记号、令牌回滚 | 纯函数 + 假 store；**重点测"并发两个 status 边不会双派"与"成员两轮闲置"** |
| `delivery` | 两车道语义、租约超时、ack 关联 | 假 agent（记录 followup/steer 调用）+ 手工灌 `session/event` |
| `mentions` | 六条边界 | 表驱动测试 |
| `snapshot` | 派生状态、活体覆盖 | 假 `ctx.agents` + 真实 team 文件 |
| `web-routes` | 鉴权栅栏、ETag、错误信封 | stub server |
| E2E | 建团队 → 派活 → 状态变化 → 结算 | 真宿主（`agents.create`），**这是 T-1~T-6 与 A-1~A-3 的落点** |

**测试纪律**：每个模块先写测试再写实现（`test-driven-development`）。**T-1~T-6 是在写任何业务代码之前跑的探针**，结论直接改写 §4/§5 的实现选择。

---

## 15. 与现有插件的关系

| 插件 | 关系 | 边界 |
|---|---|---|
| `vyra-agent-manager` | **共存** | **只读**它的 `~/.dsh/agent-manager/presets/*/agent.json`（P3 导入用），**绝不写**。`[S]` agent-manager 报告 §1：它的目录是自管事实源，外部写入会被下次 save 覆盖 |
| `ds-bot` | **共存** | 不注册 Bot，不抢 `id: bot` / `local-*` 路由前缀。`[S]` ds-bot-plugin-dev `SKILL.md:31`："never claim `id: bot`, `local-*`, or `local-acp-*`" |
| `dsh-agent-teams` | **共存** | 不共享状态、不抢 slot id。它走 subagent 路线，我们走 root 路线，可同时装 |
| `dsh-expert-orchestrator` | **共存** | 它做"专家花名册 → summon"，我们做"常驻 Agent → 团队" |

**插件 id**：`dsh-vyra-agent-team`。**路由前缀**：`/api/agent-team/`。**slot id 前缀**：`agent-team-`。

---

## 16. 风险登记

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| R1 | `agent.followup` 幂等键在 rc.5 不生效 | 重启对账失效，可能重复投递 | T-1 先验；退化为"查事件里的 key" |
| R2 | `agents.create` 的 `setup` 异步执行 | 首轮请求丢失人格 | T-2 先验；退化为"首条消息里带人格摘要" |
| R3 | 人格 section 被更高 order 覆盖 | Agent 不像"它自己" | T-3 装配探针先验 |
| R4 | 常驻会话数多时内存/上下文成本 | 大团队不可用 | P2 加"闲置 N 分钟释放会话"（Q1） |
| R5 | 模型不理解"结束轮次" | Lead 一直空转等待 | `team_delegate` 回执文案 + ds-bot 的 "do not wait or poll" 原话 |
| R6 | 多窗口同时打开 | 状态互相踩 | 单写者 + 只读降级（§13） |
| R7 | DSH 升版破坏 `agents.create` 契约 | 插件整体失效 | T-3 装配探针会在第一个报错时精确指出 |

---

## 17. 待定项

| # | 待定 | 规格当前取值 | 什么时候必须定 |
|---|---|---|---|
| Q1 | 闲置会话的释放阈值（默认多少分钟） | 未定 | P2 开工前 |
| Q2 | 关系图"边"的语义（派活历史 vs 组织归属） | **派活历史**（§10.2） | P1 开工前 |
| Q3 | 是否需要"从现有 DSH 会话采纳为 Agent" | 不做 | P3 |
| Q4 | 群会话是否要跑一条模型（总结/追问） | **不要**（§8.1） | P2 评估 |
| Q5 | **staging 是否必须进 P0**（决策 D7 说"MVP 就要"，规格放在 P1 开头） | **P1 开头** | **开工前** |
| Q6 | 团队群会话的位置（独立 root Session vs `main` 面板标签页） | 独立 root Session | P0 开工前 |
| Q7 | **团队规模上限（成员数）**。规格 §4.4 的"无硬上限"指的是**会话驻留**，与名册规模是两个概念；名册上限本规格从未裁定。`lib/constants.js` 里的 `MAX_AGENTS_PER_TEAM = 12` 只是一个预留值，**P0 不强制**。 | 未定（预留 12，不强制） | P1 引入加人 UI 前必须裁定 |

---

## 附 A：本规格的证据索引

| 结论 | 证据 |
|---|---|
| 成员不能用 subagent | `docs/research/2026-12-01-agent-teams-architecture.md` §2.3 |
| Agent 间不走 `prompt` | `docs/research/2026-12-01-ds-bot-architecture.md` §3 |
| 父结束轮次不挂起 | 同上 §4 |
| 三档存储 | 同上 §2 |
| attempt 令牌 | `docs/research/2026-12-01-agent-teams-architecture.md` §4.3-4.5 |
| 停驻记号 | 同上 §4.6 |
| 信箱租约 | 同上 §5.3 |
| 装配探针 | `docs/research/2026-12-01-ds-bot-architecture.md` §7 |
| `agents.create({setup})` 形状 | `plugins/vyra-xianyu-delivery/lib/agent.js`、`plugins/vyra-wechat-local/lib/live/agent.js` |
| 三条预设路径对比 | `docs/research/2026-12-01-agent-manager-and-preset-paths.md` §7 |
| 状态徽标判定 | `docs/research/2026-12-01-agent-teams-architecture.md` §6.4 |
| 拉取 + ETag + stillPublished | 同上 §6.2 |
| staging 六条纪律 | 同上 §9.2a |
| 原始路由必须自包鉴权 | 同上 §6.1 |

---

## 附 B：阶段 A 实测结论（2026-12-01，宿主 0.2.2-rc.5 / build `3f85d888`）

> 探针代码：`plugins/dsh-vyra-agent-team/test/probes/`（commit `c6fb817`）。完整报告：`.superpowers/sdd/2026-12-01-dsh-vyra-agent-team-p0/task-0-report.md`。
> 下表把规格里所有 `[P]` / `[G]` 的"rc.5 上能不能用"升级为 `[S]`。**这是后续任务实现分支的依据。**

| 探针 | 实测值 | 采用的实现分支 |
|---|---|---|
| **T-1** | ⚠️ **首次报告有误，已更正**。宿主契约是 `followup(message: UserMessage): void`（`dsh-agent/src/runtime-types.ts:252`），**单参数，没有 options**；`dsh-agent-loop/lib/index.js:579-581` 的 `followup(input) { this.send(input, 'next-turn', true) }` **丢弃第二实参**。去重只发生在 inbox，且认的是 **`message.id`**（`dsh-agent-loop/lib/index.js:43` 与 `:186`：`if (ids.has(message.id)) throw ...`），而 id 由 `dsh-llm/lib/index.js:60-65` 的 `createUserMessage`→`createMessage` **每次新生成**。 | **幂等键在 API 层面不被支持** → 规格 §5.3 走**降级分支**：`source.idempotencyKey` 只是本地标签，重启对账必须**扫描事件里的 key**，不能指望投递 API 去重。`delivery.js` **不要**给 `followup` 传第二个实参（传了也无效，且会误导后人） |
| **T-2** | `setup` 的**同步与异步两种形态均已实测**：`firstRequestHasSection = true`、`asyncSetupFirstRequestHasSection = true`。观测顺序 `setup-start → setup-end → after-create`（同步用例） | **人格走 `agents.create({ setup })` 里的 `systemPrompt.section()` 有效**，且**异步 setup 也能让 section 进入首个 request**。因此 `materialize` 不必假设 `setup` 同步，但必须让创建流程 `await` 到底（`AgentSetup` 契约允许返回 Promise）。**不要**再把"是否同步"当判据——同步不是契约要求 |
| **T-3** | 两段自造 section 同时进入 request 的 system，按 order 升序拼接 | **section 注入有效**（证据强度高于 brief 原方案的 `prompt.assemble()`，因为它读的是真正发给 adapter 的 request）。⚠️ 这**不**证明"高 order 不会覆盖低 order"——宿主 `system-prompt` 是**按序拼接，不存在覆盖语义**，那是一个不存在的风险。人格段用 `order: 10100` 安全，理由只是"它被拼接进去了" |
| **T-4** | `deny` 名单里出现**任何不可解析的名字**（scope-local 或从未注册）都会**整批抛错**；只有可解析的全局工具名能 deny | **`capabilities.js` 必须先过滤再逐名 deny**，且过滤器只能用 `tools.view(scope).restrictableNames`。**不构成"scope-local 特判"的证据**——(a)(b) 是同一判据的两例。附带：scope-local 工具**不会**被 restrict 隐藏，隐藏要靠 disposer |
| **T-5** | `statuses = ["running","idle"]`，payload `{ status }`，create 期间不发 | **`agent/status` idle 边可驱动调度**，不需要退回 `turn/end`（`turn/end` 确实存在，作兜底） |
| **T-6** | `hasRequestRejection = true`、`rejectsAnon = true`、匿名请求返回 **401**（状态码非布尔） | 自建路由**必须**调 `connection.requestRejection(req)` 并把返回的 status **原样**回给调用方。⚠️ 401 的前提是探针自造的 Host 头落在 loopback 上；**"同一调用还覆盖 Origin→403"读源码成立但未实测**，不要当作已验证 |

### 两条影响所有后续任务的宿主事实

1. **`resources/app.asar` 的文件体不在 asar 规范基址上**（本 build 偏移 3 字节）。任何直读 asar 的脚本都会拿到错位字节。正确做法：**用条目自带的 `integrity.hash` 反推基址并逐条校验**，不匹配就整体拒绝。探针的 `_tooling/asar-reader.mjs` 已实现这套自证。
2. **跑通一个 Agent turn 的装载顺序**：只装 `dsh-tools` 会让 `systemPrompt.assemble()` 抛 `ToolExecutorUnavailableError` —— 必须额外装 `@deepseek-ai/dsh-tool-executor-native`，且它（以及 `dsh-client-connection`）的插件是模块**自身的 `apply` 导出，不是 `default`**。另外 `agents.create` 不给 `agentOptions: { provider, model }` 会抛 `agent "…" has no provider/model`（印证 §9.2 记的坑）。

### 仍未验证（后续任务若依赖需补探针）

- `agentPresets.acquireScope()` 的 scope 租赁语义（需把 `dsh-agent-preset-registry` 加进 boot，并为 `loader` 加 stub）。**本方案不依赖它**——人格走 `agents.create({setup})`，已由 T-2 证明有效。
- T-1 的跨重启幂等（归 P2）。**注意**：既然同 key 在 API 层根本不去重，P2 的对账**必须**基于"扫描事件里的 key"，没有第二种选择。
- T-6 的"受信 Origin + 无凭据"组合（403 路径读源码确认存在，未构造请求验证）。
- `agent/inbox/spliced` 的 `inserted` 计数：两轮都没取到（监听器挂错作用域——该事件由 Agent 作用域 dispatch，不在 boot `ctx` 上）。当前输出是空数组并标注"未观测"，**不是 0 条**。需要换观测点补测（建议 P2 对账时一并做）。

---

## 附 C：阶段 A 的教训（写给后续执行者）

1. **`[S]` 指的是证据存在，不是结论正确。** T-1 第一次拿到的 `delivered=1` 被解读成"幂等键生效"，实际上那个 `1` 来自一条未被解释的路径，而宿主的 `followup` 根本不接受幂等键。**当一个实测值支持你原本希望成立的结论时，恰恰要加倍核对该结论赖以成立的机制是否真的存在。**
2. **"只差一个变量"的对照实验需要真的只差一个变量。** T-4 的 (a)(b) 两组同时变了两个维度，其实是同一个实验做了两遍。
3. **测一个宿主不存在的风险，结论平凡为真，不构成证据。** T-3 测"会不会被高 order 覆盖"，而宿主是纯按序拼接，没有覆盖语义。
4. **临时产物的增长要在设计里处理，不能写成"有意保留"。** 本次探针产生了 28 个解包目录（每个 ~9k 个文件），必须在进程内单例化并在退出时清理。
