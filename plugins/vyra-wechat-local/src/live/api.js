// 微信 Live 的数据门户：**页面只认识 op 名**，不认识侧车的工具名。
//
// Host 侧 `lib/live/rpc.js` 的 op 表决定能力，这里只是给它一套有名字的包装：
//   `sessions(account)` / `history(account, talker, { beforeTs, limit })` /
//   `search(account, query, opts)` / `unread(account)` / `accounts()` /
//   `contacts(account, { refresh })` /
//   `mediaIndex(account, { kind, since, until, limit, offset, talker })` /
//   `deleteMedia(account, { talker, localId, ts })` /
//   `snsTimeline(account, { usernames, keyword, since, until, limit, offset })` /
//   `snsUsernames(account)` /
//   `analytics(account)` / `analyticsRefresh(account, { since, until, excluded, range })` /
//   `analyticsExclude(account, { since, until, excluded, range })` /
//   `reportYears(account, { refresh })` / `annualReport(account, { year })` /
//   `dualReport(account, { year, talker })` / `saveExport(account, { name, data })` /
//   `exportPreview(account, { talker, keyword, since, until, limit })` /
//   `exportStart(account, { talkers, format, includeMedia, includeFiles, since, until, names })` /
//   `exportList({ signal })` / `exportCancel(taskId)` / `exportReveal({ path })` /
//   `footprintGet(account, { since, until, range })` /
//   `transcribe(account, { talker, localId, ts })` / `voiceModel(account, { action })` /
//   `sendPreview(account, { talker, text })` / `sendConfirm(account, { talker, text })` /
//   `distillList()` / `distillGet(scope)` / `distillSave({ scope, content })` /
//   `distillClear(scope)` / `distillGenerate(account, { scope, name })`（用户画像页：只读 + 编辑/删除/生成）。
//
// 为什么值得多这一层：op 名与参数形状只写一遍。页面里 `liveRpc('history.read', …)` 之间
// 一旦哪页把 `beforeTs` 写成 `before_ts`，Host 会把它当「没给」——又是一个无声的空页。
//
// **失败一律抛 `LiveError`**（`src/live/rpc.js` 的既有契约），不返回空数组。
import { liveRpc } from './rpc.js'

/**
 * 会话列表（`sessions.list`）。
 * @returns {Promise<Array<{talker: string, name: string, last: string, unread: number, ts: number}>>}
 */
export function sessions(account, { signal } = {}) {
  return liveRpc('sessions.list', { account }, { signal })
}

/**
 * 一页历史（`history.read`）。翻更早的一页传上一页的 `cursor`。
 * @returns {Promise<{talker: string, name: string, count: number,
 *   messages: Array<object>, cursor: number|null, hasMore: boolean}>}
 */
export function history(account, talker, { beforeTs, limit } = {}, { signal } = {}) {
  const args = { account, talker }
  if (beforeTs !== undefined && beforeTs !== null) args.beforeTs = beforeTs
  if (limit !== undefined && limit !== null) args.limit = limit
  return liveRpc('history.read', args, { signal })
}

/**
 * 检索（`search`）。`talker` 给了就只在该会话里搜（不带就是所有会话）。
 * @returns {Promise<{keyword: string, count: number, offset: number, limit: number,
 *   scannedPerTalker: number|null, truncated: boolean, messages: Array<object>}>}
 */
export function search(account, query, opts = {}, { signal } = {}) {
  // `talker` 为空串 / null / undefined 时**不放进请求**：空串与「不限会话」在侧车是同一档，
  // 但请求里少一个键，日志里就少一次「到底限定没限定」的追问（与 `buildSearchArgs` 同口径）。
  const args = { account, query, ...opts }
  if (args.talker === undefined || args.talker === null || args.talker === '') delete args.talker
  return liveRpc('search', args, { signal })
}

/**
 * 未读会话（`unread.list`）。行形状与会话列表相同（`ts` 为 0）。
 * @returns {Promise<Array<{talker: string, name: string, last: string, unread: number, ts: number}>>}
 */
export function unread(account, { signal } = {}) {
  return liveRpc('unread.list', { account }, { signal })
}

/**
 * 通讯录（`contacts.list`，一次全量）。
 *
 * 返回 `{ contacts, counts, countsComplete, total, offset, hasMore, self, savedAt }`：
 * `counts` 永远是五键（好友 / 群聊 / 公众号 / 曾经的好友 / 黑名单），`contacts` 是这一批行。
 * **筛选条与列表都按 `contacts` 算**（`lib/live/contacts.js` 的 `categoryCounts`），`counts` 只对账。
 * 行形状 `{ talker, name, remark, alias, type, isFriend, deleted, basis, memberCount,
 * memberCountKnown }`——`type` 只可能是五类之一，`memberCount` 对非群是 `null`。
 *
 * **失败抛 `LiveError`**（`env_not_ready` / `db_error` …）：页面必须显示「微信没运行」，
 * 而不是画一张空通讯录。
 *
 * @param {string} account
 * @param {{ refresh?: boolean, signal?: AbortSignal }} [options] `refresh: false` = 只读缓存
 */
