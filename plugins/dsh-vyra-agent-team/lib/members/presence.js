/**
 * 活体状态（规格 §6.1 的"可用"判定 + §7.3 派单事务的 ① / ②）。
 *
 * 本模块只回答一个问题：**这个 Agent 现在到底在不在跑**。答案有三个值，不是两个：
 *
 * | `activity` | 含义 | 证据强度 |
 * |---|---|---|
 * | `'working'` | 活体注册表说它有一个 turn driver 在跑 | 强 |
 * | `'idle'` | 活体注册表说它没有 turn driver 在跑 | 强 |
 * | `'unknown'` | **没有拿到可信的活体证据**（服务缺失 / 会话不在 / 查询失败 / 输入不合法 / 宿主给了不认识的状态） | **弱** |
 *
 * ## 入口只有一个：{@link mayWake}
 *
 * `'unknown'` 底下藏着五种完全不同的工况（见 {@link activityDetailOf} 的 `reason`），而它们
 * 对"现在能不能叫醒它干活"的答案**不一样**：
 *
 * | `reason` | `mayWake` | 为什么 |
 * |---|---|---|
 * | `idle` | `true` | 没有 turn driver 在跑 —— 这正是派单想要的时刻 |
 * | `absent` | `true` | 活体注册表里没有这条会话（冷进程 / 被 dispose / 还没物化）。**派单本身就是冷恢复**（`materialize` 按新定义建会话），规格 §6.1 的原话是 `live === undefined` 也算可用 |
 * | `working` | `false` | 有 turn driver 在跑 |
 * | `query-failed` | `false` | **没问成**。注册表在抽风时，它手上那个 agent 很可能正跑着 —— 这时候派单就是重复派活 |
 * | `unknown-status` | `false` | 宿主给了我们不认识的值。它大概率**不是**空闲（`'stopping'` 正在 drain、`'error'` 已经坏了），按 §6.1 的两种"猜"都不许做 |
 * | `no-registry` | `false` | 服务在但没有 `get`：装配问题，我们**读不到**任何活体信息 |
 * | `no-service` | `true` | 宿主还没装 `agents`（装配早期）。**一条活体 Agent 都还不存在**，所以"现在没有 turn driver"是确定的事实，不是猜测 |
 * | `bad-session-id` | `false` | 调用方传错了 id。那不是"没有会话"，是"问错了问题" |
 *
 * `no-service` 与 `absent` 都是"没有活体 Agent"（也是规格 §6.1 写着"均可用"的情形）；差在
 * 诊断上：前者是服务缺失，后者是这条会话不在 —— 见 {@link mayWake} 的 JSDoc。
 *
 * ⚠️ **`mayWake` 也不回答"现在有几单在它手上"。** 它只回答"宿主层面看起来可以让它跑"。
 * 同一成员的并发互斥是调度器的职责（规格 §7.2 单成员串行队列 + §7.3 `ownedOpenTask` +
 * attempt 令牌），而**那三样在写本行时还不存在**（Task 13/14 才写）。在它们落地之前，任何
 * "因为 `mayWake` 为真所以可以再投一单"的推理都是错的。
 *
 * ## 旧名字：`activityOf` 仍在，`isAvailable` 已改名
 *
 * 先前的版本导出 `activityOf(agents, sessionId)` 与 `isAvailable(agent, activity)`。
 * 后者在返回值上把 `'working'` 与其余两个值分开、却把 `'unknown'` 与 `'idle'` 混成同一个
 * `true`，名字里的 "available" 会让读者以为它是"现在没有别的活在它手上"的闸门。现在：
 *
 * - `activityOf` **保留**（纯事实，三值）；
 * - `isAvailable` **改名为** {@link mayWake}，只作为 `@deprecated` 的别名存在（见它的 JSDoc），
 *   为了不让 Task 14 的伪代码在编译层面直接断掉。
 *
 * ## 已知边界一：`'idle'` 只表示"没有 turn driver"，**不**表示"完全空闲"
 *
 * 这是宿主的一个明确事实，不是本模块的疏忽。asar 里 `dsh-agent-loop`（`:563-565`）：
 *
 * ```js
 * get status() { return this.phase.kind === 'idle' || this.phase.kind === 'maintenance' ? 'idle' : 'running' }
 * ```
 *
 * 也就是说 `runMaintenance()` 跑批处理期间，`status` **仍然是 `'idle'`**（`runtime-types.ts`
 * 的 `runMaintenance` 注释原话："while public status stays `idle`"）。所以：
 *
 * - `'idle'` 的准确含义是"**没有 turn driver 在跑**"，此时 inbox 里的消息会被
 *   `followup` 接受（`send()` 走 `next-turn` 并 `wakeDriver()`），所以派单是**能进去**的；
 * - 但它**不**保证"宿主此刻不接受任何东西"。本模块**不**试图消除这个歧义 —— 那是调度器的
 *   职责（Task 14），手段是派单事务的落盘顺序（先落 `working` 再投递，§7.3 的 ②）与投递
 *   失败后的令牌回滚（§7.3 的 ⑤）。
 *
 * **给 Task 14 的一句话**：不要把 `reason === 'idle'` 当成"可以并发地投两单"。它只回答
 * "上一个 turn 有没有结束"。`'idle'` 期间 maintenance 仍可能在跑，投进去的消息会排在它后面
 * —— 这通常正是你想要的（消息不丢），但**不要**据此认为"它现在什么都没做"。
 *
 * 另一个后果：**投递期间的状态变化不会被本模块看见**。`idle` → 我们落盘 `working` → 投递，
 * 中间有一条毫秒级的窗口是"活体仍 idle、名册已 working"。这正是"落盘在投递之前"的用意，
 * 也意味着调度器的判据必须**同时**看名册（持久 `status`）与活体，而不是只看活体。
 *
 * ## 已知边界二：`agents.get` 抛错 ≠ 会话不在了
 *
 * Task 10 刚为同一件事修过 `materialize`（N-2：查询失败被静默当成"会话死了"去重建，于是丢掉
 * 一条还活着的会话的上下文）。这里的处置在**返回值**上不同（这是相对 Task 10 的一处有意变化，
 * 见 {@link mayWake}）：`absent` 可派（冷恢复），`query-failed` **不可派**（它很可能跑着）。
 * 两者都是 `'unknown'`，但 {@link activityDetailOf} 的 `reason` 把它们分开 —— 这就是 `reason`
 * 存在的理由。
 *
 * 本模块**不**吞掉错误信息之外的任何东西：它是纯函数、不开日志（调度器每个 idle 边都调它，
 * 在这里打日志会把真正的错误刷掉）。需要区分时看 {@link activityDetailOf} 的 `reason` 与
 * `error`。
 *
 * ## 已知边界三：`agent.status` 的未知值一律 `'unknown'`，绝**不**落 `'idle'`
 *
 * 宿主 `AgentStatus` 只有 `'idle' | 'running'`（`dsh-agent/src/runtime-types.ts:129-136`，
 * 注释原话还有一句："Disposal removes the agent from its registry; it is not a third
 * observable status."）。宿主将来若加入第三个值（`'stopping'` / `'error'` / `'paused'` …），
 * 那个新值描述的状态**大概率不是"空闲可派单"** —— `'stopping'` 正在 drain、`'error'` 已经
 * 坏了。本模块在编译期无法枚举未来的值，所以只有一条安全的默认：**不认识就是 `'unknown'`**。
 *
 * 为什么不能落 `'idle'`：它会被读成"空闲了、派活吧"，直接进入 Review Focus #3 的重复派活。
 * 落 `'unknown'` 至少**不声称**它空闲，而 {@link mayWake} 对 `unknown-status` 答 `false`。
 *
 * @module dsh-vyra-agent-team/members/presence
 */

