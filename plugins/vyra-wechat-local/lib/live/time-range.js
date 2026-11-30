// 资源浏览页的**时间范围**：一个 preset + 「现在」→ 一段闭区间的 unix 秒。
//
// 纯模块：不读文件、不调侧车、不读进程时区（与 `stats.js` 同一条纪律）。
//
// 为什么要这一段单独出来：
//   1. 侧车 `live_media_index` 收的是 `since` / `until` **Unix 秒**，而且是**闭区间**
//      （`vendor/wechat/vyra_live.py` 的 `_media_rows`：`create_time >= since` 且 `<= until`）。
//      页面里每处自己拼一遍「今天 0 点」，就会出现两套「今天」。
//   2. 日界必须按 **Asia/Shanghai** 算，不是进程时区：东八区没有夏令时，但也绝不能
//      依赖宿主机 `TZ`——CI 是 UTC，用户本机可能是任意时区，同一份代码不能给出两种「今天」。
//   3. 范围是**闭区间**，这是刻意的选择，见 `resolveRange` 的说明。
//
// ## 闭区间，两端都含
//
//   - `start` = 第一天 00:00:00（上海）那一秒；
//   - `end`   = **最后一天 23:59:59** 那一秒（不是次日 00:00:00）。
//
// 三个理由：
//   - 侧车 SQL 就是 `>= since and <= until`，交一个「次日 0 点」当上界会**多带进**次日
//     0 点整的那一条（它有可能会存在），页面于是把昨天的图算进今天；
//   - 微信的 `create_time` 只到秒，所以「一天」就是 `[00:00:00, 23:59:59]` 这 86400 个
//     整数秒，没有任何一秒落在两个范围之间、也没有任何一秒落空；
//   - 页面要把这段区间原样显示出来（「今天 0:00 – 23:59」），闭区间是用户唯一能对上的说法。
import { TIME_ZONE } from './stats.js'

/** 认识的 preset。顺序就是界面上的顺序。 */
export const RANGE_PRESETS = ['all', 'today', '7d', '30d', 'custom']

/** 默认 preset（brief 钉死的）。 */
export const DEFAULT_PRESET = 'today'

/** 每个 preset 覆盖几个自然日（`custom` 由日期自己决定，`all` 不设下界，留 `null`）。 */
export const PRESET_DAYS = { all: null, today: 1, '7d': 7, '30d': 30, custom: null }

/** 界面上那一排按钮的字（页面与测试共用这一份，别两处各写一遍）。 */
export const PRESET_LABELS = {
  all: '全部',
  today: '今天',
  '7d': '近 7 天',
  '30d': '近 30 天',
  custom: '自定义',
}

const MS_PER_DAY = 86_400_000

/**
 * Asia/Shanghai 的固定偏移（**亚毫秒**）。东八区自 1991 年起没有夏令时；
 * 取一次而不是硬编码 `8 * 3600`：将来若有人把 `TIME_ZONE` 换掉，这里跟着变，
 * 而不是悄悄按 +8 算一个别的时区的日界。
 */
function offsetMs() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    timeZoneName: 'longOffset',
  }).formatToParts(new Date(0))
  const text = parts.find((part) => part.type === 'timeZoneName')?.value ?? ''
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(text)
  if (!match) {
    // 理论上到不了（`longOffset` 对整点偏移永远给这个形状）。真到了就按东八区算：
    // 这是本插件**唯一**的时区（`stats.js` 的 `TIME_ZONE`），不是「猜一个」。
    return 8 * 3_600_000
  }
  const sign = match[1] === '-' ? -1 : 1
  return sign * ((Number(match[2]) * 60 + Number(match[3])) * 60_000)
}

const TZ_OFFSET_MS = offsetMs()

/**
 * 报错里把任意值描成一句短的。**不能**用 `JSON.stringify(v) ?? String(v)`：
 * `JSON.stringify(NaN)` 是字符串 `"null"`，会把「传了 NaN」说成「传了 null」。
 */
