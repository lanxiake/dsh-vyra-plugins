/**
 * 团队快照（规格 §10.4 的"服务端组装快照" + §10.3 的状态徽标）。
 *
 * `[AT]` `lib/snapshot.js:1-9` 把这套设计用一句话讲清了：**读磁盘真相 + 补活体活动，
 * 模型没按协议更新状态也不会骗人**。本模块就是这句话的实现，也是面板（Task 24）唯一
 * 的数据来源。
 *
 * ## 1. 为什么必须在服务端组装，而不是让客户端拼
 *
 * 名册（`teams/<id>.json`）**落后于现实**：模型忘了调 `team_update`，一条已经跑完的任务
 * 会一直停在 `claimed`。签收方只有一个不会落后的信号 —— 宿主的活体注册表
 * （`agents.get(sessionId)?.status`）。但它回答不了"它在干什么"，只能回答"有没有一个
 * turn driver 在跑"。所以两半必须合在**一起**看：
 *
 * | 来源 | 回答什么 | 会不会落后 | 在本模块的落点 |
 * |---|---|---|---|
 * | 名册 | 团队/成员/任务/依赖 | 会（模型没按协议上报） | `team` / `agents[*]` 的持久字段 / `tasks[*]` |
 * | 活体注册表 | 此刻在不在跑 | 不会（但会说不知道） | `agents[*].activity` |
 * | 协调账本 `work.sqlite` | 还有什么信没投出去 | 不会 | `agents[*].unread` |
 * | 事件账本 `events.jsonl` | 发生过多少件事 | 不适用（只追加） | `messageCount` |
 *
 * 客户端只消费派生结果，**不重算** `state` / `depth` / `badge` / `progress`：同一份数据
 * 在服务端与客户端各算一遍，两边迟早会对不上，而"面板显示的和真实状态不一致"恰恰是
 * 规格 §11.2 A-3 要防的东西。
 *
 * ## 2. 活体覆盖**必须**走 `presence.js`，不许照抄规格 §10.4 的那一行
 *
 * 规格 §10.4 的伪代码写的是：
 *
 * ```js
 * activity: live.find(x => x.id === a.sessionId)?.status ?? 'unknown'   // ★ 活体覆盖
 * ```
 *
 * **这一行不能照抄**（Task 11 的报告专门点名了它）。`?.status ?? 'unknown'` 只把
 * "查不到"归成 `unknown`，宿主给了 `'stopping'` / `'error'` / `'RUNNING'` 这类本插件
 * **不认识**的值时会原样灌进快照。而 §10.3 的七级短路里，`activity === 'working'` 是
 * 第一级 —— 客户端一旦拿到一个它不认识的字符串，它既不是 `working` 也不是 `idle`，
 * 落进哪一支取决于客户端自己怎么写，两处各猜一次就是两个答案。
 *
 * 所以这里调 {@link activityOf}：它只交 `'working' | 'idle' | 'unknown'` 三值，不认识的
 * status 一律 `unknown`（不猜"空闲"，也不猜"在跑"）。这条由 `test/snapshot.test.mjs` 的
 * "宿主给了不认识的 status"用例钉住：它断言快照里的 `activity` 只有那三个值、`badge` 也不
 * 被那个值带偏。
 *
 * ⚠️ 未知值**仍可能**出现在快照里，但只出现在 `status` 一个地方 —— 那是名册的原文字段
 * （`{ ...record }` 打底），快照对它的承诺是"原样转述名册"，不是"重新解释"。真正的
 * 防线是：**没有一个 UI 判定读 `status`**（§10.3：所有 UI 判定优先用 `activity`），所以
 * 名册被手改坏时，未知值只影响排障视图，不影响状态灯。
 *
 * `sessionId` 为 `null`（还没物化）、会话不在、查询抛错、服务整个不在（`ctx.get('agents')`
 * 返回 `undefined`）都是 `unknown`，这就是"三值比两值多一档"的意义：**没有证据**不能被
 * 读成任何一端的结论。
 *
 * ## 3. 两层状态分开：`status` 是持久，`activity` 是活体
 *
 * 规格 §10.3 的原话："`agent.status`（持久，3 值）与 `agent.activity`（活体）是两层，
 * 所有 UI 判定优先用 `activity`"。本模块**两个都出**，一个都不覆盖另一个：
 *
 * - `status` 是名册上的事实（`idle` / `working` / `removed`），可以落后；
 * - `activity` 是注册表的事实（`working` / `idle` / `unknown`），可以"不知道"；
 * - `badge` 才是**结论**（{@link agentBadge}），它把两者与名下任务合起来，按 §10.3 的
 *   顺序短路。
 *
 * 只出 `badge` 会让排障时看不见"磁盘说 working、活体说 idle"这个分歧；只出两层又会让
 * 每个客户端各写一份短路表。三层都出，代价是快照大一点（每成员多两三个短字符串）。
 *
 * ## 4. `unread` 的语义：**待投递给它、但还没进它上下文的信**
 *
 * 显式定义（规格没写死这一条，这里裁定）：
 *
 * ```
 * unread(agent) = 寄给它的信封数
 *   寄给它的信封 = 该团队**未结算** work 里 to === agent.id 的那些 work 的 inbox 行
 *   待投递       = delivered_at IS NULL 且 (claimed_at IS NULL 或租约已过期)
 * ```
 *
 * 三件事要说清：
 *
 * 1. **不是"我没回复的消息"**。回复是模型的语义（它可能只回一半、可能用 `steer` 打断
 *    当前轮而不是"回"），账本上没有"我回过了"这个事实。账本上有的只有"这封信投出去
 *    没有"（`delivered_at`，投递 API 返回成功才写）。所以面板上的数字说的是**投递积压**，
 *    不是未读对话。要读者视角的未读数需要一个 `readAt` 字段，P0 没有 —— 那是 P2 的
 *    "`acked_at` 入模确认"与事件账本一起才能给出的事实。
 * 2. **只数未结算的 work**（`db.listOpenWorks`）。一条已经 `done/failed/stopped` 的 work
 *    不可能再有信要投；它残留的 inbox 行不是积压。用的是账本自己的"哪些 work 还开着"
 *    判据，不是本模块另定的。
 * 3. **租约过期的那封算在内**（规格 §7.5：租约过期 → 重新可见 → 下一轮可重投）。这正是
 *    "投递卡住了"要显示给用户的信号，把它排除掉等于把卡住藏起来。
 *
 * 读不到账本时 `unread` 是 **`null`**，不是 `0`：**"没有人给它写信"与"我不知道有没有"
 * 必须分得开**。整份快照的 `inbox` 字段同时给出 `'ok' | 'unavailable'`，让客户端不必靠
 * `null` 猜。
 *
 * ## 5. `depth` 面对的是**已存在的环**，不是"会不会成环"
 *
 * `tasks.js` 的 `wouldCycle` 回答"再派这一单会不会绕成环"，它在派单**前端**跑。`depth`
 * 不同：它读的是磁盘上**已经写着**的依赖，而数据里可以有环 —— `__addTask` 拒绝"指向
 * 不存在的依赖"，但**允许**成环（先建三条，再互相挂上），`assertTeamShape` 也不查依赖
 * 是否成环。
 *
 * ### 为什么不是"递归 + visiting"，也不是"DFS 撞到栈上节点就算环"
 *
 * `[AT]` `state.js:1230-1257` 是"递归 + visiting，遇到环返回 0"。它有两个毛病：深链会
 * 爆栈；而且"谁先被访问"会决定答案 —— 环上先被访问的那条得 0、后访问的得 1，**换一次
 * JSON 键序就换一组列号**（`test/snapshot.test.mjs` 的"环的深度与键序无关"专门钉这个）。
 *
 * 改用"DFS 撞到栈上节点就算环"同样不行：撞到谁取决于从哪个节点出发。
 *
 * ### 本模块的做法（{@link taskDepths}）
 *
 * 1. **Tarjan 求强连通分量**：大小 ≥ 2（或一个自环）的**分量**才是环。分量与起点、与
 *    JSON 键序都无关，所以环上的每个节点都记 **0**（"这一圈没有可信的列号"）。
 * 2. **在缩点后的 DAG 上算最长路径**：环上节点是 0，外侧照常 `1 + max(依赖)`，也就是
 *    "挡在环前面的那层"仍然是 1、2、3……。缩点保证"绕着一圈走一圈升级"不可能发生 ——
 *    一圈 1000 个节点的环不会被画成 1000 个不同层级的长链。
 * 3. **全程显式栈**：Tarjan 与最长路径都不递归，300 层、1000 层的链都不爆栈。
 * 4. **硬上限 {@link DEPTH_CAP}**：即便上面的推理有漏，深度也不会超过它。它只防"坏数据
 *    把列数撑爆"，不限制健康的链（1000 层的链给出 999，超过上限就截在 999）。
 * 5. **悬空依赖不是边**：指向不存在的任务时跳过（与 `[AT]` 一致）。它不贡献深度，但仍然
 *    会让任务 `blocked`（那是 `visualState` 的事，两处判据各自正确）。
 *
 * 结论：`depth` 只用来画 DAG 的第几列。**它不是拓扑序，也不能当调度依据** —— 有环时它
 * 保证的是"有限、自然数、与键序无关"，不是"每条边都从浅指向深"（环上必然有一条边
 * 倒挂，那是环的数学事实）。
 *
 * 代价（写在这里，免得当成"已解决"）：环上节点全挤在第 0 列，所以一个环**外侧**的长尾
 * 不会因为"挂在环后面"而整体后移 —— 它从 1 开始重算。肉眼看到的效果是"坏掉的那一圈与
 * 依赖它的东西画在同一列附近"。DAG 面板（Task 24）应当对含环的团队降级成网格布局
 * （`[AT]` 的 `usesParallelTaskGrid`），而不是硬画列。
 *
 * ## 6. `revision`：只对"有意义的字段"做哈希
 *
 * 规格 §10.4 的客户端 1 Hz 轮询靠 `if-none-match` + 304 省流量。这要求 `revision`
 * 对**同一个状态**给出同一个字符串，对**任何有意义的变化**给出不同的字符串。两个方向
 * 搞错都有代价：
 *
 * - 漏了字段 → 304 命中、面板不更新 → "派活后 1s 内变工作中"（A-3）永远到不了屏幕。
 * - 多算了字段 → 每次轮询都换 `revision` → 304 永远不命中，1 Hz 全量重发，ETag 白做。
 *
 * 所以"参与哈希的字段"是一张**显式清单** {@link KEY_FIELDS}，不是"快照的全部字段"。
 * 不在清单里的字段（标题、描述、人格、`runtimeSetup`、`dependencies` 数组……）改了
 * **不**改 `revision`：它们要么是纯展示文本，要么改的时候一定伴随别的字段一起变（例如
 * 改依赖的那次写一定也写了 `updatedAt`）。反过来，清单里有一项值得单独说明：
 *
 * - **`activity` 在清单里**。它不在磁盘上，但它改的时候磁盘一动不动 —— 只有注册表知道
 *   "它开始跑了"。漏了它，A-3 的核心场景（派活 → 1 秒内变"工作中"）就会因为 304 而
 *   看不见。
 * - **`messageCount` 在清单里**：事件账本多一行，面板上的消息计数就该多一。
 * - **`unread` 在清单里**：多一封信要给用户看见。
 *
 * 哈希用 `node:crypto` 的 sha256，输入是**规范化后的 JSON**（对象键按字典序排列、数组
 * 保持顺序），于是"同一个状态"与"同一个磁盘键序"无关。
 *
 * ## 7. 错误一律是判别式的
 *
 * 路由层（Task 17）要把它们翻成 HTTP 状态码，所以每个错误都带 `code` 与 `status`：
 *
 * | `code` | `status` | 什么时候 | 客户端该怎么办 |
 * |---|---|---|---|
 * | `team-not-found` | 404 | 名册文件不存在 | 从列表里摘掉 |
 * | `broken-json` | 409 | 名册读出来不是 JSON（重读 3 次之后） | 提示"数据损坏，请修文件" |
 * | `schema-too-new` | 409 | 名册版本高于本插件 | 提示升级插件（带 `schemaVersion`） |
 * | `invalid-team` | 409 | 名册形状不合法 | 同上 |
 * | `unsafe-id` | 400 | 团队 id 含路径分隔符 / `..` / `:` / NUL | bug |
 * | `no-data-root` | 500 | `rt` 没给出数据根目录 | 装配问题（提示看日志） |
 * | `events-unreadable` | 500 | 事件账本读不动（**不是**不存在） | 同上 |
 *
 * **账本（`work.sqlite`）不可用不是错误**：它是"另一个窗口正在用"这件事的正常形态
 * （`node:sqlite` 的 `SQLITE_BUSY`），把整份快照打成 500 会让面板在另一个窗口开着的
 * 时候完全看不见。这里降级成 `inbox: 'unavailable'`、每个成员的 `unread: null`。
 *
 * 这一条与"事件账本读不动就报错"看似不一致，理由不同：事件账本是只追加的普通文件，
 * 读不动意味着磁盘/权限出了问题，而那时 `messageCount` 是一个**谎**；协调账本是 SQLite，
 * 被锁住是**设计中的**并发形态，少一个数字不构成谎（它是 `null`）。
 *
 * @module dsh-vyra-agent-team/snapshot
 */
