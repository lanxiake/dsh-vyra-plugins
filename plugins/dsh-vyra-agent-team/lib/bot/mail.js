/**
 * 派活回执的判活（M2 / 设计 2026-12-02-bot-first-class 附录 D.1、反思 C.2）。
 *
 * ## 它防的是什么
 *
 * 派单是两步：① 落盘 `claimed`；② 锁外投递 `followup`。投递的内容会进 Bot 的队列，
 * 但**它可能在 Bot 看到之前就失效了**：
 *
 * ```
 * 10:00 派 k_1 给 Bob（att_1），投递成功
 * 10:01 Bob 做完，k_1 结算为 completed
 * 10:02 用户改派 k_1 给 Carol（att_2）
 * 10:03 Bob 的队列里那封"去做 k_1"才被处理 ← 它会再去做一遍
 * ```
 *
 * DS-BOT 用 `isCurrentMail`（`mailbox.js:7-20`）挡这个窗口；并发一开，窗口会变大。
 *
 * ## 判据是"代号"，不是时间
 *
 * `attemptId` 每派一次就换一个。回执里带的是**派的时候**那一代；
 * 只要任务当前代不是它，这封就已经过期。用时间戳猜不可靠 —— 时钟会跳、任务可能很快完成。
 *
 * @module dsh-vyra-agent-team/bot/mail
 */

/** 投递中或正在跑：这两个状态才可能"还没看到这封"。 */
const DELIVERABLE = new Set(['claimed', 'in_progress'])

const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 这封回执现在还该不该投？
 *
 * @param {object|undefined} task - 任务当前的那份记录（结算后 status 就变了）
 * @param {{ attemptId?: string }} delivery - 回执里带的那一代
 * @returns {boolean}
 */
export function isCurrentDelivery(task, delivery = {}) {
  if (task === null || typeof task !== 'object') return false
  // ① 结算了的活不该再叫醒任何人去做
  if (!DELIVERABLE.has(task.status)) return false
  // ② 换代了：这封说的是旧那一代
  const current = filled(task.attemptId) ? task.attemptId : null
  const sent = filled(delivery?.attemptId) ? delivery.attemptId : null
  if (current !== null && sent !== null && current !== sent) return false
  if (current !== null && sent === null) return false // 代号化派单却收到无代号的回执 → 不可信
  return true
}

/**
 * 回执正文的溯源头：让模型一眼认出"这是哪条活、第几代"。
 *
 * 与 DS-BOT 的 `[Source task X, attempt_id Y, status=Z]` 同义（`mailbox.js:23-27`）。
 *
 * @param {{ taskId: string, attemptId?: string|null, subject?: string }} input
 * @returns {string}
 */
export function deliveryHeader({ taskId, attemptId, subject } = {}) {
  const parts = [`任务 ${taskId}`]
  if (filled(attemptId)) parts.push(`第 ${attemptId} 代`)
  if (filled(subject)) parts.push(`「${subject}」`)
  return `[${parts.join('，')}]`
}