function describe(value) {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  if (value instanceof Date) return `Date(${Number.isNaN(value.getTime()) ? 'Invalid' : value.toISOString()})`
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** 请求方的问题（preset 不认识、自定义范围不合法）：`envelopeFromError` 会得到 `bad_args`。 */
function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

/**
 * 某一瞬间在 Asia/Shanghai 的日历日 `{ year, month, day }`（月/日都是 1 起）。
 *
 * 走 `Intl.DateTimeFormat` 的**显式** `timeZone`，不用 `getFullYear()` 那套本地时区读数：
 * 同一毫秒在 `TZ=UTC` 与 `TZ=America/New_York` 的机器上必须落在同一天。
 */
function shanghaiDay(ms) {
  if (!Number.isFinite(ms)) throw badArgs(`时间不是有限的毫秒值：${describe(ms)}`, 'now 用 new Date() 或 Date.now()。')
  const map = Object.create(null)
  for (const part of DAY_FORMATTER.formatToParts(new Date(ms))) map[part.type] = part.value
  return { year: Number(map.year), month: Number(map.month), day: Number(map.day) }
}

// `en-CA` 的 `YYYY-MM-DD` 只用来排顺序；这里仍然按 parts 逐段取，不解析整串。
const DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** `'YYYY-MM-DD'`，供比较与展示。 */
export function dayString({ year, month, day }) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * 一个上海日历日的 00:00:00 **那一秒**（unix 秒）。
 *
 * 走 `Date.UTC` 再减固定偏移，**不用** `setHours(0,0,0,0)`：后者按进程时区取整，
 * 在 UTC 的 CI 上会把「今天」算成上海前一天 08:00。
 */
function dayStartSeconds(day) {
  const utcMs = Date.UTC(day.year, day.month - 1, day.day, 0, 0, 0, 0)
  return (utcMs - TZ_OFFSET_MS) / 1000
}

/** 在纯日历上前后挪 `days` 天（跨月、跨年、闰年都由 `Date.UTC` 负责）。 */
function shiftDay(day, days) {
  const utc = Date.UTC(day.year, day.month - 1, day.day) + days * MS_PER_DAY
  const date = new Date(utc)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

/**
 * 「现在」→ 毫秒。认 `Date` / 毫秒 / 秒（秒的小数量级靠 `1e11` 分界：`1e11` 毫秒是 1973 年，
 * `1e11` 秒是公元 5138 年，两者之间没有任何真实时间戳会落进去）。
 */
function nowMs(now) {
  if (now === undefined || now === null) return Date.now()
  if (now instanceof Date) {
    const ms = now.getTime()
    if (!Number.isFinite(ms)) throw badArgs(`now 不是合法日期：${describe(now)}`, 'now 用 new Date()。')
    return ms
  }
  if (typeof now === 'number' && Number.isFinite(now)) {
    return Math.abs(now) >= 1e11 ? now : now * 1000
  }
  throw badArgs(
    `now 认不出：${describe(now)}`,
    'now 传 new Date() 或 unix 秒；不传就用此刻。',
  )
}

/**
 * `'YYYY-MM-DD'` → 上海日历日。认不出的写法一律抛（不静默当作今天）。
 *
 * 允许「日期 + 可选的 `THH:MM[:SS]`」：`<input type="date">` 给的是纯日期，
 * 但调用方也可能带着时间传进来，那种情况下**只取日期**——范围的边界永远是日界。
 */
export function parseDay(value, name = 'date') {
  if (typeof value !== 'string') {
    throw badArgs(`${name} 必须是 'YYYY-MM-DD'：收到 ${describe(value)}`, '用日期选择框选一天。')
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(value.trim())
  if (!match) {
    throw badArgs(`${name} 必须是 'YYYY-MM-DD'：收到 ${JSON.stringify(value)}`, '用日期选择框选一天。')
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  // 回读一次：2026-02-30 这种「格式对、日子不存在」的输入会被 `Date.UTC` 推进三月，必须拒掉。
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() + 1 !== month
    || check.getUTCDate() !== day
  ) {
    throw badArgs(`${name} 不是真实存在的一天：${JSON.stringify(value)}`, '用日期选择框选一天。')
  }
  return { year, month, day }
}

/**
 * 自定义范围的**上限**（自然日，含两端）。全项目只有这一个数（终审 C6）。
 *
 * 为什么要有：自定义范围一路算到 Host 的 `analytics.refresh` / `reports.*`，那几条 op 会真的
 * 去扫一遍 `live_reports` 的**全部**会话表（侧车那边是一张一张 `SELECT`，不是抽样）。2015 → 2025
 * 就是十一年、几十万行，同步跑完之前页面只有一句「正在分析…」，没有进度、也没法取消。
 * 没有任何真实需求要在一屏里看十一年；超过这个数就**当场说清为什么不行**，比让用户等十分钟好。
 *
 * 400 天够「一整年 + 跨年初」这种最长的人工范围；足迹页原来自己写死过 `400`，现在从这一条取。
 */
export const MAX_RANGE_DAYS = 400

/**
 * 自定义范围的耗时提醒：超过这个天数，页面在**按下「查看」之前**就告诉用户这次会扫很久。
 */
export const SLOW_RANGE_DAYS = 92

/**
 * 自定义的两端 → 弯成范围的**下界**（`customStart` 省略时用）与终点的检查。
 *
 * 只给终点时不存在「跨多长」的问题；这里要判的只有「起点不晚于终点」与「不超 `MAX_RANGE_DAYS`」，
 * 两条都抛 `bad_args`（带一句能照做的话）。`end` 为空串时等于「到终点为止」，不判长度——
 * 起点缺省是今天，那种情况本来就晚于任何终点。
 *
 * @param {{ startDay: { year: number, month: number, day: number }, endDay: { year: number, month: number, day: number } }} days
 */
export function checkRangeLength(days) {
  const between = Math.round(
    (Date.UTC(days.endDay.year, days.endDay.month - 1, days.endDay.day)
      - Date.UTC(days.startDay.year, days.startDay.month - 1, days.startDay.day)) / 86_400_000,
  ) + 1
  if (between > MAX_RANGE_DAYS) {
    throw badArgs(
      `这段时间有 ${between} 天，超过了 ${MAX_RANGE_DAYS} 天的上限`,
      `自定义范围最多 ${MAX_RANGE_DAYS} 天：它会去扫这期间**每一张**会话表，再长就等不完了。`
        + '分成几段看，或者用「近 7 天 / 近 30 天」看最近这段。',
    )
  }
  return between
}

/**
 * preset + 现在 → `{ start, end, preset, days, startDay, endDay }`（**闭区间**，unix 秒）。
 *
 * - `today`：今天 00:00:00 – 今天 23:59:59；
 * - `7d` / `30d`：**含今天**的 7 / 30 个自然日（今天往前数 6 / 29 天）；
 * - `custom`：`customStart` 当天 00:00:00 – `customEnd` 当天 23:59:59，两端都可省：
 *   只给 `customStart` = 从那一天到**今天**（它晚于今天就退化成那一天本身——不把开始挪到后面去）；
 *   只给 `customEnd` = 就是那一天（**不猜**用户想要多长的跨度）；两个都不给直接抛。
 *
 * 自定义范围**起点晚于终点直接抛 `bad_args`**：反着传多半是把两个框填反了，
 * 静默交换会给出一个用户没要求的范围——比报错糟得多。
 *
 * @param {'today'|'7d'|'30d'|'custom'} preset
 * @param {{ now?: Date|number, customStart?: string|Date, customEnd?: string|Date }} [options]
 * @returns {{ start: number, end: number, preset: string, days: number,
 *   startDay: string, endDay: string }}
 */
export function resolveRange(preset, { now, customStart, customEnd } = {}) {
  const chosen = preset === undefined || preset === null || preset === '' ? DEFAULT_PRESET : preset
  if (!RANGE_PRESETS.includes(chosen)) {
    throw badArgs(
      `时间范围只能是 ${RANGE_PRESETS.join(' / ')}：收到 ${describe(preset)}`,
      '从「今天 / 近 7 天 / 近 30 天 / 自定义」里选一个。',
    )
  }
  const today = shanghaiDay(nowMs(now))

  /**
   * 「全部」：**不设下界**，上界到今天的最后一秒。
   *
   * 朋友圈页默认用它（用户第 4 条「也没有读取到朋友圈的内容」）。实测：这个号的朋友圈
   * 最新一条是 11 月 5 日，默认「今天」就是 **0 条**——用户看到一片空白，以为读不到。
   * WeFlow 的朋友圈页默认就是「全部」（截图里是 2018-02-16 ~ 2026-11-05、225 条）。
   *
   * `start` 给 0 表示「从最早一条起」：侧车那边 `since` 只在 > 0 时才带，
   * 所以 0 正好等于「不加这个条件」。
   */
  if (chosen === 'all') {
    return {
      start: 0,
      end: dayStartSeconds(today) + 86_400 - 1,
      preset: 'all',
      days: 0,
      startDay: '',
      endDay: dayString(today),
    }
  }

  if (chosen === 'custom') {
    const hasStart = customStart !== undefined && customStart !== null && customStart !== ''
    const hasEnd = customEnd !== undefined && customEnd !== null && customEnd !== ''
    if (!hasStart && !hasEnd) {
      throw badArgs(
        '自定义范围需要至少给一个日期',
        '选「自定义」时填开始或结束日期；两个都不填就用「今天」。',
      )
    }
    const first = hasStart ? parseDay(customStart, 'customStart') : parseDay(customEnd, 'customEnd')
    const last = hasEnd ? parseDay(customEnd, 'customEnd') : parseDay(customStart, 'customStart')
    const start = dayStartSeconds(first)
    const end = dayStartSeconds(last) + 86_400 - 1
    if (start > end) {
      throw badArgs(
        `自定义范围的开始（${dayString(first)}）晚于结束（${dayString(last)}）`,
        '把两个日期对调，或者把开始改到结束之前。',
      )
    }
    // 上限（终审 C6）：只在**两端都给了**时判——只给起点就是「从那天到今天」，给的就是
    // 「到终点」，那两种都只扫到一段的末尾；而两端都给才可能出现「2015 → 2025」。
    if (hasStart && hasEnd) checkRangeLength({ startDay: first, endDay: last })
    return {
      start,
      end,
      preset: 'custom',
      days: Math.round((dayStartSeconds(last) - dayStartSeconds(first)) / 86_400) + 1,
      startDay: dayString(first),
      endDay: dayString(last),
    }
  }

  const span = PRESET_DAYS[chosen]
  const first = shiftDay(today, -(span - 1))
  return {
    start: dayStartSeconds(first),
    end: dayStartSeconds(today) + 86_400 - 1,
    preset: chosen,
    days: span,
    startDay: dayString(first),
    endDay: dayString(today),
  }
}

/**
 * 一句给人看的范围说明（页面上那行小字）。
 *
 * 同一天：`今天 · 11月28日 0:00 – 23:59`；跨天：`近 7 天 · 11月22日 – 11月28日`。
 * 跨年时两端都带年，免得「12月30日 – 1月2日」看起来像过去的一年。
 *
 * **没有 preset 名字时，连那个 ` · ` 一起省掉**：`lib/live/scope-prompt.js` 的 `rangeOf()`
 * 故意不传 `preset`（那句话是给模型读的，时间控件上的档位名对它没有信息量），于是这里给出
 * `11月28日 0:00 – 23:59`，而不是一个孤零零的 ` · 11月28日…`。时间控件那边照旧带名字。
 */
export function rangeLabel(range) {
  if (!range || typeof range !== 'object') return ''
  const name = PRESET_LABELS[range.preset] ?? ''
  const prefix = name ? `${name} · ` : ''
  const sameDay = range.startDay === range.endDay
  const format = (day) => {
    const [year, month, date] = String(day).split('-')
    const crossYear = String(range.startDay).slice(0, 4) !== String(range.endDay).slice(0, 4)
    return crossYear ? `${year}年${Number(month)}月${Number(date)}日` : `${Number(month)}月${Number(date)}日`
  }
  if (sameDay) return `${prefix}${format(range.startDay)} 0:00 – 23:59`
  return `${prefix}${format(range.startDay)} – ${format(range.endDay)}`
}