export function contacts(account, { refresh, signal } = {}) {
  const args = { account }
  if (refresh === false) args.refresh = false
  return liveRpc('contacts.list', args, { signal })
}

/**
 * 转写一条语音（`transcribe.voice`）→ `{ text, empty }`。
 *
 * 失败抛 `LiveError`，`code` 是侧车原话：`voice_unavailable`（这条语音的音频不在本机了）、
 * `asr_unavailable`（模型/依赖没就绪）——两者的处置完全不同，**不要**把 `code` 丢掉再显示
 * 一句通用错误，页面按码说话。
 *
 * @param {string} account
 * @param {{ talker: string, localId: number, ts: number }} input
 */
export function transcribe(account, { talker, localId, ts }, { signal } = {}) {
  return liveRpc('transcribe.voice', { account, talker, localId, ts }, { signal })
}

/**
 * 语音模型状态 / 下载（`voice.model`）。`action` 不传 = `status`。
 * 返回值里 `display` 是 `lib/live/chat-ops.js` 归一过的那一份（`ready` / `downloading` / `error`）。
 */
export function voiceModel(account, { action = 'status' } = {}, { signal } = {}) {
  return liveRpc('voice.model', { account, action }, { signal })
}

/**
 * 发送**第一步**：预览（`dry_run`）。→ `{ ok: true, confirmed: false, result, outcome }`。
 * 侧车说这次预览不过时抛 `LiveError`（码是侧车的：`target_not_found` / `env_not_ready` …）。
 */
export function sendPreview(account, { talker, text }, { signal } = {}) {
  return liveRpc('send.preview', { account, talker, text }, { signal })
}

/**
 * 发送**第二步**：真发（`dry_run: false`，**不可撤回**，那几秒会抢前台）。
 * 只有用户单独点了确认才该调用它；成功回 `{ ok: true, confirmed: true, result, outcome }`。
 */
export function sendConfirm(account, { talker, text }, { signal } = {}) {
  return liveRpc('send.confirm', { account, talker, text }, { signal })
}

/**
 * 媒体索引（`media.index`）：**本机真的有的**图片与视频，时间倒序。
 *
 * 返回 `{ items, total, totalExact, offset, limit, truncated, truncatedTalkers, rescan, scanned }`：
 *   - `total` **可能是 `null`**——本次结果不完整（窗口外的会话没算进来，或有表读失败）。
 *     页面据此说「还有更多」，**绝不**把它显示成 0；
 *   - `scanned.skipped` 是「扫到了消息、但本机没有这份文件」的条数——「我明明发过」的答案；
 *   - `since` / `until` 是 Unix 秒、**闭区间**，由 `lib/live/time-range.js` 算，别在这里自己拼。
 *
 * @param {string} account
 * @param {{ kind?: 'image'|'video', since?: number, until?: number,
 *   limit?: number, offset?: number, talker?: string, signal?: AbortSignal }} [options]
 */
export function mediaIndex(account, { kind, since, until, limit, offset, talker, signal } = {}) {
  const args = { account }
  // 空串 / null 一律不放进请求：侧车把「没给 kind」当作「两种都要」，与页面上的「全部」同义。
  if (kind) args.kind = kind
  if (Number.isSafeInteger(since)) args.since = since
  if (Number.isSafeInteger(until)) args.until = until
  if (Number.isSafeInteger(limit)) args.limit = limit
  if (Number.isSafeInteger(offset) && offset > 0) args.offset = offset
  if (talker) args.talker = talker
  return liveRpc('media.index', args, { signal })
}

/**
 * 删掉一条媒体的本机缓存（`media.delete`）→ `{ removed, bytes, file }`。
 *
 * 参数只有定位用的 `talker` / `localId` / `ts`（+ 条目自己的 `kind`）：删的一定是
 * `lib/live/media.js` 自己拼出来的那个缓存文件，微信的原图不动。`removed: false` 表示
 * 本来就没有（不是失败）——**页面必须据此说「本来就没有」，不能说「已删掉」**。
 *
 * `kind` 不是可有可无的：缓存键里带着它（`…-image.png` / `…-video.mp4`），少了它就只会
 * 去图片那一条上找，视频条目于是永远 `removed: false`（复审 C3）。
 */
export function deleteMedia(account, { talker, localId, ts, kind }, { signal } = {}) {
  const args = { account, talker, localId }
  if (Number.isFinite(ts) && ts > 0) args.ts = Math.floor(ts)
  if (kind === 'image' || kind === 'video') args.kind = kind
  return liveRpc('media.delete', args, { signal })
}

