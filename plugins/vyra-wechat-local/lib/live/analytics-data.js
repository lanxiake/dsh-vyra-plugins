// `lib/live/analytics-data.js` —— 聊天分析页的**数据门面**：`live_stats` + 缓存 + 排除。
//
// 为什么不塞进 `data.js`：那里已经有一千多行、管着七个页面的读 op；分析页有自己的
// 一条规矩（**缓存是「上次分析」，不是「最新的」**），放在一起会让「什么时候写缓存」
// 与别的页的缓存策略混成一件事。门面形状照抄 `createData`：`{ rawCall }` 注入，
// 失败**抛**（`envelope.js` 还原成顶层信封），返回值就是页面要的形状。
//
// ## 一条 op 里发生的三件事
//
//   `analytics.get`      → **只**读缓存（`analytics.json`）。不打侧车、不落盘：缓存是
//                          「上次分析」，如果每次进页面都刷新它，「上次分析于 X」就永远
//                          等于「刚才」——那句话就没有意义了。
//   `analytics.refresh`  → 打侧车扫一遍（把排除表一起交过去）、落盘。与 `get` 同形。
//   `analytics.exclude`  → 换一份排除表，按**同一个范围**重扫一遍再落盘。
//
// ## 排除为什么要连排除表一起交给侧车
//
// 「一个会话贡献多少条、分在哪天、哪个小时、哪种类型」**只有扫的那一遍知道**。侧车的
// `live_stats` 收 `exclude` 时会给这几家单独拆一本细账（`exclusions`）——所以一次请求
// 就能拿到「汇总」与「被排除那几家的贡献」，页面在本地做减法，数字与图一定对得上。
// 在页面上按排行那一行去猜（或者拿 `topContacts` 的条数硬扣）会算错：群里的人、
// 系统消息、跨天分布都在那一行之外。
//
// 被排除的那一家如果**根本没扫到**（这条时间范围里没有它），侧车不会回它的细账；
// 这时 `exclusions` 里缺这一家，`applyExclusions` 会把 `degraded` 置真——页面据此
// 说「这一家的条数没算出来」，而不是悄悄当成 0。
//
// ## 诚实性
//
//   * 侧车说这次不完整（`total: null`）→ 原样留着 `null`，页面说「这次没扫全」；
//   * 缓存写不进去 → **不**让整次分析失败（数据已经在手上），但要在 `cacheError` 里
//     说出来，页面据此不提「上次分析于」；
//   * 排除表超上限 / 形状不对 → `bad_args`（是调用方传错了，不是插件坏了）。
import {
  ANALYTICS_CACHE,
  ANALYTICS_SCHEMA_VERSION,
  applyExclusions,
  completeness,
  exclusionSet,
  loadAnalytics,
  normalizeStats,
  saveAnalytics,
} from './analytics.js'
import { SidecarError } from '../sidecar.js'

/** 一次最多排除多少家（与侧车 `_STATS_MAX_EXCLUDE` 同一个数，两边都拒）。 */
export const MAX_EXCLUDED = 64

/** 失败信封 → 异常（与 `data.js` 的 `failureError` 同一形状，码原样带出去）。 */
function failureError(envelope, what) {
  const detail = typeof envelope.detail === 'string' && envelope.detail.trim()
    ? envelope.detail
    : `${what}失败（${envelope.error_code || '未知原因'}）`
  const err = new SidecarError(detail, { code: 'tool_error' })
  err.error_code = envelope.error_code || 'internal_error'
  if (envelope.suggestion !== undefined) err.suggestion = envelope.suggestion
  if (envelope.stage !== undefined) err.stage = envelope.stage
  return err
}

/** 请求方的问题：`envelopeFromError` 会得 `bad_args`。 */
function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

