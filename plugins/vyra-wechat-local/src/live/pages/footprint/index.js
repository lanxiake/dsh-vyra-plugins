// 我的足迹页（`footprint`）：**这段时间我自己说了什么、说在哪、被 @ 了几次**，
// 以及一张按天着色的**日历热力图**（对齐 WeFlow `MyFootprintPage` 的那一屏）。
//
// ## 结构（对齐 WeFlow）
//
//   FootprintPage
//   ├── AccountBar         看的是哪个微信（共用件）
//   ├── 工具条             时间范围（共用件 `TimeRangePicker`）+ 刷新 + 导出 CSV / JSON
//   ├── KPI 四张卡片       有消息的天数 / 一共发了多少 / 最多的一天 / 被 @ 的次数
//   │                      （点「被 @ 的次数」筛到「有 @ 的那几天」）
//   ├── 一句总数            `totalNote()`：一共 N 条 / 这次扫到了 N 条但没扫全
//   ├── 日历热力图         月 × 格；点某天 → 当天与谁聊了什么（`DayPeek`）
//   ├── 每天几条           柱子（连续自然日，缺的那天是真的 0）
//   ├── 都在哪说 + 点了几次人
//   ├── 完整性              只在真的不完整时画（`completeness.note` / `textNote`）
//   └── 空态 / 失败          微信没运行、没有账号、真没有、真出错——各有各的话
//
// ## 不能踩的线
//
// 1. **时间范围只有一份控件**：`TimeRangePicker` 是 Task 9 建的那一个，资源页、朋友圈页、
//    分析页都用它。这里**再拼一个**排布不同的范围条，就是第二个范围控件——两份的默认档、
//    日界、自定义校验迟早各走各的。
// 2. **`total: null` 不许说成 0**：那句话由 `lib/live/footprint.js` 的 `totalNote()` 给，
//    它不会在 `null` 时报数字；空态由 `emptyNote()` 给，不完整时绝不说「你一个字都没发」。
// 3. **失败先判**：「微信没运行」「侧车超时」「参数不对」都是失败块，不是空足迹。
// 4. **正文清洗与 @ 高亮用同一份**（`normalizeContent` + `splitMentions`）：两处各洗一遍
//    就会出现「列表说这条 @ 了人、正文里一个黄块都没有」。
// 5. **时间这一侧只认 Host 算好的秒**：范围由 `time-range.js` 给，按天分组由
//    `footprint-data.js` 补好；页面**不**做 `new Date(y, m, d)` 那种日算术
//    （日历的格子按 `'YYYY-MM-DD'` 字符串切，与 `heatmap.js` 同一条）。
// 6. **「当天与谁聊了什么」只能说我们真有的**：侧车只给「我发的」按天总数与按会话总数，
//    没有「哪一天在哪家说了几句」，也没有单条正文。所以那一天点开是：全站那天几条、
//    哪几家当天有动静（用 `live_stats` 的每日曲线反推，按会话条数排）、那天 @ 了几次——
//    **不编造正文**，并明说为什么看不到。
import { h, useCallback, useEffect, useState } from '../../react.js'
import { MAX_RANGE_DAYS, PRESET_LABELS, resolveRange } from '../../../../lib/live/time-range.js'
import {
  EMPTY_TEXT,
  dayNote,
  emptyNote,
  normalizeContent,
  rangeLine,
  splitMentions,
  totalNote,
} from '../../../../lib/live/footprint.js'
import { heatLevel } from '../../../../lib/live/reports.js'
import * as api from '../../api.js'
import { EmptyState, FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { goTo } from '../../navigate.js'
import { useAccount } from '../../components/account-bar.js'
import { Avatar } from '../../components/conversation-rows.js'
import { TimeRangePicker } from '../../components/resources-grid.js'
import { BarChart } from '../../components/charts.js'

/** 自定义日期的本地状态（与资源页 / 朋友圈页 / 分析页同一个形状：点「查看」才生效）。 */
const INITIAL_CUSTOM = { start: '', end: '', error: null }

/** 一页的四档：`idle`（还没选范围）/ `loading` / `ready` / `error`。 */
const INITIAL_STATE = { status: 'idle', view: null, error: null, busy: false }

/**
 * 「每天几条」最多画多少天。
 *
 * 与 `footprint-data.js` 的 `FOOTPRINT_MAX_DAYS`、以及 `time-range.js` 的 `MAX_RANGE_DAYS`
 * **是同一档**（终审 C6：原来这一页写死 400、别的页不设上限，同一个自定义范围在三页上
 * 三种说法）。从这里取，别处再写一个数就又分家了。
 */
const DAILY_MAX = MAX_RANGE_DAYS

/** 月份的中文名（与 `reports.js` 的 `MONTH_LABELS` 同一个写法；这里只要 12 个短名）。 */
const MONTH_SHORT = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']

/** 一月有几天（只看月份；2 月按 29 给，闰年多出来那一格的标题会写「这一天不在日历上」）。 */
const DAYS_OF_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/**
 * 一页的档位：**失败先判**（`no-account` → `error` → `env`），再是 loading / ready / idle。
 *
 * 与 `analytics.js` 的 `pageStage()` 同一个形状，但这里只有四档（这一页没有缓存、
 * 也没有排除），所以写在这里而不是去改分析页那份。**判定只看 `code`/`stage`**：
 * `env_not_ready` 或 `stage: 'env'` 算「环境」，其余都交给失败块自己说。
 *
 * @param {{ account: string|null, status: string, error: unknown }} input
 * @returns {'no-account'|'error'|'env'|'loading'|'ready'|'idle'}
 */
export function footprintStage({ account, status, error } = {}) {
  if (!account) return 'no-account'
  if (status === 'error') {
    const code = error?.code
    const stage = error?.stage
    return code === 'env_not_ready' || stage === 'env' ? 'env' : 'error'
  }
  if (status === 'loading') return 'loading'
  if (status === 'ready') return 'ready'
  return 'idle'
}

/**
 * 会话一行的显示名：侧车已经给了显示名，但「名字就是 wxid」那种情况要回落成「未命名」
 * （与头像件 `displayName` 同一条，别在这儿另写一份判断）。
 */
const talkerLabel = (row) => (row?.name && row.name !== row.talker ? row.name : (row?.name ? '未命名' : row?.talker ?? ''))

/**
 * 一天在热力图上的规格里带的日子：`'YYYY-MM-DD'` → `'2026-11-28'` 这种短写法。
 * 只做字符串切片（不构造 `Date`）：日界由 Host 算好，页面只负责显示。
 */
const shortDay = (day) => (typeof day === 'string' && day.length >= 10 ? `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日` : String(day ?? ''))

/**
 * 一行正文的高亮片段：`splitMentions` 切好，`isMention` 的那几段加深色。
 *
 * 片段拼回去与原文逐字相同（见 `footprint.js` 的切片契约），所以高亮永远与用户看到的那句话一致。
 * 空正文用 `[空消息]` 占位——那条不带高亮（它没有内容，也就没有 @）。
 */
export function MentionLine({ text, className }) {
  const parts = splitMentions(normalizeContent(text))
  return h('span', { className: className ?? 'wl-foot-text' },
    parts.map((part, index) => (part.isMention
      ? h('strong', { key: index, className: 'wl-foot-mention' }, part.text)
      : h('span', { key: index }, part.text))))
}

// 一行 `{ day, count }` 的条数：**只认非负整数**，读不出来就是 0（不是 `NaN`）。
// 用行注释而不是 /** */：块注释紧贴一个非导出的 `function` 会把它静默求值成一整个调用
// （本仓库踩过两次，冒烟的源码门禁会抓——这里就被抓了一次）。
function dayCount(row) {
  return Number.isSafeInteger(row?.count) && row.count >= 0 ? row.count : 0
}

// 按天求和（坏行算 0）。
function sumCounts(rows) {
  return (Array.isArray(rows) ? rows : []).reduce((sum, row) => sum + dayCount(row), 0)
}

/**
 * `dayNote()` 要的 `byTalker` 是 `[{ label }]`（它只读 `label`），而门面给的是
 * `[{ talker, name, count }]`。**这一层是唯一的转换点**：直接把手上的行递进去，
 * 那一句就永远只剩「最多的一天是 X：N 条」，少了「在谁那儿」。
 */
export function topTalkersOf(view) {
  return (Array.isArray(view?.byTalker) ? view.byTalker : [])
    .filter((row) => row && typeof row === 'object')
    .slice(0, 3)
    .map((row) => ({ label: talkerLabel(row) }))
}

/**
 * 四张 KPI 卡片（对齐 WeFlow 的 `kpi-grid`）：有消息的天数 / 一共发了多少 / 最多的一天 / 被 @ 几次。
 *
 * **数字的来源只有两处**：`byDay`（`footprint-data.js` 补成连续自然日的那一份）与 `mentions`
 * / `atAll`。`total: null`（这次没扫全）时第二张画「—」，不说 0。
 *
 * 前三张是 `div`，第四张是**真的按钮**：点它把日历筛到「有 @ 的那几天」。
 */
export function KpiGrid({ view, mentionsOnly, onToggleMentions }) {
  const rows = Array.isArray(view?.byDay) ? view.byDay : []
  const activeDays = rows.filter((row) => dayCount(row) > 0).length
  const peak = rows.reduce((best, row) => (dayCount(row) > dayCount(best) ? row : best), { day: '', count: 0 })
  const mentionTotal = sumCounts(view?.mentions)
  const total = typeof view?.total === 'number' && view?.totalExact === true ? view.total : null
  const cards = [
    { id: 'days', label: '说话的天数', value: activeDays, note: rows.length > 0 ? `这段时间一共 ${rows.length} 天` : '这段时间没有可数的日子' },
    {
      id: 'total',
      label: '我发的消息',
      value: total,
      note: total === null ? '这次没扫全，不给总数' : (total === 0 ? '这段时间你一条也没发。' : '按天分布见下面'),
    },
    {
      id: 'peak',
      label: '最多的一天',
      value: peak.day ? dayCount(peak) : 0,
      note: peak.day ? shortDay(peak.day) : '还没有最多的一天',
    },
    { id: 'mentions', label: '在群里 @ 人', value: mentionTotal, note: mentionsOnly ? '正在只看有 @ 的那几天' : '点一下只看那几天' },
  ]
  return h('section', { className: 'wl-foot-kpis', role: 'group', 'aria-label': '足迹概览' },
    cards.map((card) => (card.id === 'mentions'
      ? h('button', {
        key: card.id,
        type: 'button',
        className: 'wl-foot-kpi',
        'data-kpi': card.id,
        'data-on': mentionsOnly ? 'true' : 'false',
        'aria-pressed': mentionsOnly ? 'true' : 'false',
        onClick: () => onToggleMentions?.(),
      },
        h('span', { className: 'wl-foot-kpi-label' }, card.label),
        h('strong', { className: 'wl-foot-kpi-value' }, String(card.value ?? 0)),
        h('span', { className: 'wl-foot-kpi-note' }, card.note))
      : h('div', { key: card.id, className: 'wl-foot-kpi', 'data-kpi': card.id },
        h('span', { className: 'wl-foot-kpi-label' }, card.label),
        h('strong', { className: 'wl-foot-kpi-value', 'data-unknown': card.value === null ? 'true' : undefined },
          card.value === null ? '—' : String(card.value)),
        h('span', { className: 'wl-foot-kpi-note' }, card.note)))))
}

/**
 * 日历热力图：**月一行、日一格**，颜色深浅 = 那天发了几条（CSS 画，不引库）。
 *
 * 为什么按**月**分行而不是一整年的连续格子：这一页的默认范围是「今天 / 近 7 天 / 近 30 天」，
 * 一个月的格子一眼看完；范围跨年时也只是多几行，读起来仍是日历。
 *
 * 三条规矩（与 `heatmap.js` 同一条）：
 *   1. 没有消息的天画成**空格**（`bg-layer-3`），不画成最浅的有色——那是两件事；
 *   2. 每一格都有 `title`（悬停看确切数字），整张图 `role="img"` + 一句 `aria-label`；
 *   3. `byDay` 之外的日子（这个范围没覆盖到的）画成**虚线空格**，并在标题里说「不在这次的范围里」——
 *      不能让它看起来像「那天一条都没发」。
 *
 * @param {object} props
 * @param {Array<{day: string, count: number}>} props.byDay `footprint-data.js` 补好的连续自然日
 * @param {string[]} [props.highlight] 要标出来的日子（「只看有 @ 的那几天」）
 * @param {string|null} [props.selected] 点开的那一天
 * @param {(day: string) => void} [props.onPick] 点某一天
 */
export function CalendarHeat({ byDay, highlight, selected, onPick }) {
  const rows = Array.isArray(byDay) ? byDay : []
  if (rows.length === 0) {
    return h('section', { className: 'wl-foot-block wl-foot-calendar' },
      h('h3', { className: 'wl-foot-block-title' }, '日历热力图'),
      h('p', { className: 'wl-foot-block-caption' }, '这段时间没有可画的日子。'))
  }
  const known = new Map()
  for (const row of rows) {
    if (row && typeof row.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.day)) known.set(row.day, dayCount(row))
  }
  const max = [...known.values()].reduce((top, value) => Math.max(top, value), 0)
  const marks = new Set(Array.isArray(highlight) ? highlight : [])
  const months = new Map()
  for (const day of known.keys()) {
    const key = day.slice(0, 7)
    if (!months.has(key)) months.set(key, { key, year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) })
  }
  const ordered = [...months.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const covered = [...known.values()].reduce((sum, value) => sum + value, 0)
  return h('section', { className: 'wl-foot-block wl-foot-calendar', 'data-calendar': 'footprint' },
    h('h3', { className: 'wl-foot-block-title' }, '日历热力图'),
    h('p', { className: 'wl-foot-block-caption', 'data-calendar-days': String(known.size) },
      `${known.size} 天 · 共 ${covered} 条 · 最多的一天 ${max} 条`),
    h('div', { className: 'wl-foot-cal-grid', role: 'img', 'aria-label': `${known.size} 天里有你发的消息，最多的一天 ${max} 条` },
      ordered.map((month) => {
        const days = DAYS_OF_MONTH[month.month - 1] ?? 31
        const cells = []
        for (let index = 1; index <= days; index += 1) {
          const day = `${month.key}-${String(index).padStart(2, '0')}`
          if (!known.has(day)) {
            cells.push(h('span', {
              key: day,
              className: 'wl-foot-cal-cell',
              'data-day': day,
              'data-count': '0',
              'data-level': '0',
              'data-away': 'true',
              title: `${day}：不在这次的范围里`,
              'aria-hidden': 'true',
            }))
            continue
          }
          const count = known.get(day)
          const label = `${shortDay(day)}：${count === 0 ? '没有发消息' : `${count} 条`}${marks.has(day) ? '（那天 @ 了人）' : ''}`
          cells.push(marks.has(day)
            ? h('button', {
              key: day,
              type: 'button',
              className: 'wl-foot-cal-cell',
              'data-day': day,
              'data-count': String(count),
              'data-level': String(heatLevel(count, max)),
              'data-marked': 'true',
              'data-selected': day === selected ? 'true' : undefined,
              title: `${label}——点开看那天`,
              'aria-label': label,
              onClick: () => onPick?.(day),
            })
            : h('span', {
              key: day,
              className: 'wl-foot-cal-cell',
              'data-day': day,
              'data-count': String(count),
              'data-level': String(heatLevel(count, max)),
              'data-empty': count === 0 ? 'true' : undefined,
              'data-selected': day === selected ? 'true' : undefined,
              title: label,
              'aria-hidden': 'true',
            }))
        }
        return h('div', { key: month.key, className: 'wl-foot-cal-month', 'data-month': month.key },
          h('span', { className: 'wl-foot-cal-month-label', 'aria-hidden': 'true' }, `${month.year} ${MONTH_SHORT[month.month - 1]}`),
          h('div', { className: 'wl-foot-cal-days' }, cells))
      })),
    h('p', { className: 'wl-foot-block-caption' }, '颜色越深，那天你发得越多；空心的是那天一条没发。带 @ 的日子可以点开。'))
}