import { createHash } from 'node:crypto'

import { readCatalog } from './catalog.js'
import { ACTIVITY, activityOf } from './members/presence.js'
import { DEFAULT_MAX_CONCURRENT, HARD_CAP_CONCURRENT, maxConcurrentTasksOf } from './bot/store.js'
import { readEventsDetailed } from './state/events.js'
import { INVALID_TEAM, SCHEMA_TOO_NEW, TEAM_NOT_FOUND, UNSAFE_ID, readTeam } from './state/team.js'
import { visualState } from './tasks.js'

/**
 * 快照的结构版本。
 *
 * 客户端（Task 23）应当先看它：形状变了（加字段不算，改名/删字段/改语义算）就 +1，客户端
 * 据此拒绝渲染一份它读不懂的快照，而不是猜。
 * @type {number}
 */
export const SNAPSHOT_SCHEMA = 1

/**
 * 算并发读数时"占名额"的状态。
 *
 * 与 `lib/bot/tasks.js` 的 `ACTIVE_STATUSES` 同口径：`pending` **不**算 —— 它还没建会话
 * （设计 §D.3）。这里独立写一份而不是 import，是因为 `snapshot.js` 不该依赖任务存储
 * （它会引入 fs）；两处的一致性由 `test/snapshot.test.mjs` 的并发读数用例钉住。
 * @type {ReadonlySet<string>}
 */
const ACTIVE_FOR_CONCURRENCY = new Set(['claimed', 'in_progress'])

/**
 * 任务徽标的全部取值。
 *
 * 与 `constants.js` 的 `VISUAL_TASK_STATE` **同一组**（顺序也一致：`pending` 视觉上是
 * `open`）。单独起名是因为面板要的是"徽标"这个词，而 `state` 是派生规则的名字；两者
 * 若有一天要分开（例如给 `open` 加一个"排队中"的别名），只改这里。
 *
 * @type {ReadonlyArray<string>}
 */
export const TASK_BADGE = Object.freeze(['open', 'blocked', 'claimed', 'running', 'completed', 'failed', 'cancelled'])

/**
 * Agent 徽标的全部取值，顺序即规格 §10.3 的短路顺序（先命中者胜）。
 *
 * | # | 徽标 | 判定 |
 * |---|---|---|
 * | ⓪ | `needs-attention` | 被标了 `blocked` / `paused`（P2 §12.1，由 `failure-class` 写） |
 * | ① | `working` | `activity === 'working'`（活体优先） |
 * | ② | `failed` | 名下任一任务 `status === 'failed'` |
 * | ③ | `blocked` | 名下任一任务 `state === 'blocked'` |
 * | ④ | `delivered` | 名下有任务且**全部** `completed` |
 * | ⑤ | `pending` | 名下有任务（未命中以上） |
 * | ⑥ | `unassigned` | 名下无任务 |
 * | ⑦ | `removed` | `status === 'removed'` |
 *
 * ⚠️ ①–⑥ 的顺序是规格原文；⑦ 与 ⓪ 的位置见 {@link agentBadge} 的说明。
 *
 * ⚠️ `needs-attention` **必须在这个数组里**：它是"徽标的全部取值"这份契约的一部分，
 * 而 `test/snapshot.test.mjs` 有一条用例断言 `agentBadge()` 的每个返回值都在里面。
 * 漏了它，那条用例就会在一个"真的被标了 blocked"的成员上红 —— 而这个成员恰恰是
 * 最该被看见的那一个。
 * @type {ReadonlyArray<string>}
 */
export const AGENT_BADGE = Object.freeze([
  'needs-attention',
  'working',
  'failed',
  'blocked',
  'delivered',
  'pending',
  'unassigned',
  'removed',
])

/**
 * `depth` 的硬上限（DAG 最多画这么多列）。
 *
 * 一个兜底，不是一个语义：Tarjan 缩点已经让"环"必然有界，这里防的是"上一步推理有漏"
 * 时列数被撑爆。它限制的是**列数**，不是链长 —— 但超过它的链会被截在 {@link DEPTH_CAP}
 * （1000 层的链给出 999，一千零几层的链同样给 999）。取 1000 的理由是 DAG 面板（Task 24）
 * 本来画不了更多列，而超过 1000 层的依赖链只可能来自手改数据。
 * @type {number}
 */
export const DEPTH_CAP = 1000

/**
 * 每节点允许展开的依赖边数（`O(V × 本值)` 的总预算）。
 *
 * 正常数据里每条边最多被展开一次（入栈标记保证），所以预算永远用不完。它只在"有人把入栈
 * 标记写坏、同一个节点被反复压栈"时生效 —— 那时它会截断遍历，让坏数据得到一个降级结果，
 * 而不是让进程卡死（审查 M-R1 / M-R2 的 `OnFatalError`）。
 * @type {number}
 */
const EDGE_BUDGET_PER_NODE = 8

/**
 * 参与 `revision` 的字段（"有意义的字段"清单）。
 *
 * 三种写法（解析见 `parseKeyField`）：
 *
 * - `'messageCount'` / `'inbox'`：顶层标量，直接取 `snap[字段]`；
 * - `'team.id'`：**对象**容器里的字段（`snap.team.id`）；
 * - `'agents[].badge'`：**数组**容器里每个元素的字段，按元素 `id` 排序后逐个取值。
 *
 * 为什么按元素列出而不是把整个对象哈希进去：名册里有一半字段是**展示文本**（标题、
 * 描述、人格、`runtimeSetup`），改它们不该让 304 失效 —— 见模块注释第 6 节。
 *
 * 加一项之前问自己一句：**它变了，面板上该不该跟着变？** 该变就加，纯展示就不加。
 * 清单里的每一项都有一条用例（`test/snapshot.test.mjs` 的 revision 一节）。
 *
 * @type {ReadonlyArray<string>}
 */
export const KEY_FIELDS = Object.freeze([
  'team.id',
  'team.name',
  'team.phase',
  'team.halted',
  'agents[].id',
  // 名字 / 角色 / 失败原因：**界面上直接显示的**，改了必须让面板刷新（审查 Important-2）。
  // 判据只有一句："用户能在面板上看见的，就该进清单。"
  'agents[].name',
  'agents[].role',
  'agents[].isLead',
  'agents[].spawnError',
  'agents[].status',
  'agents[].activity',
  'agents[].badge',
  'agents[].progress',
  'agents[].currentTask',
  'agents[].unread',
  'tasks[].id',
  // 任务标题：列表里直接显示（审查 Important-2）。
  'tasks[].subject',
  'tasks[].status',
  'tasks[].state',
  'tasks[].assignee',
  'tasks[].depth',
  'tasks[].inCycle',
  // 环成员清单变了（哪怕深度数字没变）也要刷新：客户端据此切换布局。
  'cycleTaskIds',
  'messageCount',
  'inbox',
])

/** `agentBadge` 的入参形状……只用于 JSDoc，不导出。 */

/**
 * 快照自己的错误码（`state/team.js` 的那些直接透传）。
 *
 * 与 `team.js` 一样，`code` + `status` 是**契约**：路由层按它们分支，不匹配文案。
 */
export const SNAPSHOT_ERROR = Object.freeze({
  TEAM_NOT_FOUND, // 名册不存在
  BROKEN_JSON: 'broken-json', // 名册不是 JSON（`state/team.js` 与 `state/atomic.js` 共用）
  SCHEMA_TOO_NEW, // 名册版本更高
  INVALID_TEAM, // 名册形状不合法
  UNSAFE_ID, // 团队 id 会跑出数据目录
  NO_DATA_ROOT: 'no-data-root', // rt 没给数据根目录
  EVENTS_UNREADABLE: 'events-unreadable', // 事件账本读不动（不存在不算）
})

/** {@link SNAPSHOT_ERROR} → HTTP 状态码。路由层照抄这张表，不要自己再写一份。 */
const STATUS_BY_CODE = Object.freeze({
  [SNAPSHOT_ERROR.TEAM_NOT_FOUND]: 404,
  [SNAPSHOT_ERROR.BROKEN_JSON]: 409,
  [SNAPSHOT_ERROR.SCHEMA_TOO_NEW]: 409,
  [SNAPSHOT_ERROR.INVALID_TEAM]: 409,
  [SNAPSHOT_ERROR.UNSAFE_ID]: 400,
  [SNAPSHOT_ERROR.NO_DATA_ROOT]: 500,
  [SNAPSHOT_ERROR.EVENTS_UNREADABLE]: 500,
})

/**
 * 判"值是普通对象"（不是数组、不是 `null`）。
 * @param {unknown} value - 待判的值。
 * @returns {boolean}
 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 抛一个判别式错误：`code` 决定 HTTP 状态，`message` 是给人看的整句。
 *
 * 已经被 `team.js` 打过 `code` 的错误**原样复用**（保留它的 `path` / `schemaVersion` /
 * `backup` 等细节），只补上 `status`。
 *
 * @param {string} code - {@link SNAPSHOT_ERROR} 之一。
 * @param {string} message - 人话。
 * @param {object} [extra] - 附加字段（`cause`、`path` 等）。
 * @returns {Error}
 */
function fail(code, message, extra = {}) {
  const error = new Error(message, extra.cause === undefined ? undefined : { cause: extra.cause })
  return Object.assign(error, { code, status: STATUS_BY_CODE[code] ?? 500 }, extra)
}

