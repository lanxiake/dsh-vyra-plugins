# dsh-vyra-agent-team — P0 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付一个可安装的 DSH 插件 `dsh-vyra-agent-team` 的 P0：一个 Lead + N 个常驻 root Session Agent，能 `@` 指挥、能并行派活、能在面板看到真实运行状态。

**Architecture:** 磁盘即真相（`teams/*.json` + `work.sqlite` + `events/*.jsonl` 三档存储）→ 事件驱动的单一调度泵（`agent/status` idle 边触发，单成员串行队列）→ 投递走 `agent.followup`/`steer`（**绝不**用 `sessionController.prompt`）→ 服务端组装快照给 1Hz 拉取的客户端。Agent 的人格与工具面通过 `agents.create({ setup })` 直接挂在该会话的 `agentCtx` 上，不需要运行时注册任何 agent preset。

**Tech Stack:** Node 24（`node:sqlite`、`node:test`）、ESM、Cordis 插件（`ctx.tools` / `ctx.agents` / `ctx.sessions` / `ctx.webServer` / `ctx.slots`）、React 经 `window.__ModuleLoader__` 加载的客户端 bundle（无构建步骤）。

**Spec:** `docs/superpowers/specs/2026-12-01-dsh-vyra-agent-team-design.md`（下称"规格"；执行时规格与计划一起读）

## 参考实现路径（执行时必须先读）

三个参考插件的源码和分析报告都在本机。**每个任务开工前先读对应那一行，再动手**——计划的伪代码是从这些实现里提炼的，但细节（错误分支、边界判断、命名）只有原文里齐。

| 代号 | 绝对路径 | 什么时候读 |
|---|---|---|
| **`[DSB]`** | `C:\Users\75791\.dsh\profiles\desktop\node_modules\ds-bot` | 投递/调度/失败分类/lock/ledger 的实现细节 |
| **`[AT]`** | `C:\myself\projects\my\open-source\dsh-vyra-plugins\plugins\dsh-agent-teams` | 状态机/attempt 令牌/停驻记号/信箱租约/徽标/拉取循环 |
| **`[AM]`** | `C:\myself\projects\my\open-source\dsh-vyra-plugins\plugins\vyra-agent-manager` | 面板 RPC 形状/卡片/`__ModuleLoader__` 测试 stub |
| **`[RPT-DSB]`** | `docs/research/2026-12-01-ds-bot-architecture.md` | ds-bot 的**带行号**考古报告（先读这个，再按需回源） |
| **`[RPT-AT]`** | `docs/research/2026-12-01-agent-teams-architecture.md` | AgentTeams 的带行号考古报告（同上） |
| **`[RPT-AM]`** | `docs/research/2026-12-01-agent-manager-and-preset-paths.md` | agent-manager + 三条预设路径的对比 |
| **`[XIANYU]`** | `plugins/vyra-xianyu-delivery/lib/agent.js` | **`agents.create({setup})` 的真实调用形状**（本方案的核心依赖） |
| **`[WX]`** | `plugins/vyra-wechat-local/lib/live/agent.js` | 同上，另一份可交叉验证的用法 |

> **读法**：先读 `[RPT-*]` 里对应小节（它给了文件:行号），**再回到 `[DSB]`/`[AT]` 源码确认那几行**。报告是二手整理，源码是一手；两者不一致时**以源码为准**，并在提交信息里注明。

**复制纪律**：`[DSB]` 是 Apache-2.0、`[AT]` 是 MIT，法律上都允许，但**不要整文件拷贝**——只搬设计，代码自己写。`[AT]` 的 `harness-compat.js`（570 行版本适配层）**一行都不要抄**：本插件只面向 0.2.2-rc.5，那层是为 0.1.2 到 0.2.2-rc.2 十几个宿主版本付的税。

---

## Global Constraints

- 插件 id：`dsh-vyra-agent-team`。路由前缀：`/api/agent-team/`。客户端 slot id 前缀：`agent-team-`。
- **绝不**调用 `sessionController.prompt` 做 Agent 间投递；Agent 间一律 `agent.followup` / `agent.steer`。
- **绝不**把 `agents` / `agentPresets` / `connection` / `pluginManager` 放进顶层 `export const inject`（可选服务一律 `ctx.get(...)`）；`webServer` 只能经 `ctx.inject(['webServer'], …)` 内层注册。
- **绝不**使用 `spec.request.*` 形状调用 `subagents`；本插件不使用 subagents。
- 未知工具名传给 `tools.restrict({ deny })` 会让整批失败：**只传当前 `tools.definitions()` 里存在的名字**。
- 原始 HTTP 路由**必须**自包鉴权：`connection.requestRejection(req)`，无 `connection` 时回 503。
- 团队数据根：`$DSH_HOME/agent-team/`。团队 id、agent id、task id 均不含 `:` 与路径分隔符。
- 单写者：抢不到 `state.lock` 时整个写入面降级为只读，读面正常。
- 状态 id 用 `a_<8hex>` / `k_<8hex>` / `t_<8hex>` / `w_<8hex>`；`attemptId` 用 `att_<8hex>`。
- 所有 `attemptId` 校验失败一律拒绝并回 `stale attempt`，**不得**"尽力更新"。
- 提交信息用 `feat(agent-team): …` / `test(agent-team): …` / `fix(agent-team): …`。

## Review Focus

以下是规格暗含、但任何单个任务的测试都不一定覆盖、**最可能先咬到使用者**的五类输入：

1. **Agent 名字含空格/中文/emoji**：`@小 王` 这类名字在 `@` 解析里必须整段匹配，不能被空格截断；重名（大小写不同）必须被拒绝而不是落进同一个信箱。
2. **用户在 Agent 正在跑时又派活**：新消息必须排队（`followup`，下一 turn），不能丢、不能并发两个 turn。
3. **两个 idle 边同时到达同一个 Agent**：只能派一单（并发调度器最大的现实 bug）。
4. **`events.jsonl` 在写到一半时进程被杀**：下一次读必须丢弃半行，不能整本账读崩。
5. **团队被 halt 后仍有成员在跑**：halt 之后不能再有新投递，但已投递的必须能收敛到终态（不能永久 `running`）。

每条都在下面某个任务的测试里被钉住（见各任务的 `Review Focus` 标记）。

---

## File Structure

```
plugins/dsh-vyra-agent-team/
├── package.json                 # 包元数据、exports、dsh manifest
├── cordis.patch.yml             # 宿主插件行
├── index.js                     # 宿主入口：inject 声明、模块装配、rt 共享对象
├── lib/
│   ├── constants.js             # 常量（状态集合、租约、上限）
│   ├── ids.js                   # id 生成与校验
│   ├── state/
│   │   ├── paths.js             # 数据根、团队/事件目录
│   │   ├── lock.js              # 单写者锁 + 只读降级 + 接管
│   │   ├── atomic.js            # 原子写（tmp+rename，Windows 重试）
│   │   ├── team.js              # teams/<id>.json 读写、schema 迁移
│   │   ├── events.js            # events/<id>.jsonl 追加与尾部读（丢半行）
│   │   └── db.js                # work.sqlite：schema + work/call/wait/inbox 操作
│   ├── members/
│   │   ├── capabilities.js      # 能力目录：id → 工具注册函数
│   │   ├── materialize.js       # agents.create({setup}) + runtimeSetup 校验
│   │   └── presence.js          # 活体状态（agents.get/list）→ activity
│   ├── delivery.js              # followup/steer + 租约 + ack 关联 + 消息体渲染
│   ├── scheduler.js             # 事件泵、单成员串行、派单事务、停驻记号
│   ├── tasks.js                 # 任务状态机、nextReadyTask、循环检测
│   ├── group.js                 # 群会话：admin-first 判定、@ 解析、零回声
│   ├── mentions.js              # @Name 解析（六条边界）
│   ├── snapshot.js              # 服务端组装快照（磁盘真相 + 活体补丁）
│   ├── web-routes.js            # 路由注册 + 鉴权栅栏 + 错误信封
│   ├── tools/
│   │   ├── lead.js              # team_list / team_delegate / team_status / team_halt
│   │   ├── member.js            # team_update / team_post / team_ask
│   │   └── index.js             # 注册进 rt.teamTools（只在各自 agent scope 注册）
│   └── client/
│       ├── index.js             # 客户端入口：slot 注册、locale
│       ├── data.js              # RPC fetch + 轮询 + ETag
│       ├── panel.js             # main 面板：卡片网格 + 任务列表
│       ├── badges.js            # 状态徽标判定（纯函数，可单测）
│       └── locales.js           # zh/en 字典
├── test/
│   ├── ids.test.mjs
│   ├── atomic.test.mjs
│   ├── lock.test.mjs
│   ├── team.test.mjs
│   ├── events.test.mjs
│   ├── db.test.mjs
│   ├── mentions.test.mjs
│   ├── capabilities.test.mjs
│   ├── materialize.test.mjs
│   ├── delivery.test.mjs
│   ├── tasks.test.mjs
│   ├── scheduler.test.mjs
│   ├── group.test.mjs
│   ├── snapshot.test.mjs
│   ├── web-routes.test.mjs
│   ├── tools-lead.test.mjs
│   ├── tools-member.test.mjs
│   ├── client-badges.test.mjs
│   └── probes/                  # T-1~T-6 的宿主探针（真宿主跑）
│       ├── README.md
│       └── t1-followup-idempotency.mjs … t6-route-auth.mjs
└── README.md
```

