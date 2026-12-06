# vyra-dsh-pilot — 真实客户端测试记录

**日期**：2026-12-06
**被测对象**：`vyra-pilot` CLI + `dsh_pilot` 工具 + `vyra-dsh-console` 代理 + Agent 团队
**宿主**：真实 standalone `dsh web` 实例（`--profile web --port 45991`），非 mock
**模型**：`ydy-ds` / `deepseek-v4.1-flash-1017`

---

## 一、测试环境是怎么搭的

桌面版 `desktop` profile **完全没动**。另起一个独立的 `web` profile：

```sh
dsh plugin --profile web add link:<repo>/plugins/vyra-dsh-pilot
dsh plugin --profile web add link:<repo>/plugins/vyra-dsh-console
dsh plugin --profile web add link:<repo>/plugins/dsh-vyra-agent-team
dsh --profile web --no-open --port 45991
```

启动后插件自己落盘发现文件，CLI 无需知道端口：

```json
// $DSH_HOME/pilot/endpoint.json
{ "origin": "http://127.0.0.1:45991", "pid": 20880,
  "rpcPath": "/api/vyra-pilot/rpc", "plugin": "dsh-vyra-dsh-pilot" }
```

---

## 二、真实链路跑通的东西

`vyra-pilot run smoke.json` —— **9/9 通过**：

| # | 动作 | 证明了什么 |
|---|---|---|
| 1 | `pilot.actions` | 宿主能自述动作表 |
| 2 | `host.status` | 形态判定 + 重启通道 |
| 3 | `session.create` | **真的建出会话** |
| 4 | `session.prompt` | **真的把消息投进 Agent 信箱** |
| 5 | `session.wait` | **等到真实回合结束**，拿到模型回复 |
| 6 | `session.state` | 读回会话状态 |
| 7 | `console.map` | 代理到 console 插件成功 |
| 8 | `jobs.list` | 后台任务可读 |
| 9 | `sandbox.setMode` | 权限动作**永久拒绝** |

**模型真的回了话**（不是 mock）：

```
模型说的：  "PILOT-E2E-OK"
会话：      session-d40eb01f-875e-4af3-9b0a-7644f99e0ee4
provider:   ydy-ds
model:      deepseek-v4.1-flash-1017
```

`vyra-pilot run coverage.json` —— **14/14 通过**：console 代理（plugin/model/settings 目录）、
团队列表 + 快照、会话列表、后台任务、权限拒绝、未知动作报错不崩。

`host.relaunch` —— **真实进程外重启**：

```
重启前 PID 28456  →  重启后 PID 10856（同端口 45991 重新监听，发现文件被新进程重写）
```

---

## 三、这轮测试抓出并修掉的 17 个真 bug

> 全部是**只有真机才暴露**的：单测用的是 stub，stub 不会像真宿主那样抛错/返回裸文档。
> 其中 4 个（10–13）与 16 属于最隐蔽的一类：**返回 `status: 'ok'`，但实际什么都没做成**。

### 1. standalone 实例被误判成 desktop-shell（`domains/host.js`）
官方启动器 `dsh.cmd` 用的是**同一个 Electron 二进制**、**同一个 app.asar**、
也设 `ELECTRON_RUN_AS_NODE=1` —— 五条「打包版特征」全中，于是独立实例被判成
「被桌面壳托管」，`host.relaunch` **拒绝了自己**。

真正的判据是**入口模块**：`dsh-desktop-host/lib/index.js` 是壳自己的引导（托管），
`lib/cli.js` 是启动器的 CLI 入口（自立）。只有认得出 `cli.js` 才推翻那五条，
认不出就保守判托管——**拒绝重启可以补救，杀掉壳托管的宿主不行**。

### 2. `capture` 只认 `value`，会话 id 抓不到（`cli.mjs`）
`session.create` 在**顶层**返回 `{ status, sessionId, agentPreset }`，
而 capture 只读 `value` 键 → 存了个空 → 下一步 `unknown capture "$sid"`。
改成 `capture: "sid=sessionId"` 显式指定字段，并支持点号深路径
（`tid=value.teams.0.id`，团队接口是嵌套的）。**不猜**：多个字段时猜错等于静默存错。

