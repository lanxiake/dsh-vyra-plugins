// 年度报告的**展示件**：一屏数字（单人 / 双人），与导出长图时的那一份。
//
// 为什么单独一个文件（与 `analytics-blocks.js` 同一个理由）：
//
//   * 页面（`pages/annual-report/index.js`）负责取数、换年份、选人、导出这些「点一下之后
//     发生什么」；这一份只负责**把一份已经算好的 view 画出来**——于是渲染冒烟可以直接
//     喂它一份数据，验「这一屏长什么样」，而不必先走完一整套加载；
//   * 页面里的 `if` 只剩「加载中 / 失败 / 没选年 / 选好了」四档，而**判定**全在
//     `lib/live/reports.js`（`pageStage` / `yearNote` / `incompleteNote` / `dualLine` …）：
//     这一层不自己算数、也不自己造话。
//
// ## 一屏的排法（自上而下）
//
//   年份大字 → 「这一年一共多少条」→ 内嵌全屏（单人报告在整屏里，所以要有一个入口回到面板）
//   → 我 / 对方 / 系统 → 热力图（哪段时间最热闹）→ 每月几条 → 说得最多的话 → 跟谁聊得最多
//   → 连续记录 → 完整性 → 导出长图
//
// ## 几处**必须**照实的
//
//   1. **`total: null` 不许写成「一共 0 条」**：那句话由 `yearNote()` 给，它不报数字。
//   2. **短语云缺了哪几条要说**：`textSkipped` 是「正文读不懂」的条数，单独一行小字。
//      云数的是**整句**的重复（不是词频），`PHRASE_UNIT_NOTE` 那一句必须跟着它出现。
//   3. **双人报告的「对方」在群里是所有人**：群会话的 `isGroup` 为真时，标题写
//      「群里除我以外的所有人」，而不是编一个名字。
import { h } from '../react.js'
import {
  CONTACT_ROWS,
  WORD_ROWS,
  busiestDay,
  coverageText,
  dualLine,
  incompleteNote,
  monthCounts,
  splitLine,
  streakText,
  wordRows,
  yearNote,
} from '../../../lib/live/reports.js'
import { Avatar, displayName } from './conversation-rows.js'
import { BarChart } from './charts.js'
import { Heatmap } from './heatmap.js'
import { WordCloud, PHRASE_UNIT_NOTE } from './wordcloud.js'

/** 一块：标题 + 一句小字 + 内容。与 `analytics-blocks.js` 的 `ChartBlock` 同一个样子。 */
export function Block({ title, caption, children, className }) {
  return h('section', { className: `wl-report-block ${className ?? ''}`.trim() },
    h('h3', { className: 'wl-report-block-title' }, title),
    caption ? h('p', { className: 'wl-chart-caption' }, caption) : null,
    children)
}

/** 「这一年一共多少条」+ 我 / 对方 / 系统那一行。两句话都来自 `reports.js`。 */
export function YearHeadline({ view }) {
  const split = splitLine(view)
  return h('div', { className: 'wl-annual-headline' },
    h('p', {
      className: 'wl-res-count',
      'data-total': view?.total === null || view?.total === undefined ? 'unknown' : String(view.total),
    }, yearNote(view)),
    split ? h('p', { className: 'wl-annual-split', 'data-mine': String(view.mine), 'data-theirs': String(view.theirs) }, split) : null)
}

/** 每月几条（`charts.js` 的柱子，12 根）。缺的月份是**真的** 0（完整时才这么画）。 */
export function MonthBlock({ view, chart }) {
  const months = monthCounts(view)
  const busiest = busiestDay(view?.byDay)
  const bars = months.map((row) => ({
    label: `${row.month} 月`,
    value: row.count,
    title: `${row.month} 月：${row.count} 条${row.known ? '' : '（这一批里）'}`,
  }))
  return h(Block, {
    title: '每月聊了多少',
    caption: busiest ? `最多的一天是 ${busiest.key}（${busiest.count} 条）` : '',
    className: 'wl-annual-months',
  }, chart ? chart({ bars }) : h(BarChart, { bars, label: '每月消息条数' }))
}