**为什么这样分**：`state/` 全是纯 IO，无 DSH 依赖，可脱离宿主单测；`members/`、`delivery.js`、`scheduler.js` 只依赖 `state/` 与 `rt`；`snapshot.js` + `web-routes.js` 只读 `state/` + `presence`；`tools/` 只调 `rt` 上的函数；`client/` 只跟 HTTP 打交道。没有循环依赖。

---

## 阶段划分

| 阶段 | 任务 | 里程碑 |
|---|---|---|
| A. 探针 | T1–T6 | **宿主能力确认，规格 §5/§4 的实现选择定型** |
| B. 地基 | Task 1–8 | 纯函数与 IO 层全绿，脱离宿主 |
| C. Agent 运行时 | Task 9–13 | 一个 Agent 能被物化、能收消息、能挂人格 |
| D. 调度与群 | Task 14–18 | 派活闭环跑通（A-1 / A-2） |
| E. 工具与 UI | Task 19–24 | 装上即可用，面板看到状态（A-3） |
| F. 收口 | Task 25 | 打包、README、e2e 复查 |

---

# 阶段 A：宿主探针（T-1 ~ T-6）

> **先跑完这一阶段再写业务代码。** 每条探针的结论直接改写后续任务。
> 探针放在 `test/probes/`，每个文件独立可跑：`node --test plugin/test/probes/tX-*.mjs`（它们需要一个**真宿主**；运行方式见 Task 0）。

### Task 0: 探针脚手架

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/host/roster.js:212-241` | **装配探针原文**（T-3 照它写） |
| `[DSB]` `src/host/tools.js:2072-2082` | `restrict` 逐名回退原文（T-4） |
| `[RPT-AT]` §3.5 | 六条投递 API 在 rc.5 上存不存在（实测判定表） |
| `[RPT-DSB]` §3, §7, §8 | 车道语义、装配探针、`restrict` 逐名重试 |
| `[AT]` `lib/harness-compat.js:305-345` | 投递探测链（**只看形状，不抄**） |
| `plugins/dsh-im/scripts/verify-*.mjs` | **本仓库已有的真宿主启动/验证脚本**，探针脚手架照它搭 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/test/probes/README.md`
- Create: `plugins/dsh-vyra-agent-team/test/probes/harness.mjs`
- Create: `plugins/dsh-vyra-agent-team/test/probes/t1-followup-idempotency.mjs`
- Create: `plugins/dsh-vyra-agent-team/test/probes/t2-setup-sync.mjs`
- Create: `plugins/dsh-vyra-agent-team/test/probes/t3-section-probe.mjs`
- Create: `plugins/dsh-vyra-agent-team/test/probes/t4-restrict-scope.mjs`
- Create: `plugins/dsh-vyra-agent-team/test/probes/t5-agent-status.mjs`
- Create: `plugins/dsh-vyra-agent-team/test/probes/t6-route-auth.mjs`

**Interfaces:**
- Produces: `runProbe(ctx, fn)` —— 在真宿主 boot 完成后调用 `fn(ctx, log)`，`log(label, value)` 打印一行 JSON。

- [ ] **Step 1: 写 `harness.mjs`**

导出 `runProbe(profileName, fn)`：用 `dsh` 的 profile 启动一个临时宿主（参考 `plugins/dsh-im/scripts/verify-*.mjs` 的启动方式，照抄他们的 `ctx.plugin` + `ctx.provide` stub 写法），boot 完成后调用 `fn(ctx, log)`，结束时 `await host.dispose()` 并以 `process.exitCode` 反映探针结果。

`README.md` 写明：探针需要真宿主，命令形如
`node --test plugins/dsh-vyra-agent-team/test/probes/t1-followup-idempotency.mjs`，
以及在无宿主的 CI 里这些文件应被跳过（顶部 `if (!process.env.DSH_PROBE) { process.exit(0) }` 守卫）。

- [ ] **Step 2: T-1 幂等键是否真的去重**

```js
// t1-followup-idempotency.mjs
const handle = await ctx.agents.create({ meta: { cwd: tmpdir() } })
const key = 'probe-t1-key'
const msg = () => createUserMessage({ content: [{ type: 'text', text: 'ping' }], source: { kind: 'probe', idempotencyKey: key } })
handle.agent.followup(msg(), { idempotencyKey: key })
handle.agent.followup(msg(), { idempotencyKey: key })
await ctx.sessions.flush(handle.agent.session)
// 等 turn 结束，然后数 user/message 事件里 source.idempotencyKey === key 的条数
```

Expected: 打印 `{ "t1": { "delivered": <n> } }`。**n === 1 → 去重生效**；n === 2 → 不去重，规格 §5.3 走降级分支。

- [ ] **Step 3: T-2 `setup` 是否同步、是否早于首个 request**

```js
let sawSection = false
const handle = await ctx.agents.create({
  meta: { cwd: tmpdir() },
  setup: (agentCtx) => {
    agentCtx.systemPrompt.section({ name: 'probe:identity', order: 10100, text: () => 'PROBE-IDENTITY' })
    sawSection = true
  },
})
// 立刻发一条消息，等 turn 结束后读该会话第一条 request 的 system
```

Expected: 打印 `{ "t2": { "setupSync": true, "firstRequestHasSection": true } }`。

- [ ] **Step 4: T-3 装配探针（人格真的在装配结果里）**

```js
const presets = ctx.get('agentPresets')
const prompt = ctx.get('systemPrompt')
const lease = await presets.acquireScope(<该会话的 preset id 或 undefined>)
const assembly = await prompt.assemble({ scope: lease?.key })
const names = (assembly?.sections ?? []).map(s => s.name)
await lease?.[Symbol.asyncDispose]?.()
```

Expected: `{ "t3": { "sections": [...], "hasProbeIdentity": <bool> } }`。这条同时验证"我的段会不会被更高 order 覆盖"。若 `acquireScope` 不存在（`presets` 为 `undefined`），打印 `{ "t3": { "unverified": true } }` 并**放行**（规格 §12.2 第 4 条）。

- [ ] **Step 5: T-4 `restrict({deny})` 的行为边界**

```js
// 在 agentCtx 上注册一个自造工具 probe_local，然后 deny 同名，观察是否整批抛错
// 再 deny 一个不存在的名字，观察是否抛错
```

Expected: `{ "t4": { "denyUnknownThrows": <bool>, "denyScopedThrows": <bool> } }`。结论决定 `capabilities.js` 里 deny 名单是否必须逐名重试。

- [ ] **Step 6: T-5 `agent/status` 在 root Agent 上是否发**

```js
const seen = []
ctx.on('agent/status', p => seen.push(p.status))
// 起一条会话、发一条消息、等 turn 结束
```

Expected: `{ "t5": { "statuses": ["running","idle"] } }`（或类似）。若不发 → 调度器改由 `turn/end` 驱动（规格 R 里已备好）。

- [ ] **Step 7: T-6 原始路由鉴权栅栏**

```js
const gate = ctx.get('connection')
const has = typeof gate?.requestRejection === 'function'
```

Expected: `{ "t6": { "hasRequestRejection": true, "rejectsAnon": <bool> } }`。

- [ ] **Step 8: 跑完六条，把结论写进规格的"阶段 A 结论"小节并提交**

```bash
git add plugins/dsh-vyra-agent-team/test/probes
git commit -m "test(agent-team): host capability probes T1-T6"
```

在规格 `docs/superpowers/specs/2026-12-01-dsh-vyra-agent-team-design.md` 末尾追加一节「阶段 A 实测结论」，逐条写 `T-n: 实测值 → 采用的实现分支`。

---

# 阶段 B：地基

### Task 1: 常量与 id

**参考**：

