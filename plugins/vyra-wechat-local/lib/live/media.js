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
//      （`<live-cache>/<account>/media/<talker>-<哈希>/<talker>-<localId>-<ts>-image.<ext>`），
//      之后每翻一页历史都只读盘；缓存键 = 会话 + local_id + ts + kind（见 `cacheKeyOf`），
//      目录由 `talkerDir` 给出（中和名 + 短哈希，不同会话一定不同目录）。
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
// 磁盘上的文件名既不是消息里的 md5 也不是 newmd5，只能经 `hardlink.db` 的
// `video_hardlink_info_v4` 换名，再按「磁盘字节数 == 消息里的 `video_len`」确认。
// 两条都在 Python 里（`wechat_core.attach_video`，`wechat_core.py:2025`），所以这里请侧车
// 跑一次 `read_history` 取回这条消息，**只认它附带的 `video_path`**——那是上面两条判据
// 都过了才会有的字段。没有它就没有证据，回 `video_missing`（404）。
//
// 为什么不自己按 md5 去磁盘上认领：`<md5>_<数字>.mp4` 这种名字里只是把消息自己的 md5
// 复述一遍，说明不了字节数；拿它当证据等于绕过 `attach_video` 的大小校验，可能把别人的
// 视频挂到这一条下面。（这一版曾有这么一支兜底，复审时删掉了。）
import { createHash } from 'node:crypto'
import { mkdir, realpath, rename, rm, stat as statFile, writeFile } from 'node:fs/promises'
import { statSync } from 'node:fs'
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
 * 统一回 `bad_args`，不该在拼路径这一步先抛一句内部错误）。
 *
 * **它不单射**：`a/b` 与 `a_b` 都会变成 `a_b`。单独拿它当目录名就会让两个不同的会话
 * 共用一份缓存（真实存在的 `wxid_x_xxx`、`xxx@openim`、`@chatroom` 这一批 id 就会撞），
 * 于是「删掉 A 的缓存」会删到 B 的。所以**目录**那一层必须再加一个原始值的短哈希
 * （见 `talkerDir`）；缓存**文件名**里仍然只用它——文件名的前一段是靠目录分桶的，
 * 不同会话的文件本来就不在同一个目录里。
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

/**
 * 一个会话的短哈希（8 位十六进制）：给 `talkerDir` 补上「单射」这一半。
 *
 * 用 `sha256` 的前 8 位而不是别的：同一份代码（Node 的 `crypto`）在写缓存与删缓存两条路上
 * 必须算出**同一个**值，而这两条路在不同的模块里（`media.js` / `data.js`）。
 */
function talkerHash(talker) {
  return createHash('sha256').update(`talker\u0000${String(talker ?? '')}`, 'utf8').digest('hex').slice(0, 8)
}

/**
 * 账号 + 会话子目录：`<媒体根>/<safeName(talker)>-<哈希>`——按会话分桶，免得一个目录里
 * 几十万个文件。
 *
 * **为什么后面一定要挂那个哈希**（复审 C5）：`safeName` 不单射，`wxid/a` 与 `wxid_a` 会
 * 中和成同一段，两个不同的会话于是共用一份缓存——「删掉这个会话的缓存」就成了「删掉
 * 另一个会话的缓存」。挂上原始值的短哈希之后，不同 talker 一定是不同的目录（64 位碰撞
 * 在这里是理论问题，不是工程问题）。
 *
 * ⚠️ 这一处改了目录形状，**之前写下的缓存文件就再也找不到了**（它们会在旧的
 * `<媒体根>/<safeName(talker)>/` 下）：媒体缓存是可以随时重新生成的副产物，删了下次
 * 取图会重新解密一次，所以**不做迁移**，也不去清理旧目录。
 */
export function talkerDir(root, talker) {
  return join(root, `${safeName(talker)}-${talkerHash(talker)}`)
}

