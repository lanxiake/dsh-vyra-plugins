/**
 * 活体状态（规格 §6.1 的"可用"判定 + §7.3 派单事务的 ① / ②）。
 *
 * 本模块只回答一个问题：**这个 Agent 现在到底在不在跑**。答案有三个值，不是两个：
 *
 * | `activity` | 含义 | 调度器可以派单吗 |
 * |---|---|---|
 * | `'working'` | 活体注册表说它有一个 turn driver 在跑 | **不行** |
 * | `'idle'` | 活体注册表说它没有 turn driver 在跑 | 可以 |
 * | `'unknown'` | **没有拿到可信的活体证据**（服务缺失 / 会话不在 / 查询失败 / 输入不合法 / 宿主给了不认识的状态） | 可以（见下） |
 *
 * ## 为什么必须有 `'unknown'` 这一值（三值不许被折叠成两值）
 *
 * Task 14 的调度器唯一的唤醒信号就是它。答错的两种方式都会让调度器**彻底**错掉：
 *
 * 1. **把"不知道"答成"空闲"** → 调度器以为它跑完了，于是派第二单。这就是 Review Focus #3
 *    （两个 idle 边同时到达同一个 Agent，只能派一单）的现实入口之一；
 * 2. **把"不知道"答成"忙"** → 调度器永远不派，团队看上去一切正常却再也不动，而且**没有任何
 *    报错**。
 *
 * 所以三值是这套判定的本体，不是修饰。但 `'unknown'` 在 **`isAvailable` 里仍然是"可派单"**：
 * 规格 §6.1 与 `[AT]` `scheduler.js:108-113` 都明写 `live === undefined` **也算可用** ——
 * 冷进程里没有驻留 Agent 的成员仍然必须能被派单，因为**派单本身就是冷恢复**（`materialize`
 * 会重新建会话）。若把 `'unknown'` 判成不可用，重启后整个团队永远不动。
 *
 * 这两条看似矛盾，实际分工很清楚：
 *
 * - `'unknown'` ≠ "它正在跑"（这是本模块对 `'working'` 的独占）→ 所以可以派；
 * - `'working'` 是**唯一**表示"它确实在跑"的值 → 看到它就不派。
 *
 * ⚠️ **warning：`'unknown'` 与 `'idle'` 在 `isAvailable` 里给出同一个答案**，所以这个函数
 * **不能**被当成"并发闸门"。Review Focus #3 的"只能派一单"由 Task 14 的
 * **单成员串行队列**（`lib/keyed-queue.js`，规格 §7.2）+ **`ownedOpenTask` 不许领新**（§7.3）
 * + **attempt 令牌**共同保证；本模块只提供"它现在是不是真的在跑"这一条输入。把并发安全
 * 压在这一个布尔上，迟早会出现"两次 `isAvailable` 都是 true，于是投了两单"。
 *
 * ## 已知边界一：`'idle'` 只表示"没有 turn driver"，**不**表示"完全空闲"
 *
 * 这是宿主的一个明确事实，不是本模块的疏忽。asar 里 `dsh-agent-loop`：
 *
 * ```js
 * get status() { return this.phase.kind === 'idle' || this.phase.kind === 'maintenance' ? 'idle' : 'running' }
 * ```
 *
 * 也就是说 `runMaintenance()` 跑批处理期间，`status` **仍然是 `'idle'`**（`runtime-types.ts`
 * 的 `runMaintenance` 注释也这么写）。所以：
 *
 * - `'idle'` 的准确含义是"**没有 turn driver 在跑**"，此时 inbox 里的消息会被
 *   `followup` 接受（`send()` 走 `next-turn` 并 `wakeDriver()`），所以派单是**能进去**的；
 * - 但它**不**保证"宿主此刻不接受任何东西"。本模块**不**试图消除这个歧义 —— 那是调度器的
 *   职责（Task 14），手段是派单事务的落盘顺序（先落 `working` 再投递，§7.3 的 ②）与投递
 *   失败后的令牌回滚（§7.3 的 ⑤）。
 *
 * **给 Task 14 的一句话**：不要把 `activityOf(...) === 'idle'` 当成"可以并发地投两单"。它
 * 只回答"上一个 turn 有没有结束"。`'idle'` 期间 maintenance 仍可能在跑，投进去的消息会排在
 * 它后面 —— 这通常正是你想要的（消息不丢），但**不要**据此认为"它现在什么都没做"。
 *
 * 另一个后果：**投递期间的状态变化不会被本模块看见**。`idle` → 我们落盘 `working` → 投递
 * 有一条毫秒级的窗口是"活体仍 idle、我们已认为它 working"。这正是"落盘在投递之前"的用意，
 * 也意味着调度器的判据必须**同时**看名册（持久 `status`）与活体，而不是只看活体。
 *
 * ## 已知边界二：`agents.get` 抛错 ≠ 会话不在了
 *
 * Task 10 刚为同一件事修过 `materialize`（N-2：查询失败被静默当成"会话死了"去重建，于是丢掉
 * 一条还活着的会话的上下文）。这里的处置不同但原则相同：两种情况的返回值都是 `'unknown'`
 * （对调度器而言都没有可信证据），可是**分支不同**，所以注释、日志与将来的可观测点可以分开：
 *
 * - `get` 返回 `undefined` / `null` → **会话不在**（正常工况：冷进程、被 dispose 的会话）。
 *   这是冷恢复通道，`isAvailable` 会放行；
 * - `get` 抛错 → **没问成**。同样放行（不能因为注册表一时抽风就让团队停摆），但这是必须在
 *   排障时区分开的一件事 —— 若把两者混成一句"会话没了"，一次注册表抖动会被读成"团队所有成员
 *   都掉线了"。
 *
 * 本模块**不**吞掉错误信息之外的任何东西：它是纯函数、不开日志（调度器每个 idle 边都调它，
 * 在这里打日志会把真正的错误刷掉）。调用方需要区分时用 {@link activityDetailOf}。
 *
 * ## 为什么 `agent.status` 的未知值一律落 `'unknown'`，绝**不**落 `'idle'`
 *
 * 宿主 `Agent.status` 只有 `'idle' | 'running'` 两个值（`runtime-types.ts`，`dsh-agent-loop`
 * 的 getter 见上）。宿主将来若加入第三个值（`'stopping'` / `'error'` / `'paused'` …），
 * 那个新值描述的状态**大概率不是"空闲可派单"** —— `'stopping'` 正在 drain、`'error'` 已经
 * 坏了。本模块在编译期无法枚举未来的值，所以只有一条安全的默认：**不认识就是 `'unknown'`**。
 *
 * 为什么不能落 `'idle'`：`isAvailable` 会把 `'idle'` 放行，于是"宿主说它正在停"会被读成
 * "它空闲了、派活吧"，直接进入 Review Focus #3 的重复派活。落 `'unknown'` 至少**不声称**
 * 它空闲；会不会派单仍由 `isAvailable` 的语义（`'unknown'` 也算可用）决定 —— 两者是两件事，
 * 一个是"事实的措辞"，一个是"派单策略"。
 *
 * @module dsh-vyra-agent-team/members/presence
 */