| 路径 | 看什么 |
|---|---|
| 无外部实现 | 常量取值全部来自规格 §3.2 / §3.3 / §6。**不要在这个任务里发明状态名**——状态集合照抄规格 §6.1/§6.2/§6.3 的表格 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/constants.js`
- Create: `plugins/dsh-vyra-agent-team/lib/ids.js`
- Test: `plugins/dsh-vyra-agent-team/test/ids.test.mjs`

**Interfaces:**
- Produces:
  - `constants.js`：`TERMINAL_TASK_STATUS = new Set(['completed','failed','cancelled'])`、`TERMINAL_WORK_STATUS = new Set(['done','failed','stopped'])`、`MAILBOX_LEASE_MS = 60_000`、`POLL_HOT_MS = 1000`、`POLL_PROBE_MS = 5000`、`MAX_AGENTS_PER_TEAM = 12`、`IDENTITY_SECTION = 'agent-team:identity'`、`ROUTE_PREFIX = '/api/agent-team/'`
  - `ids.js`：`newTeamId(): string`、`newAgentId(): string`、`newTaskId(): string`、`newWorkId(): string`、`newAttemptId(): string`、`isValidId(value: string, prefix: string): boolean`

- [ ] **Step 1: 写失败测试**

```js
import { newAgentId, isValidId, newAttemptId } from '../lib/ids.js'
// id 形状：a_ + 8 位小写 hex
assert.match(newAgentId(), /^a_[0-9a-f]{8}$/)
assert.match(newAttemptId(), /^att_[0-9a-f]{8}$/)
// 1000 次无重复
assert.equal(new Set(Array.from({ length: 1000 }, newAgentId)).size, 1000)
// 校验拒绝路径分隔符与冒号
assert.equal(isValidId('a_12345678', 'a_'), true)
assert.equal(isValidId('a/12345678', 'a_'), false)
assert.equal(isValidId('a_1234567:', 'a_'), false)
```

- [ ] **Step 2: 运行，确认失败**

Run: `node --test plugins/dsh-vyra-agent-team/test/ids.test.mjs -v`
Expected: FAIL — `Cannot find module '../lib/ids.js'`

- [ ] **Step 3: 实现 `ids.js` 与 `constants.js`**

`ids.js` 用 `node:crypto` 的 `randomBytes(4).toString('hex')`；`isValidId` 用 `/^${prefix}[0-9a-f]{8}$/` 且额外拒绝含 `/ \ : ..` 的值。

- [ ] **Step 4: 运行，确认通过**

Run: `node --test plugins/dsh-vyra-agent-team/test/ids.test.mjs -v`
Expected: PASS（4 个断言全过）

- [ ] **Step 5: 提交**

```bash
git add plugins/dsh-vyra-agent-team/lib/ids.js plugins/dsh-vyra-agent-team/lib/constants.js plugins/dsh-vyra-agent-team/test/ids.test.mjs
git commit -m "feat(agent-team): ids and constants"
```

### Task 2: 原子写

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/state.js:558-631` | `atomicWriteText`：tmp+rename、Windows EPERM 重试 3×50ms 后直接覆写 |
| `[DSB]` `src/host/files.js:7-26` | `replaceFile` 的 6 次退避重试版本（更保守，可对比） |
| `[RPT-AT]` §8.1 第 7 条 | 两条实现的差异总结 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/state/atomic.js`
- Test: `plugins/dsh-vyra-agent-team/test/atomic.test.mjs`

**Interfaces:**
- Produces: `writeFileAtomic(path: string, text: string): Promise<void>`、`readJsonOr(path: string, fallback: T): Promise<T>`、`backupBroken(path: string): Promise<string>`（返回备份路径）

- [ ] **Step 1: 写失败测试**

```js
// 1) 正常写读
await writeFileAtomic(file, '{"a":1}')
assert.deepEqual(await readJsonOr(file, null), { a: 1 })
// 2) 文件不存在 → fallback
assert.equal(await readJsonOr(join(dir, 'nope.json'), 'fallback'), 'fallback')
// 3) 坏 JSON → 抛 BrokenJsonError（不是静默 fallback！）
await writeFileAtomic(file, '{ broken')
await assert.rejects(readJsonOr(file, null), (e) => e.code === 'broken-json')
// 4) backupBroken 生成 .broken-<ts> 且原文件仍在
const backup = await backupBroken(file)
assert.match(backup, /\.broken-\d+$/)
assert.equal(existsSync(file), true)
```

**Review Focus #4 的一部分**：坏 JSON 必须**显式抛错**让上层降级只读，不能默默给个 `{}` 把用户数据"修"丢。

- [ ] **Step 2: 运行，确认失败** → `Cannot find module`

- [ ] **Step 3: 实现**

`writeFileAtomic`：写 `path + '.tmp-<rand>'` → `rename`；`rename` 抛 `EPERM|EACCES|EBUSY` 时退避重试 3 次 × 50ms，仍失败则直接 `writeFile` 覆写（规格 §13）。`readJsonOr` 对 `ENOENT` 返回 fallback，对 `SyntaxError` 抛 `Object.assign(new Error(...), { code: 'broken-json' })`。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): atomic file writes`

### Task 3: 单写者锁与只读降级

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/host/home-lock.js` | 锁文件格式与抢占逻辑 |
| `[DSB]` `src/host/store.js:255-260` | `readOnly()` 返回的"人话原因"——**给用户的文案必须可读，不能是错误码** |
| `[DSB]` `src/host/store.js:827-872` | 定期 `refresh()` 检测对方退出并接管 |
| `[RPT-DSB]` §2（写入策略 5 条） | 权威总结 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/state/paths.js`
- Create: `plugins/dsh-vyra-agent-team/lib/state/lock.js`
- Test: `plugins/dsh-vyra-agent-team/test/lock.test.mjs`

**Interfaces:**
- Consumes: `atomic.js` 的 `writeFileAtomic` / `readJsonOr`
- Produces:
  - `paths.js`：`dataRoot(env = process.env): string`（`$DSH_HOME/agent-team`，无 `DSH_HOME` 时用 `~/.dsh/agent-team`）、`teamPath(root, teamId)`、`eventsDir(root)`、`eventsPath(root, teamId)`、`lockPath(root)`
  - `lock.js`：`acquire(root: string): Promise<{ readOnly: false } | { readOnly: true, reason: string }>`、`isHeld(root, pid)`、`release(root)`

- [ ] **Step 1: 写失败测试**

```js
// 1) 首次 acquire 拿到写权
assert.equal((await acquire(root)).readOnly, false)
// 2) 第二个持有者（不同 pid）、未过期 → 只读且 reason 是人话
const r = await acquire(root)
assert.equal(r.readOnly, true)
assert.match(r.reason, /另一个窗口/, 'reason 必须能给人看')
// 3) 锁文件里的 pid 已死 → 接管
// 4) release 之后可重新 acquire
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

锁文件内容 `{ pid, at }`。`acquire`：读锁；不存在 → 写自己的；存在且 `pid === process.pid` → 视为自己持有；存在且 `process.kill(pid, 0)` 抛 `ESRCH` → 接管；否则只读，`reason = '另一个 DSH 窗口正在管理 Agent 团队，此窗口只读。'`。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): single-writer lock with read-only degrade`

### Task 4: 团队状态文件

> **从 Task 3 评审带入的三条硬约束（必须在实现里落地，不是建议）：**
>
> 1. **每个写点先查 `isHeld(root)`，false 就拒写。** `acquire()` 返回的 `readOnly: true` 只是一个返回值；没有这道门，两个窗口照样改数据。`writeTeam` 必须在写之前检查。
> 2. **`broken-json` 是并发写的正常现象，必须重读退避，不能一次就转只读。** 实测依据（规格 §13）：Windows 上目标被读者打开时 `rename` 会 `EPERM`，正常路径频繁退到降级覆写，而覆写会撕裂。正确语义：重读 3 次 × 20ms，仍坏才备份 + 只读。**一次 `broken-json` 就锁成只读，会把一次正常并发写变成"团队被锁死"。**
> 3. **`isHeld` 的 pid 默认值是 `process.pid`**，别把它当成"这把锁是否被任何人持有"；要那个语义用 `readLock`。

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/state.js:37-56` | `withTeamLock`：15 行 keyed promise 队列（`finally` 里确认自己是队尾才 delete） |
| `[DSB]` `src/host/store.js:280-300` | 坏 JSON 先备份 `.broken-<ts>` 再只读 |
| `[DSB]` `src/host/store.js:899-980` | 合并写 + 双重版本检查（`ELOCKLOST`） |
| `[DSB]` `src/host/roster.js:469-487` | Bot 记录形状（对照规格 §3.2 的 Agent 记录） |
| `[AT]` `lib/state.js:88-99` | `sanitizeKey` 折叠名字——**不要照抄**：它会令 `Alice`/`alice` 撞同一信箱（`[RPT-AT]` §8.2），我们改用显式重名检查 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/state/team.js`
- Test: `plugins/dsh-vyra-agent-team/test/team.test.mjs`

**Interfaces:**
- Consumes: `paths.js`、`atomic.js`
- Produces:
  - `SCHEMA_VERSION = 1`
  - `emptyTeam({ id, name, leadId, workspaceId }): Team`
  - `readTeam(root, teamId): Promise<Team>`（不存在时抛 `code:'team-not-found'`）
  - `writeTeam(root, teamId, team): Promise<void>`
  - `listTeams(root): Promise<Array<{ id, name, createdAt, phase }>>`
  - `withTeamLock(key: string, fn: () => Promise<T>): Promise<T>`（进程内 keyed promise 队列，按 `root\0teamId` 串行）
  - `migrateTeam(raw): Team`（`schemaVersion < 1` 的迁移链，目前只有一步 identity）
  - `Team` / `Agent` / `Task` 的形状严格按规格 §3.2