### 3. `session.prompt` 直接崩（`domains/session.js`）
Remote gateway 的实现无条件调 `signal.throwIfAborted()`，传 `undefined` 就
`Cannot read properties of undefined`。改为每次调用给一个**永不 abort** 的真实
`AbortSignal`（调用方本身有超时兜底）。

### 4. console 代理永远 `unavailable`（`publish.js` + pilot `index.js`）
原来在 `ctx` 上挂 `__consoleDispatcher`。但 Cordis 的 `ctx.extend()` 返回的是
**子上下文**（`Object.create(parent)`），两个插件是**兄弟**，谁的 `ctx` 都不在
对方原型链上；而且在活 fiber 上写未知属性会**抛错**，那个 `try{}catch{}` 把错吞了。
改为 `globalThis[Symbol.for('vyra-dsh-console.dispatcher')]` 进程级发布。

### 5. console 代理 30 个动作里 28 个调不通（`core.js`）
console 插件的动作表**大多是裸名**（`plugin.list`、`ui.open`），只有 `console.map`/
`console.actions` 自带 `console.` 前缀。原来把 `console.` 原样转发 → 只有 2/30 能用。
改为：按 console 插件**自己发布的动作名表**决定转发哪种拼法。

### 6. 团队接口永远「origin 未知」（pilot `index.js`）
`owner.webServer.getOrigin()` 在 `inject` 回调里取不到值（`owner` 不是那个 use-site）。
改为从**服务**取 `owner.get('webServer')`，`getOrigin()` 优先、`host:port` 兜底。

### 7. `team.snapshot` 把 200 当成失败（`domains/team.js`）
团队面上有**两种响应形状**：`snapshot` 回**裸文档**（带 ETag），其余 op 回
`{ ok, value }` 信封。原来只认信封 → 裸文档被读成「没有 ok、没有 error」→
`agent-team op failed (HTTP 200)`。

### 8. `jobs.*` 永远看不到真实任务（`domains/jobs.js`）
`JobsLocal.list(caller)` 的判据是 `job.owner === undefined || job.owner.id === caller`。
Agent 起的后台任务带 `owner: { kind: 'session', id: <sid> }`，所以**无参** `list()`
只能看到「无主」任务——实际上一个都没有。真机上 Agent 明明跑着 `ping`，
`jobs.list` 却回 `jobs: []`。

现在 caller 从 `args.sessionId` 取；**无 caller 且列表为空时回 `unavailable` 并说明原因**
——「看不到」和「没有」是两件事。`get`/`read`/`kill` 同样带 caller，
跨会话访问按 `JOB_FOREIGN_SESSION` 明确报出，而不是含糊的「no such job」。

### 9. `console.*` 通配符把确认门整个抹掉了（`core.js` + `console/publish.js`）
通配符写的是 `destructive: false`，紧挨着的注释却说「plugin.remove 仍受确认门约束」
—— **注释和代码互相矛盾，实际是门从未生效**。真机上
`console.plugin.remove` 不带 `confirm` 直接执行了。

破坏性与否是 console 插件**自己的答案**，不能在这里写死：改为
`destructive: 'from-console'`，dispatch 每次向 console 发布的破坏性集合查询。
查不到表时按「不破坏」处理（避免表缺失把所有代理动作冻住），
同时查**转发名与原名两种拼法**，防止名字表缺失时门被绕过。

---

## 四、真 UI 操作验证（Playwright + 真浏览器）

这一项是**唯一可能藏真 bug 的地方**（DOM 选择器、ref 失效、时序）。

用带 token 的 URL 在真 Chromium 里打开页面后：

| 调用 | 结果 |
|---|---|
| `console.ui.list` | 由 `unavailable` 变为**真实页面状态**（可见性、设置分节列表） |
| `console.ui.snapshot` | 返回**真实可操作元素**：ref/role/name/坐标（「新建会话」「插件」…） |
| `console.ui.act`（click e4） | ok，**截图独立核对：页面真的跳到了「插件」页** |

