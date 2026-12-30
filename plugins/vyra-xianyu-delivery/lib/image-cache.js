// 商品图片本地缓存。
//
// 闲鱼商品图片在阿里 CDN 上。面板每次重渲染如果直接引用远程 URL，浏览器就会
// 反复请求网络；平台限流或图片链接抖动时卡片还会变空白。这里统一把远程图片
// 转成同源的签名地址：第一次请求时下载并落到本地磁盘，之后只读本地文件。
//
// 路由只接受本插件 HMAC 签名的地址，因此不能被拿来当任意 URL 的代理（防 SSRF）。
// 缓存文件按远程 URL 的 SHA-256 命名，URL 变了会自然生成新缓存。
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const IMAGE_PATH = '/api/xianyu-delivery/image'

const MAX_BYTES = 15 * 1024 * 1024
const FETCH_TIMEOUT_MS = 20000
const BROWSER_CACHE_SECONDS = 7 * 24 * 3600

function sniffImageType(buf) {
  if (!buf || buf.length < 4) return ''
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  const head = buf.subarray(0, 12).toString('ascii')
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif'
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp'
  if (head.startsWith('BM')) return 'image/bmp'
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').trim().toLowerCase()
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
    if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx' || brand === 'mif1') return 'image/heic'
  }
  return ''
}

/** 不把签名路由变成内网探测器：拒绝明显的本机 / 私网目标。 */
function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true
  if (/^(0\.|10\.|127\.|169\.254\.|192\.168\.)/.test(host)) return true
  return /^172\.(1[6-9]|2\d|3[01])\./.test(host)
}

function safeContentType(raw) {
  const type = String(raw || '').split(';')[0].trim().toLowerCase()
  return /^image\/[a-z0-9.+-]+$/.test(type) ? type : ''
}

/**
 * @param {object} options
 * @param {string} options.dir 本地缓存目录
 * @param {string} options.secret HMAC 签名密钥（持久化在插件设置里的同一份）
 * @param {Function} [options.fetchImpl] 便于测试注入
 * @param {(msg: string) => void} [options.logger]
 */