/**
 * 「那一天与谁聊了什么」。
 *
 * ⚠️ **这个 API 给不出逐条正文**：`footprint.get` 只回按天总数、按会话总数与 @ 的个数
 * （见 `footprint-data.js` 的返回说明），侧车也没有「某一天某一家说了几句」这一列。所以这里
 * 只画三样真有的东西，并且**明说**看不到什么——不编一句话，也不假装「那天很安静」：
 *   1. 那天我发了几条、@ 了几次（`byDay` / `mentions`）；
 *   2. 那几天 @ 人最密集的是哪几天（`@` 的日子可以一键跳到「只看有 @ 的那几天」）；
 *   3. 这段时间在哪儿说得最多（`byTalker`，是**整段范围**的排行，不是那一天的）。
 *
 * @param {object} props
 * @param {string} props.day `'YYYY-MM-DD'`
 * @param {object} props.view `FootprintBody` 拿到的那一份
 * @param {(row: object) => void} [props.onJump]
 * @param {() => void} [props.onClose]
 */
export function DayPeek({ day, view, onJump, onClose }) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const rows = Array.isArray(view?.byDay) ? view.byDay : []
  const row = rows.find((item) => item?.day === day) ?? null
  const count = row ? dayCount(row) : null
  const mentions = (Array.isArray(view?.mentions) ? view.mentions : []).find((item) => item?.day === day)
  const atAll = (Array.isArray(view?.atAll) ? view.atAll : []).find((item) => item?.day === day)
  const talkers = Array.isArray(view?.byTalker) ? view.byTalker.slice(0, 5) : []
  return h('div', { className: 'wl-foot-peek', 'data-peek': day },
    h('div', { className: 'wl-foot-peek-head' },
      h('strong', { className: 'wl-foot-peek-title' }, `${shortDay(day)}（${day}）`),
      h('button', { type: 'button', className: 'wl-foot-jump', 'data-action': 'peek-close', onClick: () => onClose?.() }, '收起')),
    h('p', { className: 'wl-foot-peek-line', 'data-peek-count': count === null ? 'unknown' : String(count) },
      count === null
        ? '这一天不在这次的范围里。'
        : myDayNote({ day, count, mentions: dayCount(mentions), atAll: dayCount(atAll) })),
    h('p', { className: 'wl-foot-peek-note' },
      '这一刻的接口给不出逐条正文：侧车只回按天的总数与 @ 的个数，没有「哪一天在哪一家说了几句」这一列。'
      + '想读原文，点下面的「看聊天」进那一家翻（那是一整段，不是只这一天）。'),
    talkers.length > 0
      ? h('div', { className: 'wl-foot-peek-talkers' },
        h('span', { className: 'wl-foot-peek-label' }, '这一段说得最多的几家（整段范围，不是只这一天）：'),
        h('ul', { className: 'wl-foot-peek-list' }, talkers.map((item) => h('li', {
          key: item.talker,
          className: 'wl-foot-peek-row',
          'data-talker': item.talker,
        },
          h(Avatar, { name: talkerLabel(item), talker: item.talker }),
          h('span', { className: 'wl-foot-peek-name', title: item.talker }, talkerLabel(item)),
          h('span', { className: 'wl-foot-peek-count' }, `${dayCount(item)} 条`),
          h('button', {
            type: 'button',
            className: 'wl-foot-jump',
            'data-action': 'jump',
            'data-talker': item.talker,
            title: `在聊天里打开「${talkerLabel(item)}」`,
            onClick: () => onJump?.(item),
          }, '看聊天')))) )
      : h('p', { className: 'wl-foot-peek-note' }, '这一段没有认得出是你发给谁的会话。'))
}