/**
 * 把 `team.js` / `paths.js` 抛出的错误补上 `status`，并给**没有 `code` 的那一类**补一个。
 *
 * 三种来源：
 *
 * 1. `team.js` 打的 `code`（`team-not-found` / `broken-json` / `schema-too-new` /
 *    `invalid-team`）—— 认得，只补 `status`。
 * 2. `paths.js` 的 `requireSafeTeamId` 在团队 id 含 `/`、`\`、`:`、NUL 或 `..` 时抛一个
 *    **裸 `TypeError`**（没有 `code`）。它是"调用方给了个会跑出数据目录的 id"，也就是
 *    {@link SNAPSHOT_ERROR.UNSAFE_ID} —— 这里把它翻译过来。判据是
 *    **`error instanceof TypeError`**，而不是匹配消息文案：`paths.js` 只在这一处抛
 *    `TypeError`，而它的 `code` 缺失正是这里要补的东西。
 * 3. 其余（磁盘 I/O 出问题，例如权限）—— **原样上抛，不编 `code`**。把一次权限错误
 *    报成"数据损坏"或"ID 不合法"都会把排障方向带偏；路由层会把它当 500，日志里有原始
 *    `message`。
 *
 * @param {unknown} error - `readTeam` 抛出的东西。
 * @param {string} teamId - 调用方给的团队 id（进消息用）。
 * @returns {never}
 */
function rethrowTeamError(error, teamId) {
  if (error !== null && typeof error === 'object' && typeof error.code === 'string' && STATUS_BY_CODE[error.code] !== undefined) {
    error.status = STATUS_BY_CODE[error.code]
    throw error
  }
  if (error instanceof TypeError) {
    throw fail(SNAPSHOT_ERROR.UNSAFE_ID, `团队 id 不合法（不能含路径分隔符、".."、":" 或 NUL）：${JSON.stringify(teamId)}`, {
      cause: error,
    })
  }
  throw error
}

/**
 * `rt` 上的数据根目录。
 *
 * 与调度器（`lib/scheduler.js` 的 `dataRootOf`）同一套来源：同步的 `root` 字符串，或
 * 异步的 `dataRoot()` 函数。两样都没有时**不猜** —— 猜出来的目录会让快照描述另一个
 * 团队。这里是一个**错误**（`no-data-root`）而不是空快照："面板没数据"与"装配错了"
 * 是两件事。
 *
 * @param {object} rt - 运行时（Task 18 装配）。
 * @returns {Promise<string>}
 * @throws `code: 'no-data-root'`。
 */
async function dataRootOf(rt) {
  if (isRecord(rt) && typeof rt.root === 'string' && rt.root !== '') return rt.root
  if (isRecord(rt) && typeof rt.dataRoot === 'function') {
    let root
    try {
      root = await rt.dataRoot()
    } catch (cause) {
      throw fail(SNAPSHOT_ERROR.NO_DATA_ROOT, `rt.dataRoot() 抛错：${messageOf(cause)}`, { cause })
    }
    if (typeof root === 'string' && root !== '') return root
  }
  throw fail(SNAPSHOT_ERROR.NO_DATA_ROOT, 'rt 没有给出数据根目录（既没有 rt.root，也没有可用的 rt.dataRoot()）')
}

/** 把任意值渲染成一句短消息（错误链上用它拼人话）。 */
function messageOf(value) {
  if (value instanceof Error) return value.message
  return typeof value === 'string' ? value : JSON.stringify(value) ?? String(value)
}

/**
 * 活体注册表：`ctx.get('agents')`。
 *
 * **只走 `ctx.get`，不读 `rt.agents` 字段。** 这两者的区别不是风格：`agents` 是
 * `AgentRegistry extends Service`，它的生命期挂在提供者 fiber 上，配置变更 / 插件重装会走
 * `INACTIVE → UNLOADING → LOADING → ACTIVE`，那整个窗口里 `ctx.get('agents')` 都是
 * `undefined`。**恰恰是那些 Agent 所在的 fiber 正在重启** —— 这时"没有活体证据"是事实，
 * 而"活体说全员 idle"是谎。`presence.js` 把 `undefined` 归成 `no-service` → `'unknown'`，
 * 正是我们要的降级方向。
 *
 * `rt.get` 缺失或抛错同样归成 `undefined`（`presence.js` 会给出 `no-service`）。
 *
 * @param {object} rt - 运行时。
 * @returns {unknown} `agents` 服务，或 `undefined`。
 */
/**
 * 快照里的 `bots` 段。
 *
 * **为什么按 name 对齐而不是按 id**：`bots/<botId>` 与 `teams/*.json` 的 `agents[a_xxx]`
 * 是两套 id（迁移时 `a_x → b_x`，但没有硬性保证）。面板要显示"这个 Bot 现在忙不忙"，
 * 而忙闲读数在 `members` 上（它按 `agents` 算）。用 **名字** 对齐是唯一在迁移前后都成立
 * 的判据；对不上就让读数为 0，不猜。
 *
 * 读不到 Bot 列表时回 `[]`：那是"还没有 Bot"，面板显示空态，不是错误。
 *
 * @param {object} rt
 * @param {object[]} members - 已算好的成员列表（含 `busyCount` / `queuedCount` / `maxConcurrentTasks`）
 * @returns {object[]}
 */
/** 群聊一次最多带多少条（够看，又不会让 1 Hz 的快照变重）。 */
const CHAT_TAIL = 60

/**
 * 快照里每个 Bot 最多带多少条任务。
 *
 * 名册本身不设上限（那是历史记录），但快照是 1 Hz 轮询的热路径：
 * 一个跑久了的 Bot 能有几百条任务，全量传过去会把带宽与渲染一起拖垮。
 * 面板一次只看最近 5 条（可翻页），200 足够翻 40 页。
 */
const TASKS_PER_BOT_CAP = 200

/**
 * 事件账本尾部 → 群聊视图能直接渲染的行。
 *
 * 只留 `kind` / `by` / `text` / `at` / `task` / `from` / `to`：账本里还有一堆内部字段，
 * 整条丢给前端既浪费带宽，也会把内部状态漏进 UI。
 *
 * @param {Array<object>} events - 事件账本（正序）。
 * @returns {Array<object>}
 */
function chatTailOf(events) {
  const list = Array.isArray(events) ? events : []
  // ★ 先按"群聊会显示的事件"过滤，再取尾部。以前先 `slice(-60)` 再进前端过滤：
  //   一个活跃团队里 task-update / settle 这类内部事件足以把 60 条挤满，用户看到的是
  //   "群里没消息"——其实是被内部事件顶掉了。`messageCount` 仍然数全部事件，不在这里改。
  const visible = list.filter((event) => {
    const kind = event?.kind ?? event?.type
    return kind === 'user' || kind === 'group' || kind === 'dispatch' || kind === 'pass'
  })
  return visible.slice(-CHAT_TAIL).map((event) => ({
    kind: event?.kind ?? event?.type ?? '',
    by: event?.by ?? event?.from ?? '',
    text: typeof event?.text === 'string' ? event.text : '',
    at: typeof event?.at === 'number' ? event.at : (typeof event?.t === 'number' ? event.t : null),
    task: event?.task ?? null,
    from: event?.from ?? null,
    to: event?.to ?? null,
  }))
}

