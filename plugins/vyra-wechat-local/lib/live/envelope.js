// 把 `lib/sidecar.js` 抛出的 `SidecarError` 还原成侧车的错误信封。
//
// 为什么要在 Node 侧再还原一次：`app.py` 的所有失败出口都是
// `{ok:false, error_code, detail, stage, suggestion}`，但侧车协议把工具结果包成文本块，
// 走到 `sidecar.js` 时只剩一条 `SidecarError(message = 那段文本)`。不还原就等于把
// 页面唯一能用来决策的 `error_code` / `suggestion` / `stage` 全扔掉。
//
// 这是**纯函数**：只读 `err.message`，不依赖侧车实例，所以 Task 5 的 `data.js`
// 可以直接 import 它，不必再写一遍。
//
// 注意：vendor 里还有两代已经没人用的说法——`app.py` 的注释里提过旧的 `{"ok":false,"error":...}`
// 形状，以及 `format_tool_error` 的 `"ERROR: Kind: …"` 前缀。两者都不在这里猜：
// 只认**真**能解析成 `ok === false` 的 JSON 对象，其余原样留给调用方的兜底。

/** 侧车错误信封的字段；只搬这几个，别的键不往外漏。 */
export const ENVELOPE_KEYS = ['ok', 'error_code', 'detail', 'suggestion', 'stage']

/** 判断一个值是不是侧车的失败信封。 */
export function isErrorEnvelope(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && value.ok === false
}

/** 只取信封里的标准字段（`ok` 固定为 false）。 */
export function pickEnvelope(value) {
  const out = { ok: false }
  for (const key of ENVELOPE_KEYS) {
    if (key !== 'ok' && value[key] !== undefined) out[key] = value[key]
  }
  return out
}

/** 把一段文本解析成失败信封；不是 JSON、或不是 `ok:false` 对象，一律 `null`。 */
export function parseErrorText(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (isErrorEnvelope(parsed)) return parsed
    } catch {
      // 不是 JSON，落到下面按普通文本返回
    }
  }
  return null
}

/**
 * 兜底：不是信封的失败文本（侧车真挂了、超时、spawn 失败）。
 * 侧车自己的失败信封符不符合约定、这里都要能读出错误码：
 * 优先用错误对象自带的 `code`（`SidecarError.code`），没有就退 `internal_error`。
 */
export function envelopeFromError(err) {
  if (err && typeof err === 'object') {
    if (isErrorEnvelope(err)) {
      const picked = pickEnvelope(err)
      if (picked.error_code) return picked
    }
    const text = typeof err.message === 'string' ? err.message : ''
    const parsed = parseErrorText(text)
    if (parsed) return pickEnvelope(parsed)
    if (text.trim()) {
      return { ok: false, error_code: String(err.code || 'internal_error'), detail: text.trim() }
    }
  }
  return { ok: false, error_code: String(err?.code || 'internal_error'), detail: String(err ?? '未知错误') }
}