export function createImageCache({
  dir,
  secret,
  fetchImpl = globalThis.fetch,
  logger = () => {},
  maxBytes = MAX_BYTES,
  timeoutMs = FETCH_TIMEOUT_MS,
} = {}) {
  if (!dir) throw new Error('image cache 缺少缓存目录')
  if (!secret) throw new Error('image cache 缺少签名密钥')
  if (typeof fetchImpl !== 'function') throw new Error('image cache 需要 fetch')

  const inflight = new Map()
  let hits = 0
  let misses = 0
  let downloads = 0
  let failures = 0

  const signPayload = (payload) => createHmac('sha256', secret).update(payload).digest('base64url').slice(0, 32)

  /** 把远程商品图 URL 转成同源缓存地址；不是 http(s) 图就返回空串。 */
  function src(rawUrl) {
    const url = String(rawUrl || '').trim()
    if (!/^https?:\/\//i.test(url)) return ''
    try {
      const parsed = new URL(url)
      if (isPrivateHost(parsed.hostname)) return ''
    } catch {
      return ''
    }
    const payload = Buffer.from(url, 'utf8').toString('base64url')
    return `${IMAGE_PATH}?u=${payload}&s=${signPayload(payload)}`
  }

  function targetOf(payload, signature) {
    const expected = signPayload(payload)
    const a = Buffer.from(String(signature || ''), 'utf8')
    const b = Buffer.from(expected, 'utf8')
    if (!payload || a.length !== b.length || !timingSafeEqual(a, b)) return ''
    let url = ''
    try {
      url = Buffer.from(payload, 'base64url').toString('utf8')
      if (Buffer.from(url, 'utf8').toString('base64url') !== payload) return ''
      const parsed = new URL(url)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
      if (parsed.username || parsed.password || isPrivateHost(parsed.hostname)) return ''
      return url
    } catch {
      return ''
    }
  }

  const filesFor = (url) => {
    const key = createHash('sha256').update(url).digest('hex')
    return {
      content: join(dir, `${key}.img`),
      type: join(dir, `${key}.type`),
    }
  }

  async function readCache(url) {
    const files = filesFor(url)
    try {
      const buf = await readFile(files.content)
      if (!buf.length) return null
      let type = ''
      try {
        type = safeContentType(await readFile(files.type, 'utf8'))
      } catch { /* 旧缓存可能没有 type 文件 */ }
      if (!type) type = sniffImageType(buf) || 'application/octet-stream'
      return { buf, type }
    } catch {
      return null
    }
  }

  async function download(url) {
    const res = await fetchImpl(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Referer': 'https://www.goofish.com/',
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    })
    if (!res?.ok) throw new Error(`HTTP ${res?.status || 0}`)
    const declared = Number(res.headers?.get?.('content-length') || 0)
    if (declared > maxBytes) throw new Error(`图片超过 ${Math.round(maxBytes / 1024 / 1024)}MB 限制`)
    const rawType = String(res.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase()
    const buf = Buffer.from(await res.arrayBuffer())
    if (!buf.length) throw new Error('图片内容为空')
    if (buf.length > maxBytes) throw new Error(`图片超过 ${Math.round(maxBytes / 1024 / 1024)}MB 限制`)
    // 有些 CDN 返回 application/octet-stream，按魔数兜底；文本/HTML 绝不落盘。
    const type = safeContentType(rawType) || sniffImageType(buf)
    if (!type) throw new Error(`不是图片响应（${rawType || 'unknown'}）`)
    return { buf, type }
  }

  async function writeCache(url, file) {
    const files = filesFor(url)
    await mkdir(dirname(files.content), { recursive: true })
    const tmp = `${files.content}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    const tmpType = `${tmp}.type`
    try {
      await writeFile(tmp, file.buf)
      await writeFile(tmpType, file.type, 'utf8')
      await rename(tmp, files.content)
      await rename(tmpType, files.type)
    } finally {
      await rm(tmp, { force: true }).catch(() => {})
      await rm(tmpType, { force: true }).catch(() => {})
    }
  }

  async function ensureCached(url) {
    const hit = await readCache(url)
    if (hit) {
      hits += 1
      return hit
    }
    if (inflight.has(url)) return inflight.get(url)
    misses += 1
    const task = (async () => {
      const file = await download(url)
      await writeCache(url, file)
      downloads += 1
      return file
    })()
    inflight.set(url, task)
    try {
      return await task
    } catch (err) {
      failures += 1
      logger(`下载失败 ${url.slice(0, 120)}: ${String(err?.message || err)}`)
      throw err
    } finally {
      inflight.delete(url)
    }
  }

  function send(res, status, headers, body) {
    res.writeHead(status, headers)
    if (body === undefined) res.end()
    else res.end(body)
  }

  async function handle(req, res) {
    const method = String(req?.method || 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      send(res, 405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD', 'cache-control': 'no-store' }, 'Method Not Allowed')
      return
    }
    let requestUrl
    try {
      requestUrl = new URL(req.url || '/', 'http://localhost')
    } catch {
      send(res, 400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, 'Bad Request')
      return
    }
    if (requestUrl.pathname !== IMAGE_PATH) {
      send(res, 404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, 'Not Found')
      return
    }
    const payload = requestUrl.searchParams.get('u') || ''
    const signature = requestUrl.searchParams.get('s') || ''
    const url = targetOf(payload, signature)
    if (!url) {
      send(res, 403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, 'Invalid image link')
      return
    }
    let file
    try {
      file = await ensureCached(url)
    } catch {
      send(res, 404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, 'Image unavailable')
      return
    }
    const headers = {
      'content-type': file.type,
      'content-length': String(file.buf.length),
      'cache-control': `private, max-age=${BROWSER_CACHE_SECONDS}`,
      'x-content-type-options': 'nosniff',
      'content-disposition': 'inline',
    }
    if (method === 'HEAD') {
      send(res, 200, headers)
    } else {
      send(res, 200, headers, file.buf)
    }
  }

  /** 预热图片缓存：串行下载，避免首次打开商品页时并发拉一堆网络图。 */
  async function warm(urls = []) {
    let ok = 0
    let failed = 0
    for (const raw of urls) {
      const url = String(raw || '').trim()
      let allowed = false
      try {
        const parsed = new URL(url)
        allowed = (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !isPrivateHost(parsed.hostname)
      } catch { allowed = false }
      if (!allowed) { failed += 1; continue }
      try {
        await ensureCached(url)
        ok += 1
      } catch {
        failed += 1
      }
    }
    return { ok, failed }
  }

  return {
    dir,
    src,
    handle,
    warm,
    stats: () => ({ dir, hits, misses, downloads, failures, inflight: inflight.size }),
  }
}
