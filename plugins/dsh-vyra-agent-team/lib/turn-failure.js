/**
 * 轮次失败 → 任务失败（"进行中的任务失败了要自己停止并报错"）。
 *
 * ## 为什么需要这个模块
 *
 * 派单成功（`dispatch.delivered`）只说明"消息进了会话"。之后模型可能：
 *
 * - 正常跑完但不调 `team_update`（由 `group.js` 的 `settleAnsweredChatTasks` 收）；
 * - **根本没跑起来**——真机实测：Bot 没配模型时宿主回
 *   `turn/end { kind: 'error', message: 'agent "…" has no provider/model' }`；
 * - 跑到一半抛错（LLM 报错、上下文超限、工具崩溃）。
 *
 * 后两种情况下**没有任何东西会收尾**：任务永远停在 `in_progress`、work 永远 `running`，
 * 那个 Bot 的并发名额被永久占住 —— 用户的下一句话只能排队，表现为"发了没反应"。
 *
 * ## 判据（只认宿主的硬信号）
 *
 * 宿主把一轮的结局放在 `session/event` 的 `turn/end` 里：
 *
 * ```
 * { type: 'turn/end', data: { turn, reason: { kind: 'error', error: { message, code } } } }
 * ```
 *
 * 本模块只处理 `kind === 'error'`（`stop` / `tool-calls` / `aborted` 都不动：
 * 前两者是正常结束，`aborted` 是用户主动停，各自的结算路径已经存在）。
 *
 * ## 怎么把会话对回任务
 *
 * 用 `rt.locate(sessionId)` —— 它回答"这条会话属于哪个团队/成员"。再按成员找
 * **这一代**的开放任务。找不到就什么都不做（可能是用户自己的普通会话，不该被我们改）。
 *
 * ## 幂等
 *
 * 一轮失败可能收到多条 `session/event`（宿主每次发布都推一次完整快照）。所以：
 *
 * 1. 每个 `(sessionId, turn)` 只处理一次（模块内 `WeakMap` 记已处理的 turn 号）；
 * 2. 写库时按 `attemptId` 与状态复核，已经不是 `in_progress` 的就跳过。
 *
/**
 * @module dsh-vyra-agent-team/turn-failure
 */

import { statusFromTasks } from './tasks.js'
import { classifyFailure, failureCodeOf, shouldBlockMember, shouldClearBlock, shouldPauseMember } from './failure-class.js'

const filled = (value) => typeof value === 'string' && value.trim() !== ''
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 会占着名额、且需要收尾的任务状态。 */
const OPEN_STATUSES = new Set(['claimed', 'in_progress'])

/**
 * 从 `reason.error` 里取栈（**排查用**，可为 `null`）。
 *
 * ## 为什么要把栈留下来
 *
 * 真机实测（2026-12-06 e2e / t02 抖动）：任务落成 `failed`，`failure.message` 是
 * `Cannot read properties of undefined (reading 'kind')` —— 一条**只知道结果、不知道位置**
 * 的报错。名册上只有这一句话，日志里也只有这一句话，于是"到底是我们插件读错了字段，
 * 还是宿主内部炸了"完全无从判断：本插件里所有 `.kind` 读点都有 `isRecord` 护栏，
 * 光看代码推不出来。
 *
 * 栈是唯一能回答这个问题的东西，而宿主一直在 `reason.error.stack` 里给（标准 Error
 * 形状）。丢掉它等于把唯一的证据扔了。
 *
 * 只留**前若干行**：栈是给排查用的，不该把名册文件撑大，也不该刷屏日志。
 *
 * @param {unknown} error
 * @returns {string | null}
 */
export function stackOf(error) {
  if (!isRecord(error)) return null
  const raw = typeof error.stack === 'string' ? error.stack : ''
  if (raw.trim() === '') return null
  const lines = raw.split('\n')
  // 第一行是 `Error: message`（已经单独存在 `failure.message` 里），从调用帧开始更有用。
  const frames = lines[0]?.includes(':') ? lines.slice(1) : lines
  const kept = frames.slice(0, STACK_FRAMES).join('\n')
  return kept.trim() === '' ? null : kept
}

