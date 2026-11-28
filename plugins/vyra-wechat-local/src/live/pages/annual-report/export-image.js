// 年度报告的**长图导出**：把一屏数字画成一张 PNG（落在 `liveExportRoot()`，
// 位置来自 `lib/live/paths.js`——**Task 14 会把它改到 `~/Documents/微信 Live/`，
// 这里不拼路径，只调那个函数；真正写盘在 Host 的 `lib/live/export-file.js`**）。
//
// ## 为什么是 canvas 而不是「把 DOM 截成图」
//
// 截 DOM 要走 `html2canvas` 一类库（这个插件的产物是一个封闭的 `client.js`，宿主不给任何
// 截图依赖），而且截出来的是一屏滚动容器的当前可见部分——「长图」正是它最不擅长的。
// 这里换一条路：**把同一份数据按同一套规矩重画一遍**，画布高度随内容长。
//
// 这条路的代价是「两套画法」：屏幕上是 React + CSS，长图上是 canvas。防漂移的办法是
// **数据与文字只取一份**——数字、配色档位、排序、每一句话都来自 `lib/live/reports.js`
// 的纯函数（页面用的也是它们），这里只负责「把第 N 行画在第 Y 像素上」。
//
// ## 可测性
//
// 本文件**不碰 DOM**：画布、取色、编码、落盘都从参数注入（`createContext` / `encode` /
// `save`）。测试里给一个**记录调用**的假画布，就能验「画了几行、文字是什么、尺寸多少」，
// 而不需要 jsdom。真机上由页面注入 `<canvas>` + `canvas.toBlob` + 一个把字节交给
// `/api/wechat-live/export` 的函数。
//
// ## 颜色
//
// 画布不认 CSS 变量（`ctx.fillStyle = 'var(--dsw-…)'` 什么都不会画）。所以取色走
// `cssVar(name, fallback)`：真机上由页面用 `getComputedStyle` 读宿主当前主题下的实际值
// 传进来，亮 / 暗主题都跟着走；读不到时才用**兜底色**（只在导出那一张图里出现，
// 屏幕上永远不出现——屏幕上全是 CSS 变量）。
import {
  CONTACT_ROWS,
  WORD_ROWS,
  busiestDay,
  dualLine,
  heatLevel,
  heatmapCells,
  monthCounts,
  splitLine,
  streakText,
  wordRows,
  wordScale,
  wordTone,
  yearNote,
} from '../../../../lib/live/reports.js'

/** 长图的宽度（像素）。1080 是手机截图分享最常用的宽度。 */
export const EXPORT_WIDTH = 1080

/** 页边距与行距（都在 `EXPORT_WIDTH` 的坐标系里）。 */
const PAD = 56
const LINE = 34

/**
 * 画布取色用到的主题令牌 → 读不到时的兜底色（**只在导出图里**出现）。
 *
 * 兜底色选的是「亮暗都读得清」的中性值：深灰字 + 浅灰底。真机上永远读到宿主的真实值。
 */
export const EXPORT_TOKENS = Object.freeze({
  bg: ['--dsw-alias-bg-base', '#ffffff'],
  fg: ['--dsw-alias-label-primary', '#1f2328'],
  muted: ['--dsw-alias-label-secondary', '#57606a'],
  faint: ['--dsw-alias-label-tertiary', '#8b949e'],
  brand: ['--dsw-alias-brand-primary', '#2f6feb'],
  success: ['--dsw-alias-state-success-primary', '#1a7f37'],
  warn: ['--dsw-alias-state-warn-primary', '#9a6700'],
  error: ['--dsw-alias-state-error-primary', '#cf222e'],
  empty: ['--dsw-alias-bg-layer-3', '#eaeef2'],
})

/** 字号的几档（`report-block` 的标题 / 正文 / 小字 / 大标题）。 */
const TYPE = { title: 64, block: 34, body: 26, caption: 22 }

/** 短语云的五档字号（与 CSS 的 `[data-scale]` 对齐）。 */
const WORD_SIZES = [0, 24, 32, 44, 60, 80]

/** 热力图的四档浓度（与 CSS 的 `[data-level]` 对齐）。 */
const HEAT_ALPHA = [0, 0.22, 0.45, 0.72, 1]

/**
 * 一个「画板」：记录画了什么、往下走多少像素。**只依赖 ctx 的几个标准方法**
 * （`fillRect` / `fillText` / `measureText`），所以测试里可以用一个几百字的假对象顶上。
 *
 * 写成 `const` 而不是 `function`：注释紧贴非导出 `function` 是本仓库咬过人的那个坑
 * （见 `test/live/annual-report-page.mjs` 的源码门禁）。
 */
