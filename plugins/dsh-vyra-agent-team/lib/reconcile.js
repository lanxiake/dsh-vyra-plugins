/**
 * 重启对账（P2 / 规格 §5.3 与 §11.2）：把"这个洞到底有没有漏"判成四种结论。
 *
 * ## 为什么需要一个独立的判定模块
 *
 * 三个时间戳各证明一件事，而**它们之间的缝隙就是重启后所有误判的来源**：
 *
 * | 账上状态 | 已经证明的 | 还没证明的 |
 * |---|---|---|
 * | `claimed_at` 有 | 我们决定给它了 | 宿主收没收到 |
 * | `claimed_at` + `delivered_at` | 宿主收下了 | **模型读到没有** |
 * | 三者齐 | 模型真的读到了 | —— |
 *
 * 进程死在不同位置，重启后看到的就是这三种形状之一。规格 §5.3 对每一种给了明确处置：
 *
 * ```
 * 1. acked_at 非空               → adopt_live（它真的被读到了，不要动）
 * 2. delivered_at 有、acked_at 无 → needs_verification（可能投出去了，可能没有）
 * 3. claimed_at 有、delivered_at 无 → requeue（上一轮投递被打断，信还在）
 * ```
 *
 * ## 为什么"2"不写成 requeue
 *
 * 宿主对我们的消息**没有跨投递去重**（`lib/delivery.js` 模块注释第 4 条）。按 2 重投一次的
 * 代价是模型看到两遍同样的指令；而按 2 停下来的代价只是一条提示等人看。规格 §5.3 的
 * fail-closed 原则与这里一致：**宁可停在 needs_verification，也别重跑。**
 *
 * 规格还给了一条降级说明：rc.5 上没有公开的"查询 DSH 投递状态"接口，所以"2"一律判
 * `needs_verification`，不去猜。
 *
 * ## 为什么"1"要**再确认一次活体会话**
 *
 * `acked_at` 只证明"这条消息进过模型的上下文"，不证明"那个会话现在还活着"。进程重启后
 * 会话可能已经不在。所以 adopt_live 还要一个**独立**的活体判据；拿不到活体证据时
 * **不 adopt**，退成 `needs_verification` —— 与调度器 `mayWake` 同一条纪律
 * （"问不出来"不等于"能跑"）。
 *
 * 注意：会话 id **不在 work 上**，它在名册里那条任务的 `sessionId`。所以由调用方传进来。
 *
 * @module dsh-vyra-agent-team/reconcile
 */

const filled = (value) => typeof value === 'string' && value.trim() !== ''
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 一条投递的四种结论（前三个名字取自规格 §5.3 原文）。 */
export const RECONCILE_VERDICT = Object.freeze({
  /** 模型真的读到了，而且会话还活着：不要动它。 */
  ADOPT_LIVE: 'adopt_live',
  /** 投递成立、入模未证实：fail-closed，交给人看。 */
  NEEDS_VERIFICATION: 'needs_verification',
  /** 上一次投递根本没成立：信还在，重新排队。 */
  REQUEUE: 'requeue',
  /** 已经结算 / 不该动它：什么都不做。 */
  LEAVE: 'leave',
})

/** 判"这条 work 是不是已经结算过"（终态就不再对账）。 */
const SETTLED = Object.freeze(['done', 'failed', 'stopped', 'cancelled'])

/**
 * 判一条 work 在重启之后该怎么处置。
 *
 * @param {object} input
 * @param {object | null} input.work - 账本里的 work。
 * @param {object[]} input.inboxRows - 它的全部 inbox 行（`db.__inboxRows` 的形状）。
 * @param {string | null} [input.sessionId] - 这条 work 对应的会话（名册里任务的 `sessionId`）。
 * @param {(sessionId: string) => (object | null | undefined)} [input.liveOf] - 活体会话查询。
 *   不给 / 抛错 / 回空 → 视为"问不出来"，adopt_live 会因此降级。
 * @returns {{ verdict: string, reason: string, detail: string, requestRow: object | null }}
 */
export function reconcileWork({ work, inboxRows, sessionId = null, liveOf }) {
  const rows = Array.isArray(inboxRows) ? inboxRows : []
  // 只看**请求**那一行：note / reply 是我们自己追加的说明，不代表一次投递。
  const request = rows.find((row) => isRecord(row) && row.kind === 'request') ?? null
  if (request === null) {
    return {
      verdict: RECONCILE_VERDICT.LEAVE,
      reason: 'no-request',
      detail: '这条 work 上没有 request 行：不是一次派活，没有可对账的投递。',
      requestRow: null,
    }
  }
  if (!isRecord(work) || !filled(work.id)) {
    return {
      verdict: RECONCILE_VERDICT.LEAVE,
      reason: 'no-work',
      detail: '账上找不到这条 work。',
      requestRow: request,
    }
  }
  // 已经结算的活不再对账：迟到的结论不许复活它（与 `settleWork` 同一条纪律）。
  if (SETTLED.includes(work.status)) {
    return {
      verdict: RECONCILE_VERDICT.LEAVE,
      reason: 'settled',
      detail: `这条 work 已经是 ${work.status}：不再对账。`,
      requestRow: request,
    }
  }

  const acked = request.ackedAt !== null && request.ackedAt !== undefined
  const delivered = request.deliveredAt !== null && request.deliveredAt !== undefined
  const claimed = request.claimedAt !== null && request.claimedAt !== undefined

  // ① 入模确认过：模型真的读到了。
  if (acked) {
    let live
    try {
      live = filled(sessionId) && typeof liveOf === 'function' ? liveOf(sessionId) : null
    } catch {
      live = null
    }
    if (live !== null && live !== undefined) {
      return {
        verdict: RECONCILE_VERDICT.ADOPT_LIVE,
        reason: 'acked-and-live',
        detail: `上一条投递已被模型读到，且会话 ${sessionId} 还活着：接管它，不要重投。`,
        requestRow: request,
      }
    }
    return {
      verdict: RECONCILE_VERDICT.NEEDS_VERIFICATION,
      reason: 'acked-but-session-gone',
      detail: filled(sessionId)
        ? `上一条投递已被模型读到，但会话 ${sessionId} 已经不在了：那条活没有结果，判失败而不是重投。`
        : '上一条投递已被模型读到，但这单没记下会话 id：无法确认它是否还在跑。',
      requestRow: request,
    }
  }

  // ② 投递成立、入模未证实：fail-closed。
  if (delivered) {
    return {
      verdict: RECONCILE_VERDICT.NEEDS_VERIFICATION,
      reason: 'delivered-not-acked',
      detail: '宿主收下了这条消息，但没有证据表明模型读到过它。宿主没有跨投递去重，重投会让模型看两遍。',
      requestRow: request,
    }
  }

  // ③ 拿了租约、投递没成立：信还在，重新排队。
  if (claimed) {
    return {
      verdict: RECONCILE_VERDICT.REQUEUE,
      reason: 'claimed-not-delivered',
      detail: '上一轮拿到租约就中断了，这条信从没到过宿主：可以安全地重新排队。',
      requestRow: request,
    }
  }

  // 都没发生：它本来就在队列里等，什么都没坏。
  return {
    verdict: RECONCILE_VERDICT.LEAVE,
    reason: 'never-claimed',
    detail: '这条 work 还没被任何一轮派单碰过：它在队列里正常等待。',
    requestRow: request,
  }
}
