// `lib/live/media.js` —— 微信 Live 的媒体字节服务（解密、磁盘缓存、Range）。
//
// 页面永远不直接读磁盘：它只拿到 `GET /api/wechat-live/media?account=&talker=&localId=&ts=&kind=`
// 这类 URL，由**服务端**自己从这五个参数推出一条路径。这一层守四条线：
//
//   1. **请求永远不能指定文件**。请求里只有账号 / 会话 / local_id / ts / kind，路径全部由这里拼，
//      每一段先过 `safeName()`（只留 `A-Za-z0-9_.@-`，规则与 `segment.js` 同一套），拼完再核对
//      「真的落在媒体缓存根里面」（`inside()`）——两道都在，任何一段被塞进 `../` 或 `C:` 都出不去。
//   2. **失败必须是失败**。侧车的 `error_code`（`env_not_ready` / `image_missing` /
//      `target_not_found` / `bad_args` …）原样上抛；绝不回一个占位文件，也绝不把
//      「0 字节」当成成功——那正是 §8 要防的「失败伪装成结果」。
//   3. **磁盘缓存命中就不打侧车**。图片解一次密就落盘
//      （`<live-cache>/<account>/media/<talker>/<talker>-<localId>-<ts>-image.<ext>`），
//      之后每翻一页历史都只读盘；缓存键 = 会话 + local_id + ts + kind（见 `cacheKeyOf`）。
//   4. **视频不走内存**。视频只在磁盘上找那份 mp4，返回路径与大小，由路由按 `Range` 流式转发
//      ——面板不能把整段视频读进内存。
//
// ## 图片
//
// 侧车 `wechat_image_fetch`（`vendor/wechat/vyra_image.py`）回
// `{ok, source: 'bubble'|'attach', mime, bytes, data: <base64>}`。这里把它解码落盘、回
// `{file, mime, size, etag}`。失败码原样用侧车的。
//
// ## 视频
//
// **侧车没有「取视频」的工具**。磁盘上的文件名既不是消息里的 md5 也不是 newmd5，只能经
// `hardlink.db` 的 `video_hardlink_info_v4` 换名（`wechat_core._video_hardlink()`），再按
// 「磁盘字节数 == 消息里的 length」确认是这一条的那份（`attach_video` 的同一条判据）。
// 那条链只在 Python 里，`video_file_path` 也没有登记进侧车的 `DISPATCH`（只登记了
// `wechat_avatar` / `wechat_image_fetch` / `live_*`），本任务**不改 `vendor/`**。所以这里唯一的
// 来路是：请侧车跑一次 `read_history`，从返回的那一页里认出**这一条**，用它带来的 `video_path`
// （`attach_video` 已经换名并比过大小）。
//
// **已知缺口**：`attach_video` 只在「消息带 video_len **且** 等于磁盘字节数」时才给路径，而本机
// 大量真实视频没有 length——那些视频**有文件也放不出来**，这里如实回 `video_missing`
// （404），建议用户「在微信里点开一次」（点开之后微信会写下 length 并把文件留住）。
// **不放行任何「猜出来的路径」**：磁盘文件名既不是 md5 也不是 newmd5，按名字硬凑就是
// 把别人的视频放到这一条下面。
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path'
import { SidecarError } from '../sidecar.js'
import { isErrorEnvelope } from './envelope.js'
import { liveCacheDir } from './paths.js'

/** 媒体缓存目录名（在账号缓存目录下）：`<live-cache>/<account>/media/`。 */
export const MEDIA_DIR = 'media'

/** 路由能认的两种媒体。 */
export const MEDIA_KINDS = ['image', 'video']

/**
 * 视频解析失败的错误码（**我们自己的**，不是侧车的）：`video_missing`。
 * 路由按 HTTP 404 回，页面按「本机没有这段视频」处理（见 `src/live/media-url.js`）。
 */
export const VIDEO_MISSING = 'video_missing'

/** 路由统一带的缓存头（设计文档 §3.4）：私有缓存一天。 */
export const MEDIA_CACHE_CONTROL = 'private, max-age=86400'

// ---------------------------------------------------------------------------
// 路径：请求只能**选**一条路径，不能**写**一条路径
// ---------------------------------------------------------------------------