function botsOf(rt, members, tasks = []) {
  // 优先用**同步**的那条（`rt.botsSnapshot`）：快照是 1 Hz 轮询的热路径，不能为它 await 一次目录读。
  //
  // 但 `botsSnapshot` 只有装配层给得出（它缓存了最近一次建索引时读到的 Bot）。
  // 拿不到同步源时**不要直接放弃** —— 那会让"Bot 明明存在、面板却空着"（真机实测踩到过）。
  // 退一步用 `rt.listBots()`；它若回 Promise，就作为一条**已 resolve** 的值处理不了，
  // 这时返回 `null` 表示"这一轮不知道"，调用方据此决定是否保留上一轮的结果。
  const sync = typeof rt?.botsSnapshot === 'function' ? rt.botsSnapshot : null
  let listed
  if (sync !== null) {
    try {
      listed = sync.call(rt)
    } catch {
      listed = null
    }
  }
  if (listed === null || listed === undefined) {
    const read = rt?.listBots
    if (typeof read !== 'function') return []
    try {
      listed = read.call(rt)
    } catch {
      return []
    }
  }
  // 异步源：这一轮不带 bots（下一轮再说）。**不返回空数组**，让调用方区分"没有 Bot"与"还没读到"。
  if (listed !== null && typeof listed?.then === 'function') return null
  const bots = Array.isArray(listed?.bots) ? listed.bots : []
  return bots.map((bot) => {
    const member = members.find((item) => item.name === bot.name)
    // ★ 这个 Bot **自己的**任务（M5"一个 Bot 多条"的展示来源）。
    //
    // 前端 `BotPanel` 里有一行 `Array.isArray(selected?.tasks) ? selected.tasks : []` ——
    // 少了这个字段它就是恒空数组，"一个 Bot 在跑几条"在真机上永远显示成"还没有任务"。
    //
    // 归属判据用**成员名**而不是 id：名册 `a_xxx` 与 Bot `b_xxx` 是两套命名，而 `members`
    // 本来就是按名字对齐过来的（同一个 `member` 变量），沿用同一条判据才不会出现
    // "并发读数按名字对上了、任务却按 id 对不上"。
    const mine = member === undefined
      ? []
      : tasks.filter((task) => task.assignee === member.id)
    // ★ 面板的「Bot 管理 / 预览」要展示的字段必须**由服务端给出**。
    //
    //   以前这里只给 id/name/role/persona 与读数，面板却去读 `model` / `im` /
    //   `teamIds` / `foregroundSessionId` / `instructions` —— 那些字段在快照里**不存在**，
    //   于是预览里"模型 / IM / 前台会话 / 所属团队 / 工作说明"永远是「（无）」（真机渲染实测）。
    //   现在按面板真正读的清单补齐；会话 id 取名册成员上的那个（它才是当前在用的）。
    const model = isRecord(bot.model)
      ? [bot.model.provider, bot.model.model].filter((part) => typeof part === 'string' && part !== '').join('/')
      : ''
    return {
      id: bot.id,
      name: bot.name,
      role: typeof bot.role === 'string' ? bot.role : '',
      persona: typeof bot.persona === 'string' ? bot.persona : '',
      instructions: typeof bot.instructions === 'string' ? bot.instructions : '',
      isDefault: bot.isDefault === true,
      /**
       * ★ 这个 Bot 是不是团队的**队长**（用户 2026-12-03：概览要按队长 / 队员分组）。
       *
       * 判据是"名册里那个人 `isLead`"——按**名字**对齐（与并发读数同一条判据，
       * 因为 `b_xxx` 与 `a_xxx` 是两套 id）。对齐不上时退回 `bot.isDefault`
       * （种子团队里 Lead 两者都为真）。
       */
      isLead: member?.isLead === true,
      /**
       * ★ 能力 / 技能 / 屏蔽工具（用户 2026-12-05）。
       *
       * 面板的「编辑 Bot」抽屉用它回显勾选状态。缺这三个字段时抽屉里永远是**全不勾**，
       * 用户以为"没配过"，一保存就把原有能力清空了 —— 那是比"看不到"更糟的静默数据丢失。
       */
      capabilities: Array.isArray(bot.capabilities) ? bot.capabilities.filter((id) => typeof id === 'string') : [],
      skills: Array.isArray(bot.skills) ? bot.skills.filter((name) => typeof name === 'string') : [],
      denyTools: Array.isArray(bot.denyTools) ? bot.denyTools.filter((name) => typeof name === 'string') : [],
      maxConcurrentTasks: maxConcurrentTasksOf(bot),
      /**
       * ★ `busyCount` / `queuedCount` 与 `activeTasks` / `queuedTasks` 是**同一份数据
       * 的两个名字**（用户 2026-12-05 查出来的）。
       *
       * 客户端 `botReadout()` 读的是 `activeTasks` / `queuedTasks`（`bot-first.js:296-297`），
       * 而服务端一直只产出 `busyCount` / `queuedCount` —— 两套名字对不上，`derived` 判据
       * 恒为 `false`，面板上的「N/M 在跑」退回**前端自己数任务列表**。
       *
       * 现在两个名字都给：老读者（`test/snapshot.test.mjs` 有四条断言读 `busyCount`）继续有效，
       * 新读者拿到的是服务端算好的数。`maxConcurrentTasks` 两个名字本来就有，不用补。
       */
      busyCount: member?.busyCount ?? 0,
      queuedCount: member?.queuedCount ?? 0,
      activeTasks: member?.busyCount ?? 0,
      queuedTasks: member?.queuedCount ?? 0,
      activity: member?.activity ?? ACTIVITY.UNKNOWN,
      face: bot.face ?? { kind: 'initial' },
      /** 模型 `provider/model`（没配置就是空串）。面板预览直接显示。 */
      model,
      /** IM 绑定（与 `botHeader` 的 `imText` 读的同一个形状）。 */
      im: isRecord(bot.im) ? { channel: typeof bot.im.channel === 'string' ? bot.im.channel : '' } : null,
      /** 所属团队。 */
      teamIds: Array.isArray(bot.teamIds) ? bot.teamIds.filter((id) => typeof id === 'string') : [],
      /**
       * 前台会话：**名册成员上的那个**优先。
       *
       * `bot.foregroundSessionId` 是物化时写回 Bot 文件的值，可能比名册慢一拍；而"这个 Bot
       * 现在用哪条会话说话"的权威是名册（派单也读它）。
       */
      foregroundSessionId: (typeof member?.sessionId === 'string' && member.sessionId !== '')
        ? member.sessionId
        : (typeof bot.foregroundSessionId === 'string' ? bot.foregroundSessionId : ''),
      // 只给前端画任务行要用的字段：标题、状态、状态色、会话、依赖。
      // 不整个 `task` 丢过去 —— 那份东西带着 description/result/evidence，
      // 一个 Bot 十条任务就会让 1 Hz 的快照膨胀好几倍。
      //
      // ★ 每个 Bot 最多带 `TASKS_PER_BOT_CAP` 条：名册本身不设上限（那是历史记录），
      //   但快照是 1 Hz 轮询的热路径，一个跑了几个月的 Bot 能有几百条任务，
      //   全量传过去会把带宽和渲染都拖垮。取**最近**的那些（按 createdAt 倒序）。
      /**
       * ★ 日常对话不是任务（用户 2026-12-04：「用户日常的询问和对话，不应该加入到 BOT 的任务列表」）。
       *
       * 名册里 `kind: 'chat'` 的那些是"用户在群里说的一句话"——它确实会建一条 work 用来
       * 投递，但它是**对话**，不该出现在任务看板、任务条数与进度里。这里把它单独放
       * `conversations`，`tasks` 只留真正的派活。
       *
       * 两个数组都按 `TASKS_PER_BOT_CAP` 截断：快照是 1 Hz 热路径。
       */
      tasks: mine
        .filter((task) => task.kind !== 'chat')
        .slice()
        .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
        .slice(0, TASKS_PER_BOT_CAP)
        .map((task) => ({
        id: task.id,
        subject: task.subject,
        status: task.status,
        state: task.state,
        badge: task.badge,
        // ★ 任务自己的会话。少了它，面板每一行都显示「尚未分配会话」—— 包括正在跑的
        //   （真机渲染实测：进行中的任务写着"尚未分配会话"，与"排队中"完全分不开）。
        sessionId: typeof task.sessionId === 'string' && task.sessionId !== '' ? task.sessionId : null,
        // ★ 任务的来源：`chat` = 用户在群里说的一句话（不是派活）。
        //   原型靠它把这一行标成「主对话」，和 Bot 自己派出来的真任务分开。
        kind: task.kind === 'chat' ? 'chat' : 'task',
        // 创建时间给聊天里的"正在处理 N 秒"用（面板不该自己编一个开始时间）。
        createdAt: Number.isFinite(task.createdAt) ? task.createdAt : null,
        assignee: task.assignee,
        dependencies: task.dependencies,
        depth: task.depth,
        inCycle: task.inCycle,
      })),
      /** 日常对话（同一形状，只是不混进任务）。聊天状态条与「正在处理」读它。 */
      conversations: mine
        .filter((task) => task.kind === 'chat')
        .slice()
        .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
        .slice(0, TASKS_PER_BOT_CAP)
        .map((task) => ({
          id: task.id,
          subject: task.subject,
          status: task.status,
          state: task.state,
          badge: task.badge,
          sessionId: typeof task.sessionId === 'string' && task.sessionId !== '' ? task.sessionId : null,
          kind: 'chat',
          createdAt: Number.isFinite(task.createdAt) ? task.createdAt : null,
          assignee: task.assignee,
        })),
    }
  })
}

/**
 * 账本里"投递成立、入模未证实"的那批信（P2 §5.3 的 `needs_verification`）。
 *
 * ## 为什么它必须进快照
 *
 * `reconcile.js` 早就把这个结论算出来了，但它**只写了一行日志**。对用户来说那等于不存在：
 * 一条活投出去了、模型可能读到也可能没读到，而面板上什么也看不见 —— 用户看到的是
 * "我发了消息，Bot 一直没回"，然后只能重启或重发（重发会让模型看两遍）。
 *
 * 现在按**成员**汇成一句话（"N 条投递无法确认"），面板拿它显示一个"待核实"标。
 *
 * ## fail-closed，且**不重投**
 *
 * 这里只**读**账本，一个字节都不写 —— 是否重投是用户的决定。`reconcile.js` 的注释写得很
 * 清楚：宿主没有跨投递去重，自动重投会让模型看见两遍同一句话。
 *
 * ## 账本读不出来时不编数字
 *
 * 回 `null`（"不知道"），不是 `[]`（"一条都没有"）。两者在界面上长得不一样：前者不显示
 * 这个标，后者显示"0"——而"0"是一句谎言。
 *
 * @param {object | null} db - 账本（可能没有）。
 * @param {string} teamId
 * @returns {Promise<Map<string, number> | null>} agent id → 待核实条数；读不到就 `null`。
 */
async function needsVerificationByAgent(db, teamId) {
  if (db === null || typeof db.unackedInbox !== 'function') return null
  let rows
  try {
    rows = await db.unackedInbox(teamId)
  } catch {
    return null
  }
  if (!Array.isArray(rows)) return null
  const counts = new Map()
  for (const row of rows) {
    const to = typeof row?.to === 'string' ? row.to : null
    if (to === null) continue
    counts.set(to, (counts.get(to) ?? 0) + 1)
  }
  return counts
}

/**
 * 团队上的 `plan`（staging / §10.5）→ 面板能直接画的形状。
 *
 * 两种读法都要认：`team.plan`（`team_plan` / `team_approve` 写的那份）与老位置的
 * `team.planReview`（规格 §3.2 的字段名，P0 的团队文件里可能只有它）。前者优先 ——
 * 它是现在真正被工具写入的那个。
 *
 * **只取展示用的几项**（成员/任务清单里的每一条也只留名字与标题）：计划是给人看的，
 * 不是第二份名册。`null` 表示这个团队没有计划。
 *
 * @param {unknown} team
 * @returns {object | null}
 */
function planOfTeam(team) {
  const source = isRecord(team) ? team : {}
  const plan = isRecord(source.plan) ? source.plan : null
  if (plan === null) {
    // 老字段：只有状态、没有清单。仍然报出来（界面说"有一份计划在等审阅"），
    // 但不编造成员与任务。
    if (typeof source.planReview !== 'string' || source.planReview === '') return null
    return {
      state: source.planReview,
      stagedAt: null,
      approvedAt: null,
      discardedAt: null,
      by: null,
      summary: '',
      members: [],
      tasks: [],
    }
  }
  const listOf = (value) => (Array.isArray(value) ? value.filter(isRecord) : [])
  return {
    state: typeof plan.state === 'string' ? plan.state : '',
    stagedAt: Number.isFinite(plan.stagedAt) ? plan.stagedAt : null,
    approvedAt: Number.isFinite(plan.approvedAt) ? plan.approvedAt : null,
    discardedAt: Number.isFinite(plan.discardedAt) ? plan.discardedAt : null,
    feedbackAt: Number.isFinite(plan.feedbackAt) ? plan.feedbackAt : null,
    by: typeof plan.by === 'string' ? plan.by : null,
    summary: typeof plan.summary === 'string' ? plan.summary : '',
    members: listOf(plan.members).map((member) => ({
      name: typeof member.name === 'string' ? member.name : '',
      role: typeof member.role === 'string' ? member.role : '',
    })),
    tasks: listOf(plan.tasks).map((task) => ({
      subject: typeof task.subject === 'string' ? task.subject : '',
      assignee: typeof task.assignee === 'string' ? task.assignee : '',
      description: typeof task.description === 'string' ? task.description : '',
    })),
  }
}

/**
 * 组装一份团队快照（规格 §10.4）。
 * @param {object} rt - 运行时。
 * @returns {unknown} `rt.get('agents')` 的活体服务（可能没有）。
 */
function liveServiceOf(rt) {
  if (!isRecord(rt) || typeof rt.get !== 'function') return undefined
  try {
    return rt.get('agents')
  } catch {
    return undefined
  }
}

/**
 * 账本：`rt.db`（对象或返回它的函数）。
 *
 * **不会自己开库**（审查 Minor-6）：装配层（Task 18）必须提供 `rt.db`；没提供时这一半
 * 就是 `inbox: 'unavailable'`。早期版本会在缺 `rt.db` 时 `openDb(root)` —— 那会在一次
 * **只读**的 HTTP GET 里创建 `work.sqlite`（建目录 + 建表），与"快照不写盘"自相矛盾。
 * 现在的行为是：**只读快照一个字节都不写**，宁可少一个数字（`unread: null`），也不改磁盘。
 *
 * 代价：装配层如果忘了给 `rt.db`，面板上的未读角标会一直显示"—"（`unread === null`）。
 * 这是一个**显式**的降级，路由那条用例钉住了它；比"默默建库"好。
 *
 * @param {object} rt - 运行时。
 * @returns {Promise<{ db: object | null }>}
 */
async function ledgerOf(rt) {
  try {
    const given = isRecord(rt) && typeof rt.db === 'function' ? await rt.db() : isRecord(rt) ? rt.db : undefined
    if (isRecord(given) && typeof given.listOpenWorks === 'function') return { db: given }
    return { db: null }
  } catch {
    return { db: null }
  }
}

/**
 * 任务表 → 以 id 为键的普通对象（跳过任何不是对象的条目）。
 *
 * 读名册这条路径上 `tasks` 一定是一个对象（`assertTeamShape` 在写的时候就查过），但
 * 快照也可能读到**手改过的文件**（`readTeam` 只做迁移，不做形状校验），所以这里不假设。
 *
 * 入参是**任务表本身**（`team.tasks`），不是团队 —— 需要"额外过滤"的调用方自己先取表。
 *
 * @param {unknown} table - 任务表。
 * @returns {Record<string, Record<string, unknown>>}
 */
