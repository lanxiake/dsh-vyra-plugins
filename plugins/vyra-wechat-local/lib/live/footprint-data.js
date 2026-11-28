// `lib/live/footprint-data.js` —— 我的足迹页的**数据门面**：`live_footprint` + 归一 + 分层。
//
// 形状照抄 `analytics-data.js` / `reports-data.js`：`{ rawCall }` 注入，失败**抛**
// （`envelope.js` 还原成顶层信封），返回值就是页面要的形状。为什么不塞进 `data.js`：
// 那里管着七个页面的读 op，而这一页有它自己的三件事要做，写在别处等于没写：
//
//   1. **时区只在 Host 算**。侧车的 `byDay` 是一张对象（`{'2026-11-28': 12}`），页面的图要
//      连续的自然日序列（`fillDaily`），而「这几天是哪几天」必须按 Asia/Shanghai 算——
//      让页面自己拼日期，就会出现两处「今天」。这里用 `footprint.js` 的 `dayStartSeconds`
//      （纯日历、与进程 TZ 无关）把范围铺成每一天，缺的那天填 0。
//   2. **诚实性只在这一层判定一次**：`total: null` 原样留着、`totalExact` 不补、撞上限的会话
//      点名。页面拿到的就是最终数字，不会再算第二遍。
//   3. **会话名与「我发的」正文**：侧车已经给了 `byTalker` 的显示名；这里只做排序与上限的补齐
//      （`talkersPartial`）。正文清洗（群前缀、实体、@ 切片）在**页面**那一侧做，因为它要用
//      同一份 `normalizeContent` 去画高亮——两处各洗一遍就会出现「列表说 @ 了人、正文里没黄块」。
//
// 一条 op：
//
//   `footprint.get` —— 按闭区间扫一遍，返回一屏足迹。
//
// 失败**一律抛**（`env_not_ready` / `db_error` / `bad_args` …码原样带出去），页面走
// `FailureReport`——绝不显示成「这段时间你一条也没发」。
import { dayStartSeconds } from './footprint.js'
import { SidecarError } from '../sidecar.js'

/** 一次最多铺多少天（护栏）：更长的时间段由页面按 `max` 截断（与 `fillDaily` 同一条）。 */
export const FOOTPRINT_MAX_DAYS = 400

/** 失败信封 → 异常（与 `analytics-data.js` 的 `failureError` 同一形状，码原样带出去）。 */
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

/** 侧车计数：只认非负整数，其余（缺席 / 坏值 / 负数）一律 0（**这里**是计数，不是「不知道」）。 */
function countOf(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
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

/**
 * 侧车那张 `{日: 数}` → `[{day, count}]`（只收 `YYYY-MM-DD`，按日期升序）。
 * 坏行跳过而不是兜成 0：一条认不出日期的统计进不了任何一天。
 */
function dayRows(raw) {
  const rows = []
  const push = (day, count) => {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return
    if (!Number.isSafeInteger(count) || count < 0) return
    rows.push({ day, count })
  }
  if (Array.isArray(raw)) {
    for (const row of raw) if (row && typeof row === 'object') push(row.day, row.count)
  } else if (raw && typeof raw === 'object') {
    for (const [day, count] of Object.entries(raw)) push(day, count)
  }
  rows.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
  return rows
}

/**
 * 把稀疏的日序列铺成**连续的自然日**（`since` / `until` 之间每一天都在，缺的那天是**真的** 0）。
 *
 * 与 `analytics.js` 的 `fillDaily` 是同一件事，但这里按**秒**铺：足迹页的范围是 `time-range.js`
 * 给的闭区间，而 `fillDaily` 认的是 `'YYYY-MM-DD'`。用它自己的日界函数（`footprint.js` 的
 * `dayStartSeconds`）铺，才能保证「页面上的那一天」与「侧车分进那一天」是同一个日界。
 *
 * 没有 `since` / `until`（不限）时只铺有数据的那几天——画出 1970 年以来的每一天没有意义。
 *
 * @param {Array<{day: string, count: number}>} rows
 * @param {{ since?: number, until?: number, max?: number }} [options]
 * @returns {Array<{day: string, count: number}>}
 */
export function fillDays(rows, { since = 0, until = 0, max = FOOTPRINT_MAX_DAYS } = {}) {
  const known = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row && typeof row.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.day)) {
      known.set(row.day, countOf(row.count))
    }
  }
  const bounds = Number.isSafeInteger(since) && since > 0 && Number.isSafeInteger(until) && until > 0
  if (!bounds) {
    return [...known.entries()]
      .map(([day, count]) => ({ day, count }))
      .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
      .slice(-max)
  }
  const out = []
  for (let at = dayStartSeconds(since); at <= until; at += 86_400) {
    const day = isoDayOf(at)
    out.push({ day, count: known.get(day) ?? 0 })
    if (out.length >= 4000) break // 护栏：4000 天 ≈ 11 年，比任何真实范围都长
  }
  return out.length > max ? out.slice(out.length - max) : out
}