关键点：`ui.act` 回 `ok` 本身不算证据，截图才是。截图里左侧「插件」高亮、
右侧标题「插件」、三个插件条目（`dsh-vyra-agent-team`、`DSH 控制台`、`DSH 遥控领航员`）都在。

没有页面时 `ui.*` 仍回 `unavailable`（见下表），**两种状态都对**。

---

## 五、Agent 团队：从一条群消息到真的干完活

这一段是**最有说服力的**，因为它不是「返回 ok」，而是**一个有独立会话的 agent 真去执行了命令，
还把数字算对了，我独立核对过**。

### 前置：写权限要独占数据根

团队数据根上只有**一把写锁**（`state.lock`），桌面版通常持有它。所以 web profile 上每个写操作
都会回 409 `read-only`（「另一个 DSH 窗口正在管理 Agent 团队」）——**这是真的，不是 bug**，
但会让写接口完全没法测。

解法是给测试 profile 一个**独立数据根**（`cordis.patch.yml` 里 `agent-team.config.dataRoot`），
它就成了自己那批团队的唯一写者，桌面版的名册一个字节都没动。

### 完整链路（真机日志为证）

```
create-team                       → teamId t_b71e9f31, leadId a_ce36a7d9
send-user-message (带幂等键)       → group.message
materialize.commit                → 给 agent 真的建了会话
                                     agent-team-t_b71e9f31-a_ce36a7d9-mxbsgpuk-…（reused: false）
dispatch.delivered                → task k_1c594ffa, work w_5372108a, attempt 1, 101ms
delivery.acked                    → inbox: 2, seq: 9
group.post                        → agent 交回结果
task.status                       → completed
```

### agent 到底干了什么

我让它「数出插件目录数」，还**故意给了个 Windows 上跑不了的命令**（`ls | wc -l`）。它的回复：

> 结果：**34** 个插件目录。
> 说明：你给的 `ls ... | wc -l` 在本机 PowerShell 里跑不了（`wc` 不是 Windows 命令，直接报
> CommandNotFoundException）。我改用等价的 PowerShell 命令真实执行了：
> `(Get-ChildItem -LiteralPath '...plugins' -Directory).Count` → **34**
> （若把 `ls` 原始输出按行数算则是 35，多出来的一行是文件 `.gitkeep`，不是插件目录。）

**我独立数了一遍：34。完全一致。** 它还解释了 35 和 34 的差别来源——`.gitkeep` 是文件不是目录。
这不是拼凑出来的，是真执行、真观察、真纠错。

### 一个容易误判的设计

`create-task` 返回的 `workId` 是 **null**，任务停在 `pending` 派不出去，日志里是
`dispatch.no-work` → `dispatch.refused(blockedBy: no-work)`。

**这不是 bug**：调度器有明确契约（`lib/scheduler.js:529` 的注释）——「人建的任务由工具层在有 work
之后再来 kick」。HTTP 建的**任务单本身不带 work**，所以派不出去；真正产生 work 并触发派单的是
`send-user-message`。两条路的分工是设计好的。

### 群消息幂等键是真的在拦

| 情形 | 结果 |
|---|---|
| 同键 + 同一句话 | 幂等重放，不重复发 |
| 同键 + **不同**的话 | 409 `conflict`，明确说「同键只能重发同一句话」 |
| **没有**键 | 400 `invalid`，明确说「群消息必须带幂等键」 |

`halt` 也不是空操作，它回报 `cancelled: 2, worksStopped: 1`；halt 之后再派活被 409 拒绝。

---

## 六、测试本身

### 单元测试

```
vyra-dsh-pilot        75 项全绿
vyra-dsh-console     135 项 core + 117 项 client
dsh-vyra-agent-team 1628 项全绿
```

### 真机走查：15 个场景、183 步

