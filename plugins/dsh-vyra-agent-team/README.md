# dsh-vyra-agent-team

一个 Lead + N 个常驻成员的 Agent 团队：`@` 指挥、并行派活，面板上看得到真实运行状态。

```sh
dsh plugin --profile web add dsh-vyra-agent-team
```

> **P0 状态（请先读这段）**
>
> 装配层、调度器、面板、工具、群聊都已落地，但 **P0 的"一个成员跑完、结果回到 Lead"这条闭环
> 在真宿主上走不通**：`team_update` 能让任务变成 `completed`，但**没有任何代码在任务完成时结算
> work、也没有任何代码把结果回递给 Lead**（`lib/**` 里没有 `settleWork(done)` 的调用点）。
> ✅ **A-1 / A-2 的"跑完 → 回到 Lead"现在是通的**：真宿主 e2e 7/7 全绿（`db7700a`）。
>
> 能用的部分：建团队、派活（成员会话真的会建出来，带人格与正确的工具面）、群聊、`@` 指令、
> 面板快照与 ETag、`team_status` / `team_list` / `team_halt`。详见
> [§已知限制](#已知限制) 与 [§人工验收清单](#人工验收清单)。

---

## 这是什么

一个 DeepSeek Harness 插件：在**一个窗口**里维持一支常驻的 Agent 团队（一个 Lead + 若干成员），
成员是真实的 Host 会话（`agents.create`），有自己的人格段与工具面；Lead 用 `team_delegate` 派活，
成员用 `team_update` / `team_post` / `team_ask` 上报、发言、提问，群聊里可以用 `@名字` 点名。

## 和另外三个的关系：为什么还要有第四个

这四个东西听起来都用"agent 团队"这个词，但它们解决的是**不同层**的问题：

| 名字 | 它是什么 | 它管什么 | 它不管什么 |
|---|---|---|---|
| **ds-bot** | 一套完整的机器人产品（多平台接入、会话、插件生态） | "怎么把 agent 接进各个聊天平台、怎么运营一大堆会话" | 进程内的团队协作模型（谁向谁派活、派了几代、结果怎么回） |
| **vyra-agent-manager** | DSH 的 **Agent 预设**管理器 | "新会话以谁的身份开始"：prompt / 工具 / 技能的打包与安装 | 会话之间怎么协作；它管理的是**定义**，不是**关系** |
| **dsh-agent-teams** | 宿主的另一套团队实现（`dsh-agent-team` + `team_task_*` 工具） | 任务板存在 **Lead 会话的日志**里，靠会话本身承载团队状态 | 进程级数据根目录、跨窗口的写权、独立于会话生命周期的账本 |
| **本插件（dsh-vyra-agent-team）** | 一个**进程内、文件落盘、可多人窗口共享**的团队运行时 | 团队名册（JSON）、协调账本（SQLite work/inbox）、事件账本（jsonl）、派活代数（attempt 令牌）、写权（`state.lock`） | 群聊平台接入（那是 ds-bot 的活）；预设管理（那是 agent-manager 的活） |

**为什么还要有第四个**：前三个都不提供"**跨窗口、跨重启都还在**的团队协作状态"。ds-bot 是产品层，
agent-manager 管的是定义，宿主自带的 agent-teams 把状态放在**一条会话的日志**里——那条会话被删、
窗口关掉、或者你想两个 DSH 窗口同时看同一支团队时，它的状态就没了或者分叉了。本插件把
名册 / 账本 / 事件三个真相源落到 `$DSH_HOME/agent-team/` 下的文件上，用一把 `state.lock` 选出
唯一写者；于是"关掉窗口再打开，团队还在那里，面板上的数字还是真的"。

一句话取舍：**你要的是"能装在一起的一套产品"→ ds-bot；"一堆可选的 Agent 人格"→ agent-manager；
"宿主的原生团队"→ dsh-agent-teams；"一个能反复用、关了还在、两个窗口一起看的团队"→ 本插件。**

## 安装

**DSH Web（默认）**

```sh
dsh plugin --profile web add dsh-vyra-agent-team
```

**DSH Desktop**

```sh
dsh plugin --profile desktop add dsh-vyra-agent-team
```

**从本仓库源码**

```sh
git clone https://github.com/lanxiake/dsh-vyra-plugins.git
dsh plugin --profile web add ./dsh-vyra-plugins/plugins/dsh-vyra-agent-team
```

升级 / 卸载：

```sh
dsh plugin --profile web update dsh-vyra-agent-team
dsh plugin --profile web remove dsh-vyra-agent-team
```

安装后**重启 DSH Web**（或 Desktop 应用）生效。面板在左侧栏的 "Agent 团队" 里；第一次打开时
没有团队，用面板上的 "新建团队" 建一个，然后把 Lead 加到会话里（Lead 是团队里的第一个会话）。

**数据在哪**：`$DSH_HOME/agent-team/`（`DSH_HOME` 通常是 `~/.dsh`）。可以用 `cordis.patch.yml` 里的
`config.dataRoot` 改到别处。升级只替换插件安装目录，不碰这个数据目录。

**锁**：写权在 `$DSH_HOME/agent-team/state.lock` 上。谁持有它，谁就是本窗口的写者；其它窗口是只读的
（正常的，不是故障——见 [§故障排查](#故障排查)）。

## 能力表

### Lead 工具（4 个）

| 工具 | 干什么 |
|---|---|
| `team_list` | 列出名册：成员、状态、名下任务；以及可配置的能力目录 |
| `team_status` | 看一眼团队的现状与进度（有字节上限，超大时自动分页） |
| `team_halt` | 停掉整支团队（不再派活） |
| `team_resume` | 恢复一支被停掉的团队 |
| `team_plan` | 改派活计划（任务依赖图） |
| `team_approve` | 审批一个待批的团队阶段 |

### 成员工具（5 个）

| 工具 | 干什么 |
|---|---|
| `team_update` | 上报手上这条活的进度（`pending → claimed → in_progress → completed/failed`）；**必须带派活消息里的 attempt 令牌** |
| `team_post` | 往群里说一句（可以 `@名字`）；不建 work，零回声 |
| `team_ask` | 向团队里另一个 Agent 提一个具体问题（回答作为新活的成果回来） |
| `team_cancel` | 取消自己手上这条活 |
| `team_delegate` | **成员也能往下派活**（2026-12-11 起）：发现"这件事得找审核看"就直接派，不必等 Lead 转一遍 |

Lead 也有全部 5 个成员工具（共 12 个）；成员**看不到** Lead 的 6 个专属工具——这是隔离的第一层
（定义**根本没注册**），第二层是执行层的 `tools.guard`。

### 派活层数上限：2 层

```
用户 → 成员 A（第 1 层）→ 成员 B（第 2 层）→ ✗
```

Lead **不占层**。第 2 层的成员再派就被拒，文案会让他自己把活干完（`team_update` 那条任务会话
是他自己的，不跟别人抢上下文）。设这道闸是因为 `wouldCycle` 只防**环**（A→B→A），不防**链**
（A→B→C→D…）—— 一条"D 觉得还得找人"的活能一路往下开，每层都是一次真实的 LLM turn。
确实需要配合时用 `team_ask` 或 `team_post`。


### 面板

| 区块 | 内容 |
|---|---|
| 成员卡 | 名字、角色、模型；徽标（工作中 / 失败 / 等待 / 已交付 / 待执行 / 待派工 / 已离队）、进度条、当前任务、未读数 |
| 任务列表 | 状态、负责人、依赖、证据（可折叠）。`evidence` 是**数组**，`listOf()` 读得到 —— 以前写着"它是对象不是数组、折叠区看不到内容"，那个理由是**反的**：当时 `newTask` 根本不写 `evidence`，字段**不存在**（fix round 8 补上了它，见 §已知限制） |
| DAG | 任务依赖图（深度分列）；**含环时降级成一列**并在 `cycleTaskIds` 里点名 |
| 群聊 / 通知 | 群历史、`@` 点名、控制消息；对话尾部有「某某正在处理… 已处理 N 秒」的状态条（与 DSH 子 Agent 的 running 行同一个意思） |
| 工作区 | 每个团队一个目录，并**登记进宿主的 Workspace**；会话按「团队名 · 成员名」命名并挂进该 Workspace |
| 模型 | Bot 默认「跟随宿主」；设置页可改宿主的默认模型，Bot 编辑器可单独指定；模型的 provider 由宿主插件提供，没有目录时给空态说明 |
| 错误 / 空 / 加载 | 每种都有独立视图（`read-only`、`team-not-found`、`409` 等） |

**一轮失败会自己收尾**：模型报错退出（`turn/end` 的 `reason.kind = 'error'`）时，这条会话上
正在跑的任务会被判 `failed`，原因（宿主的原话）显示在任务行上，名额随即释放 ——
不会出现"任务永远 `in_progress`、Bot 的并发名额被永久占住"。用户主动中止（`aborted`）
不算失败，正常结束（`stop` / `tool-calls`）也不动。

面板每秒轮询一次 `/api/agent-team/snapshot/<teamId>`，用 ETag/304 避免无变化的重复渲染。

### 群聊与 `@` 指令

- 在群输入框里说话：`@Alice 看一下这个` 只派给 Alice；`@all` 广播；不写 `@` 由 Lead 接。
- 成员用 `team_post` 发言，可以用 `@` 点名别人。
- 群消息不会回声成 work（"零回声"），所以不会出现"群里说一句，大家各开一轮"的放大。

## 已知限制（P0）

**这一节是清单，不是免责声明。** 每条都能在源码里找到对应的位置。

| 限制 | 事实 | 影响 / 什么时候修 |
|---|---|---|
| **A-1 闭环**（✅ 已修，`db7700a`） | `230e206` 让**任务到达终态**时结算它的 work 并回递 Lead，但真宿主上仍然不动 —— 根因是 `settleAndReply` 里 `rt.db()` **漏了 `await`**（拿到 Promise，`getWork` 是 `undefined`，异常被自己的宽 catch 吞成一行 warn）。`db7700a` 修掉之后 `t02` 转绿。`c36bd19` 又把那个宽 catch 收窄：**调用形状错必须抛**，只有可重试的运行期错误才降级 | 现在 `test/e2e-p0.mjs` 的 `t02` 是绿的 |
| **名册 `completed` 与 work `done` 之间没有跨存储事务** | 名册写在团队锁里（JSON），work 写在账本里（另一个 SQLite 连接），**两者不是一个事务**。所以存在一个**方向安全**的中间态：名册已 `completed`、账上还 `running`。反过来（先结算 work 再写名册）不安全：成员会被判 idle 而把同一单干两遍 | **这是允许的中间态，不是 bug**；面板/对账应以名册为准判断"活干完了"，以账本判断"还能不能再派" |
| **P0 不做关系图** | 面板只有任务的 DAG（依赖），没有"谁向谁汇报 / 谁问过谁"的关系图 | P1 |
| **P0 不做 staging 审批（Q5）** | 新建团队的 `phase` 直接写 **`running`**（没有 `staged` 这一步，也就没有"审批通过才开工"）。名册里 `staged` **没有任何代码写它**；`staged` 只作为**兼容分支**存在（若手工把 `phase` 改成它，派活与成员的发言/提问都会被拒为 `team-staged`） | 直接可用；P1 若做审阅流程再补写者 |
| **`stopping` 没有写入者** | 名册里的 `stopping` 字段**没有任何代码写它**（`materialize` 明确不写，注释里说明了理由）；它恒为 `false` | 不要靠它判断"正在停"；P1 若做"优雅停止"再补写者 |
| **账本整读有上限** | 每次快照都**整读**一遍 `events.jsonl`（`messageCount` 要"一共发生过多少件事"，只看尾部算不出来）。实测膝点：~100k 事件 / 58MB ≈ 285ms | 团队几十人 / 几万条事件以内够用；再大要改 `state/events.js` 的分页或增量（P1） |
| **单写者** | 整个数据根只有一个写者（`state.lock` 的持有者）。其它窗口只读：写操作回 `read-only`（409），读面照常 | 正常形态，不是故障。换写者：关掉持有窗口，其它窗口 15 秒内（`writeRetryMs`）自动接管 |
| **重置锁** | 持有者崩溃/被杀后，锁文件还在。pid 复用（新进程恰好拿到同一个 pid）时，只读窗口看到的提示"另一个窗口正在管理"是**误导**的。**手动重置**：<br>1. 关掉**所有** DSH 窗口；<br>2. 删除 `$DSH_HOME/agent-team/state.lock`；<br>3. 重新打开任意一个窗口（它就是新写者）。<br>Windows PowerShell：`Remove-Item "$env:USERPROFILE\.dsh\agent-team\state.lock"` | 只在确认没有别的窗口在用时做 |
| **`MAX_AGENTS_PER_TEAM` 未强制** | 常量存在，但**建成员 / 物化时没有校验**——可以加超过上限的成员 | P1 |
| **`setup-skipped` 降级** | 如果宿主在 `agents.create` 里**不跑** `setup`，会话建出来了但人格段 / 能力工具 / 团队工具**一个都没挂上**。物化结果会带 `degraded: ['setup-skipped']` 并告警 | 只在宿主行为变化时出现；出现就说明工具面是空的 |
| **成员工具面依赖能力声明** | `capabilities: []` 的成员**没有**能力工具（`read`/`write`/`pwsh` 等），只有三个团队工具。这是合法状态（`degraded: ['no-capabilities']`），但"它怎么什么都不会"是常见困惑 | 在面板给成员加能力，或接受"只说话不干活" |
| **`denyTools` 不认能力 id** | 写 `denyTools: ['files']` 不会生效（服务端没有"能力"这个可屏蔽对象）；要屏蔽一项能力请从 `capabilities` 里删掉它。物化会给出 `ignored-deny` 告警 | 见 [§故障排查](#故障排查) |
| **重启后活体层是 `unknown`** | `activity` 来自宿主的注册表（活体），新进程里没有旧会话 → 重启后所有成员 `activity: 'unknown'`、徽标按名册算 | 诚实值，不是 bug；任务 `completed` 这类**已交付事实**仍然保留 |
| **日常对话共用一个会话，任务各开一个**（2026-12-04） | 用户在群里/私聊里说的话（`kind: 'chat'`）**永远复用成员的前台会话**；只有真正派出去的活（`kind: 'task'`）才新建会话，会话名 = 「Agent 名 · 任务名」（`agent-team-task-<任务号>-<名字哈希>`）。同一成员的主对话一次最多一条在跑（连发两句话按顺序在同一会话里被回答），并发上限对**任务**生效 | 用户能看到的差别：同一个 Bot 的 N 条任务各自独立上下文；任务会话在宿主的 Workspace 里能看到 |
| **常驻岗位是"心跳"，不是"常驻进程"**（2026-12-11） | 宿主的 Agent 是**回合制**的：投一条消息 → 跑一个 turn → `idle`。所以「持续运行」的实现是每 `everyMs` 叫醒它一次跑一轮巡检，跑完照常歇下 —— 两轮之间的空档是"歇一下"，不是"下班了"。硬造 `while(true)` 会跟宿主的 inbox / 租约 / 写权打架 | 面板「设置」里改 `duty.everyMs`；间隔下限 1 分钟、上限 24 小时，默认 5 分钟。**每次心跳都会真的烧一轮 token**，所以没事时它必须沉默（`quiet: true`） |
| **心跳只解 idle，不排队** | `duty` 只在成员 `status === 'idle'` 时叫醒它。上一轮巡检没跑完、被 `blocked`/`paused`、团队 `staged` 或本窗口只读，**一律不叫** | 这是防堆积与防空转的三道闸，见 `lib/duty.js` 的 `shouldWake` |
| **主对话靠"发言"判定已答** | Bot 回话走 `team_post`，收尾本该走 `team_update`；真实模型常常只做前者。闲置边现在按"它在这个团队里发过言 + 信箱已空"自动收尾（`group.js` 的 `settleAnsweredChatTasks`） | 副作用：一次发言之后紧接着的派活如果还没进信箱，可能被当成"这一轮答完了"。判据里有"信箱必须为空"，所以只在**一轮真的跑空之后**才会收尾 |

## 验收清单（人工）

> 这些**必须在真 GUI / 真宿主里**看一眼，自动化只能覆盖到"接口层面"。每条的"为什么不能自动"写在后面。

| # | 检查项 | 怎么验 | 为什么不能自动 |
|---|---|---|---|
| 1 | **真宿主能装载面板** | 装好插件、重启，左侧栏出现"Agent 团队"，点开不报错 | 没有浏览器；`client.js` 是经典脚本 + 内联源码，靠宿主 CSP 与 `__ModuleLoader__` 才跑得起来 |
| 2 | **`window.fetch` 由宿主交给 bundle** | 打开面板，DevTools Network 里能看到 `GET /api/agent-team/snapshot/<id>` 且 200 | 面板跑在 webview 里，Node 侧拿不到它的 `window` |
| 3 | **`list-teams` 的 `{ teams, writable }` 形状** | 新建/打开团队后，下拉里能看到它；只读窗口里 `writable: false` 且写按钮禁用 | 需要真实路由 + 真实写权切换 |
| 4 | **多团队下拉的 `onChange`** | 建两个团队，下拉切换，面板整体换队且不串数据 | 需要真实 React 事件 |
| 5 | **StrictMode 双挂载** | 面板在 React 18 StrictMode 下挂两遍（dev 构建）不出现双份定时器 / 双份请求 | 需要宿主的 dev 渲染器 |
| 6 | **`removed + working` 双显示** | 让一个成员在跑活时被移除：卡片要**同时**显示"已离队"和"仍在运行"（徽标是 `removed`，`activity` 仍是 `working`） | 需要真实会话 + 移除时机 |
| 7 | **含环降级** | 手改名册造一个依赖环：DAG 面板降级成一列，并显示环上的任务 | 需要手造数据 + 看渲染结果 |
| 8 | **证据折叠** | 一条任务跑过几次 `team_update`，证据区能折叠/展开，长正文不撑破布局 | 纯视觉 |
| 9 | **卸载不泄漏定时器** | 停用插件后，DevTools 里 `/api/agent-team/*` 请求停止 | 需要观察浏览器网络 |
| 10 | **宿主发版后 CSP 回归** | 升级 DSH 后重开面板 | 宿主 CSP 一改，`new Function` 可能被禁，整条客户端链路断 |
| 11 | **一个成员跑完，结果回到 Lead**（A-1） | 建团队（Lead + 1 成员），`team_delegate` 一条活，看 Lead 会话是否收到结果、work 是否关闭 | **已修并由 `t02` 自动化覆盖**（`db7700a`）；这条留作人工确认 |
| 12 | **两个成员同时干活**（A-2） | 同时派两条活给两个成员，面板上两张卡同时"工作中"、任务不重复 | 半自动：`test/e2e-p0.mjs` 的 `t03` 覆盖到调度/快照层；面板渲染仍需人看 |
| 13 | **状态灯与真实一致**（A-3） | 派活后 1 秒内卡片变"工作中"；跑完变"已交付"；重启宿主后仍"已交付" | 半自动：`t04` 覆盖快照/ETag/重启；"跑完变已交付"依赖 A-1，A-1 已修（`db7700a`） |
| 14 | **重置锁** | 强杀持有锁的窗口后，按 [§已知限制](#已知限制) 的重置步骤恢复写权 | 需要真的杀进程 |

## 故障排查

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 面板说"只读" / 写按钮是灰的 / 写操作回 409 | 另一个 DSH 窗口持有 `state.lock`。这是**正常形态**：一队只有一个写者 | ① 换到持有窗口操作；② 或者关掉那个窗口，本窗口 15 秒内自动接管；③ 都不行就按"重置锁"做（见上） |
| 只读但**没有**别的窗口开着 | 持有者崩了、锁文件残留；pid 复用还会让提示文案误导 | 按"重置锁"步骤删除 `state.lock` |
| `denyTools` 写了能力 id 没生效 | 服务端没有"能力"这个可屏蔽对象；`denyTools: ['files']` 会被报成 `ignored-deny` | 从 `capabilities` 里删掉那一项（规格 §3.5 的"删行"） |
| `team_update` 回 `stale` | ① 没带令牌；② 带的是**上一代**的令牌（被重派过 / 已经结算） | 用**这次**派活消息里的 `令牌：att_...`；被重派就等下一次派活，不要重试 |
| `team_update` 回 `stale：没有带 attempt_id` | 同上（`attempt_id` 是必填的 CAS 凭据） | 从派活消息正文里取 `令牌：att_...` |
| 群发言回 `no-group` | 群模块不可用（`group.js` 没导出 `postToGroup`）——插件自身问题，不是装配问题 | 重装插件；这是 P0 的"配置错误"档，正常装配下不会出现 |
| 路由回 `idempotency-key-reused` | 同一幂等键**第二次**提交了**不同**的正文（同键同正文才是安全重放） | 同一次操作要么复用同一个键和正文，要么换一个新键 |
| 路由回 `401` | 没有登录 / `Connection` 栅栏拒绝 | 先在 DSH 里登录；本插件对鉴权采取 fail-closed（取不到鉴权就回 401/503，而不是免鉴权） |
| 快照回 `409` | 名册不是 JSON、版本更新、或形状不合法（`broken-json` / `schema-too-new` / `invalid-team`） | 看 `error.code`；名册坏到读不了时 `readTeam` 会留一份备份 |
| 成员"什么都不会" | 它的 `capabilities` 是空的（`degraded: ['no-capabilities']`） | 在面板给它加能力 |
| 面板上所有人 `unknown` | 刚重启宿主，旧会话不在新进程里 | 正常；派一次活（或等 idle 边）后活体层会重新有值 |
| **任务一直"进行中"，那个 Bot 也一直"在干活"** | 两种情况：① 那一轮**报错退出**（有 `turn/end`）—— 实时收尾；② 那一轮**根本没开跑**（连 `turn/end` 都没有，会话日志只有一行 `session` 头）—— 靠停滞扫描收（每 5 分钟一次，超过 10 分钟无进展就判 `failed`，`failure.code = 'stalled'`） | 等最多 15 分钟它会自己变成 `failed` 并释放名额，然后重发那句话。要立刻查就用下面的诊断脚本 |
| `DSH_PROBE=1` 的 e2e 在别的机器上跳过 | 找不到已安装的 DSH（`locate-host.mjs`） | 那是"跳过"，不是失败；装一版 DSH 再跑 |

### 排查一个卡住的任务（三个只读脚本）

```sh
node scripts/inspect-ledger.mjs <teamId> <taskId>   # 任务 / work / 信箱三者的状态
node scripts/peek-session.mjs <sessionId> [--tail N] # 那条会话日志的最后几行（含 turn/end 的栈）
node scripts/team-review-deadlock.mjs --port <port> # 派一组"审查这次改动"的活给真实团队（加 --apply 才真派）
node scripts/post-task-utf8.mjs --port <port> --team <id> --assignee <agentId> "标题" "正文"
```

`inspect-ledger` 能区分三种完全不同的故障：信箱里还有没投的信（投递没发生）、信都投了但
`acked_at` 空（宿主接受了、模型没读到）、`acked_at` 有值却没进展（模型读到了没跑 —— 就是
停滞扫描收的那一档）。

⚠️ **别用 PowerShell 发中文正文**。`Invoke-WebRequest -Body <字符串>` 的默认编码不是
UTF-8，中文会在**发出之前**就变成一串 `?`（实测 90 个字全变问号）。那种 `??` 看起来像
插件破坏了编码，其实是调用方的问题。要发中文就用 `post-task-utf8.mjs`（它走 `fetch`，
一定 UTF-8），或者自己 `JSON.stringify` 之后用 `[System.Text.Encoding]::UTF8.GetBytes()`
转成字节再发。

---

## 开发：测试

**一条命令跑全**（安装可检查 + 客户端 bundle 校验 + profile 一致性 + 全部单测 + **真宿主 e2e**），在插件目录里跑：

```sh
npm test
```

等价于：

```sh
node ../../scripts/check-installable.mjs   # 每个插件都能被装上（exports / files / 钩子）
node scripts/build-client.mjs --check      # client.js 和 lib/client/** 同步（up to date）
node scripts/check-profiles.mjs           # 装好的 profile 是源码的链接（改完不用重装）
node --test test/*.test.mjs                # 全部单测
node scripts/run-e2e.mjs                   # 真宿主端到端（8 个套件，每套上限 180s）
```

> **e2e 已经接进默认 gate**（2026-12-07，用户批准）。它一接进来就抓出了两个真 bug
> （失败栈没留全、"挂 queued work 却不叫醒"的死路，见 `docs/superpowers/reviews/`），
> 所以别再把它当成"可选的额外一步"。
>
> 代价是 `npm test` 从约 40 秒变成约 225 秒，并且需要本机装好 DSH —— **没装时那 8 个套件
> 会 `⊘ skipped` 而不是红**（区别是"没条件验"与"验了不通过"）。只想跑快的那部分就
> `DSH_SKIP_E2E=1 npm test`。

**只跑 e2e**：

```sh
npm run test:e2e                      # 全部 8 个套件
node scripts/run-e2e.mjs --only multi-bot   # 只跑名字里含 multi-bot 的
DSH_SKIP_E2E=1 npm test               # 跳过 e2e
```

直接跑单个套件也可以（POSIX shell；cmd/PowerShell 不认行内的 `VAR=值` 写法）：

```sh
DSH_PROBE=1 node --test --test-force-exit test/e2e-p0.mjs
```

> `test:e2e` 只在**本仓库**里能跑：`scripts/` 与 `test/` 不在 `package.json` 的 `files` 里，
> 所以从 npm 安装的副本没有这个脚本（那是给宿主用的产物，不是开发包）。

`npm run test:all` = 先 `npm test` 再 `test:e2e`。

> ✅ `test:e2e` 现在 **8/8 全绿**（`p0` / `crud` / `session-lead` / `multi-bot` /
> `model-settings` / `tool-scope` / `multi-task` / `ack`）。
> 以前这里写着"`t02` 是红的、`test:e2e` 会以非 0 退出"——那是 `db7700a` 之前的事实，已不成立。

它会：
1. 把**一个固定目录** `%TEMP%/dsh-agent-team-e2e` 设成 `DSH_HOME`（**绝不读写 `~/.dsh`**）。

   **为什么是"固定复用"而不是"每次新建、跑完删除"**（Task 26 A-3 的实测结论，不是取舍）：

   - 真宿主上 **`host.dispose()` 不跑插件的 `ctx.effect` disposer**（探针实测：dispose 之后
     `rt.db()` 仍返回那个账本）。这是**宿主行为**，不是插件的 bug；
   - 一个开着句柄的 SQLite 文件在 Windows 上让它的目录删不掉（`EPERM`）。旧版本每次
     `mkdtemp` 一个新目录、再承诺"跑完删除"，结果**每跑一次就留下一个** `dsh-e2e-p0-*`
     （实测累计 31 个 / 20 MB）。那条承诺要求测试做到宿主不让我们做的事。

   现在的契约是**能证明的三条**（`t06` 逐条断言）：
   1. profile 是**一个固定目录** —— 泄漏上界 1 个，与跑多少次无关；
   2. 每次开跑先清空**内容**（删不掉的记下来照常使用），上一轮的名册/账本在本次运行里
     **不存在**（`t06` 用"上一轮的团队 id 在本轮里查不到"证明）；
   3. 插件侧的兜底链**可证地跑过**：`rt.dispose()`（与 disposer 同一个函数）+ 进程级台账 +
     `process.on('exit')`；计数在 `__ledgerFallbackStats()` 里，`t06` 断言它真的涨了。

   **不要用"再加重试"去让目录消失**：对着一个进程仍握着的句柄重试，实测每次都失败。
   要清理就删这一个目录（确认没有 e2e 正在跑）：
   `Remove-Item -Recurse -Force (Join-Path $env:TEMP 'dsh-agent-team-e2e')`；
2. 从已安装的 DSH 里取出宿主包，起一个真 Host，用**真的 `apply()`** 装插件；
3. 建团队 → 派活 → 用脚本化的"假模型"扮演成员 → 走真会话、真工具、真路由；
4. 每个断言输出一行 `[tNN] {...}` 的 JSON，失败时把真实输出贴进错误信息。

`--test-force-exit` 是必要的：宿主会留下自己的定时器/句柄，`node --test` 不会自己退出。

### 给下一个人：真宿主上的几个协议细节（踩过的坑）

这几条都是 Task 25 在真宿主上实测出来的，**不要凭直觉写**：

1. **`LlmAdapter` 的 stream 必须 yield 裸 chunk。**
   `agent-loop` 的 `AssistantStreamAttempt.push(chunk)` 直接把值交给
   `AssistantStreamAccumulator.push({ time, chunk })`。所以 yield `{ type: 'text-delta', index, text }`，
   **不要** yield `{ type: 'chunk', chunk }`——后者会得到
   `unreachable variant in AssistantStreamAccumulator.push: {...}`，而且会话日志里只有这一句，
   看不出是谁拒绝的。
2. **`prepareCall` 的形状是 `{ model, stream: (options) => generator }`。**
   `prepareCall(provider, model, signal)` 只拿得到模型身份；**请求（`messages` / `tools`）在
   `stream(options)` 里**才拿得到。`stream` 必须是一个**函数**（`stream is not a function` 就是这个坑）。
3. **agent 必须有 provider 和 model。** `agents.create({ agentOptions: {} })` 建出来的会话在第一次
   turn 时回 `has no provider/model`。
4. **会话来没来、活来没来，看 `agent.session.log`。** `turn/end` 的 `reason.kind` 是 `error` 时，
   `data.error.message` 就是真实原因；`turn/end: {"reason":{"kind":"completed"}}` 才是正常收尾。
5. **`ctx.readOnly` 不存在。** 只读状态要读 `state.lock` 的持有情况（`isHeld`）或路由的 409，
   不要去读插件 ctx 上的字段。
6. **`routes.handle('snapshot', …)` 直接返回 HTTP 答案**（`{ status, headers, body }`），
   不要再套一层 `routes.respond()`——那会把它当 envelope，吞掉 `etag`、body 变成 `{}`。
   `respond()` 只用于其它 op 的 envelope 答案。
7. **路由是 fail-closed 的**：probe Host 没有 `connection` 服务时每个请求回 503。
   `t04` 用一个 `{ requestRejection: () => undefined }` 的桩顶替（那是**唯一**的替身）。
8. **`team_delegate` 写的是 `task.outgoing.workId`**；任务到终态时结算 work 靠的就是这个指针
   （`lead.js:586`）。手工建 work 却不挂指针，不是产品的形状。

## 目录

```
plugins/dsh-vyra-agent-team/
├── index.js                 # 宿主入口：apply(ctx, config) → rt（装配层）
├── client.js                # 面板 bundle（build-client.mjs 从 lib/client/** 生成，勿手改）
├── cordis.patch.yml         # 宿主插件行
├── lib/
│   ├── state/               # paths / team / db / events / lock / atomic：三个真相源 + 写权
│   ├── scheduler.js         # 派活、令牌、停驻记号、kick
│   ├── group.js             # 群聊、@ 解析、补 work、对账
│   ├── snapshot.js          # 快照 + revision（ETag）
│   ├── web-routes.js        # /api/agent-team/* 路由与鉴权栅栏
│   ├── tasks.js             # 任务状态机
│   ├── tools/               # lead.js / member.js / index.js（按角色注册）
│   ├── members/             # materialize / capabilities / presence
│   └── client/              # 面板的纯函数（panel.js）与数据层（data.js）
└── test/
    ├── *.test.mjs           # 单测（默认跑）
    ├── e2e-p0.mjs           # 端到端（DSH_PROBE=1 才跑）
    └── probes/              # 宿主探针与 e2e 的工具函数
```

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

## License

MIT