- [ ] **Step 1: 写失败测试**

```js
// 1) 空团队往返
// 2) 未知 teamId → code === 'team-not-found'
// 3) withTeamLock 串行：并发 10 次 +1，结果正好 +10
// 4) 迁移：schemaVersion 缺失的旧文件被补成 1，且不丢字段
// 5) **Review Focus #1**：重名拒绝 —— addAgent 大小写不同的同名返回 { ok:false, reason }
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

`withTeamLock` 用 Task 7 的 `serializeMember` 同一套 keyed 队列；为避免重复，把队列抽到 `lib/keyed-queue.js`（本任务创建），`withTeamLock` 与调度器的 `serializeMember` 都调它。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): team state read/write/migrate`

### Task 5: 事件账本

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/host/ledger.js:1-4` | append-only 的设计声明 |
| `[DSB]` `src/host/ledger.js:254-291` | 每书一个写队列；**写失败回滚内存记录并打 `torn` 标记、下一行前置换行避免粘行**（Review Focus #4 的源） |
| `[DSB]` `src/host/ledger.js:130-183` | 只读窗口的增量尾部读（比较 size，只读新增字节） |
| `[RPT-DSB]` §2（ledger 小节） | 三段要点 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/state/events.js`
- Test: `plugins/dsh-vyra-agent-team/test/events.test.mjs`

**Interfaces:**
- Consumes: `paths.js`
- Produces: `appendEvent(root, teamId, event): Promise<void>`、`readEvents(root, teamId, { since = 0 }): Promise<Event[]>`、`tailEvents(root, teamId, n): Promise<Event[]>`

- [ ] **Step 1: 写失败测试**

```js
// 1) 追加 + 顺序读回
// 2) **Review Focus #4**：手工写入半行（无换行、JSON 截断），readEvents 仍能读回前面的完整行
// 3) **Review Focus #4**：半行之后继续 append，新行不粘连（读回的行数 = 完整行数）
// 4) since 过滤：只返回 t > since 的事件
// 5) 并发 20 条 append（不同事件）→ 20 行且都能被 JSON.parse
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

追加时单文件一个写队列串行化；每条写 `JSON.stringify(event) + '\n'`。读时按行 split，**最后一行若不以 `\n` 结尾则丢弃**（这是丢半行的地方），中间行解析失败也丢弃并累计 `torn` 计数。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): append-only event ledger`

### Task 6: work.sqlite

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/host/handoffs.js:406-532` | **一个事务里同时建 childWork + call + wait + 首条 inbox** 的原文（对应本任务的 `createWork`） |
| `[DSB]` `src/host/coordination-db.js` | 四表结构与 `claimReady` / `settleWork` / `yieldWork`（3551 行，**只看这四个方法与建表**） |
| `[DSB]` `src/host/dsh-adapter.js:1323-1335` | `running → waiting` 的判定条件 |
| `[RPT-DSB]` §4（状态与转移表） | 7 个状态的完整转移表 |
| `[AT]` `lib/state.js:443-516` | 信箱租约在 JSON 文件上的实现（我们改用 SQLite 列，语义一致） |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/state/db.js`
- Test: `plugins/dsh-vyra-agent-team/test/db.test.mjs`

**Interfaces:**
- Consumes: `paths.js`
- Produces: `openDb(root): Promise<Db>`，`Db` 上：
  - `createWork({ teamId, parentWorkId, kind, from, to, priority }): Promise<string>` — 同一事务内建 work + call + inbox(request)
  - `claimReady({ teamId, excludeAgentIds }): Promise<Work | null>`
  - `deliverWork(workId, deliveryKey): Promise<void>` / `settleWork(workId, { status, summary }): Promise<void>` / `yieldWork(workId, status): Promise<void>`
  - `listOpenWorks(teamId): Promise<Work[]>`
  - `claimInbox(ids): Promise<void>` / `markInboxDelivered(id)` / `ackInbox(id)` / `releaseInbox(ids)`
  - `pendingInbox(workId): Promise<Inbox[]>`
  - `close(): void`

- [ ] **Step 1: 写失败测试**（用 `node:sqlite` 的 `:memory:` 或临时文件）

```js
// 1) createWork 后 listOpenWorks 有一条 queued
// 2) claimReady 把它变 running，且第二次 claimReady 返回 null（互斥）
// 3) settleWork('done') 后 listOpenWorks 里没了
// 4) 租约：claimInbox 后 pendingInbox 返回空；60s 后（注入 now）又可见
// 5) **Review Focus #5**：halt 的团队 claimReady 一律返回 null（由 db 层不感知 halt，用 excludeAgentIds 全量实现）
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

schema 严格按规格 §3.3。`claimReady` 在一个 `BEGIN IMMEDIATE` 事务里：选 `status='queued'` 且 `to_agent NOT IN excludeAgentIds` 且队列里无未投递 inbox 之外的同 agent running work 的最早一条，改 `running`。`now` 作为参数注入（默认 `Date.now`），便于测租约。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): coordination sqlite`

### Task 7: keyed 串行队列

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/scheduler.js:190-205` | `serializeMember` 原文（15 行，直接对照实现） |
| `[RPT-AT]` §5.2 机制① | 为什么"同成员事务永不并发"是防重复派单的第一道锁 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/keyed-queue.js`
- Test: `plugins/dsh-vyra-agent-team/test/keyed-queue.test.mjs`

**Interfaces:**
- Produces: `createKeyedQueue(): { run(key: string, fn: () => Promise<T>): Promise<T>; size(): number }`

- [ ] **Step 1: 写失败测试**

```js
const q = createKeyedQueue()
const order = []
await Promise.all([
  q.run('a', async () => { order.push('a1-start'); await sleep(20); order.push('a1-end') }),
  q.run('a', async () => { order.push('a2') }),
  q.run('b', async () => { order.push('b1') }),
])
// 同 key 严格串行：a1-end 在 a2 之前
assert.ok(order.indexOf('a1-end') < order.indexOf('a2'))
// 不同 key 可并行：b1 出现在 a1-end 之前
assert.ok(order.indexOf('b1') < order.indexOf('a1-end'))
// 前一个抛错不影响后一个
await assert.rejects(q.run('c', async () => { throw new Error('x') }))
assert.equal(await q.run('c', async () => 'ok'), 'ok')
// 结束后不泄漏
assert.equal(q.size(), 0)
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**（规格 §7.2 的 15 行版本）

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): keyed serial queue`

### Task 8: @ 提及解析

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/shared/mentions.js` | **六条边界的原文实现**；`nameProblem` 的保留词表与重名判定 |
| `[DSB]` `src/host/room-message.js:83-111` | `resolveUserInvite`：admin 模式与 everyone 模式的判定 |
| `[RPT-DSB]` §6（@ 提及解析小节） | 六条规则的动机 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/mentions.js`
- Test: `plugins/dsh-vyra-agent-team/test/mentions.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces:
  - `RESERVED_NAMES = new Set(['user','you','all','everyone','所有人','全体'])`
  - `nameProblem(name: string): string | null` —— 返回 `null` 表示可用
  - `parseMentions(text: string, names: string[]): string[]` —— 返回被提及的名字，按首次出现顺序、去重

- [ ] **Step 1: 写失败测试（表驱动，逐条钉六条边界）**

```js
const NAMES = ['Lead', 'Alice', 'Al', '小 王', '后端']
// 1) 基本
assert.deepEqual(parseMentions('@Alice 你看下', NAMES), ['Alice'])
// 2) 长名优先：@Al 不会被 @Alice 吞，反过来 @Alice 也不能命中 Al
assert.deepEqual(parseMentions('@Alice 和 @Al', NAMES), ['Alice', 'Al'])
// 3) 后不能紧跟字母数字
assert.deepEqual(parseMentions('@Alice2', NAMES), [])
// 4) @ 前不能是字母数字
assert.deepEqual(parseMentions('foo@Alice', NAMES), [])
// 5) 代码块与行内代码里不解析
assert.deepEqual(parseMentions('用 `@Alice` 举例', NAMES), [])
assert.deepEqual(parseMentions('```\n@Alice\n```', NAMES), [])
// 6) Markdown 链接文本里不解析
assert.deepEqual(parseMentions('[写 @Alice](http://x)', NAMES), [])   // 注意：链接目标不解析，链接文本要被排除
// 7) **Review Focus #1**：含空格的中文名整段匹配
assert.deepEqual(parseMentions('@小 王 去改接口', NAMES), ['小 王'])
// 8) 重名（大小写不同）被 nameProblem 拒绝
assert.match(nameProblem('alice') /* 当 NAMES 里已有 Alice */, /重名/)
// 9) 保留词不能当名字
assert.match(nameProblem('user'), /保留/)
assert.equal(nameProblem('小 王'), null)   // 中文+空格是合法的
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