/** 栈最多保留几行。 */
const STACK_FRAMES = 8

/**
 * 从 `session/event` 的载荷里取出**新增的** `turn/end` 事件。
 *
 * 载荷形状（实测）：
 * `{ surfaceManager: { log: [{ type, seq, data }] }, log, eventsSnapshot, ... }`
 *
 * 只取 `type === 'turn/end'` 且 `data.reason.kind === 'error'` 的，按 `seq` 去重。
 *
 * @param {unknown} payload - `session/event` 的第一个参数。
 * @param {Map<string, number>} seen - `sessionId → 已处理的最大 seq`（调用方持有）。
 * @param {string} sessionId
 * @returns {Array<{ turn: number | null, message: string, code: string | null }>}
 */
export function failedTurnsOf(payload, seen, sessionId) {
  const log = payload?.surfaceManager?.log ?? payload?.log
  if (!Array.isArray(log)) return []
  const lastSeq = seen.get(sessionId) ?? -1
  let maxSeq = lastSeq
  const out = []
  for (const entry of log) {
    if (!isRecord(entry) || entry.type !== 'turn/end') continue
    const seq = Number.isInteger(entry.seq) ? entry.seq : null
    // 已经处理过的（或更旧的）一律跳过：宿主每次都推完整快照，重复很常见。
    if (seq !== null && seq <= lastSeq) continue
    if (seq !== null) maxSeq = Math.max(maxSeq, seq)
    const reason = entry?.data?.reason
    if (!isRecord(reason) || reason.kind !== 'error') continue
    const message = typeof reason?.error?.message === 'string' ? reason.error.message : ''
    out.push({
      turn: Number.isInteger(entry?.data?.turn) ? entry.data.turn : null,
      message: message === '' ? '模型这一轮报错退出（宿主没有给出原因）' : message,
      code: typeof reason?.error?.code === 'string' ? reason.error.code : null,
      stack: stackOf(reason?.error),
    })
  }
  if (maxSeq !== lastSeq) seen.set(sessionId, maxSeq)
  return out
}

/**
 * 单条 `session/event` → 一次失败（不是失败就 `null`）。
 *
 * 宿主现在发出的是 `(session, event)` 两个位置参数，`event` 只含**一条**事件：
 * `{ type: 'turn/end', seq, data: { turn, reason: { kind, error } } }`。
 * 这与 {@link failedTurnsOf} 的"整快照"形状不同 —— 那一份留作兼容（替身 / 旧路径）。
 *
 * @param {unknown} event
 * @returns {{ turn: number | null, message: string, code: string | null } | null}
 */
export function turnFailureOf(event) {
  if (!isRecord(event) || event.type !== 'turn/end') return null
  const reason = event?.data?.reason
  if (!isRecord(reason) || reason.kind !== 'error') return null
  const message = typeof reason?.error?.message === 'string' ? reason.error.message : ''
  return {
    turn: Number.isInteger(event?.data?.turn) ? event.data.turn : null,
    message: message === '' ? '模型这一轮报错退出（宿主没有给出原因）' : message,
    code: typeof reason?.error?.code === 'string' ? reason.error.code : null,
    stack: stackOf(reason?.error),
  }
}

/**
 * 这一轮是不是**正常结束**（不是报错）。
 *
 * 用来做「用户修好即自愈」的证据：只有真的跑完了一轮，才说明凭据/模型/余额现在是好的。
 * 两种形状都认：单条事件（宿主现行）与整快照里的最后一条。
 *
 * @param {unknown} event
 * @returns {boolean}
 */
export function healthyTurnOf(event) {
  const reason = isRecord(event) ? event?.data?.reason : undefined
  if (!isRecord(reason)) return false
  // `stop` = 模型自己说完；`tool-calls` = 它调了工具还想继续（这一轮正常推进了）。
  return reason.kind === 'stop' || reason.kind === 'tool-calls'
}