/** 缓存键（不含目录）：`<talker>-<localId>-<ts>-<kind>`。目录由 `talkerDir` 分桶。 */
export function cacheKeyOf({ talker, localId, ts, kind }) {
  return `${safeName(talker)}-${safeName(localId)}-${safeName(ts)}-${safeName(kind)}`
}

/**
 * 图片缓存文件：`<媒体根>/<talker>-<哈希>/<talker>-<localId>-<ts>-image.<ext>`。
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

/** 缓存里可能存在的后缀（找缓存文件时按这个顺序试；`data.js` 的「删缓存」也读它）。 */
export const CACHE_EXTS = ['png', 'jpg', 'webp', 'gif', 'bin']

function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

// ---------------------------------------------------------------------------
// 请求校验
// ---------------------------------------------------------------------------

/** 一个路径分量最多多长（字节）。真实 wxid / 群号远短于此；超了必然是伪造或损坏。 */
const MAX_SEGMENT_LENGTH = 256

/**
 * 把 URL 查询参数（或 RPC 参数）解析成一条**具体**的媒体请求。
 *
 * 与 `data.js` 的口径一致：缺什么就报什么，**不猜**。`ts` 用来消歧（`local_id` 只在单个
 * 时间分片内唯一，跨分片撞号是常态），必须是有限的非负整数秒。
 *
 * 长度上限不是洁癖：5000 字的 talker 拼出来的目录名在 Windows 上必然 `ENOENT`/`ENAMETOOLONG`，
 * 而且那个报错里带着缓存根的绝对路径。在**参数**这一层就拒掉，页面拿到的是 `bad_args`。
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
  if (account.length > MAX_SEGMENT_LENGTH) {
    throw badArgs(`account 过长（${account.length} 字符，上限 ${MAX_SEGMENT_LENGTH}）`, '账号直接用设置页里列出的 wxid。')
  }
  const talker = typeof source.talker === 'string' ? source.talker.trim() : ''
  if (!talker) {
    throw badArgs('缺少会话参数 talker', '刷新会话列表后重新点开这条消息。')
  }
  if (talker.length > MAX_SEGMENT_LENGTH) {
    throw badArgs(`talker 过长（${talker.length} 字符，上限 ${MAX_SEGMENT_LENGTH}）`, '会话 id 直接用会话列表返回的那个。')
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
 * 解析一条视频消息的磁盘文件。
 *
 * **唯一的证据链**：向侧车要这条消息，用它带来的 `video_path`。`video_path` 由
 * `wechat_core.attach_video`（`wechat_core.py:2025`）给出，它在给之前做了两件事：
 *   1. 用 `_video_hardlink()` 把消息的 `video_md5` 换成**微信自己落的那个文件名**；
 *   2. 只在「磁盘字节数 == 消息里的 `video_len`」时才附上路径。
 * 第 2 条是消息 ↔ 文件之间**唯一**的证据。没有它，md5 只能说「这条消息引用过这段内容」，
 * 说不了「磁盘上这个文件就是它」——所以这里**不做任何按文件名的推测**：`video_path`
 * 没有就回「没有」。
 *
 * 实测（本机 122 条视频消息 / 磁盘上 55 个文件）：55 条带 `video_len`，`attach_video`
 * 对这 55 条全部给出了 `video_path`；剩下 67 条的消息根本没有引用任何本地文件。
 * 也就是说这条证据链在本机足以覆盖所有「磁盘上真有文件」的情况。
 *
 * 以前这里还有一支「侧车没给 `video_path` 时按 `<md5>_<数字>.mp4` 的文件名形状认领」的兜底，
 * 已删除：那个形状只是把消息自己的 md5 再说一遍，说明不了字节数，等于绕过上面第 2 条证据。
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

  if (typeof rawCall !== 'function') return null

  /** 在侧车给的那一页里找**这一条**（local_id + ts 都要对上；ts 为 0 时不比 ts）。 */
  const pick = (page) => {
    const messages = Array.isArray(page?.messages) ? page.messages : []
    return messages.find((message) => (
      Number(message?.local_id) === localId
      && (ts === 0 || Number(message?.ts) === ts)
    )) ?? null
  }

  let blocks
  try {
    // `before_ts` 是**严格小于**，所以 +2 把这条自己也取回来（同秒的消息一并带上）。
    blocks = await rawCall('read_history', {
      talker,
      limit: 12,
      ...(ts > 0 ? { before_ts: ts + 2 } : {}),
    })
  } catch (err) {
    // 侧车报的错（环境没就绪等比「没有视频」更要紧）**照抛**，别被下面当成「没有」吞掉。
    if (err instanceof SidecarError && err.code && err.code !== 'tool_error' && err.code !== 'internal_error') {
      throw err
    }
    return null
  }

  const message = pick(jsonOfBlocks(blocks))
  if (message?.type !== 43) return null
  const path = decode(message?.video_path)
  if (!path) return null
  const size = sizeOf(path)
  return size > 0 ? videoHit(path, size, basename(path)) : null
}

