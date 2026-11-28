// `lib/live/reports-data.js` —— 年度报告页的**数据门面**：`live_reports` + 年份缓存 + 归一。
//
// 形状照抄 `analytics-data.js`：`{ rawCall }` 注入，失败**抛**（`envelope.js` 还原成顶层
// 信封），返回值就是页面要的形状。为什么要单独一层：
//
//   1. **年界只算一次**：`yearRange(year)` 给出闭区间，页面把同样的两个整数交给侧车。
//      页面自己拼秒数就会出现「同一台机器上两个『2025 年』」。
//   2. **年份表要能缓存**：`reports.years` 回来之后落一份 `<账号>/reports-years.json`，
//      下次进页面先给缓存（`yearList()` 的渐进逻辑），不必为一个选择器扫全库。
//   3. **诚实性只在归一这一层判定一次**：`total: null` 原样留着、`truncatedTalkers`
//      点名、`textSkipped` 不丢。页面拿到的就是最终数字，不会再算第二遍。
//
// 三条 op 的分工：
//
//   `years`   —— 只用年份表（缓存里有就**直接给**，`refresh: false` 时连侧车都不打）；
//   `annual`  —— 某一年的一屏数字；
//   `dual`    —— 我和某个人这一年的一屏对比。
//
// 失败**一律抛**（`env_not_ready` / `db_error` / `bad_args` …码原样带出去），
// 页面走 `FailureReport`——绝不显示成「这一年没有消息」。
import { REPORTS_CACHE, REPORTS_CACHE_VERSION } from './reports.js'
import { yearList, yearRange } from './reports.js'
import { SidecarError } from '../sidecar.js'

/** 侧车给的年份表只在**这次**有用；缓存里存的是上一次的（可能刚好多一年）。 */
export const YEARS_TIMEOUT_MS = 1500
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

/** 年份要查时**必须**给（不传 = 今年是页面的事，门面不替它猜）。 */
function requireYear(value) {
  if (!Number.isInteger(value)) {
    throw badArgs(
      `year 必须是四位年份：${describe(value)}`,
      '从年份选择器里挑一年；页面用 lib/live/reports.js 的 yearRange() 算年界。',
    )
  }
  try {
    return yearRange(value).year
  } catch (err) {
    throw badArgs(String(err?.message ?? err), '从年份选择器里挑一年；年份是四位数字。')
  }
}

/** 侧车计数：只认非负整数，其余（缺席 / 坏值 / 负数）一律 0（**这里**是计数，不是「不知道」）。 */
function countOf(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

/** 侧车每日数 → `[{day, count}]`（只列有消息的天，按日期升序；与 `analytics.js` 同一条）。 */
function dailyRows(list) {
  const rows = []
  const push = (day, count) => {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return
    if (!Number.isSafeInteger(count) || count < 0) return
    rows.push({ day, count })
  }
  if (Array.isArray(list)) {
    for (const row of list) if (row && typeof row === 'object') push(row.day, row.count)
  } else if (list && typeof list === 'object') {
    for (const [day, count] of Object.entries(list)) push(day, count)
  }
  rows.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
  return rows
}

/** 短语表：坏行跳过（没有 `word`），次数兜成 0。`word` 就是那一整句原话（侧车从不切词）。 */
function wordList(list) {
  return (Array.isArray(list) ? list : [])
    .filter((row) => row && typeof row === 'object' && typeof row.word === 'string' && row.word.trim())
    .map((row) => ({
      word: row.word.trim(),
      mine: countOf(row.mine),
      theirs: countOf(row.theirs),
      total: countOf(row.total) || (countOf(row.mine) + countOf(row.theirs)),
    }))
}

/** 侧车直方图（24 / 7 桶）：坏值兜成 0，长度补齐——少一个桶会让图错位。 */
function fixedCounts(list, size) {
  const out = Array(size).fill(0)
  if (Array.isArray(list)) for (let i = 0; i < size; i += 1) out[i] = countOf(list[i])
  return out
}

/** 联系人排行：条数降序、同数按 talker 升序（与 `analytics.js` 的 `normalizeStats` 同一条）。 */
function contactRows(list) {
  return (Array.isArray(list) ? list : [])
    .filter((row) => row && typeof row === 'object' && typeof row.talker === 'string' && row.talker)
    .map((row) => ({
      talker: row.talker,
      name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : row.talker,
      count: countOf(row.count),
    }))
    .sort((a, b) => b.count - a.count || (a.talker < b.talker ? -1 : a.talker > b.talker ? 1 : 0))
}

/** 连续记录：侧车给的是 `{ days, from, to }`，坏值兜成「没有」。 */
function streakOf(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    days: countOf(source.days),
    from: typeof source.from === 'string' ? source.from : '',
    to: typeof source.to === 'string' ? source.to : '',
  }
}

