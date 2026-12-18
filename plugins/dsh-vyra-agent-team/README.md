# dsh-vyra-agent-team

**简体中文** · [English](README.en.md)

一个 Lead + N 个常驻 Bot 的 Agent 团队：`@` 指挥、并行派活，面板上看得到真实运行状态。

```sh
dsh plugin --profile web add dsh-vyra-agent-team
```

## 这是什么

一个 DeepSeek Harness 插件：在**一个窗口**里维持一支常驻的 Agent 团队（一个 Lead + 若干成员），
成员是真实的 Host 会话（`agents.create`），有自己的人格段与工具面；Lead 用 `team_delegate` 派活，
成员用 `team_update` / `team_post` / `team_ask` 上报、发言、提问，群聊里可以用 `@名字` 点名。

Bot 是 profile 级实体，存在 `bots/<botId>.json` 里：它比团队活得久、可以属于多支团队，有自己的
名字、角色、人设、工作说明、能力/工具/MCP 开关、技能、模型、并发上限、岗位心跳和默认 Bot 标记。
团队（`teams/<teamId>.json`）把 Bot 编成一支队伍，并维护 Lead、任务、计划和消息账本。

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

安装后**重启 DSH Web**（或 Desktop 应用）生效。面板在左侧栏的「Agent 团队」里，默认是
「先列 Bot」形态：

- 首次启动（数据目录里没有任何团队）会自动建一支最小团队「智能团队」：包含 Lead 和四个成员
  （需求官 / 架构师 / 开发 / 审核），并同步生成对应的 Bot 记录；已有团队时不做任何改动。
- 侧栏「我的 Bots」列出所有 Bot，显示运行/排队数量；`+` 新建 Bot，点 Bot 可私聊，页脚标明没 `@`
  时由哪个默认 Bot 回话。
- 视图入口：**概览**（当前 Bot 的任务与运行状态）、**Bot 管理**、**关系图**、**群聊**、**设置**、
  **诊断**、**历史**（归档团队）。
- 普通会话里输入 `@Bot名 做某事` 也会被 `agent/pre-step` 拦截并派给该 Bot 所在的团队。

**数据在哪**：`$DSH_HOME/agent-team/`（`DSH_HOME` 通常是 `~/.dsh`）。可以用 `cordis.patch.yml` 里的
`config.dataRoot` 改到别处。升级只替换插件安装目录，不碰这个数据目录。

**工作区**：所有团队共用一个共享工作区 `<root>/workspace`，以团队名登记进宿主的 Workspace 列表。
成员会话标题是成员名或 `Agent · 任务标题`，并挂进这个共享工作区；旧版本按团队拆分的
`<root>/workspaces/...` 登记会在启动时被清理去重。

**日志**：NDJSON 写在 `<root>/logs/agent-team.log`，按 4 MB 轮转一份 `.1`；默认只记正文预览
（长度 + 前 80 字符），`logBodies: true` 时记前 1000 字符。

