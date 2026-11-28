// 聊天分析页的**展示件**：欢迎页、结果区，以及结果区下面的四块。
//
// 为什么单独一个文件：页面（`pages/analytics/index.js`）负责取数、换范围、排除这些
// 「点一下之后发生什么」；这一份只负责**把一份已经算好的 view 画出来**。分开之后：
//
//   * 结果区是纯函数 `(view, …) => 元素`，渲染冒烟可以直接喂它一份数据，验「100 条时
//     画出来的是什么」——而桩不保存挂载之后的状态（`src/live/state.js` 文件头），从页面
//     的树里根本拿不到结果区；
//   * 页面里的 `if` 只剩「加载中 / 失败 / 欢迎 / 结果」四档，而**判定**在
//     `lib/live/analytics.js` 的 `pageStage()`——这一层不判，只画。
//
// 文案与数字全部来自 `lib/live/analytics.js` 的纯函数（`totalNote` / `splitLine` /
// `stampText` / `cacheMismatch` / `exclusionNote`）：这一层不自己算数、也不自己造话。
import { h } from '../react.js'
import { PRESET_LABELS, rangeLabel } from '../../../lib/live/time-range.js'
import {
  DEGRADED_COPY,
  TOP_ROWS,
  cacheMismatch,
  contactLabel,
  donutSlices,
  exclusionNote,
  fillDaily,
  splitLine,
  stampText,
  totalNote,
} from '../../../lib/live/analytics.js'
import { EmptyState, FailureReport } from '../report.js'
import { Avatar, displayName } from './conversation-rows.js'
import { TimeRangePicker } from './resources-grid.js'
import { ChartLegend, DonutChart, LineChart } from './charts.js'

/** 每日曲线最多画多少天（与 `lib/live/analytics.js` 的 `fillDaily` 护栏同一个数）。 */
const DAILY_MAX = 62

// ---------------------------------------------------------------------------
// 欢迎页
// ---------------------------------------------------------------------------

/**
 * 欢迎页：**先说「上次分析于 X」，再给两个按钮**。
 *
 * 「载入缓存」只在真有缓存时才有意义（`cached` 为 `null` 时那个按钮不画——一个点了
 * 只会说「没有缓存」的按钮，比没有糟）。
 */
export function WelcomeBody({ cached, busy, range, onLoad, onFresh, onRange }) {
  const stamp = stampText(cached?.savedAt)
  const stale = cacheMismatch(cached, range, [])
  return h('div', { className: 'wl-analytics-welcome', 'data-has-cache': cached ? 'true' : 'false' },
    h('p', { className: 'wl-analytics-welcome-title' },
      cached && stamp ? `上次分析于 ${stamp}` : '还没有分析过'),
    cached
      ? h('p', { className: 'wl-analytics-welcome-sub' },
        cached.range?.startDay
          ? `范围：${cached.range.startDay} 至 ${cached.range.endDay}`
          : '范围：未知',
        Array.isArray(cached.excluded) && cached.excluded.length
          ? ` · 排除了 ${cached.excluded.length} 个会话`
          : '')
      : h('p', { className: 'wl-analytics-welcome-sub' },
        '分析会把本机的聊天记录扫一遍，生成总数、每日曲线、类型占比与联系人排行。'),
    stale.stale
      ? h('p', { className: 'wl-toolbar-note', role: 'status' }, stale.note)
      : null,
    h('div', { className: 'wl-analytics-welcome-actions' },
      cached
        ? h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'load-cache',
          disabled: busy,
          onClick: onLoad,
        }, '载入缓存')
        : null,
      h('button', {
        type: 'button',
        className: 'wl-button wl-button-primary',
        'data-action': 'fresh',
        disabled: busy,
        onClick: onFresh,
      }, busy ? '正在分析…' : (cached ? '新的分析' : '开始分析'))),
    h('div', { className: 'wl-res-toolbar wl-analytics-toolbar' },
      h(TimeRangePicker, {
        ...onRange,
        label: `${PRESET_LABELS[range.preset] ?? ''} · ${range.startDay} 至 ${range.endDay}`,
      })))
}

// ---------------------------------------------------------------------------
// 结果
// ---------------------------------------------------------------------------

/** 一行「我 / 对方 / 系统」，系统消息单独说。 */
export function SplitLine({ stats }) {
  return h('p', { className: 'wl-analytics-split', 'data-mine': String(stats.mine), 'data-theirs': String(stats.theirs) },
    splitLine(stats))
}

/** 一块图：标题 + 图 + （可选）图例。没有数据就返回 `null`（页面不画一个空坐标轴）。 */
export function ChartBlock({ title, caption, children, className }) {
  return h('section', { className: `wl-analytics-block ${className ?? ''}`.trim() },
    h('h3', { className: 'wl-analytics-block-title' }, title),
    caption ? h('p', { className: 'wl-analytics-block-caption' }, caption) : null,
    children)
}

