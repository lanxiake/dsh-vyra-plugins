// `GET /api/wechat-live/media` —— 把媒体字节交给面板。
//
// 查询参数只有五个，**没有一个能指定文件**（见 `lib/live/media.js` 文件头）：
//
//   ?account=<wxid>&talker=<会话 id>&localId=<local_id>&ts=<unix 秒>&kind=image|video
//
// ## 状态码契约
//
// | 状态 | 何时 | 响应 |
// |---|---|---|
// | `200` | 成功，且没有可用的 `Range` | 整份字节 |
// | `206` | 成功的 `Range`（`bytes=a-b` / `bytes=a-` / `bytes=-N`） | 那一段，带 `Content-Range` |
// | `304` | `If-None-Match` 命中 `ETag` | 无正文 |
// | `404` | 环境就绪，但**这份字节不在本机**（`image_missing` / `video_missing` / `target_not_found`） | JSON 信封 |
// | `409` | `env_not_ready`：图片 AES 密钥还没抓到（用户要先在微信里点开一张图） | JSON 信封 |
// | `416` | `Range` 格式对，但区间落在文件外 | 带 `Content-Range: bytes *<size>` 的空正文 |
// | `400` | `bad_args`：参数缺失 / 取值不认识（`kind`、`localId`、`ts`） | JSON 信封 |
// | `503` | `not_running` / `stopped` / `exited` / `spawn_failed` / `start_failed`：**侧车没在运行** | JSON 信封 |
// | `504` | `timeout`：侧车太久没回应 | JSON 信封 |
// | `500` | 其它（`internal_error`、磁盘读失败…）：原文照给，便于反馈 | JSON 信封 |
//
// `409` 是设计文档里钉的（未就绪**不是** 500——它不是服务端的锅，用户点开一张图就好了）。
// 失败正文一律 `{ ok: false, error_code, detail, suggestion }`，页面按 `error_code` 决策。
//
// 所有成功响应都带 `ETag` 与 `cache-control: private, max-age=86400`（§3.4），
// 视频按 `Range` 流式读盘（`createReadStream`），**不**把整段视频读进内存。
import { createReadStream } from 'node:fs'
import { SidecarError } from '../sidecar.js'
import { envelopeFromError } from './envelope.js'
import {
  MEDIA_CACHE_CONTROL,
  contentRange,
  parseMediaQuery,
  parseRange,
} from './media.js'

export const MEDIA_PATH = '/api/wechat-live/media'

const JSON_TYPE = 'application/json; charset=utf-8'

/** 错误码 → HTTP 状态。表里没有的落到 `500`（原文照给，别让用户看到一句「未知错误」）。 */
export const STATUS_BY_CODE = {
  bad_args: 400,
  env_not_ready: 409,
  image_missing: 404,
  video_missing: 404,
  target_not_found: 404,
  /**
   * 朋友圈图片**上游只给回微信那张「暂时无法查看」占位图**（链接已过期）。
   *
   * 2026-12-02 实测：带 token、不带 token、换 idx 参数，返回的都是同一张
   * 120×120 / 5093 字节 PNG。它是一张合法图片，所以状态码看着像成功——
   * 这条错误码就是用来把"成功"和"真的取到了照片"区分开。
   */
  placeholder_image: 404,
  not_running: 503,
  stopped: 503,
  exited: 503,
  spawn_failed: 503,
  start_failed: 503,
  bad_initialize: 503,
  bad_response: 502,
  timeout: 504,
  aborted: 499,
  cache_write_failed: 500,
  // 朋友圈图片转发层的两个码（`lib/live/sns-media-route.js`）：
  // 上游取不到 → 502（网关类失败）；文件太大 → 502（我们能收，但不转这么大的）。
  upstream_failed: 502,
  too_large: 502,
  // 朋友圈图片解密（`lib/live/sns-media-route.js`）：解不开 / 没带 key 都是 502，
  // 但它们与"取不到"是**不同的事实**，各自有标题和下一步。
  decrypt_failed: 502,
  decrypt_required: 502,
  tool_error: 500,
  internal_error: 500,
}

/** 状态码（另带一句给页面用的说明，便于排错时不翻源码）。 */
export function statusOf(code) {
  return STATUS_BY_CODE[code] ?? 500
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': JSON_TYPE,
    'content-length': Buffer.byteLength(body),
    // 失败不缓存：密钥就绪之后同一请求就要能成功。
    'cache-control': 'no-store',
  })
  res.end(body)
}

/** 请求头大小写无关（Node 都给小写，但不依赖这一点）。 */
function headerOf(req, name) {
  const headers = req?.headers ?? {}
  const direct = headers[name]
  if (direct !== undefined) return Array.isArray(direct) ? direct.join(', ') : String(direct)
  const key = Object.keys(headers).find((item) => item.toLowerCase() === name.toLowerCase())
  return key === undefined ? '' : String(headers[key])
}

