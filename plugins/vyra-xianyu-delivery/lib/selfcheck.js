// 自检日志：什么时候跑的、结果如何。面板与通知都读它。
//
// 为什么要单独记：DSH 的 agent 链路在某次升级后可能悄悄失效（handle 形状变了、
// 工具注册不上），表现是「AI 一条都不回」。靠人发现太晚，所以每天自检一次。

export const SELFCHECK_SETTING = 'selfcheck.last'

/**
 * 算下一次自检要不要跑。
 *
 * @param {{ lastAt?: string|number, now?: number, intervalMs?: number }} args
 * @returns {boolean}
 */
export function shouldSelfCheck({ lastAt = 0, now = Date.now(), intervalMs = 24 * 60 * 60 * 1000 } = {}) {
  const at = typeof lastAt === 'number' ? lastAt : Date.parse(String(lastAt || '').replace(' ', 'T'))
  if (!Number.isFinite(at) || at <= 0) return true
  return now - at >= intervalMs
}

/**
 * 把一次自检结果压成一条可读的通知正文。
 *
 * @param {{ ok: boolean, reason?: string, detail?: string, model?: string }} result
 */
export function formatSelfCheck(result = {}) {
  if (result.ok) return `自检通过${result.model ? `（${result.model}）` : ''}`
  const why = [result.reason, result.detail].filter(Boolean).join('：')
  return `自检失败：${why || '未知原因'}。AI 客服可能回不了消息，请检查「客服」页的模型与 Agent。`
}