/**
 * 一个 **日界秒**（`dayStartSeconds` 的输出）→ `'YYYY-MM-DD'`。
 *
 * 用 `Date.UTC` 的 **UTC 字段**读：`at` 本身已经是「上海那一天的 00:00」换算成的 unix 秒，
 * 反弹回 `Date` 之后要的是**上海**的年月日，而上海固定 +8——这里加上偏移再取 UTC 字段，
 * 与 `dayStartSeconds` 的算法互为逆运算，且不碰进程时区。
 */
function isoDayOf(at) {
  const date = new Date((at + shanghaiOffsetSeconds()) * 1000)
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

/** Asia/Shanghai 的固定偏移（秒）。与 `footprint.js` 的 `dayStartSeconds` 用的是同一个时区。 */
function shanghaiOffsetSeconds() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    timeZoneName: 'longOffset',
  }).formatToParts(new Date(0))
  const text = parts.find((part) => part.type === 'timeZoneName')?.value ?? ''
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(text)
  if (!match) return 8 * 3600
  const sign = match[1] === '-' ? -1 : 1
  return sign * (Number(match[2]) * 3600 + Number(match[3]) * 60)
}

/** 「都在哪说」：条数降序、同数按 talker 升序（与 `analytics.js` 的 `contactRows` 同一条）。 */
function talkerRows(list) {
  const rows = (Array.isArray(list) ? list : [])
    .filter((row) => row && typeof row === 'object' && typeof row.talker === 'string' && row.talker)
    .map((row) => ({
      talker: row.talker,
      // 侧车已经给显示名；拿不到就回落 talker（页面再把它画成「未命名」，与头像件同一条）。
      name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : row.talker,
      count: countOf(row.count),
    }))
  rows.sort((a, b) => b.count - a.count || (a.talker < b.talker ? -1 : a.talker > b.talker ? 1 : 0))
  return rows
}

/**
 * @param {object} options
 * @param {{ rawCall: (tool: string, args?: object) => Promise<unknown> }} options.sidecar
 */