/** 每日曲线：`fillDaily()` 把稀疏的日序列铺成连续自然日（缺的那天是**真的** 0）。 */
export function DailyBlock({ stats, range }) {
  const days = fillDaily(stats.byDay, {
    startDay: range?.startDay || undefined,
    endDay: range?.endDay || undefined,
    max: DAILY_MAX,
  })
  if (days.length === 0) {
    return h(ChartBlock, { title: '每天聊了多少', className: 'wl-analytics-daily' },
      h('p', { className: 'wl-analytics-empty-note' }, '这段时间没有可画的日子。'))
  }
  const bars = days.map((row) => ({
    label: row.day,
    value: row.count,
    title: `${row.day}：${row.count} 条`,
  }))
  const peak = days.reduce((best, row) => (row.count > best.count ? row : best), days[0])
  return h(ChartBlock, {
    title: '每天聊了多少',
    caption: days.length > 1 ? `最多的一天是 ${peak.day}（${peak.count} 条）` : '',
    className: 'wl-analytics-daily',
  },
    h(LineChart, { points: bars, label: `每天的消息条数（${days.length} 天）` }))
}

/** 类型占比：环 + 图例（图上认不出的那几块，图例认得出）。 */
export function TypeBlock({ stats }) {
  const slices = donutSlices(stats.byType, { limit: 6 })
  if (slices.length === 0) {
    return h(ChartBlock, { title: '聊的是什么', className: 'wl-analytics-types' },
      h('p', { className: 'wl-analytics-empty-note' }, '这段时间没有可分类的消息。'))
  }
  const sum = slices.reduce((total, row) => total + row.count, 0)
  return h(ChartBlock, { title: '聊的是什么', className: 'wl-analytics-types' },
    h('div', { className: 'wl-analytics-donut-wrap' },
      h(DonutChart, {
        slices,
        label: `消息类型占比（${slices.length} 类）`,
        center: { value: String(sum), caption: '条' },
      }),
      h(ChartLegend, { slices })))
}

/** 联系人排行：前 10 个，每行一个「排除」。 */
export function RankBlock({ stats, busy, onExclude }) {
  const rows = stats.topContacts.slice(0, TOP_ROWS)
  if (rows.length === 0) {
    return h(ChartBlock, { title: '跟谁聊得最多', className: 'wl-analytics-rank' },
      h('p', { className: 'wl-analytics-empty-note' }, '这段时间还没有联系人排行。'))
  }
  const top = rows[0].count || 1
  return h(ChartBlock, {
    title: '跟谁聊得最多',
    caption: stats.topContactsPartial ? '这里只列了前 10 个，还有更多。' : '',
    className: 'wl-analytics-rank',
  },
    h('ol', { className: 'wl-analytics-rank-list' },
      rows.map((row) => {
        const label = contactLabel(row)
        return h('li', {
          key: row.talker,
          className: 'wl-analytics-rank-row',
          'data-talker': row.talker,
          'data-count': String(row.count),
        },
          h(Avatar, { name: displayName(row), talker: row.talker }),
          h('span', { className: 'wl-analytics-rank-name', title: label.title }, label.text),
          h('span', { className: 'wl-analytics-rank-bar', 'aria-hidden': 'true' },
            h('span', {
              className: 'wl-analytics-rank-fill',
              style: { width: `${Math.max(2, Math.round((row.count / top) * 100))}%` },
            })),
          h('span', { className: 'wl-analytics-rank-count' }, String(row.count)),
          h('button', {
            type: 'button',
            className: 'wl-analytics-exclude',
            'data-action': 'exclude',
            'data-talker': row.talker,
            title: `排除「${label.text}」，所有数字里都不再算它`,
            disabled: busy,
            onClick: () => onExclude(row.talker),
          }, '排除'))
      })))
}

/**
 * 已经排除的那几家：一行一家 + 「恢复」。排除了就**必须**能在页面上撤回。
 *
 * `stats.degraded` 为真时（按会话的拆分没拿到，曲线没扣）那一句**单独画一行**并带
 * `data-degraded="true"`——它拼在 `exclusionNote()` 里就已经在后一个句号之后了，
 * 这里只是让它不被「已排除 1 个会话，少了 20 条」这半句盖过去。
 */