解析前先剔除代码块（` ```…``` `）、行内代码（`` `…` ``）、以及 Markdown 链接的**文本部分**（`\[([^\]]*)\]\([^)]*\)` 整段剔除）。名字按长度降序匹配；`@` 前字符若匹配 `/[\p{L}\p{N}]/u` 则跳过；名字后字符若匹配同一正则则跳过（中文名与空格需特殊处理：名字自带空格时，匹配到名字末尾即止）。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): mention parsing`

---

# 阶段 C：Agent 运行时

### Task 9: 能力目录

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/host/tools.js:1836-1946` | `shareBotTools`：**共享定义、在 Agent 自己 scope 注册**（本任务核心） |
| `[DSB]` `src/host/tools.js:1721-1762` | `scopeOf` + `hiddenTeamToolsFor` 的作用域裁剪 |
| `[AM]` `core.js:25-123` | `capabilityDefs` 的能力→行映射（形状参考，**不要抄它的手写 YAML 解析器**） |
| `[AM]` `tool-policy.js:1-24` | `restrict({deny})` 三条纪律：只传存在的名字 / 空名单不调 / `ctx.effect` 包住 |
| `[RPT-AM]` §5 | 上述纪律的总结 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/members/capabilities.js`
- Test: `plugins/dsh-vyra-agent-team/test/capabilities.test.mjs`

**Interfaces:**
- Produces:
  - `CAPABILITIES: Array<{ id, label: { zh, en }, tools: string[] }>`，id 集合固定为 `files | shell | jobs | web | skills | todo`
  - `applyCapabilities(agentCtx, capabilityIds: string[], extra: { skillDirs?: string[] }): void` —— 在 `agentCtx` 上注册对应工具
  - `restrictUnknownTools(agentCtx, denyNames: string[]): void` —— 只对**当前存在**的名字调 `restrict({ deny })`，逐名尝试，失败只 warn

- [ ] **Step 1: 写失败测试**（用假 `agentCtx`）

```js
const registered = []
const ctx = {
  tools: {
    register: (t) => { registered.push(t.name); return () => {} },
    definitions: () => [{ name: 'plugin_manager' }, { name: 'web_search' }],
    restrict: (cfg) => { restricted.push(cfg) },
  },
}
applyCapabilities(ctx, ['files', 'web'])
assert.deepEqual(registered, ['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch'])
// 未声明的不注册
assert.ok(!registered.includes('pwsh'))
// deny 只传存在的名字
restrictUnknownTools(ctx, ['plugin_manager', 'no_such_tool'])
assert.deepEqual(restricted[0].deny, ['plugin_manager'])
```

**Review Focus #1 的另一半**：`restrict` 传不存在的名字会整批失败（T-4 已验），所以这里必须过滤。

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

工具定义从宿主取：`files` → 参考 `@deepseek-ai/dsh-tool-fs` 的注册方式，用 `ctx.get('tools').get(name)` 拿现有全局定义再在 `agentCtx` 上注册（规格 §3.5 的"删行"语义：不注册就是没有）。`shell` 在 `process.platform === 'win32'` 时注册 `pwsh`，否则 `bash`。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): capability catalog`

### Task 10: 物化

**参考**：

| 路径 | 看什么 |
|---|---|
| `[XIANYU]` `lib/agent.js`（`setup` 段） | **`agents.create({ setup })` 的真实形状**：`setup(agentCtx)` 里 `systemPrompt.section()` + `tools.register()` + `tools.restrict({ allow })` |
| `[WX]` `lib/live/agent.js`（`agents.create` 段） | 第二份交叉验证：`meta: { cwd }` 与 `agentOptions` 的摆法 |
| `[DSB]` `src/host/roster.js:212-241` | **装配探针 `presetFits`**：`acquireScope` → `prompt.assemble` → 检查自己的 section 还在不在（本任务的自检照它写） |
| `[AT]` `lib/members.js:550-554` | `runtimeSetup` 缺失就拒绝恢复（"宁可不恢复，也不要无工具限制地恢复"） |
| `[AT]` `lib/members.js:590-592` | provider/model 双重校验（防"按 A 模型建、按 B 模型跑"） |
| `[RPT-DSB]` §7 | 为什么"完整 persona 的预设会替换掉全局 section" |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/members/materialize.js`
- Test: `plugins/dsh-vyra-agent-team/test/materialize.test.mjs`

**Interfaces:**
- Consumes: `capabilities.js`、`constants.js` 的 `IDENTITY_SECTION`
- Produces:
  - `personaHash(agent: Agent): string`（sha256 of persona + capabilities + denyTools + model）
  - `materialize(rt, teamId, agentId): Promise<AgentHandle>`；`rt` 需提供 `agents.create`、`workspaceIdOf(teamId)`、`readTeam`、`writeTeam`
  - `needsRematerialize(agent: Agent): boolean` —— `runtimeSetup === null` 或 hash 不一致

- [ ] **Step 1: 写失败测试**（假 `agents.create`）

```js
// 1) 首次物化调用 agents.create，setup 被同步调用，section 名是 agent-team:identity
// 2) 写回 sessionId 与 runtimeSetup.personaHash
// 3) 同一 agent 二次物化：复用，不新建会话
// 4) 改 persona 后 needsRematerialize === true；物化新建会话，旧会话收到一条 note（假 followup 记录）
// 5) **Review Focus #1**：persona 为空串时拒绝物化，返回 { ok:false, reason }（不允许"没有身份的 Agent"）
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

```js
const handle = await rt.agents.create({
  meta: { cwd: rt.workspacePathOf(teamId) },
  ...(agent.model ? { agentOptions: agent.model } : {}),
  setup: (agentCtx) => {
    agentCtx.systemPrompt.section({ name: IDENTITY_SECTION, order: 10100, text: () => agent.persona })
    applyCapabilities(agentCtx, agent.capabilities, { skillDirs: agent.skills })
    restrictUnknownTools(agentCtx, agent.denyTools)
  },
})
```

`setup` **必须同步返回**（T-2 结论）。若 T-2 实测为异步，改用降级方案：人格写进首条消息前缀（规格 R2）。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): materialize agents with persona and tools`

### Task 11: 活体状态

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/scheduler.js:108-113` | `isMemberAvailable`：`stopping !== true && (live === undefined || live.status === 'idle')` |
| `[AT]` `lib/members.js:1062-1071` | `activity` 的读法（`ctx.agents.get(id)?.status`） |
| `[RPT-AT]` §6.4 可借鉴点 #3 | 持久 `status` 与活体 `activity` 分层的理由 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/members/presence.js`
- Test: `plugins/dsh-vyra-agent-team/test/presence.test.mjs`

**Interfaces:**
- Produces: `activityOf(agents, sessionId): 'working' | 'idle' | 'unknown'`；`isAvailable(agent, activity): boolean`

- [ ] **Step 1: 写失败测试**

```js
// agents 为假 service：{ get: (id) => ... }
assert.equal(activityOf(fakeAgents('running'), 's1'), 'working')
assert.equal(activityOf(fakeAgents('idle'), 's1'), 'idle')
assert.equal(activityOf(undefined, 's1'), 'unknown')        // 服务缺失
assert.equal(activityOf(fakeAgents(null), 's1'), 'unknown') // 会话不在了
// 可用判定（规格 §6.1）
assert.equal(isAvailable({ stopping: false }, 'unknown'), true)  // live === undefined 也算可用
assert.equal(isAvailable({ stopping: false }, 'idle'), true)
assert.equal(isAvailable({ stopping: false }, 'working'), false)
assert.equal(isAvailable({ stopping: true }, 'idle'), false)
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): live presence`

### Task 12: 投递层

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/host/delivery.js:230-402` | **消息体渲染 + 投递主函数**：各 role 的头部文案、`createUserMessage` 的 source、`followup` vs `steer` 的分支 |
| `[DSB]` `src/host/delivery.js:385-386` | `agent.steer(...)` / `agent.followup(...)` **两行，就是全部** |
| `[DSB]` `src/host/dsh-adapter.js:945-952` | 投递后 `await ctx.sessions.flush(agent.session)` |
| `[DSB]` `src/host/tools.js:543,546` | **回执文案原文**（"do not wait or poll" / "end your turn"） |
| `[RPT-DSB]` §3（三条车道对比表） | 车道选择的判据 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/delivery.js`
- Test: `plugins/dsh-vyra-agent-team/test/delivery.test.mjs`

**Interfaces:**
- Consumes: `db.js` 的 inbox 操作、`mentions.js`（只用于消息头里的名字）、`createUserMessage`（从 `@deepseek-ai/dsh-llm` 引）
- Produces:
  - `renderDispatch({ fromName, toName, workRef, goal }): string` —— 消息头 + 正文
  - `renderReply({ fromName, workRef, text }): string`
  - `renderControl({ what, reason }): string`
  - `deliver(rt, { agent, kind, text, key }): Promise<void>` —— `kind: 'followup' | 'steer'`；失败时 `releaseInbox`

