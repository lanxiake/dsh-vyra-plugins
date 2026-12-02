// 聊天分析页的三张图：**柱、折线、环**。全部手写 SVG，不引任何图表库。
//
// 为什么不引库：这个插件的产物是一个封闭的 `client.js`（宿主不提供任何图表依赖），
// 而三张图要的东西一共就三样：一组矩形、一条折线、一个圆环。一个库带来的是几百 KB 与
// 一整套自己的主题系统——那恰好是本页最难对的那件事（亮暗两套主题要同时读得清）。
//
// ## 规矩
//
//   1. **只用 DSH 主题令牌**（`--dsw-alias-*`），不写字面色值。同一段 SVG 在亮、暗主题下
//      都由宿主决定颜色，本文件不认「当前是哪一套」。所以 `fill` / `stroke` 一律写
//      `var(--dsw-alias-…)`——SVG 的呈现属性也认 CSS 变量。
//   2. **没有数据就什么都不画**（返回 `null`），由页面画「这段时间没有消息」。
//      画一个空坐标轴出来，看起来像「有数据、只是很小」，那是另一种撒谎。
//   3. **`null` 不等于 0**：调用方传进来的每个点都是数字（`analytics.js` 已把坏值兜成
//      0、把「不知道」留在 `total` 上）。图上不出现「不知道」的点——那种情况由页面的
//      「这次没扫全」那一句负责说。
//   4. **可读**：`role` / `aria-label` 与一个 `<title>`，屏幕阅读器读得到「哪一天几条」；
//      每根柱、每个扇区都有自己的 `<title>`，鼠标停上去能看到确切数字。
//   5. 图是**装饰性的**（数据在同一屏的文字里都有），所以 `aria-hidden` 只给那些没有
//      文字价值的辅助线（网格、坐标轴）。
import { h } from '../react.js'

/** 图表的默认尺寸（`viewBox` 的宽高，渲染时由 CSS 缩放）。 */
const BAR_HEIGHT = 120
const LINE_HEIGHT = 140
const DONUT_SIZE = 160

/**
 * 图表系列的颜色轮转。
 *
 * ## 照 WeFlow 源码（2026-12-02）
 *
 * `wechat-assistant/app/src/pages/AnalyticsPage.tsx` 里的 `getChartTheme()` 给了
 * 一套明确的色值：主色是**微信绿**，发送用微信绿、接收用微信蓝。
 * 之前我用的是主题的品牌色（偏蓝），所以两边的图表看起来不像同一种东西。
 *
 * 这里不写死那些十六进制（深色主题下会崩），改用 `--wl-chart-*` 令牌——
 * 它们在 styles.css 里由主题令牌用 color-mix 合成，色相落在微信绿/蓝那一片。
 *
 * 顺序与 WeFlow 的使用顺序一致：主色 → 接收蓝 → 高位橙 → 尖峰红。
 */
const SERIES_COLORS = [
  'var(--wl-chart-primary)',      // 微信绿：主序列、柱、折线
  'var(--wl-chart-received)',     // 蓝色：接收 / 第二序列
  'var(--wl-chart-high)',         // 橙：高位
  'var(--wl-chart-spike)',        // 红：尖峰
  'var(--wl-chart-primary)',      // 第 5 项起循环回主色（WeFlow 的柱图只有一种色）
  'var(--wl-chart-received)',
]

/**
 * 数值 → 非负有限数（`NaN` / `Infinity` / 字符串一律当 0，且**不抛**：一张图不该让整页白屏）。
 * 页面上的确切数字由文字负责，图只负责形状。
 */
function amount(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : 0
}

/** 把一组数按比例映射到一段像素长度；全 0 时一律 0（不画「满格」）。 */
function scaleOf(values, span) {
  const max = values.reduce((best, one) => (one > best ? one : best), 0)
  if (max <= 0) return () => 0
  return (value) => (amount(value) / max) * span
}

/** 一段折线 / 柱子的路径点数上限：超了就只画最近的（与 `fillDaily` 的护栏同义）。 */
const MAX_POINTS = 120

/**
 * 柱状图：**每格一根**（时间轴上等距）。最近的一根用品牌色，其余用中性色——
 * 「最近的那天」是用户最想看的，用颜色而不是再画一个箭头去指它。
 *
 * @param {object} props
 * @param {Array<{ label: string, value: number, title?: string }>} props.bars
 * @param {string} [props.label] 屏幕阅读器读的那一句（「最近 7 天每天的消息条数」）
 * @param {number} [props.height]
 */