/**
 * 把成员身上的 `blocked` / `paused` 标记清掉。
 *
 * 判据交给 {@link shouldClearBlock}（只看"这一轮真的跑完了"）。清的时候**保留**
 * 之前那条原因，写进事件账本 —— 用户要能回答"它之前为什么停的"。
 *
 * @param {object} rt
 * @param {{ teamId: string, agentId: string }} where
 * @returns {Promise<string | null>} 清掉了哪种标记（`blocked` / `paused` / 两者），没清就 `null`
 */
export async function clearMemberBlock(rt, where) {
  if (typeof rt?.mutateTeam !== 'function') return null
  if (!isRecord(where) || !filled(where.teamId) || !filled(where.agentId)) return null
  let clearedBy = null
  try {
    await rt.mutateTeam(where.teamId, (team) => {
      const record = isRecord(team?.agents?.[where.agentId]) ? team.agents[where.agentId] : undefined
      if (record === undefined || record.status === 'removed') return
      if (!shouldClearBlock(record, { stopped: true })) return
      const kinds = []
      if (isRecord(record.blocked)) kinds.push('blocked')
      if (isRecord(record.paused)) kinds.push('paused')
      if (kinds.length === 0) return
      const next = { ...record }
      delete next.blocked
      delete next.paused
      team.agents[where.agentId] = next
      clearedBy = kinds.join('+')
    })
  } catch {
    return null
  }
  return clearedBy
}

/**
 * 把一条失败的任务落成 `failed`，并把它那条 work 收掉。
 *
 * 只在任务仍然是开放态、且没被别的路径结算过时动手（幂等）。
 *
 * @param {object} rt
 * @param {object} input
 * @param {string} input.teamId
 * @param {string} input.agentId
 * @param {string} input.sessionId
 * @param {string} input.message
 * @param {string | null} input.code
 * @returns {Promise<{ failed: string[], skipped: string | null }>}
 */
