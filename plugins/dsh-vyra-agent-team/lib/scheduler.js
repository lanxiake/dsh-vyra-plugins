/**
 * 调度器（规格 §7.1–§7.5）：决定"现在该给谁派什么"。
 *
 * 这是整个插件里唯一会**主动叫醒**成员的地方。它的三条硬要求是：
 *
 * | 要求 | 靠什么 |
 * |---|---|
 * | **不丢活** | 投递失败按令牌回滚到 `pending`、等下一次 status 边；账上那封信仍是"没投" |
 * | **不双派** | 单成员串行队列（§7.2）+ 锁内 `ownedOpenTask`（§7.3）+ attempt 令牌 + 成员级 inflight 标记 |
 * | **不活锁** | 停驻记号（§7.4）+ `wouldCycle`（§6.3，第二条边由本模块写）+ 回收轮 |
 *
 * ## 入口
 *
 * ```js
 * const scheduler = createScheduler(rt)
 * scheduler.kick({ teamId })                     // 图变了 / 重启对账完成：整队审一遍
 * scheduler.kickAgent(teamId, agentId, opts)     // 一个 agent/status 边
 * scheduler.dispatchTo(teamId, agentId, opts)    // 立即跑一次事务（工具层用，返回 promise）
 * scheduler.idle()                               // 等排空（诊断与测试）
 * scheduler.dispose()                            // 卸载：不再派单，**不** dispose 任何会话（§4.5）
 * ```
 *
 * `kick*` 只把事务排进待办就返回（`[DSB]` `dsh-adapter.js:1015-1107` 的单一泵 + 待办集合）。
 * 同一 `(teamId, agentId)` 在待办里只占一个位置，所以"三条 status 边 + 一次工具补派"
 * 只会产生一次事务。
 *
 * ## 事件驱动，零轮询（§7.1）
 *
 * 本模块**没有定时器**。会触发它的四个时刻：
 *
 * 1. `agent/status` 变 `idle` → `kickAgent`（宿主 `runtime-types.ts:311`，T-5 实测会发）；
 * 2. 工具调用完成（派活 / 改任务 / 重派）→ `dispatchTo` / `kick`；
 * 3. 投递失败回滚之后 → **不立刻重试**，等下一次 status 边（回滚路径上一次都不 kick）；
 * 4. 重启对账完成 → `kick({ teamId })` 一次性补派。
 *
 * 事件绑定在装配层（Task 18）做，本模块只导出函数。
 *
 * ## 派单事务（§7.3）：锁内只落盘，锁外才投递
 *
 * ```
 * ⓪ 同一成员的串行通道（§7.2）—— 整个事务都在这条通道里，两次派单绝不并行
 * ① 锁外读一次名册：团队 / 成员在不在、账本读不读得出来
 * ② 锁内：读-判-落盘 claimed + attempt+1 + 新令牌 + dispatchedBy + working（不 await 任何 IO 之外的事）
 * ③ 出锁：领这一单的 work
 * ④ 出锁：物化 → 投递 → 记账
 * ⑤ 失败：重新加锁，**按令牌**回滚（令牌不是我们的就不回滚）
 * ⑥ 成功或回收：同一次加锁里推进任务状态
 * ```
 *
 * 与 §7.3 伪代码相比**有意的差异**，每一处都写在对应函数的注释里：
 *
 * - **锁内先判 `wouldCycle` 再落盘**（§6.3）。伪代码里没有这一步，P0 的 `parentTaskId`
 *   又恒为 `null`，不在这里判就等于没有循环检测。
 * - **`dispatchedBy` 用 `byAgentId`（这次派单的发起者），不是 `team.leadId`。**
 *   硬写团队长会让每一条人建任务都变成 `Lead → 某人` 的边，下一次给任何人派活都命中
 *   自环 —— 那会让整个团队一次都派不出去。没有发起者时**不写**这条边（宁可少一条边，
 *   也不要写错一个人）。
 * - **`record-failed` 不进回滚**（L8）：宿主已接受、账没记上，回滚到 `pending` 会让
 *   下一次派单**说两遍**。
 * - **`no-claim` 不是失败**（L3）：任务照常推进，不回滚、不写 `spawnError`。
 *
 * ## 停驻记号（§7.4）：`(agentId, attemptId)` 二元组
 *
 * 一次 idle 边证明"这个成员在那一代**仍然开放**的时候就结束了一轮"。宿主的 dispose
 * 会让 `agents.get` 查不到 —— 注册表里查不到 ≠ owner 丢了。所以那一代被**停驻**：
 * 之后的 kick 不再为它做"冷恢复"，也不再给这个成员派新活。
 *
 * 记号按**代**记，不是按成员记（`[AT]` 原始实现是 `Map<agentId, attemptId>`）。单值会让
 * "同一个成员第二次、第三次闲置"互相覆盖，把新孤儿误判成停驻 ——
 * `test/scheduler.test.mjs` 有一条"成员两轮闲置"的用例专门钉这件事。
 *
 * 本模块还多记一条**兜底**：`parkedAgents`（`teamId\0agentId` → 那一眼看到的 `attemptId`）。
 * 它挡的是"同一代被两条闲置边同时看到"这种交错 —— 两条边都还没把记号写进去的时候，
 * 只有这条成员级记号能保证第二个事务不做第二次恢复。
 *
 * ## `stopping` 的裁定（P0）：**本模块只读不写**
 *
 * `stopping`（§6.1 的旁路布尔）在 `lib/**` 里至今没有写者：`newAgent` 写 `false`、
 * `materialize` 明确不写、本模块只经 `mayWake` 读它。
 *
 * **这也是一种裁定：P0 不写它。** 它的语义是"这条**会话**正在 drain、不再接新活"，而
 * P0 的会话引用只有名册上的一个 `agent.sessionId`。写 `true` 之后没有任何代码会把它清回
 * `false`，于是那个成员要么永久不可派，要么得靠"谁清"这个新问题 —— 而 P0 并没有
 * "会话 drain"这件事可标记。
 *
 * 后果（写在这里，免得后来者以为它是"已实现"）：**P0 里 `stopping` 恒 `false`，所以
 * `mayWake` 的那个分支在 P0 是死判定**（有用例把这句话钉成可执行的事实）。一个手改成
 * `true` 的成员会被本模块永远跳过，只能手工改回来 —— 这是 fail-closed 的方向（宁可不动，
 * 也不在 drain 中投单），但要有人知道怎么恢复。
 *
 * @module dsh-vyra-agent-team/scheduler
 */
import { HARD_CAP_CONCURRENT } from './bot/store.js'
import { DELIVERY_FAILURE, DELIVERY_KIND, deliver, renderDirectReply, renderDispatch } from './delivery.js'
import { newAttemptId } from './ids.js'
import { createKeyedQueue } from './keyed-queue.js'
import { materialize } from './members/materialize.js'
import { activityDetailOf, mayWake } from './members/presence.js'
import { appendEvent } from './state/events.js'
import { readTeam, teamLockKey } from './state/team.js'
import { listTeams } from './state/team.js'
import { openTasksOf, pickTask, transitionError, wouldCycle } from './tasks.js'

/**
 * 一单为什么没派出去（§7.3 各步的稳定原因码）。调用方按码分支，**不要按文案分支**。
 * @type {Readonly<Record<string, string>>}
 */
export const DISPATCH_REASON = Object.freeze({
  /** 任务已派出去（投递成立，或 L3 的 `no-claim`）。 */
  DELIVERED: 'delivered',
  /** 没有可派的活。不是失败 —— 下一次 status 边再看。 */
  IDLE: 'idle',
  /** 他手上还有一条没结束的活。Review Focus #3 的那道闸。 */
  BUSY: 'busy',
  /** 宿主层面看起来不能叫醒它（`mayWake` 答 false）。看 `wakeReason`。 */
  BLOCKED: 'blocked',
  /** 团队在磁盘上读不出来（不存在 / 坏 JSON / 版本太新）。 */
  TEAM_UNKNOWN: 'team-unknown',
  /** 名册里没有这个成员，或它已经 `removed`。 */
  AGENT_UNKNOWN: 'agent-unknown',
  /** 团队被 halt 或还停在 `staged`（§10.5：staged 时不派任何任务）。 */
  HALTED: 'halted',
  /** 派活会绕成环（§6.3）。看 `fromAgentId` / `toAgentId`。 */
  CYCLE: 'cycle',
  /** 物化失败（没建出会话）。看 `materializeReason`。 */
  MATERIALIZE_FAILED: 'materialize-failed',
  /** 投递失败，已按令牌回滚。看 `deliveryReason`。 */
  DELIVERY_FAILED: 'delivery-failed',
  /** L8：宿主已接受投递、账没记上。已交对账，**不要重投**。看 `deliveryReason`。 */
  NEEDS_VERIFICATION: 'needs-verification',
  /** 账本读不出来：整条事务一个字节都没动。 */
  LEDGER_UNAVAILABLE: 'ledger-unavailable',
  /** 内部错误（读盘失败等）。泵记一笔，继续。 */
  INTERNAL: 'internal',
  /** 调度器已 dispose：不再派单。 */
  DISPOSED: 'disposed',
})

/**
 * 任务进了 `in_progress` 之后，真 work 该怎么记（`state/db.js` 的 `work.status`）。
 * 与 `claimReady` 写下的 `running` 一致：投递之后这条 work 就是"跑着"的。
 */
const WORK_STATUS_AFTER_DELIVERY = 'running'

/** 不需要"投递层重试"的原因码：它们意味着"重试一万次也一样"，要人修（L7）。 */
const FATAL_DELIVERY_REASONS = Object.freeze([DELIVERY_FAILURE.UNSUPPORTED, DELIVERY_FAILURE.BAD_INPUT])

/** L8 写给对账的 inbox 说明行的 payload 形状。 */
const needsVerificationNote = (detail) => ({ needsVerification: true, kind: 'needs-verification', detail })

/**
 * 单成员串行队列 —— 全插件共用一条。
 *
 * 与 `state/team.js` 的 `withTeamLock`、`members/materialize.js` 的物化队列**是同一套实现、
 * 不同的 key**（`lib/keyed-queue.js`）。粒度必须是"团队 + 成员"：§7.2 的原话是"同一成员的事务
 * 永不并发"，而不同成员之间不该互相排队。
 *
 * **模块级而不是每个调度器一个**：真正的互斥是"同一条会话上不能有两个投递者"（L2），
 * 而这条约束与"谁建了这个调度器对象"无关 —— 两个调度器实例同时对同一个成员派单，也必须串行。
 */
const memberQueue = createKeyedQueue()

/**
 * 串行通道的 key：先按根目录分开。
 *
 * 理由同 `teamLockKey` —— 两个临时目录下的同名团队（同一个 `t_00000001`）不能互相串行，
 * 更不能因为共用通道而把"队尾"算错。
 *
 * @param {string} dataRoot - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @param {string} agentId - 成员 id。
 * @returns {string} 队列 key。
 */
export function memberQueueKey(dataRoot, teamId, agentId) {
  return `${dataRoot}\u0000${teamId}\u0000${agentId}`
}

/**
 * 停驻记号的 key：`(团队, Bot, 任务, 令牌)` 四元组。
 *
 * ## 为什么要 `taskId`（M3，评审 H-1/H-2）
 *
 * 旧模型"一个成员同时只有一条活"，三元组 `(teamId, agentId, attemptId)` 够用。
 * 并发之后**同一个 Bot 同时有多条任务**：
 *
 * ```
 * 任务 A 的 attempt 空闲过 → 记下 (t_1, b_1, att_A) 停驻
 * 任务 B 的冻结判活查 (t_1, b_1, att_B) → 不命中 → 正常派  ✅（有 taskId 时）
 *                                    ↑
 *              没有 taskId 时两代共用 (t_1, b_1)，B 会被 A 的记号误挡 → 永远不派，且无报错
 * ```
 *
 * ## 为什么还要 `attemptId`
 *
 * 同一条任务重新派过（换代）之后，旧那一代的停驻结论不再适用于新一代。
 *
 * @param {string} teamId
 * @param {string} botId
 * @param {string} taskId
 * @param {string} attemptId
 * @returns {string}
 */
export function parkedKey(teamId, botId, taskId, attemptId) {
  return `${teamId}\u0000${botId}\u0000${taskId}\u0000${attemptId}`
}

