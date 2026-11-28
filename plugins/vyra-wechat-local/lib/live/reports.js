// `lib/live/reports.js` —— 年度报告页的**纯函数**：年界、渐进年份表、双人对比的算术、
// 话题词与诚实性文案。
//
// 与 `analytics.js` / `resources.js` / `sns.js` 同一条理由：页面里「什么时候说什么话」的
// 判断每一条都有真实的坑，写进 JSX 就会变成一串顺手写的 `if`，而渲染冒烟只能证明
// 「这一次渲染长什么样」，证不了「哪种情况下该说哪句话」。判定放在这里，页面只负责画。
//
// 本文件**不 import React**、不读文件、不调侧车、不读进程时区（与 `stats.js` 同一条纪律）。
// 唯一的外部依赖是 `stats.js`（日界口径）与 `src/live/failure.js`（失败分类，没有 React）。
//
// ## 三条硬规矩
//
//   1. **年界按 Asia/Shanghai 算，而且是闭区间**：`2024-12-31 23:59:59`（上海）属于 2024，
//      尽管它在 UTC 里已经是 2025-01-01。年界只要按 UTC 或按进程时区算，跨年那天晚上的
//      消息就会落错一年——「差一天」正是这么来的。所以两端都由 `yearRange()` 算，
//      **页面绝不自己拼秒数**。
//   2. **年份表是渐进的**：先给缓存里的那一年，`live_reports(years)` 回来再换；超时就
//      **降级成已知年份**（依旧是完整的选项列表，只是没带条数），而不是让选择器空着、
//      或者让整页卡在一次全库扫描上。判定在 `yearList()`。
//   3. **「不知道」永远不是 0**：侧车说这次没扫全（`total: null`）时，页面说「这一批」；
//      双人报告的某一侧为 0 时，那是**真的 0**（「对方一句话都没说」），不是「不知道」。
//      `dualSummary()` 用 `null` 表示「不知道」，用 `0` 表示「真的没有」——两者**必须**分开。
import { TIME_ZONE, dayKey } from './stats.js'
import { describeFailure } from '../../src/live/failure.js'

/**
 * 年份表的一次扫描最多等多久（毫秒）。
 *
 * `live_reports(years)` 要扫一遍全部会话表的 `create_time`（本机 93 张表 / 万级行，
 * 百毫秒量级；但一个几十万行的库是秒级）。年份选择器不该为一个「已经在缓存里的年份」
 * 等它：超时就把手上已知的年份交出去、在后台继续等。
 */
export const YEARS_TIMEOUT_MS = 1500

/** 话题词最多显示几个（与侧车 `_REPORT_WORDS` 同一个数；页面再截一次是为了版式）。 */
export const WORD_ROWS = 60

/**
 * 年份表的缓存名（`cache.js` 的文件名，落成 `<账号>/reports-years.json`）。
 *
 * 只存**年份表**，不存报告本身：一份报告是一屏数字，随时可以重算；而「有哪些年份」
 * 是选择器的候选，每次进页面都扫一遍全库不值得。
 */
export const REPORTS_CACHE = 'reports-years'

/** 年份缓存的结构版本：`{ rows: [{year, count}], savedAt }` 的形状一改就加一。 */
export const REPORTS_CACHE_VERSION = 1

/** 「聊得最多的人」最多画几个。 */
export const CONTACT_ROWS = 10

/** 一句话说「这份数据属于哪个时区」（报告页脚 / 测试里对账）。 */
export const REPORT_SCOPE = TIME_ZONE

/** 按码位比较（`<` / `>`），不受区域设置影响（与 `stats.js` / `analytics.js` 同一个写法）。 */
function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/** 侧车计数：只认非负整数，其余（缺席 / 坏值 / 负数）一律当「不知道」（`null`）。 */
function countOrNull(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null
}

/** 报错里把任意值描成一句短的（`JSON.stringify(NaN)` 是字符串 `"null"`，不能直接用）。 */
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

// ---------------------------------------------------------------------------
// 年界
// ---------------------------------------------------------------------------

/**
 * 上海 year 年 1 月 1 日 00:00:00 那一刻的 unix 秒。
 *
 * 不用 `new Date(year, 0, 1)`：那是**进程时区**的 1 月 1 日 0 点，在 UTC 的 CI 上会把
 * 上海的年界算晚 8 小时。`Date.UTC` + 上海偏移是纯算术，与跑在哪台机器上无关。
 */
function yearStartSeconds(year) {
  const ms = Date.UTC(year, 0, 1, 0, 0, 0, 0)
  if (!Number.isFinite(ms)) return NaN
  return (ms - TZ_OFFSET_MS) / 1000
}

/** 东八区的固定偏移（毫秒）。走 `longOffset` 取一次，同 `time-range.js`（1991 年后无夏令时）。 */
const TZ_OFFSET_MS = readOffsetMs()

