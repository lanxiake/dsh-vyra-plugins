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
 * | `absent` | `true` | `agents.get()` 说**这条会话**不在（冷进程 / 被 dispose / 还没物化）。**派单本身就是冷恢复**，规格 §6.1 的 `live === undefined` 也算可用指的就是这一档 |
 * | `working` | `false` | 有 turn driver 在跑 |
 * | `query-failed` | `false` | **没问成**。注册表在抽风时，它手上那个 agent 很可能正跑着 —— 这时候派单就是重复派活 |
 * | `unknown-status` | `false` | 宿主给了我们不认识的值。它大概率**不是**空闲（`'stopping'` 正在 drain、`'error'` 已经坏了），两种"猜"都不许做 |
 * | `no-registry` | `false` | 服务在但没有可调用的 `get`：我们**读不到**任何活体信息 |
 * | `no-service` | `false` | `ctx.get('agents')` 本身是 `undefined`（宿主没装，或提供者 fiber 正在重启）。这时**问不了任何东西**，重启窗口里那些 Agent 很可能正跑着 —— 见 {@link mayWake} |
 * | `bad-session-id` | `false` | 成员还没有会话（`sessionId: null`，还没物化），或调用方传错了 id。没有可以派单的对象 |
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
 * - `isAvailable` **改名为** {@link mayWake}；旧名仍是 `@deprecated` 别名，但**收到旧的
 *   字符串入参会抛 `TypeError`**（见它的 JSDoc 里的三行对照表）—— 换签名是行为变更，静默
 *   返回 `false` 会让"你调错了"和"它现在不该派"看起来一模一样。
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
 *
 * 宿主漂移有**两种**，两种都安全，但落点不同（别把它们混成一句"都会落 unknown"）：
 *
 * - **多一个 `status` 值** → `unknown-status` → {@link mayWake} 答 `false`；
 * - **换一种服务形状**（`get` 改名、包一层 handle、变成不可调用的成员）→ `no-registry`
 *   → `mayWake` 同样答 `false`。
 * @type {ReadonlyArray<'idle' | 'running'>}
 */
export const HOST_AGENT_STATUS = Object.freeze(['idle', 'running'])

/**
 * 成员记录上会让 {@link mayWake} 拦下派单的**布尔旁路标记**（规格 §6.1）。
 *
 * 目前只有 `stopping`。它**没有导出**：给测试用的常量导出只会催生"断言这个数组等于
 * `['stopping']`"的自比（防不住任何东西）。真正的防线是 `state/team.js` 的 `AGENT_KEYS`
 * ——那里漏加一个标记，`assertTeamShape` 会先拒写，用例 `AGENT_REQUIRED_FLAGS 必须落在
 * AGENT_KEYS 里` 是跨模块断言，不是自比。
 *
 * ⚠️ **`stopping` 在 P0 里没有写者**：`newAgent` 写 `false`（`state/team.js:428`），
 * `materialize` 明确不写它，`lib/**` 里唯一的命中就是本文件的**读**。所以 Task 14 之前
 * 这条判定恒不生效 —— 给它一个写者是 Task 14 的活。
 */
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
 * ### 分支顺序（每一档在什么前提下可达）
 *
 * | 顺序 | `reason` | 可达条件 |
 * |---|---|---|
 * | ① | `no-service` | `agents` 不是对象也不是函数（宿主没装/正在重装 `agents`）。**与 `sessionId` 无关** |
 * | ② | `no-registry` | 服务在、但没有可调用的 `get`（脏装配、宿主换了形状）。**与 `sessionId` 无关** |
 * | ③ | `bad-session-id` | 服务可读，但 `sessionId` 不是非空字符串 —— 名册里 `sessionId: null`（`state/team.js:430`，还没物化）走这一档 |
 * | ④ | `query-failed` | `get` 抛错 |
 * | ⑤ | `absent` | `get` 正常返回 `undefined` / 非对象（会话不在：冷进程、被 dispose） |
 * | ⑥ | `unknown-status` | 记录在，但 `status` 不是宿主声明的两个值之一 |
 * | ⑦ | `working` / `idle` | 记录在且 `status` 是 `'running'` / `'idle'` |
 *
 * ①② 排在 ③ 之前是有意的：**"服务读不到"与"参数不对"是两件事**，且它们同时成立时
 * （服务没了、成员也还没物化）真正值得报的是前者 —— 那是全局故障，后者只是这一帧的常态。
 * 反过来把 ③ 放前面，会让"整台宿主的 agents 服务在重装"被报成"某个成员的 sessionId
 * 不合法"，排障时会一路查错方向。
 *
 * @param {unknown} agents 宿主 `ctx.agents`（或任何带 `get(sessionId)` 的替身）
 * @param {unknown} sessionId 成员名册里的 `sessionId`（`null` = 还没物化，合法状态）
 * @returns {{
 *   activity: 'working' | 'idle' | 'unknown',
 *   reason: 'working' | 'idle' | 'no-service' | 'no-registry' | 'bad-session-id' | 'absent'
 *     | 'query-failed' | 'unknown-status',
 *   status?: unknown,
 *   error?: unknown,
 * }}
 */