/** 说得最多的话（原样重复的**整句**，按次数排；终审 C5：不再画成词云）。一条都没有时**不画空表**，说一句为什么（不是没算，是真没人反复说过）。 */
export function WordBlock({ view, leftLabel, rightLabel, words, emptyText, dual }) {
  const rows = wordRows(words ?? view?.topWords ?? [])
  if (rows.length === 0) {
    return h(Block, { title: dual ? '你们说得最多的整句' : '这一年说得最多的话', className: 'wl-annual-words' },
      h('p', { className: 'wl-chart-caption' }, emptyText || '这一年没有反复说过的整句。'),
      h('p', { className: 'wl-chart-caption' }, PHRASE_UNIT_NOTE))
  }
  return h(Block, {
    title: dual ? '你们说得最多的整句' : '这一年说得最多的话',
    caption: view?.wordsPartial ? `只列了反复次数最多的 ${Math.min(rows.length, WORD_ROWS)} 句，还有更多。` : '',
    className: 'wl-annual-words',
  }, h(WordCloud, { words: rows, leftLabel, rightLabel }))
}

/** 跟谁聊得最多：前 10 个，每行一条相对长度的条。 */
export function ContactsBlock({ view }) {
  const rows = (Array.isArray(view?.topContacts) ? view.topContacts : []).slice(0, CONTACT_ROWS)
  if (rows.length === 0) return null
  const top = rows[0].count || 1
  return h(Block, {
    title: '跟谁聊得最多',
    caption: view.topContactsPartial ? '这里只列了前 10 个，还有更多。' : '',
    className: 'wl-annual-people',
  },
    h('ol', { className: 'wl-annual-people-list' },
      rows.map((row) => h('li', {
        key: row.talker,
        className: 'wl-annual-people-row',
        'data-talker': row.talker,
        'data-count': String(row.count),
      },
        h(Avatar, { name: displayName(row), talker: row.talker }),
        h('span', { className: 'wl-annual-people-name', title: row.name }, displayName(row)),
        h('span', { className: 'wl-annual-people-bar', 'aria-hidden': 'true' },
          h('span', {
            className: 'wl-annual-people-fill',
            style: { width: `${Math.max(2, Math.round((row.count / top) * 100))}%` },
          })),
        h('span', { className: 'wl-annual-people-count' }, String(row.count))))))
}

/** 连续记录 + 「这一年有几天聊过」那一行。 */
export function StreakBlock({ view }) {
  const streak = streakText(view?.longestStreak)
  const coverage = coverageText(view)
  if (!streak && !coverage) return null
  return h(Block, { title: '连续记录', className: 'wl-annual-streak' },
    streak ? h('p', { className: 'wl-annual-streak-text', 'data-streak': String(view?.longestStreak?.days ?? 0) }, streak) : null,
    coverage ? h('p', { className: 'wl-chart-caption' }, coverage) : null)
}

/** 完整性与「正文读不懂」那两句：**只在真发生时出现**。 */
export function HonestyBlock({ view }) {
  const note = incompleteNote(view)
  const skipped = Number(view?.textSkipped) || 0
  const cacheError = typeof view?.cacheError === 'string' && view.cacheError ? view.cacheError : ''
  if (!note && skipped === 0 && !cacheError) return null
  return h('div', { className: 'wl-annual-honesty' },
    note ? h('p', { className: 'wl-res-skipped', role: 'status', 'data-complete': 'false' }, note) : null,
    skipped > 0
      ? h('p', { className: 'wl-chart-caption', 'data-text-skipped': String(skipped) },
        `另有 ${skipped} 条文字没读懂内容，所以没有算进话题里。`)
      : null,
    cacheError ? h('p', { className: 'wl-chart-caption' }, `这次算出来了，但没存下来（${cacheError}）。`) : null)
}

// ---------------------------------------------------------------------------
// WeFlow 的那几张「这一年的数字」（Task 9 对齐）
//
// WeFlow 的年度报告是一页一页翻的场景卡片。面板里不是那个载体，但那些**数字本身**值得留下，
// 而且比散文式的一句话更耐读：
//
//   这一年一共 / 我发的 / 对方发的 / 有几天聊过（活跃天数）
//   聊得最多的那一个月、最活跃的那一天、最常聊的那个钟点
//   最长连续聊了几天
//
// 几条规矩（与这一页文件头那三条同源）：
//
//   1. **不知道就不报数**：`total: null` 那一格画「—」，不是「0」。
//   2. **没有那份分桶就不猜**：`byHour` 全 0（老缓存 / 这一版没给）时，钟点那一格画「—」，
//      **不**说「凌晨 0 点最热闹」。
//   3. **热力图上「最多的一天」与「最忙的月份」同源**：都在 `busiestDay` / `monthCounts`
//      上取，页面上不会出现两个「最多」互相打架。
// ---------------------------------------------------------------------------