- [ ] **Step 1: 写失败测试**

```js
// 1) renderDispatch 的头部包含工作编号与"不要等待或轮询"（规格 §9.2）
assert.match(renderDispatch({ fromName: 'Lead', toName: 'Alice', workRef: '#W1', goal: '改接口' }),
  /#W1.*不要等待或轮询/s)
// 2) followup 被调用一次，带 idempotencyKey
// 3) steer 走 agent.steer，不走 followup
// 4) **Review Focus #2**：agent 正在跑时投递仍调用 followup（不调用 steer，不抛错，不丢弃）
// 5) 投递抛错 → inbox 的 claimed_at 被清、delivered_at 为空
// 6) **绝不**调用 sessionController.prompt：用假 sessionController，断言 prompt 调用次数 === 0
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

`deliver` 内部：`claimInbox` → `agent.followup(createUserMessage({ content:[{type:'text',text}], source:{ kind:'agent-team', idempotencyKey:key } }), { idempotencyKey: key })` → `markInboxDelivered`；`ctx.sessions.flush(agent.session)`。catch 里 `releaseInbox` 后重抛。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): message delivery`

### Task 13: 任务状态机

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/state.js:115-136` | `TRANSITIONS` + `transitionError` 原文（`claimed` 不直达 `completed`） |
| `[AT]` `lib/state.js:1209-1226` | `taskVisualState` 派生状态原文 |
| `[AT]` `lib/scheduler.js:114-124` | `ownedOpenTask` + `nextReadyTask`（**只取一个**：`ready.find` 不是 `filter`） |
| `[AT]` `lib/state.js:1230-1257` | `taskDepthsById` 的 DAG 列号计算（Task 16 的 `depth` 用它） |
| `[DSB]` `src/host/room-message.js:118-139` | `detectWaitCycle`：work 级循环检测 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/tasks.js`
- Test: `plugins/dsh-vyra-agent-team/test/tasks.test.mjs`

**Interfaces:**
- Produces:
  - `TRANSITIONS: Record<string, string[]>`
  - `transitionError(task, next): string | null`
  - `pickTask(team, agentId): Task | null` —— 指定给我的 pending 且依赖已满足 → 否则无主的第一个
  - `ownedOpenTask(team, agentId): Task | undefined`
  - `visualState(team, task): 'open' | 'blocked' | 'claimed' | 'running' | 'completed' | 'failed' | 'cancelled'`
  - `wouldCycle(team, fromAgentId, toAgentId): boolean` —— 沿 `parentTaskId`/assignee 链上溯
  - `unsatisfiedDependencies(team, task): string[]`

- [ ] **Step 1: 写失败测试**

```js
// 1) claimed 不能直达 completed
assert.match(transitionError({ status: 'claimed' }, 'completed'), /必须经/)
// 2) pickTask：指名优先，其次无主第一个，依赖不满足的不给
// 3) visualState：pending + 依赖未完成 → 'blocked'
// 4) **Review Focus #3** 相关：ownedOpenTask 在有 claimed 任务时返回它（阻止领新）
// 5) wouldCycle：Lead→Alice→Lead 返回 true；Lead→Alice→Bob 返回 false
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): task state machine`

---

# 阶段 D：调度与群

### Task 14: 调度器

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/scheduler.js:231-241` | 锁外快照判一次 |
| `[AT]` `lib/scheduler.js:264-267` | 锁内重读 + 再判可用 + `hasOwnTask` |
| `[AT]` `lib/scheduler.js:311-312` | **落盘 `working` 在投递之前** |
| `[AT]` `lib/scheduler.js:362-393` | **按令牌回滚**（别人抢先改了就不回滚） |
| `[AT]` `lib/scheduler.js:182-188, 273-310` | **停驻记号**原文（注意它只用 `agentId` 作 key；规格 §7.4 已改成二元组并标明是 `[G]`） |
| `[AT]` `lib/scheduler.js:397-404, 462-469` | `agent/status` → 定位团队 → `kickTeam` |
| `[AT]` `lib/state.js:443-516` | 信箱 claim / markDelivered / release 的租约实现 |
| `[DSB]` `src/host/dsh-adapter.js:1015-1107` | 单一泵 + 三待办集合 + `maxBatch=64` |
| `[DSB]` `src/host/dsh-adapter.js:769-1011` | `dispatchClaimedWork` 全流程 |
| `[RPT-DSB]` §4 / `[RPT-AT]` §5 | 调度器的整体设计说明 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/scheduler.js`
- Test: `plugins/dsh-vyra-agent-team/test/scheduler.test.mjs`

**Interfaces:**
- Consumes: `keyed-queue.js`、`tasks.js`、`delivery.js`、`members/materialize.js`、`members/presence.js`、`state/team.js`、`state/db.js`
- Produces:
  - `createScheduler(rt): { kick({ teamId? }): void; kickAgent(teamId, agentId): void; dispose(): void }`
  - 内部导出 `__dispatchTo(rt, teamId, agentId)` 供测试直接调用

- [ ] **Step 1: 写失败测试**

```js
// 1) 派单事务全链路：pending 任务 → claimed → 投递成功 → 状态 working
// 2) **Review Focus #3**：两个 idle 边并发到达同一 agent → 只派一单（假 deliver 计数 === 1）
// 3) 投递失败 → 任务回到 pending、attempt 回退、spawnError 写入
// 4) 投递失败的令牌回滚：若在投递期间任务被别处改成新 attemptId，则不回滚（用钩子注入）
// 5) 停驻记号：第二次 idle 边不再派单（成员两轮闲置用例，规格 §7.4 的 [G] 升级点）
// 6) 物化失败 → spawnError 被写、任务回 pending
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**（严格按规格 §7.3/§7.4 的伪代码；锁内只落盘，锁外投递）

`kick({ teamId })`：清空待办集合后，对每个 agent 调 `scheduler.kickAgent`。`kickAgent` → `keyedQueue.run(teamId+'\0'+agentId, () => __dispatchTo(...))`。

**事件绑定**在 Task 16 的 `index.js` 里做，本任务只导出函数。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): dispatcher with serialization, parking, token rollback`

### Task 15: 群会话逻辑

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/host/prompt.js:100-106` | relay 会话的硬编码指令（**我们不要 relay 会话的理由就在这**：它要跑一轮模型） |
| `[DSB]` `src/host/room-message.js:83-111` | `resolveUserInvite` / `classifyBotGroupSpeech` / **零回声**原文 |
| `[DSB]` `src/host/groups.js:133` | `isPass` 正则（只作兜底） |
| `[DSB]` `src/host/groups.js:2816-2859` | `openingCall`：一帖分类成 visible/invite/call/result |
| `[RPT-DSB]` §6 | 群聊机制 + 三条坑 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/group.js`
- Test: `plugins/dsh-vyra-agent-team/test/group.test.mjs`

**Interfaces:**
- Consumes: `mentions.js`、`delivery.js`
- Produces:
  - `whoAnswers(team, mentions: string[]): string[]`
  - `onUserMessage(rt, teamId, text): Promise<{ answeredBy: string[] }>` —— 解析 @ → 判定 → 为每个应答者建 work 并投递
  - `postToGroup(rt, teamId, agentId, text): Promise<void>` —— 成员发言进群（零回声）
  - `isPass(text: string): boolean` —— 仅作兜底

- [ ] **Step 1: 写失败测试**

```js
// 1) 无 @ → 只有 Lead 答
assert.deepEqual(whoAnswers({ leadId: 'a_lead', agents: {} }, []), ['a_lead'])
// 2) 有 @ → 被 @ 的人答
// 3) @ 了不存在的人 → 回退给 Lead 并带一条提示
// 4) **零回声**：postToGroup 的正文含 @Alice，但不产生任何新 work（db 里 work 数不变）
// 5) 成员 PASS → 不写 group 事件，写 pass 事件
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): admin-first group routing with zero echo`

### Task 16: 快照

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/snapshot.js:1-9` | **"磁盘真相 + 活体补丁"的设计注释**（一句话说清为什么快照要在服务端组装） |
| `[AT]` `lib/snapshot.js:102-141` | 快照字段组装原文 |
| `[AT]` `lib/state.js:1209-1226` / `:1230-1257` | 派生状态 + 依赖深度 |
| `[RPT-AT]` §6.4 | 字段清单与徽标判定 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/snapshot.js`
- Test: `plugins/dsh-vyra-agent-team/test/snapshot.test.mjs`

**Interfaces:**
- Consumes: `state/team.js`、`state/db.js`、`tasks.js`、`members/presence.js`
- Produces:
  - `snapshot(rt, teamId): Promise<Snapshot>`，`Snapshot` 形状严格按规格 §10.4
  - `snapshotRevision(snap): string` —— 用于 ETag（对快照关键字段做 sha256）

- [ ] **Step 1: 写失败测试**