// 「那一天我发了几条」那一句：**只有真有的数字**（`@` 是 0 就不提）。
function myDayNote({ count, mentions, atAll }) {
  if (!(count > 0)) return '这一天你没有发消息（这一段里是有记录的）。'
  const parts = [`这一天你发了 ${count} 条。`]
  if (mentions > 0) parts.push(`其中 @ 了人 ${mentions} 次。`)
  if (atAll > 0) parts.push(`另有 ${atAll} 条 @ 了全体成员。`)
  return parts.join('')
}

/**
 * 「每天几条」：连续自然日（`footprint-data.js` 已经补齐，缺的那天是真的 0）。
 *
 * 没有可画的日子时**不画空坐标轴**，说一句为什么——`total` 为 `null` 时说「这一批」，
 * 不说「一天都没有」。
 */
export function DailyFootBlock({ view }) {
  const rows = (Array.isArray(view?.byDay) ? view.byDay : []).slice(-DAILY_MAX)
  if (rows.length === 0) {
    return h('section', { className: 'wl-foot-block wl-foot-daily' },
      h('h3', { className: 'wl-foot-block-title' }, '每天发了几条'),
      h('p', { className: 'wl-foot-block-caption' }, '这段时间没有可画的日子。'))
  }
  const bars = rows.map((row) => ({
    label: row.day.slice(5),
    value: row.count,
    title: `${row.day}：${row.count} 条`,
  }))
  const peak = rows.reduce((best, row) => (row.count > best.count ? row : best), rows[0])
  return h('section', { className: 'wl-foot-block wl-foot-daily', 'data-peak': peak.day },
    h('h3', { className: 'wl-foot-block-title' }, '每天发了几条'),
    h('p', { className: 'wl-foot-block-caption' },
      dayNote({ day: peak.day, count: peak.count, byTalker: topTalkersOf(view) }) || `${peak.day}：${peak.count} 条`),
    h(BarChart, { bars, label: `每天我发的条数（${rows.length} 天）` }))
}