export function BarChart({ bars, label, height = BAR_HEIGHT }) {
  const rows = (Array.isArray(bars) ? bars : [])
    .filter((row) => row && typeof row === 'object')
    .slice(-MAX_POINTS)
  if (rows.length === 0) return null
  const values = rows.map((row) => amount(row.value))
  const gap = rows.length > 40 ? 0.6 : rows.length > 14 ? 1 : 2
  const width = 100
  const slot = width / rows.length
  const bar = Math.max(0.6, slot - gap)
  const scale = scaleOf(values, height)
  const last = rows.length - 1
  return h('svg', {
    className: 'wl-chart wl-chart-bar',
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': label || '柱状图',
    'data-points': String(rows.length),
  },
    h('title', null, label || '柱状图'),
    // 基线：没有它，零值的那几天看起来像「图坏了」。
    h('line', {
      className: 'wl-chart-axis',
      x1: 0,
      x2: width,
      y1: height,
      y2: height,
      'aria-hidden': 'true',
    }),
    rows.map((row, index) => {
      const value = values[index]
      const size = value > 0 ? Math.max(1, scale(value)) : 0
      return h('rect', {
        key: `${row.label ?? index}`,
        className: 'wl-chart-bar-rect',
        x: index * slot + (slot - bar) / 2,
        y: height - size,
        width: bar,
        height: size,
        'data-day': row.label ?? '',
        'data-value': String(value),
        'data-latest': index === last ? 'true' : undefined,
      }, h('title', null, row.title ?? `${row.label ?? ''}：${value} 条`))
    }))
}

/**
 * 折线图：一条折线 + 底下那一片淡色（面积）。点很少（「今天」只有一个点）时**画圆点**，
 * 否则一条只有一个点的折线什么也看不见。
 *
 * @param {object} props
 * @param {Array<{ label: string, value: number, title?: string }>} props.points
 * @param {string} [props.label]
 * @param {number} [props.height]
 */
export function LineChart({ points, label, height = LINE_HEIGHT }) {
  const rows = (Array.isArray(points) ? points : [])
    .filter((row) => row && typeof row === 'object')
    .slice(-MAX_POINTS)
  if (rows.length === 0) return null
  const values = rows.map((row) => amount(row.value))
  const width = 100
  const pad = 4
  const inner = height - pad * 2
  const scale = scaleOf(values, inner)
  const step = rows.length > 1 ? width / (rows.length - 1) : 0
  const coords = values.map((value, index) => {
    const x = rows.length > 1 ? index * step : width / 2
    // 值为 0 的点贴在基线上（不是悬空），否则「那天没有消息」看起来像「漏了一天」。
    const y = height - pad - scale(value)
    return { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)), value }
  })
  const line = coords.map((one) => `${one.x},${one.y}`).join(' ')
  const area = `0,${height - pad} ${line} ${width},${height - pad}`
  return h('svg', {
    className: 'wl-chart wl-chart-line',
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': label || '折线图',
    'data-points': String(rows.length),
  },
    h('title', null, label || '折线图'),
    h('line', {
      className: 'wl-chart-axis',
      x1: 0,
      x2: width,
      y1: height - pad,
      y2: height - pad,
      'aria-hidden': 'true',
    }),
    h('polygon', { className: 'wl-chart-area', points: area, 'aria-hidden': 'true' }),
    h('polyline', { className: 'wl-chart-line-path', points: line, 'aria-hidden': 'true' }),
    rows.length === 1
      ? h('circle', { className: 'wl-chart-dot', cx: coords[0].x, cy: coords[0].y, r: 1.6 },
        h('title', null, rows[0].title ?? `${rows[0].label ?? ''}：${values[0]} 条`))
      : coords.map((one, index) => h('circle', {
        key: `${rows[index].label ?? index}`,
        className: 'wl-chart-dot',
        cx: one.x,
        cy: one.y,
        r: rows.length > 40 ? 0.5 : 1,
        'data-day': rows[index].label ?? '',
        'data-value': String(one.value),
      }, h('title', null, rows[index].title ?? `${rows[index].label ?? ''}：${one.value} 条`))))
}

/** 环形图里的一段弧（起始角 → 结束角，从 12 点方向顺时针）。 */
function arcPath(cx, cy, radius, inner, from, to) {
  // 满圆会被画成一条「起点=终点」的弧（`A` 指令在 360° 时什么都不画），单独处理。
  const full = to - from >= Math.PI * 2 - 1e-9
  const point = (angle, r) => [cx + Math.sin(angle) * r, cy - Math.cos(angle) * r]
  const large = to - from > Math.PI ? 1 : 0
  const end = full ? from + Math.PI * 2 - 1e-6 : to
  const [x1, y1] = point(from, radius)
  const [x2, y2] = point(end, radius)
  const [x3, y3] = point(end, inner)
  const [x4, y4] = point(from, inner)
  return [
    `M ${x1.toFixed(3)} ${y1.toFixed(3)}`,
    `A ${radius} ${radius} 0 ${large} 1 ${x2.toFixed(3)} ${y2.toFixed(3)}`,
    `L ${x3.toFixed(3)} ${y3.toFixed(3)}`,
    `A ${inner} ${inner} 0 ${large} 0 ${x4.toFixed(3)} ${y4.toFixed(3)}`,
    'Z',
  ].join(' ')
}