/**
 * 成员的串行通道 key：`(团队, 成员)`。
 *
 * 它**不是**停驻记号（那是上面的四元组 `parkedKey`）。这里只用来让"同一成员的派单事务"
 * 串起来，两个维度就够。
 *
 * @param {string} teamId
 * @param {string} agentId
 * @returns {string}
 */
const agentKey = (teamId, agentId) => `${teamId}\u0000${agentId}`

/**
 * `withTeamLock` 与串行通道的 key 必须不同，否则 `mutateTeam` 会在这条异步链上被判成重入
 * （`lib/keyed-queue.js` 的 `lock-reentered`）。这里把它写成一条可执行的断言入口，供
 * 装配层/测试核对 —— 两边的 key 都由同一份路径与 id 拼出来，撞名只可能来自一次手改。
 *
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @param {string} agentId - 成员 id。
 * @returns {boolean} 两个 key 是否互不相同。
 */
export function keysDoNotCollide(root, teamId, agentId) {
  return teamLockKey(root, teamId) !== memberQueueKey(root, teamId, agentId)
}

// ---------------------------------------------------------------------------
// rt
// ---------------------------------------------------------------------------

/**
 * 调度器要用到的安装面（Task 18 装配的依据；`docs/…/task-14-report.md` 有逐条要求）。
 *
 * @typedef {object} SchedulerRuntime
 * @property {string} [root] 数据根目录（`$DSH_HOME/agent-team`）。串行通道的 key 与事件账本都用它。
 * @property {() => Promise<string>|string} [dataRoot] `root` 的异步版本（二选一，优先 `root`）。
 * @property {() => Promise<object>|object} db `state/db.js` 的 `openDb` 结果（或一个返回它的函数）。
 * @property {(teamId: string) => Promise<object>} readTeam 名册读（`team-not-found` 时抛）。
 * @property {(teamId: string, fn: (team: object) => unknown) => Promise<unknown>} mutateTeam
 *   **唯一的写入口**（`withTeamLock` + 读 + 改 + 写）。
 * @property {(teamId: string, team: object) => Promise<void>} [writeTeam] 诊断用；调度器不拿它落盘。
 * @property {object} [agents] 宿主 `ctx.agents`（活体注册表；`mayWake` 的输入）。
 * @property {object} [sessions] 投递层用它做保久屏障（`flush`）。
 * @property {(teamId: string) => string} [workspacePathOf] 团队工作区（物化的 `meta.cwd`）。
 * @property {string} [cwd] 兜底的工作区路径（`workspacePathOf` 缺失时给物化用）。
 * @property {(message: string) => void} [warn] 告警落点。缺省不打印（泵不刷屏）。
 * @property {() => number} [now] 时钟（测试接缝）。
 * @property {(input: object) => string} [renderText] 派活消息的渲染器（默认 `delivery.renderDispatch`）。
 * @property {(rt: object, teamId: string, agentId: string) => Promise<object>} [__materialize]
 *   物化的接缝（测试注入；默认是 `members/materialize.js` 的 `materialize`）。
 * @property {(rt: object, request: object) => Promise<object>} [__deliver] 投递的接缝（测试注入；
 *   默认是 `delivery.js` 的 `deliver`）。
 */

/**
 * 读团队（不抛：失败归成 `null` + 一个原因码）。
 * @param {SchedulerRuntime} rt
 * @param {string} teamId
 * @returns {Promise<{ team: object | null, reason: string | null }>}
 */
async function safeReadTeam(rt, teamId) {
  try {
    return { team: await rt.readTeam(teamId), reason: null }
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'read-failed'
    return { team: null, reason: `${DISPATCH_REASON.TEAM_UNKNOWN}:${code}` }
  }
}

/** 名册里的记录是不是一个成员（对象、不是数组、有 id）。 */
function isAgentRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && typeof value.id === 'string'
}

/** 普通对象（`typeof null === 'object'` 这个坑在这里躲开）。 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 记一条运行日志（`rt.log` 缺失时静默）。
 *
 * 为什么统一走这个薄封装：调度器里打点的地方多，每处都写 `rt.log?.log?.(...)` 会让
 * 关键逻辑被日志噪音淹没；而 `rt.log` 是可选接缝（老装配没有它）。
 *
 * @param {object} rt
 * @param {'error'|'warn'|'info'|'debug'} level
 * @param {string} event
 * @param {object} [context]
 */
function logAt(rt, level, event, context) {
  try {
    if (rt?.log && typeof rt.log.log === 'function') rt.log.log(level, event, context)
  } catch {
    // 日志失败不影响派单。
  }
}

/** 一个非空字符串（派活人 / 令牌这类"有值才算数"的字段）。 */
const filled = (value) => typeof value === 'string' && value !== ''

/** 状态下一次要写的 `updatedAt`。 */
function nowOf(rt) {
  const value = typeof rt.now === 'function' ? rt.now() : Date.now()
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.now()
}

/** 一条"这一单没派出去"的结果。 */
function result(reason, extra = {}) {
  return { ok: reason === DISPATCH_REASON.DELIVERED, reason, ...extra }
}

// ---------------------------------------------------------------------------
// 派单事务的每一段
// ---------------------------------------------------------------------------

/**
 * 锁内那一步：**读-判-落盘 claimed**。不 await 任何投递/物化（§7.3 的硬要求）。
 *
 * 判的顺序就是规格 §7.3 第 ② 步的顺序，一步都不减：
 *
 * 1. 团队在不在、是否 halted / staged；
 * 2. 成员在不在、是不是 `removed`；
 * 3. **`mayWake`** —— 唯一判定入口（`activityDetailOf` 取事实，`mayWake` 判能否叫醒）。
 *    注意它**不是**并发闸门（Task 11 的交接），第 4 第 5 步才是；
 * 4. **`ownedOpenTask`** —— 已有的活优先（Review Focus #3）：
 *    - 那一代被本进程**停驻**过 → `busy`，什么都不做；
 *    - 没停驻过 → 是本进程从未观察到的**孤儿**，做一次冷恢复：把它当成这次要派的任务；
 * 5. **`pickTask`** —— 指名的先给、无主的第一个；
 * 6. **`wouldCycle`** —— 派出去会绕成环就拒绝（§6.3）。
 *
 * 落盘一次 `mutateTeam`：任务进 `claimed`、`attempt += 1`、换新令牌、写 `dispatchedBy`，
 * 成员进 `working`。`dispatchedBy` 是**唯一**的写入点（`wouldCycle` 的第二条边靠它）。
 *
 * @param {SchedulerRuntime} rt
 * @param {string} teamId
 * @param {string} agentId
 * @param {(teamId: string, agentId: string, taskId: string, attemptId: string) => boolean} isParked
 *   这一代有没有被停驻过（二元组记号或成员级兜底，见模块注释）。
 * @param {string | null} byAgentId 这一单是谁派的（见 {@link __dispatchTo}）。
 * @returns {Promise<object>} 见 {@link DISPATCH_REASON}；成功时是"票据"。
 */