/**
 * 三值的常量表。**不要**在调用方写字符串字面量：这三个值是接口的一部分，拼错一个就会静默
 * 落进 `'unknown'` 分支（而 `'unknown'` 是"可派单"，于是拼错一个 `'working'` 就会重复派活）。
 * @type {Readonly<{ WORKING: 'working', IDLE: 'idle', UNKNOWN: 'unknown' }>}
 */
export const ACTIVITY = Object.freeze({
  WORKING: 'working',
  IDLE: 'idle',
  UNKNOWN: 'unknown',
})

/**
 * 宿主 `Agent.status` 认得的全部值。
 *
 * 来源是 asar 里 `dsh-agent-loop` 的 `get status()`：`phase.kind` 为 `idle` **或**
 * `maintenance` 时是 `'idle'`，其余（`running` 等）是 `'running'`。`dsh-agent` 的
 * `Agent.status` 类型声明也只有这两个值，**没有第三种**（`disposed` 是独立事件
 * `agent/disposed`，不是 status；dispose 之后 `agents.get(id)` 返回 `undefined`）。
 *
 * 这张表是"我们认识哪些值"的唯一真相源：{@link activityOf} 只认它里面的值，别的一律
 * `'unknown'`。宿主升版若改了这两个值，`presence.test.mjs` 里那条"宿主真的只有这两个
 * status"的用例会先红，而不是让 `'unknown'` 悄悄变多。
 * @type {ReadonlyArray<'idle' | 'running'>}
 */
export const HOST_AGENT_STATUS = Object.freeze(['idle', 'running'])