/**
 * 朋友圈时间线（`sns.timeline`）：按时间倒序的一页帖子，已挂赞/评论。
 *
 * 侧车已经筛好、排好、**过滤之后**切好页；这里只负责拼参数（空串 / 空数组 / 0 不进请求，
 * 与页面上「不限」同义）。
 *
 * 返回 `{ posts, total, offset, limit, hasMore, skipped }`：
 *   - `skipped` > 0 表示库里有记录但 XML 解析不了——页面必须说「N 条无法解析」，
 *     **不许**把它并进「没有朋友圈」；
 *   - `total` 是**过滤后**的条数（完整可信），`hasMore` 由侧车按它算。
 *
 * 失败抛 `LiveError`（`env_not_ready` / `db_error` …）：页面据此分清「微信没运行」
 * 「朋友圈库打不开」「真的没有」。
 *
 * @param {string} account
 * @param {{ usernames?: string[], keyword?: string, since?: number, until?: number,
 *   limit?: number, offset?: number, signal?: AbortSignal }} [options]
 */
export function snsTimeline(account, { usernames, keyword, since, until, limit, offset, signal } = {}) {
  const args = { account }
  if (Array.isArray(usernames) && usernames.length > 0) args.usernames = usernames
  if (typeof keyword === 'string' && keyword.trim()) args.keyword = keyword.trim()
  if (Number.isSafeInteger(since) && since > 0) args.since = since
  if (Number.isSafeInteger(until) && until > 0) args.until = until
  if (Number.isSafeInteger(limit) && limit > 0) args.limit = limit
  if (Number.isSafeInteger(offset) && offset > 0) args.offset = offset
  return liveRpc('sns.timeline', args, { signal })
}

/**
 * 发过朋友圈的人（`sns.usernames`）→ `Array<{username, name, posts}>`（按条数倒序）。
 *
 * 好友筛选条的数据源；**返回值是行数组**（与 `sessions()` 同一种解包：侧车的
 * `{ usernames: [...] }` 在这里拆开，页面拿到的就是能直接 `map` 的数组）。
 * 失败抛 `LiveError`（筛选条照实说「读不到」，不画空胶囊）。
 */
export async function snsUsernames(account, { signal } = {}) {
  const view = await liveRpc('sns.usernames', { account }, { signal })
  // 侧车实际返回的是**裸数组**（`[{username, name, posts}, …]`），不是 `{ usernames: [...] }`。
  // 原来只认后者，于是真机上一直报「读不到好友名单：朋友圈发布者不是 { usernames: [] }：[…]」，
  // 明明拿到了 788 个发布者却一个都不显示。两种形状都收，别的地方按同样口径处理。
  const list = Array.isArray(view)
    ? view
    : (view && typeof view === 'object' && Array.isArray(view.usernames) ? view.usernames : null)
  if (!list) {
    // `ok:true` 却两种形状都不是：认不出的形状，**不是**「没有人发过朋友圈」。
    throw new Error(`朋友圈发布者既不是数组也不是 { usernames: [] }：${JSON.stringify(view)?.slice(0, 200)}`)
  }
  return list.filter((row) => row && typeof row === 'object')
}

/**
 * 聊天分析的**范围参数**：`since` / `until` 是 Unix 秒、闭区间（由 `time-range.js` 算），
 * `range` 原样存进缓存（「上次分析于」那一句要显示范围）。空 / 坏值一律不放进请求。
 */
function analyticsArgs({ since, until, excluded, range } = {}) {
  const args = {}
  if (Number.isSafeInteger(since) && since > 0) args.since = since
  if (Number.isSafeInteger(until) && until > 0) args.until = until
  if (Array.isArray(excluded)) args.excluded = excluded.filter((talker) => typeof talker === 'string' && talker)
  if (range && typeof range === 'object') {
    args.range = {
      start: range.start,
      end: range.end,
      preset: range.preset,
      startDay: range.startDay,
      endDay: range.endDay,
      days: range.days,
    }
  }
  return args
}

/**
 * 上次的分析（`analytics.get`）→ `{ cached }`。
 *
 * **只读缓存**：这就是欢迎页那句「上次分析于 X」的来源。它不打侧车——否则一进页面
 * 缓存就被刷新，「上次分析于」永远等于「刚才」，那句话也就没有意义了。
 * `cached` 是 `null | { savedAt, range, excluded, stats }`；`stats` 已经过一次排除，
 * 拿到的就是最终数字（页面不再算第二遍）。
 *
 * @param {string} account
 */
export function analytics(account, { signal } = {}) {
  return liveRpc('analytics.get', { account }, { signal })
}

/**
 * 新的分析（`analytics.refresh`）：扫一遍、按 `excluded` 真的扣掉、**落盘**。
 *
 * 返回 `{ savedAt, range, excluded, stats, completeness, cached: false, cacheError }`：
 *   - `stats.total` **可能是 `null`**（这次没扫全）——页面据此说「这一批」，绝不补成 0；
 *   - `completeness.note` 是「这次没扫全」那一句（完整时是空串）；
 *   - `cacheError` 非空表示「统计出来了、但没存下来」：数据照常显示，只是下次进来
 *     没有「上次分析于」。
 *
 * 失败抛 `LiveError`（`env_not_ready` / `db_error` …）：页面必须说「微信没运行」，
 * 而不是画一张「这段时间没有消息」的空图。
 *
 * @param {string} account
 * @param {{ since?: number, until?: number, excluded?: string[], range?: object, signal?: AbortSignal }} [options]
 */
