// `POST /api/wechat-live/rpc` 的分发与响应落地。
//
// 页面只调这一个入口：请求体 `{ op, args }`，响应 `{ ok: true, data }`。
// op 表一开始就是可扩展的 `handlers` 对象——后续任务往里面加 `ui.get`、`chat.*`
// 之类的条目，不再改这个文件的分发骨架。
//
// **只有一种 handler 形状**：`async (args, ctx) => data`。返回值就是 `data`，
// 由本文件包成 `{ ok: true, data }`。**失败必须 `throw`；handler 自己返回信封是 bug——
// 那会被当成 data 再包一层**（`{ok:true,data:{ok:true,data:…}}`），页面就得两处找 `ok`。
//
// 错误契约（设计文档 §8）：侧车返回的错误信封原样透传，绝不吞成空结果。
// 失败一律**抛出**，由 `lib/live/envelope.js` 还原成顶层信封 `{ ok:false, error_code, detail,
// suggestion, stage }`：`sidecar.js` 把侧车信封塞进了 `SidecarError.message`，还原后
// `error_code` / `suggestion` / `stage` 都还在。其余异常兜底成 `{ ok: false, error_code, detail }`，
// `error_code` 取 `err.code`。
import { createCache } from './cache.js'
import { envelopeFromError } from './envelope.js'
import { liveRoot } from './paths.js'

export const RPC_PATH = '/api/wechat-live/rpc'

/** 请求体上限。页面只发 `{op, args}`，1 MiB 已经比任何真实请求大两个数量级。 */
export const MAX_BODY_BYTES = 1 << 20

const JSON_TYPE = 'application/json; charset=utf-8'

/** `Content-Type` 里的媒体类型，去掉参数并转小写。 */
function mediaTypeOf(req) {
  return String(req?.headers?.['content-type'] ?? '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase()
}

function sendJson(res, payload) {
  res.writeHead(200, { 'content-type': JSON_TYPE, 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/** 超上限：不再读残余字节，直接断开，免得对端继续灌数据。 */
function tooLarge(res) {
  sendJson(res, {
    ok: false,
    error_code: 'bad_args',
    detail: `请求体超过 ${MAX_BODY_BYTES} 字节上限`,
    suggestion: '减少一次请求的数据量后重试。',
  })
}

/**
 * 读请求体，超过 `maxBytes` 就停下并标记超限（不抛，交给调用方回错误）。
 * 返回 `{ text }`、`{ tooLarge: true }` 或 `{ interrupted: true, error }`。
 *
 * 流读失败**必须**与「JSON 写坏了」分开报：吞成空请求体会被当成「未知的 op」，
 * 页面会拿「插件版本不匹配」这种建议去重试，而真正的原因是传输断了。
 */
async function readBody(req, maxBytes) {
  const declared = Number(req?.headers?.['content-length'])
  if (Number.isFinite(declared) && declared > maxBytes) {
    if (typeof req.destroy === 'function') req.destroy()
    return { tooLarge: true }
  }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buf.length
      if (size > maxBytes) {
        if (typeof req.destroy === 'function') req.destroy()
        return { tooLarge: true }
      }
      chunks.push(buf)
    }
  } catch (err) {
    // destroy 之后迭代器会抛；那已经在超限分支返回过了，走到这里就是真的读中断。
    return { interrupted: true, error: err }
  }
  return { text: Buffer.concat(chunks).toString('utf8') }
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
   * op 表：`op 名 -> async (args, ctx) => data`。
   * `ctx` 是 `{ sidecar, callJson, cache, log }`，所以 handler 不必闭包捕获这些依赖。
   * 目前只有 `ping`，后续任务在此追加。
   */
  const handlers = {
    ping: async () => ({ pong: true }),
  }

  /**
   * 跑一个 op：返回 `{ ok: true, data }`，或者原样透传的错误信封。
   * 未知 op 是请求方的问题，回 `bad_args` 而不是 500。
   */
  async function invoke(op, args) {
    const handler = Object.hasOwn(handlers, op) ? handlers[op] : undefined
    if (typeof handler !== 'function') {
      return {
        ok: false,
        error_code: 'bad_args',
        detail: `未知的 op：「${op || '（空）'}」`,
        suggestion: '刷新页面后重试；若仍不行，说明插件版本与页面不匹配。',
      }
    }
    try {
      const result = await handler(args ?? {}, { sidecar, callJson, cache: store, log: say })
      // 唯一形状：返回值就是 data。失败必须**抛**，别回 `{ok:false}` 当数据——
      // 抛出来的会被还原成顶层信封，页面不必去 data 里再找一次。
      return { ok: true, data: result ?? null }
    } catch (err) {
      // 侧车失败（SidecarError 里包着信封）在这里还原成顶层信封，别加壳、别吞成空结果。
      const failure = envelopeFromError(err)
      say(`op ${op} 失败（${failure.error_code}）：${failure.detail ?? ''}`)
      return failure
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
    const body = await readBody(req, MAX_BODY_BYTES)
    if (body.tooLarge === true) {
      tooLarge(res)
      return
    }
    if (body.interrupted === true) {
      say(`请求体读取中断：${String(body.error?.message ?? body.error)}`)
      sendJson(res, {
        ok: false,
        error_code: 'bad_args',
        detail: '请求体读取中断（传输未完成）',
        suggestion: '重新提交一次；若反复出现，请检查网络或代理。',
      })
      return
    }
    let parsed
    try {
      parsed = body.text ? JSON.parse(body.text) : {}
    } catch {
      sendJson(res, { ok: false, error_code: 'bad_args', detail: '请求体不是合法的 JSON' })
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      sendJson(res, { ok: false, error_code: 'bad_args', detail: '请求体必须是 JSON 对象' })
      return
    }
    sendJson(res, await invoke(String(parsed.op ?? ''), parsed.args))
  }

  return { handle, handlers, cache: store }
}
