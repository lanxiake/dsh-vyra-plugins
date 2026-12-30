// `POST /api/wechat-live/rpc` 的页面侧封装。
//
// Host 侧契约（见 `plugins/vyra-wechat-local/lib/live/rpc.js`）：请求体 `{ op, args }`，
// 响应成功是 `{ ok: true, data }`，失败是 `{ ok: false, error_code, detail, suggestion, stage }`。
//
// **失败一律抛 `LiveError`，绝不返回空结果**：页面据此显示可操作的原因，
// 而不是渲染一个「看起来正常、其实是空的」列表（设计文档 §8）。
// 错误信封里的 `error_code` / `suggestion` / `stage` 原样带到异常对象上，供页面决策。

export const LIVE_RPC_PATH = '/api/wechat-live/rpc'

/**
 * 侧车/RPC 的失败信封。`code` 是信封里的 `error_code`，不是浏览器异常的码。
 *
 * `sessionId` 只在 **DSH 会话已经建好、但第一条消息没投进去**（`prompt_failed` /
 * `session_failed` / `timeout`）时才有：页面靠它说「会话可能已经建好了」，并**不再另起一个**
 * （复审 C5）。以前它没有上这一层，那句话在真页面上永远不出现。
 */
export class LiveError extends Error {
  constructor(envelope) {
    super(envelope?.detail || envelope?.error_code || '请求失败')
    this.name = 'LiveError'
    this.code = envelope?.error_code || 'internal_error'
    this.suggestion = envelope?.suggestion ?? ''
    this.stage = envelope?.stage ?? ''
    // 只在真有值时才挂上：空串会让 `OpenReport` 的 `typeof === 'string'` 判成「有会话」。
    if (typeof envelope?.sessionId === 'string' && envelope.sessionId) this.sessionId = envelope.sessionId
  }
}

/** 请求体可能超过 1 MiB 的 op（与宿主 `lib/live/rpc.js` 同步）。 */
const BULK_OPS = new Set(['agent.session.send', 'agent.conversation.save'])

/**
 * 调一个 op，返回解包后的 `data`。
 *
 * @param {string} op
 * @param {object} [args]
 * @param {{ signal?: AbortSignal }} [options] `signal` 用于页面切换时取消在途请求。
 */
export async function liveRpc(op, args, { signal } = {}) {
  let response
  try {
    response = await fetch(LIVE_RPC_PATH, {
      method: 'POST',
      headers: { 'content-type': BULK_OPS.has(op) ? 'application/json; live-bulk=1' : 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(args === undefined ? { op } : { op, args }),
      signal,
    })
  } catch (err) {
    // 取消不是错误，原样抛出去让调用方 ignore；其它网络失败要说清楚。
    if (err?.name === 'AbortError') throw err
    throw new LiveError({ error_code: 'network_error', detail: `连不上微信 Live 服务：${err?.message ?? err}` })
  }
  if (!response.ok) {
    throw new LiveError({
      error_code: 'http_error',
      detail: `微信 Live 服务返回 ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`,
    })
  }
  // 响应不是 JSON（代理改写、宿主重启中）：这是传输问题，不能当成「空数据」。
  let payload
  try {
    payload = await response.json()
  } catch {
    throw new LiveError({ error_code: 'bad_response', detail: '微信 Live 服务返回的不是 JSON' })
  }
  if (!payload || payload.ok !== true) throw new LiveError(payload ?? {})
  return payload.data
}