export function createFootprint({ sidecar } = {}) {
  if (!sidecar || typeof sidecar.rawCall !== 'function') {
    throw new TypeError('createFootprint 需要 sidecar（含 rawCall）')
  }

  /** 调一次侧车并解包：失败信封 → 抛出（与其它门面同一条纪律）。 */
  async function callFootprint(account, args) {
    const blocks = await sidecar.rawCall('live_footprint', { ...args, account })
    const text = (Array.isArray(blocks) ? blocks : [])
      .filter((block) => block && block.type === 'text')
      .map((block) => String(block.text ?? ''))
      .join('\n')
    if (!text.trim()) {
      throw new SidecarError('侧车对 live_footprint 返回了空结果（没有文本块）', { code: 'bad_response' })
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new SidecarError(
        `侧车对 live_footprint 返回的不是 JSON：${text.slice(0, 200)}`,
        { code: 'bad_response' },
      )
    }
    if (parsed && typeof parsed === 'object' && parsed.ok === false) {
      throw failureError(parsed, '我的足迹')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TypeError(`我的足迹不是对象：${describe(parsed)}`)
    }
    const { version_warning: _warning, ...data } = parsed
    return data
  }

  /**
   * 这段时间的足迹。`input: { since?, until?, range? }`（`range` 只用来回显范围，不影响查询）。
   *
   * 返回：
   *   `{ account, since, until, total, totalExact, counted, truncated, truncatedTalkers,
   *      byDay, byTalker, talkersPartial, mentions, atAll, textSkipped, scanned,
   *      completeness: { complete, note }, generatedAt }`
   *
   * `total` **只有确实完整时才是数字**（与 `data.js` 的 `mediaIndex` 同一条）；`counted` 是
   * 这次**实际数到**的条数，`total` 为 `null` 时页面用来说「这次扫到了 N 条」。
   */
  async function get(account, input = {}) {
    const who = requireAccount(account)
    const { since, until } = rangeArgs(input)
    const args = {}
    if (since > 0) args.since = since
    if (until > 0) args.until = until
    const raw = await callFootprint(who, args)
    const exact = raw.totalExact === true && raw.total !== null && Number.isSafeInteger(raw.total) && raw.total >= 0
    const counted = countOf(raw.scanned?.rows)
    const byDayRows = dayRows(raw.byDay)
    const truncatedTalkers = (Array.isArray(raw.truncatedTalkers) ? raw.truncatedTalkers : [])
      .filter((talker) => typeof talker === 'string' && talker)
    const scanned = {
      tables_total: countOf(raw.scanned?.tables_total),
      tables_queried: countOf(raw.scanned?.tables_queried),
      tables_failed: countOf(raw.scanned?.tables_failed),
      rows: counted,
    }
    const completeness = completenessOf({
      exact,
      counted,
      truncated: raw.truncated === true || truncatedTalkers.length > 0,
      truncatedTalkers,
      tablesFailed: scanned.tables_failed,
      textSkipped: countOf(raw.textSkipped),
    })
    return {
      account: typeof raw.account === 'string' && raw.account ? raw.account : who,
      // 页面把这两个整数原样拿去显示，不再自己拼秒数（与 `reports-data.js` 同一条）。
      since: Number.isSafeInteger(raw.since) ? raw.since : since,
      until: Number.isSafeInteger(raw.until) ? raw.until : until,
      total: exact ? raw.total : null,
      totalExact: exact,
      // 实际数到的条数：不完整时页面说「这次扫到了 N 条」，不会把它当成总数。
      counted,
      truncated: raw.truncated === true || truncatedTalkers.length > 0,
      truncatedTalkers,
      // 补成连续自然日（缺的那天是真的 0），并**截到最后 max 天**（与 `fillDaily` 同一条护栏）。
      byDay: fillDays(byDayRows, { since, until }),
      byTalker: talkerRows(raw.byTalker),
      talkersPartial: raw.talkersPartial === true,
      // 每天我被 @ 的个数 / @ 全员几条（侧车按天给，坏行跳过）。
      mentions: dayRows(raw.mentions),
      atAll: dayRows(raw.atAll),
      textSkipped: countOf(raw.textSkipped),
      scanned,
      completeness,
      generatedAt: Number.isFinite(raw.generatedAt) ? raw.generatedAt : Math.floor(Date.now() / 1000),
    }
  }

  return { get, maxDays: FOOTPRINT_MAX_DAYS }
}

/**
 * 「这次扫全了没有」——**判定只此一处**（与 `analytics.js` 的 `completeness` 同一个形状）。
 *
 * `complete: false` 时 `note` 必须说清**是哪一种不全**：表读不了、会话撞上限、正文读不懂
 * 三件事处置不同（最后一种只影响 @ 的个数，不影响条数——页面的说法要跟着变）。
 *
 * @param {{ exact: boolean, counted: number, truncated: boolean, truncatedTalkers: string[],
 *   tablesFailed: number, textSkipped: number }} input
 * @returns {{ complete: boolean, note: string, textNote: string }}
 */
export function completenessOf(input = {}) {
  const counted = countOf(input.counted)
  const truncatedTalkers = Array.isArray(input.truncatedTalkers) ? input.truncatedTalkers : []
  const tablesFailed = countOf(input.tablesFailed)
  const textSkipped = countOf(input.textSkipped)
  let note = ''
  if (tablesFailed > 0) {
    note = `有 ${tablesFailed} 张会话表读不了，这次没扫全。`
  } else if (input.truncated === true || truncatedTalkers.length > 0) {
    note = truncatedTalkers.length > 0
      ? `这次只数了每个会话最近的一段：${truncatedTalkers.join('、')} 更早的消息没数进来。`
      : '这次只数了每个会话最近的一段，更早的消息没数进来。'
  } else if (input.exact !== true) {
    note = '侧车没有确认这次扫全了，所以不算总数。'
  }
  const textNote = textSkipped > 0
    ? `另有 ${textSkipped} 条正文读不懂，只数了条数、没看有没有 @。`
    : ''
  return {
    complete: note === '',
    note: counted > 0 && note ? `${note}这次扫到了 ${counted} 条。` : note,
    textNote,
  }
}