/** 未知值的一句话描述（报错用；`JSON.stringify(NaN)` 是字符串 `"null"`，不能直接用）。 */
function describe(value) {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** 每个请求都必须指名账号（与其它门面同一条）。 */
function requireAccount(account) {
  if (typeof account !== 'string' || !account.trim()) {
    throw badArgs(
      `缺少账号：收到 ${describe(account)}`,
      '先选一个微信账号（多开时每个请求都要带 account），再重试。',
    )
  }
  return account
}

/** 时间窗两端：都是 Unix 秒、**闭区间**、非负整数；0 / 不传 = 不限。 */
function rangeArgs(input) {
  for (const [name, value] of [['since', input?.since], ['until', input?.until]]) {
    if (value === undefined || value === null) continue
    if (!Number.isSafeInteger(value) || value < 0) {
      throw badArgs(
        `${name} 必须是整数 Unix 秒：${describe(value)}`,
        '用 lib/live/time-range.js 算出来的 start / end。',
      )
    }
  }
  const since = Number.isSafeInteger(input?.since) ? input.since : 0
  const until = Number.isSafeInteger(input?.until) ? input.until : 0
  if (since && until && since > until) {
    throw badArgs(
      `时间范围的开始（${since}）晚于结束（${until}）`,
      '两个日期对调一下；页面用的是闭区间（两端都含）。',
    )
  }
  return { since, until }
}

/** 排除表：数组或对象都认，归一成去重排序的字符串数组；超上限 / 怪形状一律 `bad_args`。 */
function excludeList(raw) {
  const list = [...exclusionSet(raw)].sort()
  if (list.length > MAX_EXCLUDED) {
    throw badArgs(
      `一次最多排除 ${MAX_EXCLUDED} 个会话：收到 ${list.length} 个`,
      '先把大的那几家排除掉；真需要更多，分几次点。',
    )
  }
  for (const talker of list) {
    if (talker.length > 512) {
      throw badArgs(
        `会话名太长，不像一个真实的 talker（${talker.length} 字）`,
        '从「联系人排行」里点「排除」，别手拼 talker。',
      )
    }
  }
  return list
}

/**
 * 缓存里那一份 `range`：优先用请求里的（页面按 preset 算的 `startDay` / `endDay`
 * 是给人看的，侧车不认识它们），否则用侧车回声的那个；两边都没有就是**空范围**。
 */
function pickRange(requested, since, until) {
  const shape = (source) => {
    if (!source || typeof source !== 'object') return null
    const start = Number(source.start)
    const end = Number(source.end)
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null
    return {
      start,
      end,
      preset: typeof source.preset === 'string' ? source.preset : '',
      startDay: typeof source.startDay === 'string' ? source.startDay : '',
      endDay: typeof source.endDay === 'string' ? source.endDay : '',
      days: Number.isSafeInteger(source.days) ? source.days : 0,
    }
  }
  const picked = shape(requested)
  if (picked) return picked
  // 侧车只认 since / until：它那一侧没有 preset 与「哪一天」的说法，所以这里不编。
  return { start: since, end: until, preset: '', startDay: '', endDay: '', days: 0 }
}

/** 侧车 `exclusions` 的每家：只认非负整数与对象（坏值当「没拿到」）。 */
function exclusionDetails(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const [talker, one] of Object.entries(raw)) {
    if (!one || typeof one !== 'object') continue
    const count = Number(one.count)
    if (!Number.isSafeInteger(count) || count < 0) continue
    out[talker] = one
  }
  return out
}

/**
 * @param {object} options
 * @param {{ rawCall: (tool: string, args?: object) => Promise<unknown> }} options.sidecar
 * @param {ReturnType<import('./cache.js').createCache>} [options.cache]
 * @param {(line: string) => void} [options.log]
 * @param {() => number} [options.now] 测试用的时钟（落盘的 `savedAt`）
 */