export function activityDetailOf(agents, sessionId) {
  // ① 服务缺失：宿主没装 `agents`，或它的提供者 fiber 正在重启（那时 `ctx.get()` 返回
  //    `undefined`）。判据是"对象或函数"：Cordis 的服务可能是可调用对象，但 `undefined` /
  //    `null` / `'x'` / `42` 都不是"一个服务"（它们没有 `get`，下面 ② 也会把它们归到
  //    `no-registry`，所以这里的判据只影响诊断文案，不影响判定）。
  const isService = isRecord(agents) || typeof agents === 'function'
  if (!isService) {
    return { activity: ACTIVITY.UNKNOWN, reason: 'no-service' }
  }
  // ② 服务在、但没有可用的 `get`：形状不对的装配（脏替身、宿主换了 API）。不去调它
  //    （直接调会 TypeError）。`{ get: 'x' }` 这种**普通对象**也落这里 —— 它不是
  //    "服务缺失"（对象在），而是"服务读不懂"。
  const get = agents.get
  if (typeof get !== 'function') {
    return { activity: ACTIVITY.UNKNOWN, reason: 'no-registry' }
  }
  // ③ sessionId 不合法：**不**去问宿主。用空串 / `undefined` / 数字去探一个比我们的测试更
  //    重要的注册表，只会污染它的查询记录。放在 ①② 之后见 JSDoc 的分支顺序表。
  if (!usableSessionId(sessionId)) {
    return { activity: ACTIVITY.UNKNOWN, reason: 'bad-session-id' }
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
 * ⚠️ **别拿它的返回值单独判"能不能派单"**：`'unknown'` 里只有一档（`absent`）可以派，
 * 其余四档（`query-failed` / `unknown-status` / `no-registry` / `no-service`）都不可以。
 * 要判派单请用 {@link mayWake}。本函数留给 UI 与日志（规格 §10.4 的快照就是三值展示）。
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
 * 会**阻止**叫醒的 reason —— 只列这一侧，其余一律放行（见 {@link mayWake} 的规则）。
 *
 * 出现一个新 reason 而忘了加进这张表，默认是**放行**（见 {@link mayWake} 第 4 条的取舍）。
 */
const WAKE_BLOCKED_REASONS = new Set([
  'working', // 有 turn driver 在跑
  'query-failed', // 没问成：它很可能跑着
  'unknown-status', // 宿主给了不认识的值：不许猜
  'no-registry', // 服务在但读不懂 → 拦下（放行等于每次 idle 边都投一单且没有证据能停住）
  'no-service', // 宿主没装/正在重装 agents → 拦下（见 mayWake JSDoc）
  'bad-session-id', // 会话还没物化，或调用方传错了：没有可以派单的对象
])

/**
 * 现在能不能叫醒这个成员去干活 —— **本模块唯一的判定入口**。
 *
 * 返回值是布尔。要写日志/面板文案用 {@link dispatchBlocker}（同一套规则，返回人话，
 * **只用于展示**）。
 *
 * ### 判定规则（按顺序）
 *
 * 1. **`detail` 必须是 {@link activityDetailOf} 的返回值**（一个带 `reason` 的对象）。
 *    传三值字符串、`undefined`、`null` 一律 `false`：调用方没拿到证据，放行就是猜。
 * 2. 成员记录不是对象 → `false`（不抛：调度器在回滚路径上可能拿着一个已经消失的成员）。
 * 3. 记录上**任何**一个 `AGENT_REQUIRED_FLAGS`（目前只有 `stopping`）是 `true` → `false`。
 * 4. `reason` 属于 {@link WAKE_BLOCKED_REASONS} → `false`；其余（目前只有 `idle` 与
 *    `absent`）→ `true`。
 *
 * 第 4 条的默认方向是**放行**：规格 §6.1 要求"冷进程里没有驻留 Agent 的成员仍可被派单"，
 * 而冷恢复正是靠这条通道 —— 让默认方向保守成"不派"，重启之后整个团队就永远不动，且
 * **没有任何报错**，那比多派一次更难发现。
 *
 * ### `absent` 可派、`no-service` 不可派 —— 差别在"谁的会话不在了"
 *
 * 规格 §6.1 的 `live === undefined` 指的是 **`agents.get()` 的结果**，不是服务本身：
 *
 * | reason | `ctx.get('agents')` | `agents.get(sessionId)` | 判定 |
 * |---|---|---|---|
 * | `absent` | 在 | `undefined` —— 这一条**会话**不在（冷进程 / 被 dispose / 还没物化） | 可派：冷恢复 |
 * | `no-service` | **不在** | 问不了 | **不可派** |
 *
 * `no-service` 不是"装配早期"的一次性现象：`agents` 是 `AgentRegistry extends Service`，
 * 它的生命期挂在提供者 fiber 上，而 `ctx.get()` 只在提供者 `state === ACTIVE` 时返回实例
 * （cordis `reflect.ts:251-256`）。配置变更、插件重装会走
 * `INACTIVE → UNLOADING → LOADING → ACTIVE`，那整个窗口里 `ctx.get('agents')` 都是
 * `undefined`。**恰恰是那些 Agent 所在的 fiber 正在重启，它们的 turn 可能正在 drain** ——
 * 这时"一条活体 Agent 都不存在"是错的，"现在没有 turn driver"更无从得知。
 *
 * 代价：宿主重装 `agents` 的那几百毫秒里所有派单被推迟到服务恢复。方向是对的 —— 晚派一次
 * 胜过在 drain 中投单；冷启动**不受影响**（那走 `absent`）。
 *
 * @param {unknown} agent 成员记录（规格 §3.2），只读 `AGENT_REQUIRED_FLAGS`
 * @param {unknown} detail {@link activityDetailOf} 的返回值（**不是**三值字符串）
 * @returns {boolean} `true` = 可以叫醒它
 */
export function mayWake(agent, detail) {
  // 空串也是"没拿到证据"：`{ reason: '' }` 不是 activityDetailOf 的任何一档，按放行处理就是猜。
  if (!isRecord(detail) || typeof detail.reason !== 'string' || detail.reason === '') return false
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
 * **只用于展示**：为什么现在不能叫醒它（人话，写日志/面板）。能叫醒时返回 `null`。
 *
 * **判定请用 {@link mayWake}**，不要按这里的字符串分支 —— 它是文案，不是稳定错误码，
 * 改一句措辞就会让调用方的判定悄悄失效。它永远不会抛错；`no-registry` / `no-service`
 * 这类装配问题也是在这里**变成一句话**，而不是变成异常（一次注册表读不懂不该让整个事件泵
 * 停摆，也不该让调度器去写一段永不触发的 `catch`）。
 *
 * 与 {@link mayWake} 共用同一张 {@link WAKE_BLOCKED_REASONS} 表（不是两份逻辑）：
 * `dispatchBlocker(...) === null` ⟺ `mayWake(...) === true`。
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
    case 'no-service': return 'agents 服务此刻不在（未安装，或它的提供者正在重装）：本窗口读不到任何活体状态'
    case 'bad-session-id': return '这个成员还没有会话（sessionId 为 null 或不是非空字符串），或调用方传错了 id'
    default: return null
  }
}

/**
 * @deprecated 用 {@link mayWake}。**收到旧的第二参数会抛 `TypeError`**，不会静默返回 `false`
 * —— "你调错了"和"它现在不该派"必须长得不一样。
 *
 * 旧签名是 `(agent, activity: 'working'|'idle'|'unknown')`，把这个别名换成新形状是**行为变更**，
 * 不是收紧：
 *
 * | 调用 | 旧实现 | 现在 | 说明 |
 * |---|---|---|---|
 * | `isAvailable(m, 'idle')` | `true` | **抛 TypeError** | 旧签名下"可派" |
 * | `isAvailable(m, 'unknown')` | `true` | **抛 TypeError** | 旧签名下**冷恢复通道是开的**，不是 bug |
 * | `isAvailable(m, 'working')` | `false` | **抛 TypeError** | 答案相同，但理由从"它在跑"变成"你调错了" |
 *
 * 若让它返回 `false`，上面三行在运行时**看起来一模一样**：一个签名写错的调用点会被读成
 * "这个成员现在不该派活"，然后没人去查签名。抛错让它在第一次执行时就把位置暴露出来。
 *
 * @param {unknown} agent 成员记录
 * @param {unknown} detail {@link activityDetailOf} 的返回值
 * @returns {boolean}
 * @throws {TypeError} 第二个参数不是 `activityDetailOf(...)` 的结果（典型：传了 `'idle'` 这类字符串）
 */
export function isAvailable(agent, detail) {
  if (typeof detail === 'string') {
    throw new TypeError(
      'isAvailable 已改名为 mayWake，第二个参数必须是 activityDetailOf(agents, sessionId) 的返回值，'
      + `收到的是字符串 ${JSON.stringify(detail)}。旧写法 isAvailable(agent, 'idle') 要改成 `
      + 'mayWake(agent, activityDetailOf(agents, agent.sessionId))。',
    )
  }
  return mayWake(agent, detail)
}