async function claimTicket(rt, teamId, agentId, isParked, byAgentId) {
  if (typeof rt.mutateTeam !== 'function') {
    return result(DISPATCH_REASON.INTERNAL, { error: new Error('rt.mutateTeam 缺失：调度器没有唯一的落盘入口') })
  }

  /** 名册锁内判死的"会话没了"任务：它的 work 要在锁外结算（回调是同步的）。 */
  /**
   * 锁内判死的"会话没了"任务：它们的 work 要在**锁外**结算（回调是同步的，不能 await 账本）。
   * P2 之后可能一次判死多条（并发放开），所以是数组。
   * @type {Array<{ workId: string, message: string }>}
   */
  const ghostWorks = []
  const ticket = await rt.mutateTeam(teamId, (team) => {
    if (team?.halted === true || team?.phase === 'halted' || team?.phase === 'staged') {
      return result(DISPATCH_REASON.HALTED)
    }
    const cur = team?.agents?.[agentId]
    if (!isAgentRecord(cur) || cur.status === 'removed') return result(DISPATCH_REASON.AGENT_UNKNOWN)

    /**
     * ★ P2 / 规格 §12.1：**只有用户能修的错误**之后，这个成员不再接新活。
     *
     * 否则 `blocked` 就只是一个没人读的标记：任务照样被派进去、再失败一次、
     * 再烧一次额度，用户看到的是"Bot 一直不回话"而不是"去设置里填 key"。
     *
     * 为什么是 `BLOCKED` 而不是 `AGENT_UNKNOWN`：成员还在名册里，它只是暂时不能干活。
     * 面板要能把它画成"待修"，而不是"离队"。
     */
    if (isRecord(cur.blocked)) {
      return result(DISPATCH_REASON.BLOCKED, {
        wakeReason: 'blocked',
        blocked: cur.blocked,
        detail: `这个成员被标记为「待用户处理」：${String(cur.blocked.reason ?? '')}`,
      })
    }

    // ③ `mayWake`：唯一闸门。`stopping === true` 也在这里被拦下。
    //
    // 只有 `sessionId === null`（"还没建会话"）才走"物化之后再说"：物化会把会话 id 写回
    // 名册。其余情况（有会话、或者是**不合法的**会话 id）一律问 `mayWake` ——
    // `bad-session-id` / `no-service` 这两档必须在有数据的时候照样拦得住。
    const detail = cur.sessionId === null || cur.sessionId === undefined
      ? { activity: 'unknown', reason: 'absent' }
      : activityDetailOf(rt.agents, cur.sessionId)
    /**
     * ★ P2 / M1b：**前台会话在跑，不等于这个 Bot 不能再接活**。
     *
     * `mayWake` 查的是成员的**前台会话**（`cur.sessionId`）。那个判据在"一个成员只有一条
     * 会话"的时代是对的：会话在跑 = 它正忙着一轮。
     *
     * 但 P2 之后，`kind: 'task'` 的活**各开一条自己的会话**（`openSessionFor` 的
     * `spawnTaskSession`），与前台会话互不阻塞。于是：
     *
     * - 用户在跟 Bot 闲聊（前台会话 `running`）时，派一条任务 → 应当放行（不同会话）；
     * - 派一条**主对话**（`kind: 'chat'`，复用前台会话）→ 必须挡住（同一条会话不能塞两轮）。
     *
     * 所以这里把 `working` 那一档交给一个**更宽的判据**：只有"这条活会用前台会话"才挡。
     * 其余七档（`no-service` / `query-failed` / `unknown-status` / `bad-session-id` …）
     * 原样交给 `mayWake`，一个字都不放宽 —— 那些是"问不出来"，与"正在跑"是两件事。
     *
     * 判"这条活会不会用前台会话"用的是**这个装配有没有独立任务会话的能力**：
     * 有 `rt.spawnTaskSession`（或注入了 `__spawnSession`）→ 真任务会新开会话；
     * 没有 → 所有活都退回前台会话（老装配语义，与改造前一致）。
     */
    // ★ 这里**只挡"确定不能派"的档**。`working` 那一档留到挑完任务再判（见 ④ 之后）：
    //   闸门跑在挑任务之前，那时还不知道这一单是 chat（会用前台会话）还是 task
    //   （会新开会话）。提前放宽会让 chat 单子在"前台正在跑"时被放进来，
    //   两条消息挤进同一个 Agent 的 inbox —— 真机复现的后果是宿主 turn 崩溃
    //   （`message.source` 为 undefined），而不是一条温和的错误。
    if (!mayWake(cur, detail) && detail?.reason !== 'working') {
      return result(DISPATCH_REASON.BLOCKED, { wakeReason: detail.reason })
    }
    /** 前台会话正在跑（`working`）：挑完任务之后再决定放不放。 */
    const frontBusy = detail?.reason === 'working'

    // ④ 并发闸门（P2 / M1）：名额按 **Bot** 算，不再是"手上有一条就 busy"。
    //
    //    历史：这里原来是 `ownedOpenTask`（单条闸）。它在"一个成员同时只跑一轮"的时代是对的，
    //    但它让"一个 Bot 并行 3 条任务"永远不可能 —— 第 2 条一进来就被判 `BUSY`，即使
    //    Bot 配了 `maxConcurrentTasks: 4`。
    //
    //    现在拆成两步，**冷恢复优先**：
    //      a. 名下有 `claimed` + 本进程没见过的那一代 → 先恢复它（§7.4），这条不计入"新派"；
    //      b. 否则数名额：`openTasksOf` 的长度 vs `maxConcurrentTasks`。
    //
    //    "孤儿"**只可能是 `claimed`**：`claimed` 是"我们决定给它了、但还没确认投出去"那一刻。
    //    `in_progress` 意味着投递已经成立、活正在跑 —— 它本来就该占着一个名额，而不是被
    //    "恢复"成新的一代（那会给同一条活反复开新代数，还会再投一遍）。
    //
    //    判定"没被观察过"用的是**令牌**：本进程派过的每一代都会在 `park` 里留一笔（成功、
    //    失败回滚、恢复失败都写），所以"这一代没有记号"正是"本进程从没见过它"。
    //
    //    ⚠️ `parkedKey` 是四元组 `(teamId, botId, taskId, attemptId)`（`parkedKey` 的签名）。
    //       少传 `taskId` 会永远命不中，每条 `claimed` 都被判成孤儿 → 每次 kick 重复投递。
    const active = openTasksOf(team, agentId)
    // `session-gone` 的处置要在锁外结算 work：收集进锁外那个 `ghostWorks`（回调同步，不能 await）。
    let recovery = null
    let task

    // a. 逐条检查"会话没了"的 in_progress —— 它永远不会再有结果，必须判失败释放名额。
    //
    //    为什么必须判：`in_progress` 的语义是"这条活正在某个会话里跑"。会话没了（进程重启 /
    //    被 dispose / 宿主重建），这条活就**永远不会再有结果**，而它仍占着名额：之后用户的
    //    每句话都只能排队（真机复现：迁移过来的团队里 Lead 的会话是一个不存在的 `session-1`）。
    //
    //    判据只用 `absent`（宿主明确说这条会话不在）。`query-failed` / `unknown-status`
    //    是"问不出来"，那时候**不能**判死 —— 它很可能正跑着。
    const alive = []
    for (const item of active) {
      const missing = item.status === 'in_progress'
        && filled(item.sessionId)
        && activityDetailOf(rt.agents, item.sessionId).reason === 'absent'
      if (!missing) {
        alive.push(item)
        continue
      }
      const at = nowOf(rt)
      const failure = {
        code: 'session-gone',
        message: `任务 ${item.id} 的会话 ${item.sessionId} 已经不在了：这一单没有结果，已标记失败以释放名额。`,
        at,
      }
      item.status = 'failed'
      item.failure = failure
      item.attemptId = null
      item.updatedAt = at
      const ghostWorkId = isRecord(item.outgoing) && typeof item.outgoing.workId === 'string' ? item.outgoing.workId : null
      if (ghostWorkId !== null) ghostWorks.push({ workId: ghostWorkId, message: failure.message })
      logAt(rt, 'warn', 'dispatch.session-gone', {
        team: teamId, agent: agentId, task: item.id, session: item.sessionId, work: ghostWorkId,
      })
    }

    // b. 冷恢复：`claimed` 且本进程没见过那一代 → 先把它重新派出去（不算新名额）。
    const orphan = alive.find((item) => item.status === 'claimed'
      && filled(item.attemptId)
      && !isParked(teamId, agentId, item.id, item.attemptId))
    if (orphan !== undefined) {
      task = orphan
      recovery = {
        status: orphan.status,
        assignee: orphan.assignee,
        attempt: orphan.attempt,
        attemptId: orphan.attemptId,
        result: orphan.result ?? null,
      }
    } else {
      // c. 名额：`active` 里那些**真的占着名额**的（`claimed` / `in_progress`）。
      //    上一步判失败的已经从 `alive` 里剔掉了，所以这里数 `alive`。
      const limit = concurrencyLimitOf(rt, teamId, agentId)
      if (alive.length >= limit) {
        return result(DISPATCH_REASON.BUSY, {
          blockedBy: 'concurrency-limit',
          active: alive.length,
          limit,
          taskId: alive[0]?.id ?? null,
        })
      }
      task = pickTask(team, agentId, { skipWithoutWork: true })
      if (task === null) {
        // 名额还有，但没有可挑的任务：如果刚才判死了会话，如实报出来。
        if (ghostWorks.length > 0) {
          return result(DISPATCH_REASON.IDLE, { failedSessionGone: true, taskId: null })
        }
        return result(DISPATCH_REASON.IDLE)
      }
    }

    /**
     * ★ ④′ 前台会话正在跑时，**只放行确定会新开会话的单子**（P2 / M1b）。
     *
     * 到了这一步已经挑出了 `task`，可以按真实种类判断：
     *
     * | 情形 | 判 |
     * |---|---|
     * | `task.kind === 'chat'`（复用前台会话） | **挡住** —— 同一条会话不能塞两轮 |
     * | `task.kind === 'task'` 且装配能开独立会话 | 放行 |
     * | `task.kind === 'task'` 但装配开不了（老装配） | **挡住** —— 它最终也会落回前台会话 |
     * | 冷恢复（`recovery !== null`，已有会话） | 放行 —— 用的是那条任务会话 |
     *
     * 提前在闸门处放宽（不挑任务就看装配能力）会让 chat 单子混进来：两条消息挤进同一个
     * Agent 的 inbox，宿主 turn 里 `message.source` 变成 undefined，整轮崩掉。
     * 那不是一个能恢复的错误 —— 真机实测这就是"Bot 突然不回话"。
     */
    if (frontBusy === true) {
      const isChat = task.kind === 'chat'
      const hasOwnSession = filled(task.sessionId)
      const canSpawn = typeof rt?.spawnTaskSession === 'function'
      // 会用前台会话的三种情形：主对话、已有独立会话要复用（不算）、老装配没有独立会话能力。
      const usesForeground = recovery === null && !hasOwnSession && (isChat || !canSpawn)
      if (usesForeground) {
        return result(DISPATCH_REASON.BLOCKED, { wakeReason: 'working', taskId: task.id })
      }
    }

    // ⑤ 没有真 work 的任务**不派**：派出去投什么？账上没有信，投递层只会回 `no-claim`，
    //    而 `no-claim` 在 L3 里是"已投递"—— 那会让一条空任务被标成 `in_progress`，等于
    //    说它开始了。这里在**落盘之前**就退出：任务留在 `pending`，一个字节都不改。
    //    人建的任务由工具层在有 work 之后再来 kick（Task 19/20 的契约）。
    if (!taskHasWork(task)) {
      logAt(rt, 'info', 'dispatch.no-work', { team: teamId, agent: agentId, task: task.id })
      return result(DISPATCH_REASON.IDLE, { taskId: task.id, blockedBy: 'no-work' })
    }

    // ⑥ `wouldCycle`：上游派活人取自 `byAgentId`（这次派单的发起者），没有就用任务
    //    已有的 `dispatchedBy`（人建的任务两者都没有 → 没边 → 不成环）。
    const existingFrom = filled(task.dispatchedBy) ? task.dispatchedBy : null
    const fromAgentId = filled(byAgentId) ? byAgentId : existingFrom
    if (fromAgentId !== null && cycleAfterAddingEdge(team, task, fromAgentId, agentId)) {
      // 不改任务：拒绝就只是拒绝。也不写 `spawnError` —— 成环不是故障，改数据或换人即可。
      return result(DISPATCH_REASON.CYCLE, { taskId: task.id, fromAgentId, toAgentId: agentId })
    }

    // —— 落盘 ——
    const attempt = (typeof task.attempt === 'number' ? task.attempt : 0) + 1
    const attemptId = newAttemptId()
    const at = nowOf(rt)
    task.status = 'claimed'
    task.assignee = agentId
    task.attempt = attempt
    task.attemptId = attemptId
    // ★ `dispatchedBy`：派活人。**没有上游就不写边**（保持原值，人建任务是 `null`）。
    // 硬写成团队长会让每条人建任务都变成 `Lead → 某人`，下一次给任何人派活都命中自环。
    task.dispatchedBy = fromAgentId
    task.updatedAt = at
    team.agents[agentId] = { ...cur, status: 'working' }

    return {
      ok: true,
      taskId: task.id,
      workId: taskHasWork(task) ? task.outgoing.workId : null,
      attempt,
      attemptId,
      recovery,
      subject: typeof task.subject === 'string' ? task.subject : '',
      description: typeof task.description === 'string' ? task.description : '',
      kind: task.kind === 'chat' ? 'chat' : 'task',
      // 冷恢复时任务本来就有一条会话：复用那条，不另开（见 `openSessionFor`）。
      sessionId: filled(task.sessionId) ? task.sessionId : null,
      fromAgentId,
    }
  })

  // 锁外结算那些"会话没了"的 work（锁内不能 await 账本）。P2 之后可能一次有多条。
  if (ghostWorks.length > 0) {
    let db = null
    try {
      db = await ledgerOf(rt)
    } catch {
      db = null
    }
    for (const ghost of ghostWorks) {
      try {
        if (db !== null && typeof db.settleWork === 'function') {
          const current = typeof db.getWork === 'function' ? await db.getWork(ghost.workId) : null
          const settled = current === null
            || (current.status !== 'done' && current.status !== 'failed' && current.status !== 'stopped')
          if (settled) await db.settleWork(ghost.workId, { status: 'failed', summary: ghost.message })
        }
      } catch {
        // 收不掉就交给对账；名册已经是 failed，面板看得到。
      }
    }
    if (typeof rt.warn === 'function') {
      for (const ghost of ghostWorks) rt.warn(`agent-team: ${ghost.message}`)
    }
  }
  return ticket
}

/**
 * 这一单有没有真 work（账本上"有信可投"的对象）。
 *
 * 名册上的任务分两类：**有对应 work 的**（工具层派活时建的那条）和**没有的**（人建的、
 * 或 work 已经结算掉的）。后者不该白白消耗一次派单 —— 没有信可投时**在落盘之前就返回**，
 * 任务留在 `pending`，一个字节都不改（见 {@link taskHasWork}）。
 *
 * @param {object | null} task
 * @returns {boolean}
 */
function taskHasWork(task) {
  return task?.outgoing !== null && typeof task?.outgoing === 'object' && filled(task.outgoing.workId)
}

/**
 * 出锁之后、投递之前：确认**这一单的** work 现在可派，并把它领到手（`running`）。
 *
 * ## 为什么不能照搬 `claimReady()` 的"挑一条可派的"
 *
 * `claimReady()` 按"该先派谁"排序，从**整个团队**的可派池里挑一条，目标未必是这次派单
 * 的成员。上一版照搬它、再用 `excludeAgentIds` 纠偏，结果是：这一单的目标被一并排除，
 * 领到的是别人的 work —— 同名团队里两个成员交替互抢。
 *
 * 派单事务已经知道"这一单是哪条 work"（`task.outgoing.workId`）。所以正确做法是：
 * **先问账本"这一条现在可派吗"**（{@link ledgerProbe}），可派再用 `claimReady` 真正
 * 领它 —— 而 `claimReady` 在同一时刻一定会返回**这一条**：可派池按
 * `priority ASC, created_at ASC, id ASC` 排序，这一条是当场唯一"目标名下没有别的
 * `running` work、且有未投递的信"的那条时，它就是第一条。
 *
 * 领到一条**不是**这一单的 work 时（并发进来的另一轮先领走了别的），把它原样退回
 * `queued` 再重试一次 —— 退回不是丢弃，它仍然在池子里等自己的那一轮。
 *
 * ## 三道闸（与 `claimReady` 里的判定逐条对应）
 *
 * 1. `work.status === 'queued'`；
 * 2. `pendingInbox(work.id)` 非空（有未投递的信可投）；
 * 3. 目标名下没有另一条 `running` 的 work —— 这一条由 `claimReady` 在写事务里保证。
 *
 * 领不到**不是失败**：返回 `null`，由调用方按"没有可投的信"处理（回滚到 `pending`，
 * 等下一次 status 边）。账本读不出来时整条事务不动：这一单可能已经派出去了，回滚就是猜。
 *
 * @returns {Promise<{ ok: true, work: object | null } | { ok: false, reason: string }>}
 */