function taskTableOf(table) {
  const source = isRecord(table) ? table : {}
  const out = {}
  for (const [key, value] of Object.entries(source)) {
    if (isRecord(value)) out[key] = value
  }
  return out
}

/**
 * 依赖图的分析：**哪些任务在环上**、**每个任务在第几列**。
 *
 * 这是本模块里唯一会遍历用户数据形状的函数，所以它有两个职责，**分开**承担：
 *
 * ### 职责一：一定算完（不取决于"环判得对不对"）
 *
 * 一次 HTTP GET 触发的快照如果卡死，带走的是整个宿主进程（审查 M-R1 / M-R2 实测：把缩点
 * 判据弄错之后，环数据集让 `node --test` 直接 `OnFatalError`）。所以 `sweep` 自带两层：
 *
 * 1. **入栈即标记**：节点在**被压进栈的那一刻**就打上"在栈上"标记，一个已在栈上的节点
 *    永远不会被第二次压栈（那就是一条回边）。这是**结构性**保证，**不依赖任何环判据** ——
 *    所以"取消缩点""只认自环"这类错误只会让**答案**不理想，不会让遍历停不下来。
 * 2. **边预算** `EDGE_BUDGET_PER_NODE`：展开的边数超过 `节点数 × 该值` 就返回已有结果。
 *    正常数据永远用不到它；它是给"第 1 层被改坏"准备的兜底。
 *
 * ### 职责二：环判得准（只由 Tarjan 负责，单一来源）
 *
 * 判"在环上"用 {@link cycleComponents}（Tarjan SCC）。**没有第二条判据** —— 曾经试过
 * "剪掉一个节点再算一遍，看谁变浅"当见证，但那个判据在健康 DAG 上也成立（剪掉 C 会让
 * B 从 1 变成 0），会把正常团队误报成有环。**一个错的第二判据比没有第二判据更糟**：
 * 它会让 `cycles` 说谎，而 `cycles` 正是 Task 24 用来决定"要不要降级布局"的依据。
 *
 * 环判错时的后果是**有界且可见**的：`cycles` 少了几个（面板少标一个环），或深度不理想
 * （某些任务挤在同一列）；不会挂起，也不会让数据消失。
 *
 * ### 深度怎么算
 *
 * `depth(t) = 1 + max(依赖的 depth)`，没有真实依赖 → 0。环上节点**从图里剪掉**（记 0），
 * 剪完之后图必然无环，所以那一遍给出的是精确的最长路径 —— 环外侧的节点从 1 重新数。
 *
 * @param {Record<string, Record<string, unknown>>} table - 任务表。
 * @returns {{ depths: Record<string, number>, cycles: string[] }} 深度表与**坐在环上的任务 id（升序）**。
 */
function analyseDependencies(table) {
  const ids = Object.keys(table).sort()
  /** 一个节点的真实依赖（表内、去重、按 id 升序，**不含自指**）。 */
  const dependenciesOf = (id) => {
    const dependencies = Array.isArray(table[id]?.dependencies) ? table[id].dependencies : []
    return [...new Set(dependencies)]
      .filter((dependency) => typeof dependency === 'string' && dependency !== id && table[dependency] !== undefined)
      .sort()
  }
  const byId = new Map()
  for (const id of ids) byId.set(id, dependenciesOf(id))

  /**
   * 一次**有界**的最长路径计算：`depth(t) = 1 + max(已算完依赖的 depth)`，没有依赖 → 0。
   *
   * 只见 `byId` 里的边；`skip` 里的节点被**从图里剪掉**（它不在结果里，对别人也不贡献 +1）。
   *
   * @param {Set<string>} skip - 视为不存在的节点。
   * @returns {Map<string, number>} 未被剪掉的节点 → 深度。
   */
  const sweep = (skip) => {
    const depth = new Map()
    const onStack = new Set()
    let budget = ids.length * EDGE_BUDGET_PER_NODE + 8
    for (const root of ids) {
      if (skip.has(root) || depth.has(root)) continue
      onStack.clear()
      const stack = [{ id: root, next: 0 }]
      onStack.add(root)
      for (;;) {
        if (stack.length === 0) break
        const frame = stack[stack.length - 1]
        const dependencies = byId.get(frame.id) ?? []
        if (frame.next < dependencies.length) {
          const dependency = dependencies[frame.next]
          frame.next += 1
          budget -= 1
          if (budget < 0) return depth // 兜底：预算耗尽，剩下的不出来
          if (skip.has(dependency) || depth.has(dependency)) continue
          // **入栈标记**：已在栈上的依赖是回边，绝不重复压栈。这是"一定收敛"的结构性保证。
          if (onStack.has(dependency)) continue
          stack.push({ id: dependency, next: 0 })
          onStack.add(dependency)
          continue
        }
        stack.pop()
        onStack.delete(frame.id)
        let best = null
        for (const dependency of dependencies) {
          if (onStack.has(dependency)) continue
          // 被剪掉的依赖是环上节点：它的深度按 0 记（"这一圈没有可信的列号"），但它仍然是
          // **一个前置** —— 挂在环后面的任务因此落在它 + 1 的位置，而不是与环挤在第 0 列。
          const value = skip.has(dependency) ? 0 : depth.get(dependency)
          if (value === undefined) continue
          if (best === null || value > best) best = value
        }
        depth.set(frame.id, Math.min(DEPTH_CAP, best === null ? 0 : best + 1))
      }
    }
    return depth
  }

  /** 缩点（Tarjan）给出的"坐在环上"的节点。 */
  const predicted = cycleComponents(ids, byId, dependenciesOf)
  const witnessed = new Set()
  for (const id of predicted) if (table[id] !== undefined) witnessed.add(id)
  // 自环：`byId` 里过滤了自指（它不能当"边"用，否则深度会无限涨），所以 Tarjan 看不见它。
  // 单独补一句，判据只有一条：`dependencies` 里有它自己。
  for (const id of ids) {
    const own = Array.isArray(table[id]?.dependencies) ? table[id].dependencies : []
    if (own.includes(id)) witnessed.add(id)
  }

  /**
   * 最终深度：把环上节点**从图里剪掉**之后再算一遍。
   *
   * 这一遍不是为了"纠正环的判定"（那是 Tarjan 的事），而是为了让深度只沿着**无环**部分
   * 增长：环上节点记 0，环外侧的节点从 1 重新数，不会因为在环后面而继续加深。
   * 剪掉所有 SCC 之后图必然无环，所以这一遍给出的是精确的最长路径。
   *
   * 即使 `predicted` 被改坏（恒空 / 只认自环），这一遍**仍然不会挂起** —— 入栈标记让它
   * 在遇到回边时停下，边预算再兜一层。最坏结果是深度不理想，不是进程卡死。
   */
  const depths = sweep(witnessed)
  const depthsOut = {}
  for (const id of ids) {
    depthsOut[id] = witnessed.has(id) ? 0 : Math.min(DEPTH_CAP, depths.get(id) ?? 0)
  }
  return { depths: depthsOut, cycles: [...witnessed].sort() }
}

/**
 * Tarjan 求强连通分量（SCC），返回"坐在环上"的任务 id。
 *
 * 为什么需要它，而不用"DFS 撞到栈上节点就算环"：后者与起点、与 JSON 键序**都**有关。
 * 同一个环从不同节点出发会得到 0/1/2 的不同分配（审查 probe1 A5/A6 与 `test` 的"键序无关"
 * 用例钉着这一点）。SCC 与起点无关。
 *
 * 它是 {@link analyseDependencies} 的**快速路径**，不是唯一判据：被改坏时见证会补上。
 *
 * @param {string[]} ids - 全部任务 id（升序）。
 * @param {Map<string, string[]>} byId - 邻接表。
 * @param {(id: string) => string[]} dependenciesOf - 原始邻接（含自环）查询。
 * @returns {Set<string>} 环上的任务 id。
 */
function cycleComponents(ids, byId, dependenciesOf) {
  const index = new Map()
  const lowlink = new Map()
  const onStack = new Set()
  const componentStack = []
  const inCycle = new Set()
  let counter = 0
  for (const root of ids) {
    if (index.has(root)) continue
    const stack = [{ id: root, next: 0 }]
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]
      if (frame.next === 0) {
        index.set(frame.id, counter)
        lowlink.set(frame.id, counter)
        counter += 1
        componentStack.push(frame.id)
        onStack.add(frame.id)
      }
      const dependencies = byId.get(frame.id) ?? []
      if (frame.next < dependencies.length) {
        const dependency = dependencies[frame.next]
        frame.next += 1
        if (!index.has(dependency)) {
          stack.push({ id: dependency, next: 0 })
        } else if (onStack.has(dependency)) {
          lowlink.set(frame.id, Math.min(lowlink.get(frame.id), index.get(dependency)))
        }
        continue
      }
      stack.pop()
      const parent = stack[stack.length - 1]
      if (parent !== undefined) lowlink.set(parent.id, Math.min(lowlink.get(parent.id), lowlink.get(frame.id)))
      if (lowlink.get(frame.id) !== index.get(frame.id)) continue
      const component = []
      let member
      do {
        member = componentStack.pop()
        onStack.delete(member)
        component.push(member)
      } while (member !== frame.id)
      // 自环单独算一个环（`byId` 里过滤了自指，所以这里查原始邻接）。
      const selfLoop = component.length === 1 && dependenciesOf(component[0]).includes(component[0])
      if (component.length > 1 || selfLoop) {
        for (const id of component) inCycle.add(id)
      }
    }
  }
  return inCycle
}

/**
 * 算每个任务的依赖深度（DAG 的列号），**环有界**。
 *
 * 定义：`depth(t) = 0`（没有真实前置时），否则 `1 + max(depth(每个依赖))`。真实的依赖是
 * `t.dependencies` 里**指向任务表内其它任务**的那些 id（悬空的不算边，自指单独算"在环上"）。
 *
 * 环的处理（见模块注释第 5 节与 {@link analyseDependencies}）：环上的节点深度记 **0**
 * （"这一圈没有可信的列号"），外侧从 1 重新数。想知道"哪些节点在环上"，用
 * {@link taskGraph} —— 只给数字的话，"环上的 0"与"根节点的 0"无法区分（审查 Important-1）。
 *
 * ⚠️ **本函数永不挂起**：三层防线见 {@link analyseDependencies}（入栈标记 / 边预算 /
 * 圈数上限）。坏数据只会得到一份"降级的结果"，不会决定进程的生死（审查 M-R1 / M-R2）。
 *
 * **不做拓扑排序、也不排序依赖**：`depth` 只回答"第几列"，同列内的次序由客户端按 id
 * 排（`agents` / `tasks` 已经是 id 升序，客户端不必再排）。
 *
 * @param {unknown} tasks - 完整团队（`{ tasks }`）或直接一张任务表（以 id 为键的对象）。
 * @returns {Record<string, number>} 任务 id → 深度（自然数，≤ {@link DEPTH_CAP}）。
 */
export function taskDepths(tasks) {
  return taskGraph(tasks).depths
}

