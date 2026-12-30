// 朋友圈图片：从腾讯的图片 CDN **代取**回来给页面显示。
//
// ## 为什么需要它
//
// 用户第 1 条（2026-12-01）：「聊天中的图片可以正常看到了，朋友圈中的还不行」。
//
// 查清的事实（实测，不是推测）：
//
//   - 朋友圈的图片在本地库里**只有远端地址**（`url` / `thumb` / `token`），
//     没有像聊天图片那样落到 `msg/attach/…/Img/*.dat`；
//   - 本机的 `cache/<月>/HttpResource/` 里虽然有 600 多个明文 JPEG，
//     但文件名与消息里的 `md5` / `url` / `token` 的哈希**都对不上**
//     （md5 命中 0/49），所以那条路走不通；
//   - 朋友圈图片的 CDN 地址**可以直接访问，不需要任何鉴权**
//     （实测 HTTP 200、`image/png`、5KB）——这正是 WeFlow 能显示的原因。
//
// 所以这里做的是一个**受控的转发**：页面把「要哪一条」告诉我们，
// 我们按那条的 `url` 去取，再把字节转给页面。
//
// ## 为什么不做成「页面直接引 CDN 地址」
//
// 三个理由，都实打实：
//   1. **CSP**：宿主页面的 `img-src` 不一定允许外部域名；
//   2. **隐私**：页面直连 CDN 会把用户的 IP/UA 暴露给腾讯的图片服务器，
//      而"本插件的所有网络请求都经过侧车"是一条既有约定；
//   3. **可控**：转发这一层能加超时、大小上限、域名白名单——直连加不了。
//
// ## 安全边界（重要）
//
// 这个路由**只允许取腾讯的图片域名**，并且**只允许 http/https**。
// 请求体里给的是完整的 URL，所以必须校验，否则它就是一个开放代理
// （`?url=http://169.254.169.254/…` 这类内网探测）。
const JSON_TYPE = 'application/json; charset=utf-8'

/** 这个路由挂在哪个路径上（页面拼 `src` 时用同一个常量）。 */
export const SNS_MEDIA_PATH = '/api/wechat-live/sns-media'

import { decrypt, looksLikeImage, looksLikeVideo, imageMimeOf, VIDEO_ENCRYPTED_BYTES } from './sns-crypto.js'