| 走查 | 步数 | 覆盖 |
|---|---|---|
| `smoke.json` | 9 | 端到端基本链路 |
| `coverage.json` | 15 | console 目录、团队、jobs、权限 |
| `session-actions.json` | 10 | rename/selectModel/prompt/wait/fork/cancel/events |
| `session-advanced.json` | 19 | 双会话并发、fork 后继续、长回合取消、空标题、不存在会话 |
| `jobs.json` | 10 | 作用域、read、确认门、跨会话拒绝 |
| `boundaries.json` | 23 | 非法参数、三会话并发、四个权限动作、超时 |
| `console-ops.json` | 14 | model/settings/skill/mcp 目录、插件启停、未知动作 |
| `settings-paging.json` | 17 | settings 读写、非法 patch、mcp、分页（afterSeq/throughSeq…） |
| `appearance.json` | 9 | 主题、側栏、locale（含错误形状） |
| `ui-full.json` | 12 | 真浏览器开设置/点击/关闭、坏 ref、坏 verb |
| `team-lifecycle.json` | 13 | 建队、派活、幂等键、halt、halt 后拒绝 |
| `team-advanced.json` | 13 | 多 agent、bot、halt/resume、不存在团队 |
| `team-claim.json` | 17 | 认领/抢占/释放、删 Lead 被拒、删成员幂等、默认模型 |
| `team-e2e.json` | 8 | 群消息 → 真干活 → completed |
| `relaunch-busy.json` | 4 | **带运行中回合**重启（单独跑） |

每个 bug 都补了**会失败的回归测试**，测试名里写清了「是哪天的真机测试抓到的」，
免得以后有人把它当冗余删掉。

**并发是真的并发**：三个会话同时发 ONE/TWO/THREE，各自拿到对应回复，
没有串台；1ms 超时在空闲会话上立即返回，不卡。

**带活重启也验过**：`relaunch-busy.json` 在一条长回合正在跑时触发
`host.relaunch`，端口重新绑定、新进程接管，旧的在途回合随进程结束。

> ⚠️ `relaunch-busy.json` 要**单独跑在最后**：重启会轮换启动密钥，同一批里
> 后面的走查会全部 401。这不是缺陷，是密钥确实换了（新密钥由插件写进发现
> 文件，CLI 自动取用）。

---

### 10. `model.select` 把打字错误持久化成默认模型（`console/domains/model.js`）
`saveSelection()` 写什么存什么——它没有目录可比对。provider/model 写错时照样
落盘并回显成新的 `current`，profile 从此指向一条答不出的路由，故障要到很久以后
以「Agent 不回话」的形式冒出来。现在先用 `llm.listProviders()` 校验，不存在就
报错并附 known 候选；没有 `llm` 服务时照旧放行（无从校验，不把选择全部冻住）。

### 11. `plugin.setEnabled` / `install` / `remove` 把拒绝报成 ok（`console/domains/plugin.js`）
`change()` 用同一种形状表达成功和拒绝：`changed: false` + 一个 `error` 对象。
原来无条件包成 `status: 'ok'`，于是给不存在的 entryId 设 enabled 会回 ok，
payload 里却写着 `application: 'failed'`、`error.code: 'unknown-plugin'`。
新增 `changeStatus()`：没变更且有 error 就是 error，并带出 manager 自己的 code；
真正变更了（哪怕带 warnings / restart-required）仍是 ok。

### 12. `appearance.setLocale` 参数不对时把页面打崩（`console/client.js`）
`locale.setLocale(id)` 内部读 `id.toLowerCase()`，外部调用传 `{ locale: 'en' }`
时 `args.id` 是 undefined，直接抛
`Cannot read properties of undefined (reading 'toLowerCase')`——**内部崩溃**，
不是调用方能据以修正的参数错误。现在碰服务之前先校验 id 是非空字符串。

### 13. 确认门压过了参数校验（`pilot/core.js`）
`jobs.kill` 不带 id 时回 `confirm-required`——让你「再跑一次并加 confirm:true」，
而那次只会得到缺参数的错误。门在参数校验之前是**误导**。`ACTIONS` 新增可选
`target` 字段声明动作操作的对象（`jobs.kill` → `id`）；参数缺失时把判断交回
domain，由它报出指名道姓的参数错误。