/**
 * 三值的常量表。**不要**在调用方写字符串字面量：这三个值是接口的一部分，拼错一个就会静默
 * 落进 `'unknown'` 分支。
 * @type {Readonly<{ WORKING: 'working', IDLE: 'idle', UNKNOWN: 'unknown' }>}
 */
export const ACTIVITY = Object.freeze({
  WORKING: 'working',
  IDLE: 'idle',
  UNKNOWN: 'unknown',
})

/**
 * 本版插件**认得**的宿主 `Agent.status` 值 —— 转录自宿主源码，**不是**真相源。
 *
 * 真相源是宿主自己：`dsh-agent-loop` 的 `get status()`（asar
 * `dsh-agent-loop/lib/index.js:563-565`）与 `dsh-agent/src/runtime-types.ts:129-136` 的
 * `AgentStatus` 声明，两者都只有 `'idle' | 'running'`。
 *
 * **这张表不会在宿主升版时自动更新，也不会有用例替你先红**：`presence.test.mjs` 里对它的
 * 断言只是"我们写下的字面量是什么"。宿主多出一个 status 时，唯一会被发现的地方是
 * **Task 0 的 T-5 探针**（`test/probes/t5-agent-status.mjs`）在每次宿主升级后重跑。
 * 在那之前，未知值会安全地落进 `'unknown'`（`mayWake` 对它的答案是 `false`，不会重复派活）。
 * @type {ReadonlyArray<'idle' | 'running'>}
 */