export function createAnalytics({ sidecar, cache, log, now } = {}) {
  if (!sidecar || typeof sidecar.rawCall !== 'function') {
    throw new TypeError('createAnalytics 需要 sidecar（含 rawCall）')
  }
  const say = typeof log === 'function' ? log : () => {}
  const clock = typeof now === 'function' ? now : () => Date.now()

  /** 调一次侧车并解包：失败信封 → 抛出（与 `data.js` 的 `callJson` 同一条纪律）。 */
  async function callStats(account, args) {
    const blocks = await sidecar.rawCall('live_stats', { ...args, account })
    const text = (Array.isArray(blocks) ? blocks : [])
      .filter((block) => block && block.type === 'text')
      .map((block) => String(block.text ?? ''))
      .join('\n')
    if (!text.trim()) {
      throw new SidecarError('侧车对 live_stats 返回了空结果（没有文本块）', { code: 'bad_response' })
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new SidecarError(
        `侧车对 live_stats 返回的不是 JSON：${text.slice(0, 200)}`,
        { code: 'bad_response' },
      )
    }
    if (parsed && typeof parsed === 'object' && parsed.ok === false) {
      throw failureError(parsed, '统计')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TypeError(`统计不是对象：${describe(parsed)}`)
    }
    // `version_warning` 是元信息，不进我们承诺的形状（与 `data.js` 的 `withoutWarning` 同）。
    const { version_warning: _warning, ...data } = parsed
    return data
  }

  /** 落盘；**失败不抛**（数据已经在手上），把原因交出去。 */
  function persist(account, view) {
    if (!cache) return null
    try {
      saveAnalytics(cache, account, view)
      return null
    } catch (err) {
      say(`analytics: 缓存写入失败：${String(err?.message ?? err)}`)
      return err
    }
  }

  /** 真扫一遍、把排除真的扣掉、落盘。`refresh` 与 `exclude` 共用这一段。 */
  async function run(account, input = {}) {
    const who = requireAccount(account)
    const { since, until } = rangeArgs(input)
    const excluded = excludeList(input?.excluded)
    const args = { since, until }
    // 只把「真的要扣的那几家」交给侧车；没有排除时干脆不带这个键（老侧车也认）。
    if (excluded.length > 0) args.exclude = excluded
    const raw = await callStats(who, args)
    const stats = normalizeStats(raw)
    const counts = exclusionDetails(raw.exclusions)
    const applied = applyExclusions(stats, excluded, { counts })
    const range = pickRange(input?.range, since, until)
    const savedAt = Math.floor(clock())
    const view = { savedAt, range, excluded, stats: applied }
    const cacheError = persist(who, view)
    return {
      savedAt,
      range,
      excluded,
      stats: applied,
      completeness: completeness(applied),
      account: typeof raw.account === 'string' && raw.account ? raw.account : who,
      generatedAt: Number.isFinite(raw.generatedAt) ? raw.generatedAt : Math.floor(savedAt / 1000),
      cached: false,
      cacheError: cacheError ? String(cacheError.message ?? cacheError) : null,
    }
  }

  /**
   * 读缓存 → `{ cached }`（没有缓存就是 `null`）。
   * **不打侧车、不落盘**：这就是欢迎页上那句「上次分析于 X」的来源。
   */
  async function get(account) {
    const who = requireAccount(account)
    return { cached: loadAnalytics(cache, who) }
  }

  /**
   * 新的分析：扫一遍、扣掉排除、落盘。
   * `args: { since?, until?, excluded?, range? }`。
   */
  async function refresh(account, input = {}) {
    return run(account, input)
  }

  /**
   * 改「排除哪几家」：`args: { since?, until?, excluded: string[], range? }`，
   * 按同一个范围重扫一次再落盘（排除是「用新的排除表再算一遍」，不是页面上的显示开关）。
   */
  async function exclude(account, input = {}) {
    if (input?.excluded === undefined) {
      throw badArgs(
        'exclude 需要给出要排除的会话（excluded: []，空数组 = 什么都不排除）',
        '排除用的是会话 id；点排行里的「排除」，或把排除表清空。',
      )
    }
    return run(account, input)
  }

  return {
    get,
    refresh,
    exclude,
    cacheName: ANALYTICS_CACHE,
    schemaVersion: ANALYTICS_SCHEMA_VERSION,
  }
}