/**
 * 把一段用户可控的值中和成单个安全的路径分量：只留 `A-Za-z0-9_.@-`，其余换成 `_`。
 *
 * 与 `segment.js` 的 `sanitizeSegment` 同一条规则，区别只在空值：那里让调用方用
 * `safeSegment` 拒绝空串，这里把空串落成 `_`（请求缺参数是「请求不合法」，由 `resolve`
 * 统一回 `bad_args`，不该在拼路径这一步先抛一句内部错误）。它**不是单射**——
 * `a/b` 与 `a_b` 都会变成 `a_b`；这对缓存无影响（缓存键另算，见 `cacheKeyOf`）。
 *
 * @param {unknown} value
 */
export function safeName(value) {
  const clean = String(value ?? '').replace(/[^A-Za-z0-9_.@-]/g, '_')
  return clean === '' ? '_' : clean
}

/**
 * `child` 是否真的在 `root` 里面（Windows 上大小写不敏感）。
 *
 * 「在里面」按**段**判，不按前缀判：`relative()` 回 `.._.._etc_passwd\\k.png` 时它确实在里面，
 * 但以 `..` 开头——用 `startsWith('..')` 会把一个合法的中和名（`../` → `.._.._`）误判成穿越。
 * 所以逐段看：任何一段是 `..`、或结果仍是绝对路径，就判在外面。
 *
 * 拼完路径**必须**再核对一次：`safeName` 已经挡掉了分隔符与驱动器冒号，但「两道都对」
 * 比「一道应该够」便宜得多，而且这里不依赖任何对 path 语义的假设。
 */
function inside(root, child) {
  const rel = relative(root, child)
  if (!rel || isAbsolute(rel)) return false
  return !rel.split(/[\\/]/).includes('..')
}

/** 媒体缓存根：`<live-cache>/<account>/media`。账号本身也过一遍 `liveCacheDir` 的规则。 */
export function mediaRoot(account) {
  return join(liveCacheDir(account), MEDIA_DIR)
}

/** 账号 + 会话子目录：`<媒体根>/<talker>`——按会话分桶，免得一个目录里几十万个文件。 */
function talkerDir(root, talker) {
  return join(root, safeName(talker))
}

/** 一条请求的缓存键：任何一段不同，就是另一个文件。 */
export function cacheKeyOf({ talker, localId, ts, kind }) {
  return `${safeName(talker)}-${safeName(localId)}-${safeName(ts)}-${safeName(kind)}`
}

/**
 * 图片缓存文件：`<媒体根>/<talker>/<talker>-<localId>-<ts>-image.<ext>`。
 *
 * 文件名里带上被中和的参数（`safeName`），所以「哪个文件对应哪条消息」不用打开文件也看得出来。
 * `ext` 只来自 mime 白名单（`.png` / `.jpg` / `.webp` / `.gif`），认不出就 `.bin`——
 * 后缀**不参与**任何判断（路由的 `content-type` 取自侧车回的 mime）。
 */
function imageFileFor(root, request, ext) {
  const file = join(talkerDir(root, request.talker), `${cacheKeyOf(request)}.${ext}`)
  if (!inside(root, file)) {
    throw badArgs(
      `会话名拼出来的路径不在媒体缓存里，拒绝访问：${JSON.stringify(String(request.talker ?? ''))}`,
      '刷新会话列表后重新点开这条消息。',
    )
  }
  return file
}

/** 扩展名白名单：mime → 落盘后缀（**只为了好看与调试**，路由的 content-type 取自 mime）。 */
const EXT_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

const MIME_BY_EXT = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

/** 缓存里可能存在的后缀（找缓存文件时按这个顺序试）。 */
const CACHE_EXTS = ['png', 'jpg', 'webp', 'gif', 'bin']

function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

// ---------------------------------------------------------------------------
// 请求校验
// ---------------------------------------------------------------------------

/**
 * 把 URL 查询参数（或 RPC 参数）解析成一条**具体**的媒体请求。
 *
 * 与 `data.js` 的口径一致：缺什么就报什么，**不猜**。`ts` 用来消歧（`local_id` 只在单个
 * 时间分片内唯一，跨分片撞号是常态），必须是有限的非负整数秒。
 *
 * @param {{ account?: unknown, talker?: unknown, localId?: unknown, ts?: unknown, kind?: unknown }} query
 * @returns {{ account: string, talker: string, localId: number, ts: number, kind: 'image'|'video' }}
 */