const createBoard = (ctx, { width, colors }) => {
  let y = PAD
  const api = {
    get y() { return y },
    width,
    /** 这一行写完还剩多少宽度（粗排用）。 */
    text(txt, x, size, color, { weight = '', align = 'left', baseline = 'top' } = {}) {
      ctx.fillStyle = color
      ctx.font = `${weight ? `${weight} ` : ''}${size}px sans-serif`.trim()
      ctx.textBaseline = baseline
      ctx.textAlign = align
      ctx.fillText(String(txt), x, y)
      return { width: ctx.measureText(String(txt)).width }
    },
    /** 换行写一段长文字（中文按字断开，英文按空格），返回写了几行。 */
    paragraph(txt, x, size, color, maxWidth, { lineHeight = Math.round(size * 1.5), weight = '' } = {}) {
      const text = String(txt ?? '')
      if (!text) return 0
      ctx.fillStyle = color
      ctx.font = `${weight ? `${weight} ` : ''}${size}px sans-serif`.trim()
      ctx.textBaseline = 'top'
      ctx.textAlign = 'left'
      const lines = []
      let current = ''
      for (const ch of text) {
        const next = current + ch
        if (ctx.measureText(next).width > maxWidth && current) {
          lines.push(current)
          current = ch
        } else {
          current = next
        }
      }
      if (current) lines.push(current)
      for (const line of lines) {
        ctx.fillText(line, x, y)
        y += lineHeight
      }
      return lines.length
    },
    rect(x0, y0, w, hgt, color) {
      ctx.fillStyle = color
      ctx.fillRect(x0, y0, w, hgt)
    },
    advance(px) { y += px },
    /** 一块的标题 + 一条分隔线。 */
    block(title, { first = false } = {}) {
      if (!first) y += 24
      api.text(title, PAD, TYPE.block, colors.fg, { weight: '600' })
      y += Math.round(TYPE.block * 1.5)
      ctx.fillStyle = colors.empty
      ctx.fillRect(PAD, y - 8, width - PAD * 2, 2)
      y += 8
    },
  }
  return api
}

/**
 * 把一屏报告画到「画板」上（不碰 DOM，只调 ctx 的标准方法）。
 *
 * @param {object} view `reports.annual` / `reports.dual` 归一后的那一份
 * @param {object} options
 * @param {object} options.ctx 画布上下文
 * @param {number} options.width
 * @param {Record<string, string>} options.colors 已经解析好的颜色（见 `resolveColors`）
 * @param {object} [options.summary] 双人报告的 `dualSummary()` 结论
 * @returns {{ height: number, title: string }}
 */