/** 活跃天数：`byDay` 里条数 > 0 的那几天（缺的日子根本没进数组，所以不必补 0）。 */
const activeDayCount = (view) => (Array.isArray(view?.byDay) ? view.byDay : [])
  .filter((row) => row && Number.isSafeInteger(row.count) && row.count > 0).length

/** 「最忙的月份」：与 `monthCounts()` 同一个口径（它已经把 `known` 标好了）。 */
const busiestMonth = (view) => {
  let best = null
  for (const row of monthCounts(view)) {
    if (!row.known || row.count <= 0) continue
    if (!best || row.count > best.count) best = row
  }
  return best
}

/** 「最常聊的钟点」：`byHour` 全 0 时返回 `null`（没有这份数据，不是「凌晨最忙」）。 */
const busiestHour = (view) => {
  const hours = Array.isArray(view?.byHour) ? view.byHour : []
  let best = null
  for (let hour = 0; hour < hours.length; hour += 1) {
    const count = Number(hours[hour]) || 0
    if (count > 0 && (!best || count > best.count)) best = { hour, count }
  }
  return best
}

/**
 * 一屏数字卡（落到面板上就是一行 4~5 张）。
 *
 * @param {object} props
 * @param {object} props.view 单人 / 双人的那一份 view（双人时 `total` 缺省只有 `byDay`）
 * @param {object} [props.summary] 双人报告的 `dualSummary()`（有就用它的两个数）
 */
export function AnnualHighlights({ view, summary }) {
  const month = busiestMonth(view)
  const day = busiestDay(view?.byDay)
  const hour = busiestHour(view)
  const days = activeDayCount(view)
  const mine = summary?.aCount ?? view?.mine
  const theirs = summary?.bCount ?? view?.theirs
  const cards = [
    {
      key: 'total',
      label: '这一年一共',
      value: Number.isSafeInteger(view?.total) ? String(view.total) : '—',
      tone: Number.isSafeInteger(view?.total) ? 'normal' : 'unknown',
    },
    { key: 'mine', label: '我发的', value: Number.isSafeInteger(mine) ? String(mine) : '—', tone: Number.isSafeInteger(mine) ? 'normal' : 'unknown' },
    { key: 'theirs', label: '对方发的', value: Number.isSafeInteger(theirs) ? String(theirs) : '—', tone: Number.isSafeInteger(theirs) ? 'normal' : 'unknown' },
    { key: 'days', label: '有几天聊过', value: days > 0 ? String(days) : '—', tone: days > 0 ? 'normal' : 'unknown' },
    {
      key: 'month',
      label: '最热闹的月份',
      value: month ? `${month.month} 月` : '—',
      hint: month ? `${month.count} 条` : '',
      tone: month ? 'normal' : 'unknown',
    },
    {
      key: 'day',
      label: '最活跃的一天',
      value: day ? day.key.slice(5).replace('-', '/') : '—',
      hint: day ? `${day.count} 条` : '',
      tone: day ? 'normal' : 'unknown',
    },
    {
      key: 'hour',
      label: '最常聊的钟点',
      value: hour ? `${String(hour.hour).padStart(2, '0')}:00` : '—',
      hint: hour ? `${hour.count} 条` : '',
      tone: hour ? 'normal' : 'unknown',
    },
    {
      key: 'streak',
      label: '最长的连续',
      value: view?.longestStreak && view.longestStreak.days > 0 ? `${view.longestStreak.days} 天` : '—',
      tone: view?.longestStreak && view.longestStreak.days > 0 ? 'normal' : 'unknown',
    },
  ]
  return h('div', {
    className: 'wl-annual-highlights',
    'data-unknown-total': Number.isSafeInteger(view?.total) ? undefined : 'true',
  },
    cards.map((card) => h('div', {
      key: card.key,
      className: 'wl-annual-highlight',
      'data-card': card.key,
      'data-tone': card.tone,
    },
      h('span', { className: 'wl-annual-highlight-value' }, card.value),
      h('span', { className: 'wl-annual-highlight-label' }, card.label),
      card.hint ? h('span', { className: 'wl-annual-highlight-hint' }, card.hint) : null)))
}