/**
 * 「都在哪说」：一行一个会话，主区点了就跳聊天页。
 *
 * 跳转走 `navigate.js` 的一次性目标（与资源页的「跳到原会话」同一条路）：主面板还没登记
 * 切页入口时 `goTo` 返回 `false`——那时**不假装跳了**，画一句「切不过去」。
 */
export function TalkersBlock({ view, onJump }) {
  const rows = Array.isArray(view?.byTalker) ? view.byTalker : []
  if (rows.length === 0) {
    return h('section', { className: 'wl-foot-block wl-foot-talkers' },
      h('h3', { className: 'wl-foot-block-title' }, '都在哪说'),
      h('p', { className: 'wl-foot-block-caption' }, '这段时间没有认得出是你发给谁的会话。'))
  }
  const top = rows[0].count || 1
  return h('section', {
    className: 'wl-foot-block wl-foot-talkers',
    'data-partial': view?.talkersPartial === true ? 'true' : undefined,
  },
    h('h3', { className: 'wl-foot-block-title' }, '都在哪说'),
    view?.talkersPartial === true
      ? h('p', { className: 'wl-foot-block-caption' }, '这里只列了前 30 个会话，还有更多。')
      : null,
    h('ol', { className: 'wl-foot-talker-list' },
      rows.map((row) => {
        const label = talkerLabel(row)
        return h('li', {
          key: row.talker,
          className: 'wl-foot-talker-row',
          'data-talker': row.talker,
          'data-count': String(row.count),
        },
          h(Avatar, { name: label, talker: row.talker }),
          h('span', { className: 'wl-foot-talker-name', title: row.talker }, label),
          h('span', { className: 'wl-foot-talker-bar', 'aria-hidden': 'true' },
            h('span', {
              className: 'wl-foot-talker-fill',
              style: { width: `${Math.max(2, Math.round((row.count / top) * 100))}%` },
            })),
          h('span', { className: 'wl-foot-talker-count' }, String(row.count)),
          h('button', {
            type: 'button',
            className: 'wl-foot-jump',
            'data-action': 'jump',
            'data-talker': row.talker,
            title: `在聊天里打开「${label}」`,
            onClick: () => onJump?.(row),
          }, '看聊天'))
      })))
}

/**
 * 「点了几次人」：按天列出 @ 的个数 + @ 全员的条数。
 *
 * **@ 全员不是点人**（`footprint.js` 的 `MENTION_ALL` 与文件头第 2 条）：它单独一行说
 * 「有 N 天 @ 了全体成员」，不并进「你 @ 了谁 37 次」——那是两件事。
 *
 * ⚠️ `view.mentions` / `view.atAll` 的形状由 `footprint-data.js` 的 `dayRows()` 给：
 * **数组** `[{ day, count }]`（侧车原来是 `{'2026-11-28': 1}` 这种对象）。这里只认数组；
 * 万一哪天门面换了形状，`dayCount()` 会把读不出的行算成 0 而不是 `NaN`——`NaN > 0` 恒假，
 * 「另有 N 条 @ 了全体成员」那一句就会**永远不出现**（复审抓到过一次：读取端按对象写、
 * 门面给的是数组，`allTotal` 恒为 `NaN`，那句话一次都没画过）。
 */
export function MentionsBlock({ view }) {
  const days = Array.isArray(view?.mentions) ? view.mentions : []
  const atAllDays = Array.isArray(view?.atAll) ? view.atAll : []
  const total = sumCounts(days)
  const allTotal = sumCounts(atAllDays)
  if (days.length === 0 && atAllDays.length === 0) {
    return h('section', { className: 'wl-foot-block wl-foot-mentions' },
      h('h3', { className: 'wl-foot-block-title' }, '在群里 @ 了谁'),
      h('p', { className: 'wl-foot-block-caption' }, '这段时间群里的消息没有 @ 人。'))
  }
  return h('section', { className: 'wl-foot-block wl-foot-mentions' },
    h('h3', { className: 'wl-foot-block-title' }, '在群里 @ 了谁'),
    h('p', { className: 'wl-foot-block-caption', 'data-mentions': String(total) },
      total > 0 ? `这段时间你一共 @ 了 ${total} 次人。` : '这段时间没有 @ 具体的人。'),
    days.length > 0
      ? h('ul', { className: 'wl-foot-mention-list' },
        days.map((row) => h('li', {
          key: row.day,
          className: 'wl-foot-mention-day',
          'data-day': row.day,
          'data-count': String(row.count),
        },
          h('span', { className: 'wl-foot-mention-date' }, row.day),
          h('span', { className: 'wl-foot-mention-count' }, `${dayCount(row)} 次`))))
      : null,
    allTotal > 0
      ? h('p', { className: 'wl-foot-block-caption', 'data-at-all': String(allTotal) },
        `另有 ${allTotal} 条 @ 了全体成员——那是叫一群人，不算点某个人。`)
      : null)
}

/** 完整性那两句：**只在真发生时出现**（不完整 / 正文读不懂）。 */
export function FootprintHonesty({ view }) {
  const note = typeof view?.completeness?.note === 'string' ? view.completeness.note : ''
  const textNote = typeof view?.completeness?.textNote === 'string' ? view.completeness.textNote : ''
  const skipped = Number.isSafeInteger(view?.textSkipped) && view.textSkipped > 0 ? view.textSkipped : 0
  if (!note && !textNote && skipped === 0) return null
  return h('div', { className: 'wl-foot-honesty' },
    note ? h('p', { className: 'wl-res-skipped', role: 'status', 'data-complete': 'false' }, note) : null,
    textNote || skipped > 0
      ? h('p', { className: 'wl-foot-block-caption', 'data-text-skipped': String(skipped) },
        textNote || `另有 ${skipped} 条正文读不懂，只数了条数、没看有没有 @。`)
      : null)
}