export function analyticsRefresh(account, options = {}, { signal } = {}) {
  return liveRpc('analytics.refresh', { account, ...analyticsArgs(options) }, { signal })
}

/**
 * 改排除表并按**同一个范围**重算（`analytics.exclude`）。
 * `excluded` 必须给（空数组 = 什么都不排除）；不给 Host 会回 `bad_args`，不会猜成「清空」。
 */
export function analyticsExclude(account, options = {}, { signal } = {}) {
  return liveRpc('analytics.exclude', { account, ...analyticsArgs(options) }, { signal })
}

/**
 * **只看一个群**的统计（`analytics.group` → 侧车 `live_stats` 的 `only`）。
 *
 * 与 `analyticsRefresh` 的区别只有一个：口径是「这一个群」而不是全库。
 * 群聊分析的六张卡片全靠它——「发言排行」是这个群里的成员排行，
 * 「活跃时段」是这个群 24 小时的分布。
 *
 * → 与 `analyticsRefresh` 同形状，另带 `only` 字段。
 */
export function analyticsGroup(account, talker, options = {}, { signal } = {}) {
  const args = { account, talker }
  if (Number.isSafeInteger(options.since) && options.since > 0) args.since = options.since
  if (Number.isSafeInteger(options.until) && options.until > 0) args.until = options.until
  return liveRpc('analytics.group', args, { signal })
}

/**
 * 导出页表格用的**每个会话的分类型计数**（`export.typeCounts` → `live_stats` 的 `allTalkers`）。
 *
 * → `{ talkerTypes: { [talker]: { count, mine, theirs, system, byType } }, total, scanned }`
 *
 * `byType` 的键是微信的消息类型码（1 文本 / 3 图片 / 34 语音 / 43 视频 / 47 表情 / 49 链接文件…），
 * 页面用类型映射把它们铺到表格那几列。
 */
export function exportTypeCounts(account, { since, until, signal } = {}) {
  const args = { account }
  if (Number.isSafeInteger(since) && since > 0) args.since = since
  if (Number.isSafeInteger(until) && until > 0) args.until = until
  return liveRpc('export.typeCounts', args, { signal })
}

/**
 * 读导出设置（`export.settings.get`）→ `{ root, layout, rootSource, layouts }`。
 *
 * `layouts` 是三种目录结构的 `[{ id, label, hint }]`——由 Host 给，
 * 页面不写死一份（否则两边加了新结构就悄悄对不上）。
 */
export function exportSettingsGet({ signal } = {}) {
  return liveRpc('export.settings.get', {}, { signal })
}

/**
 * 存导出设置（`export.settings.set`）。只改传了的字段。
 *
 * 路径不合法时 Host 抛 `bad_args`——**调用方要接住并把话说给用户**，
 * 别吞掉（那是用户刚输入的内容有问题，不是网络故障）。
 */
export function exportSettingsSet({ root, layout, signal } = {}) {
  const args = {}
  if (typeof root === 'string') args.root = root
  if (typeof layout === 'string') args.layout = layout
  return liveRpc('export.settings.set', args, { signal })
}

/**
 * 年度报告的年份表（`reports.years`）→ `{ rows, account, degraded, cached, savedAt, cacheError }`。
 *
 * `refresh: false` = **只给缓存**（没有缓存就是空表，不打侧车）：侧车没起来时年份选择器
 * 照样能用。缺省照常扫一遍并刷新缓存。
 *
 * 渐进怎么用见 `lib/live/reports.js` 的 `yearList()`：这一条 op 是它的 `fetch`。
 *
 * @param {string} account
 * @param {{ refresh?: boolean, signal?: AbortSignal }} [options]
 */
export function reportYears(account, { refresh, signal } = {}) {
  const args = { account }
  if (refresh === false) args.refresh = false
  return liveRpc('reports.years', args, { signal })
}

/**
 * 某一年的报告（`reports.annual`）。
 *
 * `year` **必须**是四位年份：年界（上海、闭区间）由 Host 用 `reports.js` 的
 * `yearRange()` 算——页面传秒数就会出现两处年界，跨年那条消息迟早落错一年。
 *
 * 返回里 `total` **可能是 `null`**（这次没扫全），页面据此说「这一批」，
 * 绝不补成 0。失败抛 `LiveError`（`env_not_ready` / `db_error` …）。
 *
 * @param {string} account
 * @param {{ year: number, signal?: AbortSignal }} input
 */
export function annualReport(account, { year, signal } = {}) {
  return liveRpc('reports.annual', { account, year }, { signal })
}

/**
 * 双人报告（`reports.dual`）：我和某个人（或某个群）这一年。
 *
 * `talker` 不给是调用方的问题（Host 回 `bad_args`，不猜「和谁比」）。
 * 返回里 `aCount` / `bCount` 是我 / 对方的条数（系统消息两边都不算），
 * `commonWords` 是两边都至少说过一次的词——页面的 `dualSummary()` 再据此下结论。
 *
 * @param {string} account
 * @param {{ year: number, talker: string, signal?: AbortSignal }} input
 */