**锁**：写权在 `$DSH_HOME/agent-team/state.lock` 上。谁持有它，谁就是本窗口的写者；其它窗口是只读的
（正常的，不是故障——见 [§故障排查](#故障排查)）。

## 配置

在 `cordis.patch.yml` 的 `agent-team` 行写 `config`（默认是空对象 `{}`）：

```yaml
- id: agent-team
  name: 'dsh-vyra-agent-team'
  config:
    dataRoot: D:/agent-team   # 默认 $DSH_HOME/agent-team
    writeRetryMs: 15000       # 只读窗口重试拿写权的间隔（1000–3600000）
```

| 键 | 默认值 | 说明 |
|---|---|---|
| `dataRoot` | `$DSH_HOME/agent-team` | 数据根目录；非法值会回落默认并告警 |
| `writeRetryMs` | `15000` | 只读窗口重试抢 `state.lock` 的间隔，夹在 1 秒–1 小时 |
| `resetData` | `false` | **危险**：启动时清空 teams / bots / tasks / events / workspace / `work.sqlite*` 后重新初始化 |
| `log` | `true` | 是否写 `<root>/logs/agent-team.log` |
| `logLevel` | `'info'` | `error` / `warn` / `info` / `debug` |
| `logBodies` | `false` | 为 `true` 时日志记正文前 1000 字符（默认只记长度和 80 字符预览） |
| `sessionSweepMs` | 未设置 | 空闲任务会话清扫间隔；**只有显式设置且 ≥ 1000 才启用**，默认不跑 |
| `sessionIdleMs` | `1800000`（30 分钟） | 空闲任务会话判定阈值 |
| `stallSweepMs` | `300000`（5 分钟） | 停滞任务扫描间隔（最小 1000ms） |
| `stallMs` | `600000`（10 分钟） | 任务无进展多久判 `stalled`（正数毫秒） |
| `dutyTickMs` | `60000`（1 分钟） | 岗位心跳扫描间隔（最小 5000ms） |

## 能力表

### 工具（Lead 12 个 / 成员 5 个）

**Lead 专属（7 个）**

| 工具 | 干什么 |
|---|---|
| `team_lead` | 让当前会话认领为某支团队的 Lead；不带 `teamId` 时优先选未绑 Lead 的团队，没有就新建；`takeover: true` 才能顶掉已被占用的 Lead |
| `team_list` | 列出团队成员、角色、在线活动、未完成任务数/标题，以及可用能力目录 |
| `team_status` | 团队摘要与进度；`tasks: true` 可分页看任务明细（`limit` 最大 20，`offset`）；响应有 16 KiB 硬上限，任务标题截断到 80 字；可按 `agent` 过滤 |
| `team_halt` | 停掉整支团队；**必须 `confirm: true`**；取消未完成任务并停止正在跑的 work；不会删除数据 |
| `team_resume` | 恢复运行；清掉 `halted`/`haltReason`，**不恢复**被取消的任务 |
| `team_plan` | 提交分工计划（`summary?`、`members[]`、`tasks[]`，至少给一项）；把团队置为 `staged`，**不建会话、不派单** |
| `team_approve` | 批准 `team_plan` 的计划并开跑；要求计划之后**有过真实用户发言**（或面板批准），模型不能在同一轮自批；幂等 |

**成员 / 共享（5 个；Lead 也有，成员 5 个全有）**

| 工具 | 干什么 |
|---|---|
| `team_delegate` | 派活：`to`（名字或 id）+ `goal`；Lead 不限层，成员最多 2 层；拒绝自己、已离队、未知名字和环；目标并发满了就只建排队任务并返回 `queued` |
| `team_update` | 上报任务进度：`task_id`、`attempt_id`、`status`（`claimed` / `in_progress` / `completed` / `failed` / `cancelled` / `note`）及可选 `summary` / `error` / `note`；令牌是 CAS 凭据，不等即 `stale`；证据最多 50 条；终态会结算 work 并回递 Lead |
| `team_post` | 往群里发言：`text` 或 `pass: true`；零回声，不建 work；`pass` 只发 `PASS_TOKEN` 不收尾；`halted` / `staged` 时拒绝 |
| `team_ask` | 向另一名成员提问（`to`、`question`）；建任务 + work，回答作为新活成果回来；`halted` / `staged` 时拒绝 |
| `team_cancel` | 取消**自己**手上的任务（`task_id`、`reason?`）；已终态则幂等；中断会话并结算 work |

Lead 拥有全部 12 个工具，成员拥有 5 个共享工具；成员**看不到** 7 个 Lead 专属工具。隔离有三层：
① 成员的工具定义**根本没注册**；② `tools.restrict({ deny })` 遮住宿主继承来的同名全局工具；
③ 同步 `tools.guard` 在执行前再校验 Lead 身份（认不出来就 fail-closed）。

`team_update` 有熔断：同一参数连续 3 次、或连续 4 次失败会在名册上把成员标成 `blocked`
（原因 `tool-loop`）；面板可手动「清除阻塞」。成员状态由名下任务重新推导，任务终态还会按
`maxConcurrentTasks` 释放并发名额。

### 派活层数上限：2 层

```
用户 → 成员 A（第 1 层）→ 成员 B（第 2 层）→ ✗
Lead → 成员 A（第 1 层）→ 成员 B（第 2 层）→ ✗
```

Lead **不占层**。第 2 层的成员再派会被拒，文案会让他自己把活干完。设这道闸是因为 `wouldCycle`
只防**环**（A→B→A），不防**链**（A→B→C→D…）—— 一条"D 觉得还得找人"的活能一路往下开，
每层都是一次真实的 LLM turn。确实需要配合时用 `team_ask` 或 `team_post`。

### 岗位心跳（duty）

Bot 的 `duty` 字段（`{ everyMs, prompt, quiet? }`，或只写字符串作为 `prompt`）让它在空闲时被周期性
叫醒巡检：`prompt` 必填，间隔限制在 1 分钟–24 小时（默认 5 分钟），`quiet` 默认 `true`（无事时保持
沉默）。它只在团队 `running`、窗口可写、Bot 未 `removed` / `blocked` / `paused` / `stopping`
且状态为 `idle` 时才叫醒它，避免堆积和空转。每次心跳都会真的消耗一轮 token。目前通过 Bot 的
`create-bot` / `save-bot` 接口字段配置，面板编辑器里没有单独的 duty 表单项。

### 面板

面板默认是「先列 Bot」形态，也可由宿主以经典名册视图（`view: 'classic'`）加载。

| 区块 | 内容 |
|---|---|
| 我的 Bots | Bot 头像/首字母、默认标记、运行中/并发上限、排队数、IM 绑定；`+` 新建、点击私聊 |
| Bot 编辑器 | 名字（也是 `@` 名字）、角色、人设（必填）、工作说明、能力/工具/MCP 开关、技能、屏蔽工具、模型（默认跟随宿主）、推理强度、并发上限（1–16）、形象 |
| 概览 | 当前 Bot 的卡片、任务与状态徽标（工作中 / 失败 / 等待 / 已交付 / 待执行 / 待派工 / 已离队）、进度、当前任务、未读数 |
| 关系图 | 成员 / 任务 / 依赖 / 派活 / 汇报 / 在做四类边；可按全部、进行中、在跑、待办、需处理、只看成员过滤；节点过多时折叠并提示未画出数量 |
| 群聊 / 私聊 | 群历史、`@` 点名、控制消息、markdown 渲染、消息定位（「定位我的消息」/回到最新）；群聊和每个 Bot 的私聊都可清空历史 |
| 设置 | 宿主默认模型选择；Bot 默认「跟随宿主」；模型目录来自宿主插件，没有目录时显示空态说明 |
| 诊断 | 宿主日志尾部（`log-tail`）、阻塞清理等诊断操作 |
| 历史 | 归档过的团队；归档只是从主列表移走，数据不删，可随时拉回；有未完成任务或处于计划审阅时不允许归档 |
| 计划审阅 | 团队处于 `staged` 时在概览顶部显示：成员/任务列表、「批准并开始」「要改一改」「放弃这份计划」（放弃需两步确认） |
| 错误 / 空 / 加载 | 每种都有独立视图（`read-only`、`team-not-found`、`409` 等） |

**状态刷新**：有任务在跑时每秒刷新，全员静止时每 5 秒探测；快照带 revision，轮询用 ETag/304 避免无变化
的重绘。**一轮失败会自己收尾**：模型报错退出（`turn/end` 的 `reason.kind = 'error'`）时，这条会话上
正在跑的任务会被判 `failed`，原因（宿主的原话）显示在任务行上，名额随即释放；用户主动中止
（`aborted`）不算失败，正常结束（`stop` / `tool-calls`）也不动。任务如果根本没开跑（连 `turn/end`
都没有），由停滞扫描在超过 10 分钟无进展后判 `failed`（`failure.code = 'stalled'`）。

### 群聊与 `@` 指令

- 群里输入 `@Alice 看一下这个`：只派给 Alice；支持中文名；`@all` / `@所有人` / `@全体` 广播给所有活着的
  非 Lead 成员；不写 `@` 时按「当前选中的 Bot → 默认 Bot」派发，都没有就不猜（不会随便找个人接话）。
- 普通会话（不是团队自己的会话）里输入 `@Agent名`：`agent/pre-step` 会解析名字并派给该 Bot 的团队，
  然后拒绝当前这一轮，避免当前会话的 Agent 再答一遍；只有在真的派出去后才拦截。
- 成员用 `team_post` 发言，可以 `@` 点名别人；Bot 发言**零回声**（`fromBotId` 存在时不触发新的派发），
  不会出现"群里说一句，大家各开一轮"的放大。未知名字会得到明确提示，不会被静默丢给默认 Bot。
- 同一成员的主对话一次最多一条在跑（连发两句话按顺序在同一会话里回答）；并发上限对**任务**生效。

## 已知限制

| 限制 | 事实 | 影响 / 应对 |
|---|---|---|
| **名册与 work 之间没有跨存储事务** | 名册写在团队锁里（JSON），work 写在账本里（SQLite，另一个连接），不是同一个事务。因此存在**方向安全**的中间态：名册已 `completed`、账上仍 `running`；反过来先结算 work 再写名册会让成员被判 idle 而重干同一单 | 这是允许的中间态；面板/对账以名册判断"活干完了"，以账本判断"还能不能再派" |
| **单写者** | 整个数据根只有一个写者（`state.lock` 持有者）。其它窗口只读：写操作回 `read-only`（409），读面照常 | 正常形态。关掉持有窗口后，其它窗口最多 15 秒（`writeRetryMs`）自动接管 |
| **重置锁** | 持有者崩溃/被杀后锁文件会留下；pid 被复用时"另一个窗口正在管理"的提示可能误导。手动重置：<br>1. 关掉**所有** DSH 窗口；<br>2. 删除 `$DSH_HOME/agent-team/state.lock`；<br>3. 重新打开任意窗口。<br>PowerShell：`Remove-Item "$env:USERPROFILE\.dsh\agent-team\state.lock"` | 只在确认没有别的窗口在用时做 |
| **`MAX_AGENTS_PER_TEAM` 未强制** | 常量存在（12），但建成员 / 物化时没有校验，可以加超过上限的成员 | 面板会警告但不阻止；P1 再强制 |
| **`setup-skipped` 降级** | 宿主在 `agents.create` 里不跑 `setup` 时，会话建出来了但人格段 / 能力工具 / 团队工具一个都没挂上；物化结果带 `degraded: ['setup-skipped']` 并告警 | 只在宿主行为变化时出现；出现就说明工具面是空的 |
| **成员工具面依赖能力声明** | `capabilities: []` 的成员没有能力工具（`read` / `write` / `pwsh` 等），只有团队工具；这是合法状态（`degraded: ['no-capabilities']`） | 在面板给 Bot 勾选能力，或接受"只说话不干活" |
| **`denyTools` 不认能力 id** | 写 `denyTools: ['files']` 不会生效（服务端没有"能力"这个可屏蔽对象）；屏蔽能力要从 `capabilities` 里删；物化会给出 `ignored-deny` 告警 | 在 Bot 编辑器里取消对应能力 |
| **重启后活体层是 `unknown`** | `activity` 来自宿主注册表（活体），新进程里没有旧会话 → 重启后所有成员 `activity: 'unknown'`、徽标按名册算 | 诚实值，不是 bug；任务 `completed` 等已交付事实仍保留 |
| **日常对话共用会话，任务各开一个** | 用户聊天（`kind: 'chat'`）永远复用 Bot 的前台会话；真正派出去的任务（`kind: 'task'`）才新建会话，名为 `Agent · 任务名` | 同一 Bot 的 N 条任务各自独立上下文；会话挂在共享工作区下 |
| **常驻岗位是"心跳"，不是常驻进程** | 宿主 Agent 是回合制的：投一条消息 → 跑一个 turn → `idle`。所谓持续运行是每 `everyMs` 叫醒一次巡检，两轮之间是歇着。硬造 `while(true)` 会和宿主 inbox / 租约 / 写权打架 | 通过 duty 字段配置；间隔 1 分钟–24 小时，默认 5 分钟；没事时必须沉默；心跳只解 idle、不排队 |
| **空闲任务会话清理默认不跑** | 只有显式设置 `sessionSweepMs ≥ 1000` 才启用；默认 `sessionIdleMs` 为 30 分钟 | 避免误伤刚结束的任务会话；需要腾资源再开 |
| **事件账本整读有上限** | 每次快照都整读 `events.jsonl`（`messageCount` 要总数，不能只看尾部）；实测约 100k 事件 / 58MB ≈ 285ms | 几十人 / 几万条事件以内够用；更大需要改增量或分页读取 |
| **计划审批的边界** | `team_plan` 只写 `staged`，不建会话也不派单；`team_approve` 要求计划之后有真实用户发言或面板批准；`team_halt` 取消未完成任务，`team_resume` 不恢复它们 | 需要保留任务就先别 halt；重新派活或重新规划 |
| **归档与关系图是派生的** | 归档只改名册标记，不删除任何文件；关系图由派活/任务数据推导，节点过多会折叠并显示未画出数量 | 归档前处理完未完成任务；关系图用于看当前协作，不是审计账本 |
| **`team_status` / 面板有大小上限** | `team_status` 响应硬上限 16 KiB，任务标题截断 80 字；`tasks: true` 用 `limit` / `offset` 分页 | 大团队用分页；完整任务详情在面板抽屉或诊断脚本里看 |

## 故障排查

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 面板说"只读" / 写按钮是灰的 / 写操作回 409 | 另一个 DSH 窗口持有 `state.lock`。这是**正常形态**：一队只有一个写者 | ① 换到持有窗口操作；② 或关掉那个窗口，本窗口 15 秒内自动接管；③ 都不行按"重置锁"做 |
| 只读但**没有**别的窗口开着 | 持有者崩了、锁文件残留；pid 复用还会让提示文案误导 | 按"重置锁"步骤删除 `state.lock` |
| `denyTools` 写了能力 id 没生效 | 服务端没有"能力"这个可屏蔽对象；`denyTools: ['files']` 会报 `ignored-deny` | 从 `capabilities` 里删掉那一项，或在编辑器取消勾选 |
| `team_update` 回 `stale` | ① 没带 `attempt_id`；② 带的是上一代令牌（被重派过 / 已经结算） | 用**这次**派活消息里的 `令牌：att_...`；被重派就等下一次派活，不要重试 |
| `team_update` 缺参数提示 / 成员被标 `blocked` | 模型反复发同样的错误参数，触发熔断（`tool-loop`） | 在面板清除阻塞；确认派活消息里带上了 `attempt_id` 示例 |
| 群发言回 `no-group` | 群模块不可用（`group.js` 没导出 `postToGroup`）——插件自身问题 | 重装插件；正常装配下不会出现 |
| 路由回 `idempotency-key-reused` | 同一幂等键第二次提交了不同正文（同键同正文才是安全重放） | 复用同一个键和正文，或换一个新键 |
| 路由回 `401` | 没有登录 / `Connection` 栅栏拒绝 | 先在 DSH 里登录；鉴权 fail-closed（取不到鉴权回 401/503，而不是免鉴权） |
| 快照回 `409` | 名册不是 JSON、版本更新、或形状不合法（`broken-json` / `schema-too-new` / `invalid-team`） | 看 `error.code`；名册坏到读不了时 `readTeam` 会留一份备份 |
| 成员"什么都不会" | 它的 `capabilities` 是空的（`degraded: ['no-capabilities']`） | 在面板给它勾能力 |
| 面板上所有人 `unknown` | 刚重启宿主，旧会话不在新进程里 | 正常；派一次活（或等 idle 边）后活体层会重新有值 |
| **任务一直"进行中"，Bot 也一直"在干活"** | ① 那一轮报错退出（有 `turn/end`）——自动收尾；② 那一轮根本没开跑（连 `turn/end` 都没有）——靠停滞扫描收（每 5 分钟一次，超过 10 分钟无进展判 `failed`，`failure.code = 'stalled'`） | 等最多 15 分钟它会自己失败并释放名额，然后重发；要立刻查用下面的诊断脚本 |
| 没 `@` 却没人回 | 没有当前 Bot 也没有默认 Bot 时不会猜人 | 点选一个 Bot，在消息里明确 `@名字`，或通过 `create-bot` / `save-bot` 接口的 `isDefault` 字段设置默认 Bot |
| `DSH_PROBE=1` 的 e2e 跳过 | 找不到已安装的 DSH（`locate-host.mjs`） | 那是跳过不是失败；装一版 DSH 再跑 |

### 排查一个卡住的任务（只读脚本）

```sh
node scripts/inspect-ledger.mjs <teamId> <taskId>    # 任务 / work / 信箱三者的状态
node scripts/peek-session.mjs <sessionId> [--tail N] # 那条会话日志的最后几行（含 turn/end 的栈）
node scripts/team-review-deadlock.mjs --port <port>  # 派一组"审查这次改动"的活给真实团队（加 --apply 才真派）
node scripts/post-task-utf8.mjs --port <port> --team <id> --assignee <agentId> "标题" "正文"
```

`inspect-ledger` 能区分三种完全不同的故障：信箱里还有没投的信（投递没发生）、信都投了但
`acked_at` 空（宿主接受了、模型没读到）、`acked_at` 有值却没进展（模型读到了没跑 —— 就是
停滞扫描收的那一档）。

⚠️ **别用 PowerShell 发中文正文**。`Invoke-WebRequest -Body <字符串>` 的默认编码不是 UTF-8，中文会在
**发出之前**就变成一串 `?`。要发中文就用 `post-task-utf8.mjs`（走 `fetch`，一定 UTF-8），或者自己
`JSON.stringify` 后用 `[System.Text.Encoding]::UTF8.GetBytes()` 转字节再发。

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
node scripts/check-profiles.mjs            # 装好的 profile 是源码的链接（改完不用重装）
node --test test/*.test.mjs                # 全部单测
node scripts/run-e2e.mjs                   # 真宿主端到端（8 个套件，每套上限 180s）
```

> **e2e 已接进默认 gate**。没装 DSH 时那 8 个套件会 `⊘ skipped` 而不是红（区别是"没条件验"与
> "验了不通过"）。只想跑快的那部分用 `DSH_SKIP_E2E=1 npm test`。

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
> 从 npm 安装的副本没有这个脚本（那是给宿主用的产物，不是开发包）。

`npm run test:all` = 先 `npm test` 再 `test:e2e`。

> 当前 runner 的 8 个套件：`p0` / `crud` / `session-lead` / `multi-bot` / `model-settings` /
> `tool-scope` / `multi-task` / `ack`。`test/e2e-bot-tasks.mjs` 也在仓库里，但尚未加入
> `scripts/run-e2e.mjs` 的 `SUITES` 列表。

e2e 会：

1. 把**一个固定目录** `%TEMP%/dsh-agent-team-e2e` 设成 `DSH_HOME`（**绝不读写 `~/.dsh`**）。
   - 真宿主上 `host.dispose()` 不跑插件的 `ctx.effect` disposer（探针实测），且 Windows 上带打开句柄的
     SQLite 文件会让目录删不掉（`EPERM`）。所以每次开跑先清空内容、复用固定目录，泄漏上界 1 个目录。
   - 插件侧兜底链仍会跑：`rt.dispose()` + 进程级台账 + `process.on('exit')`；计数在
     `__ledgerFallbackStats()` 里由 `t06` 断言。
   - 要清理就删这一个目录（确认没有 e2e 正在跑）：
     `Remove-Item -Recurse -Force (Join-Path $env:TEMP 'dsh-agent-team-e2e')`；
2. 从已安装的 DSH 里取出宿主包，起一个真 Host，用**真的 `apply()`** 装插件；
3. 建团队 → 派活 → 用脚本化的"假模型"扮演成员 → 走真会话、真工具、真路由；
4. 每个断言输出一行 `[tNN] {...}` 的 JSON，失败时把真实输出贴进错误信息。

`--test-force-exit` 是必要的：宿主会留下自己的定时器/句柄，`node --test` 不会自己退出。

### 给下一个人：真宿主上的几个协议细节（踩过的坑）

1. **`LlmAdapter` 的 stream 必须 yield 裸 chunk。** `agent-loop` 的 `AssistantStreamAttempt.push(chunk)`
   直接交给 `AssistantStreamAccumulator.push({ time, chunk })`。yield `{ type: 'text-delta', index, text }`，
   **不要** yield `{ type: 'chunk', chunk }`——后者会得到
   `unreachable variant in AssistantStreamAccumulator.push: {...}`，会话日志里只有这一句。
2. **`prepareCall` 的形状是 `{ model, stream: (options) => generator }`。** `prepareCall(provider, model, signal)`
   只拿得到模型身份；请求（`messages` / `tools`）在 `stream(options)` 里才拿得到。`stream` 必须是函数。
3. **agent 必须有 provider 和 model。** `agents.create({ agentOptions: {} })` 建出来的会话第一次 turn 会回
   `has no provider/model`。
4. **会话来没来、活来没来，看 `agent.session.log`。** `turn/end` 的 `reason.kind` 是 `error` 时，
   `data.error.message` 就是真实原因；`turn/end: {"reason":{"kind":"completed"}}` 才是正常收尾。
5. **`ctx.readOnly` 不存在。** 只读状态要读 `state.lock` 的持有情况（`isHeld`）或路由的 409。
6. **`routes.handle('snapshot', …)` 直接返回 HTTP 答案**（`{ status, headers, body }`），不要再套一层
   `routes.respond()`——那会把它当 envelope，吞掉 `etag`、body 变成 `{}`。`respond()` 只用于其它 op 的
   envelope 答案。
7. **路由是 fail-closed 的**：probe Host 没有 `connection` 服务时每个请求回 503。`t04` 用一个
   `{ requestRejection: () => undefined }` 的桩顶替。
8. **`team_delegate` 写的是 `task.outgoing.workId`**；任务到终态时结算 work 靠的就是这个指针。手工建
   work 却不挂指针，不是产品的形状。
9. **工具守卫必须同步**：宿主的 `checkGuards` 同步调用 guard，返回 Promise 会被当成拒绝。Lead 身份判据
   走同步镜像 `rt.leadSessions`；`team_delegate` 的深度和防环在 async 的 `execute` 里判。
10. **`inputTriggers` 只能通过 `ctx.inject(['inputTriggers'])` 拿**，不要在 `apply()` 里直接
    `ctx.get` 或自己 `new` 一个 Service；否则 `@` 类目注册会静默失败。

## 目录

```
plugins/dsh-vyra-agent-team/
├── index.js                 # 宿主入口：apply(ctx, config) → rt（装配层）
├── client.js                # 面板 bundle（build-client.mjs 从 lib/client/** 生成，勿手改）
├── cordis.patch.yml         # 宿主插件行（只有一条 insert；客户端半边按包名加载）
├── assets/qq-group.png      # 交流群二维码
├── lib/
│   ├── state/               # paths / team / db / events / lock / atomic：三个真相源 + 写权
│   ├── bot/                 # Bot 持久化、注册表、路由、身份段、任务、team-sync、迁移
│   ├── members/             # materialize / capabilities / presence
│   ├── session/             # 会话认领、装配钩子、停止
│   ├── tools/               # lead.js / member.js / index.js（按角色注册 + 三层隔离）
│   ├── client/              # 面板组件、纯函数、数据层、i18n（zh/en）
│   ├── scheduler.js         # 派活、令牌、停驻记号、kick
│   ├── group.js             # 群聊、@ 解析、补 work、对账
│   ├── staging.js           # 计划审阅状态机
│   ├── duty.js              # 岗位心跳判定与文案
│   ├── turn-failure.js      # 失败收尾、停滞扫描、阻塞自愈
│   ├── idle-sessions.js     # 空闲任务会话清扫（opt-in）
│   ├── idle-release.js      # 空闲名额释放
│   ├── mention-dispatch.js  # 普通会话 @Agent 派发（agent/pre-step）
│   ├── snapshot.js          # 快照 + revision（ETag）
│   ├── web-routes.js        # /api/agent-team/* 路由与鉴权栅栏
│   ├── tasks.js             # 任务状态机、深度、halt
│   ├── log.js               # NDJSON 日志与轮转
│   ├── constants.js / ids.js / catalog.js / delivery.js / ack-delivery.js / reconcile.js / ...
└── test/
    ├── *.test.mjs           # 单测（默认跑）
    ├── e2e-*.mjs            # 真宿主端到端套件（DSH_PROBE=1 才跑）
    └── probes/              # 宿主探针与 e2e 工具函数
```

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

## License

MIT