async function claimWork(rt, db, ticket) {
  const workId = ticket.workId
  if (!filled(workId)) return { ok: true, work: null }
  if (typeof db?.getWork !== 'function' || typeof db?.claimReady !== 'function') {
    return { ok: true, work: null }
  }
  try {
    // `excludeAgentIds` 是**排除其他成员**：领到的 work 不是这一单的，就把它的目标排掉再问
    // 一次。**不能**用"退回队列再重领"来实现这件事：`yieldWork` 只改 `status`、刻意不动
    // `updated_at`（那是有意的，见 `state/db.js` 的注释），所以退回的那条在排序里位置不变，
    // 下一轮照样被先领到 —— 原地打转，直到把整个池子都退回一遍。
    const excluded = new Set()
    const rounds = CLAIM_ATTEMPTS
    for (let attempt = 0; attempt < rounds; attempt += 1) {
      // —— 冷恢复：上一次派单把这条 work 留在 `running`、任务却没人管了。
      //    `claimReady` 只认 `queued`，所以先把它退回队列，恢复才真的能再投一次。
      //    只看**这一条**：别人的 work 一概不碰。
      const before = await db.getWork(workId)
      if (before !== null && before.status === 'running' && ticket.recovery !== null && typeof db.yieldWork === 'function') {
        await db.yieldWork(workId, 'queued')
      }
      const probe = await ledgerProbe(db, workId)
      if (!probe.claimable) break
      /**
       * ★ `limitOf`：把这个 Bot 的并发数交给账本（P2 / M1）。
       *
       * 账本自己不知道 Bot 配置（`maxConcurrentTasks` 在 `bots/<botId>.json`，另一套存储），
       * 所以由调用方传。不传 → 账本按 1 处理（改造前的契约）。
       *
       * 这里必须传：调度器刚在 `claimTicket` 里按名额放行了这一单，账本如果还按"1 条"
       * 拦，它会返回 `null` → `claimWork` 判 `no-work` → 派单回滚成 `pending` →
       * 第 2 条**永远派不出去**，日志里只有一行 `dispatch.no-work`。
       */
      const claimed = await db.claimReady({
        teamId: ticket.teamId,
        excludeAgentIds: [...excluded],
        limitOf: (agentId) => concurrencyLimitOf(rt, ticket.teamId, agentId),
      })
      if (claimed === null) break
      if (claimed.id === workId) return { ok: true, work: claimed }
      // 领到了别的成员的 work：退回队列，并把它的目标排进排除表再问一次。
      if (typeof db.yieldWork === 'function') await db.yieldWork(claimed.id, 'queued')
      if (excluded.has(claimed.to)) break
      excluded.add(claimed.to)
    }
    // —— 兜底：这一条是不是已经在 `running`（上一次派单成功但任务没落盘）。
    const work = await db.getWork(workId)
    if (work !== null && work.status === 'running') return { ok: true, work }
    return { ok: true, work: null }
  } catch (error) {
    return { ok: false, reason: String(error?.message ?? error) }
  }
}

/**
 * `claimReady` 的"领错就退、再领一次"最多跑几轮。
 *
 * 领错一次 = 池子里先有一条别人的 work。最坏情况下它前面排着**整个团队**的可派 work，
 * 所以轮数要与池子的规模同阶，而不是一个小常数：`CLAIM_ATTEMPTS` 太小会让"这一单明明
 * 可派、却因为排在别人后面而领不到"，症状是任务反复回 `pending`（看起来像没有活）。
 *
 * 每轮至少退掉一条、池子单调变小，所以这个循环必然终止（最多 `池子大小` 轮）。
 */
const CLAIM_ATTEMPTS = 8

/**
 * 账本上"这一条 work 现在能不能领"的两项检查（第三项由 `claimReady` 的写事务保证）。
 *
 * @param {object} db 账本
 * @param {string} workId work id
 * @returns {Promise<{ claimable: boolean, work: object | null }>}
 */
async function ledgerProbe(db, workId) {
  const work = await db.getWork(workId)
  if (work === null || work.status !== 'queued') return { claimable: false, work }
  const pending = typeof db.pendingInbox === 'function' ? await db.pendingInbox(workId) : []
  return { claimable: pending.length > 0, work }
}

/**
 * 派活消息的正文。
 *
 * ## 正文**必须**自带这一代的 `taskId` 与 `attemptId`（Task 25 的真机发现）
 *
 * 成员收尾走 `team_update({ task_id, attempt_id })`，而工具的校验是"令牌必须与名册上那一代
 * 逐字相等，否则 stale"。第一版的正文只给了 `#w_<work>`，**没有** `k_<task>`、**没有**
 * `att_<token>` —— 于是成员永远拿不出合法令牌，`A-1` 的真实闭环不可达。
 *
 * 所以这里**无条件**在正文末尾追加两行：
 *
 * ```
 * 任务：k_1234abcd
 * 令牌：att_1234abcd
 * ```
 *
 * ### 令牌只能来自 `ticket`
 *
 * `attemptId` 由 `claimTicket` 在**锁内**签发、写进 `task.attemptId`，随后落盘。派活正文里
 * 必须是**那一枚**：如果在投递前"现读一次名册"，读到的是"此刻磁盘上的值"——那可能是**下一代**
 * （并发重派 / 接管已经写完），于是成员拿着新一代的令牌去收尾**旧的那一单**，
 * `stale` 保护就整个失效了。所以这个函数只认调用方传进来的 `attemptId`，不读名册。
 *
 * ### 两条分支都要带
 *
 * 有 work 时走 `renderDispatch`（规格 §9.2 的回执文案）；没有 work 时走纯文本兜底。**两条
 * 都要**带这两行 —— 成员收尾与"有没有 work"无关。渲染器抛错时的最后兜底也一样。
 *
 * @param {SchedulerRuntime} rt
 * @param {object} input
 * @param {string} input.taskId 本单的任务 id（`ticket.taskId`）
 * @param {string} input.attemptId 本单的令牌（`ticket.attemptId`，**锁内签发的那一枚**）
 * @param {string} [input.subject]
 * @param {string} [input.description]
 * @param {string | null} [input.workRef] 有 work 时是 `#w_…`；没有时 `null`
 * @param {string} input.fromName
 * @param {string} input.toName
 * @param {'task'|'chat'} [input.kind] `chat` = 用户在群里直接对这个 Bot 说的话（不是派活）
 * @returns {string}
 */
function taskText(rt, { taskId, attemptId, subject, description, workRef, fromName, toName, kind = 'task' }) {
  const goal = [subject, description].filter((part) => typeof part === 'string' && part !== '').join('\n\n')
    || `任务 ${taskId}`
  // 收尾所需的**两样事实**：它们是消息的一部分，不是"模型可以自己推"的东西。
  //
  // ★ 2026-12-10 真机：只写「令牌：att_xxx」时，模型**不会**把它填进 `attempt_id`。
  //   会话日志里一个弱模型连发三次 `{"status":"in_progress","task_id":"k_..."}` ——
  //   令牌字段整个没有，于是 stale 报错、原样重发、熔断。中文"令牌"与参数名
  //   `attempt_id` 之间那一步对应关系，对模型不是自动的。
  //
  //   所以这里把**参数名与一行可直接照抄的调用**一起写进去。多几行字换掉一整类
  //   "任务永远收不了尾"，值得。
  const ticketLines = [
    `任务：${taskId}`,
    `令牌：${attemptId}`,
    `收尾时调用 team_update，把上面两个值原样放进参数：`
      + `{"task_id":"${taskId}","attempt_id":"${attemptId}","status":"completed","summary":"一句话结论"}`,
  ].join('\n')
  const isChat = kind === 'chat'
  const custom = typeof rt.renderText === 'function' && !isChat ? rt.renderText : null
  let body
  try {
    // ★ 主对话（`kind: 'chat'`）不是派活：用户期待一条**回答**。用专门的文案，
    //   否则模型会按"派活回执"去理解，回答只留在自己的会话里，用户永远看不到。
    body = isChat
      ? renderDirectReply({ fromName, goal })
      : (custom ?? renderDispatch)({ fromName, toName, ...(workRef === null ? {} : { workRef }), goal })
  } catch (error) {
    // 渲染器不认这个输入（名字为空之类）：回退成一句朴素的话，**不**让整单因为文案炸掉。
    const why = String(error?.message ?? error)
    if (typeof rt.warn === 'function') rt.warn(`agent-team: 派活消息渲染失败（${why}），退化成纯文本`)
    body = `来自「${fromName}」的任务 ${workRef ?? taskId}：${goal}\n不要等待或轮询。`
  }
  return `${body}\n\n${ticketLines}`
}

/**
 * 投递失败之后把那条 work **退回可领**（`running → queued`），让下一次 status 边能再走
 * 一遍 `claimReady`。
 *
 * 为什么必须有这一步：`claimReady` 的候选只认 `status = 'queued'`。不退回的话，一次投递
 * 失败就把这条 work 永久留在 `running`，调度器再也领不到它 —— 任务在名册上回到 `pending`，
 * 却永远投不出去。这是"静默丢活"，用例 `投递失败 → 按 attempt 令牌回滚` 钉住它。
 *
 * 退回失败只记一笔告警，不改变派单结果（回滚已经发生了，账本那一侧交给对账）。
 */
async function requeueWork(rt, db, work) {
  if (work === null || typeof db?.yieldWork !== 'function') return
  if (work.status !== 'running') return
  try {
    await db.yieldWork(work.id, 'queued')
  } catch (error) {
    if (typeof rt.warn === 'function') {
      rt.warn(`agent-team: work ${work.id} 退回 queued 失败（对账会看见它卡在 running）：${String(error?.message ?? error)}`)
    }
  }
}

/**
 * 把"这一代"记下来（§7.4）。
 *
 * ## M3：只剩一个记号（原有两个）
 *
 * 旧实现写了两个：
 *
 * | 记号 | 旧用途 | 现在 |
 * |---|---|---|
 * | `(team, agent, attemptId)` | 正式记号 | 改成四元组 `(team, bot, task, attemptId)` |
 * | `(team, agent) → attemptId` | 成员级兜底，挡"两条闲置边同时看到同一代" | **删除** |
 *
 * 为什么删成员级兜底：它挡的那个交错是"同一个成员同时只能有一条活"时代的产物。
 * 并发之后**同一成员本来就该有多条活**，这个二值兜底会把任务 B 误判成"已被 A 记过"
 * —— 正是 M3 要修的 bug。真正的隔离已经由四元组里的 `taskId` 提供。
 *
 * 记号**只增不减**（sticky）：清一个记号就等于让那一代重新变成"没被观察过的孤儿"，
 * 下一次 kick 会再恢复它一次 —— 那是活锁。
 *
 * @param {{ parked: Map }} store
 * @param {string} teamId
 * @param {string} botId
 * @param {string} taskId
 * @param {string} attemptId
 */
function park(store, teamId, botId, taskId, attemptId) {
  if (!filled(attemptId)) return
  store.parked.set(parkedKey(teamId, botId, taskId, attemptId), true)
}

/**
 * 按令牌回滚（§7.3 第 ⑤ 步）。**令牌不是我们的就不回滚** —— 别人抢先改了（重派/接管），
 * 他的意图胜过我们这次失败的派单。
 *
 * 三种形状：
 *
 * | 情形 | 回滚成 |
 * |---|---|
 * | 普通派单失败 | `pending`、`attempt - 1`、令牌清空、`dispatchedBy` 留着 |
 * | 恢复派单失败 | 回到**被恢复之前**的那一代与状态（不回 `pending`，否则每一轮闲置都白耗一代） |
 * | 令牌对不上 | 什么都不改 |
 *
 * 回滚之后这一代**必然停驻**（这次失败就是"闲置边"的证据）：同一次加锁里把记号写进去，
 * 所以"失败 → 再 kick → 又失败 → …"不会无限消耗新代数。
 *
 * @returns {Promise<{ rolledBack: boolean }>}
 */