export function dualReport(account, { year, talker, signal } = {}) {
  return liveRpc('reports.dual', { account, year, talker }, { signal })
}

/**
 * 长图导出落盘（`export.save`）→ `{ path, bytes, fileName }`。
 *
 * 页面那一半（`pages/annual-report/export-image.js`）只负责画；**落哪、叫什么由 Host 定**：
 * 目录来自 `lib/live/paths.js` 的 `liveExportRoot()`，名字由 `lib/live/export-file.js` 中和。
 * 失败抛 `LiveError`（`export_write_failed` = 盘满 / 没权限），页面按码说「没导出成 + 怎么办」。
 *
 * @param {string} account
 * @param {{ name: string, data: string, signal?: AbortSignal }} input `data` 是 PNG 字节的 base64
 */
export function saveExport(account, { name, data, signal } = {}) {
  return liveRpc('export.save', { account, name, data }, { signal })
}

/**
 * 我的足迹（`footprint.get`）：这段时间「我」发了什么、发在哪、被 @ 了几次。
 *
 * `since` / `until` 是 Unix 秒、**闭区间**，由 `lib/live/time-range.js` 算——页面不自己拼日界
 * （两处拼就会出现两个「今天」）。`range` 只用来回显范围，不进侧车参数。
 *
 * 返回 `{ account, since, until, total, totalExact, counted, byDay, byTalker, talkersPartial,
 * mentions, atAll, textSkipped, scanned, completeness, truncatedTalkers, generatedAt }`：
 *   - `total` **可能是 `null`**（这次没扫全）——页面据此说「这一批」，绝不补成 0；
 *   - `counted` 是这次实际数到的条数，`total` 为 `null` 时页面用来说「这次扫到了 N 条」；
 *   - `byDay` 已经补成连续自然日（缺的那天是真的 0）、按上海算的日界；
 *   - `completeness.note` 是「这次没扫全」那一句（完整时是空串），`textNote` 单独说
 *     「另有 N 条正文读不懂，只数了条数」。
 *
 * 失败抛 `LiveError`（`env_not_ready` / `db_error` / `bad_args` …）：页面必须说「微信没运行」，
 * 而不是画一张「这段时间你一条也没发」。
 *
 * @param {string} account
 * @param {{ since?: number, until?: number, range?: object, signal?: AbortSignal }} [options]
 */
export function footprintGet(account, { since, until, range, signal } = {}) {
  const args = { account }
  if (Number.isSafeInteger(since) && since > 0) args.since = since
  if (Number.isSafeInteger(until) && until > 0) args.until = until
  if (range && typeof range === 'object') args.range = range
  return liveRpc('footprint.get', args, { signal })
}

/**
 * 足迹页的**时间轴明细**（`footprint.timeline` → 侧车 `live_timeline`）。
 *
 * 与 `footprintGet` 的区别：那个只统计**我发的**、给聚合数；
 * 这个给**双向**的连续对话段（起止时间 / 收到几条 / 发送几条 / 是否已回）。
 * 足迹页的主体时间轴用它画。
 *
 * → `{ segments: [{ talker, name, start, end, mine, theirs, replied }], talkers, scanned }`
 */
export function footprintTimeline(account, { since, until, signal } = {}) {
  const args = { account }
  if (Number.isSafeInteger(since) && since > 0) args.since = since
  if (Number.isSafeInteger(until) && until > 0) args.until = until
  return liveRpc('footprint.timeline', args, { signal })
}

/**
 * 导出规模预览（`export.preview`）→ 侧车 `preview_export` 的原话
 * （`messages` / `bytes` / `truncated` …）。
 *
 * 导出页用它先说「这一次大概多少条、多大」，再问用户要不要真的开始。
 * 它**一个字都不写**；失败抛 `LiveError`（`env_not_ready` / `target_not_found` …），
 * 页面按码说「微信没运行」还是「这个会话找不到」，不显示成「0 条」。
 *
 * @param {string} account
 * @param {{ talker: string, keyword?: string, since?: number, until?: number, limit?: number,
 *   signal?: AbortSignal }} input
 */
export function exportPreview(account, { talker, keyword, since, until, limit, signal } = {}) {
  const args = { account, talker }
  if (typeof keyword === 'string' && keyword.trim()) args.keyword = keyword.trim()
  if (Number.isSafeInteger(since) && since > 0) args.since = since
  if (Number.isSafeInteger(until) && until > 0) args.until = until
  if (Number.isSafeInteger(limit) && limit > 0) args.limit = limit
  return liveRpc('export.preview', args, { signal })
}

/**
 * 交一个导出任务（`export.start`）→ `{ taskId, formats, formatsUnsupported }`。
 *
 * **立刻返回**：真正的写盘在 Host 那边后台做，进度去 `exportList()` 看。
 * `formats` 是能点的格式；`formatsUnsupported` 是界面上标「暂不支持」的那些——
 * 别拿它去调 `exportStart`，那一定 `bad_args`。
 *
 * `since` / `until`（Unix 秒，闭区间）与 `exportPreview` 同一口径：**页面上选的时间范围
 * 就是靠它们生效的**，不给就是全部历史。这一层只做「有值才发」，合法性由 Host 判。
 *
 * @param {string} account
 * @param {{ talkers: string[], format: string, includeMedia?: boolean, includeFiles?: boolean,
 *   since?: number, until?: number, names?: Record<string, string>, signal?: AbortSignal }} input
 */