/**
 * 依赖图的**全部派生信息**：每个任务的深度 + 环上的任务 id。
 *
 * 这是快照（和 Task 24 的 DAG 面板）需要的完整答案。两个出口分开的理由是审查
 * Important-1：`depth: 0` 在同一个团队里可以表示"根节点（不依赖任何东西）"**也**可以
 * 表示"环上节点（永远等不到）"，只给数字客户端无法区分，也就无法执行"含环降级"。
 *
 * @param {unknown} tasks - 完整团队（`{ tasks }`）或直接一张任务表。
 * @returns {{ depths: Record<string, number>, cycles: string[] }} `cycles` 是**升序**的
 *   环上任务 id；空数组表示这个团队没有环（健康的 DAG 与"全是根节点"都走这一支）。
 */
export function taskGraph(tasks) {
  // 两种入参都要认：完整的团队（`{ tasks }`）或直接一张任务表（本模块自己就是这么调的）。
  // 判据与 `tasks.js` 的 `taskList` 同一个方向 —— 有 `tasks` 字段就用它，否则把入参当表。
  const table = taskTableOf(isRecord(tasks) && isRecord(tasks.tasks) ? tasks.tasks : tasks)
  const { depths, cycles } = analyseDependencies(table)
  const cycleSet = new Set(cycles)
  const inCycle = {}
  for (const id of Object.keys(table)) inCycle[id] = cycleSet.has(id)
  return { depths, cycles, inCycle }
}

/**
 * 一份成员名下的任务统计（`progress` 与 `counts` 的原料）。
 *
 * @param {Array<Record<string, unknown>>} owned - 名下的任务。
 * @returns {{ total: number, completed: number, failed: number, cancelled: number, progress: number }}
 */
function progressOf(owned) {
  const total = owned.length
  let completed = 0
  let failed = 0
  let cancelled = 0
  for (const task of owned) {
    if (task.status === 'completed') completed += 1
    else if (task.status === 'failed') failed += 1
    else if (task.status === 'cancelled') cancelled += 1
  }
  // 四舍五入到整数百分比。没有任务时是 0（不是 100，也不是 null）："没有活"不该看起来
  // 像"全干完了"。想看"有没有活"请用 `counts.total`。
  const progress = total === 0 ? 0 : Math.round((completed / total) * 100)
  return { total, completed, failed, cancelled, progress }
}

/**
 * 名下最早的一条进行中任务（`currentTask`）。
 *
 * 只认 `status === 'in_progress'`（视觉上的 `running`）—— **`claimed` 不算**：`claimed`
 * 的语义正是"已派但模型还没回应"（规格 §10.3），它恰恰是"还没开始跑"。
 *
 * 多条时按 id 升序取最早（与 `tasks.js` 的 `ownedOpenTask` 同一个次序判据：与键序无关）。
 *
 * @param {Array<Record<string, unknown>>} owned - 名下的任务（已按 id 升序）。
 * @returns {string | null}
 */
function currentTaskOf(owned) {
  for (const task of owned) {
    if (task.status === 'in_progress') return typeof task.id === 'string' ? task.id : null
  }
  return null
}

/**
 * 这个 Agent 该亮什么徽标（规格 §10.3 的七级短路，先命中者胜）。
 *
 * 纯函数：入参是"已经取出的事实"，所以它既能被快照调用，也能被客户端（Task 24）用它
 * 已经有的那份快照再算一遍 —— 而两边的答案必须一致，因为两边跑的是**同一个**函数。
 *
 * ### 一处显式偏离：⑦ `removed` 提到最前
 *
 * 规格 §10.3 的表格顺序是 ①工作 ②失败 ③等待 ④已交付 ⑤待执行 ⑥待派工 ⑦已离队。按字面执行，
 * ⑦ 排在最后，于是一个刚离队、名下还留着 `claimed` 任务（或会话还在 drain）的成员会亮
 * "待执行"或"工作中"。这里把 ⑦ 放到 ① 之前：**离队是关于这个人（`status`）的事实，
 * 不该被它曾经领过的活改写**，而 drain 中的会话也不该被显示成"工作中"。
 *
 * ⚠️ 代价（Task 24 必须知道）：`badge === 'removed' && activity === 'working'` 是**合法
 * 组合** —— 徽标说"人已经走了"，`activity` 说"它的会话还在跑"。画法见报告 §9.2：
 * **两个都要显示**（"已离队" + "仍在运行"），不要只看徽标。
 *
 * ### ③ 用的是 `state === 'blocked'`，不是 `status === 'pending'`
 *
 * `blocked` 是**派生**出来的（依赖没满足），不是磁盘上的状态（`constants.js` 的注释：
 * "derived for the UI only, never written to disk"）。所以调用方要喂 `taskStates`
 * （{@link visualState} 的结果），不能喂 `status`。快照内部就是这么做的。
 *
 * @param {{ activity?: unknown, status?: unknown, taskStates?: unknown }} input
 *   `activity`：{@link activityOf} 的三值；`status`：名册上的 `agent.status`；
 *   `taskStates`：名下任务各自的视觉状态（`visualState`）。
 * @returns {string} {@link AGENT_BADGE} 之一。畸形输入 → `'unassigned'`（不抛错）。
 */
export function agentBadge(input) {
  const activity = isRecord(input) ? input.activity : undefined
  const status = isRecord(input) ? input.status : undefined
  const states = isRecord(input) && Array.isArray(input.taskStates) ? input.taskStates.filter((state) => typeof state === 'string') : []

  // ⑦ 已离队（规格把它写在最后，这里显式提到最前 —— 理由见 JSDoc）。
  if (status === 'removed') return 'removed'
  // ①′ 待用户处理：被标了 `blocked`（凭据/余额）或 `paused`（模型跑飞）。
  //
  //   为什么压过"工作中"与"有失败"：它不是"某条任务的结果"，而是**这个成员不会再接活**。
  //   用户要知道的不是"哪条活失败了"，而是"这个 Bot 需要我去修东西"。
  //   两个标记都由 `lib/failure-class.js` 写进 `agent.blocked` / `agent.paused`。
  if (isRecord(input) && (isRecord(input.blocked) || isRecord(input.paused))) return 'needs-attention'
  // ① 工作中：只认活体的 'working'。`'unknown'` 不是 `'working'`（没有证据不等于在跑）。
  if (activity === ACTIVITY.WORKING) return 'working'
  // ② 有失败：压过"已交付"（一个成员既交付了一条又失败了一条，用户要知道后者）。
  if (states.includes('failed')) return 'failed'
  // ③ 等待：名下任一任务被依赖挡住。
  if (states.includes('blocked')) return 'blocked'
  // ④ 已交付：有任务且**全部**完成。
  if (states.length > 0 && states.every((state) => state === 'completed')) return 'delivered'
  // ⑤ 待执行 / ⑥ 待派工。
  return states.length > 0 ? 'pending' : 'unassigned'
}

/**
 * 读一次全体成员的待投递信件数。
 *
 * 语义见模块注释第 4 节：**寄给它的、还没投出去的信**（只数未结算的 work；租约有效期内的
 * 那封不算"可投"）。
 *
 * 一个 work 一条 `pendingInbox(workId)`（账本只提供按 work 查）。代价是
 * `O(未结算 work 数)` 次同步 SQLite 查询 —— P0 的规模（一个团队几十条活）下每次都是
 * 索引命中，1 Hz 轮询完全够；团队规模上去了（几千条未结算 work）应该给账本加一条
 * `SELECT to_agent, COUNT(*) … GROUP BY`，那属于 P1 的优化，不在本任务。
 *
 * @param {object} db - 账本。
 * @param {Array<Record<string, unknown>>} openWorks - `db.listOpenWorks(teamId)` 的结果。
 * @returns {Promise<Map<string, number>>} agent id → 待投递信件数。
 * @throws 账本任何一步抛错都原样上抛（调用方负责降级）。
 */
async function unreadByAgent(db, openWorks) {
  const counts = new Map()
  for (const work of openWorks) {
    const to = typeof work?.to === 'string' ? work.to : null
    if (to === null || work.id === undefined) continue
    const pending = await db.pendingInbox(work.id)
    if (pending.length === 0) continue
    counts.set(to, (counts.get(to) ?? 0) + pending.length)
  }
  return counts
}

/**
 * 读事件账本。
 *
 * 默认走 `state/events.js` 的 `readEventsDetailed(root, teamId)`（它带回丢弃的行数；本模块
 * 只用 `events` —— `messageCount` 数的是"发生过多少件事"，被丢掉的行不是事件）。
 *
 * `rt.readEvents(teamId)` 是**测试接缝**：让用例能精确地制造"账本存在但读不动"，而不必去
 * 赌某个平台上的 errno。生产装配永远不提供它。
 *
 * @param {object} rt - 运行时。
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
async function readEventsOf(rt, root, teamId) {
  if (isRecord(rt) && typeof rt.readEvents === 'function') {
    const events = await rt.readEvents(teamId)
    return Array.isArray(events) ? events : []
  }
  const { events } = await readEventsDetailed(root, teamId)
  return events
}

/**
 * 组装一份团队快照（规格 §10.4）。
 *
 * ### `Snapshot` 形状（Task 17 / 23 / 24 照这个写）
 *
 * ```js
 * {
 *   schemaVersion: 1,
 *   team: {
 *     id:   string,
 *     name: string,
 *     phase: 'staged' | 'running' | 'halted',
 *     halted: boolean,
 *   },
 *   agents: [{                    // 按 id 升序
 *     id: string, name: string, role: string, isLead: boolean,
 *     // —— 持久层（名册原文，可能落后） ——
 *     status: 'idle' | 'working' | 'removed',
 *     stopping: boolean, spawnError: string | null,
 *     sessionId: string | null,
 *     model: { provider?: string, model?: string } | null,
 *     reasoningEffort: string | null,
 *     capabilities: string[], denyTools: string[], skills: string[],
 *     persona: string, segments: unknown[], runtimeSetup: unknown, createdAt: number,
 *     // —— 活体层（注册表，不会落后但可能是 unknown） ——
 *     activity: 'working' | 'idle' | 'unknown',
 *     // —— 派生层（只由本模块算，客户端不要重算） ——
 *     badge: 'needs-attention'|'working'|'failed'|'blocked'|'delivered'|'pending'|'unassigned'|'removed',
 *     blocked: { reason?: string, message?: string, at?: number } | null, // 要用户修的东西
 *     paused:  { reason?: string, message?: string, at?: number } | null, // 模型跑飞，暂停了
 *     progress: number,           // 0–100 整数；名下没有任务时 0
 *     counts: { total: number, completed: number, failed: number, cancelled: number },
 *     currentTask: string | null, // 名下最早的 in_progress 任务；claimed 不算
 *     unread: number | null,      // 待投递信件数；账本不可用时 null
 *     needsVerification: number | null, // 投出去但没法确认模型读到的条数；账本不可用时 null
 *   }],
 *   tasks: [{                     // 按 id 升序
 *     id: string, subject: string, description: string,
 *     status: 'pending'|'claimed'|'in_progress'|'completed'|'failed'|'cancelled',
 *     assignee: string | null, dependencies: string[],
 *     dispatchedBy: string | null, parentTaskId: string | null,
 *     attempt: number, attemptId: string | null, handoffId: string | null,
 *     reassigning: boolean, result: unknown, failure: unknown,
 *     createdAt: number, updatedAt: number,
 *     // —— 派生层 ——
 *     state: 'open'|'blocked'|'claimed'|'running'|'completed'|'failed'|'cancelled' | null,
 *     badge: 同上（state 的别名，供 UI 直接取值）,
 *     depth: number,               // DAG 列号，自然数且 ≤ DEPTH_CAP
 *     inCycle: boolean,            // 在依赖环上吗（**不是** depth === 0 —— 根节点也是 0）
 *   }],
 *   cycleTaskIds: string[],        // 环上的任务 id（升序）；**DAG 面板降级就看它是不是空**
 *   messageCount: number,          // 事件账本里的事件条数
 *   inbox: 'ok' | 'unavailable',   // unread 这一半读没读到
 *   coalesced: boolean,            // 这一份是不是与别的并发请求共享的（1Hz 多标签页去重）
 * }
 * ```
 *
 * 上表列的是**每一个**字段。名册上的其余字段（`agents[*]` 的 `denyTools` / `skills` 等）
 * 也原样带出来 —— 规则只有一条：**名册里有的，快照里就有**（`{ ...record }` 打底），
 * 所以任务/成员上出现了一个上面没列出的字段，那是名册多了一个字段，不是快照在编。
 *
 * ### 不做什么
 *
 * - **不写盘**：只读，**一个字节都不写**。协调账本不存在时**不**去创建它（只是
 *   `inbox: 'unavailable'`）；装配层要 `unread` 就得把 `openDb` 的结果放进 `rt.db`。
 * - **不读 `work.sqlite` 之外的账本**：`call` / `wait` 表不出现在快照里（P0 没有等待语义）。
 * - **不按 `phase` 过滤任何东西**：`staged` 的团队也照常给全量名册 —— 面板要能画"计划
 *   审阅"卡片（§10.5），那需要看到还没 spawn 的成员与还没派的活。
 *
 * @param {object} rt - 运行时（{@link module:dsh-vyra-agent-team/snapshot} 模块注释第 1 节
 *   的四个来源都从它取：`root` / `dataRoot()`、`get('agents')`、`db`）。
 * @param {string} teamId - 团队 id（`t_<8hex>`）。
 * @returns {Promise<object>} 快照，或抛一个带 `code` + `status` 的错误（见模块注释第 7 节）。
 */
