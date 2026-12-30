// `lib/live/resources.js` —— 资源浏览页的**纯函数**：条目归一、四种状态、不完整时的说法。
//
// 与 `contacts.js`、`chat-ops.js` 同一条理由：页面里那些「什么时候说什么话」的判断，
// 每一条都有真实的坑，写进 JSX 就会变成一串顺手写的 `if`，而且渲染冒烟只能证明「这一次渲染
// 长什么样」，证不了「哪种情况下该说哪句话」。所以判定放在这里，页面只负责画。
//
// 这一页最容易说错的话有四句，本文件逐条钉住：
//
//   1. **`total` 是 `null` 时不许说成 0。** 侧车在「窗口外还有会话」「有表读失败」时给
//      `total: null`（`vendor/wechat/vyra_live.py` 的 `tool_media_index`）。把它显示成
//      「0 张」或「共 null 张」都会让用户以为这里真的没东西。
//   2. **「这次没扫到」与「本机没有」是两件事。** `scanned.skipped` 是「扫到了媒体消息、
//      但磁盘上没有那份文件」的条数——那正是用户最常见的那句「我明明发过这张图」。
//      它必须单独说出来，而不是混进「这个时间范围内没有媒体」。
//   3. **四种「空」各有各的处置**：微信没运行（去开微信）、图片密钥没就绪（先在微信里点开
//      一张图）、这个范围里真的没有（改时间范围）、真出错（照原文说 + 重试）。
//      把它们合并成一句「没有媒体」就是设计文档 §8 禁止的「失败伪装成空结果」。
//   4. **「更新画质」现在不做。** 资源浏览页原来设计里有一个「重新解密原图」的按钮；
//      侧车这一版没有能换到更高画质的东西（`wechat_image_fetch` 只回它能拿到的那一份），
//      所以页面**不画这个按钮**——一个点了没反应（或点了骗人）的按钮比没有糟得多。
//
// 本文件**不 import React**，也不读文件：node 与浏览器都直接跑，测试逐条钉。
// 唯一的外部依赖是 `stats.js` 的时区常量——「哪天 / 几点」必须与聊天页、统计页同一套口径；
// 失败的分类复用 `src/live/failure.js` 的 `describeFailure`（**没有 React**，`report.js` 也从
// 那里 import 再导出）——「微信没运行 / 图片密钥没就绪」这一句只能有**一份**说法。
// 注意**不能**从 `report.js` 拿：那个文件里有 JSX、`import 'react'`，而 Host 侧（本文件）在
// node 里跑，宿主并不提供 `react` 包。
import { TIME_ZONE } from './stats.js'
import { describeFailure } from './failure.js'
import { dayString, parseDay, resolveRange } from './time-range.js'

/** 条目分档：图片 / 视频。与侧车 `_MEDIA_KINDS` 同一套取值。 */
export const MEDIA_TABS = ['all', 'image', 'video']

/** 资源页上分档的排列顺序：默认「图片」，「全部」留在最后。 */
export const RESOURCE_TABS = Object.freeze(['image', 'video', 'all'])

/** 资源页专用的时间档。3 天没有现成的 preset，由 `resourceRange` 换算。 */
export const RESOURCE_PRESETS = Object.freeze([
  { key: 'today', label: '今天', days: 1 },
  { key: '3d', label: '近 3 天', days: 3 },
  { key: '7d', label: '近 7 天', days: 7 },
  { key: '30d', label: '近 1 个月', days: 30 },
  { key: 'custom', label: '自定义', days: null },
])

/**
 * 资源页的时间档 → 闭区间范围。日界仍由 `time-range.js` 计算（Asia/Shanghai）。
 * @param {string} preset 不含 `custom` 的档位键
 * @param {number} [now] 当前时间（毫秒）
 */