async function rollbackByToken(rt, store, { teamId, agentId, ticket, message }) {
  return rt.mutateTeam(teamId, (team) => {
    const task = team?.tasks?.[ticket.taskId]
    if (task === undefined || task === null || task.attemptId !== ticket.attemptId) {
      return { rolledBack: false }
    }
    if (ticket.recovery !== null) {
      task.status = ticket.recovery.status
      task.assignee = ticket.recovery.assignee
      task.attempt = ticket.recovery.attempt
      task.attemptId = ticket.recovery.attemptId
      task.result = ticket.recovery.result
      park(store, teamId, agentId, ticket.taskId, ticket.recovery.attemptId)
    } else {
      // 同一次加锁里把记号写到**我们刚发的那一枚令牌**上：普通失败之后这一代也停驻了
      // （它没被结算过），下一轮 idle 边不会再去"恢复"它。
      park(store, teamId, agentId, ticket.taskId, ticket.attemptId)
      task.status = 'pending'
      task.attempt = Math.max(0, (typeof task.attempt === 'number' ? task.attempt : 1) - 1)
      task.attemptId = null
    }
    // `dispatchedBy` **不清**：它是"谁派的"这个历史事实，一次投递失败不改变它。
    task.updatedAt = nowOf(rt)
    const agent = team.agents?.[agentId]
    if (isAgentRecord(agent) && agent.status !== 'removed') {
      team.agents[agentId] = {
        ...agent,
        status: 'idle',
        ...(filled(message) ? { spawnError: message } : {}),
      }
    }
    return { rolledBack: true }
  })
}

/**
 * 成功（或 L3 的 `no-claim`）之后推进任务状态，**只在这枚令牌仍是我们的**时候推。
 *
 * `claimed → in_progress` 是规格 §6.2 的唯一正路。这里用 `transitionError` 判一次：名册被
 * 手改成别的状态时，宁可留原样也不硬写一个非法转移。
 *
 * 推进成功之后这一代也停驻：一次已经成立的投递意味着"这一单在宿主那边开始了"，之后的
 * idle 边不能把它当成"从没见过的孤儿"再恢复一次。
 *
 * @returns {Promise<{ advanced: boolean }>}
 */
async function advanceByToken(rt, store, { teamId, agentId, ticket }) {
  return rt.mutateTeam(teamId, (team) => {
    const task = team?.tasks?.[ticket.taskId]
    if (task === undefined || task === null || task.attemptId !== ticket.attemptId) return { advanced: false }
    // 冷恢复出来的那一代本来就是开放态（`claimed` / `in_progress`）：恢复的令牌**换新**了
    // （见 `claimTicket`），所以恢复成功就等于"这一代重新派出去了一次"，要推进到
    // `in_progress` —— 它确实在跑了，停在 `claimed` 会让面板永远显示"派发中"。
    park(store, teamId, agentId, ticket.taskId, ticket.attemptId)
    // 已经是 `in_progress`（冷恢复的那一代本来就在跑）：状态已经是目标态，不再迁移，
    // 只把 `spawnError` 清掉（这次派单成功了，旧的失败原因不该继续挂着）。
    if (task.status === 'in_progress') {
      const running = team.agents?.[agentId]
      if (isAgentRecord(running) && running.spawnError !== null) team.agents[agentId] = { ...running, spawnError: null }
      return { advanced: false }
    }
    if (transitionError(task, 'in_progress') !== null) return { advanced: false }
    task.status = 'in_progress'
    task.updatedAt = nowOf(rt)
    const agent = team.agents?.[agentId]
    if (isAgentRecord(agent) && agent.spawnError !== null) team.agents[agentId] = { ...agent, spawnError: null }
    return { advanced: true }
  })
}

/**
 * 写一条事件到账本（失败不打断派单：账本是**历史**，名册才是真相）。
 *
 * 只在 `mutateTeam` 成功之后写（`state/events.js` 模块注释 §2b 的纪律：先做事再记账）。
 * `root` 不知道时跳过 —— 不猜路径。
 */
async function noteEvent(rt, root, teamId, event) {
  if (typeof root !== 'string' || root === '') return
  try {
    await appendEvent(root, teamId, { t: nowOf(rt), ...event })
  } catch (error) {
    if (typeof rt.warn === 'function') rt.warn(`agent-team: 写事件失败（不影响派单）：${String(error?.message ?? error)}`)
  }
}

/**
 * 投递成功之后记账：`work.delivery_key = outcome.key`（L9），`work → running`。
 *
 * 记账失败**不**回滚任务：宿主已经接受了这次投递（L5），回滚只会让下一次派单再说一遍。
 * 账上那封信仍然是"没投"，所以下一次对账看得见它 —— 这是"宁可重复不可静默丢"的落点。
 */
async function recordDelivered(db, outcome, work) {
  if (work === null) return
  try {
    if (typeof db.deliverWork === 'function') await db.deliverWork(work.id, outcome.key)
  } catch {
    // 账键写不进去不改变"宿主已接受"这个事实（见上面）。
  }
  try {
    if (typeof db.yieldWork === 'function') await db.yieldWork(work.id, WORK_STATUS_AFTER_DELIVERY)
  } catch {
    // 已经是终态的 work 不该再改；对账会看见它。
  }
}

/**
 * L8：`record-failed` → `needs_verification`。**不回滚**，然后 return。
 *
 * `deliver` 已经在那边释放了租约，所以账上那一行**立刻**重新可投，和真正的 `no-claim`
 * 长得一模一样。唯一阻止"说两遍"的东西是这里：把 work 拉出可派池（落 `failed` + 一条
 * `needs-verification` 说明行），并把任务标成终态的"失败"（终态不会被再次派出去）。
 */
async function markNeedsVerification(rt, { db, root, store, teamId, agentId, ticket, work, detail }) {
  if (work !== null) {
    try {
      if (typeof db.appendInbox === 'function') await db.appendInbox(work.id, 'note', needsVerificationNote(detail))
    } catch {
      // 说明行写不进去 = 对账少一条线索，但 work 仍然会被下面的 settleWork 拉出可派池。
    }
    try {
      if (typeof db.settleWork === 'function') {
        await db.settleWork(work.id, { status: 'failed', summary: `needs-verification: ${detail}` })
      }
    } catch {
      // 同上：名册那一侧仍然是 fail-closed 的（任务进 failed 终态）。
    }
  }
  const at = nowOf(rt)
  await rt.mutateTeam(teamId, (team) => {
    const task = team?.tasks?.[ticket.taskId]
    if (task !== undefined && task !== null && task.attemptId === ticket.attemptId) {
      task.status = 'failed'
      task.failure = { code: 'needs-verification', message: detail }
      task.attemptId = null
      task.updatedAt = at
    }
    park(store, teamId, agentId, ticket.taskId, ticket.attemptId)
    const agent = team.agents?.[agentId]
    if (isAgentRecord(agent) && agent.status !== 'removed') {
      team.agents[agentId] = { ...agent, status: 'idle', spawnError: detail }
    }
  })
  await noteEvent(rt, root, teamId, {
    kind: 'control', what: 'needs-verification', task: ticket.taskId, work: work === null ? null : work.id, detail,
  })
}

// ---------------------------------------------------------------------------
// 派单事务
// ---------------------------------------------------------------------------

/**
 * 一个成员的派单事务（规格 §7.3）。
 *
 * **本函数自己走单成员串行通道**（§7.2）。这是对上一版的修正：上一版把串行留给
 * `kickAgent` 去套，于是**直接调用 `__dispatchTo` 的两次并发会各自读到"他手上没活"**，
 * 两单都派出去（Review Focus #3 的典型形态）。通道在这里取，是因为"同一成员同一时刻只有
 * 一个事务"是这个函数自己的不变量，不该由调用方的纪律来保证。
 *
 * 参数是一个对象，而不是 `(rt, teamId, agentId)` 三个位置参数：三者都是"另一个字符串"，
 * 位置写错时（`__dispatchTo(rt, ALICE)`）只会得到一个说不清原因的 `agent-unknown`。
 *
 * @param {object} input
 * @param {SchedulerRuntime} input.rt
 * @param {string} input.teamId
 * @param {string} input.agentId
 * @param {object} [input.store] 调度器的记号表（`parked` / `parking`）；不给时用一份临时的。
 * @param {string | null} [input.byAgentId] **这一单是谁派的**（agent id）。成员通过工具派活时
 *   由工具层传进来：它既是 `wouldCycle` 判环的起点，也是落盘时写进 `task.dispatchedBy` 的值。
 *   不给时沿用任务已有的 `dispatchedBy`；两者都空则不写边。
 * @param {((rt: object, input: object) => Promise<object>) | undefined} [input.spawnSession]
 *   建**任务会话**的接缝（默认 `lib/bot/spawn.js` 的 `spawnTaskSession`）。给了它，每条
 *   真任务（`kind: 'task'`）各占一条会话；不给则退回"复用成员的前台会话"。
 * @returns {Promise<object>} 见 {@link DISPATCH_REASON}
 */
export async function __dispatchTo(input) {
  const { rt, teamId, agentId, byAgentId = null } = input ?? {}
  if (rt === null || typeof rt !== 'object') {
    return result(DISPATCH_REASON.TEAM_UNKNOWN, { detail: 'rt 缺失' })
  }
  if (!filled(teamId) || !filled(agentId)) {
    return result(DISPATCH_REASON.AGENT_UNKNOWN, { detail: 'teamId / agentId 必须是非空字符串' })
  }
  const store = input.store ?? { parked: new Map() }
  const root = await dataRootOf(rt)
  /**
   * 一次 `dispatchTo` = 一次 `dispatchOnce`（**一条**活）。
   *
   * 这里曾经试过"补到名额满"的循环，被 `scheduler.test.mjs` 的三条并发用例打回来：
   * 那些用例按"连派 3 次、每次派一条"写的，循环会让第一次调用就吃掉后面两次的目标，
   * `delivered` 的形状与调用方的意图不再一一对应。
   *
   * 而且**不需要**它：`team_delegate` 每派一条活就调一次 `dispatchTo`，派 3 条就是
   * 3 次调用；`group.js` 的 `onMemberIdle` 那条路本来就有自己的补满循环。真正让
   * "3 条只跑 1 条"的是别的东西 —— 判环（`cycleAfterAddingEdge`）与名额读取
   * （`rt.botOf` 的写时更新），不是这里少了个循环。
   */
  return memberQueue.run(memberQueueKey(root, teamId, agentId), () =>
    dispatchOnce({ rt, root, store, teamId, agentId, byAgentId, spawnSession: input.spawnSession }))
}

/**
 * 这一单该用哪条会话：主对话复用成员的前台会话，真任务各开一条（用户 2026-12-04）。
 *
 * | 单子 | 会话 |
 * |---|---|
 * | `kind: 'chat'`（用户在群里说的一句话） | 成员的前台会话（复用，`materialize` 默认行为） |
 * | `kind: 'task'` + 冷恢复（任务已有 `sessionId`） | 那条会话（不另开） |
 * | `kind: 'task'`（第一次派） | **新开一条**，名字 = 「Agent 名 · 任务名」（`spawnTaskSession`） |
 *
 * 没接 `spawnSession` 时真任务也走复用 —— 与改造前逐字一致（老装配 / 单元测试）。
 *
 * 失败形状与 `materialize` 一致（`{ ok:false, reason, detail }`），调用方不用分支两次。
 *
 * @param {object} rt
 * @param {string} teamId
 * @param {string} agentId
 * @param {{ taskId: string, kind: string, subject: string, recovery: object | null }} ticket
 * @param {Function | undefined} spawnSession 测试接缝（默认用 `spawnTaskSession`）
 * @param {object} team 锁外读到的那份名册（只用来取成员名）
 * @returns {Promise<object>}
 */