export async function snapshot(rt, teamId) {
  // in-flight 去重（审查 Minor-3）：同一个 `rt` 上对同一个团队**同时在途**的调用共享一份
  // 结果。两个浏览器标签页各 1Hz 时，不会跑两份 80ms 的全读。见 `inFlight` 的注释。
  const key = inFlightKey(rt, teamId)
  if (key !== null) {
    const bucket = inFlight.get(key)
    const pending = bucket?.get(teamId)
    if (pending !== undefined) {
      const shared = await pending
      // 每一份返回都给独立的对象（调用方可能改它），但标明这是共享来的。
      return { ...structuredClone(shared), coalesced: true }
    }
    const run = runSnapshot(rt, teamId)
    const next = bucket ?? new Map()
    next.set(teamId, run)
    inFlight.set(key, next)
    try {
      const value = await run
      return { ...structuredClone(value), coalesced: false }
    } finally {
      next.delete(teamId)
      if (next.size === 0) inFlight.delete(key)
    }
  }
  const value = await runSnapshot(rt, teamId)
  return { ...value, coalesced: false }
}

/**
 * 取一次可配置目录（带**进程内短缓存**）。
 *
 * ## 为什么必须缓存
 *
 * 快照是 1 Hz 的热路径，而 `readCatalog` 要调宿主服务（`tools.definitions()` 是同步的、
 * 便宜；`skills.snapshot()` 是 async 且会读技能根目录）。把它挂在每次轮询上，等于让
 * "面板开着"变成"每秒扫一遍技能目录"。
 *
 * 目录变化极慢（装插件、加技能），所以 30 秒的窗口完全够用；用户装完新技能想立刻看到，
 * 关掉再开编辑器即可（那也只是等最多 30 秒）。
 *
 * ## 失败不抛
 *
 * 目录读不出来时回一份**空目录 + unavailable 标记**，而不是让整份快照 500 ——
 * 面板的主体（Bot 卡、任务、群聊）不该因为"技能列表读不到"而全部消失。
 *
 * @param {object} rt
 * @returns {Promise<object>}
 */
async function catalogOf(rt) {
  const key = isRecord(rt) ? rt : null
  const now = Date.now()
  if (key !== null) {
    const hit = catalogCache.get(key)
    if (hit !== undefined && now - hit.at < CATALOG_TTL_MS) return hit.value
  }
  let value
  try {
    value = await readCatalog(rt, { warn: (message) => warnOf(rt, message) })
  } catch (error) {
    value = {
      capabilities: [],
      tools: [],
      skills: [],
      mcpServers: [],
      unavailable: { tools: true, skills: true },
    }
    warnOf(rt, `读不出可配置目录：${String(error?.message ?? error)}`)
  }
  if (key !== null) catalogCache.set(key, { at: now, value })
  return value
}

/** 目录的缓存寿命（30 秒）。 */
const CATALOG_TTL_MS = 30_000

/**
 * `rt` → 最近一次读到的目录。
 *
 * 用 `WeakMap`：换 `rt`（测试一个用例一个）时旧条目自动可回收，不会把 A 机器的目录
 * 交给 B。
 * @type {WeakMap<object, { at: number, value: object }>}
 */
const catalogCache = new WeakMap()

/** 借 `rt.warn` 记一条（`rt` 没有时安静丢弃 —— 告警不该成为新的失败点）。 */
function warnOf(rt, message) {
  try {
    if (isRecord(rt) && typeof rt.warn === 'function') rt.warn(message)
  } catch {
    // 告警通道自己坏了不该影响快照。
  }
}

/**
 * 在途快照表：`rt` 对象 → 团队 id → Promise<Snapshot>。
 *
 * **为什么按 `rt` 对象分桶，而不是进程级一张表**：不同的 `rt` 可能指向不同的数据目录
 * （测试里一个用例一个临时目录），混在一起会把 A 团队的快照交给 B。用 `WeakMap` 是让
 * 这张表不持有 `rt` 的生命期 —— 装配层换掉 `rt` 时旧条目自动可回收。
 *
 * **为什么只去重"在途"、不缓存"已算完"**：缓存已算完的结果会让"派活后 1s 内变工作中"
 * （A-3）在一个缓存窗口里失真，而那正是 ETag/304 的存在理由（内容没变 → revision 没变 →
 * 304，客户端本来就不会重渲染）。在途共享只合并**同一瞬间**的并发，不引入时间窗口。
 *
 * 代价：一次 `snapshot()` 的结果会被 `structuredClone` 一次（形状是纯数据，克隆很快；
 * 几十个成员 / 几百条任务的团队是微秒级）。换来的是"多标签页不放大成本"。
 * 彻底解决（账本只增不减、每次全读）仍要改 `state/events.js`（P1），见报告。
 *
 * @type {WeakMap<object, Map<string, Promise<object>>>}
 */
const inFlight = new WeakMap()

/**
 * in-flight 去重的桶键：`rt` 必须是对象（`WeakMap` 的要求）。
 * @param {object} rt - 运行时。
 * @param {string} teamId - 团队 id。
 * @returns {object | null} 没有可用的 `rt` 对象时返回 `null`（不去重）。
 */
function inFlightKey(rt, teamId) {
  return isRecord(rt) && typeof teamId === 'string' ? rt : null
}

/**
 * 真正组装一份快照（`snapshot` 的内层；in-flight 去重在外层）。
 *
 * @param {object} rt - 运行时。
 * @param {string} teamId - 团队 id。
 * @returns {Promise<object>}
 */