/**
 * 环形图（类型占比）。`slices` 是 `analytics.js` 的 `donutSlices()` 给的那一份：
 * 已经按条数降序、超上限时合成了一块**真实的**「其它」。
 *
 * 中间那一块留给总数（`center`）——环形的内圈空着正好是「一共多少」的位置。
 *
 * @param {object} props
 * @param {Array<{ key: string, name: string, count: number }>} props.slices
 * @param {string} [props.label]
 * @param {{ value: string, caption: string }} [props.center]
 * @param {number} [props.size]
 */
export function DonutChart({ slices, label, center, size = DONUT_SIZE }) {
  const rows = (Array.isArray(slices) ? slices : [])
    .filter((row) => row && typeof row === 'object' && amount(row.count) > 0)
  const total = rows.reduce((sum, row) => sum + amount(row.count), 0)
  if (total <= 0) return null
  const radius = size / 2
  const outer = radius - 1
  const inner = radius * 0.62
  const cx = radius
  const cy = radius
  let cursor = 0
  const arcs = rows.map((row, index) => {
    const span = (amount(row.count) / total) * Math.PI * 2
    const from = cursor
    cursor += span
    const value = amount(row.count)
    const percent = Math.round((value / total) * 1000) / 10
    return {
      key: `${row.key ?? index}`,
      name: String(row.name ?? row.key ?? ''),
      value,
      percent,
      path: arcPath(cx, cy, outer, inner, from, cursor),
      // 颜色按**扇区序号**轮转：同一批数据每次画出来的颜色一样（`donutSlices` 已排序）。
      color: SERIES_COLORS[index % SERIES_COLORS.length],
    }
  })
  return h('svg', {
    className: 'wl-chart wl-chart-donut',
    viewBox: `0 0 ${size} ${size}`,
    role: 'img',
    'aria-label': label || '环形图',
    'data-slices': String(arcs.length),
  },
    h('title', null, label || '环形图'),
    arcs.map((one) => h('path', {
      key: one.key,
      className: 'wl-chart-slice',
      d: one.path,
      fill: one.color,
      'data-name': one.name,
      'data-value': String(one.value),
    }, h('title', null, `${one.name}：${one.value} 条（${one.percent}%）`))),
    center && center.value
      ? h('text', {
        className: 'wl-chart-donut-value',
        x: cx,
        y: cy + 1,
        'text-anchor': 'middle',
        'dominant-baseline': 'middle',
      }, center.value)
      : null,
    center && center.caption
      ? h('text', {
        className: 'wl-chart-donut-caption',
        x: cx,
        y: cy + radius * 0.26,
        'text-anchor': 'middle',
        'dominant-baseline': 'middle',
      }, center.caption)
      : null)
}

/**
 * 环形图的图例：颜色块 + 名字 + 条数与占比。**图上读不出的数字在这里读**——
 * 三五个扇区超过 90° 的都分得清，3% 那块只有靠图例才认得出是哪一个。
 */
export function ChartLegend({ slices }) {
  const rows = (Array.isArray(slices) ? slices : [])
    .filter((row) => row && typeof row === 'object' && amount(row.count) > 0)
  const total = rows.reduce((sum, row) => sum + amount(row.count), 0)
  if (total <= 0) return null
  return h('ul', { className: 'wl-chart-legend' },
    rows.map((row, index) => {
      const value = amount(row.count)
      const percent = Math.round((value / total) * 1000) / 10
      return h('li', {
        key: `${row.key ?? index}`,
        className: 'wl-chart-legend-row',
        'data-series': String(row.key ?? index),
      },
        h('span', {
          className: 'wl-chart-swatch',
          style: { background: SERIES_COLORS[index % SERIES_COLORS.length] },
          'aria-hidden': 'true',
        }),
        h('span', { className: 'wl-chart-legend-name' }, String(row.name ?? row.key ?? '')),
        h('span', { className: 'wl-chart-legend-value' }, `${value} 条 · ${percent}%`))
    }))
}

/** 图例与环共用同一套颜色轮转（两处各写一遍就会错位）。 */
export const CHART_COLORS = SERIES_COLORS
