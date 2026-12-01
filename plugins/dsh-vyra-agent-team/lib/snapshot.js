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

import { ACTIVITY, activityOf } from './members/presence.js'
import { openDb } from './state/db.js'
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
 * | ① | `working` | `activity === 'working'`（活体优先） |
 * | ② | `failed` | 名下任一任务 `status === 'failed'` |
 * | ③ | `blocked` | 名下任一任务 `state === 'blocked'` |
 * | ④ | `delivered` | 名下有任务且**全部** `completed` |
 * | ⑤ | `pending` | 名下有任务（未命中以上） |
 * | ⑥ | `unassigned` | 名下无任务 |
 * | ⑦ | `removed` | `status === 'removed'` |
 *
 * ⚠️ ①–⑥ 的顺序是规格原文；⑦ 的位置见 {@link agentBadge} 的说明。
 * @type {ReadonlyArray<string>}
 */
export const AGENT_BADGE = Object.freeze(['working', 'failed', 'blocked', 'delivered', 'pending', 'unassigned', 'removed'])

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
  'agents[].status',
  'agents[].activity',
  'agents[].badge',
  'agents[].progress',
  'agents[].currentTask',
  'agents[].unread',
  'tasks[].id',
  'tasks[].status',
  'tasks[].state',
  'tasks[].assignee',
  'tasks[].depth',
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
function liveServiceOf(rt) {
  if (!isRecord(rt) || typeof rt.get !== 'function') return undefined
  try {
    return rt.get('agents')
  } catch {
    return undefined
  }
}

/**
 * 账本：`rt.db`（对象或返回它的函数），或按默认路径打开 `work.sqlite`。
 *
 * 返回 `{ db, owns }`：
 *
 * - `owns: true` 表示这个句柄是本函数**打开**的，收尾时必须关掉 —— 否则每次轮询都漏一个
 *   SQLite 连接，几十秒后 `EMFILE`。装配层（Task 18）应当把 `openDb` 的结果放进 `rt.db`，
 *   那样就只有一份长连接。
 * - 打开失败（库被另一个进程锁住 / 文件坏了）**不抛**：返回 `{ db: null, owns: false }`，
 *   快照降级成 `inbox: 'unavailable'`（见模块注释第 7 节）。
 *
 * @param {object} rt - 运行时。
 * @param {string} root - 数据根目录。
 * @returns {Promise<{ db: object | null, owns: boolean }>}
 */