export async function failOpenTasksOf(rt, { teamId, agentId, sessionId, message, code, stack = null }) {
  const failed = []
  if (typeof rt?.mutateTeam !== 'function') return { failed, skipped: 'no-mutate' }

  /**
   * ★ P2：先分类，再决定"要不要动这个成员"（规格 §12.1）。
   *
   * 以前这里一律只把任务落 `failed`。那对"模型抛了个真错误"是对的，但它把两件完全
   * 不同的事混成一件：**没配 key**（重试一万次也一样，灌进去只烧额度）与**限流**
   * （等一会就好）。分类见 `lib/failure-class.js`；这里只负责按结论动手。
   */
  const verdict = classifyFailure({ message, code })
  const blockMember = shouldBlockMember(verdict.class)
  const pauseMember = shouldPauseMember(verdict.class)
  const failureCode = failureCodeOf(verdict.class)

  /** 要在锁外结算的 work（锁内回调是同步的）。 */
  const works = []
  let skipped = null
  /** 成员真的被标成 blocked / paused 了吗（调用方据此决定要不要叫醒）。 */
  let memberBlocked = false
  let memberPaused = false
  try {
    await rt.mutateTeam(teamId, (team) => {
      const tasks = isRecord(team?.tasks) ? team.tasks : {}
      for (const task of Object.values(tasks)) {
        if (!isRecord(task) || task.assignee !== agentId) continue
        if (!OPEN_STATUSES.has(task.status)) continue
        // 只收**这条会话**上的任务：同一成员可能有别的会话正在正常跑。
        // `sessionId` 为 null 的老记录也收（它们是"派了但没记会话"的半截态）。
        const taskSession = typeof task.sessionId === 'string' ? task.sessionId : null
        if (taskSession !== null && taskSession !== sessionId) continue
        task.status = 'failed'
        task.failure = {
          code: failureCode,
          message,
          hostCode: code,
          failureClass: verdict.class,
          detail: verdict.detail,
          at: Date.now(),
          // ★ 宿主给的栈（有就留）：`message` 只说"读 undefined 的 kind"，说不了"在哪"。
          //   没有栈时**不写这个键** —— 宿主的工具结果要过 lossless JSON 校验，
          //   `stack: undefined` 会让整条结果非法（真机踩过，见 member.js 的注释）。
          ...(filled(stack) ? { stack } : {}),
        }
        // 清掉令牌：之后任何迟到的 `team_update` 都会被判 stale，不会把终态改回去。
        task.attemptId = null
        task.updatedAt = Date.now()
        failed.push(task.id)
        const workId = isRecord(task.outgoing) && typeof task.outgoing.workId === 'string' ? task.outgoing.workId : null
        if (workId !== null) works.push(workId)
      }
      // ★ 这一轮已经判失败、名额也放出来了：成员状态跟着回落（用户 2026-12-04：
      //   架构师没活却报"正在干活"）。失败在这里是最典型的"永远等不到 team_update"
      //   的路径 —— 那一轮根本没能跑起来，没有任何东西会去写 `idle`。
      //   按名下任务回算，并发 > 1 时还有别的活在跑就不动它。
      const record = isRecord(team?.agents?.[agentId]) ? team.agents[agentId] : undefined
      if (record !== undefined && record.status !== 'removed') {
        const base = { ...record, status: statusFromTasks(team, agentId) }
        if (blockMember) {
          // 只有用户能修：标一个**可解除**的阻塞（不是停用，也不是删掉 —— 规格 §12.1
          // 最后一行要求"用户修好即自愈"，所以它必须是一个能清的标记）。
          team.agents[agentId] = {
            ...base,
            blocked: { reason: verdict.detail, message, at: Date.now() },
          }
          memberBlocked = true
        } else if (pauseMember) {
          // 模型跑飞：标"暂停"等人点继续，但不阻塞 —— 它自己的问题，不是用户没配东西。
          team.agents[agentId] = {
            ...base,
            paused: { reason: verdict.detail, message, at: Date.now() },
          }
          memberPaused = true
        } else if (base.status !== record.status) {
          team.agents[agentId] = base
        }
      }
    })
  } catch (error) {
    return { failed, skipped: String(error?.message ?? error), verdict, memberBlocked, memberPaused }
  }

  // 锁外结算 work：不结算的话它会永远 `running`，对账会一直看见它。
  if (works.length > 0) {
    let db = null
    try {
      db = typeof rt.db === 'function' ? await rt.db() : rt.db
    } catch {
      db = null
    }
    for (const workId of works) {
      try {
        if (db === null || typeof db.settleWork !== 'function') continue
        const current = typeof db.getWork === 'function' ? await db.getWork(workId) : null
        const settled = current === null
          || (current.status !== 'done' && current.status !== 'failed' && current.status !== 'stopped')
        if (settled) await db.settleWork(workId, { status: 'failed', summary: message })
      } catch {
        // 收不掉交给对账；名册已经是 failed。
      }
    }
  }
  return { failed, skipped, verdict, memberBlocked, memberPaused }
}

// ---------------------------------------------------------------------------
// 停滞收尾：投递成立、模型读到了，但**这一轮根本没跑**
// ---------------------------------------------------------------------------

/**
 * 一条"跑不动"的开放任务要过多久才算停滞（默认 10 分钟）。
 *
 * ## 这一档防的是什么（真机现场，2026-12-07）
 *
 * 真实团队里的一条审查任务卡了整整一小时，账本上的证据链是**完整且矛盾**的：
 *
 * ```
 * 信箱: deliveredAt=21:07:52.972  ackedAt=21:07:53.454   ← 投递成立，模型也读到了
 * work: status=running  activeTurn=null
 * 会话日志: 只有 1 行 `session` 头，isSeeded=false         ← 这一轮从来没开跑
 * 任务:   status=in_progress   （一小时后仍然是）
 * ```
 *
 * 也就是说：宿主接受了这条消息、模型也把它读进了上下文，**然后什么都没有发生**，
 * 连 `turn/end` 都没有。而 {@link failOpenTasksOf} 只在**收到** `turn/end` 时动作 ——
 * 没有事件就没有收尾，任务永远 `in_progress`，那个 Bot 的并发名额被永久占住。
 *
 * 这不是"模型慢"：10 分钟足够任何一次正常推理跑完并被 `turn/end` 记下来。所以判据是
 * **时间 + 没有任何进展**，不是"猜它死了"。
 */