/** `If-None-Match` 是否命中（认 `*`、精确 ETag、以及带 `W/` 前缀的弱比较）。 */
function etagMatches(header, etag) {
  const text = String(header ?? '').trim()
  if (!text) return false
  if (text === '*') return true
  const bare = (value) => value.trim().replace(/^W\//, '')
  return text.split(',').some((part) => bare(part) === bare(etag))
}

/**
 * 建路由处理器。返回 `async (req, res) => void`——与 `rpc.js` 的 `handle` 同一形状，
 * `index.js` 直接把它交给 `webServer.register`。
 *
 * @param {object} options
 * @param {{ resolve: (request: object) => Promise<{file: string, mime: string, size: number, etag: string}> }} options.media
 * @param {(line: string) => void} [options.log]
 */
export function createMediaRoute({ media, log } = {}) {
  if (!media || typeof media.resolve !== 'function') {
    throw new TypeError('createMediaRoute 需要 media（含 resolve）')
  }
  const say = typeof log === 'function' ? log : () => {}

  /** 失败 → 状态码 + 信封。`envelopeFromError` 负责把 `error_code` 从 `SidecarError` 里捞回来。 */
  function fail(res, err, what) {
    const envelope = envelopeFromError(err)
    const status = statusOf(envelope.error_code)
    say(`${what} 失败（HTTP ${status} / ${envelope.error_code}）：${envelope.detail ?? ''}`)
    sendJson(res, status, {
      ok: false,
      error_code: envelope.error_code,
      detail: envelope.detail ?? String(err?.message ?? err),
      // 对外那一条建议（媒体场景是码表那句）。侧车原话**不能丢**：它不是新契约，
      // 只是把被替下去的那一句随信封带上（与 rpc 那一侧同一个做法）。
      suggestion: envelope.suggestion ?? '',
      ...(envelope.suggestion_original ? { suggestion_original: envelope.suggestion_original } : {}),
    })
  }

  return async function handleMedia(req, res) {
    const method = String(req?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, {
        'content-type': JSON_TYPE,
        allow: 'GET, HEAD',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify({ ok: false, error_code: 'bad_args', detail: '媒体路由只接受 GET / HEAD' }))
      return
    }

    const url = new URL(String(req?.url || '/'), 'http://dsh.invalid')
    const query = {
      account: url.searchParams.get('account') ?? '',
      talker: url.searchParams.get('talker') ?? '',
      localId: url.searchParams.get('localId') ?? '',
      ts: url.searchParams.get('ts') ?? '',
      kind: url.searchParams.get('kind') ?? '',
    }

    let request
    try {
      request = parseMediaQuery(query)
    } catch (err) {
      // 参数问题不碰侧车、不碰磁盘：当场回 400。
      fail(res, err, '媒体参数')
      return
    }

    let resolved
    try {
      resolved = await media.resolve(request)
    } catch (err) {
      if (err instanceof SidecarError) {
        fail(res, err, '取媒体')
        return
      }
      // 磁盘读不了（文件被微信删了 / 权限）：也是「取不到」，不是服务的内部 bug——
      // 但码与原文照给，页面能看出是哪一步。
      const wrapped = err instanceof Error ? err : new Error(String(err))
      if (!wrapped.error_code) wrapped.error_code = 'internal_error'
      fail(res, wrapped, '取媒体')
      return
    }
    if (!resolved || typeof resolved.file !== 'string' || !Number.isFinite(resolved.size) || resolved.size <= 0) {
      // 约定是「失败就抛」；真拿到一个有问题的结果也不能当成功——那会回一个空的 200。
      fail(res, new Error('媒体服务没有给出可读取的文件'), '取媒体')
      return
    }

    const headers = {
      'content-type': resolved.mime,
      etag: resolved.etag,
      'cache-control': MEDIA_CACHE_CONTROL,
      'accept-ranges': 'bytes',
    }

    if (etagMatches(headerOf(req, 'if-none-match'), resolved.etag)) {
      res.writeHead(304, {
        etag: resolved.etag,
        'cache-control': MEDIA_CACHE_CONTROL,
        'accept-ranges': 'bytes',
      })
      res.end()
      return
    }

    const range = parseRange(headerOf(req, 'range'), resolved.size)
    if (range && range.unsatisfiable === true) {
      res.writeHead(416, {
        'content-range': `bytes */${resolved.size}`,
        'accept-ranges': 'bytes',
        'cache-control': 'no-store',
      })
      res.end()
      return
    }

    if (method === 'HEAD') {
      res.writeHead(200, { ...headers, 'content-length': resolved.size })
      res.end()
      return
    }

    if (range === null) {
      res.writeHead(200, { ...headers, 'content-length': resolved.size })
      const stream = createReadStream(resolved.file)
      stream.on('error', (err) => {
        // 头已经发出去了，只能断开——但**必须**记一笔，别让它无声地变成一张破图。
        say(`媒体流读取失败 ${resolved.file}：${String(err?.message ?? err)}`)
        res.destroy(err)
      })
      stream.pipe(res)
      return
    }

    res.writeHead(206, {
      ...headers,
      'content-range': contentRange(range, resolved.size),
      'content-length': range.end - range.start + 1,
    })
    const stream = createReadStream(resolved.file, { start: range.start, end: range.end })
    stream.on('error', (err) => {
      say(`媒体分段读取失败 ${resolved.file} [${range.start}-${range.end}]：${String(err?.message ?? err)}`)
      res.destroy(err)
    })
    stream.pipe(res)
  }
}