async function openSessionFor(rt, teamId, agentId, ticket, spawnSession, team) {
  const materializeNow = typeof rt.__materialize === 'function' ? rt.__materialize : materialize
  const isTask = ticket.kind !== 'chat'
  if (!isTask) return materializeNow(rt, teamId, agentId)
  // 任务已经有会话（重派 / 上次失败那一代 / 冷恢复）→ **复用那条**，不再新开。
  // 每次重派多一条会话是噪音；而 `agents.create` 对重复 id 是拒绝的（探针 S3），
  // 不换名字就等于这一单永远派不出去。所以已有会话就直接投到它上面。
  if (filled(ticket.sessionId)) {
    const live = typeof rt?.agents?.get === 'function' ? rt.agents.get(ticket.sessionId) : undefined
    if (live !== null && live !== undefined) {
      return {
        ok: true,
        sessionId: ticket.sessionId,
        reused: true,
        verified: true,
        sessionOnly: true,
        handle: { agent: live },
        degraded: [],
        warnings: [],
      }
    }
  }

  let spawn = spawnSession
  if (typeof spawn !== 'function' && typeof rt?.spawnTaskSession === 'function') {
    // 装配层可选能力（`index.js` 给了才走这条）：不给时真任务也复用前台会话，
    // 与改造前逐字一致 —— 单测的老装配不该因为一个新特性就改变派单形状。
    spawn = rt.spawnTaskSession
  }
  if (typeof spawn !== 'function') return materializeNow(rt, teamId, agentId)
  const spawned = await spawn({
    teamId,
    agentId,
    task: { id: ticket.taskId, subject: ticket.subject },
    agentName: nameOf(team, agentId) ?? agentId,
  })
  if (spawned?.ok !== true) {
    // ★ 建不出任务会话时**退回成员的前台会话**，而不是整单失败。
    //
    //   以前这条链是 `materialize` 的复用路径：它建会话、装工具、把 `sessionId` 写回名册，
    //   一步到位。任务会话只是"让每条活有独立上下文、名字可读"的增强 —— 它建不出来
    //   （老宿主、注册表形状不同、并发建会话被拒）时，派活本身不该跟着失败：
    //   退回前台会话，这一单照常投出去。代价写进告警，用户看得到。
    if (typeof rt.warn === 'function') {
      rt.warn(`agent-team: 任务 ${ticket.taskId} 的独立会话没建成（${spawned?.code ?? 'unknown'}：${spawned?.message ?? ''}），改用成员的前台会话`)
    }
    return materializeNow(rt, teamId, agentId)
  }
  // 会话 id 由我们起名（`agent-team-task-<任务号>-<名字哈希>`）。投递层要的是
  // **活体 agent**（要有 `followup`）：
  //   ① `spawnTaskSession` 已经把 create 交回的 handle 带回来了，直接用；
  //   ② 没有时从注册表取。取不到也不算失败 —— `dispatchOnce` 会退回成员的前台会话
  //      （"多一条独立会话"是增强，不是派活成立的前提）。
  const sessionId = String(spawned.sessionId)
  let sessionHandle = isRecord(spawned.handle) ? spawned.handle : undefined
  if (sessionHandle === undefined && typeof rt?.agents?.get === 'function') {
    const live = rt.agents.get(sessionId)
    if (live !== null && live !== undefined) sessionHandle = { agent: live }
  }
  return {
    ok: true,
    sessionId,
    reused: false,
    verified: true,
    sessionOnly: true,
    ...(sessionHandle === undefined ? {} : { handle: sessionHandle }),
    degraded: [],
    warnings: [],
  }
}

/**
 * {@link __dispatchTo} 的本体。**调用方必须已经持有该成员的串行通道。**
 *
 * @returns {Promise<object>}
 */
async function dispatchOnce({ rt, root, store, teamId, agentId, byAgentId, spawnSession }) {
  // ★ M3：只剩四元组记号。
  //
  //   原来的成员级兜底（`store.parking.get(agentKey(team, agent)) === attemptId`）已删除：
  //   它把"这个成员记过哪个令牌"存成**单值**，并发下任务 A 的记号会把任务 B 误挡
  //   （同一 Bot、不同任务，令牌当然不同，但兜底只看成员维度）—— 正是 M3 要修的 bug。
  //   真正需要的隔离已经由四元组里的 `taskId` 提供。
  const isParked = (team, agent, task, attemptId) => store.parked.has(parkedKey(team, agent, task, attemptId))

  // ① 锁外读一次：团队 / 成员在不在、账本读得出来吗。先判一次便宜的说清"这一单根本谈不上"。
  const { team, reason: teamReason } = await safeReadTeam(rt, teamId)
  if (team === null) return result(DISPATCH_REASON.TEAM_UNKNOWN, { detail: teamReason })
  const agent0 = team.agents?.[agentId]
  if (!isAgentRecord(agent0) || agent0.status === 'removed') return result(DISPATCH_REASON.AGENT_UNKNOWN)

  const db = await ledgerOf(rt)
  if (db === null) {
    logAt(rt, 'error', 'dispatch.no-ledger', { team: teamId, agent: agentId })
    return result(DISPATCH_REASON.LEDGER_UNAVAILABLE, { detail: 'rt.db 没有给出账本（没有账就没有可投的信）' })
  }

  logAt(rt, 'debug', 'dispatch.begin', { team: teamId, agent: agentId, by: byAgentId })
  const dispatchStartedAt = Date.now()

  // ② 锁内：读-判-落盘 `claimed`。
  let ticket
  try {
    ticket = await claimTicket(rt, teamId, agentId, isParked, byAgentId)
  } catch (error) {
    return result(DISPATCH_REASON.INTERNAL, { error, detail: String(error?.message ?? error) })
  }
  if (ticket.ok !== true) {
    // 派不出去的原因必须可查：`busy` / `blocked` / `no-work` / `cycle` 各自意味着完全不同的
    // 处置（等它跑完 / 修会话 / 补 work / 改依赖），而面板上只看到"没动"。
    logAt(rt, 'info', 'dispatch.refused', {
      team: teamId,
      agent: agentId,
      reason: ticket.reason,
      blockedBy: ticket.blockedBy ?? null,
      task: ticket.taskId ?? null,
      wake: ticket.wakeReason ?? null,
      failedSessionGone: ticket.failedSessionGone === true,
    })
    return ticket
  }
  ticket.teamId = teamId
  ticket.toAgentId = agentId
  logAt(rt, 'debug', 'dispatch.claimed', {
    team: teamId, agent: agentId, task: ticket.taskId, attempt: ticket.attempt, work: ticket.workId,
  })

  // ③ 物化（几百毫秒）—— 不在团队锁内，但在同成员的串行通道里。
  //    失败：按令牌回滚（任务回 pending、代数回退），并把原因写进 spawnError（§7.3 缺口 1：
  //    否则面板只显示"待派工"，看不出是失败了）。
  //
  //    ★ 真任务（`kind: 'task'`）各建一条**自己的**会话（用户 2026-12-04 的设计 §3.0）：
  //      日常对话共用一个会话，只有派出来的活才新开会话，会话名 = 「Agent 名 · 任务名」。
  //      主对话（`kind: 'chat'`）走 `materialize` 的复用路径 —— 它就是那一条共用会话。
  //
  //      冷恢复（`ticket.recovery !== null`）时任务本来就有一条会话，沿用名册里的
  //      `task.sessionId`，不另开 —— 否则每次重启都会给同一条活多建一条会话。
  let live
  try {
    live = await openSessionFor(rt, teamId, agentId, ticket, spawnSession, team)
  } catch (error) {
    live = { ok: false, reason: 'threw', detail: String(error?.message ?? error) }
  }
  if (live === null || typeof live !== 'object' || live.ok !== true) {
    const why = live?.reason ?? 'unknown'
    const detail = String(live?.detail ?? why)
    logAt(rt, 'error', 'dispatch.materialize-failed', {
      team: teamId, agent: agentId, task: ticket.taskId, reason: why, detail,
    })
    try {
      await rollbackByToken(rt, store, { teamId, agentId, ticket, message: `物化失败（${why}）：${detail}` })
    } catch (error) {
      return result(DISPATCH_REASON.INTERNAL, { error, taskId: ticket.taskId, detail: String(error?.message ?? error) })
    }
    return result(DISPATCH_REASON.MATERIALIZE_FAILED, {
      taskId: ticket.taskId,
      attemptId: ticket.attemptId,
      materializeReason: why,
      detail,
      rolledBack: true,
    })
  }

  // ③′ 把**这一单用的会话**写进名册。
  //
  //   面板每一行任务都要显示"它在哪条会话里跑"。以前没有任何代码写 `task.sessionId`，
  //   于是真机上**每一条任务**都写着「尚未分配会话」—— 包括正在跑的那条，与"排队中"
  //   完全分不开（实测）。写失败不拦：会话已经建好、投递照常；面板这一栏少一个 id
  //   而已，下一代会补。
  const sessionId = typeof live.sessionId === 'string' && live.sessionId !== '' ? live.sessionId : null
  if (sessionId !== null && typeof rt.mutateTeam === 'function') {
    try {
      await rt.mutateTeam(teamId, (fresh) => {
        const record = isRecord(fresh?.tasks) ? fresh.tasks[ticket.taskId] : undefined
        if (!isRecord(record)) return
        // ★ 任务会话是一份**历史**：已经有了就不覆盖。冷恢复那一代本来该复用同一条会话
        //   （`openSessionFor`），万一它又走了一遍新建，覆盖会把上一轮的证据指到新会话上。
        //   旧值只会在"上一轮失败回滚、这一代重新建了会话"时需要换 —— 那时 `claimTicket`
        //   把 `recovery` 设成 null，走的是普通新建，任务在回滚时不写 `sessionId`。
        if (filled(record.sessionId)) return
        record.sessionId = sessionId
        record.updatedAt = nowOf(rt)
      })
    } catch (error) {
      // 见上：面板少一个 id，不影响这一单本身。
      if (typeof rt.warn === 'function') rt.warn(`agent-team: 把会话 ${sessionId} 写进任务 ${ticket.taskId} 失败：${String(error?.message ?? error)}`)
    }
  }
  ticket.sessionId = sessionId
  // ★ 把会话挂进宿主的团队工作区（用户 2026-12-04：会话要在 Workspace 里看得到）。
  //   best-effort：注册表不在 / 挂不上都不影响派单。
  if (sessionId !== null && typeof rt.registerTeamWorkspace === 'function') {
    void Promise.resolve(rt.registerTeamWorkspace(teamId)).catch(() => undefined)
  }

  // ④ 出锁：领这一单的 work。领不到 = 账上还没有可投的信（不是失败）。
  const claimed = await claimWork(rt, db, ticket)
  if (!claimed.ok) {
    return result(DISPATCH_REASON.LEDGER_UNAVAILABLE, { detail: claimed.reason, taskId: ticket.taskId })
  }
  const work = claimed.work

  if (work === null) {
    // 账上**现在没有可投的信**：任务按令牌回滚到 `pending`（代数回退、令牌作废、成员回
    // `idle`），保证下一轮 idle 边能重试 —— 不这么做，这一代就永远挂在 `claimed` 上，
    // `ownedOpenTask` 会一直拦住这个成员，活永远派不出去。不是成员的错，所以**不写**
    // `spawnError`。
    //
    // 注意这与"账本读不出来"是两件事：那个在 {@link claimWork} 里已经被归成
    // `ledger-unavailable`，**不**回滚（这一单可能已经派出去了，回滚就是猜）。
    try {
      await rollbackByToken(rt, store, { teamId, agentId, ticket, message: null })
    } catch (error) {
      return result(DISPATCH_REASON.INTERNAL, { error, taskId: ticket.taskId, detail: String(error?.message ?? error) })
    }
    logAt(rt, 'info', 'dispatch.no-work', { team: teamId, agent: agentId, task: ticket.taskId })
    return result(DISPATCH_REASON.IDLE, { taskId: ticket.taskId, blockedBy: 'no-work', rolledBack: true })
  }

  // 主对话（`kind: 'chat'`）是用户直接说的：抬头写「用户」，别写「团队」。
  const fromName = ticket.kind === 'chat' && ticket.fromAgentId === null
    ? '用户'
    : (nameOf(team, ticket.fromAgentId) ?? '团队')
  const toName = nameOf(team, agentId) ?? agentId
  const workRef = `#${work.id}`
  const request = {
    teamId,
    taskId: ticket.taskId,
    attemptId: ticket.attemptId,
    attempt: ticket.attempt,
    workId: work.id,
    workRef,
    db,
    kind: DELIVERY_KIND.FOLLOWUP,
    // ★ 会话里要能看见**每一条进来的消息**（用户 2026-12-05）。
    //
    //   宿主会话界面按 `source.kind` / `source.form` 决定这一行怎么画：
    //   - `kind: 'user'` → 右侧的"用户说的"气泡（主对话走这条）；
    //   - `form: 'relay'` + `senderSessionId` → "来自某某会话"的转述卡片（Agent 之间走这条）。
    //
    //   以前 Agent 之间的派活用插件私有的 `kind: 'agent-team'`，落到界面上是一段**不展开的
    //   context**：用户在成员会话里看不到"谁给了他什么活"。现在改成宿主认识的 `relay` 形状，
    //   发送方会话 id 一并带上，界面上直接显示「来自 <会话>」。
    sourceKind: ticket.kind === 'chat' ? 'user' : undefined,
    sourceForm: ticket.kind === 'chat' ? undefined : 'relay',
    senderSessionId: ticket.kind === 'chat' ? undefined : senderSessionOf(team, ticket.fromAgentId),
    key: ticket.attemptId,
    agent: live.handle?.agent ?? live.handle ?? { id: live.sessionId },
    fromName,
    toName,
    text: taskText(rt, {
      taskId: ticket.taskId,
      // ★ 令牌必须是 `claimTicket` 锁内签发的这一枚（不是再读一次名册读到的值）。
      attemptId: ticket.attemptId,
      subject: ticket.subject,
      description: ticket.description,
      kind: ticket.kind,
      workRef,
      fromName,
      toName,
    }),
  }

  let outcome
  try {
    const call = typeof rt.__deliver === 'function' ? rt.__deliver : deliver
    outcome = await call(rt, request)
  } catch (error) {
    outcome = { ok: false, reason: 'threw', detail: String(error?.message ?? error) }
  }

  // ⑤ 按原因码分支（L3 / L4 / L7 / L8）。不匹配文案。
  if (outcome !== null && typeof outcome === 'object' && outcome.ok === true) {
    // L9：`delivery_key` 存 `outcome.key`。
    await recordDelivered(db, outcome, work)
    const advanced = await advanceByToken(rt, store, { teamId, agentId, ticket })
    logAt(rt, 'info', 'dispatch.delivered', {
      team: teamId,
      agent: agentId,
      task: ticket.taskId,
      work: work.id,
      attempt: ticket.attempt,
      ms: Date.now() - dispatchStartedAt,
      recovered: ticket.recovery !== null,
      advanced: advanced.advanced,
    })
    await noteEvent(rt, root, teamId, {
      kind: 'dispatch',
      task: ticket.taskId,
      work: work.id,
      from: ticket.fromAgentId,
      to: agentId,
      attempt: ticket.attempt,
      recovery: ticket.recovery !== null,
      deliveryKey: outcome.key,
      ...(Array.isArray(outcome.warnings) && outcome.warnings.length > 0 ? { warnings: outcome.warnings } : {}),
    })
    return result(DISPATCH_REASON.DELIVERED, {
      taskId: ticket.taskId,
      attemptId: ticket.attemptId,
      attempt: ticket.attempt,
      workId: work.id,
      deliveryReason: null,
      advanced: advanced.advanced,
      recovered: ticket.recovery !== null,
      warnings: Array.isArray(outcome.warnings) ? outcome.warnings : [],
    })
  }

  const reason = typeof outcome?.reason === 'string' ? outcome.reason : 'threw'
  const detail = String(outcome?.detail ?? reason)

  if (reason === DELIVERY_FAILURE.NO_CLAIM) {
    // L3：不是失败。这封信已经被投过（或者此刻在别人的租约里）—— 任务照常推进。
    const advanced = await advanceByToken(rt, store, { teamId, agentId, ticket })
    return result(DISPATCH_REASON.DELIVERED, {
      taskId: ticket.taskId,
      attemptId: ticket.attemptId,
      attempt: ticket.attempt,
      workId: work.id,
      deliveryReason: DELIVERY_FAILURE.NO_CLAIM,
      advanced: advanced.advanced,
      recovered: ticket.recovery !== null,
      warnings: [],
    })
  }

  if (reason === DELIVERY_FAILURE.RECORD_FAILED) {
    // ★ L8：宿主已接受、账没记上 → 交对账，**不许**回滚成 pending，也**不许**再调 deliver。
    logAt(rt, 'error', 'dispatch.needs-verification', {
      team: teamId, agent: agentId, task: ticket.taskId, work: work.id, detail,
    })
    await markNeedsVerification(rt, { db, root, store, teamId, agentId, ticket, work, detail })
    return result(DISPATCH_REASON.NEEDS_VERIFICATION, {
      taskId: ticket.taskId,
      attemptId: ticket.attemptId,
      attempt: ticket.attempt,
      workId: work.id,
      deliveryReason: reason,
      detail,
      rolledBack: false,
      recovered: ticket.recovery !== null,
    })
  }

  // L4 / L7：一切都按令牌回滚，等下一次 status 边。`unsupported` / `bad-input` 额外标注
  // "重试也一样"，让人知道该去修宿主/参数而不是等。
  logAt(rt, 'error', 'dispatch.delivery-failed', {
    team: teamId, agent: agentId, task: ticket.taskId, work: work.id, reason, detail,
  })
  const message = FATAL_DELIVERY_REASONS.includes(reason)
    ? `投递失败（${reason}，重试一万次也一样，需要人修）：${detail}`
    : `投递失败（${reason}）：${detail}`
  let rolled
  try {
    rolled = await rollbackByToken(rt, store, { teamId, agentId, ticket, message })
  } catch (error) {
    return result(DISPATCH_REASON.INTERNAL, { error, taskId: ticket.taskId, detail: String(error?.message ?? error) })
  }
  if (rolled.rolledBack) {
    // 把 work 退回可领：否则这条 work 永远留在 `running`，任务回到 pending 也再投不出去。
    await requeueWork(rt, db, work)
    await noteEvent(rt, root, teamId, {
      kind: 'control', what: 'dispatch-failed', task: ticket.taskId, work: work.id, reason, detail,
    })
  }
  return result(DISPATCH_REASON.DELIVERY_FAILED, {
    taskId: ticket.taskId,
    attemptId: ticket.attemptId,
    attempt: ticket.attempt,
    workId: work.id,
    deliveryReason: reason,
    detail,
    rolledBack: rolled.rolledBack,
    recovered: ticket.recovery !== null,
  })
}