export const HOST_AGENT_STATUS = Object.freeze(['idle', 'running'])

/** 本版认得的 `AGENT_KEYS` 必需字段（`lib/state/team.js`）里的**布尔旁路标记**。 */
const AGENT_REQUIRED_FLAGS = Object.freeze(['stopping'])

/**
 * 一个像样的会话 id：非空字符串。**不 trim** —— 空白的 id 是"没有 id"，但带空格的合法 id
 * 必须原样传给宿主（宿主按它自己的键去查，改写了只会查不到）。
 * @param {unknown} value
 * @returns {boolean}
 */
function usableSessionId(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/** 一个非数组的对象（`typeof null === 'object'` 这个坑在这里躲开）。 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 查一次活体，连同"这次答案是怎么来的"一起交出来。
 *
 * 这是本模块唯一的**查询**入口；{@link mayWake} 是唯一的**判定**入口。
 * `reason` 是**稳定契约**：{@link mayWake} 与 {@link dispatchBlocker} 都只按它分支，所以
 * 它不是调试用的装饰，别把它降级成注释。
 *
 * @param {unknown} agents 宿主 `ctx.agents`（或任何带 `get(sessionId)` 的替身）
 * @param {unknown} sessionId 成员名册里的 `sessionId`
 * @returns {{
 *   activity: 'working' | 'idle' | 'unknown',
 *   reason: 'working' | 'idle' | 'no-service' | 'no-registry' | 'bad-session-id' | 'absent'
 *     | 'query-failed' | 'unknown-status',
 *   status?: unknown,
 *   error?: unknown,
 * }}
 */
export function activityDetailOf(agents, sessionId) {
  // ① 参数不合法：**不**去问宿主。用空串 / `undefined` / 数字去探一个比我们的测试更重要
  //    的注册表，只会污染它的查询记录，也让"服务缺失"与"参数不对"在日志里混成一团。
  if (!usableSessionId(sessionId)) {
    return { activity: ACTIVITY.UNKNOWN, reason: 'bad-session-id' }
  }
  // ② 服务缺失：宿主没装 `agents`，或它还在就绪中。这是**合法工况**（不是错误）。
  //    判据是"对象或函数"：Cordis 的服务可能是可调用对象，但 `undefined` / `'x'` / `42` 都
  //    不是"一个服务"。非对象却**有** `get` 的值（字符串的 `''.get` 是 undefined，但自定义
  //    包装可能有）也会落到 ③ 去判形状，而不是在这里被误判成"服务缺失"。
  const isService = isRecord(agents) || typeof agents === 'function'
  if (!isService && typeof agents?.get !== 'function') {
    return { activity: ACTIVITY.UNKNOWN, reason: 'no-service' }
  }
  // ③ 服务在、但没有可用的 `get`：形状不对的装配（脏替身、宿主换了 API）。同样不去调它
  //    （直接调会 TypeError）。注意 `{ get: 'x' }` 这种**普通对象**也会走到这里 —— 它不是
  //    "服务缺失"（对象在），而是"服务读不懂"，两者的处置不同（见 `mayWake`）。
  const get = agents.get
  if (typeof get !== 'function') {
    return { activity: ACTIVITY.UNKNOWN, reason: 'no-registry' }
  }

  let live
  try {
    live = get.call(agents, sessionId)
  } catch (error) {
    // ④ **没问成**（不是"会话不在"）。宿主当前版本的 `get` 不会抛（`dsh-agent/lib/index.js:715-722`
    //    没有 `@throws`），但它是外部服务、也会有替身：这条防线是为"它抛了"准备的。
    //    不向外抛：调用方是事件泵里的回调，一次查询失败不该把泵打崩。
    return { activity: ACTIVITY.UNKNOWN, reason: 'query-failed', error }
  }
  // ⑤ 查询成功且没有这条会话：宿主 `AgentRegistry.get()` 返回 `undefined`；`null` 与其它
  //    非对象值一律当"不在"（不是记录）。
  if (!isRecord(live)) {
    return { activity: ACTIVITY.UNKNOWN, reason: 'absent' }
  }
  // ⑥ 只认宿主声明的两个 status。**未知值不落 `'idle'`**（见模块头注释），也不落 `'working'`：
  //    后者会让调度器永远不派活。两个方向都不许猜，于是只有 `'unknown'`。
  const status = live.status
  let activity
  if (status === 'running') activity = ACTIVITY.WORKING
  else if (status === 'idle') activity = ACTIVITY.IDLE
  if (activity === undefined) {
    return { activity: ACTIVITY.UNKNOWN, reason: 'unknown-status', status }
  }
  return { activity, reason: activity, status }
}

/**
 * 这个会话现在在不在跑（规格 §6.1 的活体那一半）。
 *
 * 纯函数、无缓存：**每次调用都真的去问宿主**。活体状态是"现在"，缓存过的答案会把调度器
 * 钉在上一刻（同一个 idle 边被处理两次时，第二次必须看到第一次落盘的后果）。
 *
 * 不抛错：任何查询异常都归成 `'unknown'`。
 *
 * ⚠️ **别拿它的返回值单独判"能不能派单"**：`'unknown'` 里既有"可以派"的 `absent`，也有
 * "不可以派"的 `query-failed` / `unknown-status` / `no-registry`。要判派单请用
 * {@link mayWake}。本函数留给 UI 与日志（规格 §10.4 的快照就是三值展示）。
 *
 * @param {unknown} agents 宿主 `ctx.agents`（或带 `get(sessionId)` 的替身）
 * @param {unknown} sessionId 成员名册里的 `sessionId`
 * @returns {'working' | 'idle' | 'unknown'}
 */
export function activityOf(agents, sessionId) {
  return activityDetailOf(agents, sessionId).activity
}

/**
 * `'working'` 的判定（**正式接口**，Task 14 的派单事务 ①/② 两步可用）。
 *
 * 与 {@link mayWake} 不重叠：`mayWake` 回答"能不能叫它"，它回答"它现在在不在跑"。
 * `'unknown'` **不是** `'working'` —— 没有证据不等于它占用着。要判"它在跑吗"就用这一个，
 * 不要写 `activity !== 'idle'`（那会把 `'unknown'` 也算成在跑，于是团队在冷进程里永远不派活）。
 * @param {unknown} activity
 * @returns {boolean}
 */
export function isWorking(activity) {
  return activity === ACTIVITY.WORKING
}

/**
 * 有没有一个**可信的**活体 Agent 记录。`unknown-status` 也是"有记录"，只是 status 不认识。
 * @param {unknown} detail {@link activityDetailOf} 的返回值
 * @returns {boolean}
 */
function hasLiveAgent(detail) {
  return isRecord(detail) && (detail.reason === 'working' || detail.reason === 'idle' || detail.reason === 'unknown-status')
}

/** 会**阻止**叫醒的 reason —— 只列这一侧，其余一律放行（见 {@link mayWake} 的规则）。 */
const WAKE_BLOCKED_REASONS = new Set([
  'working', // 有 turn driver 在跑
  'query-failed', // 没问成：它很可能跑着
  'unknown-status', // 宿主给了不认识的值：不许猜
  'no-registry', // 服务在但读不懂：按放行处理，每一次 idle 边都会投一单且没有证据能停住它
  'bad-session-id', // 调用方问错了问题
])

/**
 * 现在能不能叫醒这个成员去干活 —— **本模块唯一的判定入口**。
 *
 * 返回值是布尔；要知道"为什么不行"，用 {@link dispatchBlocker}（同一套规则，返回原因）。
 *
 * ### 判定规则（按顺序）
 *
 * 1. **`detail` 必须是 {@link activityDetailOf} 的返回值**（一个带 `reason` 的对象）。
 *    传三值字符串、`undefined`、`null` 一律 `false`：调用方没拿到证据，放行就是猜。
 * 2. 成员记录不是对象 → `false`（不抛：调度器在回滚路径上可能拿着一个已经消失的成员）。
 * 3. 记录上**任何**一个 `AGENT_REQUIRED_FLAGS`（目前只有 `stopping`）是 `true` → `false`。
 * 4. `reason` 属于 {@link WAKE_BLOCKED_REASONS} → `false`；其余 → `true`。
 *
 * 第 4 条的默认方向是**放行**，这是有意的：规格 §6.1 要求"冷进程里没有驻留 Agent 的成员
 * 仍可被派单"（`live === undefined` 也算可用），而冷恢复正是靠这条通道。让默认方向保守成
 * "不派"，重启之后整个团队就永远不动，且**没有任何报错** —— 那比多派一次更难发现。
 *
 * ### `no-service` 为什么可派、`no-registry` 为什么不可派
 *
 * 两者都是"读不到活体信息"，但在宿主的生命周期里位置不同：
 *
 * - `no-service`（`ctx.get('agents')` 为 `undefined`）只会出现在**装配早期**：`agents` 是宿主
 *   的核心服务，它缺席时**一条活体 Agent 都还不存在**。"现在没有 turn driver"于是是一个
 *   确定的事实（不是猜测），冷恢复会先把会话物化出来；
 * - `no-registry`（服务对象在、但没有 `get`）是**形状漂移**或脏装配：插件会一直问，永远问不到。
 *   按"放行"处理，每一次 idle 边都会投一单，而且**没有任何证据能停住它**。所以这里让
 *   {@link dispatchBlocker} 抛出一个 `Agent-team/presence-unreadable` 错误 —— 插件装配有问题
 *   时，宁可响亮地失败一次，也不要安静地重复派活。
 *
 * 这两条与 `[AT]` `scheduler.js:108-113`（`live === undefined || live.status === 'idle'`）
 * 的关系：`get` 不存在时 `[AT]` 会抛 TypeError（它假定 `ctx.agents` 一定有 `get`），本模块
 * 选择把它变成一个**具名的错误**而不是一个未捕获的异常。
 *
 * @param {unknown} agent 成员记录（规格 §3.2），只读 `AGENT_REQUIRED_FLAGS`
 * @param {unknown} detail {@link activityDetailOf} 的返回值（**不是**三值字符串）
 * @returns {boolean} `true` = 可以叫醒它
 */
export function mayWake(agent, detail) {
  if (!isRecord(detail) || typeof detail.reason !== 'string') return false
  if (!isRecord(agent)) return false
  for (const flag of AGENT_REQUIRED_FLAGS) {
    // 只有明确的 `true` 才算"标记为这个状态"。`stopping` 是 `AGENT_KEYS` 的必需布尔
    // （`state/team.js:257` + `assertTeamShape:348` 强制布尔 + `newAgent:428` 默认 `false`），
    // 所以 `undefined` 在名册这条路径上**不可达**；`!== true` 只用于防御手写 JSON、
    // 替身与将来的形状放宽，并与规格 §6.1 / `[AT] scheduler.js:109` 逐字一致。
    if (agent[flag] === true) return false
  }
  return !WAKE_BLOCKED_REASONS.has(detail.reason)
}

/**
 * 为什么现在不能叫醒它；能叫醒时返回 `null`。
 *
 * 与 {@link mayWake} 共用同一张 {@link WAKE_BLOCKED_REASONS} 表（不是两份逻辑）：后者就是
 * `dispatchBlocker(...) === null`。返给日志/面板的一句话，**不是**稳定错误码。
 *
 * @param {unknown} agent 成员记录
 * @param {unknown} detail {@link activityDetailOf} 的返回值
 * @returns {string | null}
 */
export function dispatchBlocker(agent, detail) {
  if (mayWake(agent, detail)) return null
  if (!isRecord(detail) || typeof detail.reason !== 'string') return '没有活体证据（调用方没交 activityDetailOf 的结果）'
  if (!isRecord(agent)) return '成员记录不是对象（名册里已经没有这个人）'
  for (const flag of AGENT_REQUIRED_FLAGS) {
    if (agent[flag] === true) return `成员被标记为 ${flag}（不再接新活）`
  }
  switch (detail.reason) {
    case 'working': return '它有一个 turn driver 在跑'
    case 'query-failed': return `查询活体注册表失败（${String(detail.error?.message ?? detail.error)}）：没法确认它是否在跑`
    case 'unknown-status': return `宿主给的 status ${JSON.stringify(detail.status)} 不在本插件认识的集合里`
    case 'no-registry': return 'agents 服务在，但没有可用的 get()：本窗口读不到任何活体状态'
    case 'bad-session-id': return 'sessionId 不合法（没有问宿主）'
    default: return null
  }
}

/**
 * @deprecated 用 {@link mayWake}。旧名保留只为不让 Task 14 的伪代码在编译层面断开。
 *
 * 旧签名是 `(agent, activity: 'working'|'idle'|'unknown')`，它把 `'unknown'` 与 `'idle'` 混成
 * 同一个 `true`。**一个三值字符串里没有足够信息**回答"能不能派"：`'unknown'` 底下有
 * `absent`（可派）与 `query-failed`/`unknown-status`/`no-registry`（不可派）。
 *
 * 这个别名**故意不支持**旧的三值入参（传字符串一律 `false`）：它的全部意义是让还在写旧
 * 名字的代码**立刻**看见"这里有问题"，而不是继续悄悄工作。
 *
 * @param {unknown} agent 成员记录
 * @param {unknown} detail {@link activityDetailOf} 的返回值
 * @returns {boolean}
 */
export function isAvailable(agent, detail) {
  return mayWake(agent, detail)
}

/**
 * dispatchBlocker 的 `stopping` 那一侧的字段名（导出给测试与 Task 14 对齐用）。
 *
 * `stopping` 在 P0 里**没有写者**：`newAgent` 写 `false`，`materialize` 明确不写它
 * （见它模块注释"旧会话的 note"一节），`lib/**` 里唯一的读点就是本文件。所以 Task 14 之前
 * 这条判定恒不生效 —— 给 `stopping` 一个写者（谁在什么时候置 `true`）是 Task 14 的活。
 * @type {ReadonlyArray<string>}
 */
export const AGENT_STOP_FLAGS = AGENT_REQUIRED_FLAGS

/**
 * 一个活体记录**存在**吗（不管它的 status 我们认不认识）。
 *
 * 只给排障与测试用：它把"受众里还有一条记录但我们读不懂"（`unknown-status`）与"压根没有
 * 记录"（`no-service` / `absent`）分开。**不要**拿它判派单 —— 那是 {@link mayWake}。
 * @param {unknown} detail {@link activityDetailOf} 的返回值
 * @returns {boolean}
 */
export function hasLiveRecord(detail) {
  return hasLiveAgent(detail)
}