export function resourceRange(preset, now) {
  const entry = RESOURCE_PRESETS.find((item) => item.key === preset)
  if (!entry || !entry.days) return resolveRange('today', { now })
  if (preset !== '3d') return resolveRange(preset, { now })
  const today = resolveRange('today', { now })
  const day = parseDay(today.endDay)
  const shifted = new Date(Date.UTC(day.year, day.month - 1, day.day - (entry.days - 1)))
  const customStart = dayString({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  })
  return { ...resolveRange('custom', { now, customStart, customEnd: today.endDay }), preset }
}

/**
 * 日期框里的起止日期 → 可以拿去查询的范围，或一句拒绝的理由。
 * 少填一头时两者都为 `null`（等用户填完）。
 */
export function customResourceRange(start, end, now) {
  if (!start || !end) return { range: null, error: null }
  try {
    return { range: resolveRange('custom', { now, customStart: start, customEnd: end }), error: null }
  } catch (err) {
    return { range: null, error: `这两个日期用不了：${String(err?.message ?? err)}` }
  }
}

/**
 * 刚取回的一页之后是否还有下一页。
 * @param {object} view `media.index` 的返回
 * @param {number} size 请求时用的页大小
 */
export function hasMoreMedia(view, size) {
  const got = Array.isArray(view?.items) ? view.items.length : 0
  if (got < size) return false
  const next = (Number(view?.offset) || 0) + got
  return Number.isSafeInteger(view?.total) ? next < view.total : true
}

/** 把下一页接在已有条目后面，按键去重（翻页期间可能有新消息挤进来）。 */
export function appendMedia(existing, more) {
  const seen = new Set(existing.map((item) => item.key))
  return [...existing, ...more.filter((item) => {
    if (seen.has(item.key)) return false
    seen.add(item.key)
    return true
  })]
}

/** 摘要行里描述排序方式的那半句。 */
export function streamHint(tab) {
  return `${tab === 'image' ? '图片' : tab === 'video' ? '视频' : '媒体'}按时间倒序流式展示`
}

/** 宽高比判断是不是长截图（长图在卡片里顶部对齐裁切）。 */
export function isLongImage(width, height) {
  return width > 0 && height > 0 && height / width >= 2.8
}

/**
 * 一次预先解密请求的结局：`ok` / `missing`（本机没有这份字节）/ `failed`。
 * @param {number} status 媒体路由的 HTTP 状态码，0 表示请求没发出去
 */
export function decryptResult(status) {
  if ((status >= 200 && status < 300) || status === 304) return 'ok'
  return status === 404 ? 'missing' : 'failed'
}

/** 批量解密结束后给人看的一句话，三种结局分开数。 */
export function decryptSummary({ ok = 0, missing = 0, failed = 0 }) {
  const parts = [`成功 ${ok}`]
  if (missing > 0) parts.push(`本机没有 ${missing}`)
  if (failed > 0) parts.push(`失败 ${failed}`)
  return `批量解密：${parts.join('，')}。已有的解密缓存会直接复用。`
}

/** 查看器图片变换的初始状态与范围。 */
export const VIEW_INITIAL = Object.freeze({ scale: 1, rotate: 0, x: 0, y: 0 })
export const VIEW_MIN_SCALE = 0.1
export const VIEW_MAX_SCALE = 10

/**
 * 图片变换的一步。
 * @param {{scale:number, rotate:number, x:number, y:number}} view
 * @param {'in'|'out'|'zoom'|'cw'|'ccw'|'reset'|'pan'} action
 * @param {number|{x:number,y:number}} [value] zoom 为增量，pan 为新位置
 */
export function nextImageView(view, action, value) {
  const current = view && Number.isFinite(view.scale) ? view : VIEW_INITIAL
  /** 把倍率限制在允许范围内。 */
  const clamp = (scale) => Math.min(VIEW_MAX_SCALE, Math.max(VIEW_MIN_SCALE, Math.round(scale * 100) / 100))
  switch (action) {
    case 'in': return { ...current, scale: clamp(current.scale + 0.25) }
    case 'out': return { ...current, scale: clamp(current.scale - 0.25) }
    case 'zoom': return { ...current, scale: clamp(current.scale + (Number(value) || 0)) }
    case 'cw': return { ...current, rotate: (current.rotate + 90) % 360 }
    case 'ccw': return { ...current, rotate: (current.rotate + 270) % 360 }
    case 'reset': return { ...VIEW_INITIAL }
    case 'pan': return { ...current, x: Number(value?.x) || 0, y: Number(value?.y) || 0 }
    default: return current
  }
}