/**
 * 「5 天天天在说」，数字只有两个：**这几天** / **这几天里你发了几条**。
 *
 * 为什么不用 `totalNote(view)` 那一句：它的 `total` 是**整段范围**的，而这一屏的日柱是
 * 「最近 N 天，最多画 `DAILY_MAX` 天」——范围长于 `DAILY_MAX` 时，两句话的两个数会对不上。
 * 条数在这里由 `byDay` 求和（同一份数据、同一个口径），范围那句仍在工具条的 `rangeLine` 里。
 */
export function windowNote(view) {
  // 用 `totalNote()` 的原话（「这段时间你一共发了 N 条。」/「这次扫到了 N 条，但没扫全……」）：
  // 这一句是页面「一共多少」的唯一出处，而完整性的那句话另有 `completeness.note` 说。
  // 先前这里自己拼了一句「这 5 天你一共发了 7 条」，与门面的说法**不是同一句**——
  // 用户在两处看到两种措辞，测试与门面也就各钉各的。
  return totalNote(view)
}

/**
 * 时间轴（WeFlow 足迹页的主体，用户给的第二张截图）。
 *
 * ## 数据来源与口径
 *
 * 用 `footprint.timeline`（侧车 `live_timeline`）：**双向**（收到 + 发送）、
 * 按「同一会话相邻两条间隔 ≤ 30 分钟」切成连续段。
 *
 * ⚠️ 它与上面那四个 KPI **不是同一份数据**：KPI 来自 `footprint.get`，
 * 只数「我发的」；时间轴是全部往来。两者口径不同是**有意的**——
 * 「我今天说了多少句」和「我今天跟谁聊了几段」本来就是两个问题。
 * 所以这里绝不能把两边的数字互相校验，也不该说"对不上"。
 *
 * ## 颜色语义（与 WeFlow 实测一致）
 *
 *   收到过但还没回  → 橙（pending）
 *   收到又说过了    → 绿（replied）
 *   只有我发的      → 蓝（一般往来）
 */