export function exportStart(account, { talkers, format, includeMedia, includeFiles, since, until, names, signal } = {}) {
  const args = { account, talkers, format }
  if (includeMedia === true) args.includeMedia = true
  if (includeFiles === true) args.includeFiles = true
  // 两个一起发：只发一半会被 Host 判 `bad_args`（见 `assertRange`），不如这里就不发。
  if (Number.isSafeInteger(since) && since > 0 && Number.isSafeInteger(until) && until > 0) {
    args.since = since
    args.until = until
  }
  if (names && typeof names === 'object') args.names = names
  return liveRpc('export.start', args, { signal })
}

/**
 * 抓一次图片 AES 密钥（`media.imageKey`）→ `{ cached, account, detail }`。
 *
 * 微信的聊天图片是 AES 加密的，密钥只在微信进程内存里。没抓过时，所有媒体请求回
 * `409 env_not_ready`，页面上就是「未缓存」——用户第 2 条报的就是这个。
 *
 * `cached: false` **不是异常**：微信没运行、或还没加载过图片模块时本来就扫不到，
 * 那是要如实告诉用户的事实（`detail` 是侧车自己那句解释）。
 */
export async function mediaImageKey(account, { signal } = {}) {
  const view = await liveRpc('media.imageKey', { account }, { signal })
  return {
    cached: view?.cached === true,
    account: typeof view?.account === 'string' ? view.account : String(account ?? ''),
    // `reason`：微信没开 / 没在看图 / 扫描器坏了。页面据此给不同的下一步。
    reason: typeof view?.reason === 'string' ? view.reason : '',
    detail: typeof view?.detail === 'string' ? view.detail : '',
  }
}

/** 任务表（`export.list`）→ `Array<task>`，最新的在最前面。 */
export async function exportList({ signal } = {}) {
  const view = await liveRpc('export.list', undefined, { signal })
  if (!view || typeof view !== 'object' || !Array.isArray(view.tasks)) {
    // `ok:true` 却没有任务数组：认不出的形状，**不是**「一个任务都没有」。
    throw new Error(`导出任务表不是 { tasks: [] }：${JSON.stringify(view)?.slice(0, 200)}`)
  }
  return view.tasks
}

/** 取消一个任务（`export.cancel`）→ `{ task }`（已经做完的结论不变）。 */
export async function exportCancel(taskId, { signal } = {}) {
  const view = await liveRpc('export.cancel', { taskId }, { signal })
  return view?.task ?? null
}

/**
 * 打开导出目录（`export.reveal`）→ `{ path, root, exists, isFile, opened, note }`。
 *
 * `path` 不传就是导出根（`~/Documents/微信 Live/`）。**只接受导出根里面的位置**，
 * 别处一律 `bad_args`。`opened: false` + `note` 表示「没开成，你自己去这个路径」——
 * 页面要照实显示，不能说「已打开」。
 */
export function exportReveal({ path, signal } = {}) {
  const args = path ? { path } : undefined
  return liveRpc('export.reveal', args, { signal })
}

/**
 * 本机微信账号清单（设置页的 `accounts` op，来自侧车 `list_accounts`）。 * 返回 `{ active, accounts: [{ wxid, dir, root, running, pid, hwnd, source }], instances }`。
 * 侧车不可用时它也会失败——但**选账号**这一件事不该被侧车的状态拖死：
 * 没有账号清单时页面显示「读不到账号」，而不是假装只有一个号。
 */
export function accounts({ signal } = {}) {
  return liveRpc('accounts', undefined, { signal })
}

/**
 * AI Agent 页（`agent.open`）：**开一个真的 DSH 会话**，并把「读哪一段」作为第一条消息投进去。
 *
 * 这一页不渲染消息——投递之后，对话在 DSH 里进行（消息流、工具调用、多轮都是 DSH 的）。
 * `scope` 的形状与 `lib/live/agent.js` 的 `buildScopePrompt` 一致：
 * `{ kind: 'session' | 'all', talker?, name?, start?, end?, includeSns? }`（`start`/`end` 是
 * Unix 秒、闭区间，由 `lib/live/time-range.js` 算）。
 *
 * 返回 `{ sessionId, title, prompt }`。失败抛 `LiveError`，码是
 * `not_available`（DSH 会话服务不可用）/ `bad_args` / `session_failed`（会话都没建成）/
 * `prompt_failed`（会话建了、第一条消息没投进去）/ `timeout`——后两种**会话可能已经存在**，
 * 页面要说出来，而不是让人以为什么都没发生。
 *
 * @param {string} account
 * @param {object} scope
 */