/**
 * 「**加上这一条边**」会不会成环（而不是「图里现在有没有环」）。
 *
 * `wouldCycle(team, from, to)` 问的是「从 `from` 出发的链上有没有 `to`」。它把**这一对
 * 成员已有的边**也算进去：`Lead → Worker` 派过一次之后，Worker 名下那条任务写着
 * `dispatchedBy: Lead`，于是从 `Lead` 出发走一步就撞上 `Worker` —— 明明加的正是这条边。
 *
 * 这在"一个成员同时只跑一轮"的时代看不到：第一单派完目标就 busy 了，`claimTicket` 的
 * ④ 名额闸在 ⑥ 判环之前就把它挡住，第 2、3 条只会被记成"排队"，永远走不到判环。
 * 并发放开之后（P2 / M1）它们真的会走到这里 —— `e2e-multi-task` 长期红就是这个：
 * 3 条任务只跑了 1 条，另两条的 work 一直 `queued`。
 *
 * ## 为什么可以把「同一对成员的已有边」整批剔掉
 *
 * 加一条**与已有边完全相同**的边，不改变任何可达性：既然 `from→to` 已经在图里，这条边
 * 能连通的节点本来就连通了。所以它**不可能**因此新造出环。真正要判的是"除了这条边之外，
 * 从 `to` 能不能走回 `from`" —— 那才是新边闭合出的环。
 *
 * 剔完再问，`Alice → Bob` 之后 `Bob → Alice` 仍然是环（那是另一对方向，不在剔除之列），
 * §G4 的用例照旧成立。
 *
 * @param {object} team
 * @param {{ id: string }} task - 这次要派的任务（它自己也算同一条边）。
 * @param {string} fromAgentId - 派活的人。
 * @param {string} toAgentId - 接活的人。
 * @returns {boolean} 加这条边会成环时为 `true`。
 */
function cycleAfterAddingEdge(team, task, fromAgentId, toAgentId) {
  const tasks = isRecord(team?.tasks) ? team.tasks : {}
  const without = {}
  for (const [id, item] of Object.entries(tasks)) {
    // ① 这次要派的那条任务自己：它的边还没落盘。
    if (id === task?.id) continue
    // ② 与它完全相同的边：重复添加不改变可达性，见上面的论证。
    const sameEdge = isRecord(item) && item.assignee === toAgentId && item.dispatchedBy === fromAgentId
    if (sameEdge) continue
    without[id] = item
  }
  return wouldCycle({ ...team, tasks: without }, fromAgentId, toAgentId)
}

/**
 * 这个 Bot 同时能跑几条任务（P2 / M1 的并发闸门）。
 *
 * ## 判据只有一处：`rt.botOf` → `maxConcurrentTasks`
 *
 * `group.js` 里有一份同名的实现（`concurrencyLimitOf`），它用于**闲置边一次补几条**；
 * 本函数用于**派单事务放不放行**。两者读的是同一个字段、同一套回落规则，所以答案一致 ——
 * 但它们是两份代码（`group.js` 的是模块私有）。改动任一处都要同时改另一边，否则会出现
 * "闲置边补了 4 条，调度器只放 1 条"这种沉默的不一致（计划 §T1.5）。
 *
 * ## 回落是 **1**，不是 4
 *
 * 老装配（没有 `rt.botOf`）必须与改造前**逐字一致**：一个成员一次只跑一轮。
 * 返回 4 会让所有老路径突然并发，而那些路径从没被并发测过。
 *
 * @param {object} rt
 * @param {string} teamId
 * @param {string} agentId 名册里的成员 id（`a_xxx`）
 * @returns {number} 正整数
 */
function concurrencyLimitOf(rt, teamId, agentId) {
  let bot
  try {
    bot = typeof rt?.botOf === 'function' ? rt.botOf(teamId, agentId) : undefined
  } catch {
    bot = undefined
  }
  if (!isRecord(bot)) return 1
  const wanted = bot.maxConcurrentTasks
  if (!Number.isInteger(wanted) || wanted < 1) return 1
  return Math.min(wanted, HARD_CAP_CONCURRENT)
}

/**
 * 成员名字（找不到时 `null`，由调用方决定兜底）。
 * @param {object} team
 * @param {string | null} agentId
 * @returns {string | null}
 */
function nameOf(team, agentId) {
  if (!filled(agentId)) return null
  const record = team?.agents?.[agentId]
  return isAgentRecord(record) && typeof record.name === 'string' && record.name !== '' ? record.name : null
}

/**
 * 派活方（Agent id）当前的前台会话 id —— 会话界面用它画「来自 <会话>」。
 *
 * 没有派活方（用户直说）或他还没物化时返回 `undefined`：那一条走 `kind: 'user'` 或不带
 * 发送方，界面照常显示正文，不会因为缺一个 id 就整条消失。
 *
 * @param {object} team
 * @param {string | null} agentId
 * @returns {string | undefined}
 */
function senderSessionOf(team, agentId) {
  if (!filled(agentId)) return undefined
  const record = team?.agents?.[agentId]
  const sessionId = isAgentRecord(record) && typeof record.sessionId === 'string' ? record.sessionId : ''
  return sessionId === '' ? undefined : sessionId
}

/**
 * `rt` 上的数据根目录（串行通道的 key 与事件账本都要它）。
 *
 * 两条来源都必须认：`root` 是同步字符串（装配层最容易给），`dataRoot` 是 `state/paths.js`
 * 的 `dataRoot(env)`。两者都没给时返回 `''` —— **不**猜一个目录：猜出来的 key 会让
 * 两个本来该串行的团队各走一条通道。
 *
 * @returns {Promise<string>}
 */
async function dataRootOf(rt) {
  if (typeof rt.root === 'string' && rt.root !== '') return rt.root
  if (typeof rt.dataRoot === 'function') {
    try {
      const root = await rt.dataRoot()
      if (typeof root === 'string') return root
    } catch {
      // 读不出根目录：通道 key 退化成"没有根"，比抛错好（这条事务仍要能跑）。
    }
  }
  return ''
}

/**
 * `rt` 上的账本。没有账本时返回 `null`（**不**在缺它的情况下继续跑：没有账就没有可投的信）。
 * @returns {Promise<object | null>}
 */