function readOffsetMs() {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      timeZoneName: 'longOffset',
    }).formatToParts(new Date(0))
    const text = parts.find((part) => part.type === 'timeZoneName')?.value ?? ''
    const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(text)
    if (!match) return 8 * 3_600_000
    const sign = match[1] === '-' ? -1 : 1
    return sign * ((Number(match[2]) * 60 + Number(match[3])) * 60_000)
  } catch {
    return 8 * 3_600_000
  }
}

/**
 * 某一年的**闭区间** `{ year, start, end, startDay, endDay }`（unix 秒，两端都含）。
 *
 * `start` = 01-01 00:00:00（上海），`end` = 12-31 23:59:59（上海）——不是次年 0 点：
 * 侧车的 SQL 是 `>= since and <= until`，交一个「次年 0 点」当上界会把次年 0 点整那一条
 * 算进这一年（与 `time-range.js` 的闭区间同一条理由）。
 *
 * 认不出 / 不在 `[1970, 2100]` 的年份直接抛 `bad_args`：静默给一个别的年份，
 * 用户看到的就是「2025 年的报告里全是 2024 年的数」。
 */
export function yearRange(year) {
  if (!Number.isInteger(year) || year < 1970 || year > 2100) {
    const err = new Error(`年份只能是 1970–2100 之间的整数：收到 ${describe(year)}`)
    err.code = 'bad_args'
    err.suggestion = '从年份选择器里挑一年；年份是四位数字。'
    throw err
  }
  const start = yearStartSeconds(year)
  const end = yearStartSeconds(year + 1) - 1
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    const err = new Error(`算不出 ${year} 年的年界`)
    err.code = 'bad_args'
    throw err
  }
  return {
    year,
    start,
    end,
    startDay: `${year}-01-01`,
    endDay: `${year}-12-31`,
  }
}

/**
 * 此刻在上海是**哪一年**。与 `stats.js` 的日界口径同一套（`dayKey` 走显式 `timeZone`），
 * 所以「今年」与消息分年不会各说各的。
 */
export function currentYear(now = Date.now()) {
  const ms = now instanceof Date ? now.getTime() : Number(now)
  if (!Number.isFinite(ms)) throw new TypeError(`now 不是合法时间：${describe(now)}`)
  return Number(dayKey(Math.floor(ms / 1000)).slice(0, 4))
}

/**
 * 一条消息落在哪一年（按上海）。`stats.js` 的 `yearOf()` 是它的实现；
 * 这里再导出一次，是为了让「年界」这件事在报告页只有一个入口。
 */
export { yearOf } from './stats.js'

// ---------------------------------------------------------------------------
// 连续天数（跨年不拆）
// ---------------------------------------------------------------------------

/** `'YYYY-MM-DD'` → 那一天自 1970-01-01 起的天数（纯日历，与进程时区无关）。 */
function dayNumber(day) {
  if (typeof day !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const date = Number(match[3])
  const utc = Date.UTC(year, month - 1, date)
  // 回读一次：`2026-02-30` 会被 `Date.UTC` 推进三月，那种日子不是真的一天。
  const check = new Date(utc)
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== date) {
    return null
  }
  return Math.round(utc / 86_400_000)
}

/**
 * 最长连续聊天的天数：`['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-05']` → `3`。
 *
 * **按日历日相邻算**，不是按「年份相同」或「月份相同」：
 *   - 12-31 的第二天就是 01-01，**跨年不拆**——一年的报告里它是一条记录的尾巴；
 *   - 闰年 02-28 的第二天是 02-29，`Date.UTC` 负责；
 *   - 同一天出现两次只算一天（侧车可能给数组、也可能给对象，两处都能喂进来）。
 *
 * 认不出的日期**跳过**而不是当 0：一个坏日期不该把一段 30 天的记录截成两段。
 *
 * @param {Array<string|{day?: string, count?: number}>|Record<string, number>} days
 * @returns {number}
 */
export function longestStreak(days) {
  return streakOf(days).days
}

/**
 * `longestStreak()` 的完整版：`{ days, from, to }`（最长那一段的首尾，没有就是空串）。
 * 页面要说「连续聊了 N 天（3 月 1 日 – 3 月 20 日）」——只有一个数字读者没法对上账。
 */