/** 宿主 status → activity 的映射（只在这两个键上成立，见 {@link HOST_AGENT_STATUS}）。 */
const ACTIVITY_BY_STATUS = new Map([
  ['running', ACTIVITY.WORKING],
  ['idle', ACTIVITY.IDLE],
])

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
 * 这是本模块唯一的查询入口；{@link activityOf} 是它的薄包装（只交 `activity`），
 * {@link isAvailable} 只看 `activity`。之所以把 `reason` 也交出来，是因为 `'unknown'`
 * 有五种来路（服务缺失 / 形状不对 / 输入不合法 / 会话不在 / 查询失败 / 状态不认识），
 * 排障时"全是 unknown"与"全是 idle"必须能分开读。
 *
 * 五个 `reason` 都不是稳定接口的**判定**依据（不要据此分支做业务决定），它们是给日志、
 * 面板与测试看的。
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
  if (!isRecord(agents) && typeof agents !== 'function') {
    return { activity: ACTIVITY.UNKNOWN, reason: 'no-service' }
  }
  // ③ 服务在、但没有可用的 `get`：形状不对的装配。同样不去调它（直接调会 TypeError）。
  const get = agents.get
  if (typeof get !== 'function') {
    return { activity: ACTIVITY.UNKNOWN, reason: 'no-registry' }
  }

  let live
  try {
    live = get.call(agents, sessionId)
  } catch (error) {
    // ④ **没问成**（不是"会话不在"）：宿主正在关闭、注册表内部抛错……都归这里。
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
  const activity = typeof status === 'string' ? ACTIVITY_BY_STATUS.get(status) : undefined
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
 * @param {unknown} agents 宿主 `ctx.agents`（或带 `get(sessionId)` 的替身）
 * @param {unknown} sessionId 成员名册里的 `sessionId`
 * @returns {'working' | 'idle' | 'unknown'}
 */
export function activityOf(agents, sessionId) {
  return activityDetailOf(agents, sessionId).activity
}

/**
 * `'working'` 的判定。给 Task 14 的"这条边是不是意味着它已经在跑"用。
 *
 * 与 `isAvailable` 不重复：`isAvailable` 回答"能不能派"，它回答"在不在跑"。`'unknown'`
 * 两边都**不是** `'working'` —— 没有证据不等于它占用着。
 * @param {unknown} activity
 * @returns {boolean}
 */
export function isWorking(activity) {
  return activity === ACTIVITY.WORKING
}

/** 三值的成员判定（`'working'` / `'idle'` / `'unknown'` 之外的任何值都不是三值之一）。 */
function knownActivity(activity) {
  return activity === ACTIVITY.WORKING || activity === ACTIVITY.IDLE || activity === ACTIVITY.UNKNOWN
}

/**
 * 这个成员现在能不能被派单（规格 §6.1，形状与 `[AT]` `scheduler.js:108-113` 一致）：
 *
 * ```js
 * agent.stopping !== true && (live === undefined || live.status === 'idle')
 * ```
 *
 * `live === undefined` 映射过来就是 `activity === 'unknown'`（没有驻留 Agent）→ **可用**：
 * 冷恢复正是靠这条通道派单的（`materialize` 会按新定义建会话）。
 *
 * ### 三处显式的取舍
 *
 * 1. **`stopping` 用 `!== true`，不是 `=== false`。** `stopping` 是旁路布尔（规格 §6.1），
 *    老记录里**没有**这个字段。把"字段缺失"读成"正在停"会让一份迁移过来的团队**永远派不出
 *    活**，而且不报任何错；反过来读成"没在停"最坏只是多派一次，而多派一次由 attempt 令牌
 *    （§7.3）与信箱租约（§7.5）兜住。所以缺省必须落在"可用"这一侧 —— 与 `[AT]` 一致。
 *    `null` / `0` / `''` / `'false'` 同理：只有**明确**的 `true` 才算在停。
 * 2. **`activity` 必须是三值之一。** `undefined` / `null` / 拼错的字符串说明调用方没拿到
 *    三值，此时放行就是猜；而"猜错"的代价是重复派活。所以这一支**不可派单**。
 *    （这**不**与"缺服务 → `'unknown'` → 可派"矛盾：那个是合法的 `'unknown'` 值，这个是
 *    根本没拿到值。）
 * 3. **记录本身不是对象时不可派单、也不抛。** `[AT]` 的写法是 `record.stopping !== true`，
 *    它对 `undefined` 记录会抛 TypeError。调度器在回滚路径上确实可能拿着一个已经消失的成员
 *    记录来问，一个 TypeError 会把回滚吞掉。
 *
 * @param {unknown} agent 成员记录（规格 §3.2），只读 `stopping`
 * @param {unknown} activity {@link activityOf} 的返回值
 * @returns {boolean} `true` = 可以派单
 */
export function isAvailable(agent, activity) {
  if (!isRecord(agent)) return false
  if (agent.stopping === true) return false
  if (!knownActivity(activity)) return false
  return activity !== ACTIVITY.WORKING
}