export function parseMediaQuery(query) {
  const source = query ?? {}
  const account = typeof source.account === 'string' ? source.account.trim() : ''
  if (!account) {
    throw badArgs('缺少账号参数：media 路由每个请求都必须带 account', '先在面板右上角选一个微信账号。')
  }
  const talker = typeof source.talker === 'string' ? source.talker.trim() : ''
  if (!talker) {
    throw badArgs('缺少会话参数 talker', '刷新会话列表后重新点开这条消息。')
  }
  const kind = String(source.kind ?? '').trim()
  if (!MEDIA_KINDS.includes(kind)) {
    throw badArgs(
      `kind 只能是 image / video，收到 ${JSON.stringify(kind)}`,
      '这条消息不是图片也不是视频；别为它请求媒体。',
    )
  }
  const localId = Number(source.localId)
  if (!Number.isSafeInteger(localId) || localId <= 0) {
    throw badArgs(
      `localId 必须是正整数，收到 ${JSON.stringify(source.localId ?? null)}`,
      '消息的 local_id 来自历史接口，别自己拼。',
    )
  }
  const rawTs = source.ts === undefined || source.ts === null || source.ts === '' ? 0 : Number(source.ts)
  if (!Number.isFinite(rawTs) || rawTs < 0 || rawTs >= 1e12) {
    throw badArgs(
      `ts 必须是有限的 unix 秒（>= 0 且 < 1e12），收到 ${JSON.stringify(source.ts)}`,
      '把历史接口返回的那条消息的 ts 原样传来。',
    )
  }
  return { account, talker, localId, ts: Math.floor(rawTs), kind }
}

// ---------------------------------------------------------------------------
// Range：`bytes=…` → `{start, end}` / `{unsatisfiable: true}` / `null`
// ---------------------------------------------------------------------------

/**
 * 解析一条 `Range` 请求头（RFC 9110 §14.1.2 的 `bytes` 单位，只支持**单段**）。
 *
 * @param {unknown} header `Range` 头的原文
 * @param {number} size 文件总字节数
 * @returns {null | {start: number, end: number} | {unsatisfiable: true}}
 *   - `null`：没有 Range、或头写得看不懂 / 不是 `bytes` 单位 / 多段（合规做法是**忽略**它、回整份 200）；
 *   - `{start, end}`：闭区间，已经按文件大小夹好；
 *   - `{unsatisfiable: true}`：格式对、但区间落在文件外（`416`）。
 */
export function parseRange(header, size) {
  if (typeof header !== 'string' || !header.trim()) return null
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header)
  if (!match) return null
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return null
  const total = Number.isFinite(size) && size > 0 ? Math.floor(size) : 0
  // 0 字节文件的任何区间都落空（`bytes=0-` 也不例外）。
  if (total === 0) return { unsatisfiable: true }

  if (rawStart === '') {
    // 后缀区间 `bytes=-N`：最后 N 个字节。
    const suffix = Number(rawEnd)
    if (!Number.isSafeInteger(suffix)) return { unsatisfiable: true }
    if (suffix === 0) return { unsatisfiable: true }
    return { start: Math.max(0, total - suffix), end: total - 1 }
  }

  const start = Number(rawStart)
  if (!Number.isSafeInteger(start)) return { unsatisfiable: true }
  if (start >= total) return { unsatisfiable: true }
  const end = rawEnd === '' ? total - 1 : Math.min(Number(rawEnd), total - 1)
  if (!Number.isSafeInteger(end) || end < start) return { unsatisfiable: true }
  return { start, end }
}

/** `206` 的 `Content-Range`。 */
export function contentRange(range, size) {
  return `bytes ${range.start}-${range.end}/${size}`
}

// ---------------------------------------------------------------------------
// 侧车
// ---------------------------------------------------------------------------