async function runSnapshot(rt, teamId) {
  const root = await dataRootOf(rt)

  // ① 磁盘真相。`readTeam` 已经做了坏 JSON 重读、迁移与版本门禁；错误直接透传（补 status）。
  let team
  try {
    team = await readTeam(root, teamId)
  } catch (error) {
    rethrowTeamError(error, teamId)
  }

  // ② 活体补丁。一次取值，全队共用：中途服务消失时不该出现"一半成员有活体证据"的怪状。
  const agents = liveServiceOf(rt)

  // ③ 事件账本。`readEvents` 是整读的（Task 5 记录过 ~100k 事件 / 58MB / 285ms 的膝点）。
  //    1 Hz 轮询必须整读一次：`messageCount` 是"这个团队一共发生过多少件事"，只看尾部
  //    算不出来。代价见报告"性能"一节。
  let events
  try {
    events = await readEventsOf(rt, root, teamId)
  } catch (error) {
    // 账本不存在时 `readEvents` 返回 `[]`（不是抛错），所以走到这里的都是"存在但读不动"。
    // 统一归成 `events-unreadable`（拷上原始错误），不复用底层可能已经带回的 code ——
    // 路由层只需要知道"这一半读不到，请给 500"，原始 code 在 `cause.code` 里可查。
    throw fail(SNAPSHOT_ERROR.EVENTS_UNREADABLE, `读不出团队 ${JSON.stringify(teamId)} 的事件账本：${messageOf(error)}`, {
      cause: error,
    })
  }

  // ④ 协调账本（可降级；**不自己开库**，见 `ledgerOf`）。
  const { db } = await ledgerOf(rt)
  let unread = null
  let inbox = 'unavailable'
  try {
    if (db !== null) {
      const openWorks = await db.listOpenWorks(teamId)
      unread = await unreadByAgent(db, openWorks)
      inbox = 'ok'
    }
  } catch {
    // 降级：见模块注释第 7 节。`unread: null` 表示"不知道"，不是 0。
    unread = null
    inbox = 'unavailable'
  }
  // ④′ 待核实（P2 §5.3）：每条成员身上有几条"投出去了但没法确认模型读到"的信。
  // 与上一步分开 try：它读的是另一张表，一边读不到不该把另一边也拖成 unavailable。
  const needsVerification = await needsVerificationByAgent(db, teamId)

  // ⑤ 派生。任务先算（成员要按名下任务的状态算徽标与进度）。
  const table = taskTableOf(isRecord(team) && isRecord(team.tasks) ? team.tasks : {})
  const taskIds = Object.keys(table).sort()
  const { depths, cycles, inCycle } = taskGraph(table)
  const tasks = taskIds.map((id) => {
    const record = table[id]
    const state = visualState(team, record)
    return {
      ...record,
      state,
      badge: state,
      depth: depths[id] ?? 0,
      // **布尔，不是 "depth === 0"**：根节点的 depth 也是 0，但根节点不在环上。客户端要
      // 判"含环降级"只能看这个（审查 Important-1）。
      inCycle: inCycle[id] === true,
    }
  })

  const agentIds = Object.keys(isRecord(team.agents) ? team.agents : {}).sort()
  const members = agentIds.map((id) => {
    const record = team.agents[id]
    const activity = activityOf(agents, record.sessionId)
    const owned = tasks.filter((task) => task.assignee === id)
    // ★ 计数/进度只看**真任务**：日常对话不是任务（用户 2026-12-04）。
    //   并发读数仍然按全部 work 算 —— 对话也真的占名额。
    const work = owned.filter((task) => task.kind !== 'chat')
    const { total, completed, failed, cancelled, progress } = progressOf(work)
    // ★ M3：并发读数（服务端算，客户端不自己推 —— 评审 M-2 的同一条纪律）。
    //
    //   `busyCount` = 占名额的状态（`claimed` / `in_progress`），与 `tasks.js` 的
    //   `ACTIVE_STATUSES` 同口径：`pending` 没建会话，不算。
    //   `limit` 默认 4，非法值回落（`store.maxConcurrentTasksOf` 的同一套规则）。
    const busyCount = owned.filter((task) => ACTIVE_FOR_CONCURRENCY.has(task.status)).length
    const maxConcurrentTasks = maxConcurrentTasksOf(record)
    // ★ 两个"这个人需要你去修东西"的标记（P2 §12.1，由 `lib/failure-class.js` 写）。
    //
    //   它们以前**没有进快照**，于是 `agentBadge` 里那条 `needs-attention` 判据永远拿不到
    //   输入 —— 徽标写了、用例也绿（用例直接喂 `agentBadge`），但真机上**永远不会亮**。
    //   这是"函数测过、链路没通"的典型：判据对，数据没送到。
    const blocked = isRecord(record.blocked) ? record.blocked : null
    const paused = isRecord(record.paused) ? record.paused : null
    return {
      ...record,
      activity,
      badge: agentBadge({ activity, status: record.status, taskStates: work.map((task) => task.state), blocked, paused }),
      // 原样给面板：`badge` 说"要你处理"，这两个字段说**为什么要处理**。
      // 没有它们，用户只看到一个红点、不知道该去改什么。`null` = 没有被标。
      blocked,
      paused,
      progress,
      counts: { total, completed, failed, cancelled },
      currentTask: currentTaskOf(work),
      unread: unread === null ? null : (unread.get(id) ?? 0),
      /**
       * 待核实条数（P2 §5.3）：这条成员身上有几条"投出去了、但没法确认模型读到"的信。
       *
       * `null` = 账本读不到（**不是** 0）—— 面板据此不显示这个标，而不是显示一个假的 0。
       * 数字 > 0 时面板显示"待核实 N 条"，点进去能看到"不重投"的说明。
       */
      needsVerification: needsVerification === null ? null : (needsVerification.get(id) ?? 0),
      // —— M3：并发的三个读数（面板直接显示，不重算）——
      busyCount,
      maxConcurrentTasks,
      queuedCount: owned.filter((task) => task.status === 'pending').length,
    }
  })

  return {
    schemaVersion: SNAPSHOT_SCHEMA,
    /**
     * ★ M5：Bot 列表（"先列 Bot"那一侧的全部数据）。
     *
     * 从 `rt.listBots()` 读，读不到就 `[]` —— 空数组是"还没有 Bot"，不是错误：
     * 迁移完成后 `bots/` 一定有东西；迁移之前它为空，面板应显示空态而不是报错。
     *
     * 每个 Bot 带上它的并发读数（由 name 对齐到 `members` 里的同一个人）。
     */
    bots: botsOf(rt, members, tasks) ?? [],
    /**
     * ★ **可配置目录**：这台机器上真实存在的工具 / 技能 / MCP 服务。
     *
     * 编辑器的三类多选全靠它（`denyTools` / `skills` / MCP 开关）。没有它，用户只能
     * **手打名字**，而打错了不报错 —— 名册照样保存，到了那一轮模型才发现没这个工具。
     *
     * ## 为什么放在快照里，而不是另开一个 op
     *
     * 面板本来就在 1 Hz 轮询快照；目录变化极慢（装个插件、加个技能），另开一个 op 只是
     * 让前端多一次请求、多一个"目录没加载出来"的空窗。放进快照后，编辑器打开时手里一定
     * 有目录。
     *
     * ## ⚠️ 它**不参与** `revision`
     *
     * `KEY_FIELDS` 里没有 `catalog`：装个新插件不该让整份快照的 ETag 变掉、把每个客户端
     * 都逼着重渲染一次。这与 `plan` 同一条纪律（"给人看的东西不进 ETag"）。
     */
    catalog: await catalogOf(rt),
    /**
     * ★ 并发上限的**唯一**真相源（设计 §5.1 / §5.3）。
     *
     * 前端不硬编码这三个数字：它从这份快照读，所以"把默认值从 4 改成 6"只需要改
     * `store.js` 里的常量一处，面板、校验提示、`@` 补全的读数会一起跟着变。
     *
     * 值直接来自 `store.js` 的 `DEFAULT_MAX_CONCURRENT` / `HARD_CAP_CONCURRENT` ——
     * **不另抄一份数字**。抄一份的话两边迟早会漂，而漂了之后界面上标红的范围与后端
     * 真正接受的范就不一致了（那是最难查的一类 bug：前端说"合法"，后端回 400）。
     */
    limits: {
      maxConcurrentPerBot: {
        default: DEFAULT_MAX_CONCURRENT,
        min: 1,
        max: HARD_CAP_CONCURRENT,
      },
    },
    team: {
      id: typeof team.id === 'string' ? team.id : '',
      name: typeof team.name === 'string' ? team.name : '',
      phase: typeof team.phase === 'string' ? team.phase : 'running',
      halted: team.halted === true,
      /**
       * 谁是这个团队的 Lead（P1 关系图的"居中"判据、`shell.overlay` 的 owner-gate）。
       *
       * ⚠️ 以前**没有这个字段**：`graph-view.js` 的 `team.leadId` 永远是 `undefined`，
       * 于是"Lead 居中"那条布局从未生效 —— 所有成员按名册顺序排在环上，看起来是对的，
       * 只是 Lead 不一定在中间。这类"少一个字段，布局静默降级"的问题不会报错。
       */
      leadId: typeof team.leadId === 'string' ? team.leadId : null,
    },
    /**
     * 计划审阅（staging / §10.5）：`team_plan` 把分工摆出来，用户批了才开跑。
     *
     * **只给面板要展示的那几样**，不是把名册再发一遍：
     *
     * | 字段 | 用途 |
     * |---|---|
     * | `state` | `awaiting_approval` / `awaiting_feedback` / `approved` / `discarded` |
     * | `stagedAt` | "等了你多久" |
     * | `summary` | 一句话说明这份计划要干什么 |
     * | `members` / `tasks` | 表单式的清单（名字 + 角色 / 标题 + 负责人） |
     *
     * `null` = 这个团队没有待审计划（不是"读不到"，那样客户端没法区分）。
     * 已经批准 / 放弃的计划**仍然原样给** —— 界面据此说"已批准"，而不是把整块撤掉让人
     * 以为计划没了。
     *
     * ⚠️ 不参与 `revision`（`KEY_FIELDS` 里没有它）：计划是**给人看的**，改一句说明
     * 不该让整份快照的 ETag 变掉。真正改变调度的是 `team.phase`，那个在 `KEY_FIELDS` 里。
     */
    plan: planOfTeam(team),
    agents: members,
    tasks,
    // 环上的任务 id（升序）。客户端判"这个团队含环、DAG 面板要降级"就用它 —— 不要用
    // "depth 全为 0"（正常 DAG 里多个根任务也是全 0）。
    cycleTaskIds: cycles,
    messageCount: events.length,
    // ★ 群聊视图的数据源：事件账本的**尾部**。
    //
    //   整本账可能有几万条，而界面一次只显示最近这些 —— 全量传过去会让 1 Hz 的
    //   快照把带宽和渲染都拖垮。尾部足够：群聊天生是"看最近的"。
    chat: chatTailOf(events),
    inbox,
    // `coalesced` 由外层 `snapshot()` 填（这一份是不是从在途共享里拿到的）。
  }
}

/**
 * 规范化：对象键按字典序、数组保持顺序、`undefined` 变成 `null`（`JSON.stringify` 会
 * 直接丢掉对象里的 `undefined` 键，那会让"字段消失"与"字段是 null"哈希成同一个值）。
 *
 * @param {unknown} value - 任意可 JSON 化的值。
 * @returns {unknown} 规范化后的值。
 */
function canonical(value) {
  if (Array.isArray(value)) return value.map((item) => (item === undefined ? null : canonical(item)))
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) out[key] = value[key] === undefined ? null : canonical(value[key])
    return out
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null
  return value
}

/**
 * 取 {@link KEY_FIELDS} 里的一个字段的描述子。
 *
 * 三种形态：`'team.id'`（嵌套字段）、`'agents[].badge'`（数组里每个元素的字段）、
 * `'messageCount'`（顶层标量）。容器名用 `\w`（**不**限定小写）：`messageCount` 这类
 * 驼峰名字本来就是快照的一部分，用 `[a-z]` 会让 `team.name` 解析失败 —— 那会让"改个名字"
 * 静默地不改 revision（一条用例专门钉这个）。
 *
 * @param {string} spec - {@link KEY_FIELDS} 里的一项。
 * @returns {{ container: string | null, field: string, nested: boolean }}
 */
function parseKeyField(spec) {
  const match = /^(?:([A-Za-z_$][\w$]*)(\[\])?\.(.+)|([A-Za-z_$][\w$]*))$/.exec(spec)
  if (match === null) return { container: null, field: spec, nested: false }
  if (match[1] !== undefined) return { container: match[1], field: match[3], nested: true }
  return { container: null, field: match[4], nested: false }
}

/**
 * 算快照的 `revision`（ETag 用）：对 {@link KEY_FIELDS} 里的字段做 sha256。
 *
 * 契约（Task 17 / 23 依赖它）：
 *
 * - **确定性**：同一个状态 → 同一个字符串。不依赖磁盘键序（`agents` / `tasks` 已在
 *   `snapshot` 里按 id 排序，这里再按 `id` 排一次以防调用方拼了一份没排序的）。
 * - **有意义的变化必变**：{@link KEY_FIELDS} 里任何一项变了，`revision` 就变。
 * - **展示字段的变化不变**：标题、描述、人格、`runtimeSetup` 改了**不**影响它。
 * - **不抛错**：畸形输入（`null`、字符串、缺字段）也给出一个 64 位十六进制串 —— 路由层
 *   要在任何一条请求上算出 ETag。
 *
 * 输出是**裸的十六进制**（不带 `W/`、不带引号）。路由层拼 `ETag: "..."` 时自己加引号；
 * 那样 `if-none-match` 的比较才是按 RFC 9110 的 `entity-tag` 规则做，而不是字符串包含。
 *
 * @param {unknown} snap - {@link snapshot} 的返回值（或任何同形对象）。
 * @returns {string} 64 个十六进制的 sha256。
 */
export function snapshotRevision(snap) {
  const source = isRecord(snap) ? snap : {}
  const picked = {}
  for (const spec of KEY_FIELDS) {
    const { container, field, nested } = parseKeyField(spec)
    if (container === null) {
      // 顶层标量：`messageCount` / `inbox` —— 只可能是顶层键。
      picked[field] = source[field] === undefined ? null : source[field]
      continue
    }
    const host = source[container]
    if (!nested) {
      // 顶层数组：整个数组。
      picked[spec] = Array.isArray(host) ? host : null
      continue
    }
    // `team` 是对象、`agents` / `tasks` 是数组。两者都支持：数组按元素 id 排序，对象按键
    // 排序（`canonical` 会做），所以与磁盘键序无关。
    if (Array.isArray(host)) {
      const rows = host
        .filter(isRecord)
        .map((entry) => ({ key: typeof entry.id === 'string' ? entry.id : '', value: entry[field] === undefined ? null : entry[field] }))
        .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
      picked[spec] = rows.map((row) => [row.key, row.value])
      continue
    }
    picked[spec] = isRecord(host) && host[field] !== undefined ? host[field] : null
  }
  const text = JSON.stringify(canonical(picked))
  return createHash('sha256').update(text, 'utf8').digest('hex')
}