```js
// 1) 磁盘真相：team 里有 2 个 agent、1 个任务 → 快照里都有
// 2) **活体覆盖**：agents.get 说 running → activity === 'working'，即使磁盘 status 是 idle
// 3) 派生：任务的 state 来自 visualState，depth 来自依赖链
// 4) progress：2 个任务 1 完成 → 50
// 5) revision：内容不变两次调用 revision 相同；改一个字段 revision 变
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): server-side snapshot`

### Task 17: HTTP 路由

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/web-routes.js:92-117` | **鉴权栅栏原文**：`gate.requestRejection(req)`，无 gate 回 503 |
| `[AT]` `lib/index.js:170-201` | 路由注册 |
| `[AT]` `lib/index.js:490-495` | `ctx.on('internal/service')` 惰性重试（服务晚于插件就绪） |
| `[AM]` `index.js:71-91` | `ctx.inject(['webServer'], …)` 的写法与**为什么不能直接 `ctx.get`** |
| `[AM]` `client.js:10-31` | 客户端 `call()` 的防御性解析（半启动时宿主返回纯文本） |
| `[RPT-AT]` §6.1 | 路由清单与鉴权坑 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/web-routes.js`
- Test: `plugins/dsh-vyra-agent-team/test/web-routes.test.mjs`

**Interfaces:**
- Consumes: `snapshot.js`、`scheduler.js`、`state/*`
- Produces:
  - `createRoutes(rt): { handle(op: string, body: object, req): Promise<unknown> }` —— op 表：`snapshot`、`list-teams`、`create-team`、`save-agent`、`delete-agent`、`halt`、`create-task`、`cancel-task`、`send-user-message`
  - `registerRoutes(ctx, rt): void` —— `ctx.inject(['webServer'], owner => owner.effect(...))`，注册 `GET /api/agent-team/snapshot` 与 `POST /api/agent-team/<op>`
  - 错误信封：`{ ok: true, value }` / `{ ok: false, error: { code, message } }`

- [ ] **Step 1: 写失败测试**（直接调 `handle`，起一个 stub server 测 ETag）

```js
// 1) 未知 op → code === 'unknown-op'
// 2) 参数校验失败 → code === 'invalid'
// 3) **Review Focus**：GET snapshot 带 if-none-match 命中 → 304 且 body 为空
// 4) T-6 结论：无 connection → 503；有 connection 且 requestRejection 返回 401 → 401
// 5) 写操作在只读模式 → code === 'read-only'
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现**

鉴权栅栏放最前：`const gate = rt.ctx.get('connection'); if (!gate) return 503; const r = gate.requestRejection(req); if (r) return r`。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): authed http routes`

### Task 18: 宿主入口装配

> **从 Task 3 评审带入的约束：入口必须接住"对方退出后本窗口恢复写权"。**
> `lock.js` 导出里**没有** `refresh`（规格 §13 伪代码写了"定期检测对方退出 → 接管"，本任务之前一直没人实现）。`acquire()` 是快照，"继续尝试"要靠调用方轮询。入口装配时要么定时重试 `acquire`，要么在用户触发写操作时先重试一次 `acquire` 再判。
> 同时 Task 25 的 README 必须给用户一条**可操作的"重置锁"步骤**（`删除 $DSH_HOME/agent-team/state.lock`）——pid 复用场景下 `READ_ONLY_REASON` 的文案是误导的（它说"另一个窗口正在管理"，真因可能是持有者崩了）。

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/host/index.js:95, 105-124` | **模块装配模式**：`MODULES` 数组逐个 `install(rt)`，共享 `rt`，模块互不 import |
| `[DSB]` `src/host/entry.js` | `inject` 声明单独一个文件、不放进主入口的写法 |
| `[AM]` `package.json` + `cordis.patch.yml` | 包元数据与 patch 行的形状 |
| `[AT]` `lib/index.js:38-40` | 服务键双名兜底（`['webServer','httpServer']`）——rc.5 只有一套，**不需要** |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/index.js`
- Create: `plugins/dsh-vyra-agent-team/package.json`
- Create: `plugins/dsh-vyra-agent-team/cordis.patch.yml`
- Test: `plugins/dsh-vyra-agent-team/test/index.test.mjs`

**Interfaces:**
- Consumes: 全部前述模块
- Produces: `export const inject = ['tools','systemPrompt','sessions','sessionController','workspaceRegistry']`；`export function apply(ctx, config)`

- [ ] **Step 1: 写失败测试**（用 stub ctx）

```js
// 1) inject 只含那 5 个，不含 agents/agentPresets/connection/webServer
// 2) apply 后 rt 上有 scheduler / routes / tools
// 3) agent/status idle 边 → scheduler.kickAgent 被调用（假 ctx.on 记录监听）
// 4) ctx.effect 收到 disposer（卸载时清监听）
```

- [ ] **Step 2: 运行，确认失败**

- [ ] **Step 3: 实现 + 写 `package.json` 与 `cordis.patch.yml`**

`cordis.patch.yml`：
```yaml
- insert:
    - id: agent-team
      name: dsh-vyra-agent-team
```
`package.json` 照 `plugins/vyra-agent-manager/package.json` 的字段结构（`type: module`、`exports` 含 `./client`、`dsh.bundle.patch`、`dsh.client.platform: web`）。

- [ ] **Step 4: 运行，确认通过**

- [ ] **Step 5: 提交** `feat(agent-team): host entry`

---

# 阶段 E：工具与 UI

### Task 19: Lead 工具

**参考**：

| 路径 | 看什么 |
|---|---|
| `[DSB]` `src/host/tools.js:621-751` | `delegate_work` 完整定义：参数、回执、循环拒绝、群分支 |
| `[DSB]` `src/host/tools.js:1004-1052` | `stop_bot` 的停止原因投递（对应 `team_halt`） |
| `[AT]` `lib/tools.js:795-1145` | `agent_teams_create` / `approve` 的参数形状（P1 的 staging 会用） |
| `[RPT-AT]` 附录 C | 14 个工具的签名级表格 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/tools/lead.js`
- Test: `plugins/dsh-vyra-agent-team/test/tools-lead.test.mjs`

**Interfaces:**
- Produces: `leadTools(rt): ToolDefinition[]` —— `team_list`、`team_delegate`、`team_status`、`team_halt`

- [ ] **Step 1: 写失败测试**

```js
// 1) team_delegate 返回的回执含 work 编号与"不要等待或轮询"（规格 §9.2）
// 2) team_delegate 目标是自己 → 拒绝
// 3) team_delegate 造成循环 → 拒绝并说明
// 4) **Review Focus #5**：halt 后再 delegate → 拒绝（code 'halted'）
// 5) team_halt 不返回错误，并把未完成任务标 cancelled
```

- [ ] **Step 2: 运行，确认失败** → Step 3 实现 → Step 4 通过
- [ ] **Step 5: 提交** `feat(agent-team): lead tools`

### Task 20: 成员工具

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/state.js:147-187` | `activateTaskAttempt` / `beginTaskAttempt` / `invalidateTaskAttempt`（attempt 代数与令牌） |
| `[AT]` `lib/tools.js:1750` | `agent_teams_update_task`：stale attempt 拒绝 + 终态不可变但可追加证据 |
| `[AT]` `lib/members.js:145-168` | `classifyMemberFailure` 的三条件与（迟到错误不许改写任何人） |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/tools/member.js`
- Test: `plugins/dsh-vyra-agent-team/test/tools-member.test.mjs`

**Interfaces:**
- Produces: `memberTools(rt): ToolDefinition[]` —— `team_update`、`team_post`、`team_ask`

- [ ] **Step 1: 写失败测试**

```js
// 1) attempt_id 不匹配 → 拒绝，message 含 'stale'
// 2) status 非法转移 → 拒绝（claimed 直达 completed）
// 3) team_post 走 group.postToGroup，零回声
// 4) team_post({ pass: true }) 不写 group 事件
// 5) team_ask 产生子 work，且 from 是提问者
```

- [ ] **Step 2: 运行，确认失败** → Step 3 实现 → Step 4 通过
- [ ] **Step 5: 提交** `feat(agent-team): member tools`

### Task 21: 工具注册与作用域隔离

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/capabilities.js:84-87` | member 的 `restrict({ deny: <lead 专属工具名> })` |
| `[AT]` `lib/tool-names.js:2-12` | 工具名登记与可见性分组 |
| `[DSB]` `src/host/tools.js:1836-1946` | **共享定义 + 按 scope 注册**（Lead 与 Member 各注册自己那份） |
| `[DSB]` `src/host/tools.js:2290-2308` | `ctx.tools.guard(...)` 在**执行层**再兜一次底 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/tools/index.js`
- Modify: `plugins/dsh-vyra-agent-team/lib/members/materialize.js`（在 `setup` 里注册成员工具，并对 Lead 会话注册 Lead 工具）
- Test: `plugins/dsh-vyra-agent-team/test/tools-scope.test.mjs`

**Interfaces:**
- Produces: `installToolsFor(agentCtx, role: 'lead' | 'member', rt)` —— lead 得到 4 个 lead 工具 + 3 个 member 工具；member 只得到 3 个

- [ ] **Step 1: 写失败测试**

```js
// Lead 会话：注册了 team_delegate，未注册 team_ask 之外的冲突
// Member 会话：**没有** team_delegate / team_halt
// 两层：deny 名单里含 lead 专属工具名（且只含存在的名字）
```

- [ ] **Step 2: 运行，确认失败** → Step 3 实现 → Step 4 通过
- [ ] **Step 5: 提交** `feat(agent-team): scoped tool registration`

### Task 22: 客户端徽标纯函数

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/client/ActivityPanel.js:124-139` | `memberStateLabel` 的**短路顺序原文**（本任务逐条照抄顺序） |
| `[AT]` `lib/client/ActivityPanel.js:107-113` | `taskTone` 配色键 |
| `[AT]` `lib/state.js:1209-1226` | 视觉状态与持久状态的分层 |
| `[RPT-AT]` §9.1 | 徽标清单与"必须优先用活体 activity"的纪律 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/client/badges.js`
- Test: `plugins/dsh-vyra-agent-team/test/client-badges.test.mjs`

**Interfaces:**
- Produces: `agentBadge(agent, tasks): { id, tone }`、`taskBadge(task): { id, tone }`，id 集合按规格 §10.3

- [ ] **Step 1: 写失败测试（短路顺序逐个钉）**

```js
// 顺序：working > failed > waiting > delivered > pending > unassigned > removed
assert.equal(agentBadge({ activity: 'working', status: 'idle' }, [{ status: 'failed' }]).id, 'working')
assert.equal(agentBadge({ activity: 'idle' }, [{ status: 'failed' }]).id, 'failed')
assert.equal(agentBadge({ activity: 'idle' }, [{ status: 'pending', state: 'blocked' }]).id, 'waiting')
assert.equal(agentBadge({ activity: 'idle' }, [{ status: 'completed' }]).id, 'delivered')
assert.equal(agentBadge({ activity: 'idle' }, [{ status: 'pending', state: 'open' }]).id, 'pending')
assert.equal(agentBadge({ activity: 'idle' }, []).id, 'unassigned')
assert.equal(agentBadge({ activity: 'unknown', status: 'removed' }, []).id, 'removed')
// claimed 与 running 必须分开
assert.equal(taskBadge({ status: 'claimed' }).id, 'claimed')
assert.equal(taskBadge({ status: 'in_progress' }).id, 'running')
```

- [ ] **Step 2: 运行，确认失败** → Step 3 实现 → Step 4 通过
- [ ] **Step 5: 提交** `feat(agent-team): status badges`

### Task 23: 客户端数据通道

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `lib/client/activity-monitor.js:170-307` | **拉取循环原文**：ETag 条件请求、304 短路、`stillPublished()` 守卫、热/冷档位自适应 |
| `[AM]` `client.js:1276-1342` | 反面教材：只有"操作后重载 + 窗口聚焦重载"，没有轮询（**这就是我们要补的缺口**） |
| `[RPT-AT]` §6.2 | 拉取循环的六条行为 |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/client/data.js`
- Test: `plugins/dsh-vyra-agent-team/test/client-data.test.mjs`