async function ledgerOf(rt, root) {
  try {
    const given = isRecord(rt) && typeof rt.db === 'function' ? await rt.db() : isRecord(rt) ? rt.db : undefined
    if (isRecord(given)) return { db: given, owns: false }
    // 没给（或给了个不像账本的东西）：按默认路径开一份。`openDb` 会建目录并跑建表语句，
    // 对"还没有账本的新团队"产出三个空表 —— 那正是 `unread: 0` 的正确来源。
    return { db: await openDb(root), owns: true }
  } catch {
    return { db: null, owns: false }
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
 * 算每个任务的依赖深度（DAG 的列号），**环有界**。
 *
 * 定义：`depth(t) = 0`（没有真实前置时），否则 `1 + max(depth(每个依赖))`。真实的依赖是
 * `t.dependencies` 里**指向任务表内任务**的那些 id（悬空的不算边）。
 *
 * 环的处理（见模块注释第 5 节）：
 *
 * 1. **Tarjan 求强连通分量**：大小 ≥ 2（或自环）的分量是"环"。分量与起点、与 JSON 键序
 *    都无关，所以环上的每个节点都记 **0**（这一圈没有可信的列号）。
 * 2. 外侧的节点照常 `1 + max(...)`：挡在环前面的那层仍然是 1。
 * 3. 硬上限 {@link DEPTH_CAP}：即便推理有漏，深度也不会超过它。
 *
 * 两步都是显式栈、每个节点只算一次，所以是 O(V + E)；300 层、1000 层的链都不爆栈。
 *
 * **不做拓扑排序、也不排序依赖**：`depth` 只回答"第几列"，同列内的次序由客户端按 id
 * 排（`agents` / `tasks` 已经是 id 升序，客户端不必再排）。
 *
 * @param {unknown} tasks - 完整团队（`{ tasks }`）或直接一张任务表（以 id 为键的对象）。
 * @returns {Record<string, number>} 任务 id → 深度（自然数，≤ {@link DEPTH_CAP}）。
 */
export function taskDepths(tasks) {
  // 两种入参都要认：完整的团队（`{ tasks }`）或直接一张任务表（本模块自己就是这么调的）。
  // 判据与 `tasks.js` 的 `taskList` 同一个方向 —— 有 `tasks` 字段就用它，否则把入参当表。
  const table = taskTableOf(isRecord(tasks) && isRecord(tasks.tasks) ? tasks.tasks : tasks)
  const ids = Object.keys(table).sort()
  /** 一个节点的真实依赖（表内、去重、按 id 升序）——顺序固定，结果与键序无关。 */
  const dependenciesOf = (id) => {
    const dependencies = Array.isArray(table[id]?.dependencies) ? table[id].dependencies : []
    return [...new Set(dependencies)]
      .filter((dependency) => typeof dependency === 'string' && table[dependency] !== undefined)
      .sort()
  }

  // ① Tarjan 找强连通分量：大小 ≥ 2，或一个自环 —— 这些节点**确实**坐在环上。
  //
  //    为什么非要强连通分量，而不是"DFS 时撞到栈上节点就算环"：后者的答案取决于从哪个
  //    节点开始走。同一个环（k1→k2→k3→k1），从 k3 出发会让 k1、k2、k3 各记一次 0、1、2；
  //    从 k2 出发又是另一组 0、1、2。**换一次的 JSON 键序就换一次列号**，那是脏答案。
  //    Tarjan 给出的分量与起点无关，所以环上的每个节点都记 0，答案稳定。
  const index = new Map()
  const lowlink = new Map()
  const onStack = new Set()
  const componentStack = []
  /** 坐在环上的任务 id。 */
  const inCycle = new Set()
  let counter = 0
  for (const root of ids) {
    if (index.has(root)) continue
    // 显式栈（递归会在 1000 层的链上爆栈）：每一项 { id, next }。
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
      const dependencies = dependenciesOf(frame.id)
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
      const selfLoop = component.length === 1 && dependenciesOf(component[0]).includes(component[0])
      if (component.length > 1 || selfLoop) {
        for (const id of component) inCycle.add(id)
      }
    }
  }

  // ② 在**缩点后**的 DAG 上算最长路径：环上的节点深度自己记 0（那一圈不贡献列号），外侧
  //    的节点照常 `1 + max(依赖)`，也就是"挡在环前面的那层"仍然是 1、2、3……
  //
  //    缩点保证"绕着一圈走一圈升级"不可能发生：环上的 0 是分量级的结论，而不是"这个
  //    节点恰好在这次 DFS 里先被访问"的偶然。于是：健康的链给出真正的层号（300 层 → 299），
  //    一圈坏数据只把那一圈挤在第一列。
  //
  //    依赖已全部算完才结算 ⇒ 显式后序；每个节点只算一次（`memo`），O(V + E)。
  const memo = new Map(inCycle.size === 0 ? [] : [...inCycle].map((id) => [id, 0]))
  const out = {}
  for (const root of ids) {
    if (memo.has(root)) {
      out[root] = memo.get(root)
      continue
    }
    const stack = [{ id: root, next: 0 }]
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]
      if (memo.has(frame.id)) {
        stack.pop()
        continue
      }
      const dependencies = dependenciesOf(frame.id)
      if (frame.next < dependencies.length) {
        const dependency = dependencies[frame.next]
        frame.next += 1
        if (!memo.has(dependency)) stack.push({ id: dependency, next: 0 })
        continue
      }
      let best = null
      for (const dependency of dependencies) {
        const value = Math.min(DEPTH_CAP, (memo.get(dependency) ?? 0) + 1)
        if (best === null || value > best) best = value
      }
      memo.set(frame.id, best === null ? 0 : Math.min(DEPTH_CAP, best))
      stack.pop()
    }
    out[root] = memo.get(root)
  }
  return out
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
 * ### 短路顺序与一处显式偏离
 *
 * 规格 §10.3 的表格顺序是 ①工作 ②失败 ③等待 ④已交付 ⑤待执行 ⑥待派工 ⑦已离队。按字面
 * 实现，**已离队排在最后** —— 一个被移除的成员只要名下还挂着一条"已派但没回应"的任务，
 * 就会亮"待执行"，而不是"已离队"。这里把 ⑦ 提到 ① 之后（也就是压过 ②–⑥）：
 *
 * - "离队"是关于**这个人**的事实（`status === 'removed'`），不是关于它名下任务的事实；
 *   看看它名下的任务就知道它走了，那正是 §10.3 要避免的"面板撒谎"。
 * - 一个已经移除的成员，它名下的任务会被 `remove_member` 收回池子（`assignee` 变
 *   `null`），所以"离队 + 名下还有任务"在正常流程里活不过一次事务 —— 它只会在
 *   手改文件或事务中途失败时出现，而那正是最需要一个确定答案的时候。
 * - 唯一压过它的是 ① `working`？**不，也压过 ①**：一个已经 `removed` 的会话不该再被
 *   显示成"工作中"（它最多是还在 drain）。所以 ⑦ 实际是 ① 之前的第一级。
 *
 * ⚠️ 这条偏离用的是"⑦ 优先"而不是"⑦ 最后"，与规格原文的字面顺序相反。把它写成
 * 独立的一级而不是混进某个分支，是为了让差异只有一处、可被用例钉住
 * （`test/snapshot.test.mjs` 的"已离队压过 ①–⑥"）。
 *
 * 为什么是"⑦ 最先"而不是"⑦ 最后"：`removed` 是关于**这个人**的事实（`status`），而 ②–⑥
 * 都是关于**它名下的任务**的事实的推论；一个人的状态不该被它曾经领过的活改写。规格把它
 * 写在最后，读法上更像"其余都不命中时兜底"，但那样一个刚离队、名下还留着一条 `claimed`
 * 任务的成员会亮"待执行" —— 那正是 §10.3 想避免的"面板撒谎"。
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
 *     badge: 'working'|'failed'|'blocked'|'delivered'|'pending'|'unassigned'|'removed',
 *     progress: number,           // 0–100 整数；名下没有任务时 0
 *     counts: { total: number, completed: number, failed: number, cancelled: number },
 *     currentTask: string | null, // 名下最早的 in_progress 任务；claimed 不算
 *     unread: number | null,      // 待投递信件数；账本不可用时 null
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
 *   }],
 *   messageCount: number,          // 事件账本里的事件条数
 *   inbox: 'ok' | 'unavailable',   // unread 这一半读没读到
 * }
 * ```
 *
 * 上表列的是**每一个**字段。名册上的其余字段（`agents[*]` 的 `denyTools` / `skills` 等）
 * 也原样带出来 —— 规则只有一条：**名册里有的，快照里就有**（`{ ...record }` 打底），
 * 所以任务/成员上出现了一个上面没列出的字段，那是名册多了一个字段，不是快照在编。
 *
 * ### 不做什么
 *
 * - **不写盘**：只读。`mutateTeam` 之外的写入口一个都不碰。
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

  // ④ 协调账本（可降级）。
  const { db, owns } = await ledgerOf(rt, root)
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
  } finally {
    if (owns && db !== null && typeof db.close === 'function') {
      try {
        db.close()
      } catch {
        // 关不掉不改变结果：句柄会随进程回收。不让一次 close 失败把整份快照变成 500。
      }
    }
  }

  // ⑤ 派生。任务先算（成员要按名下任务的状态算徽标与进度）。
  const table = taskTableOf(isRecord(team) && isRecord(team.tasks) ? team.tasks : {})
  const taskIds = Object.keys(table).sort()
  const depths = taskDepths(table)
  const tasks = taskIds.map((id) => {
    const record = table[id]
    const state = visualState(team, record)
    return {
      ...record,
      state,
      badge: state,
      depth: depths[id] ?? 0,
    }
  })

  const agentIds = Object.keys(isRecord(team.agents) ? team.agents : {}).sort()
  const members = agentIds.map((id) => {
    const record = team.agents[id]
    const activity = activityOf(agents, record.sessionId)
    const owned = tasks.filter((task) => task.assignee === id)
    const { total, completed, failed, cancelled, progress } = progressOf(owned)
    return {
      ...record,
      activity,
      badge: agentBadge({ activity, status: record.status, taskStates: owned.map((task) => task.state) }),
      progress,
      counts: { total, completed, failed, cancelled },
      currentTask: currentTaskOf(owned),
      unread: unread === null ? null : (unread.get(id) ?? 0),
    }
  })

  return {
    schemaVersion: SNAPSHOT_SCHEMA,
    team: {
      id: typeof team.id === 'string' ? team.id : '',
      name: typeof team.name === 'string' ? team.name : '',
      phase: typeof team.phase === 'string' ? team.phase : 'running',
      halted: team.halted === true,
    },
    agents: members,
    tasks,
    messageCount: events.length,
    inbox,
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