/** 从 content blocks 里取那段 JSON（`sidecar.py` 把工具结果包成 text 块）。 */
function jsonOfBlocks(blocks) {
  const text = (Array.isArray(blocks) ? blocks : [])
    .filter((block) => block && block.type === 'text')
    .map((block) => String(block.text ?? ''))
    .join('\n')
  if (!text.trim()) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** 失败信封 → 异常，`error_code` 原样带上（`envelope.js` 会按码还原）。 */
function failureOf(envelope, what) {
  const detail = typeof envelope?.detail === 'string' && envelope.detail.trim()
    ? envelope.detail
    : `${what}失败（${envelope?.error_code || '未知原因'}）`
  const err = new SidecarError(detail, { code: envelope?.error_code || 'tool_error' })
  err.error_code = envelope?.error_code || 'internal_error'
  if (envelope?.suggestion !== undefined) err.suggestion = envelope.suggestion
  err.stage = envelope?.stage ?? 'media'
  return err
}

/** 视频命中：`{ path, size, name? }`。`path` 是磁盘原文件，**不复制**进缓存。 */
function videoHit(path, size, name) {
  return { path, size, ...(name === undefined ? {} : { name }) }
}

/**
 * 解析一条视频消息的磁盘文件。两条来路：
 *
 *   1. 侧车 `read_history` 给的 `video_path`——`wechat_core.attach_video` 已经走过
 *      hardlink 换名 + 「磁盘字节数 == 消息里的 length」这条判据，最可信；
 *   2. 侧车没给（消息没有 `video_len` 时它一定不给，而本机大量视频就是这样）：
 *      从**同一页**里找这条消息，按它的 `video_md5` 认文件名。只承认
 *      `<md5>_<数字>.mp4` 这个形状——那是微信自己落的转码正片的名字；
 *      形状不对就是「没有」，**绝不**把别人的视频放出来。
 *
 * 第 2 条要额外一次 `read_history` 吗？不要：`read_history` 返回的每条消息都带着
 * `video_md5`，而磁盘文件的名字就在 `video_path` 里（有 length 时）——没有 length 时
 * 侧车不给 `video_path`，我们也没有别的来源能拿到那个文件名（`video_file_path` 没登记进
 * 侧车的 DISPATCH，且本任务不许改 `vendor/`）。所以**如实报 `video_missing`**，
 * 并在 suggestion 里告诉用户「在微信里点开一次」——这正是拿到 length 的那条路。
 */
export async function probeVideoFile({ rawCall, talker, localId, ts }) {
  const decode = (path) => (typeof path === 'string' && path && extname(path).toLowerCase() === '.mp4' ? path : '')
  const sizeOf = (path) => {
    try {
      return statSync(path).size
    } catch {
      return -1
    }
  }

  /** 在侧车给的那一页里找**这一条**（local_id + ts 都要对上；ts 为 0 时不比 ts）。 */
  const pick = (page) => {
    const messages = Array.isArray(page?.messages) ? page.messages : []
    return messages.find((message) => (
      Number(message?.local_id) === localId
      && (ts === 0 || Number(message?.ts) === ts)
    )) ?? null
  }

  let page = null
  if (typeof rawCall === 'function') {
    try {
      // `before_ts` 是**严格小于**，所以 +2 把这条自己也取回来（同秒的消息一并带上）。
      const blocks = await rawCall('read_history', {
        talker,
        limit: 12,
        ...(ts > 0 ? { before_ts: ts + 2 } : {}),
      })
      page = jsonOfBlocks(blocks)
    } catch {
      page = null
    }
  }
  const message = pick(page)
  if (message?.type !== 43) return null
  const known = decode(message?.video_path)
  if (known) {
    const size = sizeOf(known)
    if (size > 0) return videoHit(known, size, basename(known))
  }
  // 侧车没给路径：只有当它给的**文件名形状**能证明这是这条消息的文件时才算。
  const md5 = String(message?.video_md5 ?? '').toLowerCase()
  const path = decode(message?.video_file)
  if (!/^[0-9a-f]{32}$/.test(md5) || !path) return null
  if (!new RegExp(`^${md5}_\\d+\\.mp4$`).test(basename(path).toLowerCase())) return null
  const size = sizeOf(path)
  return size > 0 ? videoHit(path, size, basename(path)) : null
}

// ---------------------------------------------------------------------------
// 工厂
// ---------------------------------------------------------------------------

/**
 * @param {object} options
 * @param {{ rawCall?: (tool: string, args?: object) => Promise<unknown> }} [options.sidecar]
 * @param {object} [options.data] `data.js` 的门面。当前**不用**：视频要拿到未归一的消息
 *   （`data.js` 的 `normalizeMessage` 会丢掉 `video_path`），所以视频直接走 `rawCall`。
 *   留着这个参数是为了调用方不必因本模块的内部取舍改签名。
 * @param {{ root?: string }} [options.cache] 只在测试里给一个临时目录；正常走 `liveCacheDir(account)`。
 * @param {(line: string) => void} [options.log]
 */
export function createMedia({ sidecar, data, cache, log } = {}) {
  const say = typeof log === 'function' ? log : () => {}
  // 测试给的根目录；生产里每取一次都从 `liveCacheDir(account)` 现拼，账号不可能穿越出缓存根。
  const fixedRoot = typeof cache?.root === 'string' && cache.root ? cache.root : null

  /** 在途解密：同一个请求的两次并发 `resolve` 共用一个 Promise（不让侧车解两遍）。 */
  const inflight = new Map()

  /** 媒体缓存根。**路径的唯一来源**：请求里的任何字段都只作为被中和的分量参与。 */
  function rootOf(account) {
    return join(fixedRoot ?? liveCacheDir(account), MEDIA_DIR)
  }

  async function rawCall(tool, args) {
    if (!sidecar || typeof sidecar.rawCall !== 'function') {
      throw new SidecarError('微信侧车还没就绪：媒体服务需要侧车', { code: 'not_running' })
    }
    return sidecar.rawCall(tool, args)
  }

  /** 在会话目录里找已有的缓存文件（后缀按白名单试，**不看**请求里的任何东西）。 */
  function findCachedImage(root, request) {
    const dir = talkerDir(root, request.talker)
    const key = cacheKeyOf(request)
    let names
    try {
      names = readdirSync(dir)
    } catch {
      return null
    }
    const want = new Set(CACHE_EXTS.map((ext) => `${key}.${ext}`))
    const hit = names.find((name) => want.has(name))
    if (!hit) return null
    const file = join(dir, hit)
    if (!inside(root, file)) return null
    let size
    try {
      size = statSync(file).size
    } catch {
      return null
    }
    if (size <= 0) {
      // 0 字节的缓存是坏文件（写到一半 / 磁盘满）：删掉，当下当没有，让下面重新解密一次。
      rmSync(file, { force: true })
      return null
    }
    const ext = extname(hit).slice(1).toLowerCase()
    return { file, mime: MIME_BY_EXT[ext] ?? 'application/octet-stream', size, etag: etagOf(request, size) }
  }

  /** 图片：缓存 → 侧车解密 → 落盘。返回 `{ file, mime, size, etag }`。 */
  async function resolveImage(request) {
    const root = rootOf(request.account)
    const cached = findCachedImage(root, request)
    if (cached) {
      say(`media: 命中缓存 ${cached.file}`)
      return cached
    }
    const key = `${request.account}\u0000${cacheKeyOf(request)}`
    const running = inflight.get(key)
    if (running) return running
    const pending = (async () => {
      const blocks = await rawCall('wechat_image_fetch', {
        account: request.account,
        talker: request.talker,
        local_id: request.localId,
        ts: request.ts,
      })
      const answer = jsonOfBlocks(blocks)
      if (!answer || typeof answer !== 'object') {
        throw new SidecarError('侧车对 wechat_image_fetch 返回的不是 JSON', { code: 'bad_response' })
      }
      if (answer.ok !== true || isErrorEnvelope(answer)) {
        throw failureOf(answer, '取图片')
      }
      const mime = typeof answer.mime === 'string' && answer.mime.includes('/') ? answer.mime : 'image/png'
      if (typeof answer.data !== 'string' || !answer.data) {
        throw failureOf({ error_code: 'image_missing', detail: '侧车说取到了图片，但没有带图数据' }, '取图片')
      }
      const bytes = Buffer.from(answer.data, 'base64')
      if (bytes.length === 0) {
        // 空图不是成功：回一个 0 字节的文件，页面就是一张破图，而且更难查（与 `data.js` 同一口径）。
        throw failureOf({ error_code: 'image_missing', detail: '侧车返回的图片数据解码后是 0 字节' }, '取图片')
      }
      const file = imageFileFor(root, request, EXT_BY_MIME[mime] ?? 'bin')
      mkdirSync(dirname(file), { recursive: true })
      // 先写临时文件再改名：中途失败不会留下半截图（与 `cache.js` 同一套做法）。
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      writeFileSync(tmp, bytes)
      try {
        renameSync(tmp, file)
      } catch (err) {
        rmSync(tmp, { force: true })
        throw err
      }
      return { file, mime, size: bytes.length, etag: etagOf(request, bytes.length) }
    })()
    inflight.set(key, pending)
    const settle = () => {
      if (inflight.get(key) === pending) inflight.delete(key)
    }
    pending.then(settle, settle)
    try {
      return await pending
    } catch (err) {
      // 侧车失败原样上抛，只补一句「是哪条消息」；**码不动**（`envelope.js` 按 `err.error_code` 还原）。
      if (err instanceof SidecarError && typeof err.message === 'string' && !err.message.includes(request.talker)) {
        err.message = `${err.message}（${request.talker} local_id=${request.localId}）`
      }
      throw err
    }
  }

  /** 视频：只找磁盘上那份 mp4，**不复制**。返回 `{ file, mime, size, etag }`。 */
  async function resolveVideo(request) {
    let hit = null
    try {
      hit = await probeVideoFile({
        rawCall,
        talker: request.talker,
        localId: request.localId,
        ts: request.ts,
      })
    } catch (err) {
      // 侧车的失败（环境没就绪之类）**照抛**——那不是「视频不在本地」。
      if (err instanceof SidecarError && err.error_code && err.error_code !== 'internal_error') throw err
      hit = null
    }
    if (!hit) {
      const err = new SidecarError(
        `本机没有这段视频（${request.talker} local_id=${request.localId}）：微信只在你看过/存过之后才把它留在磁盘上`,
        { code: 'tool_error' },
      )
      err.error_code = VIDEO_MISSING
      err.suggestion = '在微信里点开一次这段视频（它下载到本机后就能播放），或让对方重发。'
      err.stage = 'media'
      throw err
    }
    return {
      file: hit.path,
      mime: 'video/mp4',
      size: hit.size,
      etag: etagOf({ ...request, name: hit.name ?? basename(hit.path) }, hit.size),
    }
  }

  /**
   * 取一条媒体的本地文件。
   *
   * @param {{ account: string, talker: string, localId: number|string, ts?: number|string, kind: 'image'|'video' }} request
   * @returns {Promise<{file: string, mime: string, size: number, etag: string}>}
   */
  async function resolve(request) {
    const clean = parseMediaQuery(request)
    return clean.kind === 'video' ? resolveVideo(clean) : resolveImage(clean)
  }

  /**
   * 元信息（路由的 `HEAD` / `304` 判断用）：`{ file, mime, size, etag }`。
   *
   * 与 `resolve` 同一条路——缓存命中时它零侧车调用，未命中时才解一次密并落盘。
   * 不另写一条「只 stat 不动手」的路：那会让 `HEAD` 与 `GET` 对同一请求给出不同的真值。
   */
  async function stat(request) {
    return resolve(request)
  }

  return { resolve, stat }
}

/**
 * 强 `ETag`：内容变了它就变。
 *
 * 图片带 `<16 字节 md5>`，所以直接用内容 md5（与缓存文件同名的那一把）；视频是磁盘上的
 * 原文件，用 `md5 + 文件名 + 字节数` 拼一把——文件被微信换掉（同名不同内容）时也认得出。
 */
export function etagOf(request, size) {
  const md5 = typeof request?.md5 === 'string' ? request.md5.toLowerCase() : ''
  if (/^[0-9a-f]{32}$/.test(md5)) return `"${md5}"`
  const hash = createHash('md5')
  hash.update(`${cacheKeyOf(request)}\u0000${request?.name ?? ''}\u0000${size}`)
  return `"${hash.digest('hex')}"`
}

/** 导出给测试：`file` 是否真的在 `root` 里面（路由不依赖它，拼路径处已经核对过）。 */
export function insideMediaRoot(root, file) {
  return inside(root, file)
}