**Interfaces:**
- Produces: `createTeamClient({ fetchImpl, baseUrl })` → `{ snapshot(etag), call(op, body), poll({ onData, intervalMs }) }`

- [ ] **Step 1: 写失败测试**

```js
// 1) 带 etag 发 if-none-match；304 时 onData 不被调用
// 2) 200 时 onData 收到快照，且 etag 被记住
// 3) stillPublished 守卫：请求发出后本地已有更新的 etag → 304 被丢弃
// 4) 网络错误不抛给 onData，而是走 onError 并保持轮询
```

- [ ] **Step 2: 运行，确认失败** → Step 3 实现 → Step 4 通过
- [ ] **Step 5: 提交** `feat(agent-team): client polling with etag guard`

### Task 24: 客户端面板

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AM]` `client.js`（`__ModuleLoader__.load` 段 + `apply(ctx)` 的 slot 注册） | 客户端 bundle 的形状与 slot 注册写法 |
| `[AM]` `client.js:834-885` | `AgentCard` 的两类卡片差异（系统预设 vs 自建） |
| `[AM]` `test/client.test.mjs` | **测试用的 `__ModuleLoader__` stub**（本任务的测试直接照它搭） |
| `[AT]` `lib/client/ActivityPanel.js:46-55, 503-508` | 面板三形态与尺寸持久化（P1 用） |
| `[RPT-AM]` §6 | agent-manager 面板的四个明显不足（我们要避开） |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/lib/client/panel.js`
- Create: `plugins/dsh-vyra-agent-team/lib/client/locales.js`
- Create: `plugins/dsh-vyra-agent-team/lib/client/index.js`
- Test: `plugins/dsh-vyra-agent-team/test/client-panel.test.mjs`

**Interfaces:**
- Consumes: `data.js`、`badges.js`
- Produces: 客户端 `apply(ctx)`，注册 `sidebar.panellist`（id `agent-team`）与 `main`（key `agent-team`）

- [ ] **Step 1: 写失败测试**（照 `plugins/vyra-agent-manager/test/client.test.mjs` 的 `__ModuleLoader__` stub 方式）

```js
// 1) bundle 以 'dsh-vyra-agent-team' 注册
// 2) 导出的 __internal.renderAgentCard 对三种状态产出正确的徽标 class
// 3) 空团队时渲染"还没有团队"引导，而不是空白
```

- [ ] **Step 2: 运行，确认失败** → Step 3 实现 → Step 4 通过
- [ ] **Step 5: 提交** `feat(agent-team): team panel`

---

# 阶段 F：收口

### Task 25: 打包、README、A 系列验收

**参考**：

| 路径 | 看什么 |
|---|---|
| `[AT]` `README_ZH.md` / `[DSB]` `README.md` | 安装段、能力表、已知限制的写法 |
| `[AM]` `package.json` | `exports` / `files` / `dsh` 三个字段的完整形状 |
| `[AT]` `lib/index.js:202-257` | `halt` 路由的 `sessionId + teamId` 双校验（P2 恢复用） |

**Files:**
- Create: `plugins/dsh-vyra-agent-team/README.md`
- Create: `plugins/dsh-vyra-agent-team/test/e2e-p0.mjs`（真宿主，A-1/A-2/A-3）
- Modify: `plugins/dsh-vyra-agent-team/package.json`（`scripts.test` 汇总全部测试）

- [ ] **Step 1: 写 A-1 断言：建团队 → 派活 → 成员跑完 → Lead 被叫醒**

Expected: `events.jsonl` 里 `dispatch` / `settle` / `reply` 三条齐全。

- [ ] **Step 2: 写 A-2 断言：并发两个成员**

Expected: 两个 `activity` 同时为 `working`，各自 `currentTask` 不同，`db` 里无重复 running work。

- [ ] **Step 3: 写 A-3 断言：状态灯与真实状态一致**

Expected: 派活 1s 内面板快照变"工作中"；跑完变"已交付"；重启进程后仍"已交付"。

- [ ] **Step 4: 全量测试**

Run: `node --test plugins/dsh-vyra-agent-team/test/*.test.mjs`
Expected: 全绿；probes 与 e2e 需 `DSH_PROBE=1` 才跑。

- [ ] **Step 5: 写 README（安装、能力、边界、与 ds-bot/agent-manager/agent-teams 的关系）并提交**

```bash
git add plugins/dsh-vyra-agent-team
git commit -m "feat(agent-team): P0 complete"
```

---

## 自审记录

- **参考覆盖**：26 个任务全部带「参考」表，指向 `[DSB]` / `[AT]` / `[AM]` / `[XIANYU]` / `[WX]` 的具体文件:行号，或 `[RPT-*]` 的对应小节。执行者不必自己找"这段设计是哪来的"。
- **规格覆盖**：§3（Task 2–6）、§4（Task 10、11）、§5（Task 12）、§6（Task 13）、§7（Task 7、14）、§8（Task 8、15）、§9（Task 19–21）、§10（Task 16、17、22–24）、§11 P0（全部）、§12（Task 3、17、19 的失败分支）、§13（Task 2、3）、§14（每个任务的测试步）。规格 §11.1 的 T-1~T-6 是阶段 A。
- **未覆盖的规格条目**：P1/P2/P3 的内容（关系图、staging、重启对账、多层级）**不在本计划**——它们是下一份计划。
- **Review Focus 落点**：#1 → Task 4（重名）+ Task 8（名字解析）+ Task 9（deny 过滤）+ Task 10（空 persona）；#2 → Task 12；#3 → Task 14；#4 → Task 5；#5 → Task 6、19。
- **复制纪律**：`[AT]` 的 `harness-compat.js` 一行都不抄；`[AT]` 的 `sanitizeKey` 不抄（Task 4 已注明理由）；`[DSB]` 的 `parts.js` / `groups.js` / 千行 `switch` 不抄。