/** 每小时的分布（WeFlow 的场景卡里有「深夜」这一页；这里画成一张表，**不**再画一张柱图）。
 *
 * 为什么是表而不是第二、第三张柱图：这一页已经有一张「每月聊了多少」的柱图（那是主体），
 * 再叠两张柱子会让一屏里全是同一种图形、反而看不出差别；而「几点最热闹」本来就是一个
 * 前几名的问题——列前 5 名就够读，也用不着 24 格的横轴。
 */
export function HourlyBlock({ view }) {
  const hours = Array.isArray(view?.byHour) ? view.byHour : []
  const total = hours.reduce((sum, count) => sum + (Number(count) || 0), 0)
  if (total === 0) return null
  const ranked = hours
    .map((count, hour) => ({ hour, count: Number(count) || 0 }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count || a.hour - b.hour)
    .slice(0, 5)
  const top = ranked[0]?.count || 1
  return h(Block, {
    title: '一天里什么时候最热闹',
    caption: `最常是 ${String(ranked[0].hour).padStart(2, '0')}:00 前后（${ranked[0].count} 条）`,
    className: 'wl-annual-hours',
  },
    h('ol', { className: 'wl-annual-hours-list' },
      ranked.map((row) => h('li', {
        key: row.hour,
        className: 'wl-annual-hours-row',
        'data-hour': String(row.hour),
        'data-count': String(row.count),
      },
        h('span', { className: 'wl-annual-hours-label' }, `${String(row.hour).padStart(2, '0')}:00`),
        h('span', { className: 'wl-annual-hours-bar', 'aria-hidden': 'true' },
          h('span', {
            className: 'wl-annual-hours-fill',
            style: { width: `${Math.max(2, Math.round((row.count / top) * 100))}%` },
          })),
        h('span', { className: 'wl-annual-hours-count' }, String(row.count))))))
}

/** 一周七天的分布：哪几天话最多（同样是一张表，理由同上）。 */
export function WeekdayBlock({ view }) {
  const counts = Array.isArray(view?.byWeekday) ? view.byWeekday : []
  const total = counts.reduce((sum, count) => sum + (Number(count) || 0), 0)
  if (total === 0) return null
  const labels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const ranked = counts
    .map((count, index) => ({ index, count: Number(count) || 0 }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count || a.index - b.index)
  const top = ranked[0]?.count || 1
  return h(Block, {
    title: '一周里哪几天话多',
    caption: `${labels[ranked[0].index]}最多（${ranked[0].count} 条）`,
    className: 'wl-annual-weekday',
  },
    h('ol', { className: 'wl-annual-hours-list' },
      ranked.map((row) => h('li', {
        key: row.index,
        className: 'wl-annual-hours-row',
        'data-weekday': labels[row.index],
        'data-count': String(row.count),
      },
        h('span', { className: 'wl-annual-hours-label' }, labels[row.index] ?? String(row.index)),
        h('span', { className: 'wl-annual-hours-bar', 'aria-hidden': 'true' },
          h('span', {
            className: 'wl-annual-hours-fill',
            style: { width: `${Math.max(2, Math.round((row.count / top) * 100))}%` },
          })),
        h('span', { className: 'wl-annual-hours-count' }, String(row.count))))))
}

/**
 * 单人报告的一屏。
 *
 * @param {object} props
 * @param {object} props.view `reports.annual` 的那一份（`reports-data.js` 归一过）
 * @param {() => void} [props.onExport] 导出长图；不给就不画那个按钮
 * @param {boolean} [props.busy]
 * @param {Function} [props.chart] 画「每月聊了多少」的那个组件（缺省是 `charts.js` 的 `BarChart`）
 *   —— 导出长图时换成**画成像素**的那一份（`svg-canvas.js`），其余一字不改。
 */
export function AnnualBody({ view, onExport, busy, chart }) {
  return h('div', { className: 'wl-annual-body', 'data-report': 'annual', 'data-year': String(view?.year ?? '') },
    h(YearHeadline, { view }),
    // 一屏数字（WeFlow 的场景卡里那些数字）：先回答「这一年有多少」。
    h(AnnualHighlights, { view }),
    h(Heatmap, { byDay: view.byDay, year: view.year }),
    h(MonthBlock, { view, chart }),
    h(HourlyBlock, { view }),
    h(WeekdayBlock, { view }),
    h(WordBlock, {
      view,
      leftLabel: '我',
      rightLabel: '对方',
      words: view.topWords,
    }),
    h(ContactsBlock, { view }),
    h(StreakBlock, { view }),
    h(HonestyBlock, { view }),
    typeof onExport === 'function'
      ? h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'export',
        disabled: busy === true,
        onClick: onExport,
      }, busy === true ? '正在导出…' : '导出长图')
      : null)
}