export const STALL_THRESHOLD_MS = 10 * 60 * 1000

/**
 * 判断一条开放任务是不是**停滞**了（纯函数，不读盘、不写盘）。
 *
 * ## 为什么需要三个证据，而不是一个
 *
 * | 只看 | 会误判成停滞的 | 后果 |
 * |---|---|---|
 * | 只看"任务还是 in_progress" | 正在跑的活 | 把真活砍掉 |
 * | 只看"会话没新事件" | 模型正在长时间推理（一轮里没有事件） | 同上 |
 * | 只看"时间超过 N 分钟" | 排队很久但刚轮到的活 | 同上 |
 *
 * 所以三个都要：**投递成立**（有 `deliveredAt`）、**入模已确认**（有 `ackedAt`）、
 * **超过阈值没有任何进展**。三个同时成立时，"这一轮没跑"是唯一解释 —— 因为如果它跑了，
 * 要么会写事件、要么会结束。
 *
 * 没有 `ackedAt` 的**不收**：那一档是"投出去了但模型可能没读到"，属于重启对账的
 * `needs_verification`（规格 §5.3 明确要求**不自动重投**，也就**不自动判死**）。
 *
 * @param {object} input
 * @param {object} input.task - 名册上的任务记录。
 * @param {{ deliveredAt: number | null, ackedAt: number | null } | null} input.inbox
 *   这一单信箱里**最年轻**那封的状态（没有信就传 `null`）。
 * @param {number} input.now - 现在（毫秒）。
 * @param {number} [input.thresholdMs] - 阈值，默认 {@link STALL_THRESHOLD_MS}。
 * @returns {{ stalled: boolean, reason: string, idleMs: number | null }}
 */
export function stallOf({ task, inbox, now, thresholdMs } = {}) {
  if (!isRecord(task)) return { stalled: false, reason: 'no-task', idleMs: null }
  if (!OPEN_STATUSES.has(task.status)) return { stalled: false, reason: 'not-open', idleMs: null }
  if (!isRecord(inbox)) return { stalled: false, reason: 'no-inbox', idleMs: null }
  const deliveredAt = Number.isFinite(inbox.deliveredAt) ? inbox.deliveredAt : null
  const ackedAt = Number.isFinite(inbox.ackedAt) ? inbox.ackedAt : null
  if (deliveredAt === null) return { stalled: false, reason: 'not-delivered', idleMs: null }
  // ★ 没入模确认的一律交给重启对账那一档：那是"可能投了可能没投"，不是"确定卡住了"。
  if (ackedAt === null) return { stalled: false, reason: 'not-acked', idleMs: null }
  const threshold = Number.isFinite(thresholdMs) && thresholdMs > 0 ? thresholdMs : STALL_THRESHOLD_MS
  // 最后一次有进展的时刻：投递 → 入模 → 任务自己的 `updatedAt`，取最晚的。
  const lastProgress = Math.max(deliveredAt, ackedAt, Number.isFinite(task.updatedAt) ? task.updatedAt : 0)
  const idleMs = now - lastProgress
  // 时钟回拨（另一台机器写的名册 / NTP 跳变）：不判停，交给下一次扫描。
  if (idleMs < 0) return { stalled: false, reason: 'clock-skew', idleMs }
  if (idleMs < threshold) return { stalled: false, reason: 'still-fresh', idleMs }
  return { stalled: true, reason: 'stalled', idleMs }
}

