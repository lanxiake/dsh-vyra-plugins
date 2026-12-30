// AI Agent 页的两件小算术：**用量统计**（token 与耗时）与**一轮的判定**。
//
// 这两样都是纯函数（没有 React、没有网络），页面的「本次 / 累计」与「还在不在跑」都只从
// 这里取——两处各算一遍，就会出现「消息上写着 1.2s、顶部写着 2.4s」这种对不上的数。

// 一个非负整数；不是就 `null`（**不补 0**：服务商没返回不等于 0）。**非导出**，上面留空行。
function count(value) {
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
}

/**
 * 一条消息 / 一轮的用量。
 *
 * @param {{ inputTokens?: number, outputTokens?: number, totalTokens?: number, elapsedMs?: number }} usage
 * @returns {{ inputTokens: number, outputTokens: number, totalTokens: number, elapsedMs: number } | null}
 *   `null` = 什么都没有（页面不画那一行，而不是画一排 0）
 */
export function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return null
  const inputTokens = count(usage.inputTokens)
  const outputTokens = count(usage.outputTokens)
  const totalTokens = count(usage.totalTokens) ?? (inputTokens !== null || outputTokens !== null
    ? (inputTokens ?? 0) + (outputTokens ?? 0)
    : null)
  const elapsedMs = count(usage.elapsedMs)
  if (inputTokens === null && outputTokens === null && totalTokens === null && elapsedMs === null) return null
  return {
    inputTokens: inputTokens ?? 0,
    outputTokens: outputTokens ?? 0,
    totalTokens: totalTokens ?? 0,
    elapsedMs: elapsedMs ?? 0,
  }
}

/** 把两份用量加起来（都认不出就是 `null`）。 */
export function addUsage(left, right) {
  const a = normalizeUsage(left)
  const b = normalizeUsage(right)
  if (!a) return b
  if (!b) return a
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    elapsedMs: a.elapsedMs + b.elapsedMs,
  }
}

/**
 * 一份对话的累计用量（`{ usage, turns }`）。
 *
 * 只算**助手**消息上的用量：用户消息没有 token 可言。`turns` 是「说过几轮」（有用户消息的
 * 那几条有对话的才算一轮——一条助手消息不接在任何用户话后面，是工具跑完自己接的话）。
 */
export function conversationUsage(conversation) {
  const messages = Array.isArray(conversation?.messages) ? conversation.messages : []
  let usage = null
  let turns = 0
  for (const message of messages) {
    if (message?.role === 'user') turns += 1
    if (message?.role === 'assistant') usage = addUsage(usage, message.usage)
  }
  return { usage: usage ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0, elapsedMs: 0 }, turns }
}

/** `12.3s` / `1m 05s` / `820ms`。 */
export function durationLabel(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  if (ms < 1_000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`
  const total = Math.round(ms / 1_000)
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`
}

/** `1234` → `1,234`；`12345` → `1.2万`（token 数常常上万，读起来费劲）。 */
export function tokenLabel(tokens) {
  const value = count(tokens)
  if (value === null) return ''
  if (value < 10_000) return value.toLocaleString('en-US')
  return `${(value / 10_000).toFixed(1)}万`
}

/**
 * 这一轮还在不在跑。
 *
 * 判据只有一条：**最后一条消息是助手，而且它还没结束**（`status === 'streaming'`）。
 * 不拿「请求在途」当判据：`agent.session.send` 投递成功就回来了，之后这一轮还长得多。
 *
 * @param {object} conversation
 * @param {{ status?: string } | null} [live] `agent.session.read` 的 `{ status }`
 */
export function turnState(conversation, live) {
  const messages = Array.isArray(conversation?.messages) ? conversation.messages : []
  const last = messages[messages.length - 1] ?? null
  if (!last) return 'empty'
  if (last.role !== 'assistant') return 'waiting'
  if (last.status === 'streaming') return live?.status === 'waiting' ? 'waiting' : 'running'
  // 下一句已经排进 DSH，但这一帧读到的仍是上一轮的结尾。
  if (live?.status === 'running') return 'running'
  if (last.status === 'stopped') return 'stopped'
  if (last.status === 'error') return 'error'
  return 'idle'
}

/** 一轮正在跑时的提示语（按状态）。 */
export const TURN_LABELS = Object.freeze({
  empty: '',
  waiting: '正在等 Agent 回应…',
  running: '正在回答…',
  idle: '',
  stopped: '已停止',
  error: '这一轮出错了',
})