/**
 * 双人报告的一屏：我和 TA 这一年。
 *
 * @param {object} props
 * @param {object} props.view `reports.dual` 的那一份
 * @param {object} [props.summary] `dualSummary()` 的结论（页面算好；不给就按 view 现算）
 * @param {() => void} [props.onExport]
 * @param {boolean} [props.busy]
 * @param {Function} [props.chart] 同 `AnnualBody`（导出长图时换成画像素的那一份）
 */
export function DualBody({ view, summary, onExport, busy, chart }) {
  const line = dualLine(summary ?? { aCount: view?.aCount, bCount: view?.bCount })
  const other = view?.isGroup ? '群里的其他人' : (view?.name || '对方')
  const mine = summary?.aCount ?? view?.aCount ?? null
  const theirs = summary?.bCount ?? view?.bCount ?? null
  return h('div', {
    className: 'wl-annual-body',
    'data-report': 'dual',
    'data-year': String(view?.year ?? ''),
    'data-talker': view?.talker ?? undefined,
  },
    h('p', { className: 'wl-annual-dual-title' }, `我和 ${other} 的 ${view?.year ?? ''} 年`),
    h('div', { className: 'wl-annual-dual-counts' },
      h('div', { className: 'wl-annual-dual-side', 'data-side': 'mine' },
        h('span', { className: 'wl-annual-dual-value' }, mine === null ? '—' : String(mine)),
        h('span', { className: 'wl-annual-dual-label' }, '我')),
      h('div', { className: 'wl-annual-dual-side', 'data-side': 'theirs' },
        h('span', { className: 'wl-annual-dual-value' }, theirs === null ? '—' : String(theirs)),
        h('span', { className: 'wl-annual-dual-label' }, other))),
    h('p', { className: 'wl-annual-dual-line', 'data-tone': line.tone }, line.text),
    // 双人也给一屏数字：两个大数已经在上面，这里给「这一年一共 / 有几天聊过 / 最热闹的月…」。
    h(AnnualHighlights, { view, summary }),
    h(Heatmap, { byDay: view.byDay, year: view.year }),
    h(HourlyBlock, { view }),
    h(WeekdayBlock, { view }),
    h(WordBlock, {
      view,
      leftLabel: '我',
      rightLabel: other,
      // 「共同话题」**只**取 summary 的那一份：`summary.commonWords` 为空就是「没有共同话题」，
      // 不能回落到 view 里的别的词（那是单人报告的热词，「共同」两个字就不成立了）。
      words: Array.isArray(summary?.commonWords) ? summary.commonWords : view.commonWords,
      emptyText: '这一年你们没有都原样说过的整句。',
    }),
    h(StreakBlock, { view }),
    h(HonestyBlock, { view }),
    typeof onExport === 'function'
      ? h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'export',
        disabled: busy === true,
        onClick: onExport,
      }, busy === true ? '正在导出…' : '导出长图')
      : null)
}

// ---------------------------------------------------------------------------
// 测试钩子（与 `analytics-blocks.js` 末尾同一个做法）：
// 渲染冒烟用的状态桩**不保存挂载之后的 `setState`**（见 `src/live/state.js` 文件头），
// 「选完年份之后那一屏长什么样」从页面的树里根本走不到。把这一屏按值交出去，冒烟直接喂它。
// 宿主不认识这个字段，也不会用它。
// ---------------------------------------------------------------------------
export const ANNUAL_TEST_HOOKS = Object.freeze({
  AnnualBody,
  DualBody,
  Heatmap,
  WordCloud,
  Block,
  /** 一屏数字（WeFlow 的场景卡）。 */
  AnnualHighlights,
  /** 每小时 / 星期几的分布。 */
  HourlyBlock,
  WeekdayBlock,
})