/**
 * 查看器快捷键 → 动作名；不处理的键返回 `null`。
 * 左右键始终用来切换条目；视频下 Shift + 左右键快退 / 快进。
 * @param {{key:string, shiftKey?:boolean, ctrlKey?:boolean, metaKey?:boolean, altKey?:boolean}} event
 * @param {'image'|'video'} kind
 */
export function viewerShortcut(event, kind) {
  if (!event || event.ctrlKey || event.metaKey || event.altKey) return null
  const key = String(event.key ?? '')
  if (key === 'Escape') return 'close'
  const video = kind === 'video'
  if (key === 'ArrowLeft') return video && event.shiftKey ? 'seek-back' : 'prev'
  if (key === 'ArrowRight') return video && event.shiftKey ? 'seek-forward' : 'next'
  const lower = key.toLowerCase()
  if (lower === 'i') return 'info'
  if (video) {
    if (key === ' ' || lower === 'k') return 'play'
    if (lower === 'm') return 'mute'
    if (key === 'ArrowUp') return 'volume-up'
    if (key === 'ArrowDown') return 'volume-down'
    return null
  }
  if (key === '+' || key === '=') return 'in'
  if (key === '-' || key === '_') return 'out'
  if (lower === 'r') return event.shiftKey ? 'ccw' : 'cw'
  if (key === '0') return 'reset'
  return null
}

