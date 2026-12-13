/**
 * 闲置会话释放（P2 / 规格 §11.2 的 Q1、风险登记 R4）。
 *
 * ## 为什么需要它
 *
 * 规格 R4 的原话："常驻会话数多时内存/上下文成本 —— 大团队不可用"。一个团队跑满一周之后，
 * 每派过一条任务就留下一条 `agent-team-task-<taskId>` 会话，几十条躺在那儿，每条都带着
 * 自己的上下文与工具面。宿主不会替我们收。
 *
 * ## 判据为什么不能只看"多久没动"
 *
 * 一条会话"闲置"有三种完全不同的成因，处置也不同：
 *
 * | 成因 | 该不该收 | 为什么 |
 * |---|---|---|
 * | 任务早已结束，会话还挂着 | **该收** | 它不会再被派活，留着只占内存 |
 * | 任务还在跑（`in_progress`） | **绝不收** | 收掉 = 把正在干的活掐死 |
 * | 名册说空闲，但账上有 `running` 的 work | **绝不收** | 名册的 `status` 会落后，账本不会 |
 *
 * 所以判据是**三个条件同时成立**：够久没动静 + 没有开放的活 + 不是主对话会话。
 *
 * ## 一个必须说清的安全边界：主对话会话永不释放
 *
 * 成员的前台会话（`agent.sessionId`）是用户与它日常对话的那一条。用户点进某个 Bot 看到
 * 的聊天记录就在这条会话里 —— 释放它等于**把聊天记录从界面上摘掉**，而用户对此毫不知情。
 *
 * 所以这里只释放**任务会话**（`agent-team-task-*`），主对话一律不动。数量增长的主要来源
 * 恰好也是任务会话，主对话每个成员只有一条 —— 收益最大、代价最小。
 *
 * @module dsh-vyra-agent-team/idle-sessions
 */

const filled = (value) => typeof value === 'string' && value.trim() !== ''
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 默认闲置阈值（Q1 的答案）。
 *
 * 为什么是 30 分钟：短于它，用户"去泡杯茶回来接着让这个 Bot 干活"就会被误收（收了要
 * 重物化，多几百毫秒，而且任务会话的上下文没了）；长于它，收益不明显（一个团队的会话
 * 数在半小时这个量级上才会显著堆积）。
 *
 * 这是**产品判断**，不是安全边界 —— 真正的安全边界在上面那三个条件。
 */
export const DEFAULT_IDLE_MS = 30 * 60 * 1000

/** 任务会话的 id 前缀（`lib/bot/spawn.js` 建出来的形状）。 */
const TASK_SESSION_PREFIX = 'agent-team-task-'

/**
 * 这条会话是不是**任务会话**（可以释放的那一类）。
 *
 * 主对话会话与任务会话的区别就在前缀：`spawnTaskSession` 建的是
 * `agent-team-task-<taskId>`，而 `materialize` 建的前台会话是别的形状。
 *
 * @param {unknown} sessionId
 * @returns {boolean}
 */
export function isTaskSession(sessionId) {
  return filled(sessionId) && sessionId.trim().startsWith(TASK_SESSION_PREFIX)
}

/**
 * 判一条任务会话该不该被释放。
 *
 * @param {object} input
 * @param {string} input.sessionId - 会话 id。
 * @param {number | null} input.lastActiveAt - 最后一次有动静的时刻（毫秒）。
 *   来源可以是任务/工作的 `updatedAt`；拿不到就传 `null`（→ **不释放**）。
 * @param {number} input.now - 现在（毫秒）。
 * @param {number} [input.idleMs] - 阈值，默认 {@link DEFAULT_IDLE_MS}。
 * @param {boolean} [input.openWork] - 账上是否还有指向它的、未结算的 work。
 * @param {boolean} [input.blockedMember] - 成员是否被标 `blocked` / `paused`。
 * @returns {{ release: boolean, reason: string, idleMs: number | null }}
 */
export function shouldReleaseSession(input) {
  const what = isRecord(input) ? input : {}
  const sessionId = what.sessionId
  const now = Number.isFinite(what.now) ? what.now : Date.now()
  const threshold = Number.isFinite(what.idleMs) && what.idleMs > 0 ? what.idleMs : DEFAULT_IDLE_MS

  // ① 只释放任务会话。主对话是用户能看见的那条，永远不动（见模块注释）。
  if (!isTaskSession(sessionId)) {
    return { release: false, reason: 'not-a-task-session', idleMs: null }
  }
  // ② 还有未结算的 work 指向它 → 它可能正在跑。绝不收。
  if (what.openWork === true) {
    return { release: false, reason: 'has-open-work', idleMs: null }
  }
  // ③ 成员被标了 blocked / paused → 用户可能正要回来修。这份上下文有用，先留着。
  if (what.blockedMember === true) {
    return { release: false, reason: 'member-blocked', idleMs: null }
  }
  // ④ 拿不到"最后动静"就不猜。宁可少收一条，不要误掐一条。
  const lastActiveAt = Number.isFinite(what.lastActiveAt) ? what.lastActiveAt : null
  if (lastActiveAt === null) {
    return { release: false, reason: 'no-activity-stamp', idleMs: null }
  }
  const idleMs = now - lastActiveAt
  // ⑤ 时间戳在未来（时钟回拨 / 写错）→ 当成"刚刚动过"，不收。
  if (idleMs < 0) {
    return { release: false, reason: 'clock-skew', idleMs }
  }
  if (idleMs < threshold) {
    return { release: false, reason: 'still-fresh', idleMs }
  }
  return { release: true, reason: 'idle', idleMs }
}

/**
 * 从一批候选里挑出该释放的。
 *
 * @param {Array<object>} candidates - 每项 {@link shouldReleaseSession} 的入参形状。
 * @param {{ now?: number, idleMs?: number }} [options]
 * @returns {{ release: Array<{ sessionId: string, idleMs: number }>, kept: Array<{ sessionId: string, reason: string }> }}
 */
export function pickReleasable(candidates, options = {}) {
  const release = []
  const kept = []
  const now = Number.isFinite(options?.now) ? options.now : Date.now()
  const idleMs = options?.idleMs
  for (const raw of Array.isArray(candidates) ? candidates : []) {
    if (!isRecord(raw)) continue
    const verdict = shouldReleaseSession({ ...raw, now, idleMs })
    const sessionId = typeof raw.sessionId === 'string' ? raw.sessionId : ''
    if (verdict.release) release.push({ sessionId, idleMs: verdict.idleMs ?? 0 })
    else if (sessionId !== '') kept.push({ sessionId, reason: verdict.reason })
  }
  return { release, kept }
}