/**
 * @param {object} options
 * @param {{ rawCall: (tool: string, args?: object) => Promise<unknown> }} options.sidecar
 * @param {ReturnType<import('./cache.js').createCache>} [options.cache]
 * @param {(line: string) => void} [options.log]
 */
export function createReports({ sidecar, cache, log } = {}) {
  if (!sidecar || typeof sidecar.rawCall !== 'function') {
    throw new TypeError('createReports 需要 sidecar（含 rawCall）')
  }
  const say = typeof log === 'function' ? log : () => {}

  /** 调一次侧车并解包：失败信封 → 抛出（与其它门面同一条纪律）。 */
  async function callReports(account, args) {
    const blocks = await sidecar.rawCall('live_reports', { ...args, account })
    const text = (Array.isArray(blocks) ? blocks : [])
      .filter((block) => block && block.type === 'text')
      .map((block) => String(block.text ?? ''))
      .join('\n')
    if (!text.trim()) {
      throw new SidecarError('侧车对 live_reports 返回了空结果（没有文本块）', { code: 'bad_response' })
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new SidecarError(
        `侧车对 live_reports 返回的不是 JSON：${text.slice(0, 200)}`,
        { code: 'bad_response' },
      )
    }
    if (parsed && typeof parsed === 'object' && parsed.ok === false) {
      throw failureError(parsed, '年度报告')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TypeError(`年度报告不是对象：${describe(parsed)}`)
    }
    const { version_warning: _warning, ...data } = parsed
    return data
  }

  /**
   * 年份表 → `{ rows, account, degraded, cached }`。
   *
   * `refresh: false` = **只给缓存**（没有缓存就是空表，不打侧车）：页面上「离线看报告」
   * 这一档用的就是它。缺省照常打侧车并刷新缓存——但**写缓存失败不影响这次结果**
   * （数据已经在手上），只在 `cacheError` 里说一声。
   */
  async function years(account, { refresh = true } = {}) {
    const who = requireAccount(account)
    if (refresh === false) {
      const cached = loadYears(who)
      return {
        rows: cached?.rows ?? [],
        account: who,
        degraded: cached === null,
        cached: cached !== null,
        savedAt: cached?.savedAt ?? null,
        cacheError: null,
      }
    }
    const raw = await callReports(who, { action: 'years' })
    // 侧车回 `{ years: [{year, count}] }`：只认认得出的行（坏行跳过，不猜）。
    const rows = (Array.isArray(raw.years) ? raw.years : [])
      .filter((row) => row && typeof row === 'object' && Number.isInteger(row.year))
      .map((row) => ({ year: row.year, count: countOf(row.count) }))
      .sort((a, b) => a.year - b.year)
    const savedAt = Date.now()
    let cacheError = null
    if (cache) {
      try {
        cache.write(who, REPORTS_CACHE, { rows, savedAt }, REPORTS_CACHE_VERSION)
      } catch (err) {
        // 不抛：年份表是缓存加速用的，写不进去只是下次再扫一遍。
        say(`reports.years: 年份缓存写入失败：${String(err?.message ?? err)}`)
        cacheError = String(err?.message ?? err)
      }
    }
    return {
      rows,
      account: typeof raw.account === 'string' && raw.account ? raw.account : who,
      // 有表读不了 / 有会话反解不出时，这张表**不是**完整的年份表：页面要说一声。
      degraded: countOf(raw.scanned?.tables_failed) > 0,
      cached: false,
      savedAt,
      cacheError,
    }
  }

  /** 缓存里的年份表 → `{ rows, savedAt }` 或 `null`（坏文件 / 从没写过）。 */
  function loadYears(account) {
    if (!cache) return null
    let stored
    try {
      stored = cache.read(account, REPORTS_CACHE, REPORTS_CACHE_VERSION)
    } catch {
      return null
    }
    if (!stored || typeof stored !== 'object') return null
    const rows = (Array.isArray(stored.rows) ? stored.rows : [])
      .filter((row) => row && typeof row === 'object' && Number.isInteger(row.year))
      .map((row) => ({ year: row.year, count: Number.isSafeInteger(row.count) ? row.count : null }))
    if (rows.length === 0) return null
    return { rows, savedAt: Number.isSafeInteger(stored.savedAt) ? stored.savedAt : null }
  }

  /**
   * 某一年的一屏数字。返回的形状是页面直接用的那一份（见文件头第三条）。
   *
   * **年界用 `yearRange(year)`**：页面传年份，不传秒数——传秒数就有两处算年界，
   * 而它们迟早会不一样（一次差一秒，跨年那条消息就换了一年）。
   */
  async function annual(account, input = {}) {
    const who = requireAccount(account)
    const year = requireYear(input?.year)
    const raw = await callReports(who, { action: 'annual', year })
    const exact = raw.totalExact === true && Number.isSafeInteger(raw.total) && raw.total >= 0
    return {
      year,
      range: yearRange(year),
      account: typeof raw.account === 'string' && raw.account ? raw.account : who,
      // `total` 只有**确实完整**时才是数字（与 `data.js` 的 `mediaIndex` 同一条）。
      total: exact ? raw.total : null,
      totalExact: exact,
      mine: countOf(raw.mine),
      theirs: countOf(raw.theirs),
      system: countOf(raw.system),
      sessions: countOf(raw.sessions),
      byType: raw.byType && typeof raw.byType === 'object' && !Array.isArray(raw.byType) ? raw.byType : {},
      byDay: dailyRows(raw.byDay),
      byHour: fixedCounts(raw.byHour, 24),
      byWeekday: fixedCounts(raw.byWeekday, 7),
      topContacts: contactRows(raw.topContacts),
      topContactsPartial: raw.topContactsPartial === true,
      topWords: wordList(raw.topWords),
      wordsPartial: raw.wordsPartial === true,
      longestStreak: streakOf(raw.longestStreak),
      textSkipped: countOf(raw.textSkipped),
      truncated: raw.truncated === true,
      truncatedTalkers: (Array.isArray(raw.truncatedTalkers) ? raw.truncatedTalkers : [])
        .filter((talker) => typeof talker === 'string' && talker),
      scanned: {
        tables_total: countOf(raw.scanned?.tables_total),
        tables_queried: countOf(raw.scanned?.tables_queried),
        tables_failed: countOf(raw.scanned?.tables_failed),
        rows: countOf(raw.scanned?.rows),
      },
      generatedAt: Number.isFinite(raw.generatedAt) ? raw.generatedAt : Math.floor(Date.now() / 1000),
      cached: false,
      cacheError: null,
    }
  }

  /**
   * 双人报告：我和某个人（或某个群）这一年。`talker` **必须**给——不猜「和谁比」。
   *
   * 返回里的 `aCount` / `bCount` 是**原始的两个数**；`commonWords` 是两边都**原样说过**的整句
   * （字段名沿用 `commonWords`，内容不是词频）。
   * 中间的判定（谁多、共同话题怎么算）在 `lib/live/reports.js` 的 `dualSummary()`，
   * 这里只把侧车的那份翻译成同一套字段名。
   */
  async function dual(account, input = {}) {
    const who = requireAccount(account)
    const year = requireYear(input?.year)
    const talker = typeof input?.talker === 'string' ? input.talker.trim() : ''
    if (!talker) {
      throw badArgs(
        `出现双人报告必须选一个人：收到 ${describe(input?.talker)}`,
        '先从会话列表里选一个人（或一个群），再点「和 TA 对比」。',
      )
    }
    const raw = await callReports(who, { action: 'dual', year, talker })
    const exact = raw.totalExact === true && Number.isSafeInteger(raw.total) && raw.total >= 0
    return {
      year,
      talker,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : talker,
      isGroup: raw.isGroup === true,
      range: yearRange(year),
      account: typeof raw.account === 'string' && raw.account ? raw.account : who,
      aCount: countOf(raw.aCount),
      bCount: countOf(raw.bCount),
      total: exact ? raw.total : null,
      totalExact: exact,
      byDay: dailyRows(raw.byDay),
      byHour: fixedCounts(raw.byHour, 24),
      commonWords: wordList(raw.commonWords),
      wordsPartial: raw.wordsPartial === true,
      longestStreak: streakOf(raw.longestStreak),
      textSkipped: countOf(raw.textSkipped),
      truncated: raw.truncated === true,
      truncatedTalkers: (Array.isArray(raw.truncatedTalkers) ? raw.truncatedTalkers : [])
        .filter((one) => typeof one === 'string' && one),
      scanned: {
        tables_total: countOf(raw.scanned?.tables_total),
        tables_queried: countOf(raw.scanned?.tables_queried),
        tables_failed: countOf(raw.scanned?.tables_failed),
        rows: countOf(raw.scanned?.rows),
      },
      generatedAt: Number.isFinite(raw.generatedAt) ? raw.generatedAt : Math.floor(Date.now() / 1000),
      cached: false,
      cacheError: null,
    }
  }

  return {
    years,
    annual,
    dual,
    loadYears,
    cacheName: REPORTS_CACHE,
    schemaVersion: REPORTS_CACHE_VERSION,
    /** 与 `reports.js` 的 `yearList()` 同一个缺省超时（页面别另写一个数）。 */
    yearsTimeoutMs: YEARS_TIMEOUT_MS,
    /** 渐进年份表的纯逻辑（页面在客户端也用同一个函数，这里转发一份便于测试对账）。 */
    yearList,
  }
}
