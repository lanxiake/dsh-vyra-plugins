/**
 * 稳定逻辑地址（M1 / 设计 2026-12-02-bot-first-class §3.1）。
 *
 * ## 为什么需要"地址"而不是直接用 sessionId
 *
 * 会话会在长对话时搬家（compaction / 分段）。如果路由按 `sessionId` 认人，一搬家就全乱。
 * 逻辑地址把这个易变的东西**抽象掉**：
 *
 * ```
 * foreground:<botId>   → Bot 的主对话（它当前那条会话）
 * task:<taskId>        → 一条任务（它的会话换过几次都不影响）
 * ```
 *
 * 这与 DS-BOT `threads.js:160-194` 同义：
 *
 * ```js
 * export const foregroundAddress = botId => `foreground:${botId}`
 * export const taskAddress = taskId => `task:${taskId}`
 * ```
 *
 * @module dsh-vyra-agent-team/bot/address
 */

const FOREGROUND_PREFIX = 'foreground:'
const TASK_PREFIX = 'task:'

/**
 * 非空字符串。
 * @param {unknown} value
 * @returns {boolean}
 */
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * Bot 的主对话地址。
 *
 * @param {unknown} botId
 * @returns {string | undefined} 空 id 时 `undefined`（不编一个假地址）
 */
export function foregroundAddress(botId) {
  return filled(botId) ? `${FOREGROUND_PREFIX}${botId}` : undefined
}

/**
 * 一条任务的地址。
 *
 * 幂等：已经带前缀的不会被加上第二个（DS-BOT 同样防御过 —— 调用方偶尔会把地址
 * 和 id 混着传，加两次前缀会得到一个永远解析不到的值）。
 *
 * @param {unknown} taskId
 * @returns {string | undefined}
 */
export function taskAddress(taskId) {
  if (!filled(taskId)) return undefined
  return taskId.startsWith(TASK_PREFIX) ? taskId : `${TASK_PREFIX}${taskId}`
}

/**
 * 解析地址。
 *
 * **畸形输入一律 `undefined`，不抛**：地址来自调用方（工具参数、事件载荷），
 * 一个奇怪的字符串不该让一次投递崩掉。
 *
 * @param {unknown} address
 * @returns {{ kind: 'foreground', botId: string } | { kind: 'task', taskId: string } | undefined}
 */
export function parseAddress(address) {
  if (typeof address !== 'string' || address === '') return undefined
  if (address.startsWith(FOREGROUND_PREFIX)) {
    const botId = address.slice(FOREGROUND_PREFIX.length)
    return filled(botId) ? { kind: 'foreground', botId } : undefined
  }
  if (address.startsWith(TASK_PREFIX)) {
    const taskId = address.slice(TASK_PREFIX.length)
    return filled(taskId) ? { kind: 'task', taskId } : undefined
  }
  return undefined
}