export function agentOpen(account, scope, { signal } = {}) {
  return liveRpc('agent.open', { account, scope }, { signal })
}

/** 本插件开过的会话（`agent.sessions`）→ `{ sessions: [{ sessionId, title }], available }`。 */
export function agentSessions(account, { signal } = {}) {
  return liveRpc('agent.sessions', { account }, { signal })
}

// ---------------------------------------------------------------------------
// AI Agent 页的「多轮对话」那一半（Task 4）
//
// 与 `agentOpen` 的分工：那条是「开一个新会话、投一段范围」；这几条是「**同一个**会话
// 接着聊」——对话与记忆存在 `<profile>/wechat-local/ai-agent/`，消息永远从 DSH 的事件流来。
//
// 失败一律抛 `LiveError`（与其他 op 同一条）：
//   not_available    DSH 的会话服务没接上（一个会话都没建）；
//   session_failed   会话没建成；
//   prompt_failed    会话建了、这一句没投进去；
//   resume_failed    会话挂不上（DSH 重启过，或者那份会话已经被删了）；
//   bad_response     对话 / 记忆文件坏了（读不出来 ≠ 没有）。
// ---------------------------------------------------------------------------

/** 对话表（`agent.conversations`）→ `{ conversations, activeId }`。 */
export function agentConversations({ signal } = {}) {
  return liveRpc('agent.conversations', undefined, { signal })
}

/** 存回一整份对话（`agent.conversation.save`）→ 存完之后的那张表。 */
export function agentConversationSave(conversation, { signal } = {}) {
  return liveRpc('agent.conversation.save', { conversation }, { signal })
}

/** 删一份对话（`agent.conversation.delete`）→ 存完之后的那张表。 */
export function agentConversationDelete(id, { signal } = {}) {
  return liveRpc('agent.conversation.delete', { id }, { signal })
}

/** 换当前那一份（`agent.conversation.select`）→ 存完之后的那张表。 */
export function agentConversationSelect(id, { signal } = {}) {
  return liveRpc('agent.conversation.select', { id }, { signal })
}

/**
 * 新建一份对话的 DSH 会话（`agent.conversation.create`）→ `{ sessionId }`。
 *
 * `system` 是这个会话的系统提示词：宿主通过 Agent 的 `setup` 把它注册成系统提示词
 * section，不是拼进用户消息（用户第 2 条）。
 */
export function agentConversationCreate({ title, system, signal } = {}) {
  return liveRpc('agent.conversation.create', { title, system }, { signal })
}

/**
 * 发一句话（`agent.session.send`）→ `{ requestId, sessionId }`。**不等回复**。
 * @param {string} sessionId
 * @param {{ text: string, attachments?: Array<{ dataUrl: string, name?: string }> }} message
 * @param {{ title?: string, system?: string, signal?: AbortSignal }} [options]
 */
export function agentSessionSend(sessionId, message, { title, system, signal } = {}) {
  return liveRpc('agent.session.send', { sessionId, message, title, system }, { signal })
}

/** 读一份对话的消息（`agent.session.read`）→ 见 Host 的 `readSession`。 */
export function agentSessionRead(sessionId, { signal } = {}) {
  return liveRpc('agent.session.read', { sessionId }, { signal })
}

/** 停止这一轮（`agent.session.cancel`）→ `{ supported, stopped, attached }`。 */
export function agentSessionCancel(sessionId, { signal } = {}) {
  return liveRpc('agent.session.cancel', { sessionId }, { signal })
}

/** 记忆（`agent.memory`，`action` 不给就是读）→ `{ entries, updatedAt }`。 */
export function agentMemory(account, { action = 'get', entries, signal } = {}) {
  const args = { account, action }
  if (Array.isArray(entries)) args.entries = entries
  return liveRpc('agent.memory', args, { signal })
}

// ---------------------------------------------------------------------------
// 用户画像页（Task 2：对齐 WeFlow 的「列表 + 批量生成 + 预览/编辑」）
//
// 五条 op 与 `lib/live/rpc.js` 一一对应，失败都走 Live 的信封（`FailureReport`）：
//   distillList     → 清单（带 scope / 更新时间 / 过期提示）；
//   distillGet      → 一份（正文 + `updated` / `stale`）；
//   distillSave     → 编辑保存（整篇正文）；
//   distillClear    → 删除（连 `.prev` 与水位一起，不可恢复）；
//   distillGenerate → 派一个 DSH 会话去写某一份（**只派活，不等正文**）。
//
// ⚠️ 与设置页那条通道（`/api/wechat-local/rpc` 的 `distill.*`）的分别：那边读不到时
// `callJson` 会回 `{ raw: … }`，页面只好说「没有」；这里走 Live 的信封，侧车没起来时页面画的
// 是「读不到画像清单」。
// ---------------------------------------------------------------------------

/**
 * 画像清单（`distill.list`）→ `{ dir, count, profiles: [{ scope, rel, updated, age_days, stale, bytes }] }`。
 * 失败**抛**（`not_running` / `env_not_ready` / `db_error` …），页面走 `FailureReport`。
 */
