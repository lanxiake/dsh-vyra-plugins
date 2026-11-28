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
// 唯一的外部依赖是 `stats.js` 的时区常量——「哪天 / 几点」必须与聊天页、统计页同一套口径。
import { TIME_ZONE } from './stats.js'

/** 条目分档：图片 / 视频。与侧车 `_MEDIA_KINDS` 同一套取值。 */
export const MEDIA_TABS = ['all', 'image', 'video']

/** 分档的中文标签（页面与测试共用）。 */
export const MEDIA_TAB_LABELS = { all: '全部', image: '图片', video: '视频' }

/**
 * 空态的四种原因。页面按它选文案，**每一种都不一样**：
 *
 *   - `env`       微信没运行（`env_not_ready` 且不是图片密钥那一档）
 *   - `image-key` 图片密钥没就绪（`env_not_ready` + `stage: 'media'`）
 *   - `no-media`  这个时间范围里真的没有（真 0 条，且这次扫描是完整的）
 *   - `error`     其它真错误（侧车超时、库读不了…）——**照原文说，并给重试**
 */
export const EMPTY_REASONS = ['env', 'image-key', 'no-media', 'error']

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
    hint: '本机在这个范围内没有已落盘的图片或视频。试试点「近 7 天」或「近 30 天」，或者换一个时间范围。',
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
 * 页面此刻该显示哪一种「空」。
 *
 * 这是**一个判定函数**，不是一串散落在 JSX 里的 `if`：四种状态的分界线就是这一页的诚实性，
 * 每一条都必须能被测试点名验证。
 *
 * @param {object} state
 * @param {string} state.status `'idle' | 'loading' | 'ready' | 'error'`
 * @param {unknown} [state.error] 失败原因（`LiveError`：有 `code` / `stage` / `suggestion`）
 * @param {number|null} [state.total] 侧车的 `total`（可能是 `null`）
 * @param {number} [state.count] 当前分档下**手上**的条数
 * @param {boolean} [state.truncated] 侧车说「有会话没进来」
 * @param {number} [state.truncatedTalkers] 没进来的会话数
 * @param {string|null} [state.account] 当前账号（没有账号时不谈媒体）
 * @returns {'no-account'|'loading'|'env'|'image-key'|'no-media'|'error'|'ready'}
 */
export function emptyReason(state) {
  if (!state?.account) return 'no-account'
  if (state.status === 'error') {
    const err = state.error
    const code = typeof err?.code === 'string' ? err.code : typeof err?.error_code === 'string' ? err.error_code : ''
    const carried = typeof err?.error_code === 'string' ? err.error_code : ''
    const stage = typeof err?.stage === 'string' ? err.stage : ''
    // `env_not_ready` 在媒体这条路上有两种含义，靠 `stage` 分（与 `report.js` 同一条判据）：
    // 媒体路由与服务端把图片密钥那一档标成 `stage: 'media'`；其余是「微信没运行」。
    // `err.code` 是工具层的笼统码、真正的码挂在 `error_code` 上时（`envelope.js` 的同一形态），
    // 以挂着的那个为准——否则「图片密钥没就绪」会被 `tool_error` 盖成「出错了」。
    const effective = code === 'env_not_ready' || carried === 'env_not_ready' ? 'env_not_ready' : code
    if (effective === 'env_not_ready') return stage === 'media' ? 'image-key' : 'env'
    return 'error'
  }
  if (state.status !== 'ready') return 'loading'
  if (state.count > 0) return 'ready'
  // 真 0 条：只有「这次扫描是完整的」才敢说「这个范围里没有媒体」。
  // 不完整时（窗口外还有会话 / 有表读不了）真相是「这一批里没有」，不能说成「没有」。
  const incomplete = state.total === null || state.truncated === true || (Number(state.truncatedTalkers) || 0) > 0
  return incomplete ? 'error' : 'no-media'
}

/**
 * `emptyReason` 的结果 → 页面要画的那一块。`ready` 时返回 `null`（画网格）。
 *
 * 刻意不用 `report.js` 的 `describeFailure` 翻译这边判出来的 `env` / `image-key`：
 * 那两种在**媒体失败**里的原文（`stage: 'media'`）已经被 `report.js` 说清楚了，
 * 而这一页是在「读索引」的时候遇到 `env_not_ready`——同一句提示，语境不同。
 * 所以页面拿这里的 `copy` 自己画，并**把原始错误原文一并带上**（用户截图能对得上）。
 *
 * @returns {null | {reason: string, title: string, hint: string, detail: string}}
 */
export function emptyView(state) {
  const reason = emptyReason(state)
  if (reason === 'ready') return null
  if (reason === 'no-account') {
    return { reason, title: '还没有可以看的微信账号', hint: '先打开微信并登录。', detail: '' }
  }
  if (reason === 'loading') {
    return { reason, title: '正在读取媒体…', hint: '', detail: '' }
  }
  const copy = EMPTY_COPY[reason] ?? EMPTY_COPY.error
  const detail = reason === 'env' || reason === 'image-key' || reason === 'error'
    ? String(state?.error?.message ?? state?.error ?? '').trim()
    : ''
  return { reason, title: copy.title, hint: copy.hint, detail }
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
