// `POST /api/wechat-live/rpc` 的分发与响应落地。
//
// 页面只调这一个入口：请求体 `{ op, args }`，响应 `{ ok: true, data }`。
// op 表一开始就是可扩展的 `handlers` 对象——后续任务往里面加 `ui.get`、`chat.*`
// 之类的条目，不再改这个文件的分发骨架。
//
// 错误契约（设计文档 §8）：侧车返回的错误信封原样透传，绝不吞成空结果。
// 所以 `handlers` 的返回值只要带 `ok === false` 就照搬给页面；
// 抛异常里的 `{ ok:false, error_code, detail, suggestion, stage }` 也照搬。
import { createCache } from './cache.js'
import { liveRoot } from './paths.js'

export const RPC_PATH = '/api/wechat-live/rpc'

const JSON_TYPE = 'application/json; charset=utf-8'

/** 侧车错误信封里的字段；只搬这几个，别的键不往外漏。 */
const ENVELOPE_KEYS = ['ok', 'error_code', 'detail', 'suggestion', 'stage']

function isEnvelope(value) {
  return !!value && typeof value === 'object' && value.ok === false
}

/**
 * handler 可以只回 `data`，也可以自己回一个完整的 `{ ok, data }` 信封；
 * 两种都接受，页面看到的永远是 `{ ok, data }`。
 */
function toPayload(result) {
  if (result && typeof result === 'object' && !Array.isArray(result) && result.ok === true && 'data' in result) {
    return { ok: true, data: result.data ?? null }
  }
  return { ok: true, data: result ?? null }
}

function pickEnvelope(value) {
  const out = {}
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) out[key] = value[key]
  }
  return out
}

/** `Content-Type` 里的媒体类型，去掉参数并转小写。 */
function mediaTypeOf(req) {
  return String(req?.headers?.['content-type'] ?? '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase()
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const text = Buffer.concat(chunks.map((chunk) => (Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))).toString('utf8')
  return text
}

function sendJson(res, payload) {
  res.writeHead(200, { 'content-type': JSON_TYPE, 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/**
 * @param {object} options
 * @param {object} [options.sidecar] `createSidecar()` 的实例（后续任务直接用 `rawCall`）。
 * @param {(tool: string, args?: object) => Promise<any>} [options.callJson] 侧车调用的 JSON 包装。
 * @param {(line: string) => void} [options.log]
 * @param {object} [options.cache] 缺省用 `liveRoot()` 建一个。
 */
export function createLiveRpc({ sidecar, callJson, log, cache } = {}) {
  const say = typeof log === 'function' ? log : () => {}
  const store = cache ?? createCache(liveRoot())

  /**
   * op 表。值可以是 `(args) => result`，也可以是 `{ run(args), cacheable }`；
   * 目前只有 `ping`，后续任务在此追加。
   */
  const handlers = {
    ping: async () => ({ ok: true, data: { pong: true } }),
  }

  /**
   * 跑一个 op：返回 `{ ok: true, data }`，或者原样透传的错误信封。
   * 未知 op 是请求方的问题，回 `bad_args` 而不是 500。
   */
  async function invoke(op, args) {
    const handler = Object.hasOwn(handlers, op) ? handlers[op] : undefined
    if (handler === undefined) {
      return {
        ok: false,
        error_code: 'bad_args',
        detail: `未知的 op：「${op || '（空）'}」`,
        suggestion: '刷新页面后重试；若仍不行，说明插件版本与页面不匹配。',
      }
    }
    const run = typeof handler === 'function' ? handler : handler.run
    try {
      const result = await run(args ?? {}, { sidecar, callJson, cache: store, log: say })
      if (isEnvelope(result)) return pickEnvelope(result)
      return toPayload(result)
    } catch (err) {
      // 侧车抛出的信封（`vyra_sidecar` 的错误对象）原样外传，别加壳。
      if (isEnvelope(err)) return pickEnvelope(err)
      const errorCode = typeof err?.code === 'string' && err.code ? err.code : 'internal_error'
      const detail = String(err?.message ?? err)
      say(`op ${op} 失败（${errorCode}）：${detail}`)
      return { ok: false, error_code: errorCode, detail }
    }
  }

  /** `POST /api/wechat-live/rpc` 的处理器。 */
  async function handle(req, res) {
    if (String(req?.method ?? 'GET').toUpperCase() !== 'POST') {
      res.writeHead(405, { 'content-type': JSON_TYPE, allow: 'POST', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ ok: false, error_code: 'bad_args', detail: '只接受 POST' }))
      return
    }
    if (mediaTypeOf(req) !== 'application/json') {
      sendJson(res, { ok: false, error_code: 'bad_args', detail: '请求体必须是 application/json' })
      return
    }
    let body
    try {
      const text = await readBody(req)
      body = text ? JSON.parse(text) : {}
    } catch {
      sendJson(res, { ok: false, error_code: 'bad_args', detail: '请求体不是合法的 JSON' })
      return
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, { ok: false, error_code: 'bad_args', detail: '请求体必须是 JSON 对象' })
      return
    }
    sendJson(res, await invoke(String(body.op ?? ''), body.args))
  }

  return { handle, handlers, cache: store }
}
