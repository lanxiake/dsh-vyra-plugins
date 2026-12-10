// 通道故障分类与退避。
//
// 现场问题：通道断了就 2^n 一路重连，最后停在 15 秒一次，不区分「网络抖一下」
// 和「登录态没了」。后者重连一万次也没用，只会把账号往上撞风控。
//
// 纯函数：输入故障计数，输出该等多久、要不要停下来通知卖家。

/** 认证类故障：登录失效 / token 过期 / 被顶号 / 风控拦截。重连无意义。 */
const AUTH_PATTERN = /登录|token|login|未登录|失效|superseded|顶替|风控|RGV587|FAIL_SYS|validate|unauthor/i
/** 网络类故障：进程退出、超时、连接被重置。重连有意义。 */
const NETWORK_PATTERN = /timeout|超时|socket|ECONNRESET|EPIPE|ETIMEDOUT|exited|spawn|网络|connect/i

/** 连续多少次短命连接就判定「通道不稳定」，停下来通知卖家。 */
export const STORM_THRESHOLD = 5
/** 短命连接的定义：连上不到 30 秒就断。 */
export const SHORT_CONN_MS = 30_000
/** 判定不稳定之后停多久不再重连。 */
export const CIRCUIT_OPEN_MS = 15 * 60 * 1000

/**
 * @param {string} message 进程 exit / error 带出来的原因
 * @returns {'auth'|'network'|'unknown'}
 */
export function classifyFailure(message) {
  const text = String(message || '')
  if (AUTH_PATTERN.test(text)) return 'auth'
  if (NETWORK_PATTERN.test(text)) return 'network'
  return 'network'
}

/**
 * 第 n 次重连要等多久（毫秒）。带抖动，避免多实例同时撞。
 *
 * 认证类：封顶 90 秒，且调用方应该在达到上限后停止重连改为通知，
 * 因为登录失效重连不会自愈。网络类：封顶 30 秒。
 */
export function backoffDelay({ attempt = 1, kind = 'network', jitter = Math.random, cap = null } = {}) {
  const n = Math.max(1, Math.floor(Number(attempt) || 1))
  const ceiling = cap ?? (kind === 'auth' ? 90_000 : 30_000)
  const base = Math.min(2 ** (n - 1) * 1000, ceiling)
  const jittered = base * (1 + Number(jitter()) * 0.3)
  return Math.min(Math.round(jittered), ceiling + Math.round(ceiling * 0.3))
}

/**
 * 短连接风暴检测：连上不到 30 秒就断，300 秒内累计 5 次 → 判定不稳定。
 *
 * @param {number[]} disconnects 最近几次短命断连的时间戳（毫秒）
 * @param {number} now
 * @returns {{ storm: boolean, recent: number[] }}
 */
export function detectStorm(disconnects, now, { threshold = STORM_THRESHOLD, windowMs = 5 * 60_000 } = {}) {
  const recent = (disconnects || []).filter((at) => Number(at) > now - windowMs)
  return { storm: recent.length >= threshold, recent }
}
