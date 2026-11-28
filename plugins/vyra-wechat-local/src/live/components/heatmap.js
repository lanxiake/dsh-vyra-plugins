// 年度报告的**热力图**：一年 12 个月，每天一格，颜色深浅表示那天聊了多少。
//
// 为什么不用 `charts.js` 的柱 / 折线 / 环：那三张图回答的是「一天一天的走势」与
// 「各占多少」。这一页要回答的是「这一年哪段时间最热闹」——371 个格子一眼扫过去，
// 比一条 365 个点的折线好在：折线会把「12 月 31 日」和「1 月 1 日」连在一起（年界
// 在这里是**故意**断开的——每一年的报告只画自己那一年），而格子按月分行，读起来就是
// 日历。`charts.js` 的 `BarChart` 仍然是「每月几条」那一块用的（本页没有重复造它）。
//
// ## 规矩
//
//   1. **只用 DSH 主题令牌**：四档深浅是 `--dsw-alias-brand-primary` 的四级透明度 +
//      `--dsw-alias-bg-layer-3` 的空格底色，亮暗主题都跟着宿主走。**不写字面色值。**
//   2. **没有消息的天画成空格**（`bg-layer-3`），**不画成最深的 0**：那两件事在视觉上
//      必须分得开——「那天没聊」与「那天聊了几句」。
//   3. **每一格都有 `<title>`**：颜色只给形状，确切数字由悬停与屏幕阅读器读。
//      整个图是 `role="img"` + 一句 `aria-label`，格子本身 `aria-hidden`（否则
//      371 个格子的朗读会把这一屏淹掉）。
//   4. 年份**不是**闰年时 2 月只有 28 格——按真实日历排，不按 31 格凑齐。
import { h } from '../react.js'
import { DAYS_IN_MONTH, MONTH_LABELS, heatLevel, heatmapCells } from '../../../lib/live/reports.js'

/**
 * @param {object} props
 * @param {Record<string, number>|Array<{day: string, count: number}>} props.byDay 侧车的每日数
 * @param {number} props.year 哪一年（决定 2 月有几天）
 * @param {string} [props.label]
 */
export function Heatmap({ byDay, year, label }) {
  const cells = heatmapCells(byDay)
  if (cells.length === 0) return null
  const counts = new Map(cells.map((cell) => [cell.key, cell.count]))
  const max = cells.reduce((top, cell) => Math.max(top, cell.count), 0)
  const months = Number.isInteger(year) ? DAYS_IN_MONTH(year) : Array(12).fill(31)
  const title = label || `${year ?? ''} 年每天的消息条数`.trim()
  const total = cells.reduce((sum, cell) => sum + cell.count, 0)

  return h('div', { className: 'wl-heatmap', 'data-heatmap-year': year === undefined ? undefined : String(year) },
    h('p', { className: 'wl-chart-caption', 'data-heatmap-days': String(cells.length) },
      `${cells.length} 天有消息 · 最多的一天 ${max} 条 · 共 ${total} 条`),
    h('div', {
      className: 'wl-heatmap-grid',
      role: 'img',
      'aria-label': `${title}：${cells.length} 天有消息，最多的一天 ${max} 条`,
    },
      months.map((days, index) => {
        const month = index + 1
        const row = []
        for (let day = 1; day <= days; day += 1) {
          const key = `${String(year ?? '').padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
          const count = counts.get(key) ?? 0
          row.push(h('span', {
            key,
            className: 'wl-heatmap-cell',
            'data-day': key,
            'data-count': String(count),
            'data-level': String(heatLevel(count, max)),
            'data-empty': count === 0 ? 'true' : undefined,
            title: count === 0 ? `${key}：没有消息` : `${key}：${count} 条`,
            'aria-hidden': 'true',
          }))
        }
        return h('div', { className: 'wl-heatmap-month', key: month, 'data-month': String(month) },
          h('span', { className: 'wl-heatmap-month-label', 'aria-hidden': 'true' }, MONTH_LABELS[index]),
          h('div', { className: 'wl-heatmap-days' }, row))
      })))
}