export function streakOf(days) {
  const list = []
  const push = (value) => {
    const n = dayNumber(value)
    if (n !== null) list.push(n)
  }
  if (Array.isArray(days)) {
    for (const row of days) {
      if (typeof row === 'string') push(row)
      else if (row && typeof row === 'object') push(row.day)
    }
  } else if (days && typeof days === 'object') {
    // 侧车 `byDay` 是对象（只有有消息的天），页面内部用数组——两种都认。
    for (const key of Object.keys(days)) push(key)
  }
  const sorted = [...new Set(list)].sort((a, b) => a - b)
  let best = 0
  let bestFrom = null
  let bestTo = null
  let run = 0
  let runFrom = null
  let previous = null
  for (const value of sorted) {
    if (previous !== null && value - previous === 1) run += 1
    else {
      run = 1
      runFrom = value
    }
    if (run > best) {
      best = run
      bestFrom = runFrom
      bestTo = value
    }
    previous = value
  }
  return {
    days: best,
    from: bestFrom === null ? '' : dayTextFromNumber(bestFrom),
    to: bestTo === null ? '' : dayTextFromNumber(bestTo),
  }
}

/** 天数 → `'YYYY-MM-DD'`。 */
function dayTextFromNumber(number) {
  const date = new Date(number * 86_400_000)
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

/** `'YYYY-MM-DD'` 的下一天（纯日历）。**导出**：页面的「下一年」与测试的跨年用例都靠它。 */
export function nextDayText(day) {
  const number = dayNumber(day)
  return number === null ? day : dayTextFromNumber(number + 1)
}

// ---------------------------------------------------------------------------
// 渐进年份表
// ---------------------------------------------------------------------------

/**
 * 年份表的一项：`{ year, count }`。`count` 为 `null` = 「还不知道」（不是 0）。
 *
 * @param {unknown} value 侧车 `live_reports(years)` 的 `years`，或缓存里存的那一份
 * @returns {Array<{year: number, count: number|null}>} 按年份**升序**
 */
function yearRows(value) {
  const rows = []
  const push = (year, count) => {
    const y = Number(year)
    if (!Number.isInteger(y) || y < 1970 || y > 2100) return
    rows.push({ year: y, count: countOrNull(count) })
  }
  if (Array.isArray(value)) {
    for (const row of value) {
      if (row && typeof row === 'object') push(row.year, row.count)
    }
  } else if (value && typeof value === 'object') {
    for (const [key, count] of Object.entries(value)) push(key, count)
  }
  // 同一个年份出现两次：带上条数的那一条赢（缓存里可能是「只知道有这么一年」）。
  const merged = new Map()
  for (const row of rows) {
    const known = merged.get(row.year)
    if (!known || (known.count === null && row.count !== null)) merged.set(row.year, row)
  }
  return [...merged.values()].sort((a, b) => a.year - b.year)
}

/**
 * 年份选择器的数据 —— **渐进**，这是本文件最要紧的一条。
 *
 * ## 为什么不能「先扫一遍再画」
 *
 * 年份表要扫全库的 `create_time`（本机 93 张表；几十万行的库要几秒）。而用户此刻只需要
 * 一个选择器：他要么想看去年（缓存里有），要么想看今年的。为了一次扫描把页面卡住几秒，
 * 只为了问一句「你有哪几年」，不值得。
 *
 * ## 三个来源，按这个顺序
 *
 *   1. `cached`   —— 上次拿到的年份表（缓存里存的那一份）。**同步就有**，先画出来；
 *   2. `known`    —— 调用方手上**确实知道有消息**的年份（比如缓冲区的年份、上次报告那年）。
 *                    缓存里没有它的时候补进来，`count: null`（「有，但还没数过」）；
 *   3. `fetch()`  —— 真扫一遍。给了就**不阻塞**：立即返回 `pending`，调用方拿
 *                    `settled` 等它；超时（`timeoutMs`）就降级，不抛、不空。
 *
 * ## 「降级」降成什么
 *
 * 降级**不是**返回空表，而是返回「已知的年份」：缓存里那一年的条数照旧带着，其余年份
 * 带 `null`。页面上每一格照样能点，只是没有那行小字「12345 条」。这比一个转圈的
 * 选择器好：用户在等的时候已经能选了。
 *
 * `note` 说明这一份是怎么来的，页面据此决定要不要写一行小字：
 *   - `''`         —— 刚从侧车扫回来的（完整、带条数）；
 *   - `'cached'`   —— 缓存里的那一份；
 *   - `'timeout'`  —— 扫描超时，手上这些是已知的；
 *   - `'error'`    —— 扫描失败，`error` 里是原因（页面可以小字说明，但**照样能选**）；
 *   - `'empty'`    —— 还什么都不知道（没有缓存、没有已知年份、也没开始扫）。
 *
 * @param {{
 *   cached?: unknown,
 *   known?: Array<number>,
 *   fetch?: () => Promise<unknown>,
 *   timeoutMs?: number,
 *   now?: number|Date,
 * }} input
 * @returns {{
 *   years: Array<{year: number, count: number|null}>,
 *   current: number,
 *   source: 'cached'|'known'|'empty',
 *   note: ''|'cached'|'timeout'|'error',
 *   pending: boolean,
 *   error: Error|null,
 *   settled: Promise<{years: Array<{year: number, count: number|null}>, degraded: boolean, error: Error|null}>,
 * }}
 */
export function yearList(input = {}) {
  const {
    cached,
    known,
    fetch,
    timeoutMs = YEARS_TIMEOUT_MS,
    now,
  } = input && typeof input === 'object' ? input : {}
  const thisYear = currentYear(now ?? Date.now())

  // 1 + 2：同步的那两份。顺序是「缓存优先，已知年份补空位」——缓存里带着条数。
  const cachedRows = yearRows(cached)
  const rows = new Map()
  for (const row of cachedRows) rows.set(row.year, row)
  for (const year of Array.isArray(known) ? known : []) {
    const y = Number(year)
    if (!Number.isInteger(y) || y < 1970 || y > 2100) continue
    if (!rows.has(y)) rows.set(y, { year: y, count: null })
  }
  const syncRows = () => [...rows.values()].sort((a, b) => a.year - b.year)
  const source = cachedRows.length > 0 ? 'cached' : rows.size > 0 ? 'known' : 'empty'
  const initial = {
    years: syncRows(),
    current: thisYear,
    source,
    note: source === 'empty' ? '' : 'cached',
    pending: false,
    error: null,
  }

  if (typeof fetch !== 'function') {
    return {
      ...initial,
      settled: Promise.resolve({ years: initial.years, degraded: false, error: null }),
    }
  }

  /**
   * 扫描**立刻**开始（不等到 `settled` 被 await），两个分支只会有一个赢：
   *   - 先回来的赢了就赢，另一个的结果丢掉（`settled` 只结算一次）；
   *   - 超时先到：`settled` 交出「已知的年份」并标 `degraded: true`，**扫描继续跑**
   *     ——它回来之后调用方若还想要，可以从 `lastScan` 拿（见下面的 `ref`）。
   */
  let finished = false
  let timer = null
  const scanPromise = (async () => {
    try {
      const value = await fetch()
      // 侧车回 `{ years: [...] }`，也认裸数组（两种都出现过）。
      const list = value && typeof value === 'object' && !Array.isArray(value) && 'years' in value
        ? value.years
        : value
      const scanned = yearRows(list)
      if (scanned.length === 0) {
        // 「扫回来是空的」不是错误：这台机器的库里确实一条消息都没有。已知的年份保留，
        // 只是它们依旧是「没数过」。
        return { rows: syncRows(), scanned: [], degraded: false, error: null }
      }
      const merged = new Map()
      for (const row of syncRows()) merged.set(row.year, row)
      for (const row of scanned) merged.set(row.year, row)   // 扫回来的带着条数，覆盖
      return {
        rows: [...merged.values()].sort((a, b) => a.year - b.year),
        scanned,
        degraded: false,
        error: null,
      }
    } catch (err) {
      // 扫描失败**不抛**：选择器照样能用（缓存里的年份是真的），原因交给 `error`。
      return { rows: syncRows(), scanned: [], degraded: true, error: err instanceof Error ? err : new Error(String(err)) }
    }
  })()

  const settled = new Promise((resolve) => {
    const finish = (outcome) => {
      if (finished) return
      finished = true
      if (timer !== null) clearTimeout(timer)
      resolve(outcome)
    }
    if (Number.isFinite(timeoutMs) && timeoutMs >= 0) {
      timer = setTimeout(() => {
        finish({ years: syncRows(), degraded: true, error: null, timedOut: true })
      }, timeoutMs)
      // Node 里 `setTimeout` 的返回值要能 `unref`：一个纯粹为「别让页面等」而存在的
      // 定时器不该拖住进程退出（测试里跑一次 `yearList` 也不该多挂 1.5 秒）。
      if (timer && typeof timer.unref === 'function') timer.unref()
    }
    void scanPromise.then((outcome) => {
      finish({ years: outcome.rows, degraded: outcome.degraded, error: outcome.error, timedOut: false })
    })
  })

  return {
    ...initial,
    pending: true,
    // 扫描真的回来之后的那一份（超时之后也会有值）。测试与「后台补上」都用它。
    scan: scanPromise,
    settled,
  }
}

// ---------------------------------------------------------------------------
// 双人对比
// ---------------------------------------------------------------------------

/**
 * 一份「谁的」的数字 → `{ count, known }`。
 *
 * 认三种形状（调用方来自侧车、缓存、或者页面手里的一份），**形状认不出就当不知道**：
 *   - `number`            直接是条数；
 *   - `{ count }`         侧车 / 缓存里的一行；
 *   - `{ total }`         `live_stats` 的那一份（`total` 为 `null` = 这次没扫全）。
 * `total: null` / 缺席 / 坏值一律 `null`——**不是 0**。「这次没扫全」与「一句话没说」
 * 在页面上是两句话，合成 0 就把「不知道」说成了一件确定的事。
 */
function sideCount(side, prefer) {
  if (side === null || side === undefined) return null
  if (typeof side === 'number') return countOrNull(side)
  if (typeof side !== 'object') return null
  if (typeof side[prefer] === 'number') return countOrNull(side[prefer])
  if (typeof side.count === 'number') return countOrNull(side.count)
  if (typeof side.total === 'number') return countOrNull(side.total)
  if ('total' in side) return null           // 显式的 `total: null`：不知道
  return null
}

/**
 * 一条短语统计 → `{ word, mine, theirs }`；认不出的返回 `null`。
 *
 * `word` 就是**原样发过的那一整句**（侧车只数整句、不切词，见 `vyra_live.py` 的
 * 「反复出现的整句」）：这个名字是为了不拆断页面与长图而沿用的，**它不是词**。
 */
function wordRow(value) {
  if (!value || typeof value !== 'object') return null
  const word = typeof value.word === 'string' ? value.word.trim() : ''
  if (!word) return null
  return {
    word,
    mine: countOrNull(value.mine) ?? 0,
    theirs: countOrNull(value.theirs) ?? 0,
  }
}

/**
 * 双人报告的结论 —— `{ aCount, bCount, commonWords, longestStreak }`。
 *
 * ## 语义（每一条都有「另一种说法更糟」的理由）
 *
 * - `aCount` / `bCount` 是**我 / 对方**在这一年里说了多少条。**系统消息两边都不算**
 *   （与 `stats.js` 规则 4 同一套）：撤回、入群、拍一拍既不是我说的，也不是对方说的。
 *   认不出时是 `null`（「不知道」），**不是 0**。
 * - `commonWords` 是**两边都原样说过至少一次**的整句，按两边合计次数降序。只在我这边出现的
 *   整句不是「共同」——那是「我说过」，放进来会让「你们的共同话题」变成「我的口头禅」。
 *   同一次数按码位升序，所以同一批数据每次画出来顺序一样。
 *   一侧的条数是**已知的 0** 时，共同短语一律为空：一句话都没说的人不可能「和你都说过」。
 *   哪怕上游的数据里写了双方次数（缓存是另一版侧车写的、两段拼的），以条数为准——
 *   那是这一页最靠得住的证据。
 * - `longestStreak` 是**合起来**的最长连续天数（任何一个方向有消息就算那天聊过），
 *   跨年不拆：12-31 与 01-01 是相邻的两天。两侧分别给 `byDay` 时取并集——
 *   「你们俩那阵子天天见面」比「我连发了 5 天、他连发了 3 天」更像用户想问的那件事。
 *
 * 一方的数据整个缺席：那一侧的数是 `null`、共同话题为空（没有两边就谈不上「共同」），
 * 但**另一侧的数照样给**，连续天数按有的那一侧算。两侧都缺席：全 `null`。
 *
 * @param {object|null} a 「我」这一侧：`number | { count } | { total } | { ...byDay }`
 * @param {object|null} b 「对方」那一侧
 * @param {{ words?: Array<object>, byDay?: unknown, limit?: number }} [options]
 * @returns {{
 *   aCount: number|null, bCount: number|null, total: number|null,
 *   commonWords: Array<{word: string, mine: number, theirs: number, total: number}>,
 *   longestStreak: number, streakFrom: string, streakTo: string,
 *   noReply: boolean,
 * }}
 */
export function dualSummary(a, b, options = {}) {
  const aCount = sideCount(a, 'mine')
  const bCount = sideCount(b, 'theirs')
  // 一侧**已知为 0**：没有「共同话题」，也没有「都说过」这回事。
  const oneSided = aCount === 0 || bCount === 0

  // 共同话题：只收两边都是数字（哪怕 0）的词——那一条数据里确实有一方说过。
  const seen = new Map()
  for (const raw of Array.isArray(options?.words) ? options.words : []) {
    const row = wordRow(raw)
    if (!row) continue
    // 同一个词出现两次：次数取大的（缓存里可能是两段拼起来的）。不累加——同一个词
    // 在两次扫描里各出现一次不一定是两条消息。
    const known = seen.get(row.word)
    if (!known || row.mine + row.theirs > known.mine + known.theirs) seen.set(row.word, row)
  }
  const limit = Number.isSafeInteger(options?.limit) && options.limit > 0 ? options.limit : WORD_ROWS
  const commonWords = oneSided
    ? []
    : [...seen.values()]
      .filter((row) => row.mine > 0 && row.theirs > 0)
      .map((row) => ({ word: row.word, mine: row.mine, theirs: row.theirs, total: row.mine + row.theirs }))
      .sort((x, y) => y.total - x.total || compareText(x.word, y.word))
      .slice(0, limit)

  // 连续天数：给的 `byDay` 可能是两侧各一份（数组或对象），也可能只有一份整年的。
  const streakSource = options?.byDay !== undefined
    ? options.byDay
    : Array.isArray(options?.days)
      ? options.days
      : []
  const merged = []
  const both = Array.isArray(streakSource) ? streakSource : [streakSource]
  for (const one of both) {
    if (!one || typeof one !== 'object') continue
    if (Array.isArray(one)) merged.push(...one)
    else if (typeof one === 'object' && !Array.isArray(one)) {
      // `{ '2026-01-01': 3 }` 与 `{ day: '…' }[]` 两种都认。
      if (typeof one.day === 'string') merged.push(one.day)
      else merged.push(...Object.keys(one))
    }
  }
  const streak = streakOf(merged)

  const total = aCount !== null && bCount !== null ? aCount + bCount : null
  return {
    aCount,
    bCount,
    total,
    commonWords,
    longestStreak: streak.days,
    streakFrom: streak.from,
    streakTo: streak.to,
    // 「对方一句话都没说」是一句**结论**，页面可以据此换个语气；不知道时是 `false`。
    noReply: bCount === 0 && aCount !== null && aCount > 0,
  }
}

// ---------------------------------------------------------------------------
// 话题词
// ---------------------------------------------------------------------------

/**
 * 侧车 `topWords` / `commonWords` → 短语云要的那一份：按次数降序、同数按码位升序、
 * 最多 `limit` 条。坏行跳过（没有 `word`、或两边都是 0）。
 *
 * 每一行的 `word` 是**一整句原话**（侧车不切词），这里的「合并同一个」只是防上游把
 * 同一句交了两遍（缓存 / 两段拼接）；它不会把两句不同的话并到一起。
 */
export function wordRows(list, { limit = WORD_ROWS } = {}) {
  const seen = new Map()
  for (const raw of Array.isArray(list) ? list : []) {
    const row = wordRow(raw)
    if (!row) continue
    if (row.mine + row.theirs === 0) continue
    const known = seen.get(row.word)
    if (!known || row.mine + row.theirs > known.mine + known.theirs) seen.set(row.word, row)
  }
  return [...seen.values()]
    .map((row) => ({ ...row, total: row.mine + row.theirs }))
    .sort((x, y) => y.total - x.total || compareText(x.word, y.word))
    .slice(0, limit)
}

/**
 * 词云的字号档（`1`–`5`，样式里各有一档）。按**对数**分档：前几名之间差几十倍，
 * 线性分档会让第一名满格、其余全部最小。
 */
export function wordScale(row, all) {
  const list = Array.isArray(all) ? all : []
  const best = list.reduce((top, one) => Math.max(top, Number(one?.total) || 0), 0)
  const value = Number(row?.total) || 0
  if (best <= 0 || value <= 0) return 1
  const ratio = Math.log1p(value) / Math.log1p(best)
  return Math.max(1, Math.min(5, Math.ceil(ratio * 5)))
}

/** 一个词在「我 / 对方」之间的比例 → 给词云上色用的 `{ mineRatio, tone }`。 */
export function wordTone(row) {
  const mine = Number(row?.mine) || 0
  const theirs = Number(row?.theirs) || 0
  const all = mine + theirs
  if (all <= 0) return { mineRatio: 0, tone: 'none' }
  const mineRatio = mine / all
  // 三档：偏我 / 差不多 / 偏对方。词云一眼看出「这个词是谁的」。
  if (mineRatio >= 0.65) return { mineRatio, tone: 'mine' }
  if (mineRatio <= 0.35) return { mineRatio, tone: 'theirs' }
  return { mineRatio, tone: 'shared' }
}

// ---------------------------------------------------------------------------
// 文案与判定
// ---------------------------------------------------------------------------

/**
 * 「这一年一共多少条」那一句。`total` 是 `null`（这次没扫全）时**不许**报一个数。
 */
export function yearNote(view) {
  const year = view?.year
  const label = Number.isInteger(year) ? `${year} 年` : '这一年'
  if (view?.total === null || view?.total === undefined) {
    const rows = countOrNull(view?.scanned?.rows) ?? 0
    return rows > 0
      ? `${label}扫到了 ${rows} 条，但没扫全，所以不给总数。`
      : `${label}没扫全，所以不给总数。`
  }
  if (view.total === 0) return `${label}一条消息都没有。`
  return `${label}一共 ${view.total} 条消息。`
}

/** 「我 / 对方 / 系统」那一行。系统消息单独说，因为它既不算我、也不算对方。 */
export function splitLine(view) {
  const mine = countOrNull(view?.mine) ?? 0
  const theirs = countOrNull(view?.theirs) ?? 0
  const system = countOrNull(view?.system) ?? 0
  if (view?.total === null && mine + theirs + system === 0) return ''
  const tail = system > 0 ? `，另有 ${system} 条系统消息` : ''
  return `我发了 ${mine} 条，对方 ${theirs} 条${tail}。`
}

/**
 * 双人报告那一句「谁说得更多」。两侧有一个不知道时**不比**——比出来的结论是空的。
 * 都没说（两边 0）时是另一句：那不是「你输了」，是「你们这一年没聊」。
 */
export function dualLine(summary) {
  const heading = (summary?.bCount !== null && summary?.bCount !== undefined && summary?.bCount === 0)
    && (summary?.aCount ?? 0) > 0
  if (heading) return { tone: 'one-sided', text: '这一年对方一条都没回。' }
  const a = summary?.aCount
  const b = summary?.bCount
  if (typeof a !== 'number' || typeof b !== 'number') {
    return { tone: 'unknown', text: '有一侧的条数没算出来，所以不比谁多谁少。' }
  }
  if (a === 0 && b === 0) return { tone: 'empty', text: '这一年你们没有互发消息。' }
  if (a === b) return { tone: 'even', text: `你们各说了 ${a} 条，正好一样多。` }
  const more = a > b
  const big = more ? a : b
  const small = more ? b : a
  const percent = small === 0 ? null : Math.round((big / small) * 10) / 10
  return {
    tone: more ? 'mine' : 'theirs',
    text: more
      ? `你说了 ${a} 条，对方 ${b} 条${percent === null ? '' : `，多了 ${percent} 倍`}。`
      : `对方说了 ${b} 条，你 ${a} 条${percent === null ? '' : `，多了 ${percent} 倍`}。`,
  }
}

/** 「连续聊了 N 天」那一句；0 天时是**另一句**（不是「连续 0 天」，那读起来像出错了）。 */
export function streakText(streak) {
  const value = streak && typeof streak === 'object' ? streak : { days: Number(streak) || 0 }
  const days = countOrNull(value.days) ?? 0
  if (days <= 0) return ''
  const from = typeof value.from === 'string' ? value.from : ''
  const to = typeof value.to === 'string' ? value.to : ''
  if (days === 1) return from ? `只有 ${from} 这一天说过话。` : '只有一天说过话。'
  if (from && to) return `最长连续 ${days} 天有消息（${from} 至 ${to}）。`
  return `最长连续 ${days} 天有消息。`
}

/** 「这次没扫全」那一句：**只在真的不完整时说**（与 `analytics.js` 的 `completeness` 同一条）。 */
export function incompleteNote(view) {
  const reasons = []
  const failed = countOrNull(view?.scanned?.tables_failed) ?? 0
  if (failed > 0) reasons.push(`有 ${failed} 张会话表读不了`)
  const capped = Array.isArray(view?.truncatedTalkers) ? view.truncatedTalkers.length : 0
  if (capped > 0) reasons.push(`有 ${capped} 个会话消息太多、只扫了最近的一部分`)
  const exact = view?.totalExact === true && typeof view?.total === 'number'
  if (reasons.length === 0 && !exact) return '这次扫描的结果不完整，下面这些数字只是「能读到的那部分」。'
  if (reasons.length === 0) return ''
  return `${reasons.join('，')}，所以这些数字只是「能读到的那部分」。`
}

/**
 * 页脚那行小字：这一年有多少天有消息、最长连续多少天。
 * 词云/连续记录都画出来的页面上，这一行是「对账」用的。
 */
export function coverageText(view) {
  const days = Array.isArray(view?.byDay) ? view.byDay.length : (view?.byDay && typeof view.byDay === 'object' ? Object.keys(view.byDay).length : 0)
  if (days === 0) return ''
  return `这一年有 ${days} 天聊过。`
}

/**
 * 年份选择器的候选：把**已知年份**与**当前年**合起来，从大到小。
 *
 * 为什么要把「今年」补进来：用户在 2026 年 1 月打开这一页时，缓存里可能只有 2025
 * （去年的报告），而他想看的是今年——一个没有今年的选择器逼他等一次全库扫描。
 * 今年还没有消息时选它，报告会说「2026 年一条消息都没有」，那是一句真话。
 */
export function yearOptions(list, { now } = {}) {
  const rows = new Map()
  for (const row of Array.isArray(list) ? list : []) {
    const year = Number(row?.year)
    if (!Number.isInteger(year)) continue
    rows.set(year, { year, count: countOrNull(row?.count) })
  }
  const thisYear = currentYear(now ?? Date.now())
  if (!rows.has(thisYear)) rows.set(thisYear, { year: thisYear, count: null })
  return [...rows.values()].sort((a, b) => b.year - a.year)
}

/**
 * 页面此刻该显示哪一种「底子」。
 *
 * 与朋友圈页 / 资源页 / 分析页同一条纪律：**失败先判**，再判有没有账号，最后才判
 * 「还没选 / 正在算 / 算好了」。反过来（先判账号）会让一个真实的失败（侧车超时、
 * 库打不开）永远看不到。
 *
 * @param {{ status?: string, error?: unknown, account?: string|null }} state
 * @returns {'no-account'|'env'|'error'|'welcome'|'loading'|'ready'}
 */
export function pageStage(state) {
  if (state?.status === 'error') {
    const failure = describeFailure(state.error)
    return failure.env ? 'env' : 'error'
  }
  if (!state?.account) return 'no-account'
  if (state?.status === 'ready') return 'ready'
  if (state?.status === 'loading') return 'loading'
  return 'welcome'
}

/**
 * 「导出长图」的几种结局 → 一句给用户的话。
 *
 * 导出要落盘（`~/Documents/微信 Live/`，最终位置由 Task 14 定，见 `paths.js` 的
 * `liveExportRoot()`），而落盘失败的原因用户能自己处理（盘满、没权限）——所以这句话
 * 必须带上**路径**与**下一步**，不能只说「导出失败」。
 *
 * @param {{ path?: string, error?: unknown }|null} outcome
 */
export function exportText(outcome) {
  if (!outcome) return ''
  if (outcome.error) {
    const failure = describeFailure(outcome.error)
    const path = typeof outcome.path === 'string' && outcome.path ? `（目标：${outcome.path}）` : ''
    return `没导出成${path}：${failure.detail || failure.title}。${failure.hint}`
  }
  const path = typeof outcome.path === 'string' && outcome.path ? outcome.path : ''
  return path ? `已导出到 ${path}` : '已导出。'
}

/** 每年的「月份」标签（报告页的月份条）。 */
export const MONTH_LABELS = ['1 月', '2 月', '3 月', '4 月', '5 月', '6 月', '7 月', '8 月', '9 月', '10 月', '11 月', '12 月']

/** 一年 12 个月各有几天（闰年的 2 月 29 天）。热力图要按**真实日历**排，不按 31 格凑。 */
export function DAYS_IN_MONTH(year) {
  const leap = Number.isInteger(year) && (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
}

/**
 * 把一年的 `byDay` 铺成**热力图的格子**：`{ month, day, key, count }`，只列有消息的天。
 *
 * 不铺满全年（12 × 31 = 372 格）：热力图要回答的是「这一年哪几天聊过」，空白格是
 * 视觉噪音；缺的那天补 0 只在**连续天数**与**趋势**这一类「必须连续」的图上才需要。
 */
export function heatmapCells(byDay) {
  const entries = Array.isArray(byDay)
    ? byDay.map((row) => [row?.day, row?.count])
    : (byDay && typeof byDay === 'object' ? Object.entries(byDay) : [])
  const cells = []
  for (const [day, count] of entries) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
    const value = countOrNull(count)
    if (value === null || value <= 0) continue
    cells.push({ key: day, month: Number(day.slice(5, 7)), day: Number(day.slice(8, 10)), count: value })
  }
  cells.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return cells
}

/**
 * 热力图里每一格的**强度档**（0–4，样式里各一档颜色）。按「最多那天」分档，用对数:
 * 一天 200 条、其余几天 5 条时，线性分档会把那五天全画成最浅的一档——看不出「每天都聊」。
 */
export function heatLevel(count, max) {
  const value = Number(count) || 0
  const top = Number(max) || 0
  if (value <= 0) return 0
  if (top <= 0) return 1
  const ratio = Math.log1p(value) / Math.log1p(top)
  return Math.max(1, Math.min(4, Math.ceil(ratio * 4)))
}

/** 一年里最多的一天：热力图与「最多的一天」那一句共用。 */
export function busiestDay(byDay) {
  const cells = heatmapCells(byDay)
  let best = null
  for (const cell of cells) if (!best || cell.count > best.count) best = cell
  return best
}

/** 侧车给的那一年的月份条：`[{ month, count }]`（12 个，缺的月份是 0——那**真的**是 0）。 */
export function monthCounts(view) {
  const out = Array.from({ length: 12 }, (_, index) => ({ month: index + 1, count: 0 }))
  const known = new Set()
  for (const cell of heatmapCells(view?.byDay)) {
    out[cell.month - 1].count += cell.count
    known.add(cell.month)
  }
  // 只在**知道这一年完整**时才能说「这个月没有消息」；不完整时那 0 是「这一批里没有」。
  return out.map((row) => ({ ...row, known: known.has(row.month) || view?.totalExact === true }))
}