export function FootprintTimeline({ segments, onJump, account }) {
  const rows = Array.isArray(segments) ? segments : []
  if (rows.length === 0) {
    return h('section', { className: 'wl-foot-block wl-foot-timeline-block' },
      h('h2', { className: 'wl-foot-block-title' }, '时间轴'),
      h('p', { className: 'wl-foot-block-caption' }, '这段时间没有往来记录。'))
  }

  // 按天分组：跨天的范围里，每天一个"区域时间开始"的头。
  //
  // ⚠️ 这里用**内联**的日期格式化，不从 `lib/live/footprint.js` 取 `dayOf`：
  // 那个模块虽然在页面里已经用着（`dayNote` 等），但 `dayOf` 所在的这条链
  // 会把宿主侧的东西带进浏览器产物（构建守卫会以「产物里出现了 node: 说明符」失败）。
  // 时间轴只要「本地时区的 YYYY-MM-DD」，八行就能写清楚，不值得为它扩依赖。
  const dayKey = (seconds) => {
    const date = new Date(seconds * 1000)
    const pad = (n) => String(n).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  }
  const byDay = new Map()
  for (const row of rows) {
    const day = dayKey(row.start)
    if (!byDay.has(day)) byDay.set(day, [])
    byDay.get(day).push(row)
  }

  const clock = (seconds) => {
    const date = new Date(seconds * 1000)
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }

  return h('section', { className: 'wl-foot-timeline-block' },
    ...[...byDay.entries()].map(([day, list]) => [
      h('div', { className: 'wl-foot-line-head', key: `head-${day}` },
        h('span', null, `区域时间开始（${day}）`)),
      h('div', { className: 'wl-foot-timeline', key: `line-${day}` },
        ...list.map((row, index) => {
          const seconds = Math.max(1, Math.round((row.end - row.start) / 60))
          // 颜色语义：收到过但没回 → 橙；收到又回了 → 绿；只有我发的 → 蓝
          const tone = row.theirs === 0 ? 'in' : (row.replied ? 'replied' : 'pending')
          const total = row.mine + row.theirs
          return h('div', {
            key: `${day}-${index}-${row.talker}`,
            className: 'wl-foot-node',
            'data-tone': tone,
            'data-clock': `${clock(row.start)}-${clock(row.end)}`,
          },
          h('span', { className: 'wl-foot-node-time' }, clock(row.start)),
          h('span', { className: 'wl-foot-node-axis' },
            h('span', { className: 'wl-foot-node-dot' })),
          h('div', { className: 'wl-foot-node-main' },
            h('div', { className: 'wl-foot-node-head' },
              h(Avatar, {
                account: row.account,
                talker: row.talker,
                name: row.name,
                size: 24,
                className: 'wl-foot-node-avatar',
              }),
              h('span', { className: 'wl-foot-node-name' }, row.name || row.talker || '（未知会话）'),
              h('span', { className: 'wl-foot-node-span' },
                `${clock(row.start)} 至 ${clock(row.end)} · 持续 ${seconds} 分钟`)),
            h('span', { className: 'wl-foot-node-meta' },
              `收到 ${row.theirs} 条 / 发送 ${row.mine} 条${row.replied ? ' · 已回复' : ''}`)),
          h('div', { className: 'wl-foot-node-side' },
            h('span', null, `共 ${total} 条`),
            onJump
              ? h('button', {
                type: 'button',
                className: 'wl-foot-node-jump',
                onClick: () => onJump(row.talker),
              }, '跳转')
              : null))
        }))
    ]).flat())
}
export function FootprintBody({ view, onJump, selected = null, onPick, onClose, mentionsOnly = false }) {
  // 时间轴的数据**自己取**，与 `view`（KPI 那份聚合）解耦：
  // 两个数据源、两种口径，各自失败也不该互相拖累。
  const [timeline, setTimeline] = useState()
  useEffect(() => {
    const account = view?.account
    const since = Number(view?.since)
    const until = Number(view?.until)
    if (!account || !Number.isSafeInteger(since) || !Number.isSafeInteger(until)) {
      setTimeline([])
      return undefined
    }
    const controller = new AbortController()
    void (async () => {
      try {
        const answer = await api.footprintTimeline(account, {
          since,
          until,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        setTimeline(Array.isArray(answer?.segments) ? answer.segments : [])
      } catch (err) {
        if (err?.name === 'AbortError') return
        // 时间轴取不到不影响 KPI：把空数组交出去，页面照常显示上面四个数字。
        setTimeline([])
      }
    })()
    return () => controller.abort()
  }, [view?.account, view?.since, view?.until])
  const empty = view?.totalExact === true && view.total === 0
  const marked = (Array.isArray(view?.mentions) ? view.mentions : [])
    .filter((row) => dayCount(row) > 0)
    .map((row) => row.day)
  const peekDay = mentionsOnly
    ? (marked.includes(selected) ? selected : (marked[marked.length - 1] ?? null))
    : selected
  if (empty) {
    // ⚠️ 「一条也没发」只在这里说一次：`emptyNote()` 给的是「这段时间你一个字都没发。」——
    // 那是「连一个字都没有」的说法，而这一页数的是**消息条数**，两者在这块屏幕上差得远。
    // 所以「真 0」那一支用条数的说法；其余三支（没扫全 / 有消息但认不出是你发的 / 有读不懂的正文）
    // 原样用 `emptyNote()`——它们各自带着「为什么」，见那个函数的注释（设计文档 §8）。
    const fullyEmpty = view?.totalExact === true && view.total === 0 && Number(view?.textSkipped ?? 0) === 0
    return h('div', { className: 'wl-foot-body', 'data-empty': 'true' },
      h('div', { className: 'wl-res-empty', 'data-reason': 'empty' },
        h(EmptyState, {
          text: fullyEmpty ? '这段时间你一条也没发。' : emptyNote({ ...view, skipped: view?.textSkipped }),
          hint: '换个范围再看看：今天 / 近 7 天 / 近 30 天 / 自定义。',
        })),
      h(FootprintHonesty, { view }))
  }
  const kpis = h(KpiGrid, { view, mentionsOnly, onToggleMentions: onPick?.toggle })
  const countLine = h('p', {
    className: 'wl-res-count',
    'data-total': view?.total === null || view?.total === undefined ? 'unknown' : String(view.total),
  }, windowNote(view))
  const blocks = [
    // **时间轴**放最前面：WeFlow 的足迹页主体就是它（用户给的第二张截图）。
    // 它用的是 `footprint.timeline`（双向 + 连续段），与 KPI 的聚合数据是两路数据。
    // `account` 由页面给：侧车的段里不带账号（它本来就是按账号调用的），
    // 而头像 URL 需要它。
    h(FootprintTimeline, { segments: timeline, onJump, account: view?.account }),
    h(CalendarHeat, {
      byDay: view?.byDay,
      highlight: mentionsOnly ? marked : undefined,
      selected: peekDay,
      onPick,
    }),
    peekDay ? h(DayPeek, { day: peekDay, view, onJump, onClose }) : null,
    h(DailyFootBlock, { view }),
    h(TalkersBlock, { view, onJump }),
    h(MentionsBlock, { view }),
  ]
  return h('div', { className: 'wl-foot-body', 'data-empty': 'false' },
    kpis,
    countLine,
    h('div', { className: 'wl-foot-blocks' }, blocks),
    h(FootprintHonesty, { view }))
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

// 一页的几档各画一块。⚠️ 用行注释而不是块注释 + `function`：块注释紧贴一个**非导出的**
// `function` 会让组件被静默求值成一整个调用（本仓库踩过两次），冒烟的源码门禁会抓它。
const StageBody = ({ stage, state, range, custom, customMode, actions, picked, mentionsOnly }) => {
  if (stage === 'no-account') {
    return h('div', { className: 'wl-res-empty', 'data-reason': 'no-account' },
      h(EmptyState, { text: '还没有可以看的微信账号', hint: '先打开微信并登录。' }))
  }
  if (stage === 'error' || stage === 'env') {
    return h(FailureReport, { error: state.error, onRetry: actions.retry, retryLabel: '重试' })
  }
  if (stage === 'loading') {
    return h('div', { className: 'wl-res-empty', 'data-reason': 'loading' },
      h(EmptyState, { text: '正在数你的足迹…', hint: '第一次会慢一点：要把这段时间的聊天记录扫一遍。' }))
  }
  if (stage === 'ready' && state.view) {
    return h('div', { className: 'wl-foot-result' },
      h(FootprintBody, {
        view: state.view,
        onJump: actions.jump,
        selected: picked,
        onPick: actions.calendar,
        onClose: actions.closeDay,
        mentionsOnly,
      }),
      h(SaveFootprintBar, {
        busy: state.saving === true,
        note: state.saveNote,
        path: state.savedPath,
        onSave: actions.save,
        onReveal: actions.reveal,
      }))
  }
  return h('div', { className: 'wl-res-empty', 'data-reason': 'idle' },
    h(EmptyState, {
      text: '选一个时间范围，看看你这段时间说了什么。',
      hint: `现在是「${PRESET_LABELS[range.preset] ?? '今天'}」：点上面的范围就开始数。`,
    }),
    h('div', { className: 'wl-res-toolbar wl-foot-toolbar' },
      h(TimeRangePicker, {
        preset: range.preset,
        customMode,
        custom,
        ...actions.range,
        label: rangeLine(range.preset, range),
      })))
}

/**
 * 导出这一屏（对齐 WeFlow 的「导出 CSV / 导出 JSON」）。
 *
 * ⚠️ **诚实的边界**：`export.save` 这一条 op 只把字节落成 `.png`（`export-file.js` 的
 * `exportName()` 把扩展名钉死），而且只收 base64。所以这一屏交出去的是一份
 * **UTF-8 的 CSV，但文件名是 `.png`**——真实函数名里的扩展名由 Host 决定，页面改不了。
 * 页面上因此**标出**这件事（「.csv 内容」），并给出「打开所在文件夹」让人当场改后缀。
 * 第二颗按钮原来是「导出 JSON」，同样只能落成 `.png`；与其给一颗把人带沟里的按钮，
 * 不如说清这一版只有一份。
 */
export function SaveFootprintBar({ busy, note, path, onSave, onReveal }) {
  return h('section', { className: 'wl-foot-block wl-foot-save', 'data-save': path ? 'done' : 'idle' },
    h('h3', { className: 'wl-foot-block-title' }, '把这一屏存下来'),
    h('p', { className: 'wl-foot-block-caption' },
      '交一份 CSV 给 Host，落在「文档 / 微信 Live」（与导出的长图同一个目录）。'
      + '注意：这一条导出通道只写 .png 文件名的字节，文件里是 CSV 文本，拿到后把后缀改成 .csv 就能用表格软件打开。'),
    h('div', { className: 'wl-foot-save-actions' },
      h('button', {
        type: 'button',
        className: 'wl-foot-jump',
        'data-action': 'save-csv',
        disabled: busy === true,
        onClick: () => onSave?.('csv'),
      }, busy === true ? '导出中…' : '导出 CSV'),
      path
        ? h('button', {
          type: 'button',
          className: 'wl-foot-jump',
          'data-action': 'reveal',
          onClick: () => onReveal?.(path),
        }, '打开所在文件夹')
        : null),
    note ? h('p', { className: 'wl-foot-block-caption', 'data-save-note': 'true' }, note) : null,
    path ? h('code', { className: 'wl-foot-save-path', 'data-save-path': path }, path) : null)
}

/**
 * 一屏足迹 → CSV / JSON 的正文。**只写页面上真有的字段**（`byDay` / `byTalker` / `mentions` /
 * `atAll`），不补「聊天内容」——侧车这一版不给逐条正文（见 `DayPeek` 的说明）。
 *
 * @param {object} view
 * @param {'csv'|'json'} format
 */
export function serializeFootprint(view, format) {
  const byDay = (Array.isArray(view?.byDay) ? view.byDay : []).map((row) => ({ day: String(row?.day ?? ''), count: dayCount(row) }))
  const byTalker = (Array.isArray(view?.byTalker) ? view.byTalker : [])
    .map((row) => ({ talker: String(row?.talker ?? ''), name: talkerLabel(row), count: dayCount(row) }))
  const mentions = (Array.isArray(view?.mentions) ? view.mentions : []).map((row) => ({ day: String(row?.day ?? ''), count: dayCount(row) }))
  const atAll = (Array.isArray(view?.atAll) ? view.atAll : []).map((row) => ({ day: String(row?.day ?? ''), count: dayCount(row) }))
  if (format === 'json') {
    return JSON.stringify({
      account: String(view?.account ?? ''),
      since: view?.since ?? null,
      until: view?.until ?? null,
      total: typeof view?.total === 'number' && view?.totalExact === true ? view.total : null,
      totalExact: view?.totalExact === true,
      counted: dayCount({ count: view?.counted }),
      byDay,
      byTalker,
      mentions,
      atAll,
      completeness: {
        note: String(view?.completeness?.note ?? ''),
        textNote: String(view?.completeness?.textNote ?? ''),
      },
    }, null, 2)
  }
  // CSV：一列 `section` 区分三种行（按天 / 按会话 / @），逗号与引号按 RFC 4180 转义。
  const cell = (value) => {
    const text = String(value ?? '')
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const lines = ['section,talker,name,day,count']
  for (const row of byDay) lines.push(['by_day', '', '', row.day, row.count].map(cell).join(','))
  for (const row of byTalker) lines.push(['by_talker', row.talker, row.name, '', row.count].map(cell).join(','))
  for (const row of mentions) lines.push(['mentions', '', '', row.day, row.count].map(cell).join(','))
  for (const row of atAll) lines.push(['at_all', '', '', row.day, row.count].map(cell).join(','))
  return lines.join('\n')
}

export function Component() {  const account = useAccount()
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_STATE)

  // 「现在」取一次、整页生命周期不变：每次渲染都重取会让 `today` 的 `end` 跟着秒跑，
  // 而它进了请求参数，于是每帧都是一次新查询（与其它页同一个理由）。
  const mountNow = useRefState(0)
  // 只认「像样的毫秒时间戳」：见 analytics 页同一处注释（`!value` 会把 `true` 留下）。
  if (!Number.isFinite(mountNow.current) || mountNow.current <= 0) mountNow.current = Date.now()
  const now = mountNow.current

  /** 已经生效的时间范围：`{ preset, range }`。缺省「今天」（`time-range.js` 的默认档）。 */
  const [rawApplied, setApplied] = useState()
  const applied = settle(rawApplied, null)
  const preset = applied?.preset ?? 'today'
  const range = applied?.range ?? resolveRange('today', { now })
  const [rawCustom, setCustom] = useState()
  const custom = settle(rawCustom, INITIAL_CUSTOM)
  const [rawCustomMode, setCustomMode] = useState()
  const customMode = rawCustomMode === true

  // 日历上点开的那一天 / 「只看有 @ 的那几天」的筛子 / 导出那一块的状态。
  const [rawPicked, setPicked] = useState()
  const picked = typeof rawPicked === 'string' ? rawPicked : null
  const [mentionsOnly, setMentionsOnly] = useState(false)
  const [rawSave, setSave] = useState()
  const save = settle(rawSave, { busy: false, note: '', path: null })

  const active = account.active

  /**
   * 数一遍这段的足迹。`nextRange` 缺省用现在生效的那一个。
   *
   * 换范围不在这里连带重扫：`pickPreset` 决定「点了 preset 就立刻数一次」，而「自定义」
   * 要等两个日期都填好、点了「查看」才算（少填一头就查，会让每敲一位日期发一次全库扫描）。
   */
  const run = useCallback(async (nextRange = range) => {
    if (!active) return
    setState((previous) => ({ ...settle(previous, INITIAL_STATE), status: 'loading', busy: true, error: null }))
    try {
      const view = await api.footprintGet(active, {
        since: nextRange.start,
        until: nextRange.end,
        range: nextRange,
      })
      setState({ status: 'ready', view, error: null, busy: false })
    } catch (err) {
      setState((previous) => ({ ...settle(previous, INITIAL_STATE), status: 'error', error: err, busy: false }))
    }
  }, [active, range])

  // 换号：正在看的那一份属于上一个号，回到「选个范围」（与其它页同一条）。
  useEffect(() => {
    setState(INITIAL_STATE)
  }, [active])

  const retry = useCallback(() => { void run() }, [run])

  /** 点一行「看聊天」：跳聊天页并带上目标。主面板没登记时**不假装跳了**。 */
  const jump = useCallback((row) => {
    if (!row?.talker) return
    if (goTo('chat', { talker: row.talker, name: row.name })) return
    // 停在 **error** 档：失败块会把「切不过去」与「怎么办」说出来。留在原来的档位
    // （`idle` / `ready`）上，这句错误就没人画——点了没反应，比报错更糟。
    setState((previous) => ({
      ...settle(previous, INITIAL_STATE),
      status: 'error',
      busy: false,
      error: Object.assign(new Error('主面板还没准备好，切不过去；稍等一下再点一次「看聊天」。'), {
        code: 'bad_args',
        suggestion: '等页面加载完再点；也可以直接去聊天页选这个会话。',
      }),
    }))
  }, [])

  /** 换范围：点了 preset 就**立刻按新范围数一次**（不是「在旧结果上换个标签」）。 */
  const pickPreset = useCallback((next) => {
    if (!PRESET_LABELS[next]) return
    if (next === 'custom') {
      setCustomMode(true)
      setCustom((previous) => {
        const base = settle(previous, INITIAL_CUSTOM)
        return base.start && base.end
          ? base
          : { start: base.start || range.startDay, end: base.end || range.endDay, error: null }
      })
      return
    }
    setCustomMode(false)
    const resolved = resolveRange(next, { now })
    setApplied({ preset: next, range: resolved })
    void run(resolved)
  }, [now, range.startDay, range.endDay, run])

  const editCustom = useCallback((next) => {
    setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
  }, [])

  const applyCustom = useCallback((next) => {
    try {
      const resolved = resolveRange('custom', { now, customStart: next?.start, customEnd: next?.end })
      setCustom({ start: next?.start ?? '', end: next?.end ?? '', error: null })
      setApplied({ preset: 'custom', range: resolved })
      void run(resolved)
    } catch (err) {
      setCustom({
        start: next?.start ?? '',
        end: next?.end ?? '',
        error: `这两个日期用不了：${String(err?.message ?? err)}`,
      })
    }
  }, [now, run])

  /** 点日历上的一天；再点同一天收起（对齐 WeFlow 的「点一下看、再点一下收」）。 */
  const pickDay = useCallback((day) => {
    setPicked((previous) => (previous === day ? null : day))
  }, [])
  const closeDay = useCallback(() => setPicked(null), [])
  const toggleMentionsNow = useCallback(() => setMentionsOnly((value) => value !== true), [])

  /**
   * 这一屏 → `export.save` 的请求体 `{ name, data }`。
   *
   * ⚠️ **扩展名必须保持 `.png`，文本按 UTF-8 编成 base64**（三件事一起成立才行）：
   *   1. `export-file.js` 的 `toBytes()` 只收 base64（JSON 里放不下二进制），
   *      且 `exportName()` 把扩展名**钉死成 `.png`**——`export.save` 这一条路是为长图开的，
   *      今天没有「按原扩展名写盘」的分支（那在 `lib/live/`，不归这一页改）；
   *   2. 所以真正能用的导出必须走 `api.exportReportCsv`（`report.csv`，Host 自己定 `.csv`）；
   *   3. 这里的 `data` 用 `TextEncoder` → base64，**不是** `btoa(text)`：`btoa` 只吃 Latin-1，
   *      中文会在那一步抛 `InvalidCharacterError`，导出永远失败（评审 C8）。
   * 页面上那颗「导出 CSV」走 2，这里只给冒烟与将来的 `export.csv` op 用。
   */
  const buildSaveRequest = useCallback((format) => {
    const view = state.view
    if (!view) return null
    const kind = format === 'json' ? 'json' : 'csv'
    const text = serializeFootprint(view, kind)
    const bytes = typeof TextEncoder === 'function' ? new TextEncoder().encode(text) : null
    let data = ''
    if (bytes) {
      let raw = ''
      for (const byte of bytes) raw += String.fromCharCode(byte)
      data = typeof btoa === 'function' ? btoa(raw) : raw
    }
    return { name: `我的足迹-${range.startDay ?? ''}-${range.endDay ?? ''}.${kind}.png`, data }
  }, [state.view, range.startDay, range.endDay])

  const saveFootprint = useCallback((format) => {
    // 走到这里说明真的按下了一颗**能点**的按钮（`SaveFootprintBar` 只给 CSV），
    // 或者测试钩子直接调了它。交出去的仍是 `export.save` 那一份（见 `buildSaveRequest`）。
    const request = buildSaveRequest(format)
    if (!request) return
    setSave({ busy: true, note: '', path: null })
    void (async () => {
      try {
        const saved = await api.saveExport(active, request)
        setSave({ busy: false, note: '已导出到导出目录。', path: saved?.path ?? null })
      } catch (err) {
        setSave({ busy: false, note: `没导出成：${String(err?.message ?? err)}`, path: null })
      }
    })()
  }, [active, buildSaveRequest])

  const reveal = useCallback((path) => {
    void api.exportReveal({ path }).then((view) => {
      setSave((previous) => ({ ...settle(previous, { busy: false, note: '', path: null }), note: view?.note || '已在资源管理器里打开。' }))
    }).catch((err) => {
      setSave((previous) => ({ ...settle(previous, { busy: false, note: '', path: null }), note: `打不开：${String(err?.message ?? err)}` }))
    })
  }, [])

  const stage = footprintStage({ account: active, status: state.status, error: state.error })
  const busy = state.busy === true

  return h('div', { className: 'wl-foot', 'data-stage': stage, 'data-busy': busy ? 'true' : undefined },
    // 页头（对齐 WeFlow 截图）：大标题 + 一行范围说明。
    h('header', { className: 'wl-page-head' },
      h('div', { className: 'wl-page-head-main' },
        h('h1', { className: 'wl-page-title' }, '我的足迹'),
        h('p', { className: 'wl-page-subtitle' },
          range?.startDay ? `范围：${range.startDay} – ${range.endDay}` : '选一个范围看看这几天'))),
    // 第二轮反馈第 8 条：**不画账号行**（换号只在顶栏右上角）；账号读不到仍由 `stage` 说。
    // 工具条常驻：失败之后也要能换个范围再试（只给「重试」会把人钉死在同一个范围上）。
    active
      ? h('div', { className: 'wl-res-toolbar wl-foot-toolbar' },
        h(TimeRangePicker, {
          preset,
          customMode,
          custom,
          onPreset: pickPreset,
          onCustom: editCustom,
          onApply: applyCustom,
          label: rangeLine(preset, range),
        }),
        h('button', {
          type: 'button',
          className: 'wl-foot-jump',
          'data-action': 'refresh',
          disabled: busy || stage === 'idle',
          onClick: retry,
        }, busy ? '数着…' : '刷新'))
      : null,
    h('div', { className: 'wl-foot-main', 'data-status': state.status },
      h(StageBody, {
        stage,
        state: { ...state, ...save },
        range,
        custom,
        customMode,
        picked,
        mentionsOnly,
        actions: {
          retry,
          jump,
          // 日历那一段的回调合成一个对象交给 `FootprintBody`：点某一天 / 收起 / 筛 @——
          // 三件事都只碰这一页的本地状态，合成一把之后页面树里只有一处「谁调谁」。
          calendar: Object.assign(pickDay, {
            toggle: (day) => {
              if (typeof day === 'string') {
                pickDay(day)
                return
              }
              toggleMentionsNow()
            },
            close: closeDay,
          }),
          closeDay,
          toggleMentions: toggleMentionsNow,
          save: saveFootprint,
          reveal,
          range: { onPreset: pickPreset, onCustom: editCustom, onApply: applyCustom },
        },
      })))
}

// ---------------------------------------------------------------------------
// 测试钩子：渲染冒烟的桩**不保存挂载之后的 `setState`**（见 `src/live/state.js` 文件头），
// 所以「数完之后那一屏长什么样」从页面的树里走不到。把这一屏按值交出去，冒烟直接喂它。
// 与 `ANALYTICS_TEST_HOOKS` / `ANNUAL_TEST_HOOKS` 同一个做法：冻结对象，不改运行时行为
// （宿主不认识这个字段，也不会用它）。
// ---------------------------------------------------------------------------
export const FOOTPRINT_TEST_HOOKS = Object.freeze({
  FootprintBody,
  // 失败块本身也交出去：桩不保存挂载之后的 `setState`，所以「切不过去」那一屏只能这样看。
  FailureReportOf: (props) => FailureReport(props),
  DailyFootBlock,
  TalkersBlock,
  MentionsBlock,
  MentionLine,
  KpiGrid,
  CalendarHeat,
  DayPeek,
  SaveFootprintBar,
  serializeFootprint,
  windowNote,
  topTalkersOf,
  EMPTY_TEXT,
})

// 冒烟从 `Component` 上就能拿到（外壳只取 `Component`，不必去翻打包产物的模块表）。
Component.FOOTPRINT_TEST_HOOKS = FOOTPRINT_TEST_HOOKS