/** 回一个 JSON 信封。与 `media-route.js` 的那个同形（那边是模块私有的，不导出）。 */
function sendJson(res, status, payload) {
  if (!res || typeof res.writeHead !== 'function') return
  res.writeHead(status, { 'content-type': JSON_TYPE, 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/**
 * 上游给的是不是微信那张「暂时无法查看」占位图？
 *
 * ## 判据从哪来
 *
 * 2026-12-02 实测：朋友圈图片地址过期后，CDN **不报错**，而是返回一张
 * **120×120、5093 字节**的 PNG，图上是灰色山形 + 「暂时无法查看」。
 *
 * 它是一张**完全合法的 PNG**——所以 `looksLikeImage()` 放行、`content-type` 是
 * `image/png`、HTTP 200、字节数也不为 0。所有"成功"的判据它都满足，
 * 唯一不对劲的地方是**它本来就不是那张照片**。
 *
 * 我上次就是这样被骗了一次（存下来打开才看见是占位图）。
 * 所以这里按**尺寸 + 字节数**识别它：占位图的这两个数字是固定的。
 *
 * 为什么敢按字节数判：真照片几乎不可能恰好是 120×120 且 5093 字节。
 * 即使偶合，代价也只是"这一张报取不到"，不会画错图。
 *
 * @param {Buffer} buf 上游返回的原始字节（调用方已确认它以图片文件头开头）
 */
export function isWechatPlaceholder(buf) {
  if (!(buf instanceof Uint8Array) || buf.length === 0) return false
  // 只认 PNG（占位图是 PNG）
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return false
  // PNG IHDR：宽在偏移 16、高在偏移 20（大端 32 位）
  if (buf.length < 24) return false
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  // 占位图是 120×120；字节数在 5093 附近（不同微信版本可能略有出入，留一点余量）
  if (width === 120 && height === 120 && buf.length >= 4000 && buf.length <= 6500) return true
  return false
}

/** 允许转发的域名（后缀匹配）。腾讯的图片 CDN 都在这几个域下面。 */
const ALLOWED_HOSTS = [
  '.qpic.cn',        // szmmsns.qpic.cn / wx.qlogo.cn / mmsns.qpic.cn
  '.qlogo.cn',
  '.weixin.qq.com',
  '.gtimg.cn',       // 腾讯静态资源
  '.video.qq.com',   // 朋友圈视频及其封面
  '.tc.qq.com',
]

/** 视频体积上限。 */
const MAX_VIDEO_BYTES = 64 * 1024 * 1024

const DEFAULT_TIMEOUT_MS = 10_000
/** 单张图片的大小上限：朋友圈原图通常 < 2MB，视频封面更小。 */
const MAX_BYTES = 8 * 1024 * 1024

/** 这个 URL 是否在允许的域名里。 */
export function allowedImageUrl(raw) {
  let url
  try {
    url = new URL(String(raw ?? ''))
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  const ok = ALLOWED_HOSTS.some((suffix) => (
    suffix.startsWith('.') ? host === suffix.slice(1) || host.endsWith(suffix) : host === suffix
  ))
  return ok ? url : null
}

/** 解析单段 `Range: bytes=a-b`；不合法就回 null。 */
function parseRange(header, total) {
  const match = /^bytes=(\d*)-(\d*)$/u.exec(String(header ?? '').trim())
  if (!match || (!match[1] && !match[2]) || total === 0) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, total - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), total - 1) : total - 1
  return start <= end ? { start, end } : null
}

/** 回送一段 MP4，支持 Range 分段。 */
function sendVideo(req, res, method, bytes) {
  const range = parseRange(req?.headers?.range, bytes.length)
  const slice = range ? bytes.subarray(range.start, range.end + 1) : bytes
  res.writeHead(range ? 206 : 200, {
    'content-type': 'video/mp4',
    'content-length': String(slice.length),
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=86400',
    ...(range ? { 'content-range': `bytes ${range.start}-${range.end}/${bytes.length}` } : {}),
  })
  res.end(method === 'HEAD' ? undefined : slice)
}

/**
 * 建一个「朋友圈图片代取」处理函数。
 *
 * @param {{ fetchImpl?: Function, log?: (line: string) => void, timeoutMs?: number }} [options]
 */
export function createSnsMediaRoute({ fetchImpl, log, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const say = typeof log === 'function' ? log : () => {}
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch?.bind(globalThis)
  // 播放器会分段多次请求同一段视频，留住最近一段，免得每段都重新下载。
  let lastVideo = null

  return async function handleSnsMedia(req, res) {
    const method = String(req?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error_code: 'bad_args', detail: '朋友圈图片路由只接受 GET / HEAD' })
      return
    }

    const url = new URL(String(req?.url || '/'), 'http://dsh.invalid')
    const target = url.searchParams.get('url') ?? ''
    const mediaKey = (url.searchParams.get('key') ?? '').trim()
    // `raw=1`：返回**未解密**的原始字节。只给诊断脚本用（`scripts/verify-sns-decrypt.mjs`
    // 要拿原始字节自己解一遍，才能证明"解密这一步真的起作用"）。
    // 页面上永远不带这个参数——它不该看见密文。
    const wantRaw = url.searchParams.get('raw') === '1'
    const wantVideo = url.searchParams.get('video') === '1'
    const maxBytes = wantVideo ? MAX_VIDEO_BYTES : MAX_BYTES
    const matches = wantVideo ? looksLikeVideo : looksLikeImage
    const parsed = allowedImageUrl(target)
    if (!parsed) {
      // 400 而不是 404：这是**参数**不允许，不是"这张图不存在"。
      say(`sns-media：拒绝的地址 ${target.slice(0, 120)}`)
      sendJson(res, 400, {
        ok: false,
        error_code: 'bad_args',
        detail: '只能取腾讯图片 CDN 上的地址（http/https）',
      })
      return
    }

    if (!doFetch) {
      sendJson(res, 503, { ok: false, error_code: 'env_not_ready', detail: '这个环境没有 fetch' })
      return
    }

    const videoId = `${target}|${mediaKey}`
    if (wantVideo && !wantRaw && lastVideo?.id === videoId) {
      sendVideo(req, res, method, lastVideo.bytes)
      return
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), wantVideo ? timeoutMs * 6 : timeoutMs)
    try {
      const init = {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          // 视频 CDN 只认微信 UA；不能带 Referer，否则朋友圈图片 CDN 一律回占位图。
          'user-agent': 'WeChat',
        },
      }
      // 朋友圈 CDN 对 http 地址只回「暂时无法查看」占位图，必须走 https。
      const secure = new URL(parsed)
      secure.protocol = 'https:'
      let upstream
      try {
        upstream = await doFetch(secure.toString(), init)
      } catch (err) {
        // 个别封面域名不支持 https，退回原协议。
        if (parsed.protocol !== 'http:' || controller.signal.aborted || !/tls|ssl|cert|socket|ECONN/iu.test(String(err?.cause?.code ?? err?.cause?.message ?? ''))) throw err
        upstream = await doFetch(parsed.toString(), init)
      }

      if (!upstream.ok) {
        say(`sns-media：上游 ${upstream.status} ${parsed.hostname}`)
        sendJson(res, 502, {
          ok: false,
          error_code: 'upstream_failed',
          detail: `图片服务器返回 ${upstream.status}`,
        })
        return
      }

      const type = String(upstream.headers.get('content-type') ?? '')
      const declared = Number(upstream.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > maxBytes) {
        sendJson(res, 502, {
          ok: false,
          error_code: 'too_large',
          detail: `图片太大（${Math.round(declared / 1024 / 1024)}MB）`,
        })
        return
      }

      const raw = new Uint8Array(await upstream.arrayBuffer())
      if (raw.length > maxBytes) {
        sendJson(res, 502, { ok: false, error_code: 'too_large', detail: '图片太大' })
        return
      }

      // ── 解密这一步是**必须**的 ──────────────────────────────────
      //
      // 朋友圈的字节是 ISAAC64 密钥流 XOR 过的。不处理就直接给页面，
      // 结果是花屏；而 CDN 判异常时干脆返回一张「暂时无法查看」的占位 PNG——
      // 那张图 `content-type` 也是 `image/png`、HTTP 也是 200，**看起来完全正常**。
      // 我第一版就是这么被骗过去的。所以判据从"content-type 是图片"改成
      // **"解出来的字节以图片文件头开头"**。
      //
      // 四种情况：
      //   1. 本来是图片头（没加密，或 CDN 给了占位图）→ 原样用；
      //   2. 加密 → 用 key 解，解出图片头就用解密结果；
      //   3. 加密但没有 key → 明确报错（不要给页面花屏）；
      //   4. 解了还不是图片 → 明确报错。
      let body = raw
      const rawIsImage = matches(raw)
      // ① 先拦「上游给的是占位图」。
      //
      // 微信 CDN 对**过期或不带 token** 的图片地址不报错，而是返回一张
      // 120×120 的「暂时无法查看」PNG。它**是合法 PNG**，所以下面所有
      // "像不像图片"的判断都会放行——用户看到的就是一屏灰色占位。
      //
      // 2026-12-02 实测：带 token、不带 token、换 idx 参数，返回的都是同一张
      // 5093 字节占位图。所以这**不是解密问题**，是链接真的过期了。
      //
      // 与其把占位图当成功返回，不如如实说"这张图取不到原图"——
      // 页面据此显示"点原始链接"而不是一张假图。
      if (!wantRaw && rawIsImage && isWechatPlaceholder(raw)) {
        say('sns-media：上游返回的是微信占位图（链接已过期）')
        sendJson(res, 404, {
          ok: false,
          error_code: 'placeholder_image',
          detail: '这张图在微信服务器上已经过期，只取到「暂时无法查看」占位图',
          suggestion: '在微信客户端里点开这条朋友圈，让客户端自己缓存一次原图，再回来刷新。',
        })
        return
      }
      if (!wantRaw && mediaKey && !rawIsImage) {
        try {
          // 先只解文件头，确认是媒体再解其余部分。
          const head = decrypt(raw.subarray(0, 16), mediaKey)
          if (matches(head)) {
            const plain = decrypt(raw, mediaKey, wantVideo ? VIDEO_ENCRYPTED_BYTES : Infinity)
            body = plain
          } else {
            say(`sns-media：解密后仍不是图片（key=${mediaKey.slice(0, 6)}…）`)
            sendJson(res, 502, {
              ok: false,
              error_code: 'decrypt_failed',
              detail: '图片解密失败：解出来的内容不是图片（key 可能已经过期）',
            })
            return
          }
        } catch (err) {
          sendJson(res, 502, {
            ok: false,
            error_code: 'decrypt_failed',
            detail: `图片解密失败：${String(err?.message ?? err)}`,
          })
          return
        }
      } else if (!wantRaw && !rawIsImage) {
        // 有 key 但没给 key，而且原始字节也不是图片：这是一段加密数据，不能当图给页面。
        sendJson(res, 502, {
          ok: false,
          error_code: 'decrypt_required',
          detail: '这张朋友圈图片是加密的，但请求里没有带 key',
        })
        return
      }

      // content-type 以**字节本身**为准，不信上游（上游那张占位图也自称 image/png）。
      const finalType = wantVideo && looksLikeVideo(body)
        ? 'video/mp4'
        : looksLikeImage(body)
          ? imageMimeOf(body)
          : (type.startsWith('image/') ? type : 'application/octet-stream')
      const bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength)
      if (wantVideo && !wantRaw) {
        lastVideo = { id: videoId, bytes }
        sendVideo(req, res, method, bytes)
        return
      }

      res.writeHead(200, {
        'content-type': finalType,
        'content-length': String(bytes.length),
        // 朋友圈图片是内容寻址的（同一 URL 永远是同一张），可以放心长缓存。
        'cache-control': 'private, max-age=86400',
      })
      if (method === 'HEAD') {
        res.end()
        return
      }
      res.end(bytes)
    } catch (err) {
      const aborted = err?.name === 'AbortError'
      say(`sns-media：${aborted ? '超时' : String(err?.message ?? err)}`)
      sendJson(res, aborted ? 504 : 502, {
        ok: false,
        error_code: aborted ? 'timeout' : 'upstream_failed',
        detail: aborted ? '取图超时' : String(err?.message ?? err),
      })
    } finally {
      clearTimeout(timer)
    }
  }
}