// ---------------------------------------------------------------------------
// 工厂
// ---------------------------------------------------------------------------

/**
 * @param {object} options
 * @param {{ rawCall?: (tool: string, args?: object) => Promise<unknown> }} [options.sidecar]
 * @param {{ root?: string }} [options.cache] 只在测试里给一个临时**媒体缓存根**；正常走
 *   `mediaRoot(account)`。注入的 `root` 就是媒体根本身（`<…>/media` 那一层），
 *   **不再**往里拼 `MEDIA_DIR`——与 `createData({ mediaDir })` 是同一个含义，两处可以互相
 *   取代（复审 C1：以前一处拼、一处不拼，测试用 A 处落盘、用 B 处断言，证不了生产路径）。
 * @param {(line: string) => void} [options.log]
 */
export function createMedia({ sidecar, cache, log } = {}) {
  const say = typeof log === 'function' ? log : () => {}
  // 测试给的媒体根；生产里每取一次都从 `mediaRoot(account)` 现拼，账号不可能穿越出缓存根。
  const fixedRoot = typeof cache?.root === 'string' && cache.root ? cache.root : null

  /** 在途解密：同一个请求的两次并发 `resolve` 共用一个 Promise（不让侧车解两遍）。 */
  const inflight = new Map()

  /** 媒体缓存根。**路径的唯一来源**：请求里的任何字段都只作为被中和的分量参与。 */
  function rootOf(account) {
    return fixedRoot ?? mediaRoot(account)
  }

  async function rawCall(tool, args) {
    if (!sidecar || typeof sidecar.rawCall !== 'function') {
      throw new SidecarError('微信侧车还没就绪：媒体服务需要侧车', { code: 'not_running' })
    }
    return sidecar.rawCall(tool, args)
  }

  /**
   * 在会话目录里找已有的缓存文件。
   *
   * **不 `readdir` 整目录**：一个聊了几年的会话目录里可能有几千张图，每来一张新图都同步列一遍
   * 会把事件循环卡住。改成按白名单后缀直接 `stat`（最多 5 次，命中就停），异步、可并发。
   * 后缀只来自 `CACHE_EXTS`，**不看**请求里的任何东西。
   */
  async function findCachedImage(root, request) {
    const dir = talkerDir(root, request.talker)
    const key = cacheKeyOf(request)
    for (const ext of CACHE_EXTS) {
      const file = join(dir, `${key}.${ext}`)
      if (!inside(root, file)) continue
      let size
      try {
        // `statFile` 而不是 `stat`：工厂自己的 `stat(request)` 会把这个名字盖住
        //（ESM 里同名函数声明在闭包内遮蔽 import，第一次就踩了）。
        size = (await statFile(file)).size
      } catch {
        continue
      }
      if (size <= 0) {
        // 0 字节的缓存是坏文件（写到一半 / 磁盘满）：删掉，当下当没有，让下面重新解密一次。
        await rm(file, { force: true }).catch(() => {})
        continue
      }
      return { file, mime: MIME_BY_EXT[ext] ?? 'application/octet-stream', size, etag: etagOf(request, size) }
    }
    return null
  }

  /** 图片：缓存 → 侧车解密 → 落盘。返回 `{ file, mime, size, etag }`。 */
  async function resolveImage(request) {
    const root = rootOf(request.account)
    // 在途优先：同一个请求已经在处理，共用一个 Promise。
    // **必须在第一个 `await` 之前登记**，否则两个并发调用会都走过检查、各解一次。
    const key = `${request.account}\u0000${cacheKeyOf(request)}`
    const running = inflight.get(key)
    if (running) return running
    const pending = (async () => {
      const cached = await findCachedImage(root, request)
      if (cached) {
        say(`media: 命中缓存 ${cached.file}`)
        return cached
      }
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
      // 先写临时文件再改名：中途失败不会留下半截图（与 `cache.js` 同一套做法）。
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      try {
        await mkdir(dirname(file), { recursive: true })
        await writeFile(tmp, bytes)
        await rename(tmp, file)
      } catch (err) {
        await rm(tmp, { force: true }).catch(() => {})
        // 磁盘错误（名字太长 / 没权限 / 满了）**不能**原样吐给页面：Node 的报错里带着
        // 缓存根的绝对路径（`ENOENT … mkdir 'C:\\Users\\…'`），那是用户机器的隐私。
        // 换成一句说得清的话，原文只进日志。
        say(`media: 写入缓存失败 ${file}：${String(err?.message ?? err)}`)
        throw failureOf(
          { error_code: 'cache_write_failed', detail: `图片解密成功，但写不进本地缓存（${err?.code ?? '未知原因'}）` },
          '写缓存',
        )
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

  /**
   * 视频：只找磁盘上那份 mp4，**不复制**。返回 `{ file, mime, size, etag }`。
   *
   * 与图片一样按请求键**去重**：一次翻开历史可能同时冒出十几条视频，逐条发 `read_history`
   * 会把侧车（单进程、一次一条）顶住；同一条请求并发两次则共用一个 Promise。
   */
  async function resolveVideo(request) {
    const key = `video\u0000${request.account}\u0000${cacheKeyOf(request)}`
    const running = inflight.get(key)
    if (running) return running
    const pending = (async () => {
      const hit = await probeVideoFile({
        rawCall,
        talker: request.talker,
        localId: request.localId,
        ts: request.ts,
      })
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
    })()
    inflight.set(key, pending)
    const settle = () => {
      if (inflight.get(key) === pending) inflight.delete(key)
    }
    pending.then(settle, settle)
    return pending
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

/**
 * `child` 是否真的在 `root` 解析到的那棵树上——**按磁盘上的真路径**判（复审 C4）。
 *
 * 上面那个 `inside()` 只看字符串：`<媒体>/<talker>/` 若被换成指向别处的目录联接（junction）
 * 或符号链接，字符串上它还在根里，`rm()` 却会把根外面的文件删掉。所以「删缓存」这一步
 * 要按 `realpath` 再判一次：
 *
 *   1. `root` 先 `realpath`（缓存根本身可能是软链）；
 *   2. `child` 的**父目录** `realpath`——文件本身可能是软链，那不影响「删掉的是不是这条
 *      缓存」：`rm` 删的是链本身，不会顺着链去删目标。真正要拦的是**目录**那一跳；
 *   3. 两边都要求解析成功；任何一侧解析不出来（目录不存在 / 没权限）就判「不在」——
 *      删缓存那边本来就是「找不到就不删」，不需要区分原因。
 *
 * @param {string} root 媒体缓存根（字符串路径）
 * @param {string} child 要删的那个文件
 * @returns {Promise<boolean>}
 */
export async function insideMediaRootReal(root, child) {
  try {
    const realRoot = await realpath(root)
    const realDir = await realpath(dirname(child))
    return inside(realRoot, join(realDir, basename(child)))
  } catch {
    return false
  }
}
