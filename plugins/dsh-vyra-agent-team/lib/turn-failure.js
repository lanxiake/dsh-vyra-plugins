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

const filled = (value) => typeof value === 'string' && value.trim() !== ''
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 会占着名额、且需要收尾的任务状态。 */
const OPEN_STATUSES = new Set(['claimed', 'in_progress'])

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
  }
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
export async function failOpenTasksOf(rt, { teamId, agentId, sessionId, message, code }) {
  const failed = []
  if (typeof rt?.mutateTeam !== 'function') return { failed, skipped: 'no-mutate' }

  /** 要在锁外结算的 work（锁内回调是同步的）。 */
  const works = []
  let skipped = null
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
          code: 'turn-error',
          message,
          hostCode: code,
          at: Date.now(),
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
        const next = statusFromTasks(team, agentId)
        if (record.status !== next) team.agents[agentId] = { ...record, status: next }
      }
    })
  } catch (error) {
    return { failed, skipped: String(error?.message ?? error) }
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
  return { failed, skipped }
}