/** 视频进度 `m:ss` / `h:mm:ss`。 */
export function durationText(seconds) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`
}

/** 一条媒体可以如实展示的信息行 `[标签, 值]`。 */
export function mediaInfoRows(item) {
  if (!item) return []
  return [
    ['资源类型', item.kind === 'video' ? '视频' : '图片'],
    ['会话', item.name || item.talker],
    ['会话 ID', item.talker],
    ['消息 LocalId', String(item.localId)],
    ['消息时间', `${dayText(item.time)} ${clockText(item.time)}`.trim()],
    ['大小', sizeText(item.size) || '未知'],
    ['md5', item.md5 || '未知'],
    ['文件名', item.file || '未知'],
  ]
}

/** 分档的中文标签（页面与测试共用）。 */
export const MEDIA_TAB_LABELS = { all: '全部', image: '图片', video: '视频' }

/**
 * 空态的几种原因。页面按它选文案，**每一种都不一样**：
 *
 *   - `env`        微信没运行（`describeFailure().env`，且不是图片密钥那一档）
 *   - `image-key`  图片密钥没就绪（`env_not_ready` + `stage: 'media'`）
 *   - `no-media`   这个时间范围里真的没有（真 0 条，且这次扫描是完整的）
 *   - `incomplete` 这次扫描**本来就不完整**（窗口外的会话没进来 / 有表读不了），恰好 0 条。
 *                  真相是「这一批里没有」，**不是**「没有」，也不是「读不到」——所以它有自己的话
 *                  （复审 C2：以前这里借 `error` 的壳，页面上画成「读不到媒体 + 把原文反馈给开发者」，
 *                  既没有原文、也不提「有会话没扫进来」）
 *   - `error`      其它真错误（侧车超时、库读不了…）——**照原文说，并给重试**
 */
export const EMPTY_REASONS = ['env', 'image-key', 'no-media', 'incomplete', 'error']

/** 空态文案。一句话说「发生了什么」+ 一句话说「怎么办」（与 `report.js` 的规矩一致）。 */
export const EMPTY_COPY = {
  env: {
    title: '微信没运行',
    hint: '打开微信、登录并点开一个会话，然后点「重试」。',
  },
  'image-key': {
    title: '图片解密密钥还没拿到',
    hint: '微信只在刚看过图片时才把密钥放进内存：先在微信里点开一张图，再回来点「重试」。',
  },
  'no-media': {
    title: '这个时间范围里没有媒体',
    hint: '本机在这个范围内没有已落盘的图片或视频。试试点「近 7 天」或「近 1 个月」，或者换一个时间范围。',
  },
  incomplete: {
    title: '这一批里没有媒体，但这次没有扫全',
    hint: '有会话没扫进来（或有些会话表读不了），所以这里为空不代表这段时间没有媒体。往前放宽到「近 7 天」或「近 1 个月」再看。',
  },
  error: {
    title: '读不到媒体',
    hint: '点「重试」；若反复失败，把下面的原文反馈给开发者。',
  },
}

/**
 * 条目 → 页面要的形状。**坏条目跳过，不猜**（与 `contacts.js` 的坏行同一条口径）：
 * 没有 `talker` 或没有正整数 `localId` 的条目拼不出媒体地址，画出来必然是一张破图。
 *
 * `key` 是渲染与「删了之后移除」共用的唯一键：`talker + localId + time`。`localId` **只在
 * 单个时间分片内唯一**（`wechat_core._message_by_id` 的说明），所以三样都要带。
 *
 * @param {unknown} item 侧车 `live_media_index` 的一条
 * @param {{ now?: number }} [options] `now` 只用来给「今天 / 昨天」判日（秒）
 * @returns {null | {talker: string, localId: number, time: number, kind: 'image'|'video',
 *   md5: string, file: string, size: number, name: string, key: string,
 *   dayLabel: string, timeLabel: string, sizeLabel: string}}
 */
export function mediaItem(item) {
  if (!item || typeof item !== 'object') return null
  const talker = typeof item.talker === 'string' ? item.talker.trim() : ''
  const localId = Number(item.localId)
  const time = Number(item.time)
  if (!talker || !Number.isSafeInteger(localId) || localId <= 0) return null
  if (!Number.isFinite(time) || time <= 0 || time >= 1e12) return null
  const kind = item.kind === 'video' ? 'video' : 'image'
  return {
    talker,
    localId,
    time: Math.floor(time),
    kind,
    md5: typeof item.md5 === 'string' ? item.md5.toLowerCase() : '',
    file: typeof item.file === 'string' ? item.file : '',
    size: Number.isFinite(item.size) && item.size > 0 ? Math.floor(item.size) : 0,
    name: typeof item.name === 'string' && item.name ? item.name : talker,
    key: mediaKeyOf({ talker, localId, time }),
    dayLabel: dayText(Math.floor(time)),
    timeLabel: clockText(Math.floor(time)),
    sizeLabel: sizeText(item.size),
  }
}

/** 条目的唯一键。渲染的 `key`、删掉之后从列表里摘掉，都用它。 */
export function mediaKeyOf({ talker, localId, time }) {
  return `${talker ?? ''}\u0000${Number(localId) || 0}\u0000${Math.floor(Number(time) || 0)}`
}

/** 一条媒体属于哪一档（`all` 永远收，另外两档按 `kind` 过滤）。 */
export function inTab(item, tab) {
  if (tab === 'image' || tab === 'video') return item?.kind === tab
  return true
}

/** 一段媒体按分档过滤，保持侧车给的顺序（时间倒序）。 */
export function filterByTab(items, tab) {
  const list = Array.isArray(items) ? items : []
  if (tab !== 'image' && tab !== 'video') return list.slice()
  return list.filter((item) => inTab(item, tab))
}

/**
 * 一句话说清「这次的结果完不完整」，**只在真的不完整时才说**。
 *
 * 返回 `{ text, truncatedCount }`：`text` 为空串时页面什么都不画。
 *
 * 说法里刻意不出现任何**总数**：不完整时我们并不知道一共多少条，
 * 「还有 N 条」这种话只有把窗口外的会话也扫一遍才说得出来。
 *
 * @param {{ total: number|null, truncated?: boolean, truncatedTalkers?: string[],
 *   scanned?: { tables_failed?: number }, items?: Array<object> }} view
 * @param {{ tab?: string }} [options] 当前分档（说明这句是「这一档」还是「媒体」）
 */
export function completenessNote(view, { tab = 'all' } = {}) {
  const talkers = Array.isArray(view?.truncatedTalkers) ? view.truncatedTalkers.length : 0
  const incomplete = view?.total === null || view?.truncated === true || talkers > 0
  if (!incomplete) return { text: '', truncatedCount: 0 }
  const what = MEDIA_TAB_LABELS[tab] ?? MEDIA_TAB_LABELS.all
  const parts = []
  if (talkers > 0) {
    parts.push(`有 ${talkers} 个会话没扫进来（媒体太多，一次装不下）`)
  } else {
    parts.push('这次扫描的结果不完整')
  }
  const failed = Number(view?.scanned?.tables_failed) || 0
  if (failed > 0) parts.push(`${failed} 张会话表读不了`)
  parts.push(`所以这里的${what}不是全部，往下翻到的也不一定全`)
  return { text: parts.join('；'), truncatedCount: talkers }
}

/**
 * 「N 张还没下载到本机」那句话。`scanned.skipped === 0` 时返回空串（不画）。
 *
 * 这是资源浏览页最常被误会的一条：发的图不在本机，索引里就**没有它**，用户看到的是
 * 「怎么少了几张」。说清条数比一句「只显示已下载的」有用得多。
 */
export function skippedNote(scanned) {
  const skipped = Number(scanned?.skipped) || 0
  if (skipped <= 0) return ''
  return `另有 ${skipped} 张媒体还没下载到本机（微信只在你看过之后才存下来），所以这里没有它们。`
}

/** 「没扫进来 / 读不了 / 读不到大小」里**能说出口**的那些：数字为 0 的不提。 */
export function scannedSummary(scanned) {
  const rows = Number(scanned?.rows) || 0
  const images = Number(scanned?.images) || 0
  const videos = Number(scanned?.videos) || 0
  const tables = Number(scanned?.tables_queried) || 0
  const unreadable = Number(scanned?.unreadable) || 0
  const parts = []
  if (rows > 0) parts.push(`扫到 ${rows} 条可打开的媒体（图片 ${images}、视频 ${videos}）`)
  if (tables > 0) parts.push(`${tables} 张会话表`)
  if (unreadable > 0) parts.push(`${unreadable} 个文件读不到大小`)
  return parts.join(' · ')
}

/**
 * 这次的扫描到底缺了什么（给「不完整」那一档的空态用一句话说清）。
 *
 * 返回 `''` 表示调用方没给出任何「不全」的证据（只有 `total === null` 挡在前面）——这时
 * 用一句通用的「这次扫描的结果不完整」顶上，别编一个具体原因。
 */
function incompletenessDetail(state) {
  const parts = []
  const talkers = Number(state?.truncatedTalkers) || 0
  if (talkers > 0) parts.push(`有 ${talkers} 个会话没扫进来（媒体太多，一次装不下）`)
  const failed = Number(state?.scanned?.tables_failed) || 0
  if (failed > 0) parts.push(`${failed} 张会话表读不了`)
  const skipped = Number(state?.scanned?.skipped) || 0
  if (skipped > 0) parts.push(`另有 ${skipped} 张媒体还没下载到本机`)
  return parts.join('；')
}

/**
 * 页面此刻该显示哪一种「空」。
 *
 * 这是**一个判定函数**，不是一串散落在 JSX 里的 `if`：这几种状态的分界线就是这一页的诚实性，
 * 每一条都必须能被测试点名验证。
 *
 * 失败那一路的「是哪一种」**交给 `report.js` 的 `describeFailure`**（复审 C8）：它已经按
 * `code` + `stage` 判好了（并补上 `envelope.js` 那种「码挂在 `error_code` 上」的形态）。
 * 这一页自己再写一套 `code`/`stage` 的判断，就是**第二套说法**——以前那套漏了「侧车默认
 * `stage='live'`」这件事，于是图片密钥没就绪（侧车回 `env_not_ready` 且没标 `stage:'media'`）
 * 在真机上被说成「微信没运行」，建议用户「打开微信」。
 *
 * @param {object} state
 * @param {string} state.status `'idle' | 'loading' | 'ready' | 'error'`
 * @param {unknown} [state.error] 失败原因（`LiveError`：有 `code` / `stage` / `suggestion`）
 * @param {number|null} [state.total] 侧车的 `total`（可能是 `null`）
 * @param {number} [state.count] 当前分档下**手上**的条数
 * @param {boolean} [state.truncated] 侧车说「有会话没进来」
 * @param {number} [state.truncatedTalkers] 没进来的会话数
 * @param {object} [state.scanned] 侧车的 `scanned`（`tables_failed` / `skipped`）
 * @param {string|null} [state.account] 当前账号（没有账号时不谈媒体）
 * @returns {'no-account'|'loading'|'env'|'image-key'|'no-media'|'incomplete'|'error'|'ready'}
 */
export function emptyReason(state) {
  // **账号清单本身读不到**要排在「没有账号」前面（终审 C3）：`useAccount` 读失败时给的是
  // `{ status: 'error', accounts: [], active: null }`，先判 `!account` 就会把「读不到本机微信账号」
  // 说成「还没有可以看的微信账号」——那是两件完全不同的事（一个有微信没登录，一个是侧车没起来）。
  if (state?.accountStatus === 'error') return 'account-error'
  if (!state?.account) return 'no-account'
  if (state.status === 'error') {
    const failure = describeFailure(state.error)
    if (failure.env) return failure.title === EMPTY_COPY['image-key'].title ? 'image-key' : 'env'
    return 'error'
  }
  if (state.status !== 'ready') return 'loading'
  if (state.count > 0) return 'ready'
  // 真 0 条：只有「这次扫描是完整的」才敢说「这个范围里没有媒体」。
  // 不完整时（窗口外还有会话 / 有表读不了）真相是「这一批里没有」，不能说成「没有」——
  // 但也**不是**「读不到」：它有自己的那一档（`incomplete`）。
  const incomplete = state.total === null || state.truncated === true || (Number(state.truncatedTalkers) || 0) > 0
  return incomplete ? 'incomplete' : 'no-media'
}

/**
 * `emptyReason` 的结果 → 页面要画的那一块。`ready` 时返回 `null`（画网格）。
 *
 * 失败那两档（`env` / `image-key`）的标题与建议来自 `describeFailure`——**同一个判定、同一句话**，
 * 与聊天页 / 媒体路由的失败块一致；`error` 档由页面直接画 `FailureReport`（原文、码、重试）。
 * 详情里**也带上不完整的证据**（`incomplete` 那一档的主语）。
 *
 * @returns {null | {reason: string, title: string, hint: string, detail: string}}
 */
export function emptyView(state) {
  const reason = emptyReason(state)
  if (reason === 'ready') return null
  if (reason === 'account-error') {
    // 与聊天页同一条：账号清单读不到就走失败块（`FailureReport`），原文照贴。
    //
    // 标题**先听 `describeFailure`**：侧车没起来时它是「微信没运行」这类环境结论，比一句笼统的
    // 「读不到账号」具体得多——终审 C3 要的是「别再说成『还没有可以看的微信账号』」，
    // 不是拿一句新笼统话去盖掉更具体的那句。码表没有这个失败时才退到「读不到本机微信账号」。
    const failure = describeFailure(state?.accountError)
    return {
      reason,
      title: failure.title || '读不到本机微信账号',
      hint: failure.hint || '确认微信正在运行；到「PC微信 → 状态信息」看一眼侧车。',
      detail: failure.detail || '',
    }
  }
  if (reason === 'no-account') {
    return { reason, title: '还没有可以看的微信账号', hint: '先打开微信并登录。', detail: '' }
  }
  if (reason === 'loading') {
    return { reason, title: '正在读取媒体…', hint: '', detail: '' }
  }
  if (reason === 'incomplete') {
    const copy = EMPTY_COPY.incomplete
    const detail = incompletenessDetail(state) || '这次扫描的结果不完整'
    return { reason, title: copy.title, hint: copy.hint, detail }
  }
  const copy = EMPTY_COPY[reason] ?? EMPTY_COPY.error
  if (reason === 'env' || reason === 'image-key') {
    const failure = describeFailure(state?.error)
    return { reason, title: failure.title || copy.title, hint: failure.hint || copy.hint, detail: failure.detail }
  }
  return { reason, title: copy.title, hint: copy.hint, detail: String(state?.error?.message ?? state?.error ?? '').trim() }
}

/**
 * 一批条目里**属于某个账号**的那些（复审：附带一条——账号切换时必须清掉上一号的东西）。
 *
 * 为什么按 `name` 清而不是「相信 effect 会重查」：侧车的条目里不带账号（数据源就是这个号），
 * 所以「这批数据是谁的」页面**只能自己记**。记不上时最保守的做法是**一条都不画**——
 * 宁可空着等新的一次查询，也不拿上一个号的图配这个号的媒体地址。
 *
 * @param {Array<object>|null|undefined} items
 * @param {string|null|undefined} account 这批数据是哪个账号查出来的（`null` = 不知道）
 * @param {string|null|undefined} active 现在看的是哪个账号
 */
export function itemsForAccount(items, account, active) {
  const list = Array.isArray(items) ? items : []
  if (!account || !active || account !== active) return []
  return list
}

/**
 * 一次「删除缓存」的结局该怎么报给人看（复审 C3 的另一半）。
 *
 * `media.delete` 的回执只有三种结局，页面**不能**把它们混成一种：
 *
 *   - `removed === true`：真的删掉了一份缓存 → 「已删掉」；
 *   - `removed === false`：本来就没有这份缓存（视频本来就不进解密缓存、或早清过了）→
 *     「本来就没有」——**绝不是**「已删掉」；
 *   - 抛出来的错误：走 `FailureReport`，原文露出来。
 *
 * 三种都附带同一句「微信里的原文件没动」：用户点的是「删除缓存」，最怕的是删了微信里那份。
 *
 * @param {{ removed?: unknown, bytes?: unknown }|null|undefined} result `media.delete` 的回执
 * @param {{ name?: string }} [item] 那一条（名字用于「删掉了哪一条」）
 * @returns {{ removed: boolean, notice: string }}
 */
export function deleteOutcome(result, item) {
  const name = typeof item?.name === 'string' && item.name ? item.name : '这条'
  if (result?.removed === true) {
    return { removed: true, notice: `已删掉「${name}」的一份本地缓存（微信里的原文件没动）` }
  }
  return {
    removed: false,
    notice: `「${name}」这条本来就没有本地缓存（微信里的原文件没动）`,
  }
}

// ---------------------------------------------------------------------------
// 显示格式：与 `src/live/format.js` 同一套口径（Asia/Shanghai），但这一层是**纯函数**，
// 桌面端不 import `format.js` 也拿得到同样的字。两处用同一个时区常量。
// ---------------------------------------------------------------------------

const FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function partsOf(seconds) {
  const map = Object.create(null)
  for (const part of FORMATTER.formatToParts(new Date(seconds * 1000))) map[part.type] = part.value
  return map
}

/** 那一条是哪一天（`2026-11-27`，Asia/Shanghai）。查看器与分组都用它。 */
export function dayText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const map = partsOf(seconds)
  return `${map.year}-${map.month}-${map.day}`
}

/** `14:05`（Asia/Shanghai）。 */
export function clockText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const map = partsOf(seconds)
  return `${map.hour}:${map.minute}`
}

/** `12.3 MB` / `812 KB`（与 `format.js` 的 `bytesLabel` 同一套进制）。 */
export function sizeText(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`
}

/** 未知值的一句话描述（报错用；`JSON.stringify(NaN)` 是字符串 `"null"`，不能直接用）。 */
export function describe(value) {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}