/**
 * 把**停滞**的开放任务收成 `failed`，并结算它的 work（释放并发名额）。
 *
 * ## 与 {@link failOpenTasksOf} 的分工
 *
 * 那一个处理"收到了报错信号"；这一个处理"**永远不会有信号**"。其余动作刻意保持一致：
 * 都落 `failed`、都清 `attemptId`、都结算 work，所以下游（面板、依赖它的任务、
 * `statusFromTasks`）不需要区分这两条路。
 *
 * ## 为什么不标 `blocked`
 *
 * 分类出的 `needs-user` 才需要人去修。这里**认不出原因**（我们只知道"它没跑"，
 * 不知道是宿主吞了 turn、还是进程在那一秒被挂起），按 `failure-class.js` 的既定纪律
 * （认不出来 → `unknown` → 最保守，不惩罚成员）只让这一条任务失败，**不动成员状态**。
 * 但会让分子回落成 `idle`：名额必须放出来，否则下一句话永远排队。
 *
 * @param {object} rt
 * @param {object} input
 * @param {string} input.teamId
 * @param {string} input.agentId
 * @param {object[]} input.tasks - 要收的任务记录（调用方已判过 {@link stallOf}）。
 * @param {number} input.idleMs - 用来写进失败原因（"多久没有动静"）。
 * @returns {Promise<{ failed: string[], skipped: string | null }>}
 */
export async function failStalledTasks(rt, { teamId, agentId, tasks, idleMs }) {
  const failed = []
  if (typeof rt?.mutateTeam !== 'function') return { failed, skipped: 'no-mutate' }
  const ids = new Set((Array.isArray(tasks) ? tasks : []).map((task) => task?.id).filter((id) => typeof id === 'string'))
  if (ids.size === 0) return { failed, skipped: null }

  const minutes = Math.max(1, Math.round((Number.isFinite(idleMs) ? idleMs : 0) / 60_000))
  const message = `这一轮在 ${minutes} 分钟里没有任何进展：消息已投递、模型也读到了，但既没有跑完也没有报错`
    + '（宿主没有给出 turn/end）。已自动判失败并释放并发名额 —— 这句话可以重发。'
  /** 锁外结算的 work。 */
  const works = []
  try {
    await rt.mutateTeam(teamId, (team) => {
      for (const id of ids) {
        const task = isRecord(team?.tasks?.[id]) ? team.tasks[id] : undefined
        // 锁内复核：这一轮可能刚好在两次扫描之间跑完了（`turn/end` 到达 → 已结算）。
        if (task === undefined || !OPEN_STATUSES.has(task.status)) continue
        task.status = 'failed'
        task.failure = {
          code: 'stalled',
          message,
          hostCode: null,
          failureClass: 'unknown',
          detail: '任务在途但长时间没有任何进展：已自动收尾，不动成员状态（认不出原因就不惩罚成员）。',
          at: Date.now(),
          idleMs: Number.isFinite(idleMs) ? idleMs : null,
        }
        task.attemptId = null
        task.updatedAt = Date.now()
        failed.push(id)
        const workId = isRecord(task.outgoing) && typeof task.outgoing.workId === 'string' ? task.outgoing.workId : null
        if (workId !== null) works.push(workId)
      }
      // 名额要放出来（不然下一句话永远排队）。只按**名下剩下的任务**回算状态。
      const record = isRecord(team?.agents?.[agentId]) ? team.agents[agentId] : undefined
      if (record !== undefined && record.status !== 'removed') {
        const next = statusFromTasks(team, agentId)
        if (next !== record.status) team.agents[agentId] = { ...record, status: next }
      }
    })
  } catch (error) {
    return { failed, skipped: String(error?.message ?? error) }
  }

  if (works.length > 0) {
    let db = null
    try {
      db = typeof rt.db === 'function' ? await rt.db() : rt.db
    } catch {
      db = null
    }
    for (const workId of works) {
      try {
        if (db === null || typeof db.settleWork !== 'function') continue
        const current = typeof db.getWork === 'function' ? await db.getWork(workId) : null
        const settled = current === null
          || (current.status !== 'done' && current.status !== 'failed' && current.status !== 'stopped')
        if (settled) await db.settleWork(workId, { status: 'failed', summary: message })
      } catch {
        // 收不掉交给对账；名册已经是 failed。
      }
    }
  }
  return { failed, skipped: null }
}