async function ledgerOf(rt) {
  try {
    const db = typeof rt.db === 'function' ? await rt.db() : rt.db
    return db !== null && typeof db === 'object' ? db : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 调度器
// ---------------------------------------------------------------------------

/**
 * 建一个调度器。同一个 `rt` 上建两个实例**不会**互相打断：串行通道是模块级的，
 * 只有停驻记号表（进程内观察到的"闲置边"）各自一份 —— 那本来就是"本进程看到过什么"。
 *
 * @param {SchedulerRuntime} rt
 * @returns {{
 *   kick: (options?: { teamId?: string }) => void,
 *   kickAgent: (teamId: string, agentId: string, options?: { byAgentId?: string }) => void,
 *   dispatchTo: (teamId: string, agentId: string, options?: { byAgentId?: string }) => Promise<object>,
 *   idle: () => Promise<void>,
 *   dispose: () => void,
 *   __stats: () => object,
 * }}
 */
export function createScheduler(rt) {
  if (rt === null || typeof rt !== 'object') throw new TypeError('createScheduler 需要 rt 对象')

  /**
   * 待办集合：`(teamId, agentId)` → 一个已经排进通道的事务。
   *
   * 这就是"同一 (teamId, agentId) 重复 kick 不产生重复事务"的地方：已经有事务在排队/在跑，
   * 新的 kick 直接返回（`[DSB]` 的三集合去重）。
   * @type {Map<string, { promise: Promise<object>, tail: Promise<void> }>}
   */
  const pending = new Map()
  /** 停驻记号（见模块注释）：两张表都只增不减。 */
  const store = { parked: new Map() }
  /** 在跑的整队 kick（`kick()` 的返回不能是 promise，所以失败只能在这里接住）。 */
  let allKicks = 0
  let disposed = false
  const stats = { failures: 0, lastFailure: null, suppressed: 0, suppressedLast: null }

  /**
   * 卸载之后还有人在往里塞事件边 —— **必须留痕**。
   *
   * 一条"关掉之后还有人往里踢"的边如果被无声吞掉，它就是一个**活着的 bug 探测器**：
   * 装配层的事件没解绑、热重载窗口里旧回调还在跑、或者有人拿着旧引用 —— 这些全都表现成
   * "调度器好像不动了"，而从 `__stats()` 里一个字都看不出来（I-2）。
   *
   * 所以每一次被吞的边都记进 `stats.suppressed`（计数）与 `stats.suppressedLast`
   * （最后一次是谁、什么时候），并**第一次**时 `rt.warn` 一声。只 warn 第一次是因为
   * 卸载窗口里事件边可能成片到达 —— 刷屏反而会淹掉真正想看的那一行，而计数不会。
   *
   * @param {string} what - 被吞掉的是什么（`kickAgent:团队/成员` / `kick:团队` / `dispatchTo`）。
   * @returns {void}
   */
  function noteSuppressed(what) {
    stats.suppressed += 1
    stats.suppressedLast = what
    if (stats.suppressed === 1 && typeof rt.warn === 'function') {
      rt.warn(`agent-team: 调度器已 dispose，忽略其后的事件边（之后仍然忽略并只计数，见 __stats().suppressed）：${what}`)
    }
  }

  /**
   * 把一次事务排进该成员的串行通道；同一个 `(teamId, agentId)` 已在待办里时直接复用。
   *
   * 事务抛错**不外抛**给 kick 的调用方（泵不能崩）：记一笔，回一个 `internal` 结果。
   * @returns {Promise<object>}
   */
  function schedule(teamId, agentId, byAgentId) {
    const id = agentKey(teamId, agentId)
    const queued = pending.get(id)
    if (queued !== undefined) return queued.promise

    // ★ `spawnSession` 一路透传：`rt.__spawnSession` 是测试接缝（与 `__materialize`
    //   同一个用法），生产不传 → `openSessionFor` 自己 `import` 真的 `spawnTaskSession`。
    const promise = __dispatchTo({
      rt,
      teamId,
      agentId,
      byAgentId,
      store,
      ...(typeof rt.__spawnSession === 'function' ? { spawnSession: rt.__spawnSession } : {}),
    }).catch((error) => {
      stats.failures += 1
      stats.lastFailure = String(error?.message ?? error)
      if (typeof rt.warn === 'function') {
        rt.warn(`agent-team: 派单事务失败（团队 ${teamId} / 成员 ${agentId}）：${String(error?.message ?? error)}`)
      }
      return result(DISPATCH_REASON.INTERNAL, { error, detail: String(error?.message ?? error) })
    })
    // 待办表只留到 promise 结算：`finally` 里的删除要在"结算之后"，所以用自己的尾指针。
    const entry = { promise, tail: promise.then(() => undefined, () => undefined) }
    pending.set(id, entry)
    entry.tail.finally(() => {
      if (pending.get(id) === entry) pending.delete(id)
    })
    return promise
  }

  /**
   * 一个成员来了一次 status 边（或等价的一次"图变了"）。
   *
   * 非阻塞：排进待办就返回。同一个成员连来三条边只跑一次事务 —— 这是 §7.1 "一次 status
   * 边、一次 kick 循环、一次图变更补派全部走同一个队列"的落点。
   *
   * @param {string} teamId
   * @param {string} agentId
   * @param {{ byAgentId?: string }} [options] 这一单是谁派的（成员转派时由工具层传）。
   */
  function kickAgent(teamId, agentId, options = {}) {
    if (disposed) {
      noteSuppressed(`kickAgent:${teamId}/${agentId}`)
      return
    }
    if (!filled(teamId) || !filled(agentId)) return
    void schedule(teamId, agentId, filled(options?.byAgentId) ? options.byAgentId : null)
  }

  /**
   * 立即跑一次派单事务并把结果交回去（不排队等别的 kick）。
   *
   * 工具层（Task 19 / 20）用它：`team_delegate` 要在**同一轮**里知道"派出去没有"，而
   * `kickAgent` 是 fire-and-forget。串行通道在 `__dispatchTo` 里取，所以它和 kick 来的
   * 事务仍然不会并行。
   *
   * @returns {Promise<object>}
   */
  async function dispatchTo(teamId, agentId, options = {}) {
    if (disposed) {
      // 这条**不是**被吞的：调用方拿得到 `disposed` 原因码。但它同样留痕 —— 工具层在
      // 卸载窗口里被调用，是同一类装配问题的另一个入口。
      noteSuppressed(`dispatchTo:${teamId}/${agentId}`)
      return result(DISPATCH_REASON.DISPOSED, { detail: '调度器已 dispose' })
    }
    if (!filled(teamId) || !filled(agentId)) {
      return result(DISPATCH_REASON.AGENT_UNKNOWN, { detail: 'teamId / agentId 必须是非空字符串' })
    }
    return schedule(teamId, agentId, filled(options?.byAgentId) ? options.byAgentId : null)
  }

  /**
   * 审一遍团队：每个成员各排一次事务（已排过的复用）。
   *
   * 不带 `teamId` 时枚举数据根目录下的全部团队。根目录都不知道时什么都不做并告警 ——
   * 猜一个目录比不动更糟。
   *
   * ⚠️ **整队 kick 记为"图变了"，不是闲置边**：它只排事务，不额外做任何记号。闲置边与
   * "图变了"的区别在于前者是"这个成员刚结束一轮"的证据，后者不是 —— 事务本身对两者做
   * 同样的事，差别只在调用点（`kickAgent` 由 `agent/status` 触发）。
   *
   * @param {{ teamId?: string }} [options]
   */
  function kick(options = {}) {
    const teamId = filled(options?.teamId) ? options.teamId : null
    if (disposed) {
      noteSuppressed(`kick:${teamId ?? '*'}`)
      return
    }
    allKicks += 1
    const work = (async () => {
      try {
        if (teamId !== null) {
          await kickTeam(teamId)
          return
        }
        for (const id of await listTeamIds(rt)) await kickTeam(id)
      } catch (error) {
        stats.failures += 1
        stats.lastFailure = String(error?.message ?? error)
        if (typeof rt.warn === 'function') {
          rt.warn(`agent-team: 整队 kick 失败：${String(error?.message ?? error)}`)
        }
      } finally {
        allKicks -= 1
      }
    })()
    void work
  }

  /**
   * 一个团队里每个成员各排一次事务，并等它们都结算。
   * @param {string} teamId
   */
  async function kickTeam(teamId) {
    const { team } = await safeReadTeam(rt, teamId)
    if (team === null) return
    const ids = Object.values(team.agents ?? {})
      .filter((agent) => isAgentRecord(agent) && agent.status !== 'removed')
      .map((agent) => agent.id)
    await Promise.all(ids.map((agentId) => schedule(teamId, agentId, null)))
  }

  /**
   * 等所有已排队的事务结算（诊断与测试用；生产路径**不**该等它 —— 调度是事件驱动的，
   * 没有"排空"这个时刻）。包含已经发起的整队 kick。
   *
   * ⚠️ **实现上有一条硬约束**：这个函数**不能**在没有待办时空转。上一版写成
   * `for (;;) { const tails = [...pending.values()]; if (!tails.length && !allKicks) return;
   * await Promise.all(tails) }`，于是"待办里只剩整队 kick（它的 Promise.all 是空数组
   * 立刻结算）"时会以微任务的速度空转，把定时器与 IO 全部饿死 —— 整套测试因此挂到
   * 120 秒，而单条用例自己的超时都来不及触发。现在每一轮都 `await` 一个**会结算的**
   * promise（`allKicks` 的栅栏或已排队的 tail），没有活就立刻返回。
   */
  async function idle() {
    // **判据只有一个：整个系统静下来。** 上一版把它写成"待办表空了 / 整队 kick 结算了"，
    // 这两个条件都会在事务真正跑完之前先成立（整队 kick 在 `await Promise.all(...)` 里把
    // 事务排进通道就先"结算"了它自己那一步），于是 `idle()` 提前返回，调用方看到的是
    // "什么都没派"。这条实现改成一个**稳定点**：连续两次观察都满足
    // 「没有在跑的整队 kick + 待办表空 + 串行通道空」，才算排空。
    //
    // 每一轮都 `await` 一个**会结算**的东西（`setImmediate`），所以不会像上一版那样以
    // 微任务速度空转把定时器饿死（那是 120 秒挂起的根因）。
    let quiet = 0
    for (;;) {
      const busy = allKicks > 0 || pending.size > 0 || memberQueue.size() > 0
      if (!busy) {
        quiet += 1
        if (quiet >= 2) return
      } else {
        quiet = 0
      }
      // 让出事件循环：已经排进通道的事务在这一帧里推进；新的挂账在这一帧里被看见。
      await new Promise((resolve) => { setImmediate(resolve) })
    }
  }

  /**
   * 卸载：不再派单，**不** dispose 任何会话（§4.5：会话的生命周期归宿主）。
   *
   * 已经开始的事务**跑到头**（半途而废会留下一条 `claimed` 没人管的活）；之后到达的
   * `kickAgent` / `kick` 一律**忽略但留痕**（`__stats().suppressed` 计数 + 首次 `rt.warn`），
   * 见 {@link noteSuppressed}。`dispatchTo` 则回一个 `disposed` 原因码给调用方。
   */
  function dispose() {
    disposed = true
  }

  /**
   * 只读诊断（`parked` 的 key 形状见 {@link parkedKey}）。
   *
   * `suppressed` / `suppressedLast` 是 I-2 的落点：**卸载之后还被塞进来的事件边**。
   * 它们非零就意味着装配层的事件没解绑（或有人拿着旧引用），而不是"调度器没活干"。
   *
   * @returns {{ disposed: boolean, pending: number, parked: string[], parking: number, failures: number,
   *   lastFailure: string | null, suppressed: number, suppressedLast: string | null, inFlight: number }}
   */
  function __stats() {
    return {
      disposed,
      pending: pending.size,
      parked: [...store.parked.keys()].sort(),
      parking: 0,
      failures: stats.failures,
      lastFailure: stats.lastFailure,
      suppressed: stats.suppressed,
      suppressedLast: stats.suppressedLast,
      inFlight: memberQueue.size(),
    }
  }

  return { kick, kickAgent, dispatchTo, idle, dispose, __stats }
}

/**
 * 数据根目录下的全部团队 id（只看能当团队 id 的文件名）。
 *
 * 不另写一遍目录扫描：`state/team.js` 的 `listTeams` 已经处理了"坏文件名 / 读不懂的文件
 * 不该让团队凭空消失"这些边界，这里只取它的 `id`（`skipped` 里的团队当然不派）。
 *
 * @param {SchedulerRuntime} rt
 * @returns {Promise<string[]>}
 */
async function listTeamIds(rt) {
  const root = await dataRootOf(rt)
  if (!filled(root)) {
    if (typeof rt.warn === 'function') rt.warn('agent-team: kick() 不带 teamId，但 rt 没有给出数据根目录，跳过')
    return []
  }
  try {
    const { teams } = await listTeams(root)
    return teams.map((team) => team.id)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