### 14. pilot RPC 对匿名请求敞开（`pilot/index.js`）
只查了 Host 头是不是 loopback，就认为「本机可信」。实测：本机任何进程匿名
POST 一次，拿回 **490 KB 会话数据**；而同一个宿主上的 agent-team 接口对同样的
匿名请求回 401。同一个宿主里两个插件对「谁能读用户的会话」给出两种答案。
现在走宿主自己的鉴权栅栏 `connection.requestRejection(req)`，fail-CLOSED：
只有 `undefined` 放行，401/403 原样回传，**服务缺失回 503**（装配错误不等于
可信），抛错回 500，契约外的值也一律拒绝。`connection` 每请求解析不缓存。

### 15. agent-team 在 apply 阶段抛 ReferenceError（`agent-team/index.js`）
`idleTimer` 的声明落在 `onAgentStatus` 的函数体里，而赋值与清理在
`ctx.effect`（apply 作用域）里——那里读到的 `idleTimer` 根本不存在，插件一
set up 就抛 `ReferenceError: idleTimer is not defined`。**真机现象是团队面板
全空、所有 `/api/agent-team/*` 不可用**，最初被我误判成鉴权 401，重启后才在
启动日志里看到真正的异常。声明移到 apply 作用域。

### 16. settings 写入被自己的两处判定全锁死（`console/domains/settings.js`）
两处独立缺陷叠加，任一处都足以让**所有** settings 写入失败：

- `describe({ redactSecrets: true })` **总是**回传 `secrets` 字段，没有 secret
  的命名空间拿到**空数组**；判据写成 `!== undefined`，于是连 `ui-conversation`
  这种纯 UI 设置都被判成「holds credential material」。正确信号是**非空**。
- `settings.describe()` 报的 `ns` 是 entry 自己的 id（`agent-loop`），而
  `pluginManager.listPlugins()` 报的是挂在 `include` 下的带前缀形式
  （`include:agent-loop`）。`candidate.entryId === ns` 永远不成立，于是每个
  宿主命名空间都被判成「belongs to an entry this profile does not report」。
  改成两种拼法都认；**枚举不到的条目依然拒绝**。

### 17. `mcp.probe` 探测未知服务器时抛异常（`console/domains/catalog.js`）
`service.probe()` 对不认识的 server 直接抛错，逃出 domain 后变成一条
`{ ok: false, error }`——没有 `status`、没有 `action`，调用方既无法判断成败也
无法归属。现在就地 catch，回报 `status:'error'` 并带 `action` 与 `name`。

---

## 七、诚实的边界

- `appearance.*` / `ui.*` 在没有浏览器页面时回 `unavailable`（**这是设计**，不是失败）；
  有页面时才真正驱动 DOM —— 这一条已经用真浏览器双向验证过。
- `session.search` 在本 profile 是**关着的**（`session-query` 的 `openAt: "never"`），
  返回的是宿主的真实报错，不是代理吞掉。
- `session.fork` 在**没有已完成回合**时拒绝（`session/fork-unavailable`）——宿主的正确业务拒绝。
- `confirmDestructive` 默认 **关**；本 profile 里显式打开，专门用来证明门会 fire。
- 团队**写操作**需要独占数据根：与桌面版共用时会回 409 `read-only`，这是宿主的互斥保护。
- **pilot RPC 现在要凭据**：端点走宿主鉴权栅栏，匿名请求回 401。凭据来自
  `dsh web` 打印的 `?token=`，或 `$DSH_PILOT_TOKEN`，或发现文件里插件写下的
  token（重启后自动更新），或上次换来的 cookie 缓存。
- `relaunch-busy.json` 会轮换启动密钥，**必须单独跑在最后**。
- 浏览器是否连着会改变 `appearance.*` / `ui.*` 的结果（`unavailable` vs `ok`），
  这两个走查因此不写死期望；UI 的深验独立在 `appearance.json` 与 `ui-full.json`。
- 桌面壳托管的实例上 `host.relaunch` **仍然拒绝**并给出官方指引——这条边界没动。
- 测试用的是独立的 `web` profile 和独立团队数据根；`desktop` profile 一行没改。