export function ExcludedBlock({ stats, busy, onRestore }) {
  const list = Array.isArray(stats.excluded) ? stats.excluded : []
  if (list.length === 0) return null
  const note = exclusionNote(stats)
  return h('section', {
    className: 'wl-analytics-block wl-analytics-excluded',
    'data-excluded': String(list.length),
    'data-degraded': stats.degraded === true ? 'true' : undefined,
  },
    h('h3', { className: 'wl-analytics-block-title' }, '已排除'),
    h('p', { className: 'wl-analytics-block-caption' }, note),
    stats.degraded === true
      ? h('p', { className: 'wl-toolbar-note', role: 'status', 'data-degraded': 'true' },
        `${DEGRADED_COPY}每日曲线与两张直方图里还留着它的条数。`)
      : null,
    h('ul', { className: 'wl-analytics-excluded-list' },
      list.map((talker) => h('li', { key: talker, className: 'wl-analytics-excluded-row', 'data-talker': talker },
        h('span', { className: 'wl-analytics-excluded-name', title: talker }, talker),
        h('button', {
          type: 'button',
          className: 'wl-analytics-exclude',
          'data-action': 'restore',
          'data-talker': talker,
          disabled: busy,
          onClick: () => onRestore(talker),
        }, '恢复')))))
}


export function ResultBody({ view, range, busy, onExclude, onRestore, requeryError, onRetry }) {
  const stats = view.stats
  // 结果区画的是 `view.range`（这份数字属于哪一段）；`range` 是**现在选着的**那一段。
  // 两者不一样时（刚换了范围、新结果还没回来），把这件事说在结果区**里面**——只画在欢迎页
  // 就等于让旧数字戴着新范围的标签（终审 C4）。
  //
  // 判「是不是同一段」用**下界**比：`end` 对「今天」这种范围会跟着秒走（见 `time-range.js`），
  // 拿 `start`/`end` 一起比会把「同一段」说成「换了一段」。排除表同理不存在，不参与对账。
  const sameRange = Boolean(range) && Boolean(view.range) && range.start === view.range.start
  // `cacheMismatch` 收的是「缓存那一份」的形状（`{ range, excluded }`）：这里给它一个只有范围的
  // 壳，排除表不参与（结果区里那几行已经自己说过「已排除」）。`end` 减 1 抵消「今天」的闭区间。
  const stale = !sameRange && view.range && range
    ? cacheMismatch(
      { range: view.range, excluded: [] },
      { start: range.start, end: range.end - 1, startDay: range.startDay, endDay: range.endDay },
      [],
      { where: 'result' },
    )
    : { stale: false, note: '' }
  return h('div', { className: 'wl-analytics-result', 'data-status': 'ready' },
    h('p', { className: 'wl-res-count', 'data-total': stats.total === null ? 'unknown' : String(stats.total) },
      totalNote(stats)),
    view.completeness?.complete === false
      ? h('p', { className: 'wl-res-skipped', role: 'status', 'data-complete': 'false' },
        view.completeness.note)
      : null,
    view.cacheError
      ? h('p', { className: 'wl-toolbar-note', role: 'status' },
        `这次统计出来了，但没存下来（${view.cacheError}），所以下次进来看不到「上次分析于」。`)
      : null,
    // 换了范围、还没重扫完：旧结果留在屏幕上，但**要说清它是旧范围的**。
    stale.stale && range
      ? h('p', { className: 'wl-toolbar-note', role: 'status', 'data-stale-range': rangeLabel(view.range) },
        stale.note)
      : null,
    // 重扫失败：上面的数字是**上一次**的，原因单独一句（不把已经看到的换成一个失败块）。
    requeryError
      ? h('div', { className: 'wl-analytics-requery', 'data-requery': 'error' },
        h(FailureReport, {
          error: requeryError,
          onRetry,
          retryLabel: '重试',
          className: 'wl-report-inline',
          title: '这次没扫成，上面是上一次的结果',
        }))
      : null,
    h('p', { className: 'wl-toolbar-note', 'data-range-label': rangeLabel(view.range) }, rangeLabel(view.range)),
    h(SplitLine, { stats }),
    h(DailyBlock, { stats, range }),
    h(TypeBlock, { stats }),
    h(RankBlock, { stats, busy, onExclude }),
    h(ExcludedBlock, { stats, busy, onRestore }))
}

// ---------------------------------------------------------------------------
// 测试钩子：让渲染冒烟**直接喂一份 view** 给结果区。
//
// 为什么要它：`test/live/analytics-page.mjs` 用的是很薄的状态桩（没有 DOM、没有 ref，
// 也**不保存挂载之后的 `setState`**——见 `src/live/state.js` 文件头）。于是「点完『新的
// 分析』之后再画一遍结果」在这套桩里根本走不到：页面永远停在欢迎页。而结果区长什么样
// （100 条时画几块图、`total: null` 时不报数字、排除之后每家都不见了）恰恰是这一页最该
// 验的东西。所以把结果区**按值交出去**，冒烟直接调它。
//
// 与 `src/live/navigate.js` 的 `NAVIGATION_TEST_HOOKS` 同一个做法：一个冻结的对象挂在
// 模块上，**不改任何运行时行为**（宿主不认识这个字段，也不会用它）。
// ---------------------------------------------------------------------------
export const ANALYTICS_TEST_HOOKS = Object.freeze({
  /** 结果区（`(view, …) => 元素`）。 */
  ResultBody,
  /** 欢迎页。 */
  WelcomeBody,
})