export function paintReport(view, { ctx, width = EXPORT_WIDTH, colors, summary }) {
  const board = createBoard(ctx, { width, colors })
  const dual = view?.talker !== undefined
  const other = view?.isGroup ? '群里的其他人' : (view?.name || '对方')
  const title = dual
    ? `我和 ${other} 的 ${view?.year ?? ''} 年`
    : `${view?.year ?? ''} 年度报告`

  board.text(title, PAD, TYPE.title, colors.fg, { weight: '700' })
  board.advance(Math.round(TYPE.title * 1.4))
  if (dual) {
    const line = dualLine(summary ?? { aCount: view?.aCount, bCount: view?.bCount })
    const left = summary?.aCount ?? view?.aCount
    const right = summary?.bCount ?? view?.bCount
    board.text(`我 ${left === null || left === undefined ? '—' : left} 条 · ${other} ${right === null || right === undefined ? '—' : right} 条`,
      PAD, TYPE.body, colors.muted)
    board.advance(Math.round(TYPE.body * 1.6))
    board.text(line.text, PAD, TYPE.body, colors.fg)
    board.advance(Math.round(TYPE.body * 1.8))
  } else {
    board.paragraph(yearNote(view), PAD, TYPE.body, colors.fg, width - PAD * 2)
    const split = splitLine(view)
    if (split) board.text(split, PAD, TYPE.body, colors.muted)
    board.advance(Math.round(TYPE.body * 1.6))
  }

  // 热力图：12 个月 × 最多 31 格。一年最多 371 个格子，一格 12px 宽就放得下。
  const cells = heatmapCells(view?.byDay)
  if (cells.length > 0) {
    board.block('这一年哪段时间最热闹')
    const counts = new Map(cells.map((cell) => [cell.key, cell.count]))
    const max = cells.reduce((top, cell) => Math.max(top, cell.count), 0)
    const monthWidth = Math.floor((width - PAD * 2) / 12)
    const cellW = Math.max(6, Math.floor((monthWidth - 8) / 31))
    const cellH = 12
    const rows = 12
    for (let month = 0; month < rows; month += 1) {
      const rowY = board.y
      board.text(`${month + 1} 月`, PAD, TYPE.caption, colors.faint)
      const startX = PAD + 64
      for (let day = 1; day <= 31; day += 1) {
        const key = `${String(view?.year ?? '').padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        const count = counts.get(key) ?? 0
        const level = heatLevel(count, max)
        ctx.globalAlpha = level === 0 ? 1 : HEAT_ALPHA[level]
        board.rect(startX + (day - 1) * (cellW + 1), rowY, cellW, cellH, level === 0 ? colors.empty : colors.brand)
        ctx.globalAlpha = 1
      }
      board.advance(cellH + 4)
    }
    const busiest = busiestDay(view?.byDay)
    if (busiest) {
      board.advance(6)
      board.text(`最多的一天是 ${busiest.key}（${busiest.count} 条）· ${cells.length} 天有消息`,
        PAD, TYPE.caption, colors.faint)
      board.advance(Math.round(TYPE.caption * 1.8))
    }
  }

  // 每月几条：12 根柱子。
  board.block('每月聊了多少')
  {
    const months = monthCounts(view)
    const top = months.reduce((best, row) => Math.max(best, row.count), 0)
    const slot = (width - PAD * 2) / 12
    const baseY = board.y + 160
    for (const row of months) {
      const barH = top > 0 ? Math.round((row.count / top) * 140) : 0
      board.rect(PAD + (row.month - 1) * slot + 6, baseY - barH, slot - 12, barH, colors.brand)
      board.text(String(row.month), PAD + (row.month - 1) * slot + slot / 2, TYPE.caption, colors.faint, { align: 'center' })
    }
    board.advance(160 + Math.round(TYPE.caption * 1.6))
    ctx.fillStyle = colors.empty
    ctx.fillRect(PAD, board.y - Math.round(TYPE.caption * 1.6), width - PAD * 2, 2)
    board.advance(8)
  }

  // 反复说过的整句：按档位分行，一行放不下就换行。（长图里也要说清「这不是词频」。）
  const words = wordRows(dual ? (summary?.commonWords ?? view?.commonWords) : view?.topWords)
  if (words.length > 0) {
    board.block(dual ? '你们都说过的整句' : '这一年反复说过的整句')
    board.paragraph('数的是「原样说过的那一整句」重复了几次，不是词频。',
      PAD, TYPE.caption, colors.faint, width - PAD * 2)
    board.advance(Math.round(TYPE.caption * 1.4))
    board.paragraph(wordRows(words).slice(0, WORD_ROWS).map((row) => row.word).join('  '),
      PAD, TYPE.body, colors.fg, width - PAD * 2)
    for (const row of words.slice(0, 12)) {
      const tone = wordTone(row)
      const color = tone.tone === 'mine' ? colors.brand : tone.tone === 'theirs' ? colors.success : colors.muted
      board.text(`${row.word} · ${row.total} 次`, PAD, TYPE.caption, color)
      board.advance(Math.round(TYPE.caption * 1.4))
      if (wordScale(row, words) >= 4) board.advance(2)
    }
    board.advance(6)
  }

  // 跟谁聊得最多（只有单人报告有：双人报告本来就只算一个人）。
  if (!dual) {
    const people = (Array.isArray(view?.topContacts) ? view.topContacts : []).slice(0, CONTACT_ROWS)
    if (people.length > 0) {
      board.block('跟谁聊得最多')
      for (const row of people) {
        board.text(`${row.name}`, PAD, TYPE.body, colors.fg)
        board.text(`${row.count} 条`, width - PAD, TYPE.body, colors.muted, { align: 'right' })
        board.advance(Math.round(TYPE.body * 1.5))
      }
    }
  }

  // 连续记录。
  const streak = streakText(view?.longestStreak)
  if (streak) {
    board.block('连续记录')
    board.paragraph(streak, PAD, TYPE.body, colors.fg, width - PAD * 2)
    board.advance(4)
  }

  // 诚实性：不完整 / 有正文读不懂。**导出图里也要说**，否则一张截图会把「这一批」说成全部。
  const notes = []
  if (view?.total === null || view?.total === undefined) notes.push('这次扫描不完整，数字只是「能读到的那部分」。')
  const skipped = Number(view?.textSkipped) || 0
  if (skipped > 0) notes.push(`另有 ${skipped} 条文字没读懂，没有算进「反复说过的整句」。`)
  if (notes.length > 0) {
    board.block('需要说明的')
    for (const note of notes) board.paragraph(note, PAD, TYPE.body, colors.muted, width - PAD * 2)
  }

  return { height: board.y + PAD, title }
}

/**
 * 令牌 → 实际颜色。`cssVar(name)` 由调用方给（真机是 `getComputedStyle`），读不到就兜底。
 */
export function resolveColors(cssVar) {
  const out = {}
  for (const [key, [token, fallback]] of Object.entries(EXPORT_TOKENS)) {
    const value = typeof cssVar === 'function' ? cssVar(token) : ''
    out[key] = typeof value === 'string' && value.trim() ? value.trim() : fallback
  }
  return out
}

/** 文件名：`2025-年度报告.png` / `2025-和小李.png`。**只含文件名字符**（由 Host 再中和一次）。 */
export function exportFileName(view) {
  const year = Number.isInteger(view?.year) ? view.year : '未选年份'
  if (view?.talker === undefined) return `${year}-年度报告.png`
  const other = view?.isGroup ? '群里的其他人' : (view?.name || '某人')
  return `${year}-和${other}.png`
}

/**
 * 长图最终有多高：先把一份画到一块「够高的」探针画布上量一遍。
 *
 * **单独导出**是为了让测试量得出「长图真的按内容长」：给一个记录 `fillRect` 坐标的假
 * 上下文，就能验证末尾落到了多少像素，而不用在 node 里造一个真 `<canvas>`。
 */
export function measureReport(view, { ctx, width = EXPORT_WIDTH, colors, summary } = {}) {
  return paintReport(view, { ctx, width, colors: colors ?? resolveColors(null), summary }).height
}

/**
 * 导出一次：量高 → 画 → 编码 → 交给 `save` 落盘。
 *
 * @param {object} view
 * @param {object} options
 * @param {(w: number, h: number) => object} options.createCanvas 造一块画布（返回 ctx 与画布）
 * @param {(canvas: object) => Promise<Uint8Array|ArrayBuffer>} options.encode 编码成 PNG 字节
 * @param {(bytes: Uint8Array, fileName: string) => Promise<{path?: string}>} options.save 落盘
 * @param {(name: string) => string} [options.cssVar]
 * @param {object} [options.summary]
 * @returns {Promise<{fileName: string, path: string, bytes: number, width: number, height: number}>}
 */
export async function exportReport(view, { createCanvas, encode, save, cssVar, summary } = {}) {
  if (!view || typeof view !== 'object') {
    const err = new Error('没有报告可导出')
    err.code = 'bad_args'
    throw err
  }
  if (typeof createCanvas !== 'function' || typeof encode !== 'function' || typeof save !== 'function') {
    const err = new Error('导出缺依赖：createCanvas / encode / save 都要给')
    err.code = 'internal_error'
    throw err
  }
  const colors = resolveColors(cssVar)
  // ① 先量：用一块够高的画布画一遍，只取它最后落在多少像素（同一套画法，所以量得准）。
  const probe = createCanvas(EXPORT_WIDTH, 200)
  const measured = paintReport(view, { ctx: probe.ctx, width: EXPORT_WIDTH, colors, summary })
  const height = Math.max(400, Math.ceil(measured.height))
  // ② 再真画一遍（画布几何是按高度算的：先量后画，长图才对得上）。
  const { canvas, ctx } = createCanvas(EXPORT_WIDTH, height)
  if (ctx && typeof ctx.fillRect === 'function') {
    ctx.fillStyle = colors.bg
    ctx.fillRect(0, 0, EXPORT_WIDTH, height)
  }
  paintReport(view, { ctx, width: EXPORT_WIDTH, colors, summary })
  const bytes = await encode(canvas)
  const fileName = exportFileName(view)
  const saved = await save(bytes, fileName)
  return {
    fileName,
    path: typeof saved?.path === 'string' ? saved.path : '',
    bytes: bytes?.byteLength ?? bytes?.length ?? 0,
    width: EXPORT_WIDTH,
    height,
  }
}