export function distillList({ signal } = {}) {
  return liveRpc('distill.list', undefined, { signal })
}

/** 一份画像（`distill.get`）→ `{ scope, path, exists, content, updated, age_days, stale }`。 */
export function distillGet(scope, { signal } = {}) {
  return liveRpc('distill.get', { scope }, { signal })
}

/**
 * 保存一份画像（`distill.save`）→ `{ scope, path }`。`content` 是**整篇**正文。
 *
 * 侧车会把上一版留成 `.prev`；空正文在 Host 那一层就是 `bad_args`（不是「写成空文件」）。
 */
export function distillSave({ scope, content, signal } = {}) {
  return liveRpc('distill.save', { scope, content }, { signal })
}

/**
 * 删掉一份画像（`distill.clear`）→ `{ scope, removed }`。连上一版与水位的记录一起删，不可恢复。
 *
 * `removed` 为空数组表示「本来就没有」——那**不是**失败，页面要说「本来就没有」。
 */
export function distillClear(scope, { signal } = {}) {
  return liveRpc('distill.clear', { scope }, { signal })
}

/**
 * 生成一份画像（`distill.generate`）→ `{ scope, sessionId, title, prompt }`。
 *
 * **它只负责「派活」**：正文要等那个 DSH 会话跑完、由它自己调 `wechat_profile_save` 才落盘。
 * 所以调用方拿到答复之后要做的是「等它写完 → 重新读清单」，不是「把正文画出来」。
 * 失败**抛**（`not_available` / `session_failed` / `prompt_failed` / `timeout`）。
 *
 * 批量生成没有单独的 op：页面上就是**按顺序**多次调这一条，自己显示 `第 i/N`。
 */
export function distillGenerate(account, { scope, name, signal } = {}) {
  const args = { account, scope }
  if (typeof name === 'string' && name) args.name = name
  return liveRpc('distill.generate', args, { signal })
}

// ---------------------------------------------------------------------------
// 数据库备份页（Task 15）
//
// 三条 op 的分工与 `lib/live/rpc.js` 一一对应：
//   backupCreate  → 交一个后台任务（含媒体可能是几百 MB），回 `{ taskId, task }`；
//   backupInspect → 只读校验一份归档（选一份看看里面有什么）；
//   backupLoad    → 交一个后台任务，报告「新增 / 已存在 / 跳过」。
//
// **路径不从这里走**：备份哪个目录、载入到哪都由 Host 算（`backupDirFor(account)`）——
// 页面能给的只有「哪一份归档」（`archivePath`，来自归档目录）。进度从任务上看（`backupTask`）。
// ---------------------------------------------------------------------------

/**
 * 创建一份备份（`backup.create`）。`includeMedia` **有值才发**：不发 = 不含媒体，
 * 而 `'yes'` 这种形状要原样交给 Host 判 `bad_args`（这一层不替它猜）。
 * @returns {Promise<{ taskId: string, task: object }>}
 */
export function backupCreate(account, { includeMedia, signal } = {}) {
  const args = { account }
  if (includeMedia !== undefined) args.includeMedia = includeMedia
  return liveRpc('backup.create', args, { signal })
}

/** 备份目录清单（`backup.catalog`）→ `{ account, sourceDir, archiveDir, archives }`。 */
export function backupCatalog(account, { signal } = {}) {
  return liveRpc('backup.catalog', { account }, { signal })
}

/**
 * 校验一份归档（`backup.inspect`）→ `{ manifest, archive: { path, bytes }, counts }`。
 * 坏归档**抛 `LiveError`**（`backup_corrupt` / `backup_path_escape` / `backup_version`），
 * 页面走 `FailureReport`——不是画一份空的清单。
 */
export function backupInspect(archivePath, { signal } = {}) {
  return liveRpc('backup.inspect', { archivePath }, { signal })
}

/** 载入一份备份（`backup.load`）→ `{ taskId, task }`。 */
export function backupLoad(account, archivePath, { signal } = {}) {
  return liveRpc('backup.load', { account, archivePath }, { signal })
}

/** 一个备份任务（`backup.task`）→ `{ task }`；任务不在了会抛（`backup_task_missing`）。 */
export function backupTask(taskId, { signal } = {}) {
  return liveRpc('backup.task', { taskId }, { signal })
}

/** 备份任务表（`backup.list`）→ `Array<task>`，最新的在最前面。 */
export async function backupList({ signal } = {}) {
  const view = await liveRpc('backup.list', undefined, { signal })
  if (!view || typeof view !== 'object' || !Array.isArray(view.tasks)) {
    // 「认不出的形状」不是「一个任务都没有」——与 `exportList` 同一条。
    throw new Error(`备份任务表不是 { tasks: [] }：${JSON.stringify(view)?.slice(0, 200)}`)
  }
  return view.tasks
}

/** 取消一个备份任务（`backup.cancel`）→ 那一份任务。 */
export async function backupCancel(taskId, { signal } = {}) {
  const view = await liveRpc('backup.cancel', { taskId }, { signal })
  return view?.task ?? null
}
